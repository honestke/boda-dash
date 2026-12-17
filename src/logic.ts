// Pure game rules: no Three.js, no DOM. Everything here is unit tested.

export interface Vec2 {
  x: number;
  z: number;
}

export interface Box {
  x: number; // centre
  z: number; // centre
  w: number; // size along x
  d: number; // size along z
  h: number; // height (render only)
}

// ---------- Random ----------

/** Small seeded generator so a city can be rebuilt exactly from its seed. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- City ----------

export interface CityConfig {
  blocks: number; // blocks per side
  blockSize: number;
  roadWidth: number;
}

export const DEFAULT_CITY: CityConfig = { blocks: 8, blockSize: 24, roadWidth: 10 };

export interface City {
  config: CityConfig;
  size: number; // world spans 0..size on both axes (road centre to road centre)
  blocks: Box[]; // raised pavement under each block
  buildings: Box[];
  spots: Vec2[]; // pickup / drop-off points, always on a road
}

export function cellSize(c: CityConfig): number {
  return c.blockSize + c.roadWidth;
}

export function generateCity(seed: number, config: CityConfig = DEFAULT_CITY): City {
  const rng = makeRng(seed);
  const cell = cellSize(config);
  const size = config.blocks * cell;
  const blocks: Box[] = [];
  const buildings: Box[] = [];
  const spots: Vec2[] = [];
  const lot = config.blockSize / 2;
  const margin = 1.4;
  const mid = (config.blocks - 1) / 2;

  for (let i = 0; i < config.blocks; i++) {
    for (let j = 0; j < config.blocks; j++) {
      const cx = (i + 0.5) * cell;
      const cz = (j + 0.5) * cell;
      blocks.push({ x: cx, z: cz, w: config.blockSize, d: config.blockSize, h: 0.3 });

      // Downtown towers in the middle, low houses at the edges.
      const centrality = 1 - Math.max(Math.abs(i - mid), Math.abs(j - mid)) / (mid + 0.5);
      const floors = 1 + Math.floor(centrality * 9);

      // Some blocks are one big tower, the rest are split into four lots.
      if (centrality > 0.6 && rng() < 0.35) {
        const s = config.blockSize - margin * 2;
        buildings.push({ x: cx, z: cz, w: s, d: s, h: 3 * (floors + 4 + Math.floor(rng() * 8)) });
        continue;
      }
      for (let a = 0; a < 2; a++) {
        for (let b = 0; b < 2; b++) {
          if (rng() < 0.14) continue; // small park
          const w = lot - margin * 2 - rng() * 2.5;
          const d = lot - margin * 2 - rng() * 2.5;
          buildings.push({
            x: cx + (a - 0.5) * lot,
            z: cz + (b - 0.5) * lot,
            w,
            d,
            h: 3 * (1 + Math.floor(rng() * (floors + 2))),
          });
        }
      }
    }
  }

  // Midpoint of every road segment between two junctions.
  for (let k = 0; k <= config.blocks; k++) {
    for (let j = 0; j < config.blocks; j++) {
      spots.push({ x: k * cell, z: (j + 0.5) * cell });
      spots.push({ x: (j + 0.5) * cell, z: k * cell });
    }
  }

  return { config, size, blocks, buildings, spots };
}

// ---------- Bike ----------

export interface Bike {
  x: number;
  z: number;
  heading: number; // radians, 0 = facing +z
  speed: number; // units per second, negative when reversing
}

export interface Controls {
  throttle: number; // -1 (brake / reverse) .. 1 (gas)
  steer: number; // -1 (right) .. 1 (left)
}

export const BIKE = {
  radius: 0.9,
  maxSpeed: 24,
  maxReverse: 6,
  accel: 15,
  brake: 28,
  drag: 4,
  turnRate: 2.6,
  crashKeep: 0.25, // share of speed kept after hitting a wall
};

export interface BikeStats {
  maxSpeed: number;
  maxReverse: number;
  accel: number;
  brake: number;
  drag: number;
  turnRate: number;
  nitroCapacity: number; // seconds of boost from a full tank
}

export const BASE_STATS: BikeStats = {
  maxSpeed: BIKE.maxSpeed,
  maxReverse: BIKE.maxReverse,
  accel: BIKE.accel,
  brake: BIKE.brake,
  drag: BIKE.drag,
  turnRate: BIKE.turnRate,
  nitroCapacity: 2.5,
};

export const NITRO = {
  speedMult: 1.4,
  accelMult: 2,
  recharge: 0.04, // share of the tank refilled per second
};

export function forward(heading: number): Vec2 {
  return { x: Math.sin(heading), z: Math.cos(heading) };
}

export function stepBike(
  bike: Bike,
  input: Controls,
  dt: number,
  stats: BikeStats = BASE_STATS,
  boosting = false,
): Bike {
  let speed = bike.speed;
  const t = clamp(input.throttle, -1, 1);
  const top = stats.maxSpeed * (boosting ? NITRO.speedMult : 1);

  if (boosting) {
    speed += stats.accel * NITRO.accelMult * dt;
  } else if (t > 0) {
    speed += stats.accel * t * dt;
  } else if (t < 0) {
    // Brake first, then reverse slowly once stopped.
    speed += (speed > 0.5 ? stats.brake : stats.accel * 0.5) * t * dt;
  } else {
    const drop = stats.drag * dt;
    speed = Math.abs(speed) <= drop ? 0 : speed - Math.sign(speed) * drop;
  }
  // Above top speed after a boost ends, the bike eases back down instead of snapping.
  if (speed > top) speed = bike.speed > top ? Math.max(top, bike.speed - stats.brake * 0.5 * dt) : top;
  speed = Math.max(speed, -stats.maxReverse);

  // Steering needs movement, and is softer at high speed.
  const grip = Math.min(1, Math.abs(speed) / 6) * (1 - 0.35 * Math.min(1, Math.abs(speed) / stats.maxSpeed));
  const heading = bike.heading + clamp(input.steer, -1, 1) * stats.turnRate * grip * Math.sign(speed) * dt;

  const f = forward(heading);
  return { x: bike.x + f.x * speed * dt, z: bike.z + f.z * speed * dt, heading, speed };
}

/** Nitro tank, 0..1. Boost only runs while the button is held and the tank has fuel. */
export function updateNitro(
  nitro: number,
  wantBoost: boolean,
  speed: number,
  dt: number,
  stats: BikeStats = BASE_STATS,
): { nitro: number; boosting: boolean } {
  const boosting = wantBoost && nitro > 0 && speed > 2;
  const next = boosting ? nitro - dt / stats.nitroCapacity : nitro + NITRO.recharge * dt;
  return { nitro: clamp(next, 0, 1), boosting };
}

