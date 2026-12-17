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

export const DEFAULT_CITY: CityConfig = { blocks: 6, blockSize: 22, roadWidth: 9 };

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
  const margin = 1.2;

  for (let i = 0; i < config.blocks; i++) {
    for (let j = 0; j < config.blocks; j++) {
      const cx = (i + 0.5) * cell;
      const cz = (j + 0.5) * cell;
      blocks.push({ x: cx, z: cz, w: config.blockSize, d: config.blockSize, h: 0.3 });

      // Each block is split into four lots. Some lots stay empty as small parks.
      for (let a = 0; a < 2; a++) {
        for (let b = 0; b < 2; b++) {
          if (rng() < 0.15) continue;
          const w = lot - margin * 2 - rng() * 2;
          const d = lot - margin * 2 - rng() * 2;
          buildings.push({
            x: cx + (a - 0.5) * lot,
            z: cz + (b - 0.5) * lot,
            w,
            d,
            h: 4 + Math.floor(rng() * 6) * 3,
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

export function forward(heading: number): Vec2 {
  return { x: Math.sin(heading), z: Math.cos(heading) };
}

export function stepBike(bike: Bike, input: Controls, dt: number): Bike {
  let speed = bike.speed;
  const t = clamp(input.throttle, -1, 1);

  if (t > 0) {
    speed += BIKE.accel * t * dt;
  } else if (t < 0) {
    // Brake first, then reverse slowly once stopped.
    speed += (speed > 0.5 ? BIKE.brake : BIKE.accel * 0.5) * t * dt;
  } else {
    const drop = BIKE.drag * dt;
    speed = Math.abs(speed) <= drop ? 0 : speed - Math.sign(speed) * drop;
  }
  speed = clamp(speed, -BIKE.maxReverse, BIKE.maxSpeed);

  // Steering needs movement, and is softer at top speed.
  const grip = Math.min(1, Math.abs(speed) / 6) * (1 - 0.35 * (Math.abs(speed) / BIKE.maxSpeed));
  const heading = bike.heading + clamp(input.steer, -1, 1) * BIKE.turnRate * grip * Math.sign(speed) * dt;

  const f = forward(heading);
  return { x: bike.x + f.x * speed * dt, z: bike.z + f.z * speed * dt, heading, speed };
}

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

/** Keep the bike out of buildings and inside the city. */
export function collide(bike: Bike, city: City): { bike: Bike; crashed: boolean } {
  let p: Vec2 = { x: bike.x, z: bike.z };
  let crashed = false;
  for (const b of city.buildings) {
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

// ---------- Deliveries ----------

export type Phase = 'pickup' | 'dropoff' | 'over';

export interface Game {
  phase: Phase;
  pickup: Vec2;
  dropoff: Vec2;
  timeLeft: number;
  score: number;
  delivered: number;
  seed: number;
}

export const RULES = {
  reach: 3.2, // how close counts as arrived
  startBonus: 10, // extra seconds for the first job
  secondsPerUnit: 1 / 11, // time allowed per unit of route length
  baseSeconds: 6,
  minFactor: 0.55, // jobs get tighter as you deliver more, down to this
  tighten: 0.04,
  baseReward: 100,
  timeReward: 5, // points per spare second at delivery
  minJobDistance: 40,
};

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Pick a pickup and drop-off that are a fair distance apart. */
export function pickJob(rng: () => number, spots: Vec2[], from: Vec2): { pickup: Vec2; dropoff: Vec2 } {
  const pickFar = (origin: Vec2): Vec2 => {
    for (let tries = 0; tries < 50; tries++) {
      const s = spots[Math.floor(rng() * spots.length)];
      if (distance(s, origin) >= RULES.minJobDistance) return s;
    }
    // Fall back to the farthest spot.
    return spots.reduce((best, s) => (distance(s, origin) > distance(best, origin) ? s : best), spots[0]);
  };
  const pickup = pickFar(from);
  const dropoff = pickFar(pickup);
  return { pickup, dropoff };
}

export function jobSeconds(from: Vec2, pickup: Vec2, dropoff: Vec2, delivered: number): number {
  const route = distance(from, pickup) + distance(pickup, dropoff);
  const factor = Math.max(RULES.minFactor, 1 - RULES.tighten * delivered);
  return (RULES.baseSeconds + route * RULES.secondsPerUnit * 1.4) * factor;
}

export function newGame(rng: () => number, city: City, start: Vec2, seed: number): Game {
  const job = pickJob(rng, city.spots, start);
  return {
    phase: 'pickup',
    ...job,
    timeLeft: jobSeconds(start, job.pickup, job.dropoff, 0) + RULES.startBonus,
    score: 0,
    delivered: 0,
    seed,
  };
}

export type GameEvent = 'picked-up' | 'delivered' | 'time-up';

export function stepGame(
  game: Game,
  at: Vec2,
  dt: number,
  rng: () => number,
  city: City,
): { game: Game; events: GameEvent[] } {
  if (game.phase === 'over') return { game, events: [] };
  const events: GameEvent[] = [];
  let g: Game = { ...game, timeLeft: game.timeLeft - dt };

  if (g.phase === 'pickup' && distance(at, g.pickup) <= RULES.reach) {
    g.phase = 'dropoff';
    events.push('picked-up');
  } else if (g.phase === 'dropoff' && distance(at, g.dropoff) <= RULES.reach) {
    const spare = Math.max(0, g.timeLeft);
    const delivered = g.delivered + 1;
    const job = pickJob(rng, city.spots, at);
    g = {
      ...g,
      ...job,
      phase: 'pickup',
      delivered,
      score: g.score + RULES.baseReward + Math.floor(spare) * RULES.timeReward,
      timeLeft: g.timeLeft + jobSeconds(at, job.pickup, job.dropoff, delivered),
    };
    events.push('delivered');
  }

  if (g.timeLeft <= 0) {
    g = { ...g, timeLeft: 0, phase: 'over' };
    events.push('time-up');
  }
  return { game: g, events };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
