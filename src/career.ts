// Career rules: vehicles, licences, loans, fuel, running costs, the jobs offered on
// the phone and how they pay, and the near-miss streak. No Three.js, no DOM.
//
// Money is in Kenyan shillings and is meant to be realistic: vehicle prices, fuel
// prices, app commissions and loan repayments follow what boda, ride-hail, matatu
// and pickup operators pay in Nairobi. One in-game day lasts DAY_LENGTH seconds.

import {
  type BikeStats,
  type Upgrades,
  type Vec2,
  BASE_STATS,
  DAY_LENGTH,
  NO_UPGRADES,
  applyUpgrades,
  distance,
  pick,
} from './logic';
import type { Spot } from './world';

// ---------- Vehicles ----------

export type VehicleId = 'bicycle' | 'boda' | 'saloon' | 'pickup' | 'matatu';
export type JobType = 'delivery' | 'ride' | 'route' | 'cargo';
export type LicenceClass = 'A' | 'B' | 'C1' | 'D1';
export type FuelType = 'petrol' | 'diesel' | 'none';

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  blurb: string;
  price: number; // cash price (used, roadworthy; the boda is new)
  licence: LicenceClass | null; // null: no licence needed
  pedal?: boolean; // human powered: uses the rider's energy, not fuel
  radius: number; // collision radius in metres
  stats: BikeStats;
  seats: number; // passengers it can carry
  payload: number; // cargo in tonnes
  jobs: JobType[];
  upgradeScale: number; // upgrade prices are multiplied by this
  avgSpeed: number; // realistic city average, used for job time limits (m/s)
  fuel: FuelType;
  litresPer100km: number;
  tank: number; // litres
  dailyCost: number; // insurance, parking, SACCO and county fees per day
  dailyCostText: string;
  deposit: number; // fraction paid up front when financed
  loanDays: number; // repayment period in game days
  loanRate: number; // flat interest over the whole loan
}

export const VEHICLES: Record<VehicleId, VehicleSpec> = {
  bicycle: {
    id: 'bicycle', name: 'Bicycle (second-hand roadster)', blurb: 'Where everyone starts. Short deliveries, no fuel, but your legs get tired.',
    price: 9_500, licence: null, pedal: true, radius: 0.8,
    stats: { maxSpeed: 7, maxReverse: 1.5, accel: 2.2, brake: 9, drag: 1.4, turnRate: 2.3, nitroCapacity: 1.5 },
    seats: 0, payload: 0.02, jobs: ['delivery'], upgradeScale: 0.4, avgSpeed: 4.5,
    fuel: 'none', litresPer100km: 0, tank: 0,
    dailyCost: 20, dailyCostText: 'Puncture repairs and chain oil',
    deposit: 1, loanDays: 1, loanRate: 0,
  },
  boda: {
    id: 'boda', name: 'Boda boda (150cc)', blurb: 'Weaves through traffic. Parcels and small deliveries.',
    price: 135_000, licence: 'A', radius: 0.9, stats: BASE_STATS, seats: 0, payload: 0.05,
    jobs: ['delivery'], upgradeScale: 3, avgSpeed: 10,
    fuel: 'petrol', litresPer100km: 2.6, tank: 11,
    dailyCost: 50, dailyCostText: 'Insurance and stage fee',
    deposit: 0.1, loanDays: 540, loanRate: 0.3,
  },
  saloon: {
    id: 'saloon', name: 'Saloon car (used)', blurb: 'Up to 3 passengers on ride-hailing apps, plus deliveries.',
    price: 650_000, licence: 'B', radius: 1.25,
    stats: { maxSpeed: 30, maxReverse: 8, accel: 9, brake: 30, drag: 3, turnRate: 1.75, nitroCapacity: 2.5 },
    seats: 3, payload: 0.3, jobs: ['delivery', 'ride'], upgradeScale: 10, avgSpeed: 9,
    fuel: 'petrol', litresPer100km: 8, tank: 40,
    dailyCost: 250, dailyCostText: 'Insurance, PSV sticker and parking',
    deposit: 0.1, loanDays: 600, loanRate: 0.22,
  },
  pickup: {
    id: 'pickup', name: 'Pickup truck (1 tonne, used)', blurb: 'Logistics: move goods from markets and warehouses.',
    price: 1_450_000, licence: 'C1', radius: 1.4,
    stats: { maxSpeed: 28, maxReverse: 7, accel: 7.5, brake: 26, drag: 2.8, turnRate: 1.5, nitroCapacity: 2 },
    seats: 2, payload: 1, jobs: ['cargo'], upgradeScale: 12, avgSpeed: 8.5,
    fuel: 'diesel', litresPer100km: 11, tank: 76,
    dailyCost: 400, dailyCostText: 'Commercial insurance and loading-zone fees',
    deposit: 0.1, loanDays: 720, loanRate: 0.22,
  },
  matatu: {
    id: 'matatu', name: 'Matatu (14 seats, used)', blurb: 'Run SACCO routes and collect fares at every stage.',
    price: 2_600_000, licence: 'D1', radius: 1.55,
    stats: { maxSpeed: 24, maxReverse: 6, accel: 6.5, brake: 22, drag: 2.5, turnRate: 1.35, nitroCapacity: 2 },
    seats: 14, payload: 0.5, jobs: ['route'], upgradeScale: 15, avgSpeed: 7.5,
    fuel: 'diesel', litresPer100km: 12, tank: 70,
    dailyCost: 1_200, dailyCostText: 'PSV insurance, SACCO levy and county parking',
    deposit: 0.1, loanDays: 900, loanRate: 0.25,
  },
};