// ---------- Collisions ----------

/** Push a circle out of a box. Returns the corrected position, or null if they do not touch. */
export function pushOut(p: Vec2, r: number, box: Box): Vec2 | null {
  const hw = box.w / 2;
  const hd = box.d / 2;
  const nx = clamp(p.x, box.x - hw, box.x + hw);
  const nz = clamp(p.z, box.z - hd, box.z + hd);
  const dx = p.x - nx;
  const dz = p.z - nz;
  const dist2 = dx * dx + dz * dz;
  if (dist2 >= r * r) return null;

  if (dist2 > 1e-9) {
    const dist = Math.sqrt(dist2);
    return { x: nx + (dx / dist) * r, z: nz + (dz / dist) * r };
  }
  // Centre is inside the box: leave by the nearest side.
  const exits = [
    { d: p.x - (box.x - hw), x: box.x - hw - r, z: p.z },
    { d: box.x + hw - p.x, x: box.x + hw + r, z: p.z },
    { d: p.z - (box.z - hd), x: p.x, z: box.z - hd - r },
    { d: box.z + hd - p.z, x: p.x, z: box.z + hd + r },
  ];
  exits.sort((a, b) => a.d - b.d);
  return { x: exits[0].x, z: exits[0].z };
}

/** Turn a world point into the local frame of something at (cx, cz) facing `heading`. */
function toLocal(p: Vec2, cx: number, cz: number, heading: number): Vec2 {
  const dx = p.x - cx;
  const dz = p.z - cz;
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

function toWorld(p: Vec2, cx: number, cz: number, heading: number): Vec2 {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: cx + p.x * c + p.z * s, z: cz - p.x * s + p.z * c };
}

