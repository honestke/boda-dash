// Core rules shared by every vehicle: random numbers, driving physics, nitro,
// box collisions, upgrades and time of day. No Three.js, no DOM.

export interface Vec2 {
  x: number;
  z: number;
}

// ---------- Random ----------

/** Small seeded generator so worlds and traffic can be replayed exactly. */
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

export function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

// ---------- Driving ----------

export interface Bike {
  x: number;
  z: number;
  heading: number; // radians, 0 = facing +z (south on the map)
  speed: number; // metres per second, negative when reversing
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
  crashKeep: 0.25, // share of speed kept after hitting something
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
  // Above top speed after a boost ends, ease back down instead of snapping.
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

// ---------- Box collisions ----------

export interface Box {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Push a circle out of an axis-aligned box. Returns the new centre, or null if they do not touch. */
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
  const exits = [
    { d: p.x - (box.x - hw), x: box.x - hw - r, z: p.z },
    { d: box.x + hw - p.x, x: box.x + hw + r, z: p.z },
    { d: p.z - (box.z - hd), x: p.x, z: box.z - hd - r },
    { d: box.z + hd - p.z, x: p.x, z: box.z + hd + r },
  ];
  exits.sort((a, b) => a.d - b.d);
  return { x: exits[0].x, z: exits[0].z };
}

/** World point into the frame of something at (cx, cz) facing `heading`. */
export function toLocal(p: Vec2, cx: number, cz: number, heading: number): Vec2 {
  const dx = p.x - cx;
  const dz = p.z - cz;
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

export function toWorld(p: Vec2, cx: number, cz: number, heading: number): Vec2 {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: cx + p.x * c + p.z * s, z: cz - p.x * s + p.z * c };
}

/** pushOut for a box turned to `heading`; its length runs along its forward direction. */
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
  const out = pushOut(local, r, { x: 0, z: 0, w: width, d: length });
  return out ? toWorld(out, cx, cz, heading) : null;
}

/** Gap between a point and the edge of a turned box (0 when inside). */
export function gapToRotated(p: Vec2, cx: number, cz: number, width: number, length: number, heading: number): number {
  const l = toLocal(p, cx, cz, heading);
  const dx = Math.max(0, Math.abs(l.x) - width / 2);
  const dz = Math.max(0, Math.abs(l.z) - length / 2);
  return Math.hypot(dx, dz);
}

// ---------- Upgrades ----------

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

/** Price of the next level, given the current level. Bigger vehicles cost more to tune. */
export function upgradeCost(level: number, priceScale = 1): number {
  return Math.round((400 * priceScale * Math.pow(1.75, level)) / 50) * 50;
}

export function applyUpgrades(base: BikeStats, u: Upgrades): BikeStats {
  return {
    ...base,
    maxSpeed: base.maxSpeed * (1 + 0.09 * u.engine),
    accel: base.accel * (1 + 0.16 * u.accel),
    brake: base.brake * (1 + 0.07 * u.accel),
    turnRate: base.turnRate * (1 + 0.085 * u.handling),
    nitroCapacity: base.nitroCapacity + u.nitro * 0.7,
  };
}

export function buyUpgrade(
  wallet: number,
  u: Upgrades,
  key: UpgradeKey,
  priceScale = 1,
): { wallet: number; upgrades: Upgrades } | null {
  const level = u[key];
  if (level >= MAX_UPGRADE) return null;
  const cost = upgradeCost(level, priceScale);
  if (wallet < cost) return null;
  return { wallet: wallet - cost, upgrades: { ...u, [key]: level + 1 } };
}

// ---------- Time of day ----------

export const DAY_LENGTH = 480; // seconds for a full in-game day

/** 0 at midnight, 1 at noon. `t` is seconds into the game; the game starts mid-morning. */
export function daylight(t: number): number {
  const phase = ((t / DAY_LENGTH + 0.4) % 1) * Math.PI * 2;
  return clamp(0.5 - 0.5 * Math.cos(phase) * 1.25, 0, 1);
}

/** In-game clock as "HH:MM" for the phone. */
export function clockText(t: number): string {
  const minutes = Math.floor((((t / DAY_LENGTH + 0.4) % 1) * 24 * 60 + 24 * 60) % (24 * 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ---------- Maths ----------

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