export const VEHICLE_ORDER: VehicleId[] = ['bicycle', 'boda', 'saloon', 'pickup', 'matatu'];

/** Pump prices per litre (Nairobi, regulated monthly). */
export const FUEL_PRICE: Record<FuelType, number> = { petrol: 177.3, diesel: 167.4, none: 0 };

/** Stats for a vehicle with its upgrades, slowed by the weight it is carrying. */
export function vehicleStats(id: VehicleId, u: Upgrades, loadTonnes = 0): BikeStats {
  const s = applyUpgrades(VEHICLES[id].stats, u);
  if (loadTonnes <= 0) return s;
  const k = 1 - Math.min(0.45, loadTonnes * 0.35);
  return { ...s, accel: s.accel * k, maxSpeed: s.maxSpeed * (1 - loadTonnes * 0.1) };
}

// ---------- Licences ----------

export interface LicenceSpec {
  cls: LicenceClass;
  name: string;
  fee: number; // driving school plus test booking
  needs: LicenceClass[];
  vehicle: VehicleId; // what you are tested in
}

export const LICENCES: Record<LicenceClass, LicenceSpec> = {
  A: { cls: 'A', name: 'Class A · Motorcycles', fee: 7_500, needs: [], vehicle: 'boda' },
  B: { cls: 'B', name: 'Class B · Light vehicles', fee: 15_000, needs: ['A'], vehicle: 'saloon' },
  C1: { cls: 'C1', name: 'Class C1 · Light trucks', fee: 18_000, needs: ['B'], vehicle: 'pickup' },
  D1: { cls: 'D1', name: 'Class D1 · PSV vans', fee: 22_000, needs: ['B'], vehicle: 'matatu' },
};

export function canSitTest(c: Career, cls: LicenceClass): string | null {
  const l = LICENCES[cls];
  if (c.licences.includes(cls)) return 'Already licensed';
  const missing = l.needs.find((n) => !c.licences.includes(n));
  if (missing) return `Needs class ${missing} first`;
  if (cls === 'D1' && c.rides < 10) return `Needs 10 ride-hail trips (${c.rides}/10)`;
  if (c.wallet < l.fee) return `Fee KSh ${l.fee.toLocaleString()}`;
  return null;
}

// ---------- Career save ----------

export interface Txn {
  text: string;
  amount: number;
  time: number; // game seconds
}

export interface Loan {
  vehicle: VehicleId;
  lender: string;
  balance: number; // still to repay
  daily: number;
  arrears: number; // missed payments still owed
  missed: number; // consecutive missed days
}

export interface Career {
  wallet: number;
  owned: VehicleId[];
  vehicle: VehicleId;
  upgrades: Record<VehicleId, Upgrades>;
  licences: LicenceClass[];
  fuel: Record<VehicleId, number>; // litres in each vehicle's tank
  loans: Loan[];
  day: number; // last day running costs were charged
  trips: number;
  rides: number; // ride-hail trips, needed for the PSV licence
  energy: number; // the rider's strength, 0..100: pedalling drains it, food and sleep restore it
  docs: DocId[]; // documents and gear bought
  story: number; // chapters of the life story completed
  ratingSum: number;
  ratingCount: number;
  bestCombo: number;
  history: Txn[];
}

const LENDERS: Record<VehicleId, string> = {
  bicycle: '',
  boda: 'Pikipiki Credit',
  saloon: 'Gari Finance',
  pickup: 'Gari Finance',
  matatu: 'Umoja SACCO',
};

export function loanFor(id: VehicleId): Loan {
  const spec = VEHICLES[id];
  const principal = spec.price * (1 - spec.deposit);
  const total = Math.round(principal * (1 + spec.loanRate));
  return { vehicle: id, lender: LENDERS[id], balance: total, daily: Math.round(total / spec.loanDays), arrears: 0, missed: 0 };
}

export function newCareer(): Career {
  return {
    wallet: 500,
    owned: ['bicycle'],
    vehicle: 'bicycle',
    upgrades: { bicycle: { ...NO_UPGRADES }, boda: { ...NO_UPGRADES }, saloon: { ...NO_UPGRADES }, pickup: { ...NO_UPGRADES }, matatu: { ...NO_UPGRADES } },
    licences: [],
    fuel: { bicycle: 0, boda: 0, saloon: 0, pickup: 0, matatu: 0 },
    loans: [],
    day: 0,
    trips: 0,
    rides: 0,
    energy: 100,
    docs: [],
    story: 0,
    ratingSum: 0,
    ratingCount: 0,
    bestCombo: 0,
    history: [
      { text: 'Cash in hand', amount: 500, time: 0 },
      { text: 'Second-hand bicycle from a cousin', amount: 0, time: 0 },
    ],
  };
}