/** pushOut for a box turned to `heading` (its length runs along its forward direction). */
export function pushOutRotated(
  p: Vec2,
  r: number,
  cx: number,
  cz: number,
  width: number,
  length: number,
  heading: number,
): Vec2 | null {
  const local = toLocal(p, cx, cz, heading);
  const out = pushOut(local, r, { x: 0, z: 0, w: width, d: length, h: 0 });
  return out ? toWorld(out, cx, cz, heading) : null;
}

/** Gap between a point and the edge of a turned box (0 when inside). */
export function gapToRotated(p: Vec2, cx: number, cz: number, width: number, length: number, heading: number): number {
  const l = toLocal(p, cx, cz, heading);
  const dx = Math.max(0, Math.abs(l.x) - width / 2);
  const dz = Math.max(0, Math.abs(l.z) - length / 2);
  return Math.hypot(dx, dz);
}

/** Keep the bike out of buildings and inside the city. */
export function collide(bike: Bike, city: City): { bike: Bike; crashed: boolean } {
  let p: Vec2 = { x: bike.x, z: bike.z };
  let crashed = false;
  for (const b of city.buildings) {
    if (Math.abs(p.x - b.x) > b.w / 2 + BIKE.radius || Math.abs(p.z - b.z) > b.d / 2 + BIKE.radius) continue;
    const out = pushOut(p, BIKE.radius, b);
    if (out) {
      p = out;
      crashed = true;
    }
  }
  const edge = city.config.roadWidth / 2 - BIKE.radius;
  const cx = clamp(p.x, -edge, city.size + edge);
  const cz = clamp(p.z, -edge, city.size + edge);
  if (cx !== p.x || cz !== p.z) crashed = true;
  p = { x: cx, z: cz };

  const speed = crashed ? bike.speed * BIKE.crashKeep : bike.speed;
  return { bike: { ...bike, x: p.x, z: p.z, speed }, crashed };
}

// ---------- Traffic ----------

export const CAR = {
  width: 2.1,
  length: 4.4,
  minCruise: 9,
  maxCruise: 15,
  accel: 8,
  brake: 22,
  lookAhead: 9, // how far ahead a car checks for something in its lane
  nearMissGap: 1.4, // passing closer than this at speed counts as a near miss
  nearMissSpeed: 14,
  nearMissCooldown: 2,
  stuckLimit: 2.5, // seconds blocked before a car gives up waiting
};

export interface Car {
  id: number;
  from: [number, number]; // junction grid coords
  to: [number, number];
  t: number; // 0..1 along the segment
  speed: number;
  cruise: number;
  x: number;
  z: number;
  heading: number;
  stuck: number;
  cooldown: number; // near-miss cooldown
  kind: number; // body style / colour index for rendering
}

function junction(city: City, g: [number, number]): Vec2 {
  const cell = cellSize(city.config);
  return { x: g[0] * cell, z: g[1] * cell };
}

function neighbours(city: City, g: [number, number]): [number, number][] {
  const n = city.config.blocks;
  const out: [number, number][] = [];
  if (g[0] > 0) out.push([g[0] - 1, g[1]]);
  if (g[0] < n) out.push([g[0] + 1, g[1]]);
  if (g[1] > 0) out.push([g[0], g[1] - 1]);
  if (g[1] < n) out.push([g[0], g[1] + 1]);
  return out;
}

/** Cars keep left, as on Kenyan roads. */
export function laneOffset(city: City): number {
  return city.config.roadWidth / 4;
}

function placeCar(car: Car, city: City): void {
  const a = junction(city, car.from);
  const b = junction(city, car.to);
  const heading = Math.atan2(b.x - a.x, b.z - a.z);
  const off = laneOffset(city);
  // Left of forward (sin h, cos h) is (cos h, -sin h).
  car.x = a.x + (b.x - a.x) * car.t + Math.cos(heading) * off;
  car.z = a.z + (b.z - a.z) * car.t - Math.sin(heading) * off;
  car.heading = heading;
}

