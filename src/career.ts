// Career rules: vehicles you can own, the jobs offered on the phone, how they pay,
// and the near-miss streak. No Three.js, no DOM.

import {
  type BikeStats,
  type Upgrades,
  type Vec2,
  BASE_STATS,
  NO_UPGRADES,
  applyUpgrades,
  distance,
  pick,
} from './logic';
import type { Spot } from './world';

// ---------- Vehicles ----------

export type VehicleId = 'boda' | 'saloon' | 'matatu';
export type JobType = 'delivery' | 'ride' | 'route';

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  blurb: string;
  price: number;
  radius: number; // collision radius in metres
  stats: BikeStats;
  seats: number; // passengers it can carry
  jobs: JobType[];
  upgradeScale: number; // upgrade prices are multiplied by this
  avgSpeed: number; // realistic city average, used for job time limits (m/s)
}

export const VEHICLES: Record<VehicleId, VehicleSpec> = {
  boda: {
    id: 'boda',
    name: 'Boda boda',
    blurb: 'Quick through traffic. Parcels only.',
    price: 0,
    radius: 0.9,
    stats: BASE_STATS,
    seats: 0,
    jobs: ['delivery'],
    upgradeScale: 1,
    avgSpeed: 10,
  },
  saloon: {
    id: 'saloon',
    name: 'Saloon car',
    blurb: 'Carries up to 3 passengers. Unlocks ride-hailing.',
    price: 12000,
    radius: 1.25,
    stats: { maxSpeed: 30, maxReverse: 8, accel: 9, brake: 30, drag: 3, turnRate: 1.75, nitroCapacity: 2.5 },
    seats: 3,
    jobs: ['delivery', 'ride'],
    upgradeScale: 2,
    avgSpeed: 9,
  },
  matatu: {
    id: 'matatu',
    name: 'Matatu',
    blurb: '14 seats. Run routes and collect fares at every stop.',
    price: 40000,
    radius: 1.55,
    stats: { maxSpeed: 24, maxReverse: 6, accel: 6.5, brake: 22, drag: 2.5, turnRate: 1.35, nitroCapacity: 2 },
    seats: 14,
    jobs: ['route'],
    upgradeScale: 3,
    avgSpeed: 7.5,
  },
};

export function vehicleStats(id: VehicleId, u: Upgrades): BikeStats {
  return applyUpgrades(VEHICLES[id].stats, u);
}

// ---------- Career save ----------

export interface Txn {
  text: string;
  amount: number;
  time: number; // game seconds
}

export interface Career {
  wallet: number;
  owned: VehicleId[];
  vehicle: VehicleId;
  upgrades: Record<VehicleId, Upgrades>;
  trips: number;
  ratingSum: number;
  ratingCount: number;
  bestCombo: number;
  history: Txn[];
}

export function newCareer(): Career {
  return {
    wallet: 500,
    owned: ['boda'],
    vehicle: 'boda',
    upgrades: { boda: { ...NO_UPGRADES }, saloon: { ...NO_UPGRADES }, matatu: { ...NO_UPGRADES } },
    trips: 0,
    ratingSum: 0,
    ratingCount: 0,
    bestCombo: 0,
    history: [{ text: 'Welcome bonus', amount: 500, time: 0 }],
  };
}

export function rating(c: Career): number {
  return c.ratingCount ? c.ratingSum / c.ratingCount : 5;
}

export function addMoney(c: Career, amount: number, text: string, time: number): Career {
  const history = [{ text, amount, time }, ...c.history].slice(0, 40);
  return { ...c, wallet: c.wallet + amount, history };
}

export function buyVehicle(c: Career, id: VehicleId, time: number): Career | null {
  const spec = VEHICLES[id];
  if (c.owned.includes(id) || c.wallet < spec.price) return null;
  const paid = addMoney(c, -spec.price, `Bought ${spec.name}`, time);
  return { ...paid, owned: [...c.owned, id], vehicle: id };
}

// ---------- Offers ----------

export type DeliveryKind = 'standard' | 'express' | 'fragile';