export function rating(c: Career): number {
  return c.ratingCount ? c.ratingSum / c.ratingCount : 5;
}

export function addMoney(c: Career, amount: number, text: string, time: number): Career {
  const history = [{ text, amount, time }, ...c.history].slice(0, 60);
  return { ...c, wallet: c.wallet + amount, history };
}

export type BuyMode = 'cash' | 'loan';

/** Why a vehicle cannot be bought this way, or null. */
export function cannotBuy(c: Career, id: VehicleId, mode: BuyMode): string | null {
  const spec = VEHICLES[id];
  if (c.owned.includes(id)) return 'Owned';
  if (spec.licence && !c.licences.includes(spec.licence)) return `Needs class ${spec.licence} licence`;
  const doc = VEHICLE_DOCS[id].find((d) => !c.docs.includes(d));
  if (doc) return `Needs ${DOCS[doc].name.toLowerCase()}`;
  if (mode === 'loan') {
    if (spec.pedal) return 'Cash only';
    if (c.loans.some((l) => l.arrears > 0)) return 'Clear your loan arrears first';
    const deposit = Math.round(spec.price * spec.deposit);
    if (c.wallet < deposit) return `Deposit KSh ${deposit.toLocaleString()}`;
    return null;
  }
  if (c.wallet < spec.price) return `KSh ${spec.price.toLocaleString()}`;
  return null;
}

export function buyVehicle(c: Career, id: VehicleId, time: number, mode: BuyMode = 'cash'): Career | null {
  if (cannotBuy(c, id, mode)) return null;
  const spec = VEHICLES[id];
  if (mode === 'cash') {
    const paid = addMoney(c, -spec.price, `Bought ${spec.name}`, time);
    return { ...paid, owned: [...c.owned, id], vehicle: id };
  }
  const deposit = Math.round(spec.price * spec.deposit);
  const loan = loanFor(id);
  const paid = addMoney(c, -deposit, `Deposit on ${spec.name} (${loan.lender}, KSh ${loan.daily.toLocaleString()}/day)`, time);
  return { ...paid, owned: [...c.owned, id], vehicle: id, loans: [...c.loans, loan] };
}

/** Clear a loan in one payment. */
export function payOffLoan(c: Career, id: VehicleId, time: number): Career | null {
  const loan = c.loans.find((l) => l.vehicle === id);
  if (!loan) return null;
  const due = loan.balance + loan.arrears;
  if (c.wallet < due) return null;
  const paid = addMoney(c, -due, `Paid off ${loan.lender} loan`, time);
  return { ...paid, loans: c.loans.filter((l) => l !== loan) };
}

// ---------- Days, running costs and loans ----------

/** Game day number; days turn over at midnight. */
export function dayOf(time: number): number {
  return Math.floor(time / DAY_LENGTH + 0.4);
}

export type DayEvent =
  | { type: 'paid'; text: string; amount: number }
  | { type: 'missed'; loan: Loan }
  | { type: 'repossessed'; vehicle: VehicleId };

/** Late fee added to arrears for each missed day. */
export const LATE_FEE = 0.1;
/** Rent for a one-room mabati house in Mathare (about KSh 2,500 a month), charged every night. */
export const RENT = { daily: 85, text: 'Rent: mabati room in Mathare' };

/** Sleeping away from home (at a stage, in a kiosk) restores only this much energy. */
export const ROUGH_SLEEP = 50;

// ---------- Documents and gear ----------

export type DocId = 'smartdl' | 'gear' | 'conduct' | 'badge';

export interface DocSpec {
  id: DocId;
  name: string;
  price: number;
  why: string;
  needs?: LicenceClass; // only after this licence
}

/** What Kenyan riders and drivers need besides the licence test, with what each costs. */
export const DOCS: Record<DocId, DocSpec> = {
  smartdl: { id: 'smartdl', name: 'NTSA smart driving licence card', price: 3_050, why: 'The card itself, 3 years. Needed before you can register any vehicle in your name.', needs: 'A' },
  gear: { id: 'gear', name: 'Helmet and reflector jacket', price: 3_500, why: 'The law for every boda rider, and a passenger helmet too.', needs: 'A' },
  conduct: { id: 'conduct', name: 'Certificate of good conduct', price: 1_050, why: 'DCI police clearance. Ride-hail apps and SACCOs ask for it.' },
  badge: { id: 'badge', name: 'NTSA PSV badge', price: 1_500, why: 'Needed to carry paying passengers in a car or matatu.', needs: 'B' },
};

/** Why a document or piece of gear cannot be bought, or null. */
export function cannotGetDoc(c: Career, id: DocId): string | null {
  const d = DOCS[id];
  if (c.docs.includes(id)) return 'Done';
  if (d.needs && !c.licences.includes(d.needs)) return `Needs class ${d.needs} first`;
  if (c.wallet < d.price) return `KSh ${d.price.toLocaleString()}`;
  return null;
}

export function getDoc(c: Career, id: DocId, time: number): Career | null {
  if (cannotGetDoc(c, id)) return null;
  const paid = addMoney(c, -DOCS[id].price, DOCS[id].name, time);
  return { ...paid, docs: [...c.docs, id] };
}