export function spawnTraffic(rng: () => number, city: City, count: number, avoid?: Vec2): Car[] {
  const cars: Car[] = [];
  const n = city.config.blocks;
  let tries = 0;
  while (cars.length < count && tries++ < count * 20) {
    const from: [number, number] = [Math.floor(rng() * (n + 1)), Math.floor(rng() * (n + 1))];
    const opts = neighbours(city, from);
    const to = opts[Math.floor(rng() * opts.length)];
    const car: Car = {
      id: cars.length,
      from,
      to,
      t: 0.15 + rng() * 0.7,
      speed: 0,
      cruise: CAR.minCruise + rng() * (CAR.maxCruise - CAR.minCruise),
      x: 0,
      z: 0,
      heading: 0,
      stuck: 0,
      cooldown: 0,
      kind: Math.floor(rng() * 1000),
    };
    placeCar(car, city);
    car.speed = car.cruise;
    if (avoid && distance(car, avoid) < 25) continue;
    if (cars.some((c) => distance(c, car) < CAR.length * 2)) continue;
    cars.push(car);
  }
  return cars;
}

/** Is `p` in front of the car, inside its lane, within `range`? Returns the distance or Infinity. */
function aheadInLane(car: Car, p: Vec2, range: number, halfWidth: number): number {
  const l = toLocal(p, car.x, car.z, car.heading);
  if (l.z <= 0 || l.z > range || Math.abs(l.x) > halfWidth) return Infinity;
  return l.z;
}

/** Move every car one step along the road grid. Cars slow for anything in their lane. */
export function stepTraffic(cars: Car[], city: City, bike: Vec2, rng: () => number, dt: number): void {
  const cell = cellSize(city.config);
  for (const car of cars) {
    let gap = aheadInLane(car, bike, CAR.lookAhead, CAR.width / 2 + BIKE.radius);
    for (const other of cars) {
      if (other === car) continue;
      gap = Math.min(gap, aheadInLane(car, other, CAR.lookAhead, CAR.width));
    }
    const blocked = gap < CAR.length + 1.5;
    if (blocked) car.stuck += dt;
    else car.stuck = 0;

    // A car that has waited too long creeps through so junctions never lock up.
    const target = blocked && car.stuck < CAR.stuckLimit ? 0 : gap < CAR.lookAhead ? car.cruise * 0.5 : car.cruise;
    if (car.speed < target) car.speed = Math.min(target, car.speed + CAR.accel * dt);
    else car.speed = Math.max(target, car.speed - CAR.brake * dt);

    car.t += (car.speed * dt) / cell;
    while (car.t >= 1) {
      car.t -= 1;
      const opts = neighbours(city, car.to).filter((g) => g[0] !== car.from[0] || g[1] !== car.from[1]);
      const next = opts.length ? opts[Math.floor(rng() * opts.length)] : car.from;
      car.from = car.to;
      car.to = next;
    }
    car.cooldown = Math.max(0, car.cooldown - dt);
    placeCar(car, city);
  }
}

/** Push the bike off any car it touches. */
export function collideCars(bike: Bike, cars: Car[]): { bike: Bike; crashed: boolean } {
  let p: Vec2 = { x: bike.x, z: bike.z };
  let crashed = false;
  for (const car of cars) {
    if (Math.abs(p.x - car.x) > 4 || Math.abs(p.z - car.z) > 4) continue;
    const out = pushOutRotated(p, BIKE.radius, car.x, car.z, CAR.width, CAR.length, car.heading);
    if (out) {
      p = out;
      crashed = true;
      car.cooldown = CAR.nearMissCooldown; // a hit is never also a near miss
    }
  }
  if (!crashed) return { bike, crashed };
  return { bike: { ...bike, x: p.x, z: p.z, speed: bike.speed * BIKE.crashKeep }, crashed };
}

/** Count cars the bike just slipped past at speed without touching. */
export function nearMisses(bike: Bike, cars: Car[]): number {
  if (Math.abs(bike.speed) < CAR.nearMissSpeed) return 0;
  let count = 0;
  for (const car of cars) {
    if (car.cooldown > 0) continue;
    const gap = gapToRotated(bike, car.x, car.z, CAR.width, CAR.length, car.heading) - BIKE.radius;
    if (gap > 0.05 && gap < CAR.nearMissGap) {
      car.cooldown = CAR.nearMissCooldown;
      count++;
    }
  }
  return count;
}

// ---------- Deliveries ----------

export type Phase = 'pickup' | 'dropoff' | 'over';
export type JobKind = 'standard' | 'express' | 'fragile';

