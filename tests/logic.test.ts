import { describe, expect, it } from 'vitest';
import {
  BIKE,
  RULES,
  type Bike,
  type Box,
  collide,
  distance,
  generateCity,
  jobSeconds,
  makeRng,
  newGame,
  pickJob,
  pushOut,
  stepBike,
  stepGame,
} from '../src/logic';

const still: Bike = { x: 0, z: 0, heading: 0, speed: 0 };

describe('makeRng', () => {
  it('repeats the same numbers for the same seed', () => {
    const a = makeRng(42);
    const b = makeRng(42);
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
  });

  it('stays between 0 and 1', () => {
    const r = makeRng(9);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('generateCity', () => {
  const city = generateCity(123);

  it('is the same for the same seed', () => {
    expect(generateCity(123)).toEqual(city);
  });

  it('has a pavement block for every grid cell', () => {
    expect(city.blocks).toHaveLength(city.config.blocks ** 2);
  });

  it('keeps every building inside its block', () => {
    for (const b of city.buildings) {
      const block = city.blocks.find((k) => Math.abs(k.x - b.x) < k.w / 2 && Math.abs(k.z - b.z) < k.d / 2);
      expect(block).toBeDefined();
      expect(Math.abs(b.x - block!.x) + b.w / 2).toBeLessThanOrEqual(block!.w / 2);
      expect(Math.abs(b.z - block!.z) + b.d / 2).toBeLessThanOrEqual(block!.d / 2);
    }
  });

  it('puts delivery spots on open road, away from buildings', () => {
    expect(city.spots.length).toBeGreaterThan(0);
    for (const s of city.spots) {
      for (const b of city.buildings) {
        expect(pushOut(s, RULES.reach, b)).toBeNull();
      }
    }
  });
});

describe('stepBike', () => {
  it('speeds up with throttle and moves forward', () => {
    let b = still;
    for (let i = 0; i < 30; i++) b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 30);
    expect(b.speed).toBeCloseTo(BIKE.accel, 5);
    expect(b.z).toBeGreaterThan(0);
    expect(b.x).toBeCloseTo(0, 6);
  });

  it('never goes over top speed', () => {
    let b = still;
    for (let i = 0; i < 600; i++) b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 60);
    expect(b.speed).toBe(BIKE.maxSpeed);
  });

  it('brakes before it reverses, and reverses slowly', () => {
    const fast = { ...still, speed: 10 };
    const braked = stepBike(fast, { throttle: -1, steer: 0 }, 0.1);
    expect(braked.speed).toBeCloseTo(10 - BIKE.brake * 0.1, 5);

    let b = still;
    for (let i = 0; i < 600; i++) b = stepBike(b, { throttle: -1, steer: 0 }, 1 / 60);
    expect(b.speed).toBe(-BIKE.maxReverse);
  });

  it('rolls to a stop with no input', () => {
    let b = { ...still, speed: 5 };
    for (let i = 0; i < 200; i++) b = stepBike(b, { throttle: 0, steer: 0 }, 1 / 60);
    expect(b.speed).toBe(0);
  });

  it('cannot turn while standing still', () => {
    const b = stepBike(still, { throttle: 0, steer: 1 }, 0.5);
    expect(b.heading).toBe(0);
  });

  it('turns left with positive steer when moving forward', () => {
    const b = stepBike({ ...still, speed: 10 }, { throttle: 0, steer: 1 }, 0.1);
    expect(b.heading).toBeGreaterThan(0);
  });
});

describe('pushOut', () => {
  const box: Box = { x: 0, z: 0, w: 4, d: 4, h: 5 };

  it('ignores a circle that does not touch', () => {
    expect(pushOut({ x: 5, z: 0 }, 1, box)).toBeNull();
  });

  it('pushes a touching circle back to the edge', () => {
    const out = pushOut({ x: 2.5, z: 0 }, 1, box)!;
    expect(out.x).toBeCloseTo(3, 6);
    expect(out.z).toBeCloseTo(0, 6);
  });

  it('pushes a circle that is inside out the nearest side', () => {
    const out = pushOut({ x: 0, z: 1.8 }, 1, box)!;
    expect(out).toEqual({ x: 0, z: 3 });
  });
});

describe('collide', () => {
  const city = generateCity(5);

  it('stops the bike inside a building and slows it', () => {
    const b = city.buildings[0];
    const res = collide({ x: b.x, z: b.z, heading: 0, speed: 20 }, city);
    expect(res.crashed).toBe(true);
    expect(res.bike.speed).toBeCloseTo(20 * BIKE.crashKeep, 6);
    for (const other of city.buildings) {
      expect(pushOut(res.bike, BIKE.radius - 1e-6, other)).toBeNull();
    }
  });

  it('keeps the bike inside the city edge', () => {
    const res = collide({ x: -100, z: city.size + 100, heading: 0, speed: 5 }, city);
    expect(res.crashed).toBe(true);
    expect(res.bike.x).toBeGreaterThan(-city.config.roadWidth);
    expect(res.bike.z).toBeLessThan(city.size + city.config.roadWidth);
  });

  it('leaves a bike on open road alone', () => {
    const res = collide({ x: 0, z: 0, heading: 0, speed: 5 }, city);
    expect(res.crashed).toBe(false);
    expect(res.bike.speed).toBe(5);
  });
});

describe('deliveries', () => {
  const city = generateCity(77);
  const start = { x: 0, z: 0 };

  it('picks jobs that are a fair distance apart', () => {
    const rng = makeRng(3);
    for (let i = 0; i < 50; i++) {
      const job = pickJob(rng, city.spots, start);
      expect(distance(job.pickup, job.dropoff)).toBeGreaterThanOrEqual(RULES.minJobDistance);
    }
  });

  it('gives less time per job as more parcels are delivered', () => {
    const a = { x: 0, z: 0 };
    const b = { x: 60, z: 0 };
    const c = { x: 60, z: 60 };
    expect(jobSeconds(a, b, c, 5)).toBeLessThan(jobSeconds(a, b, c, 0));
    expect(jobSeconds(a, b, c, 1000)).toBeCloseTo(jobSeconds(a, b, c, 0) * RULES.minFactor, 6);
  });

  it('runs a full pickup and delivery', () => {
    const rng = makeRng(11);
    let g = newGame(rng, city, start, 11);
    expect(g.phase).toBe('pickup');

    let res = stepGame(g, g.pickup, 0.1, rng, city);
    expect(res.events).toEqual(['picked-up']);
    g = res.game;
    expect(g.phase).toBe('dropoff');

    const before = g.timeLeft;
    res = stepGame(g, g.dropoff, 0.1, rng, city);
    expect(res.events).toEqual(['delivered']);
    expect(res.game.delivered).toBe(1);
    expect(res.game.phase).toBe('pickup');
    expect(res.game.score).toBe(RULES.baseReward + Math.floor(before - 0.1) * RULES.timeReward);
    expect(res.game.timeLeft).toBeGreaterThan(before);
  });

  it('ends when time runs out', () => {
    const rng = makeRng(2);
    const g = newGame(rng, city, start, 2);
    const res = stepGame({ ...g, timeLeft: 0.05 }, start, 0.1, rng, city);
    expect(res.events).toContain('time-up');
    expect(res.game.phase).toBe('over');
    expect(res.game.timeLeft).toBe(0);
    expect(stepGame(res.game, start, 1, rng, city).events).toEqual([]);
  });
});