/** Documents a vehicle needs before you can buy it, beyond the licence. */
const VEHICLE_DOCS: Record<VehicleId, DocId[]> = {
  bicycle: [],
  boda: ['smartdl', 'gear'],
  saloon: ['smartdl'],
  pickup: ['smartdl'],
  matatu: ['smartdl', 'badge', 'conduct'],
};

/** Documents a kind of job needs. */
export const JOB_DOCS: Record<JobType, DocId[]> = { delivery: [], ride: ['badge', 'conduct'], route: ['badge'], cargo: [] };
/** Missed days before the lender takes the vehicle back. */
export const REPOSSESS_AFTER = 3;

/**
 * Charge each day's running costs and loan repayments since the last charge.
 * Running costs always come out (the wallet can go negative). A repayment that
 * cannot be met becomes arrears with a late fee; after REPOSSESS_AFTER missed
 * days a financed car, pickup or matatu is repossessed.
 */
export function settleDays(c: Career, time: number, atHome = true): { career: Career; events: DayEvent[] } {
  const today = dayOf(time);
  let career = c;
  const events: DayEvent[] = [];
  for (let d = c.day + 1; d <= today; d++) {
    career = addMoney(career, -RENT.daily, RENT.text, time);
    events.push({ type: 'paid', text: RENT.text, amount: RENT.daily });
    career = { ...career, energy: atHome ? 100 : Math.max(career.energy, ROUGH_SLEEP) }; // a night's sleep
    for (const id of career.owned) {
      const spec = VEHICLES[id];
      career = addMoney(career, -spec.dailyCost, `${spec.dailyCostText} (${id})`, time);
      events.push({ type: 'paid', text: spec.dailyCostText, amount: spec.dailyCost });
    }
    const loans: Loan[] = [];
    for (const loan of career.loans) {
      const due = Math.min(loan.balance, loan.daily) + loan.arrears;
      if (career.wallet >= due) {
        career = addMoney(career, -due, `${loan.lender} repayment`, time);
        events.push({ type: 'paid', text: `${loan.lender} repayment`, amount: due });
        const balance = loan.balance - Math.min(loan.balance, loan.daily);
        if (balance > 0) loans.push({ ...loan, balance, arrears: 0, missed: 0 });
      } else {
        const fee = Math.round(loan.daily * LATE_FEE);
        const next = { ...loan, arrears: loan.arrears + loan.daily + fee, missed: loan.missed + 1, balance: loan.balance - Math.min(loan.balance, loan.daily) };
        events.push({ type: 'missed', loan: next });
        if (next.missed >= REPOSSESS_AFTER) {
          events.push({ type: 'repossessed', vehicle: loan.vehicle });
          const owned = career.owned.filter((v) => v !== loan.vehicle);
          career = { ...career, owned, vehicle: owned.includes(career.vehicle) ? career.vehicle : 'bicycle' };
          career = addMoney(career, 0, `${VEHICLES[loan.vehicle].name} repossessed by ${loan.lender}`, time);
          continue;
        }
        loans.push(next);
      }
    }
    career = { ...career, loans };
  }
  return { career: { ...career, day: Math.max(c.day, today) }, events };
}

// ---------- Fuel ----------

/** Litres burned over `metres`, more under hard throttle or nitro, plus idling. */
export function fuelUsed(id: VehicleId, metres: number, throttle: number, boosting: boolean, dt: number): number {
  const spec = VEHICLES[id];
  const load = 0.75 + 0.45 * Math.max(0, throttle) + (boosting ? 1.2 : 0);
  const idle = (spec.litresPer100km * 0.08) / 3600; // litres per second at idle
  return (metres / 100_000) * spec.litresPer100km * load + idle * dt;
}

/** Energy (0..100) the rider uses per second: pedalling is hard work, driving only a little. */
export function energyUsed(id: VehicleId, throttle: number, boosting: boolean, dt: number): number {
  const legs = VEHICLES[id].pedal ? 0.24 * Math.max(0, throttle) + (boosting ? 0.8 : 0) : 0;
  return (0.04 + legs) * dt;
}

/** Below this energy the rider is exhausted and can only crawl. */
export const TIRED = 8;

/** Food from roadside kiosks and kibandas. */
export const FOOD = [
  { id: 'chai', name: 'Chai na mandazi', price: 60, energy: 30 },
  { id: 'chapati', name: 'Chapati na maharagwe', price: 130, energy: 60 },
  { id: 'ugali', name: 'Ugali, sukuma na nyama', price: 250, energy: 100 },
] as const;

export function eat(c: Career, foodId: string, time: number): Career | null {
  const f = FOOD.find((x) => x.id === foodId);
  if (!f || c.wallet < f.price || c.energy >= 100) return null;
  const fed = addMoney(c, -f.price, f.name, time);
  return { ...fed, energy: Math.min(100, c.energy + f.energy) };
}

/** Litres a jerrycan delivery brings, and its call-out fee. */
export const JERRYCAN = { litres: 5, fee: 300 };

// ---------- Offers ----------

export type DeliveryKind = 'standard' | 'express' | 'fragile';

