import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  BIKE,
  CAR,
  MAX_UPGRADE,
  NITRO,
  NO_UPGRADES,
  RULES,
  type Bike,
  type Car,
  type Game,
  bikeStats,
  buyUpgrade,
  collideCars,
  daylight,
  DAY_LENGTH,
  distance,
  gapToRotated,
  generateCity,
  laneOffset,
  makeRng,
  nearMisses,
  newGame,
  payout,
  pickJob,
  pushOutRotated,
  spawnTraffic,
  stepBike,
  stepGame,
  stepTraffic,
  updateNitro,
  upgradeCost,
} from '../src/logic';

const city = generateCity(2024);

function carAt(x: number, z: number, heading: number): Car {
  return {
    id: 0, from: [0, 0], to: [0, 1], t: 0.5, speed: 10, cruise: 10,
    x, z, heading, stuck: 0, cooldown: 0, kind: 0,
  };
}

describe('turned boxes', () => {
  it('pushes a point out of a box facing sideways', () => {
    // A car facing +x is long along x.
    const out = pushOutRotated({ x: 1, z: 0.5 }, 0.5, 0, 0, 2, 4, Math.PI / 2)!;
    expect(out).not.toBeNull();
    expect(out.x).toBeCloseTo(1, 6);
    expect(out.z).toBeCloseTo(1.5, 6);
    expect(pushOutRotated({ x: 1.5, z: 2 }, 0.5, 0, 0, 2, 4, Math.PI / 2)).toBeNull();
  });

  it('measures the gap to the nearest edge', () => {
    expect(gapToRotated({ x: 0, z: 5 }, 0, 0, 2, 4, 0)).toBeCloseTo(3, 6);
    expect(gapToRotated({ x: 0, z: 0 }, 0, 0, 2, 4, 0)).toBe(0);
  });
});

describe('traffic', () => {
  it('spawns cars on the left lane of a road, away from the start', () => {
    const cars = spawnTraffic(makeRng(1), city, 30, { x: 0, z: 0 });
    expect(cars.length).toBeGreaterThan(20);
    const cell = city.size / city.config.blocks;
    for (const c of cars) {
      expect(distance(c, { x: 0, z: 0 })).toBeGreaterThanOrEqual(25);
      // One axis sits a lane offset from a road centre line.
      const offX = Math.abs(c.x - Math.round(c.x / cell) * cell);
      const offZ = Math.abs(c.z - Math.round(c.z / cell) * cell);
      expect(Math.min(Math.abs(offX - laneOffset(city)), Math.abs(offZ - laneOffset(city)))).toBeLessThan(1e-6);
    }
  });

  it('keeps cars moving and on the grid over a long run', () => {
    const rng = makeRng(8);
    const cars = spawnTraffic(rng, city, 25);
    const start = cars.map((c) => ({ x: c.x, z: c.z }));
    for (let i = 0; i < 60 * 30; i++) stepTraffic(cars, city, { x: -999, z: -999 }, rng, 1 / 60);
    const moved = cars.filter((c, i) => distance(c, start[i]) > 5).length;
    expect(moved).toBeGreaterThan(cars.length * 0.8);
    for (const c of cars) {
      expect(c.x).toBeGreaterThan(-city.config.roadWidth);
      expect(c.x).toBeLessThan(city.size + city.config.roadWidth);
      expect(c.t).toBeGreaterThanOrEqual(0);
      expect(c.t).toBeLessThan(1);
    }
  });

  it('stops for the bike in its lane', () => {
    const rng = makeRng(3);
    const [car] = spawnTraffic(rng, city, 1);
    const f = { x: Math.sin(car.heading), z: Math.cos(car.heading) };
    const bike = { x: car.x + f.x * 5, z: car.z + f.z * 5 };
    for (let i = 0; i < 60; i++) stepTraffic([car], city, bike, rng, 1 / 60);
    expect(car.speed).toBe(0);
  });

  it('knocks the bike back and slows it on contact', () => {
    const car = carAt(0, 0, 0);
    const bike: Bike = { x: 0.5, z: 2.5, heading: Math.PI, speed: 20 };
    const res = collideCars(bike, [car]);
    expect(res.crashed).toBe(true);
    expect(res.bike.speed).toBeCloseTo(20 * BIKE.crashKeep, 6);
    expect(pushOutRotated(res.bike, BIKE.radius - 1e-6, 0, 0, CAR.width, CAR.length, 0)).toBeNull();
  });

  it('counts a fast close pass as a near miss, once', () => {
    const car = carAt(0, 0, 0);
    const bike: Bike = { x: CAR.width / 2 + BIKE.radius + 0.6, z: 0, heading: 0, speed: 20 };
    expect(nearMisses(bike, [car])).toBe(1);
    expect(nearMisses(bike, [car])).toBe(0); // cooldown
  });

  it('ignores slow or distant passes', () => {
    const near: Bike = { x: CAR.width / 2 + BIKE.radius + 0.6, z: 0, heading: 0, speed: 5 };
    expect(nearMisses(near, [carAt(0, 0, 0)])).toBe(0);
    const far: Bike = { x: 6, z: 0, heading: 0, speed: 20 };
    expect(nearMisses(far, [carAt(0, 0, 0)])).toBe(0);
  });
});

