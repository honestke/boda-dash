import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/logic';
import { buildWorld } from '../src/world';
import {
  JOB,
  PAY,
  VEHICLES,
  type Job,
  addMoney,
  buyVehicle,
  cannotTake,
  jobTarget,
  makeOffer,
  newCareer,
  rating,
  refreshOffers,
  startJob,
  stepJob,
  stepStreak,
  vehicleStats,
  STREAK,
  LICENCES,
  FUEL_PRICE,
  canSitTest,
  cannotBuy,
  dayOf,
  fuelUsed,
  jobLoad,
  loanFor,
  payOffLoan,
  settleDays,
  startTest,
  stepTest,
  afterCommission,
  TEST,
} from '../src/career';
import { DAY_LENGTH } from '../src/logic';
import { NO_UPGRADES } from '../src/logic';
import { gridMap } from './helpers';

const world = buildWorld(gridMap(6, 120));
const here = { x: 300, z: 300 };

function offer(type: 'delivery' | 'ride' | 'route', seed = 1) {
  let id = 0;
  return makeOffer(makeRng(seed), world.spots, type, here, id++, 0, type === 'ride' ? 'saloon' : type === 'route' ? 'matatu' : 'boda');
}

/** Run a job by teleporting to each target and waiting there. */
function drive(job: Job, speed = 0, crashes = 0): { pay: number; stars: number; fares: number; events: string[] } {
  const rng = makeRng(5);
  let j: Job | null = job;
  let fares = 0;
  const seen: string[] = [];
  let crashLeft = crashes;
  for (let step = 0; step < 2000 && j; step++) {
    // While crashes are still due, stay away from the drop-off so they land mid-trip.
    const crashed = crashLeft > 0 && j.phase === 'dropoff';
    if (crashed) crashLeft--;
    const at = crashed ? { x: -999, z: -999 } : jobTarget(j);
    const res = stepJob(j, at, speed, 0.1, crashed, rng);
    for (const e of res.events) {
      seen.push(e.type);
      if (e.type === 'boarded') fares += e.fare;
      if (e.type === 'complete') return { pay: e.pay, stars: e.stars, fares, events: seen };
      if (e.type === 'failed') return { pay: 0, stars: 0, fares, events: seen };
    }
    j = res.job;
  }
  return { pay: 0, stars: 0, fares, events: seen };
}

describe('vehicles and money', () => {
  it('starts with a boda and a little cash', () => {
    const c = newCareer();
    expect(c.owned).toEqual(['boda']);
    expect(c.wallet).toBeGreaterThan(0);
    expect(rating(c)).toBe(5);
  });

  it('buys a car only with enough money, and switches to it', () => {
    const poor = { ...newCareer(), licences: ['A', 'B'] as ('A' | 'B')[] };
    expect(buyVehicle(poor, 'saloon', 0)).toBeNull();
    const rich = addMoney(poor, VEHICLES.saloon.price, 'test', 0);
    const c = buyVehicle(rich, 'saloon', 10)!;
    expect(c.owned).toContain('saloon');
    expect(c.vehicle).toBe('saloon');
    expect(c.wallet).toBe(poor.wallet);
    expect(c.history[0].amount).toBe(-VEHICLES.saloon.price);
    expect(buyVehicle(c, 'saloon', 0)).toBeNull();
  });

  it('gives each vehicle its own handling', () => {
    const boda = vehicleStats('boda', NO_UPGRADES);
    const matatu = vehicleStats('matatu', NO_UPGRADES);
    expect(boda.turnRate).toBeGreaterThan(matatu.turnRate);
    expect(VEHICLES.matatu.seats).toBeGreaterThan(VEHICLES.saloon.seats);
  });
});