export interface Offer {
  id: number;
  type: JobType;
  kind: DeliveryKind | 'ride' | 'route' | 'cargo';
  title: string;
  detail: string;
  from: Spot;
  to: Spot;
  stops: Spot[]; // matatu route stops, in order (ends with `to`)
  passengers: number;
  tonnes: number; // cargo weight
  pay: number; // gross fare shown on the phone, before the app's commission
  timeLimit: number;
  expires: number; // game time when the offer disappears
}

const NAMES = ['Wanjiru', 'Otieno', 'Achieng', 'Kamau', 'Njeri', 'Mutua', 'Akinyi', 'Kiprop', 'Halima', 'Baraka', 'Wambui', 'Omondi', 'Chebet', 'Mwangi', 'Zawadi', 'Juma'];
const PARCELS = ['Documents', 'Lunch order', 'Phone repair', 'Pharmacy order', 'Cake', 'Spare parts', 'Groceries', 'Flowers', 'Laptop', 'Shoes'];
const ROUTE_NAMES = ['CBD Loop', 'Uhuru Express', 'River Road Shuttle', 'Kenyatta Line', 'Moi Avenue Run', 'Railways Link'];
const CARGO: [string, number][] = [
  ['Cement bags', 1.0], ['Mitumba bales', 0.6], ['Bottled water', 0.8], ['Office furniture', 0.4],
  ['Vegetables for a hotel', 0.5], ['Hardware stock', 0.7], ['Mattresses', 0.3], ['Electronics cartons', 0.35],
];

/**
 * Fares in KSh. Deliveries and rides follow app pricing in Nairobi (base fare,
 * per-km rate, minimum fare); the app keeps a commission. Matatu fares are per
 * passenger. Cargo follows pickup hire rates for short moves in town.
 */
export const PAY = {
  deliveryBase: 110,
  deliveryPerKm: 45,
  deliveryMin: 150,
  rideBase: 120,
  ridePerKm: 48,
  ridePerMin: 5,
  rideMin: 250,
  routeFare: 70, // per boarding passenger
  routeBonus: 0,
  cargoBase: 1_500,
  cargoPerKm: 180,
  cargoPerTonne: 900,
  timeBonus: 1, // per spare second on deliveries (customer tip)
};

/** Share of each fare the app keeps. Matatus pay the SACCO a daily levy instead. */
export const COMMISSION: Record<JobType, number> = { delivery: 0.15, ride: 0.18, route: 0, cargo: 0.1 };
export const APP_NAMES: Record<JobType, string> = { delivery: 'Haraka', ride: 'Safiri', route: 'Stage', cargo: 'Mizigo' };

export const KIND_PAY: Record<DeliveryKind, number> = { standard: 1, express: 1.6, fragile: 1.4 };
export const KIND_TIME: Record<DeliveryKind, number> = { standard: 1, express: 0.7, fragile: 1.15 };

function streetLabel(s: Spot): string {
  return s.name ?? 'a side street';
}

function farSpot(rng: () => number, all: Spot[], origin: Vec2, min: number, max: number): Spot {
  // On a big map most spots are far away: choose among the ones in range.
  const inRange = all.filter((s) => Math.abs(s.x - origin.x) <= max && Math.abs(s.z - origin.z) <= max);
  const spots = inRange.length ? inRange : all;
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

const round10 = (n: number) => Math.round(n / 10) * 10;

export function makeOffer(rng: () => number, spots: Spot[], type: JobType, near: Vec2, id: number, now: number, vehicle: VehicleId): Offer {
  const speed = VEHICLES[vehicle].avgSpeed;
  const expires = now + 20 + rng() * 25; // other riders are waiting for it too
  const base = { id, type, passengers: 0, tonnes: 0, expires };
  if (type === 'delivery') {
    const legs = VEHICLES[vehicle].pedal; // bicycle couriers get the short hops
    const from = farSpot(rng, spots, near, legs ? 80 : 120, legs ? 350 : 500);
    const to = farSpot(rng, spots, from, legs ? 250 : 350, legs ? 900 : 1300);
    const roll = rng();
    const kind: DeliveryKind = roll < 0.2 ? 'express' : roll < 0.4 ? 'fragile' : 'standard';
    const km = (distance(near, from) + distance(from, to)) / 1000;
    const pay = round10(Math.max(PAY.deliveryMin, PAY.deliveryBase + km * PAY.deliveryPerKm) * KIND_PAY[kind]);
    const timeLimit = Math.round((25 + (km * 1000 * 1.35) / speed) * KIND_TIME[kind]);
    const label = kind === 'standard' ? '' : `${kind === 'express' ? 'Express' : 'Fragile'} · `;
    return {
      ...base, kind, title: `${label}${pick(rng, PARCELS)}`, detail: `${streetLabel(from)} → ${streetLabel(to)}`,
      from, to, stops: [to], pay, timeLimit,
    };
  }
  if (type === 'ride') {
    const from = farSpot(rng, spots, near, 100, 450);
    const to = farSpot(rng, spots, from, 400, 1600);
    const metres = distance(from, to) * 1.3;
    const minutes = metres / 7 / 60;
    const passengers = 1 + Math.floor(rng() * 3);
    const pay = round10(Math.max(PAY.rideMin, PAY.rideBase + (metres / 1000) * PAY.ridePerKm + minutes * PAY.ridePerMin));
    const timeLimit = Math.round(40 + ((distance(near, from) + distance(from, to)) * 1.35) / speed);
    return {
      ...base, kind: 'ride', title: `${pick(rng, NAMES)}${passengers > 1 ? ` +${passengers - 1}` : ''}`,
      detail: `${streetLabel(from)} → ${streetLabel(to)}`, from, to, stops: [to], passengers, pay, timeLimit,
    };
  }
  if (type === 'cargo') {
    const from = farSpot(rng, spots, near, 150, 600);
    const to = farSpot(rng, spots, from, 500, 1800);
    const [what, tonnes] = pick(rng, CARGO);
    const km = distance(from, to) / 1000;
    const pay = round10(PAY.cargoBase + km * PAY.cargoPerKm + tonnes * PAY.cargoPerTonne);
    const timeLimit = Math.round(90 + ((distance(near, from) + distance(from, to)) * 1.4) / speed);
    return {
      ...base, kind: 'cargo', title: `${what} · ${tonnes} t`, detail: `${streetLabel(from)} → ${streetLabel(to)}`,
      from, to, stops: [to], tonnes, pay, timeLimit,
    };
  }
  // Matatu route: four to six stages spread across town.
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
    ...base, kind: 'route', title: pick(rng, ROUTE_NAMES),
    detail: `${count} stages · ${streetLabel(stops[0])} → ${streetLabel(stops[stops.length - 1])}`,
    from: stops[0], to: stops[stops.length - 1], stops,
    pay: round10(PAY.routeFare * 3 * (count - 1)), // typical takings, shown as an estimate
    timeLimit,
  };
}

