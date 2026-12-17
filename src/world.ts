// The real map: road graph, buildings, collisions and traffic.
// Map data © OpenStreetMap contributors (ODbL). No Three.js, no DOM.

import {
  type Bike,
  type Vec2,
  BIKE,
  clamp,
  distance,
  gapToRotated,
  pushOutRotated,
  toLocal,
} from './logic';

// ---------- Map file ----------

export interface MapData {
  name: string;
  attribution: string;
  origin: [number, number];
  bounds: [number, number, number, number]; // minX, minZ, maxX, maxZ
  nodes: [number, number][];
  edges: {
    a: number;
    b: number;
    w: number; // width in metres
    k: string; // OSM highway type
    n?: string; // street name
    o?: 1; // one way, a → b
    c?: 1; // part of the main connected network
    p: [number, number][];
  }[];
  buildings: { h: number; m?: number; c?: string; r?: string; n?: string; p: [number, number][] }[];
  parks: { p: [number, number][] }[];
}

// ---------- World ----------

export interface Edge {
  id: number;
  a: number;
  b: number;
  width: number;
  kind: string;
  name?: string;
  oneway: boolean;
  connected: boolean;
  major: boolean;
  pts: Vec2[];
  cum: number[]; // distance from `a` to each point
  length: number;
}

export interface Building {
  pts: Vec2[];
  h: number;
  colour?: string;
  roof?: string;
  name?: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Spot extends Vec2 {
  edge: number;
  name?: string;
}

export interface World {
  name: string;
  attribution: string;
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  nodes: Vec2[];
  nodeEdges: number[][];
  edges: Edge[];
  buildings: Building[];
  parks: Vec2[][];
  spots: Spot[];
  grid: Map<number, number[]>; // building lookup by cell
  edgeGrid: Map<number, number[]>; // road lookup by cell
}

const CELL = 40;
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link']);

function cellKey(ix: number, iz: number): number {
  return (ix + 2048) * 4096 + (iz + 2048);
}

function addToGrid(grid: Map<number, number[]>, minX: number, minZ: number, maxX: number, maxZ: number, id: number): void {
  for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++) {
    for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
      const k = cellKey(ix, iz);
      const list = grid.get(k);
      if (list) list.push(id);
      else grid.set(k, [id]);
    }
  }
}

function queryGrid(grid: Map<number, number[]>, minX: number, minZ: number, maxX: number, maxZ: number): Set<number> {
  const out = new Set<number>();
  for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++) {
    for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
      const list = grid.get(cellKey(ix, iz));
      if (list) for (const id of list) out.add(id);
    }
  }
  return out;
}

export function buildWorld(data: MapData): World {
  const v = (p: [number, number]): Vec2 => ({ x: p[0], z: p[1] });
  const nodes = data.nodes.map(v);
  const nodeEdges: number[][] = nodes.map(() => []);
  const edgeGrid = new Map<number, number[]>();

  const edges: Edge[] = data.edges.map((e, id) => {
    const pts = e.p.map(v);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distance(pts[i - 1], pts[i]));
    nodeEdges[e.a].push(id);
    if (e.b !== e.a) nodeEdges[e.b].push(id);
    const xs = pts.map((p) => p.x);
    const zs = pts.map((p) => p.z);
    const pad = e.w / 2;
    addToGrid(edgeGrid, Math.min(...xs) - pad, Math.min(...zs) - pad, Math.max(...xs) + pad, Math.max(...zs) + pad, id);
    return {
      id,
      a: e.a,
      b: e.b,
      width: e.w,
      kind: e.k,
      name: e.n,
      oneway: e.o === 1,
      connected: e.c === 1,
      major: MAJOR.has(e.k),
      pts,
      cum,
      length: cum[cum.length - 1],
    };
  });

  const grid = new Map<number, number[]>();
  const buildings: Building[] = data.buildings.map((b, id) => {
    const pts = b.p.map(v);
    const xs = pts.map((p) => p.x);
    const zs = pts.map((p) => p.z);
    const building: Building = {
      pts,
      h: b.h,
      colour: b.c,
      roof: b.r,
      name: b.n,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    };
    addToGrid(grid, building.minX, building.minZ, building.maxX, building.maxZ, id);
    return building;
  });

  // Job spots: kerbside in the middle of every reasonable street on the main network.
  const spots: Spot[] = [];
  for (const e of edges) {
    if (!e.connected || e.length < 30 || e.kind === 'service') continue;
    const p = pointAt(e, e.length / 2, laneFor(e, 0));
    const blocked = queryGrid(grid, p.x - 3, p.z - 3, p.x + 3, p.z + 3);
    if ([...blocked].some((bi) => pointInPolygon(p, buildings[bi].pts))) continue;
    spots.push({ x: p.x, z: p.z, edge: e.id, name: e.name });
  }

  const [minX, minZ, maxX, maxZ] = data.bounds;
  return {
    name: data.name,
    attribution: data.attribution,
    bounds: { minX, minZ, maxX, maxZ },
    nodes,
    nodeEdges,
    edges,
    buildings,
    parks: data.parks.map((p) => p.p.map(v)),
    spots,
    grid,
    edgeGrid,
  };
}