describe('offers on the phone', () => {
  it('makes deliveries, rides and routes with sensible pay and time', () => {
    for (const type of ['delivery', 'ride', 'route'] as const) {
      const o = offer(type);
      expect(o.type).toBe(type);
      expect(o.pay).toBeGreaterThan(0);
      expect(o.timeLimit).toBeGreaterThan(20);
      expect(o.stops.length).toBeGreaterThan(0);
    }
    expect(offer('route').stops.length).toBeGreaterThanOrEqual(4);
  });

  it('tells you which vehicle a job needs', () => {
    expect(cannotTake(offer('delivery'), 'boda')).toBeNull();
    expect(cannotTake(offer('ride'), 'boda')).toBe('Needs a car');
    expect(cannotTake(offer('ride'), 'saloon')).toBeNull();
    expect(cannotTake(offer('route'), 'saloon')).toBe('Needs a matatu');
    expect(cannotTake(offer('route'), 'matatu')).toBeNull();
    expect(cannotTake(offer('delivery'), 'matatu')).not.toBeNull();
  });

  it('tops up offers and drops expired ones', () => {
    let id = 0;
    const next = () => id++;
    const rng = makeRng(3);
    const first = refreshOffers([], rng, world.spots, here, 0, 'boda', next);
    expect(first.offers.length).toBe(12);
    const later = refreshOffers(first.offers, rng, world.spots, here, 1000, 'boda', next);
    expect(later.offers.every((o) => o.expires > 1000)).toBe(true);
  });
});

describe('jobs', () => {
  it('pays a delivery with a tip for spare time', () => {
    const o = offer('delivery');
    const res = drive(startJob(o), 10);
    expect(res.events).toContain('picked-up');
    expect(res.pay).toBeGreaterThanOrEqual(o.pay);
  });

  it('fails a delivery that runs out of time', () => {
    const job = { ...startJob(offer('delivery')), timeLeft: 0.05 };
    const res = stepJob(job, { x: -999, z: -999 }, 0, 0.1, false, makeRng(1));
    expect(res.job).toBeNull();
    expect(res.events[0].type).toBe('failed');
  });

  it('breaks a fragile parcel after three crashes', () => {
    let o = offer('delivery');
    for (let s = 2; o.kind !== 'fragile'; s++) o = offer('delivery', s);
    const res = drive(startJob(o), 10, JOB.fragileBreak);
    expect(res.events).toContain('failed');
  });

  it('makes ride passengers wait for the car to stop', () => {
    const o = offer('ride');
    const moving = stepJob(startJob(o), o.from, 10, 2, false, makeRng(1));
    expect(moving.job!.phase).toBe('pickup');
    const res = drive(startJob(o), 0);
    expect(res.events).toEqual(['boarded', 'alighted', 'complete']);
    expect(res.stars).toBe(5);
    expect(res.pay).toBeGreaterThanOrEqual(o.pay);
  });

  it('lowers the rating and pay for a rough ride', () => {
    const o = offer('ride');
    const smooth = drive(startJob(o), 0);
    const rough = drive(startJob(o), 0, 2);
    expect(rough.stars).toBeLessThan(smooth.stars);
    expect(rough.pay + 0).toBeLessThanOrEqual(smooth.pay);
  });

  it('collects matatu fares at each stop and finishes the route', () => {
    const o = offer('route');
    const res = drive(startJob(o), 0);
    expect(res.events.filter((e) => e === 'boarded').length).toBe(o.stops.length - 1);
    expect(res.fares).toBeGreaterThanOrEqual(PAY.routeFare * (o.stops.length - 1));
    expect(res.events[res.events.length - 1]).toBe('complete');
  });
});

describe('near-miss streak', () => {
  it('builds, pays more each time, and ends on a crash or quiet spell', () => {
    let s = { combo: 0, timer: 0, best: 0 };
    let r = stepStreak(s, 1, false, 0.1);
    r = stepStreak(r.streak, 2, false, 0.1);
    expect(r.streak.combo).toBe(3);
    expect(r.bonus).toBe(STREAK.reward * 2 + STREAK.reward * 3);
    expect(r.streak.best).toBe(3);
    s = r.streak;
    expect(stepStreak(s, 0, true, 0.1).lost).toBe(true);
    expect(stepStreak(s, 0, false, 5).streak.combo).toBe(0);
  });
});