/** How busy the apps are at this time of day: lunch and the evening rush are best, nights are dead. */
export function demandAt(time: number): number {
  const h = ((time / DAY_LENGTH + 0.4) % 1) * 24;
  if (h >= 12 && h < 14) return 1;
  if (h >= 17 && h < 20.5) return 1;
  if (h >= 7 && h < 9.5) return 0.75;
  if (h >= 22 || h < 6) return 0.12;
  return 0.4;
}

/** Order flow: chance per app of a new offer each refresh (every 3 s), at full demand and trust. */
export const MARKET = { chance: 0.12, maxPerType: 2 };

/** How much the apps trust you: new riders and low ratings are sent fewer orders. */
export function trust(stars: number, trips: number): number {
  return Math.min(1, 0.55 + trips * 0.03) * Math.max(0.3, Math.min(1, (stars - 2.5) / 2.5));
}

/**
 * Drop expired offers and, now and then, add a new one. Orders are scarce: they
 * come in by chance, more at rush hour, fewer to new or badly rated riders.
 */
export function refreshOffers(
  offers: Offer[],
  rng: () => number,
  spots: Spot[],
  near: Vec2,
  now: number,
  vehicle: VehicleId,
  nextId: () => number,
  stars = 5,
  trips = 0,
): { offers: Offer[]; added: Offer[] } {
  const kept = offers.filter((o) => o.expires > now);
  const added: Offer[] = [];
  const chance = MARKET.chance * demandAt(now) * trust(stars, trips);
  for (const type of ['delivery', 'ride', 'route', 'cargo'] as JobType[]) {
    if (kept.filter((o) => o.type === type).length >= MARKET.maxPerType) continue;
    if (rng() < chance) added.push(makeOffer(rng, spots, type, near, nextId(), now, vehicle));
  }
  return { offers: [...kept, ...added], added };
}

/** Did another rider or driver grab the order first? Likelier with a poor rating. Matatu routes are yours. */
export function beatenToIt(offer: Offer, stars: number, rng: () => number): boolean {
  if (offer.type === 'route') return false;
  return rng() < Math.min(0.5, Math.max(0.1, 0.35 - (stars - 4) * 0.2));
}

/** Why the current vehicle cannot take this offer, or null if it can. */
export function cannotTake(offer: Offer, vehicle: VehicleId, docs?: DocId[]): string | null {
  const spec = VEHICLES[vehicle];
  if (spec.jobs.includes(offer.type)) {
    const missing = docs && JOB_DOCS[offer.type].find((d) => !docs.includes(d));
    if (missing) return `Needs ${DOCS[missing].name.toLowerCase()}`;
    if (offer.type === 'ride' && offer.passengers > spec.seats) return `Needs ${offer.passengers} seats`;
    if (offer.type === 'cargo' && offer.tonnes > spec.payload) return `Needs ${offer.tonnes} t payload`;
    return null;
  }
  if (offer.type === 'ride') return 'Needs a car';
  if (offer.type === 'route') return 'Needs a matatu';
  if (offer.type === 'cargo') return 'Needs a pickup';
  return `Not for a ${spec.name.toLowerCase()}`;
}

