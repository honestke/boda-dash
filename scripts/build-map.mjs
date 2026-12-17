// Turns raw OpenStreetMap downloads into the compact map the game loads.
//
//   node scripts/build-map.mjs <roads.json> <buildings.json> <out.json> "<name>"
//
// Optional environment variables:
//   ORIGIN=lat,lon               centre of the game's coordinates (default: middle of the data)
//   INFORMAL=s,w,n,e[;s,w,n,e]   areas of mabati (iron-sheet) housing, e.g. Mathare
//   CLIP=s,w,n,e                 cut roads that run out of this box
//
// roads.json:     Overpass JSON with highway/park ways (`out body; >; out skel qt;`)
// buildings.json: Overpass JSON with building ways (`out geom qt;`)
//
// Map data © OpenStreetMap contributors, available under the Open Database License.

import { readFileSync, writeFileSync } from 'node:fs';

const [roadsPath, buildingsPath, outPath, name = 'Map'] = process.argv.slice(2);
if (!roadsPath || !buildingsPath || !outPath) {
  console.error('usage: node scripts/build-map.mjs <roads.json> <buildings.json> <out.json> "<name>"');
  process.exit(1);
}

const roadsOsm = JSON.parse(readFileSync(roadsPath, 'utf8')).elements;
const buildingsOsm = JSON.parse(readFileSync(buildingsPath, 'utf8')).elements;

// ---------- Projection: metres from the centre, x east, z south ----------

const clip = process.env.CLIP?.split(',').map(Number);
const nodeLatLon = new Map();
for (const e of roadsOsm) {
  if (e.type !== 'node') continue;
  if (clip && (e.lat < clip[0] || e.lon < clip[1] || e.lat > clip[2] || e.lon > clip[3])) continue; // outside: dropped
  nodeLatLon.set(e.id, [e.lat, e.lon]);
}

let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
for (const [lat, lon] of nodeLatLon.values()) {
  minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
  minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
}
const origin = process.env.ORIGIN?.split(',').map(Number);
const lat0 = origin ? origin[0] : (minLat + maxLat) / 2;
const lon0 = origin ? origin[1] : (minLon + maxLon) / 2;
const informal = (process.env.INFORMAL ?? '').split(';').filter(Boolean).map((b) => b.split(',').map(Number));
const inInformal = (lat, lon) => informal.some(([s, w, n, e]) => lat >= s && lat <= n && lon >= w && lon <= e);
const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
const kz = 110574;
const r1 = (v) => Math.round(v * 10) / 10;
const project = (lat, lon) => [r1((lon - lon0) * kx), r1(-(lat - lat0) * kz)];

// ---------- Roads → graph ----------

const WIDTH = {
  motorway: 16, trunk: 15, primary: 13, secondary: 11, tertiary: 10,
  unclassified: 8, residential: 7.5, living_street: 6, service: 5.5,
  motorway_link: 8, trunk_link: 8, primary_link: 8, secondary_link: 7.5, tertiary_link: 7,
};
const SKIP_SERVICE = new Set(['parking_aisle', 'driveway', 'drive-through', 'emergency_access']);

const ways = roadsOsm.filter(
  (e) => e.type === 'way' && e.tags?.highway && WIDTH[e.tags.highway] && !SKIP_SERVICE.has(e.tags.service) && e.tags.area !== 'yes',
);

const uses = new Map();
for (const w of ways) {
  w.nodes.forEach((id, i) => {
    const ends = i === 0 || i === w.nodes.length - 1 ? 2 : 1; // ends always split
    uses.set(id, (uses.get(id) ?? 0) + ends);
  });
}

const graphIds = new Map(); // osm id -> graph index
const nodes = [];
const graphNode = (osmId) => {
  if (!graphIds.has(osmId)) {
    const [lat, lon] = nodeLatLon.get(osmId);
    graphIds.set(osmId, nodes.length);
    nodes.push(project(lat, lon));
  }
  return graphIds.get(osmId);
};