export interface Game {
  phase: Phase;
  kind: JobKind;
  pickup: Vec2;
  dropoff: Vec2;
  damage: number; // knocks a fragile parcel has taken
  timeLeft: number;
  score: number; // cash earned this shift, in KSh
  delivered: number;
  combo: number;
  comboTimer: number;
  bestCombo: number;
  nitro: number;
  seed: number;
}

export const RULES = {
  reach: 3.4, // how close counts as arrived
  startBonus: 10, // extra seconds for the first job
  secondsPerUnit: 1 / 11, // time allowed per unit of route length
  baseSeconds: 6,
  minFactor: 0.55, // jobs get tighter as you deliver more, down to this
  tighten: 0.04,
  baseReward: 100,
  timeReward: 5, // per spare second at delivery
  minJobDistance: 45,
  comboWindow: 3, // seconds to land the next near miss before the combo ends
  nearMissReward: 20, // times the combo count
  nearMissNitro: 0.15,
  fragileHit: 0.3, // share of a fragile payout lost per knock
  fragileBreak: 3, // knocks before a fragile parcel breaks
};

export const JOB_KINDS: Record<JobKind, { label: string; pay: number; time: number }> = {
  standard: { label: 'Parcel', pay: 1, time: 1 },
  express: { label: 'Express', pay: 2, time: 0.7 },
  fragile: { label: 'Fragile', pay: 1.6, time: 1.1 },
};

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Pick a pickup and drop-off that are a fair distance apart, and what kind of job it is. */
export function pickJob(
  rng: () => number,
  spots: Vec2[],
  from: Vec2,
  delivered = 0,
): { pickup: Vec2; dropoff: Vec2; kind: JobKind } {
  const pickFar = (origin: Vec2): Vec2 => {
    for (let tries = 0; tries < 50; tries++) {
      const s = spots[Math.floor(rng() * spots.length)];
      if (distance(s, origin) >= RULES.minJobDistance) return s;
    }
    return spots.reduce((best, s) => (distance(s, origin) > distance(best, origin) ? s : best), spots[0]);
  };
  const pickup = pickFar(from);
  const dropoff = pickFar(pickup);
  const roll = rng();
  const kind: JobKind = delivered === 0 ? 'standard' : roll < 0.22 ? 'express' : roll < 0.44 ? 'fragile' : 'standard';
  return { pickup, dropoff, kind };
}

export function jobSeconds(from: Vec2, pickup: Vec2, dropoff: Vec2, delivered: number, kind: JobKind = 'standard'): number {
  const route = distance(from, pickup) + distance(pickup, dropoff);
  const factor = Math.max(RULES.minFactor, 1 - RULES.tighten * delivered);
  return (RULES.baseSeconds + route * RULES.secondsPerUnit * 1.4) * factor * JOB_KINDS[kind].time;
}

export function payout(game: Game, spare: number): number {
  const base = RULES.baseReward + Math.floor(Math.max(0, spare)) * RULES.timeReward;
  const kind = JOB_KINDS[game.kind].pay;
  const intact = game.kind === 'fragile' ? Math.max(0, 1 - RULES.fragileHit * game.damage) : 1;
  return Math.round(base * kind * intact);
}

export function newGame(rng: () => number, city: City, start: Vec2, seed: number): Game {
  const job = pickJob(rng, city.spots, start, 0);
  return {
    phase: 'pickup',
    ...job,
    damage: 0,
    timeLeft: jobSeconds(start, job.pickup, job.dropoff, 0, job.kind) + RULES.startBonus,
    score: 0,
    delivered: 0,
    combo: 0,
    comboTimer: 0,
    bestCombo: 0,
    nitro: 0.5,
    seed,
  };
}

export type GameEvent =
  | 'picked-up'
  | 'delivered'
  | 'time-up'
  | 'near-miss'
  | 'combo-lost'
  | 'damaged'
  | 'broken';

export interface StepInfo {
  crashed?: boolean;
  nearMisses?: number;
}