describe('realistic economy', () => {
  it('starts on a financed boda with a class A licence', () => {
    const c = newCareer();
    expect(c.licences).toEqual(['A']);
    expect(c.loans).toHaveLength(1);
    expect(c.loans[0].vehicle).toBe('boda');
    // About KSh 350-450 a day, like real boda financing.
    expect(c.loans[0].daily).toBeGreaterThan(300);
    expect(c.loans[0].daily).toBeLessThan(500);
    expect(c.fuel.boda).toBeGreaterThan(0);
  });

  it('prices vehicles like the Nairobi market', () => {
    expect(VEHICLES.boda.price).toBeGreaterThan(100_000);
    expect(VEHICLES.saloon.price).toBeGreaterThan(VEHICLES.boda.price * 3);
    expect(VEHICLES.pickup.price).toBeGreaterThan(VEHICLES.saloon.price);
    expect(VEHICLES.matatu.price).toBeGreaterThan(VEHICLES.pickup.price);
    expect(FUEL_PRICE.petrol).toBeGreaterThan(100);
  });

  it('needs the right licence before buying, and a deposit for a loan', () => {
    const c = { ...newCareer(), wallet: 10_000_000 };
    expect(cannotBuy(c, 'saloon', 'cash')).toMatch(/class B/);
    const licensed = { ...c, licences: [...c.licences, 'B' as const] };
    expect(cannotBuy(licensed, 'saloon', 'cash')).toBeNull();
    const broke = { ...licensed, wallet: 1000 };
    expect(cannotBuy(broke, 'saloon', 'loan')).toMatch(/Deposit/);
    const bought = buyVehicle({ ...licensed, wallet: 70_000 }, 'saloon', 0, 'loan')!;
    expect(bought.owned).toContain('saloon');
    expect(bought.wallet).toBe(70_000 - VEHICLES.saloon.price * VEHICLES.saloon.deposit);
    expect(bought.loans.map((l) => l.vehicle)).toEqual(['boda', 'saloon']);
  });

  it('builds licences in order, and needs ride experience for a PSV licence', () => {
    const c = { ...newCareer(), wallet: 100_000 };
    expect(canSitTest(c, 'B')).toBeNull();
    expect(canSitTest(c, 'C1')).toMatch(/class B/);
    const b = { ...c, licences: ['A', 'B'] as ('A' | 'B')[] };
    expect(canSitTest(b, 'D1')).toMatch(/ride-hail/);
    expect(canSitTest({ ...b, rides: 10 }, 'D1')).toBeNull();
    expect(canSitTest({ ...b, wallet: 100 }, 'C1')).toMatch(/Fee/);
    expect(LICENCES.D1.vehicle).toBe('matatu');
  });

  it('takes running costs and repayments at midnight', () => {
    const c = { ...newCareer(), wallet: 5_000 };
    const midnight = (1 - 0.4) * DAY_LENGTH + 1;
    expect(dayOf(midnight)).toBe(1);
    const res = settleDays(c, midnight);
    expect(res.career.wallet).toBe(5_000 - VEHICLES.boda.dailyCost - c.loans[0].daily);
    expect(res.career.loans[0].balance).toBe(c.loans[0].balance - c.loans[0].daily);
    // Settling again the same day charges nothing.
    expect(settleDays(res.career, midnight + 10).career.wallet).toBe(res.career.wallet);
  });

  it('builds arrears on a missed payment and repossesses a financed car', () => {
    let c = { ...newCareer(), wallet: 0, owned: ['boda', 'saloon'] as ('boda' | 'saloon')[], vehicle: 'saloon' as const, loans: [loanFor('saloon')] };
    let t = 0;
    for (let d = 1; d <= 3; d++) {
      t = (d - 0.4) * DAY_LENGTH + 1;
      const res = settleDays(c, t);
      c = res.career as typeof c;
      if (d < 3) expect(c.loans[0].missed).toBe(d);
      else expect(res.events.some((e) => e.type === 'repossessed')).toBe(true);
    }
    expect(c.owned).toEqual(['boda']);
    expect(c.vehicle).toBe('boda');
  });

  it('clears a loan in one payment', () => {
    const c = { ...newCareer(), wallet: 1_000_000 };
    const paid = payOffLoan(c, 'boda', 0)!;
    expect(paid.loans).toHaveLength(0);
    expect(paid.wallet).toBe(1_000_000 - c.loans[0].balance);
    expect(payOffLoan(newCareer(), 'boda', 0)).toBeNull();
  });

  it('burns fuel by distance, more under hard throttle', () => {
    const easy = fuelUsed('boda', 100_000, 0, false, 0);
    expect(easy).toBeGreaterThan(VEHICLES.boda.litresPer100km * 0.6);
    expect(easy).toBeLessThan(VEHICLES.boda.litresPer100km * 1.1);
    expect(fuelUsed('boda', 1000, 1, true, 0)).toBeGreaterThan(fuelUsed('boda', 1000, 0, false, 0));
    expect(fuelUsed('matatu', 1000, 0, false, 0)).toBeGreaterThan(fuelUsed('boda', 1000, 0, false, 0));
    expect(fuelUsed('boda', 0, 0, false, 60)).toBeGreaterThan(0); // idling
  });

  it('takes the app commission off a fare', () => {
    expect(afterCommission('ride', 1000)).toEqual({ net: 820, fee: 180 });
    expect(afterCommission('route', 1000)).toEqual({ net: 1000, fee: 0 });
  });

  it('loads a pickup with cargo, which slows it down', () => {
    const o = makeOffer(makeRng(3), world.spots, 'cargo', here, 1, 0, 'pickup');
    expect(cannotTake(o, 'pickup')).toBeNull();
    expect(cannotTake(o, 'saloon')).toBe('Needs a pickup');
    const res = drive(startJob(o), 0);
    expect(res.events).toEqual(['picked-up', 'complete']);
    expect(res.pay).toBe(o.pay);
    const loaded = { ...startJob(o), phase: 'dropoff' as const };
    expect(jobLoad(loaded)).toBe(o.tonnes);
    expect(vehicleStats('pickup', NO_UPGRADES, 1).accel).toBeLessThan(vehicleStats('pickup', NO_UPGRADES).accel);
  });
});