/** Point `s` metres along an edge from `a`, shifted `offset` metres to the left of travel a → b. */
export function pointAt(e: Edge, s: number, offset = 0): { x: number; z: number; heading: number } {
  const d = clamp(s, 0, e.length);
  let i = 1;
  while (i < e.pts.length - 1 && e.cum[i] < d) i++;
  const p0 = e.pts[i - 1];
  const p1 = e.pts[i];
  const seg = e.cum[i] - e.cum[i - 1] || 1;
  const t = (d - e.cum[i - 1]) / seg;
  const heading = Math.atan2(p1.x - p0.x, p1.z - p0.z);
  return {
    x: p0.x + (p1.x - p0.x) * t + Math.cos(heading) * offset,
    z: p0.z + (p1.z - p0.z) * t - Math.sin(heading) * offset,
    heading,
  };
}

/** Lane centre: keep left on two-way roads, as in Kenya. */
export function laneFor(e: Edge, seed: number): number {
  if (!e.oneway) return Math.max(1.6, e.width / 4);
  if (e.width < 9) return 0;
  return (seed % 2 === 0 ? 1 : -1) * e.width / 4;
}

// ---------- Geometry ----------

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / len2, 0, 1) : 0;
  return { x: a.x + dx * t, z: a.z + dz * t };
}

/** Push a circle out of a polygon (any shape). Returns the new centre, or null if they do not touch. */
export function pushOutPolygon(p: Vec2, r: number, poly: Vec2[]): Vec2 | null {
  let best: Vec2 | null = null;
  let bestD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const q = closestOnSegment(p, poly[j], poly[i]);
    const d = distance(p, q);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  if (!best) return null;
  const inside = pointInPolygon(p, poly);
  if (!inside && bestD >= r) return null;
  if (bestD < 1e-9) return null; // exactly on the wall: leave it, the next step will resolve it
  const nx = (p.x - best.x) / bestD;
  const nz = (p.z - best.z) / bestD;
  const dir = inside ? -1 : 1;
  return { x: best.x + nx * dir * r, z: best.z + nz * dir * r };
}

