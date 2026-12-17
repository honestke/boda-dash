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
} from '../src/career';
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
    const poor = newCareer();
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
    expect(first.offers.length).toBe(9);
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
    expect(rough.pay).toBeLessThan(smooth.pay);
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
    expect(r.bonus).toBe(20 * 2 + 20 * 3);
    expect(r.streak.best).toBe(3);
    s = r.streak;
    expect(stepStreak(s, 0, true, 0.1).lost).toBe(true);
    expect(stepStreak(s, 0, false, 5).streak.combo).toBe(0);
  });
});