describe('driving test', () => {
  function run(speed: number, crashEvery = 0) {
    let t = startTest('B', makeRng(4), world.spots, here);
    for (let step = 0; step < 5000; step++) {
      const p = t.points[t.index];
      const crashed = crashEvery > 0 && step % crashEvery === 0;
      const res = stepTest(t, p, t.stopAt[t.index] ? 0 : speed, 0.1, crashed);
      for (const e of res.events) if (e.type === 'passed' || e.type === 'failed') return e;
      t = res.test!;
    }
    return null;
  }

  it('passes a clean drive that stops at every STOP point', () => {
    expect(run(8)).toEqual({ type: 'passed', score: 100 });
  });

  it('fails a driver who keeps hitting things', () => {
    expect(run(8, 3)?.type).toBe('failed');
  });

  it('marks speeding and an incomplete stop', () => {
    let t = startTest('B', makeRng(4), world.spots, here);
    const far = { x: -9999, z: -9999 };
    for (let i = 0; i < 25; i++) t = stepTest(t, far, TEST.limit + 5, 0.1, false).test!;
    expect(t.faults).toContain('Over 50 km/h');
    t = { ...t, index: 1, hold: 0.5 };
    t = stepTest(t, far, 0, 0.1, false).test!;
    expect(t.faults).toContain('Did not stop fully');
  });
});