const edges = [];
for (const w of ways) {
  const t = w.tags;
  // Roads leaving the clip box are cut where they leave; each piece inside is kept.
  const runs = [];
  let run = [];
  for (const id of w.nodes) {
    if (nodeLatLon.has(id)) run.push(id);
    else {
      if (run.length >= 2) runs.push(run);
      run = [];
    }
  }
  if (run.length >= 2) runs.push(run);
  for (let ids of runs) {
  let oneway = t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || t.highway === 'motorway';
  if (t.oneway === '-1') {
    ids = [...ids].reverse();
    oneway = true;
  }
  const lanes = Number.parseInt(t.lanes ?? '', 10);
  let width = WIDTH[t.highway];
  if (lanes > 0) width = Math.max(width * 0.6, Math.min(lanes * 3.4 + 1, 24));
  let start = 0;
  for (let i = 1; i < ids.length; i++) {
    if (i === ids.length - 1 || (uses.get(ids[i]) ?? 0) > 1) {
      const slice = ids.slice(start, i + 1);
      const pts = slice.map((id) => project(...nodeLatLon.get(id)));
      const a = graphNode(slice[0]);
      const b = graphNode(slice[slice.length - 1]);
      if (a !== b || pts.length > 2) {
        edges.push({ a, b, w: width, k: t.highway, ...(t.name ? { n: t.name } : {}), ...(oneway ? { o: 1 } : {}), p: pts });
      }
      start = i;
    }
  }
  }
}

// Largest connected part of the network (ignoring direction) is where traffic and jobs live.
const adj = nodes.map(() => []);
edges.forEach((e, i) => {
  adj[e.a].push(i);
  adj[e.b].push(i);
});
const comp = new Array(nodes.length).fill(-1);
let best = -1, bestSize = 0;
for (let s = 0; s < nodes.length; s++) {
  if (comp[s] !== -1) continue;
  const id = s;
  let size = 0;
  const stack = [s];
  comp[s] = id;
  while (stack.length) {
    const n = stack.pop();
    size++;
    for (const ei of adj[n]) {
      const e = edges[ei];
      for (const m of [e.a, e.b]) if (comp[m] === -1) { comp[m] = id; stack.push(m); }
    }
  }
  if (size > bestSize) { bestSize = size; best = id; }
}
edges.forEach((e) => { if (comp[e.a] === best) e.c = 1; });

// ---------- Parks ----------

const parks = roadsOsm
  .filter((e) => e.type === 'way' && (e.tags?.leisure || e.tags?.landuse))
  .map((w) => w.nodes.filter((id) => nodeLatLon.has(id)).map((id) => project(...nodeLatLon.get(id))))
  .filter((p) => p.length >= 4)
  .map((p) => ({ p: p.slice(0, -1) }));

// ---------- Buildings ----------

function hash(n) {
  let x = Number(BigInt.asUintN(32, BigInt(n)));
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function area(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i];
    const [x2, z2] = p[(i + 1) % p.length];
    s += x1 * z2 - x2 * z1;
  }
  return s / 2;
}

const buildings = [];
for (const w of buildingsOsm) {
  if (w.type !== 'way' || !w.geometry || w.geometry.length < 4) continue;
  let p = w.geometry.map((g) => project(g.lat, g.lon));
  p = p.slice(0, -1); // drop the closing point
  const a = Math.abs(area(p));
  if (a < 12) continue;
  const t = w.tags ?? {};
  const mid = w.geometry[0];
  if (inInformal(mid.lat, mid.lon) && !t['building:levels'] && !t.height && a < 250) {
    // Iron-sheet (mabati) house: one storey, rusty roof.
    buildings.push({ h: r1(2.6 + hash(w.id) * 0.8), s: 1, p });
    continue;
  }
  const h = Number.parseFloat(t.height ?? '');
  const levels = Number.parseFloat(t['building:levels'] ?? '');
  const minLevel = Number.parseFloat(t['building:min_level'] ?? '');
  let height;
  if (h > 0) height = h;
  else if (levels > 0) height = levels * 3.3;
  else {
    // No height in the data: guess from footprint size, the way CBD plots tend to be.
    const r = hash(w.id);
    const base = a > 1500 ? 8 : a > 600 ? 5 : a > 200 ? 3 : 2;
    height = (base + Math.floor(r * base)) * 3.3;
  }
  const b = { h: r1(height), p };
  if (minLevel > 0) b.m = r1(minLevel * 3.3);
  if (t['building:colour']) b.c = t['building:colour'];
  if (t['roof:colour']) b.r = t['roof:colour'];
  if (t.name) b.n = t.name;
  buildings.push(b);
}

// ---------- Write ----------

const xs = nodes.map((n) => n[0]);
const zs = nodes.map((n) => n[1]);
const out = {
  name,
  attribution: '© OpenStreetMap contributors',
  origin: [Number(lat0.toFixed(6)), Number(lon0.toFixed(6))],
  bounds: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
  nodes,
  edges,
  buildings,
  parks,
};
writeFileSync(outPath, JSON.stringify(out));
console.log(
  `${name}: ${nodes.length} junctions, ${edges.length} road segments (${edges.filter((e) => e.c).length} connected), ` +
    `${buildings.length} buildings, ${parks.length} parks, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`,
);
