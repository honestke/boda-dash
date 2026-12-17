import { describe, expect, it } from 'vitest';
import {
  BASE_STATS,
  BIKE,
  DAY_LENGTH,
  MAX_UPGRADE,
  NITRO,
  NO_UPGRADES,
  type Bike,
  applyUpgrades,
  buyUpgrade,
  clockText,
  daylight,
  gapToRotated,
  makeRng,
  pushOut,
  pushOutRotated,
  stepBike,
  updateNitro,
  upgradeCost,
} from '../src/logic';

const still: Bike = { x: 0, z: 0, heading: 0, speed: 0 };

describe('makeRng', () => {
  it('repeats for the same seed and stays in 0..1', () => {
    const a = makeRng(42);
    const b = makeRng(42);
    for (let i = 0; i < 200; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('stepBike', () => {
  it('speeds up with throttle and moves forward', () => {
    let b = still;
    for (let i = 0; i < 30; i++) b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 30);
    expect(b.speed).toBeCloseTo(BIKE.accel, 5);
    expect(b.z).toBeGreaterThan(0);
  });

  it('stops at top speed', () => {
    let b = still;
    for (let i = 0; i < 600; i++) b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 60);
    expect(b.speed).toBe(BIKE.maxSpeed);
  });

  it('brakes before reversing, and reverses slowly', () => {
    const braked = stepBike({ ...still, speed: 10 }, { throttle: -1, steer: 0 }, 0.1);
    expect(braked.speed).toBeCloseTo(10 - BIKE.brake * 0.1, 5);
    let b = still;
    for (let i = 0; i < 600; i++) b = stepBike(b, { throttle: -1, steer: 0 }, 1 / 60);
    expect(b.speed).toBe(-BIKE.maxReverse);
  });

  it('rolls to a stop, and only turns while moving', () => {
    let b = { ...still, speed: 5 };
    for (let i = 0; i < 200; i++) b = stepBike(b, { throttle: 0, steer: 0 }, 1 / 60);
    expect(b.speed).toBe(0);
    expect(stepBike(still, { throttle: 0, steer: 1 }, 0.5).heading).toBe(0);
    expect(stepBike({ ...still, speed: 10 }, { throttle: 0, steer: 1 }, 0.1).heading).toBeGreaterThan(0);
  });

  it('goes past top speed on nitro, then eases back', () => {
    let b: Bike = { ...still, speed: BASE_STATS.maxSpeed };
    for (let i = 0; i < 120; i++) b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 60, BASE_STATS, true);
    expect(b.speed).toBeGreaterThan(BASE_STATS.maxSpeed * 1.3);
    const boosted = b.speed;
    b = stepBike(b, { throttle: 1, steer: 0 }, 1 / 60);
    expect(b.speed).toBeLessThan(boosted);
    expect(b.speed).toBeGreaterThan(BASE_STATS.maxSpeed);
  });
});

describe('nitro tank', () => {
  it('drains while boosting and refills slowly', () => {
    const on = updateNitro(1, true, 10, 0.5);
    expect(on.boosting).toBe(true);
    expect(on.nitro).toBeCloseTo(1 - 0.5 / BASE_STATS.nitroCapacity, 6);
    expect(updateNitro(0.5, false, 10, 1).nitro).toBeCloseTo(0.5 + NITRO.recharge, 6);
    expect(updateNitro(0, true, 10, 0.1).boosting).toBe(false);
    expect(updateNitro(1, true, 0, 0.1).boosting).toBe(false);
  });
});

describe('boxes', () => {
  it('pushes circles out of plain and turned boxes', () => {
    expect(pushOut({ x: 5, z: 0 }, 1, { x: 0, z: 0, w: 4, d: 4 })).toBeNull();
    expect(pushOut({ x: 2.5, z: 0 }, 1, { x: 0, z: 0, w: 4, d: 4 })!.x).toBeCloseTo(3, 6);
    const out = pushOutRotated({ x: 1, z: 0.5 }, 0.5, 0, 0, 2, 4, Math.PI / 2)!;
    expect(out.x).toBeCloseTo(1, 6);
    expect(out.z).toBeCloseTo(1.5, 6);
    expect(gapToRotated({ x: 0, z: 5 }, 0, 0, 2, 4, 0)).toBeCloseTo(3, 6);
  });
});

describe('upgrades', () => {
  it('get dearer per level and for bigger vehicles', () => {
    for (let l = 1; l < MAX_UPGRADE; l++) expect(upgradeCost(l)).toBeGreaterThan(upgradeCost(l - 1));
    expect(upgradeCost(0, 3)).toBeGreaterThan(upgradeCost(0, 1));
  });

  it('can be bought with enough cash, up to the max', () => {
    const res = buyUpgrade(1000, NO_UPGRADES, 'engine')!;
    expect(res.upgrades.engine).toBe(1);
    expect(res.wallet).toBe(1000 - upgradeCost(0));
    expect(buyUpgrade(10, NO_UPGRADES, 'engine')).toBeNull();
    expect(buyUpgrade(1e9, { ...NO_UPGRADES, engine: MAX_UPGRADE }, 'engine')).toBeNull();
  });

  it('improve stats, and do nothing at level 0', () => {
    const s = applyUpgrades(BASE_STATS, { engine: 2, accel: 1, handling: 3, nitro: 1 });
    expect(s.maxSpeed).toBeGreaterThan(BASE_STATS.maxSpeed);
    expect(s.turnRate).toBeGreaterThan(BASE_STATS.turnRate);
    expect(applyUpgrades(BASE_STATS, NO_UPGRADES)).toEqual(BASE_STATS);
  });
});

describe('time of day', () => {
  it('cycles once per day and starts in daylight', () => {
    const v = Array.from({ length: 200 }, (_, i) => daylight((i / 200) * DAY_LENGTH));
    expect(Math.min(...v)).toBe(0);
    expect(Math.max(...v)).toBe(1);
    expect(daylight(0)).toBeGreaterThan(0.8);
  });

  it('shows a 24-hour clock that starts mid-morning', () => {
    expect(clockText(0)).toBe('09:36');
    expect(clockText(DAY_LENGTH * 0.1)).toBe('12:00');
    expect(clockText(DAY_LENGTH)).toBe('09:36');
  });
});