describe('nitro', () => {
  it('drains while boosting and refills slowly otherwise', () => {
    const on = updateNitro(1, true, 10, 0.5);
    expect(on.boosting).toBe(true);
    expect(on.nitro).toBeCloseTo(1 - 0.5 / BASE_STATS.nitroCapacity, 6);
    const off = updateNitro(0.5, false, 10, 1);
    expect(off.boosting).toBe(false);
    expect(off.nitro).toBeCloseTo(0.5 + NITRO.recharge, 6);
  });

  it('will not boost with an empty tank or while standing still', () => {
    expect(updateNitro(0, true, 10, 0.1).boosting).toBe(false);
    expect(updateNitro(1, true, 0, 0.1).boosting).toBe(false);
  });

  it('lets the bike pass its normal top speed, then eases back', () => {
    let b: Bike = { x: 0, z: 0, heading: 0, speed: BASE_STATS.maxSpeed };
    for (let i = 0; i < 120; i++) b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 60, BASE_STATS, true);
    expect(b.speed).toBeGreaterThan(BASE_STATS.maxSpeed * 1.3);
    const boosted = b.speed;
    b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 60);
    expect(b.speed).toBeLessThan(boosted);
    expect(b.speed).toBeGreaterThan(BASE_STATS.maxSpeed);
  });
});

describe('combos and job kinds', () => {
  const rng = makeRng(4);
  const base = newGame(rng, city, { x: 0, z: 0 }, 4);
  const far = { x: -500, z: -500 };

  it('builds a combo from near misses and pays more for each one', () => {
    let r = stepGame(base, far, 0.1, rng, city, { nearMisses: 1 });
    expect(r.game.combo).toBe(1);
    r = stepGame(r.game, far, 0.1, rng, city, { nearMisses: 2 });
    expect(r.game.combo).toBe(3);
    expect(r.game.score).toBe(RULES.nearMissReward * (1 + 2 + 3));
    expect(r.game.bestCombo).toBe(3);
    expect(r.game.nitro).toBeGreaterThan(base.nitro);
  });

  it('ends a combo on a crash or after the window', () => {
    const g = { ...base, combo: 4, comboTimer: 2 };
    expect(stepGame(g, far, 0.1, rng, city, { crashed: true }).events).toContain('combo-lost');
    const quiet = stepGame(g, far, 2.5, rng, city);
    expect(quiet.game.combo).toBe(0);
  });

  it('damages and then breaks a fragile parcel', () => {
    let g: Game = { ...base, phase: 'dropoff', kind: 'fragile', damage: 0, timeLeft: 100 };
    let r = stepGame(g, far, 0.01, rng, city, { crashed: true });
    expect(r.events).toContain('damaged');
    expect(r.game.damage).toBe(1);
    g = { ...r.game, damage: RULES.fragileBreak - 1 };
    r = stepGame(g, far, 0.01, rng, city, { crashed: true });
    expect(r.events).toContain('broken');
    expect(r.game.phase).toBe('pickup');
  });

  it('pays express jobs double and dented fragile jobs less', () => {
    const std = payout({ ...base, kind: 'standard' }, 10);
    expect(payout({ ...base, kind: 'express' }, 10)).toBe(std * 2);
    const fresh = payout({ ...base, kind: 'fragile', damage: 0 }, 10);
    const dented = payout({ ...base, kind: 'fragile', damage: 1 }, 10);
    expect(dented).toBeLessThan(fresh);
  });

  it('always starts a shift with a standard job, then mixes kinds', () => {
    const r = makeRng(99);
    expect(pickJob(r, city.spots, { x: 0, z: 0 }, 0).kind).toBe('standard');
    const kinds = new Set(Array.from({ length: 60 }, () => pickJob(r, city.spots, { x: 0, z: 0 }, 3).kind));
    expect(kinds).toEqual(new Set(['standard', 'express', 'fragile']));
  });
});

describe('garage', () => {
  it('costs more for each level', () => {
    for (let l = 1; l < MAX_UPGRADE; l++) expect(upgradeCost(l)).toBeGreaterThan(upgradeCost(l - 1));
  });

  it('buys an upgrade when there is enough cash', () => {
    const res = buyUpgrade(1000, NO_UPGRADES, 'engine')!;
    expect(res.upgrades.engine).toBe(1);
    expect(res.wallet).toBe(1000 - upgradeCost(0));
    expect(buyUpgrade(10, NO_UPGRADES, 'engine')).toBeNull();
    expect(buyUpgrade(1e9, { ...NO_UPGRADES, engine: MAX_UPGRADE }, 'engine')).toBeNull();
  });

  it('turns upgrades into better bike stats', () => {
    const s = bikeStats({ engine: 2, accel: 1, handling: 3, nitro: 1 });
    expect(s.maxSpeed).toBeGreaterThan(BASE_STATS.maxSpeed);
    expect(s.accel).toBeGreaterThan(BASE_STATS.accel);
    expect(s.turnRate).toBeGreaterThan(BASE_STATS.turnRate);
    expect(s.nitroCapacity).toBeGreaterThan(BASE_STATS.nitroCapacity);
    expect(bikeStats(NO_UPGRADES)).toEqual(BASE_STATS);
  });
});

describe('daylight', () => {
  it('runs from dark to light and repeats each day', () => {
    const values = Array.from({ length: 100 }, (_, i) => daylight((i / 100) * DAY_LENGTH));
    expect(Math.min(...values)).toBe(0);
    expect(Math.max(...values)).toBe(1);
    expect(daylight(12)).toBeCloseTo(daylight(12 + DAY_LENGTH), 6);
  });

  it('starts in daylight', () => {
    expect(daylight(0)).toBeGreaterThan(0.8);
  });
});