/** What the driver keeps of a fare, and the app's cut. */
export function afterCommission(type: JobType, gross: number): { net: number; fee: number } {
  const fee = Math.round(gross * COMMISSION[type]);
  return { net: gross - fee, fee };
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
  reach: 6.5, // metres from the point that counts as arrived (big vehicles park further out)
  stopSpeed: 2.5, // must be at or below this to load passengers (m/s)
  holdTime: 1.2, // seconds to wait while people get in or out
  loadTime: 3, // seconds to load or unload cargo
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

/** Tonnes on board right now. */
export function jobLoad(job: Job | null): number {
  return job && job.offer.type === 'cargo' && job.phase === 'dropoff' ? job.offer.tonnes : 0;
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
      const pay = Math.round(o.pay * intact);
      const stars = Math.max(1, 5 - j.damage);
      events.push({ type: 'complete', pay, stars, tip });
      return { job: null, events };
    }
    return { job: j, events };
  }

  // Everything else: stop properly and wait while people or goods get on and off.
  const stopped = near && Math.abs(speed) <= JOB.stopSpeed;
  j.hold = stopped ? j.hold + dt : 0;
  const loaded = j.hold >= (o.type === 'cargo' ? JOB.loadTime : JOB.holdTime);

  if (o.type === 'cargo') {
    if (loaded && j.phase === 'pickup') {
      j.phase = 'dropoff';
      j.hold = 0;
      events.push({ type: 'picked-up' });
    } else if (loaded && j.phase === 'dropoff') {
      const late = j.timeLeft < 0;
      const damaged = Math.max(0.4, 1 - j.damage * 0.15);
      const pay = Math.round(o.pay * damaged * (late ? 0.75 : 1));
      events.push({ type: 'complete', pay, stars: Math.max(1, 5 - j.damage - (late ? 1 : 0)), tip: 0 });
      return { job: null, events };
    }
    return { job: j, events };
  }

  if (o.type === 'ride') {
    if (loaded && j.phase === 'pickup') {
      j.phase = 'dropoff';
      j.hold = 0;
      events.push({ type: 'boarded', count: o.passengers, fare: 0 });
    } else if (loaded && j.phase === 'dropoff') {
      const late = j.timeLeft < 0;
      const stars = Math.max(1, 5 - j.damage - (late ? 1 : 0));
      const tip = stars === 5 && rng() < 0.4 ? round10(o.pay * 0.1) : 0;
      events.push({ type: 'alighted', count: o.passengers });
      events.push({ type: 'complete', pay: o.pay, stars, tip });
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
      const on = Math.min(room, 1 + Math.floor(rng() * 6));
      j.aboard += on;
      const fare = on * PAY.routeFare;
      j.earned += fare;
      events.push({ type: 'boarded', count: on, fare });
      j.stop += 1;
      j.hold = 0;
    } else {
      const stars = Math.max(1, 5 - j.damage);
      events.push({ type: 'complete', pay: PAY.routeBonus, stars, tip: 0 });
      return { job: null, events };
    }
  }
  return { job: j, events };
}

// ---------- Driving test ----------

export interface DrivingTest {
  cls: LicenceClass;
  points: Spot[];
  stopAt: boolean[]; // checkpoints where a full stop is required
  index: number;
  hold: number;
  score: number;
  faults: string[];
  overSpeed: number; // seconds spent over the limit since the last fault
  timeLeft: number;
}

export const TEST = {
  limit: 50 / 3.6, // 50 km/h in town, in m/s
  passMark: 70,
  stopHold: 2,
  crash: 25,
  speeding: 5, // per 2 seconds over the limit
  missedStop: 15,
};

export function startTest(cls: LicenceClass, rng: () => number, spots: Spot[], near: Vec2): DrivingTest {
  const points: Spot[] = [];
  let at: Vec2 = near;
  for (let i = 0; i < 5; i++) {
    const s = farSpot(rng, spots, at, i === 0 ? 60 : 150, i === 0 ? 250 : 400);
    points.push(s);
    at = s;
  }
  const stopAt = points.map((_, i) => i === 1 || i === 3 || i === points.length - 1);
  return { cls, points, stopAt, index: 0, hold: 0, score: 100, faults: [], overSpeed: 0, timeLeft: Math.round(60 + (routeLength([near, ...points]) * 1.5) / 8) };
}

export type TestEvent = { type: 'checkpoint' } | { type: 'fault'; text: string; points: number } | { type: 'passed'; score: number } | { type: 'failed'; score: number; reason: string };