export function stepGame(
  game: Game,
  at: Vec2,
  dt: number,
  rng: () => number,
  city: City,
  info: StepInfo = {},
): { game: Game; events: GameEvent[] } {
  if (game.phase === 'over') return { game, events: [] };
  const events: GameEvent[] = [];
  let g: Game = { ...game, timeLeft: game.timeLeft - dt, comboTimer: Math.max(0, game.comboTimer - dt) };

  // Near misses build a combo; a crash or a quiet spell ends it.
  const misses = info.nearMisses ?? 0;
  for (let i = 0; i < misses; i++) {
    g.combo += 1;
    g.score += RULES.nearMissReward * g.combo;
    g.nitro = Math.min(1, g.nitro + RULES.nearMissNitro);
    events.push('near-miss');
  }
  if (misses > 0) {
    g.comboTimer = RULES.comboWindow;
    g.bestCombo = Math.max(g.bestCombo, g.combo);
  }
  if (g.combo > 0 && (info.crashed || g.comboTimer <= 0)) {
    g.combo = 0;
    g.comboTimer = 0;
    events.push('combo-lost');
  }

  // Knocks damage a fragile parcel; too many and it breaks.
  if (info.crashed && g.phase === 'dropoff' && g.kind === 'fragile') {
    g.damage += 1;
    if (g.damage >= RULES.fragileBreak) {
      const job = pickJob(rng, city.spots, at, g.delivered);
      g = { ...g, ...job, phase: 'pickup', damage: 0 };
      events.push('broken');
    } else {
      events.push('damaged');
    }
  }

  if (g.phase === 'pickup' && distance(at, g.pickup) <= RULES.reach) {
    g.phase = 'dropoff';
    events.push('picked-up');
  } else if (g.phase === 'dropoff' && distance(at, g.dropoff) <= RULES.reach) {
    const earned = payout(g, g.timeLeft);
    const delivered = g.delivered + 1;
    const job = pickJob(rng, city.spots, at, delivered);
    g = {
      ...g,
      ...job,
      phase: 'pickup',
      damage: 0,
      delivered,
      score: g.score + earned,
      timeLeft: g.timeLeft + jobSeconds(at, job.pickup, job.dropoff, delivered, job.kind),
    };
    events.push('delivered');
  }

  if (g.timeLeft <= 0) {
    g = { ...g, timeLeft: 0, phase: 'over' };
    events.push('time-up');
  }
  return { game: g, events };
}

// ---------- Garage ----------

export type UpgradeKey = 'engine' | 'accel' | 'handling' | 'nitro';
export type Upgrades = Record<UpgradeKey, number>;

export const MAX_UPGRADE = 5;
export const NO_UPGRADES: Upgrades = { engine: 0, accel: 0, handling: 0, nitro: 0 };

export const UPGRADES: Record<UpgradeKey, { name: string; desc: string }> = {
  engine: { name: 'Engine', desc: 'Higher top speed' },
  accel: { name: 'Turbo', desc: 'Faster pull away' },
  handling: { name: 'Tyres', desc: 'Sharper steering' },
  nitro: { name: 'Nitro tank', desc: 'Longer boost' },
};

/** Price of the next level, given the current level. */
export function upgradeCost(level: number): number {
  return Math.round((400 * Math.pow(1.75, level)) / 50) * 50;
}

export function bikeStats(u: Upgrades): BikeStats {
  return {
    ...BASE_STATS,
    maxSpeed: BASE_STATS.maxSpeed + u.engine * 2.2,
    accel: BASE_STATS.accel + u.accel * 2.5,
    brake: BASE_STATS.brake + u.accel * 2,
    turnRate: BASE_STATS.turnRate + u.handling * 0.22,
    nitroCapacity: BASE_STATS.nitroCapacity + u.nitro * 0.7,
  };
}

export function buyUpgrade(
  wallet: number,
  u: Upgrades,
  key: UpgradeKey,
): { wallet: number; upgrades: Upgrades } | null {
  const level = u[key];
  if (level >= MAX_UPGRADE) return null;
  const cost = upgradeCost(level);
  if (wallet < cost) return null;
  return { wallet: wallet - cost, upgrades: { ...u, [key]: level + 1 } };
}

// ---------- Time of day ----------

export const DAY_LENGTH = 180; // seconds for a full day

/** 0 at midnight, 1 at noon. `t` is seconds into the day; the day starts mid-afternoon. */
export function daylight(t: number): number {
  const phase = ((t / DAY_LENGTH + 0.6) % 1) * Math.PI * 2; // 0.6 of a turn = late afternoon
  return clamp(0.5 - 0.5 * Math.cos(phase) * 1.25, 0, 1);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