export interface Offer {
  id: number;
  type: JobType;
  kind: DeliveryKind | 'ride' | 'route';
  title: string;
  detail: string;
  from: Spot;
  to: Spot;
  stops: Spot[]; // matatu route stops, in order (ends with `to`)
  passengers: number;
  pay: number; // estimate shown on the phone
  timeLimit: number;
  expires: number; // game time when the offer disappears
}

const NAMES = ['Wanjiru', 'Otieno', 'Achieng', 'Kamau', 'Njeri', 'Mutua', 'Akinyi', 'Kiprop', 'Halima', 'Baraka', 'Wambui', 'Omondi', 'Chebet', 'Mwangi', 'Zawadi', 'Juma'];
const PARCELS = ['Documents', 'Lunch order', 'Phone repair', 'Pharmacy order', 'Cake', 'Spare parts', 'Groceries', 'Flowers', 'Laptop', 'Shoes'];
const ROUTE_NAMES = ['CBD Loop', 'Uhuru Express', 'River Road Shuttle', 'Kenyatta Line', 'Moi Avenue Run', 'Railways Link'];

export const PAY = {
  deliveryBase: 120,
  deliveryPerKm: 260,
  rideBase: 150,
  ridePerKm: 420,
  routeFare: 70, // per boarding passenger
  routeBonus: 300,
  timeBonus: 4, // per spare second on deliveries
};

export const KIND_PAY: Record<DeliveryKind, number> = { standard: 1, express: 1.8, fragile: 1.5 };
export const KIND_TIME: Record<DeliveryKind, number> = { standard: 1, express: 0.7, fragile: 1.15 };

function streetLabel(s: Spot): string {
  return s.name ?? 'a side street';
}

function farSpot(rng: () => number, spots: Spot[], origin: Vec2, min: number, max: number): Spot {
  for (let i = 0; i < 60; i++) {
    const s = pick(rng, spots);
    const d = distance(s, origin);
    if (d >= min && d <= max) return s;
  }
  return spots.reduce((best, s) => (Math.abs(distance(s, origin) - min) < Math.abs(distance(best, origin) - min) ? s : best), spots[0]);
}