export function stepTest(t: DrivingTest, at: Vec2, speed: number, dt: number, crashed: boolean): { test: DrivingTest | null; events: TestEvent[] } {
  const events: TestEvent[] = [];
  const n: DrivingTest = { ...t, faults: [...t.faults], timeLeft: t.timeLeft - dt };
  const fault = (text: string, points: number) => {
    n.score -= points;
    n.faults.push(text);
    events.push({ type: 'fault', text, points });
  };
  if (crashed) fault('Collision', TEST.crash);
  if (Math.abs(speed) > TEST.limit) {
    n.overSpeed += dt;
    if (n.overSpeed >= 2) {
      n.overSpeed = 0;
      fault('Over 50 km/h', TEST.speeding);
    }
  } else n.overSpeed = Math.max(0, n.overSpeed - dt);

  const target = n.points[n.index];
  const near = distance(at, target) <= JOB.reach + 1;
  const mustStop = n.stopAt[n.index];
  if (near) {
    if (!mustStop) {
      n.index += 1;
      events.push({ type: 'checkpoint' });
    } else if (Math.abs(speed) <= 0.6) {
      n.hold += dt;
      if (n.hold >= TEST.stopHold) {
        n.index += 1;
        n.hold = 0;
        events.push({ type: 'checkpoint' });
      }
    }
  } else if (n.hold > 0) {
    // Rolled away before the stop was complete.
    n.hold = 0;
    fault('Did not stop fully', TEST.missedStop);
  }
  if (n.score < TEST.passMark) {
    events.push({ type: 'failed', score: n.score, reason: 'Too many faults' });
    return { test: null, events };
  }
  if (n.timeLeft <= 0) {
    events.push({ type: 'failed', score: n.score, reason: 'Ran out of time' });
    return { test: null, events };
  }
  if (n.index >= n.points.length) {
    events.push({ type: 'passed', score: n.score });
    return { test: null, events };
  }
  return { test: n, events };
}

// ---------- Near-miss streak ----------

export interface Streak {
  combo: number;
  timer: number;
  best: number;
}

export const STREAK = { window: 3, reward: 10, nitro: 0.15 };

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

// ---------- Life story ----------

export interface Chapter {
  title: string;
  from: string; // who sends the message
  text: string;
  goal: string;
  done(c: Career): boolean;
}

/** A hustler's road from a bicycle to owning a matatu and a pickup. */
export const STORY: Chapter[] = [
  {
    title: 'Kuja Nairobi', from: 'Mama',
    text: 'You have reached Nairobi with KSh 500 and your cousin\'s old bicycle. Your room in Mathare is KSh 85 a night. Eat, sleep at home, work hard, and call me.',
    goal: 'Finish 5 Haraka deliveries by bicycle', done: (c) => c.trips >= 5,
  },
  {
    title: 'Leseni ya pikipiki', from: 'Kevo (boda rider)',
    text: 'Bicycle money is small, my friend. Save for riding school, pass your class A test, then we talk about a boda.',
    goal: 'Get a class A licence (KSh 7,500)', done: (c) => c.licences.includes('A'),
  },
  {
    title: 'Karatasi', from: 'Kevo (boda rider)',
    text: 'Licence ni ya kwanza tu. Pay NTSA for the smart DL card, and buy a helmet and reflector jacket. Police at Globe roundabout check everything.',
    goal: 'Get the smart DL card, helmet and jacket (Leseni app)', done: (c) => c.docs.includes('smartdl') && c.docs.includes('gear'),
  },
  {
    title: 'Boda ya kwanza', from: 'Pikipiki Credit',
    text: 'Congratulations on your licence. Pay a 10% deposit (KSh 13,500) and ride away a new 150cc boda. Repayments are daily, no excuses.',
    goal: 'Get a boda on loan or in cash', done: (c) => c.owned.includes('boda'),
  },
  {
    title: 'Hustle', from: 'Mama',
    text: 'I hear you have a pikipiki now! Do not miss the loan payments, they will take it. Build your name on the apps.',
    goal: 'Reach 40 trips with a rating of 4.5 or more', done: (c) => c.trips >= 40 && rating(c) >= 4.5,
  },
  {
    title: 'Gari ndogo', from: 'Leseni Driving School',
    text: 'Ready for four wheels? Class B lessons and test: KSh 15,000.',
    goal: 'Get a class B licence', done: (c) => c.licences.includes('B'),
  },
  {
    title: 'Safiri driver', from: 'Gari Finance',
    text: 'A clean used saloon for ride-hailing: 10% down, daily repayments. Safiri will also want your PSV badge and a certificate of good conduct.',
    goal: 'Own a saloon, with a PSV badge and good conduct', done: (c) => c.owned.includes('saloon') && c.docs.includes('badge') && c.docs.includes('conduct'),
  },
  {
    title: 'Jina kwa apps', from: 'Kevo',
    text: 'The SACCO wants 10 ride-hail trips on your record before PSV training. Keep your stars high.',
    goal: 'Finish 10 Safiri rides', done: (c) => c.rides >= 10,
  },
  {
    title: 'Biashara', from: 'Uncle Njoro',
    text: 'Matatu or pickup? A matatu brings daily fares; a pickup moves goods for shops and hotels. Choose your road.',
    goal: 'Own a pickup or a matatu', done: (c) => c.owned.includes('pickup') || c.owned.includes('matatu'),
  },
  {
    title: 'Mwenye fleet', from: 'Mama',
    text: 'People in the village say you are now a big man in Nairobi. Finish paying, and the logbooks are yours.',
    goal: 'Own a pickup and a matatu with no loans', done: (c) => c.owned.includes('pickup') && c.owned.includes('matatu') && c.loans.length === 0,
  },
];

/** Chapters finished since the last check; the caller shows the next chapter's message. */
export function advanceStory(c: Career): { career: Career; finished: Chapter[] } {
  const finished: Chapter[] = [];
  let story = c.story;
  while (story < STORY.length && STORY[story].done(c)) finished.push(STORY[story++]);
  return { career: story === c.story ? c : { ...c, story }, finished };
}