/** Keep a vehicle out of buildings and inside the map. */
export function collideWorld(v: Bike, world: World, radius = BIKE.radius): { bike: Bike; crashed: boolean } {
  let p: Vec2 = { x: v.x, z: v.z };
  let crashed = false;
  for (let pass = 0; pass < 2; pass++) {
    const near = queryGrid(world.grid, p.x - radius, p.z - radius, p.x + radius, p.z + radius);
    let moved = false;
    for (const id of near) {
      const b = world.buildings[id];
      if (p.x < b.minX - radius || p.x > b.maxX + radius || p.z < b.minZ - radius || p.z > b.maxZ + radius) continue;
      const out = pushOutPolygon(p, radius, b.pts);
      if (out) {
        p = out;
        crashed = true;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const cx = clamp(p.x, minX, maxX);
  const cz = clamp(p.z, minZ, maxZ);
  if (cx !== p.x || cz !== p.z) crashed = true;
  p = { x: cx, z: cz };
  if (!crashed) return { bike: v, crashed };
  return { bike: { ...v, x: p.x, z: p.z, speed: v.speed * BIKE.crashKeep }, crashed };
}

/** The road under or nearest to a point, within `range` metres. */
export function nearestEdge(world: World, p: Vec2, range = 25): { edge: Edge; dist: number; s: number } | null {
  const ids = queryGrid(world.edgeGrid, p.x - range, p.z - range, p.x + range, p.z + range);
  let best: { edge: Edge; dist: number; s: number } | null = null;
  for (const id of ids) {
    const e = world.edges[id];
    for (let i = 1; i < e.pts.length; i++) {
      const q = closestOnSegment(p, e.pts[i - 1], e.pts[i]);
      const d = distance(p, q);
      if (d < range && (!best || d < best.dist)) {
        best = { edge: e, dist: d, s: e.cum[i - 1] + distance(e.pts[i - 1], q) };
      }
    }
  }
  return best;
}

/** True when a point sits on the road surface. */
export function onRoad(world: World, p: Vec2): boolean {
  const n = nearestEdge(world, p, 15);
  return !!n && n.dist <= n.edge.width / 2;
}

// ---------- Traffic ----------

export const CAR = {
  width: 2.1,
  length: 4.4,
  accel: 7,
  brake: 20,
  lookAhead: 12,
  nearMissGap: 1.4,
  nearMissSpeed: 13,
  nearMissCooldown: 2,
  stuckLimit: 3,
};

export interface Car {
  id: number;
  edge: number;
  dir: 1 | -1; // 1 = travelling a → b
  s: number; // metres travelled along the edge in the direction of travel
  speed: number;
  cruise: number;
  lane: number;
  x: number;
  z: number;
  heading: number;
  stuck: number;
  cooldown: number;
  kind: number; // body style for rendering
}

export function placeCar(car: Car, world: World): void {
  const e = world.edges[car.edge];
  const p = car.dir === 1 ? pointAt(e, car.s, car.lane) : pointAt(e, e.length - car.s, -car.lane);
  car.x = p.x;
  car.z = p.z;
  car.heading = car.dir === 1 ? p.heading : p.heading + Math.PI;
}

function cruiseFor(e: Edge, rng: () => number): number {
  const base = e.kind === 'trunk' || e.kind === 'motorway' ? 16 : e.major ? 12 : e.kind === 'service' ? 6 : 9;
  return base * (0.8 + rng() * 0.4);
}

function weightedEdge(world: World, rng: () => number, filter: (e: Edge) => boolean): Edge | null {
  const list = world.edges.filter((e) => e.connected && e.length > 15 && filter(e));
  if (!list.length) return null;
  const weights = list.map((e) => e.length * (e.major ? 4 : e.kind === 'service' ? 0.2 : 1));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) {
    r -= weights[i];
    if (r <= 0) return list[i];
  }
  return list[list.length - 1];
}

function newCar(world: World, rng: () => number, id: number, e: Edge): Car {
  const dir: 1 | -1 = e.oneway || rng() < 0.5 ? 1 : -1;
  const kind = Math.floor(rng() * 1000);
  const car: Car = {
    id,
    edge: e.id,
    dir,
    s: rng() * e.length,
    speed: 0,
    cruise: cruiseFor(e, rng),
    lane: laneFor(e, kind),
    x: 0,
    z: 0,
    heading: 0,
    stuck: 0,
    cooldown: 0,
    kind,
  };
  placeCar(car, world);
  car.speed = car.cruise;
  return car;
}

/** Spawn cars on the main network within `range` of `near` but not right on top of it. */
export function spawnTraffic(rng: () => number, world: World, count: number, near: Vec2, range = 400, keepOut = 40): Car[] {
  const cars: Car[] = [];
  let tries = 0;
  while (cars.length < count && tries++ < count * 40) {
    const e = weightedEdge(world, rng, (x) => distance(x.pts[0], near) < range);
    if (!e) break;
    const car = newCar(world, rng, cars.length, e);
    if (distance(car, near) < keepOut) continue;
    if (cars.some((c) => distance(c, car) < CAR.length * 2)) continue;
    cars.push(car);
  }
  return cars;
}

/** Cars that drift too far from the player are moved to a fresh street nearby but out of sight. */
export function recycleTraffic(cars: Car[], world: World, player: Vec2, rng: () => number, far = 450): number {
  let moved = 0;
  for (const car of cars) {
    if (distance(car, player) < far) continue;
    for (let tries = 0; tries < 20; tries++) {
      const e = weightedEdge(world, rng, (x) => {
        const d = distance(x.pts[0], player);
        return d > 160 && d < far - 60;
      });
      if (!e) break;
      const fresh = newCar(world, rng, car.id, e);
      if (cars.some((c) => c !== car && distance(c, fresh) < CAR.length * 2)) continue;
      Object.assign(car, fresh);
      moved++;
      break;
    }
  }
  return moved;
}

/** Is `p` ahead of the car, inside its lane, within `range`? Returns the distance or Infinity. */
function aheadInLane(car: Car, p: Vec2, range: number, halfWidth: number): number {
  const l = toLocal(p, car.x, car.z, car.heading);
  if (l.z <= 0 || l.z > range || Math.abs(l.x) > halfWidth) return Infinity;
  return l.z;
}

function nextEdge(world: World, car: Car, rng: () => number): { edge: number; dir: 1 | -1 } | null {
  const cur = world.edges[car.edge];
  const node = car.dir === 1 ? cur.b : cur.a;
  const options: { edge: number; dir: 1 | -1; w: number }[] = [];
  for (const id of world.nodeEdges[node]) {
    if (id === car.edge) continue;
    const e = world.edges[id];
    if (!e.connected) continue;
    let dir: 1 | -1;
    if (e.a === node) dir = 1;
    else if (!e.oneway) dir = -1;
    else continue; // would be going the wrong way up a one-way street
    options.push({ edge: id, dir, w: (e.major ? 4 : e.kind === 'service' ? 0.15 : 1) * (e.length > 10 ? 1 : 0.3) });
  }
  if (!options.length) {
    // Dead end: turn round if the road allows it.
    return cur.oneway ? null : { edge: car.edge, dir: car.dir === 1 ? -1 : 1 };
  }
  let r = rng() * options.reduce((a, o) => a + o.w, 0);
  for (const o of options) {
    r -= o.w;
    if (r <= 0) return o;
  }
  return options[options.length - 1];
}

/** Move every car along the road network. Cars slow for anything in their lane, including the player. */
export function stepTraffic(
  cars: Car[],
  world: World,
  player: Vec2,
  playerRadius: number,
  rng: () => number,
  dt: number,
): void {
  for (const car of cars) {
    let gap = aheadInLane(car, player, CAR.lookAhead, CAR.width / 2 + playerRadius);
    for (const other of cars) {
      if (other === car || Math.abs(other.x - car.x) > CAR.lookAhead || Math.abs(other.z - car.z) > CAR.lookAhead) continue;
      gap = Math.min(gap, aheadInLane(car, other, CAR.lookAhead, CAR.width));
    }
    const blocked = gap < CAR.length + 1.5;
    car.stuck = blocked ? car.stuck + dt : 0;
    const target = blocked && car.stuck < CAR.stuckLimit ? 0 : gap < CAR.lookAhead ? car.cruise * 0.5 : car.cruise;
    if (car.speed < target) car.speed = Math.min(target, car.speed + CAR.accel * dt);
    else car.speed = Math.max(target, car.speed - CAR.brake * dt);

    car.s += car.speed * dt;
    let guard = 0;
    while (car.s >= world.edges[car.edge].length && guard++ < 8) {
      car.s -= world.edges[car.edge].length;
      const next = nextEdge(world, car, rng);
      if (!next) {
        Object.assign(car, newCar(world, rng, car.id, world.edges[car.edge]), { s: 0 });
        break;
      }
      car.edge = next.edge;
      car.dir = next.dir;
      const e = world.edges[car.edge];
      car.lane = laneFor(e, car.kind);
      car.cruise = cruiseFor(e, rng);
    }
    car.cooldown = Math.max(0, car.cooldown - dt);
    placeCar(car, world);
  }
}

/** Push the player off any car it touches. */
export function collideCars(v: Bike, cars: Car[], radius = BIKE.radius): { bike: Bike; crashed: boolean } {
  let p: Vec2 = { x: v.x, z: v.z };
  let crashed = false;
  const reach = radius + CAR.length / 2 + 0.5;
  for (const car of cars) {
    if (Math.abs(p.x - car.x) > reach || Math.abs(p.z - car.z) > reach) continue;
    const out = pushOutRotated(p, radius, car.x, car.z, CAR.width, CAR.length, car.heading);
    if (out) {
      p = out;
      crashed = true;
      car.cooldown = CAR.nearMissCooldown;
    }
  }
  if (!crashed) return { bike: v, crashed };
  return { bike: { ...v, x: p.x, z: p.z, speed: v.speed * BIKE.crashKeep }, crashed };
}

/** Count cars the player just slipped past at speed without touching. */
export function nearMisses(v: Bike, cars: Car[], radius = BIKE.radius): number {
  if (Math.abs(v.speed) < CAR.nearMissSpeed) return 0;
  let count = 0;
  for (const car of cars) {
    if (car.cooldown > 0 || Math.abs(v.x - car.x) > 6 || Math.abs(v.z - car.z) > 6) continue;
    const gap = gapToRotated(v, car.x, car.z, CAR.width, CAR.length, car.heading) - radius;
    if (gap > 0.05 && gap < CAR.nearMissGap) {
      car.cooldown = CAR.nearMissCooldown;
      count++;
    }
  }
  return count;
}

/** A good place to start: the middle of a long major road near the map centre, facing along it. */
export function startPose(world: World): Bike {
  const centre = { x: (world.bounds.minX + world.bounds.maxX) / 2, z: (world.bounds.minZ + world.bounds.maxZ) / 2 };
  let best: Edge | null = null;
  let bestScore = -Infinity;
  for (const e of world.edges) {
    if (!e.connected || !e.major || e.length < 60) continue;
    const mid = pointAt(e, e.length / 2);
    const score = e.length - distance(mid, centre) * 2;
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  const e = best ?? world.edges.find((x) => x.connected)!;
  const p = pointAt(e, e.length / 2, laneFor(e, 0));
  return { x: p.x, z: p.z, heading: p.heading, speed: 0 };
}