export function routeLength(points: Vec2[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += distance(points[i - 1], points[i]);
  return d;
}

export function makeOffer(rng: () => number, spots: Spot[], type: JobType, near: Vec2, id: number, now: number, vehicle: VehicleId): Offer {
  const speed = VEHICLES[vehicle].avgSpeed;
  const expires = now + 45 + rng() * 45;
  if (type === 'delivery') {
    const from = farSpot(rng, spots, near, 120, 500);
    const to = farSpot(rng, spots, from, 350, 1300);
    const roll = rng();
    const kind: DeliveryKind = roll < 0.2 ? 'express' : roll < 0.4 ? 'fragile' : 'standard';
    const km = (distance(near, from) + distance(from, to)) / 1000;
    const pay = Math.round(((PAY.deliveryBase + km * PAY.deliveryPerKm) * KIND_PAY[kind]) / 10) * 10;
    const timeLimit = Math.round((25 + (km * 1000 * 1.35) / speed) * KIND_TIME[kind]);
    const label = kind === 'standard' ? '' : `${kind === 'express' ? 'Express' : 'Fragile'} · `;
    return {
      id, type, kind,
      title: `${label}${pick(rng, PARCELS)}`,
      detail: `${streetLabel(from)} → ${streetLabel(to)}`,
      from, to, stops: [to], passengers: 0, pay, timeLimit, expires,
    };
  }
  if (type === 'ride') {
    const from = farSpot(rng, spots, near, 100, 450);
    const to = farSpot(rng, spots, from, 400, 1600);
    const km = distance(from, to) / 1000;
    const passengers = 1 + Math.floor(rng() * 3);
    const pay = Math.round((PAY.rideBase + km * PAY.ridePerKm) / 10) * 10;
    const timeLimit = Math.round(40 + ((distance(near, from) + distance(from, to)) * 1.35) / speed);
    return {
      id, type, kind: 'ride',
      title: `${pick(rng, NAMES)}${passengers > 1 ? ` +${passengers - 1}` : ''}`,
      detail: `${streetLabel(from)} → ${streetLabel(to)}`,
      from, to, stops: [to], passengers, pay, timeLimit, expires,
    };
  }
  // Matatu route: four to six stops spread across town.
  const count = 4 + Math.floor(rng() * 3);
  const stops: Spot[] = [];
  let at: Vec2 = near;
  for (let i = 0; i < count; i++) {
    const s = farSpot(rng, spots, at, i === 0 ? 80 : 250, i === 0 ? 400 : 700);
    stops.push(s);
    at = s;
  }
  const len = routeLength([near, ...stops]);
  const timeLimit = Math.round(30 + (len * 1.35) / speed + count * 12);
  return {
    id, type, kind: 'route',
    title: pick(rng, ROUTE_NAMES),
    detail: `${count} stops · ${streetLabel(stops[0])} → ${streetLabel(stops[stops.length - 1])}`,
    from: stops[0], to: stops[stops.length - 1], stops, passengers: 0,
    pay: Math.round((PAY.routeFare * 3 * count + PAY.routeBonus) / 10) * 10,
    timeLimit, expires,
  };
}

/** Drop expired offers and top each app up to `perType` fresh ones. */
export function refreshOffers(
  offers: Offer[],
  rng: () => number,
  spots: Spot[],
  near: Vec2,
  now: number,
  vehicle: VehicleId,
  nextId: () => number,
  perType = 3,
): { offers: Offer[]; added: Offer[] } {
  const kept = offers.filter((o) => o.expires > now);
  const added: Offer[] = [];
  for (const type of ['delivery', 'ride', 'route'] as JobType[]) {
    const have = kept.filter((o) => o.type === type).length;
    for (let i = have; i < perType; i++) {
      // Stagger new offers so they do not all arrive at once.
      if (have > 0 && rng() < 0.7) continue;
      added.push(makeOffer(rng, spots, type, near, nextId(), now, vehicle));
    }
  }
  return { offers: [...kept, ...added], added };
}

/** Why the current vehicle cannot take this offer, or null if it can. */
export function cannotTake(offer: Offer, vehicle: VehicleId): string | null {
  const spec = VEHICLES[vehicle];
  if (spec.jobs.includes(offer.type)) {
    if (offer.type === 'ride' && offer.passengers > spec.seats) return `Needs ${offer.passengers} seats`;
    return null;
  }
  if (offer.type === 'ride') return 'Needs a car';
  if (offer.type === 'route') return 'Needs a matatu';
  return `Not for a ${spec.name.toLowerCase()}`;
}

// ---------- Active job ----------

export type JobPhase = 'pickup' | 'dropoff';

export interface Job {
  offer: Offer;
  phase: JobPhase;
  stop: number; // index into offer.stops for routes and drop-offs
  timeLeft: number;
  damage: number; // crashes while carrying
  hold: number; // seconds spent stopped at the current point
  aboard: number; // matatu passengers on board
  earned: number;
}

export const JOB = {
  reach: 5, // metres from the point that counts as arrived
  stopSpeed: 2.5, // must be at or below this to load passengers (m/s)
  holdTime: 1.2, // seconds to wait while people get in or out
  fragileBreak: 3,
  fragileHit: 0.3,
};

export function startJob(offer: Offer): Job {
  return { offer, phase: 'pickup', stop: 0, timeLeft: offer.timeLimit, damage: 0, hold: 0, aboard: 0, earned: 0 };
}

/** Where the player should drive to next. */
export function jobTarget(job: Job): Spot {
  const o = job.offer;
  if (o.type === 'route') return o.stops[job.stop];
  return job.phase === 'pickup' ? o.from : o.to;
}

export type JobEvent =
  | { type: 'picked-up' }
  | { type: 'boarded'; count: number; fare: number }
  | { type: 'alighted'; count: number }
  | { type: 'damaged' }
  | { type: 'complete'; pay: number; stars: number; tip: number }
  | { type: 'failed'; reason: string };

export interface JobStep {
  job: Job | null;
  events: JobEvent[];
}

/** Advance the active job one frame. */
export function stepJob(job: Job, at: Vec2, speed: number, dt: number, crashed: boolean, rng: () => number): JobStep {
  const o = job.offer;
  const events: JobEvent[] = [];
  const j: Job = { ...job, timeLeft: job.timeLeft - dt };
  const target = jobTarget(j);
  const near = distance(at, target) <= JOB.reach;
  const carrying = j.phase === 'dropoff' || (o.type === 'route' && j.aboard > 0);

  if (crashed && carrying) {
    j.damage += 1;
    events.push({ type: 'damaged' });
    if (o.kind === 'fragile' && j.damage >= JOB.fragileBreak) {
      events.push({ type: 'failed', reason: 'The parcel broke' });
      return { job: null, events };
    }
  }

  if (o.type === 'delivery') {
    if (j.timeLeft <= 0) {
      events.push({ type: 'failed', reason: 'Too late, the customer cancelled' });
      return { job: null, events };
    }
    if (near && j.phase === 'pickup') {
      j.phase = 'dropoff';
      events.push({ type: 'picked-up' });
    } else if (near && j.phase === 'dropoff') {
      const intact = o.kind === 'fragile' ? Math.max(0, 1 - JOB.fragileHit * j.damage) : 1;
      const tip = Math.floor(j.timeLeft) * PAY.timeBonus;
      const pay = Math.round(o.pay * intact) + tip;
      const stars = Math.max(1, 5 - j.damage);
      events.push({ type: 'complete', pay, stars, tip });
      return { job: null, events };
    }
    return { job: j, events };
  }

  // Passenger jobs: stop properly and wait for people to get in or out.
  const stopped = near && Math.abs(speed) <= JOB.stopSpeed;
  j.hold = stopped ? j.hold + dt : 0;
  const loaded = j.hold >= JOB.holdTime;

  if (o.type === 'ride') {
    if (loaded && j.phase === 'pickup') {
      j.phase = 'dropoff';
      j.hold = 0;
      events.push({ type: 'boarded', count: o.passengers, fare: 0 });
    } else if (loaded && j.phase === 'dropoff') {
      const late = j.timeLeft < 0;
      const stars = Math.max(1, 5 - j.damage - (late ? 1 : 0));
      const tip = stars === 5 ? Math.round(o.pay * 0.15) : 0;
      const pay = Math.round(o.pay * (late ? 0.7 : 1) * (0.6 + stars * 0.08)) + tip;
      events.push({ type: 'alighted', count: o.passengers });
      events.push({ type: 'complete', pay, stars, tip });
      return { job: null, events };
    }
    return { job: j, events };
  }

  // Matatu route.
  if (j.timeLeft <= 0) {
    events.push({ type: 'complete', pay: 0, stars: Math.max(1, 3 - j.damage), tip: 0 });
    return { job: null, events };
  }
  if (loaded) {
    const last = j.stop === o.stops.length - 1;
    const off = last ? j.aboard : Math.floor(rng() * (j.aboard + 1));
    j.aboard -= off;
    if (off > 0) events.push({ type: 'alighted', count: off });
    if (!last) {
      const room = VEHICLES.matatu.seats - j.aboard;
      const on = Math.min(room, 1 + Math.floor(rng() * 5));
      j.aboard += on;
      const fare = on * PAY.routeFare;
      j.earned += fare;
      events.push({ type: 'boarded', count: on, fare });
      j.stop += 1;
      j.hold = 0;
    } else {
      const stars = Math.max(1, 5 - j.damage);
      events.push({ type: 'complete', pay: PAY.routeBonus + (stars === 5 ? 100 : 0), stars, tip: 0 });
      return { job: null, events };
    }
  }
  return { job: j, events };
}

// ---------- Near-miss streak ----------

export interface Streak {
  combo: number;
  timer: number;
  best: number;
}

export const STREAK = { window: 3, reward: 20, nitro: 0.15 };

export function stepStreak(s: Streak, misses: number, crashed: boolean, dt: number): { streak: Streak; bonus: number; nitro: number; lost: boolean } {
  let { combo, timer, best } = s;
  timer = Math.max(0, timer - dt);
  let bonus = 0;
  for (let i = 0; i < misses; i++) {
    combo += 1;
    bonus += STREAK.reward * combo;
  }
  if (misses > 0) {
    timer = STREAK.window;
    best = Math.max(best, combo);
  }
  let lost = false;
  if (combo > 0 && (crashed || timer <= 0)) {
    combo = 0;
    timer = 0;
    lost = true;
  }
  return { streak: { combo, timer, best }, bonus, nitro: misses * STREAK.nitro, lost };
}
