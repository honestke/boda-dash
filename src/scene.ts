import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng, type Vec2 } from './logic';
import { type World, nearestEdge, pointInPolygon } from './world';
import {
  type FacadeKind,
  type PBRSet,
  BAY,
  FLOOR,
  SHOP_HEIGHT,
  SHOP_WIDTH,
  TILES,
  asphalt,
  bark,
  facade,
  grass,
  kerb,
  leaves,
  paving,
  photo,
  repeat,
  roof,
  setTextureQuality,
  shopfronts,
  soil,
} from './textures';
import {
  MAT,
  buildBicycle,
  buildMotorbike,
  buildPerson,
  carWheel,
  setVehicleLights,
  trafficLook,
  trafficStyle,
  vehicleBody,
  vehicleMaterials,
} from './models';

// ---------- Geometry builder ----------
/** Collects flat triangles into one BufferGeometry. */
class MeshBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c?: THREE.Color): number {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, v);
    if (c) this.col.push(c.r, c.g, c.b);
    return this.pos.length / 3 - 1;
  }

  /** Add a triangle, flipping it if needed so it faces along `n`. */
  tri(a: number, b: number, c: number, n: THREE.Vector3): void {
    const p = this.pos;
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
    const vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * n.x + cy * n.y + cz * n.z >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/** A flat strip following a polyline, `half` metres either side of `offset`. */
function ribbon(mb: MeshBuilder, pts: Vec2[], half: number, y: number, offset = 0, uScale = 1, vScale = 1): void {
  if (pts.length < 2) return;
  let dist = 0;
  let prevL = -1;
  let prevR = -1;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    // Mitre: widen at bends so the strip keeps its width.
    let scale = 1;
    if (i > 0 && i < pts.length - 1) {
      const sx = pts[i].x - pts[i - 1].x;
      const sz = pts[i].z - pts[i - 1].z;
      const sl = Math.hypot(sx, sz) || 1;
      const cos = (sx / sl) * tx + (sz / sl) * tz;
      scale = Math.min(2, 1 / Math.max(0.5, cos));
    }
    const lx = tz;
    const lz = -tx; // left of travel
    if (i > 0) dist += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    const cx = pts[i].x + lx * offset;
    const cz = pts[i].z + lz * offset;
    const L = mb.vertex(cx + lx * half * scale, y, cz + lz * half * scale, 0, 1, 0, 0, dist * vScale);
    const R = mb.vertex(cx - lx * half * scale, y, cz - lz * half * scale, 0, 1, 0, half * 2 * uScale, dist * vScale);
    if (i > 0) {
      mb.tri(prevL, prevR, R, UP);
      mb.tri(prevL, R, L, UP);
    }
    prevL = L;
    prevR = R;
  }
}

function disc(mb: MeshBuilder, x: number, z: number, r: number, y: number, uvScale = 1, segments = 18): void {
  const c = mb.vertex(x, y, z, 0, 1, 0, x * uvScale, z * uvScale);
  let first = -1;
  let prev = -1;
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    const v = i === segments ? first : mb.vertex(px, y, pz, 0, 1, 0, px * uvScale, pz * uvScale);
    if (i === 0) first = v;
    else mb.tri(c, prev, v, UP);
    prev = v;
  }
}

/** Trim `amount` metres off both ends of a polyline. */
function trim(pts: Vec2[], start: number, end: number): Vec2[] {
  const out: Vec2[] = [];
  let total = 0;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    cum.push(total);
  }
  if (total <= start + end + 1) return [];
  const at = (d: number): Vec2 => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t };
  };
  out.push(at(start));
  for (let i = 1; i < pts.length - 1; i++) if (cum[i] > start && cum[i] < total - end) out.push(pts[i]);
  out.push(at(total - end));
  return out;
}

/** Cut a polyline into dashes. */
function dashes(pts: Vec2[], on: number, off: number): Vec2[][] {
  const out: Vec2[][] = [];
  let total = 0;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    cum.push(total);
  }
  const at = (d: number): Vec2 => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t };
  };
  for (let s = 0; s + on <= total; s += on + off) out.push([at(s), at(s + on)]);
  return out;
}

/** A vertical strip following a polyline, facing toward `side` (+1 left of travel, -1 right). */
function wallStrip(mb: MeshBuilder, pts: Vec2[], offset: number, y0: number, y1: number, facing: 1 | -1): void {
  let dist = 0;
  let prevB = -1;
  let prevT = -1;
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / tl;
    const tz = (b.z - a.z) / tl;
    const lx = tz;
    const lz = -tx;
    if (i > 0) dist += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    n.set(lx * facing, 0, lz * facing);
    const x = pts[i].x + lx * offset;
    const z = pts[i].z + lz * offset;
    const B = mb.vertex(x, y0, z, n.x, 0, n.z, 0, dist);
    const T = mb.vertex(x, y1, z, n.x, 0, n.z, 0.3, dist);
    if (i > 0) {
      mb.tri(prevB, B, T, n);
      mb.tri(prevB, T, prevT, n);
    }
    prevB = B;
    prevT = T;
  }
}

// ---------- City ----------

export interface CityView {
  group: THREE.Group;
  setNight(night: number): void;
}

const PLASTER = ['#efe6d2', '#e9dfcc', '#d8cbb2', '#f2efe8', '#e4d6a8', '#d9b48f', '#c98f6b', '#cfd5d2', '#e8d9c0', '#f0e2c8'];
const CONCRETE = ['#e6e1d6', '#d7d2c8', '#cfc8b8', '#e9e4da', '#bdb8ae', '#d8cdb8'];
const GLASS_TINTS = ['#9db8cf', '#8fb3ab', '#a7b4c2', '#c2a888', '#8aa0b8', '#b5c4cf'];
const ROOF_TINTS = ['#a8a39a', '#b5afa4', '#8f8a82', '#bfb8ab', '#a0604a'];

function safeColour(css: string | undefined, fallback: string): THREE.Color {
  const c = new THREE.Color(fallback);
  if (!css) return c;
  try {
    c.setStyle(css);
  } catch {
    c.set(fallback);
  }
  return c;
}

function pbrMaterial(set: PBRSet, extra: THREE.MeshStandardMaterialParameters = {}, normal = 1): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    normalScale: new THREE.Vector2(normal, normal),
    roughnessMap: set.roughnessMap,
    roughness: 1,
    ...extra,
  });
}

/** Smooth, lumpy canopy made of several blobs. */
function canopy(blobs: [number, number, number, number][], seed: number): THREE.BufferGeometry {
  const parts = blobs.map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 3).translate(x, y, z));
  let g = mergeGeometries(parts)!;
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-3);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 3.1 + seed) * Math.sin(v.y * 2.7) * Math.sin(v.z * 3.3 + seed * 2);
    const k = 1 + n * 0.14;
    p.setXYZ(i, v.x * k, v.y * (1 + n * 0.1), v.z * k);
  }
  // Spherical-ish UVs for the leaf texture.
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    uv[i * 2] = Math.atan2(v.z, v.x) * 1.5;
    uv[i * 2 + 1] = v.y * 0.6;
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function trunk(height: number, branches: [number, number, number][]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.13, 0.22, height, 8).translate(0, height / 2, 0)];
  for (const [x, y, z] of branches) {
    const a = new THREE.Vector3(0, y * 0.6, 0);
    const b = new THREE.Vector3(x, y, z);
    const len = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(0.06, 0.1, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
    parts.push(g);
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

export function buildCity(world: World, quality: 'high' | 'low'): CityView {
  setTextureQuality(quality);
  const high = quality === 'high';
  const group = new THREE.Group();
  const rng = makeRng(42);
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ) + 1600;

  // Ground: red murram soil with scrub, beyond the mapped area.
  const soilSet = photo(repeat(soil(), span / 10), 'red_laterite_soil_stones', 5);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span), pbrMaterial(soilSet));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, 0, cz);
  ground.receiveShadow = true;
  group.add(ground);

  // Parks.
  const grassSet = photo(repeat(grass(), 1 / 8), 'sparse_grass', 4);
  const parkMb = new MeshBuilder();
  for (const park of world.parks) {
    const faces = THREE.ShapeUtils.triangulateShape(park.map((p) => new THREE.Vector2(p.x, p.z)), []);
    const base = parkMb.pos.length / 3;
    for (const p of park) parkMb.vertex(p.x, 0.03, p.z, 0, 1, 0, p.x, p.z);
    for (const f of faces) parkMb.tri(base + f[0], base + f[1], base + f[2], UP);
  }
  const parks = new THREE.Mesh(parkMb.build(), pbrMaterial(grassSet, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  parks.receiveShadow = true;
  group.add(parks);

  // Roads, pavements and kerbs.
  const paveSet = photo(repeat(paving(), 1 / 2.4), 'interlocking_concrete_pavers', 2.4 / 1.8);
  const roadSet = photo(repeat(asphalt(), 1 / 6), 'asphalt_02', 2);
  const kerbPlain = repeat(kerb(false), 1 / 0.6, 1 / 2);
  const kerbPainted = repeat(kerb(true), 1 / 0.6, 1 / 2);

  const pave = new MeshBuilder();
  const road = new MeshBuilder();
  const paint = new MeshBuilder();
  const yellow = new MeshBuilder();
  const kerbs = new MeshBuilder();
  const kerbsPainted = new MeshBuilder();
  const nodeRadius = world.nodes.map(() => 0);
  for (const e of world.edges) {
    nodeRadius[e.a] = Math.max(nodeRadius[e.a], e.width / 2);
    nodeRadius[e.b] = Math.max(nodeRadius[e.b], e.width / 2);
  }
  for (const e of world.edges) {
    const half = e.width / 2;
    ribbon(pave, e.pts, half + 3.2, 0.05, 0, 1, 1);
    ribbon(road, e.pts, half, 0.08, 0, 1, 1);
  }
  world.nodes.forEach((n, i) => {
    if (!nodeRadius[i]) return;
    disc(pave, n.x, n.z, nodeRadius[i] + 3.2, 0.05, 1);
    disc(road, n.x, n.z, nodeRadius[i], 0.08, 1);
  });

  for (const e of world.edges) {
    const half = e.width / 2;
    const trimA = nodeRadius[e.a] + (world.nodeEdges[e.a].length > 2 ? 5 : 0);
    const trimB = nodeRadius[e.b] + (world.nodeEdges[e.b].length > 2 ? 5 : 0);
    const inner = trim(e.pts, trimA, trimB);
    if (inner.length < 2) continue;
    // Raised kerbs along both edges (not on service lanes).
    if (e.kind !== 'service' && e.kind !== 'footway') {
      const kb = e.major ? kerbsPainted : kerbs;
      const kTrim = trim(e.pts, nodeRadius[e.a] + 2.5, nodeRadius[e.b] + 2.5);
      if (kTrim.length >= 2) {
        for (const side of [1, -1] as const) {
          ribbon(kb, kTrim, 0.15, 0.17, side * (half + 0.15), 1, 1);
          wallStrip(kb, kTrim, side * half, 0.06, 0.17, (-side) as 1 | -1);
        }
      }
    }
    if (!e.oneway && e.width >= 8) {
      if (e.major && e.width >= 12) {
        ribbon(yellow, inner, 0.08, 0.11, 0.18);
        ribbon(yellow, inner, 0.08, 0.11, -0.18);
      } else {
        for (const d of dashes(inner, 3, 6)) ribbon(paint, d, 0.07, 0.11);
      }
    }
    if (e.major && e.width >= 9) {
      ribbon(paint, inner, 0.07, 0.11, half - 0.5);
      ribbon(paint, inner, 0.07, 0.11, -(half - 0.5));
      if (e.width >= 14) {
        for (const d of dashes(inner, 3, 9)) {
          ribbon(paint, d, 0.06, 0.11, e.width / 4 + (e.oneway ? -e.width / 4 : 0));
          ribbon(paint, d, 0.06, 0.11, -e.width / 4 + (e.oneway ? e.width / 4 : 0));
        }
      }
    }
    if (e.major) {
      for (const [node, startAt] of [[e.a, true], [e.b, false]] as const) {
        if (world.nodeEdges[node].length < 3 || e.length < 30) continue;
        const pts = startAt ? e.pts : [...e.pts].reverse();
        const d = nodeRadius[node] + 2.2;
        const p0 = pts[0];
        const p1 = pts[1];
        const l = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
        const tx = (p1.x - p0.x) / l;
        const tz = (p1.z - p0.z) / l;
        const c = { x: p0.x + tx * d, z: p0.z + tz * d };
        for (let s = -half + 0.8; s <= half - 0.8; s += 1.1) {
          const sx = c.x + tz * s;
          const sz = c.z - tx * s;
          ribbon(paint, [{ x: sx - tx * 1.4, z: sz - tz * 1.4 }, { x: sx + tx * 1.4, z: sz + tz * 1.4 }], 0.28, 0.11);
        }
        // Stop line.
        ribbon(paint, [{ x: c.x - tx * 2.1 + tz * 0.1, z: c.z - tz * 2.1 - tx * 0.1 }, { x: c.x - tx * 2.1 + tz * (half - 0.4), z: c.z - tz * 2.1 - tx * (half - 0.4) }], 0.2, 0.11);
      }
    }
  }

  const layered = (offset: number, m: THREE.MeshStandardMaterial) => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = offset;
    m.polygonOffsetUnits = offset;
    return m;
  };
  const paveMesh = new THREE.Mesh(pave.build(), layered(-2, pbrMaterial(paveSet)));
  const roadMesh = new THREE.Mesh(road.build(), layered(-4, pbrMaterial(roadSet, {}, 0.8)));
  // Paint sits on the asphalt, so it borrows the asphalt's bumps.
  const paintMat = layered(-6, new THREE.MeshStandardMaterial({ color: 0xdedbd2, roughness: 0.55, normalMap: roadSet.normalMap, normalScale: new THREE.Vector2(0.7, 0.7) }));
  const yellowMat = layered(-6, new THREE.MeshStandardMaterial({ color: 0xd9a21c, roughness: 0.55, normalMap: roadSet.normalMap, normalScale: new THREE.Vector2(0.7, 0.7) }));
  const kerbMesh = new THREE.Mesh(kerbs.build(), layered(-5, pbrMaterial(kerbPlain)));
  const kerbPaintedMesh = new THREE.Mesh(kerbsPainted.build(), layered(-5, pbrMaterial(kerbPainted)));
  for (const m of [paveMesh, roadMesh, kerbMesh, kerbPaintedMesh]) m.receiveShadow = true;
  group.add(paveMesh, roadMesh, new THREE.Mesh(paint.build(), paintMat), new THREE.Mesh(yellow.build(), yellowMat), kerbMesh, kerbPaintedMesh);

  // Buildings: real footprints, extruded to their height, each with a facade style.
  const kinds: FacadeKind[] = ['punched', 'ribbon', 'frame', 'curtain'];
  const walls = Object.fromEntries(kinds.map((k) => [k, new MeshBuilder()])) as Record<FacadeKind, MeshBuilder>;
  const shops = new MeshBuilder();
  const canopies = new MeshBuilder();
  const roofs = new MeshBuilder();
  const tanks: THREE.Matrix4[] = [];
  const plant: THREE.Matrix4[] = [];
  const n = new THREE.Vector3();
  const quad = (mb: MeshBuilder, a: Vec2, b: Vec2, y0: number, y1: number, nn: THREE.Vector3, u0: number, u1: number, v0: number, v1: number, c?: THREE.Color) => {
    const i0 = mb.vertex(a.x, y0, a.z, nn.x, nn.y, nn.z, u0, v0, c);
    const i1 = mb.vertex(b.x, y0, b.z, nn.x, nn.y, nn.z, u1, v0, c);
    const i2 = mb.vertex(b.x, y1, b.z, nn.x, nn.y, nn.z, u1, v1, c);
    const i3 = mb.vertex(a.x, y1, a.z, nn.x, nn.y, nn.z, u0, v1, c);
    mb.tri(i0, i1, i2, nn);
    mb.tri(i0, i2, i3, nn);
  };
  for (const b of world.buildings) {
    let pts = b.pts;
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      area += p.x * q.z - q.x * p.z;
    }
    if (area < 0) pts = [...pts].reverse();
    const roll = rng();
    const kind: FacadeKind = b.h >= 45 || (b.h >= 28 && roll < 0.35)
      ? 'curtain'
      : b.h >= 18
        ? (roll < 0.45 ? 'ribbon' : roll < 0.75 ? 'frame' : 'punched')
        : (roll < 0.7 ? 'punched' : 'ribbon');
    const palette = kind === 'curtain' ? GLASS_TINTS : kind === 'punched' ? PLASTER : CONCRETE;
    const tint = kind === 'punched' ? safeColour(b.colour, palette[Math.floor(rng() * palette.length)]) : new THREE.Color(palette[Math.floor(rng() * palette.length)]);
    const mb = walls[kind];
    const hasShops = b.h >= 7 && kind !== 'curtain';
    const parapet = kind === 'curtain' ? 0.4 : 0.8;
    const top = b.h + parapet;
    let run = Math.floor(rng() * 8) * BAY;
    let shopRun = Math.floor(rng() * 8) * SHOP_WIDTH;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % pts.length];
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      if (len < 0.05) continue;
      n.set((c.z - a.z) / len, 0, -(c.x - a.x) / len);
      const u0 = run;
      const u1 = run + len;
      run = u1;
      // Shops on walls that face a street.
      let base = 0;
      if (hasShops && len > 4) {
        const mid = { x: (a.x + c.x) / 2 + n.x * 3, z: (a.z + c.z) / 2 + n.z * 3 };
        const near = nearestEdge(world, mid, 14);
        if (near && near.dist < near.edge.width / 2 + 9 && near.edge.kind !== 'service') {
          base = SHOP_HEIGHT;
          quad(shops, a, c, 0, SHOP_HEIGHT, n, shopRun, shopRun + len, 0, SHOP_HEIGHT);
          shopRun += len;
          // Concrete veranda canopy over the pavement.
          const d = 1.6;
          const a2 = { x: a.x + n.x * d, z: a.z + n.z * d };
          const c2 = { x: c.x + n.x * d, z: c.z + n.z * d };
          const y = SHOP_HEIGHT;
          quad(canopies, a2, c2, y, y + 0.3, n, 0, len, 0, 0.3);
          const t0 = canopies.vertex(a.x, y + 0.3, a.z, 0, 1, 0, a.x, a.z);
          const t1 = canopies.vertex(c.x, y + 0.3, c.z, 0, 1, 0, c.x, c.z);
          const t2 = canopies.vertex(c2.x, y + 0.3, c2.z, 0, 1, 0, c2.x, c2.z);
          const t3 = canopies.vertex(a2.x, y + 0.3, a2.z, 0, 1, 0, a2.x, a2.z);
          canopies.tri(t0, t1, t2, UP);
          canopies.tri(t0, t2, t3, UP);
          const DOWN = new THREE.Vector3(0, -1, 0);
          const b0 = canopies.vertex(a.x, y, a.z, 0, -1, 0, a.x, a.z);
          const b1 = canopies.vertex(c.x, y, c.z, 0, -1, 0, c.x, c.z);
          const b2 = canopies.vertex(c2.x, y, c2.z, 0, -1, 0, c2.x, c2.z);
          const b3 = canopies.vertex(a2.x, y, a2.z, 0, -1, 0, a2.x, a2.z);
          canopies.tri(b0, b1, b2, DOWN);
          canopies.tri(b0, b2, b3, DOWN);
        }
      }
      quad(mb, a, c, base, top, n, u0, u1, base, top, tint);
      // Inside face of the parapet, seen from above.
      const inward = n.clone().negate();
      quad(roofs, c, a, b.h, top, inward, 0, len, 0, parapet, tint.clone().multiplyScalar(0.8));
    }
    const roofColour = safeColour(b.roof, ROOF_TINTS[Math.floor(rng() * ROOF_TINTS.length)]);
    const faces = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p.x, p.z)), []);
    const base = roofs.pos.length / 3;
    for (const p of pts) roofs.vertex(p.x, b.h, p.z, 0, 1, 0, p.x, p.z, roofColour);
    for (const f of faces) roofs.tri(base + f[0], base + f[1], base + f[2], UP);

    const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const mz = pts.reduce((s, p) => s + p.z, 0) / pts.length;
    if (pointInPolygon({ x: mx, z: mz }, pts)) {
      // Rooftop clutter: water tanks on low blocks, lift rooms and plant on towers.
      if (kind !== 'curtain' && b.h < 30 && rng() < 0.6) {
        for (let k = 0; k < 1 + Math.floor(rng() * 3); k++) tanks.push(new THREE.Matrix4().makeTranslation(mx + (rng() - 0.5) * 3, b.h + 0.75, mz + (rng() - 0.5) * 3));
      }
      if (b.h >= 15 && rng() < 0.7) {
        const w = 3 + rng() * 3;
        plant.push(new THREE.Matrix4().compose(new THREE.Vector3(mx, b.h + 1.6, mz), new THREE.Quaternion().setFromAxisAngle(UP, rng() * 3), new THREE.Vector3(w, 3.2, w * (0.7 + rng() * 0.5))));
      }
    }
  }

  const facadeMats: THREE.MeshStandardMaterial[] = [];
  for (const k of kinds) {
    const set = repeat(facade(k, 10 + kinds.indexOf(k) * 17), 1 / (BAY * TILES), 1 / (FLOOR * TILES));
    const m = pbrMaterial(set, {
      vertexColors: true,
      emissiveMap: set.emissiveMap,
      emissive: 0xffffff,
      emissiveIntensity: 0,
      metalness: k === 'curtain' ? 0.6 : 0,
      envMapIntensity: k === 'curtain' ? 1.6 : 1,
    }, k === 'curtain' ? 0.4 : 1);
    facadeMats.push(m);
    const mesh = new THREE.Mesh(walls[k].build(), m);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  const shopSet = shopfronts();
  for (const t of [shopSet.map, shopSet.normalMap, shopSet.roughnessMap, shopSet.emissiveMap]) t?.repeat.set(1 / (SHOP_WIDTH * 8), 1 / SHOP_HEIGHT);
  const shopMat = pbrMaterial(shopSet, { emissiveMap: shopSet.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0 });
  const shopMesh = new THREE.Mesh(shops.build(), shopMat);
  shopMesh.receiveShadow = true;
  const roofSet = photo(repeat(roof(), 1 / 12), 'dirty_concrete', 4);
  // Mabati (corrugated iron) verandas over the shops.
  const mabati = photo(repeat(roof(7), 1 / 12), 'rusty_corrugated_iron', 6);
  const canopyMesh = new THREE.Mesh(canopies.build(), pbrMaterial(mabati, { metalness: 0.4 }));
  canopyMesh.castShadow = canopyMesh.receiveShadow = true;
  const roofMesh = new THREE.Mesh(roofs.build(), pbrMaterial(roofSet, { vertexColors: true }));
  roofMesh.castShadow = roofMesh.receiveShadow = true;
  group.add(shopMesh, canopyMesh, roofMesh);

  const tankMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.75, 0.8, 1.5, 16), new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.45 }), Math.max(1, tanks.length));
  tanks.forEach((m, i) => tankMesh.setMatrixAt(i, m));
  tankMesh.count = tanks.length;
  const plantMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pbrMaterial(roofSet, { color: 0xcfc8bb }), Math.max(1, plant.length));
  plant.forEach((m, i) => plantMesh.setMatrixAt(i, m));
  plantMesh.count = plant.length;
  tankMesh.castShadow = plantMesh.castShadow = true;
  group.add(tankMesh, plantMesh);

  // Street lights along main roads; trees along quieter streets and in parks.
  const poles: THREE.Matrix4[] = [];
  const bulbs: THREE.Matrix4[] = [];
  const trees: THREE.Vector3[] = [];
  const q = new THREE.Quaternion();
  const blocked = (p: Vec2) => {
    for (const b of world.buildings) {
      if (p.x < b.minX - 1 || p.x > b.maxX + 1 || p.z < b.minZ - 1 || p.z > b.maxZ + 1) continue;
      if (pointInPolygon(p, b.pts)) return true;
    }
    return false;
  };
  const spacing = high ? 30 : 45;
  for (const e of world.edges) {
    if (e.length < 20) continue;
    const half = e.width / 2;
    for (let s = 10; s < e.length - 10; s += spacing) {
      let i = 1;
      while (i < e.pts.length - 1 && e.cum[i] < s) i++;
      const p0 = e.pts[i - 1];
      const p1 = e.pts[i];
      const t = (s - e.cum[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1);
      const h = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      const lx = Math.cos(h);
      const lz = -Math.sin(h);
      const px = p0.x + (p1.x - p0.x) * t;
      const pz = p0.z + (p1.z - p0.z) * t;
      for (const side of [1, -1]) {
        const off = (half + 0.7) * side;
        const spot = { x: px + lx * off, z: pz + lz * off };
        if (e.major) {
          if (side === -1 && e.width < 12) continue;
          if (blocked(spot)) continue;
          q.setFromAxisAngle(UP, h + (side === 1 ? -Math.PI / 2 : Math.PI / 2));
          poles.push(new THREE.Matrix4().compose(new THREE.Vector3(spot.x, 0, spot.z), q, new THREE.Vector3(1, 1, 1)));
          bulbs.push(new THREE.Matrix4().compose(new THREE.Vector3(spot.x - lx * side * 2.1, 8.55, spot.z - lz * side * 2.1), q, new THREE.Vector3(1, 1, 1)));
        } else if (rng() < 0.45) {
          const tp = { x: px + lx * (half + 2.2) * side, z: pz + lz * (half + 2.2) * side };
          if (!blocked(tp)) trees.push(new THREE.Vector3(tp.x, 0, tp.z));
        }
      }
    }
  }
  for (const park of world.parks) {
    let pminX = Infinity, pmaxX = -Infinity, pminZ = Infinity, pmaxZ = -Infinity;
    for (const p of park) {
      pminX = Math.min(pminX, p.x); pmaxX = Math.max(pmaxX, p.x);
      pminZ = Math.min(pminZ, p.z); pmaxZ = Math.max(pmaxZ, p.z);
    }
    const count = Math.min(400, ((pmaxX - pminX) * (pmaxZ - pminZ)) / (high ? 260 : 600));
    for (let i = 0; i < count; i++) {
      const p = { x: pminX + rng() * (pmaxX - pminX), z: pminZ + rng() * (pmaxZ - pminZ) };
      if (pointInPolygon(p, park)) trees.push(new THREE.Vector3(p.x, 0, p.z));
    }
  }

  // Lamp posts: tapered pole, curved arm and a flat LED head.
  const metal = new THREE.MeshStandardMaterial({ color: 0x6b6f73, metalness: 0.7, roughness: 0.45 });
  const poleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.08, 0.15, 9, 10).translate(0, 4.5, 0).toNonIndexed(),
    new THREE.CylinderGeometry(0.22, 0.25, 0.6, 10).translate(0, 0.3, 0).toNonIndexed(),
    new THREE.TorusGeometry(0.6, 0.05, 6, 10, Math.PI / 2).rotateY(-Math.PI / 2).translate(0, 8.4, 0.6).toNonIndexed(),
    new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6).rotateX(Math.PI / 2).translate(0, 9.0, 1.35).toNonIndexed(),
    new THREE.BoxGeometry(0.42, 0.14, 0.9).translate(0, 8.95, 2.1).toNonIndexed(),
  ])!;
  const poleMesh = new THREE.InstancedMesh(poleGeo, metal, Math.max(1, poles.length));
  poles.forEach((m, i) => poleMesh.setMatrixAt(i, m));
  poleMesh.count = poles.length;
  poleMesh.castShadow = true;
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8, toneMapped: false });
  const bulbMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.04, 0.75), bulbMat, Math.max(1, bulbs.length));
  bulbs.forEach((m, i) => bulbMesh.setMatrixAt(i, m));
  bulbMesh.count = bulbs.length;
  // Soft pool of light under each lamp: a radial falloff, added on top of the ground.
  const poolCanvas = document.createElement('canvas');
  poolCanvas.width = poolCanvas.height = 128;
  const pg = poolCanvas.getContext('2d')!;
  const grad = pg.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.15)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  pg.fillStyle = grad;
  pg.fillRect(0, 0, 128, 128);
  const poolTex = new THREE.CanvasTexture(poolCanvas);
  const poolMat = new THREE.MeshBasicMaterial({ color: 0xffc77a, map: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const poolMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2), poolMat, Math.max(1, bulbs.length));
  const tmp = new THREE.Vector3();
  bulbs.forEach((m, i) => {
    tmp.setFromMatrixPosition(m);
    poolMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(tmp.x, 0.14, tmp.z));
  });
  poolMesh.count = bulbs.length;
  group.add(poleMesh, bulbMesh, poolMesh);

  // Trees: three species, each an instanced trunk and canopy.
  const leafTex = leaves();
  leafTex.repeat.set(3, 3);
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.85, color: 0xffffff });
  const barkMat = new THREE.MeshStandardMaterial({ map: bark(), roughness: 0.95 });
  const species = [
    { // broad-leaved street tree
      trunk: trunk(3.2, [[0.9, 3.6, 0.3], [-0.7, 3.4, -0.4], [0.1, 3.8, -0.8]]),
      crown: canopy([[0, 4.6, 0, 1.9], [1.1, 4.2, 0.3, 1.4], [-1.0, 4.3, -0.4, 1.5], [0.2, 5.4, -0.3, 1.3], [-0.2, 4.1, 1.0, 1.3]], 1),
    },
    { // flat-topped acacia
      trunk: trunk(3.6, [[1.4, 4.2, 0.2], [-1.2, 4.0, -0.5], [0.3, 4.3, 1.2]]),
      crown: canopy([[0, 4.6, 0, 1.6], [1.6, 4.5, 0.3, 1.4], [-1.5, 4.4, -0.5, 1.5], [0.4, 4.6, 1.5, 1.3], [-0.4, 4.6, -1.6, 1.3]], 2).scale(1, 0.38, 1).translate(0, 2.9, 0),
    },
    { // tall eucalyptus-like
      trunk: trunk(6, [[0.6, 6.5, 0.2], [-0.5, 6.0, -0.3]]),
      crown: canopy([[0, 7, 0, 1.4], [0.5, 8.2, 0.2, 1.2], [-0.4, 6.2, -0.3, 1.3], [0.1, 9.2, -0.1, 0.9]], 3),
    },
  ];
  const buckets: THREE.Vector3[][] = [[], [], []];
  for (const p of trees) buckets[rng() < 0.55 ? 0 : rng() < 0.6 ? 1 : 2].push(p);
  const colour = new THREE.Color();
  species.forEach((sp, k) => {
    const list = buckets[k];
    if (!list.length) return;
    const trunks = new THREE.InstancedMesh(sp.trunk, barkMat, list.length);
    const crowns = new THREE.InstancedMesh(sp.crown, leafMat, list.length);
    list.forEach((p, i) => {
      const s = 0.8 + rng() * 0.6;
      const m = new THREE.Matrix4().compose(p, q.setFromAxisAngle(UP, rng() * 6.28), new THREE.Vector3(s, s, s));
      trunks.setMatrixAt(i, m);
      crowns.setMatrixAt(i, m);
      // Some street trees are jacarandas in purple bloom.
      const purple = k === 0 && rng() < 0.25;
      crowns.setColorAt(i, purple ? colour.set('#b49ae8') : colour.setHSL(0.24 + rng() * 0.06, 0.35 + rng() * 0.2, 0.42 + rng() * 0.15));
    });
    trunks.castShadow = crowns.castShadow = true;
    crowns.receiveShadow = true;
    group.add(trunks, crowns);
  });

  return {
    group,
    setNight(night) {
      for (const m of facadeMats) m.emissiveIntensity = night * 1.1;
      shopMat.emissiveIntensity = night * 1.4;
      bulbMat.color.setRGB(0.6 + night * 1.8, 0.56 + night * 1.6, 0.45 + night * 1.1);
      poolMat.opacity = night * 0.35;
    },
  };
}

// ---------- Sky and light ----------

export interface Environment {
  sun: THREE.DirectionalLight;
  update(daylight: number, focus: THREE.Vector3, time: number): number; // returns night 0..1
}

const DAY_FOG = new THREE.Color(0xa9c2d8);
const DUSK_FOG = new THREE.Color(0xd9a27a);
const NIGHT_FOG = new THREE.Color(0x0c1226);

/** Gradient sky with a sun, used only to light reflections and ambient (image-based lighting). */
function envSkyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      ground: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColour: { value: new THREE.Color() },
      hdr: { value: null as THREE.Texture | null },
      hdrMix: { value: 0 },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir; uniform vec3 sunColour; uniform sampler2D hdr; uniform float hdrMix;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = d.y > 0.0 ? mix(horizon, top, pow(d.y, 0.55)) : mix(horizon * 0.8, ground, pow(-d.y, 0.35));
        if (hdrMix > 0.0) {
          // A photographed highveld sky (Poly Haven CC0), its own sun clamped so ours rules.
          vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
          vec3 photo = d.y > 0.0 ? min(texture2D(hdr, uv).rgb, vec3(3.0)) * 0.55 : mix(horizon * 0.8, ground, pow(-d.y, 0.35));
          c = mix(c, photo, hdrMix);
        }
        float s = max(dot(d, sunDir), 0.0);
        c += sunColour * (pow(s, 600.0) * 60.0 + pow(s, 12.0) * 0.5);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

export function createEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: 'high' | 'low' = 'high'): Environment {
  const sky = new Sky();
  sky.scale.setScalar(5000);
  const u = sky.material.uniforms;
  u.turbidity.value = 2.5;
  u.rayleigh.value = 1.2;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.8;
  scene.add(sky);

  const envScene = new THREE.Scene();
  const envMat = envSkyMaterial();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), envMat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envTarget: THREE.WebGLRenderTarget | null = null;
  let envAge = Infinity;
  new HDRLoader().load(`${import.meta.env.BASE_URL}assets/hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr`, (t) => {
    envMat.uniforms.hdr.value = t;
    envAge = Infinity; // rebuild the lighting with the photo sky
  });

  const fogColour = new THREE.Color();
  scene.fog = new THREE.Fog(fogColour, 300, 1500);
  const background = new THREE.Color();
  scene.background = background;

  const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x5a4a3a, 0.3);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3);
  const high = quality === 'high';
  sun.castShadow = true;
  const shadowSize = high ? 4096 : 1024;
  const shadowRange = high ? 130 : 60;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = high ? 0.35 : 0.6;
  sun.shadow.radius = 3;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -shadowRange;
  sc.right = sc.top = shadowRange;
  sc.near = 1;
  sc.far = 600;
  scene.add(hemi, sun, sun.target);

  const starPos: number[] = [];
  const r = makeRng(77);
  for (let i = 0; i < 1500; i++) {
    const theta = r() * Math.PI * 2;
    const phi = Math.acos(r() * 0.95);
    starPos.push(Math.sin(phi) * Math.cos(theta) * 1500, Math.cos(phi) * 1500, Math.sin(phi) * Math.sin(theta) * 1500);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, sizeAttenuation: false, transparent: true, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  const sunDir = new THREE.Vector3();
  const moon = new THREE.Color(0x8aa4ff);
  const warm = new THREE.Color();
  const texel = (shadowRange * 2) / shadowSize;
  const eu = envMat.uniforms;
  const tmp = new THREE.Color();

  return {
    sun,
    update(d, focus, time) {
      // Sun height follows daylight; it sets in the west (+x is east on the map).
      const elevation = THREE.MathUtils.lerp(-0.25, 1.15, d);
      sunDir.set(-Math.cos(elevation) * 0.8, Math.sin(elevation), 0.45).normalize();
      u.sunPosition.value.copy(sunDir).multiplyScalar(450000);
      u.time.value = time;
      const night = 1 - THREE.MathUtils.smoothstep(d, 0.2, 0.55);

      if (d > 0.5) fogColour.copy(DUSK_FOG).lerp(DAY_FOG, (d - 0.5) * 2);
      else fogColour.copy(NIGHT_FOG).lerp(DUSK_FOG, Math.pow(d * 2, 1.5));
      (scene.fog as THREE.Fog).color.copy(fogColour);
      background.copy(fogColour);

      warm.setHSL(0.08, 0.75, 0.6 + d * 0.32);
      sun.color.copy(warm).lerp(moon, night);
      sun.intensity = 0.2 + 3 * d;
      hemi.intensity = 0.15 + 0.2 * d;
      starMat.opacity = Math.max(0, 1 - d * 2.5);
      stars.position.copy(focus);
      sky.visible = d > 0.04;

      // Shadows follow the player, snapped to whole texels so edges do not shimmer.
      const light = night > 0.5 ? sunDir.clone().setY(Math.abs(sunDir.y) + 0.6).normalize() : sunDir;
      const fx = Math.round(focus.x / texel) * texel;
      const fz = Math.round(focus.z / texel) * texel;
      sun.target.position.set(fx, 0, fz);
      sun.position.set(fx, 0, fz).addScaledVector(light, 250);

      // Refresh the reflection/ambient environment now and then.
      envAge += 1;
      if (envAge > 180) {
        envAge = 0;
        const day = THREE.MathUtils.smoothstep(d, 0.3, 0.75);
        const dusk = Math.max(0, 1 - Math.abs(d - 0.38) * 4);
        eu.top.value.set(0x050912).lerp(tmp.set(0x2f62b0), day);
        eu.horizon.value.set(0x1a1c28).lerp(tmp.set(0xc4d6e6), day).lerp(tmp.set(0xe09a62), dusk * 0.7);
        eu.ground.value.set(0x0a0a0c).lerp(tmp.set(0x4e463c), day);
        eu.sunDir.value.copy(sunDir);
        eu.hdrMix.value = eu.hdr.value ? day : 0;
        eu.sunColour.value.copy(warm).multiplyScalar(day + dusk * 0.5);
        const next = pmrem.fromScene(envScene, 0, 0.1, 1000);
        envTarget?.dispose();
        envTarget = next;
        scene.environment = next.texture;
        scene.environmentIntensity = 0.9;
      }
      return night;
    },
  };
}

// ---------- Player vehicles ----------

export type PlayerVehicle = 'bicycle' | 'boda' | 'saloon' | 'pickup' | 'matatu';

export interface VehicleModel {
  root: THREE.Group;
  tilt: THREE.Group;
  rider: THREE.Object3D; // hidden in first-person view
  cockpit: THREE.Object3D; // only shown in first-person view
  wheel: THREE.Object3D | null; // steering wheel or handlebar, turned with steering
  setCargo(kind: 'parcel' | 'express' | 'fragile' | 'cargo' | null, passengers: number): void;
  spin(distance: number): void;
  update(night: number, boosting: boolean, t: number, steer: number): void;
}

const SKINS = [0x5a3825, 0x6e4530, 0x8d5a3b, 0x3f2a1d, 0xa8754f, 0x4a2e1f];
const SHIRTS = [0xd7263d, 0x2a5aa8, 0xf4f4f4, 0x2f6b3a, 0x7b2dff, 0x1f2a36, 0xffb800, 0x9c6b3c, 0x00b3a4, 0x5c5f63];
const TROUSERS = [0x2e3a59, 0x1f1f22, 0x4a4136, 0x5c5f63, 0x283a2e, 0x6b5a45];

function randomLook(seed: number) {
  const r = makeRng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  return { skin: pick(SKINS), top: pick(SHIRTS), bottom: pick(TROUSERS) };
}

const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
};

export function buildPlayerVehicle(id: PlayerVehicle): VehicleModel {
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  root.add(tilt);
  const rider = new THREE.Group();
  const cockpit = new THREE.Group();
  cockpit.visible = false;
  tilt.add(rider, cockpit);
  const wheels: THREE.Object3D[] = [];
  const passengers: THREE.Object3D[] = [];
  let steeringWheel: THREE.Object3D | null = null;
  let parcel: THREE.Mesh | null = null;
  let cargoLoad: THREE.Object3D | null = null;
  const parcelMat = new THREE.MeshStandardMaterial({ color: 0xb07a45, roughness: 0.85 });
  let wheelRadius = 0.31;

  const flameMat = new THREE.MeshBasicMaterial({ color: 0x6fd3ff, toneMapped: false, transparent: true, opacity: 0.9 });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.8, 10).rotateX(-Math.PI / 2), flameMat);
  flame.visible = false;
  tilt.add(flame);
  const head = new THREE.SpotLight(0xfff0c8, 0, 70, 0.55, 0.6, 1.1);
  head.target.position.set(0, 0, 16);
  root.add(head, head.target);

  if (id === 'boda' || id === 'bicycle') {
    const cycle = id === 'bicycle';
    const bike = cycle ? buildBicycle() : buildMotorbike(0xa8121e);
    if (cycle) wheelRadius = 0.35;
    tilt.add(bike.frame, bike.front, bike.rearWheel);
    wheels.push(bike.frontWheel, bike.rearWheel);
    steeringWheel = bike.front;
    const riderPerson = buildPerson(cycle ? { skin: 0x5a3825, top: 0xd7263d, bottom: 0x2e3a59 } : { skin: 0x5a3825, top: 0x2c3442, bottom: 0x1f1f22, helmet: 0xf2b705, vest: true });
    riderPerson.pose('ride');
    riderPerson.root.position.set(0, 1.0, -0.28);
    rider.add(riderPerson.root);
    parcel = box(0.5, 0.42, 0.46, parcelMat, bike.rack.x, bike.rack.y + 0.22, bike.rack.z);
    if (cycle) riderPerson.root.position.set(0, 1.02, -0.2);
    tilt.add(parcel);
    flame.position.set(0.17, 0.45, -1.0);
    head.position.set(0, 1.08, 0.8);
  } else {
    const isMatatu = id === 'matatu';
    const isPickup = id === 'pickup';
    const style = id;
    const parts = vehicleBody(style, false, 'clearGlass');
    const s = parts.spec;
    const body = new THREE.Mesh(parts.geometry, vehicleMaterials(parts, isMatatu ? { paint: 0x111111, livery: 3, plate: 99 } : isPickup ? { paint: 0xd9d4c8, plate: 61 } : { paint: 0xf4f4f4, plate: 42 }));
    body.castShadow = true;
    body.receiveShadow = true;
    tilt.add(body);
    wheelRadius = s.wheelR;
    for (const z of [-s.wheelBase / 2, s.wheelBase / 2]) {
      for (const x of [-1, 1] as const) {
        const w = carWheel(s.wheelR, s.wheelW, x);
        w.position.set(x * (s.width / 2 - s.wheelW / 2 + 0.02), s.wheelR, z);
        tilt.add(w);
        wheels.push(w);
      }
    }
    // Cabin interior, seen through the glass.
    const seatY = isMatatu ? 0.85 : 0.48;
    const rows = isMatatu ? [s.length / 2 - 1.25, 0.6, -0.3, -1.2, -2.0] : isPickup ? [0.1] : [0.15, -0.75];
    if (isPickup) {
      // Load in the bed: sacks and crates, shown while carrying cargo.
      const load = new THREE.Group();
      const sack = new THREE.MeshStandardMaterial({ color: 0xcfc3a3, roughness: 0.95 });
      const crate = new THREE.MeshStandardMaterial({ color: 0x9a6a3c, roughness: 0.85 });
      for (let i = 0; i < 6; i++) load.add(box(0.7, 0.32, 0.5, i % 3 === 2 ? crate : sack, (i % 2 ? 0.38 : -0.38), 0.95 + Math.floor(i / 4) * 0.33, -1.0 - (Math.floor(i / 2) % 2) * 0.62));
      load.visible = false;
      tilt.add(load);
      cargoLoad = load;
    }
    for (const z of rows) {
      tilt.add(box(s.width - 0.3, 0.14, 0.5, MAT.seat, 0, seatY, z));
      tilt.add(box(s.width - 0.3, 0.55, 0.1, MAT.seat, 0, seatY + 0.33, z - 0.26));
    }
    // Driver on the right, as in Kenya.
    const driverZ = rows[0];
    const driver = buildPerson({ ...randomLook(3), top: isMatatu ? 0x6b2d8f : 0x2a5aa8 });
    driver.pose('sit');
    driver.root.position.set(-0.4, seatY + 0.07, driverZ);
    rider.add(driver.root);
    const seats: [number, number][] = isMatatu
      ? ([[0.45, rows[0]], ...rows.slice(1).flatMap((z) => [[-0.5, z], [0.1, z], [0.6, z]])] as [number, number][]).slice(0, 12)
      : [[0.4, rows[0]], [-0.42, rows[1]], [0.42, rows[1]]];
    (isPickup ? seats.slice(0, 1) : seats).forEach(([x, z], i) => {
      const p = buildPerson(randomLook(i * 17 + 5));
      p.pose('sit');
      p.root.position.set(x, seatY + 0.07, z);
      p.root.visible = false;
      tilt.add(p.root);
      passengers.push(p.root);
    });
    flame.position.set(0.55, 0.32, -s.length / 2 - 0.35);
    head.position.set(0, s.light, s.length / 2 - 0.1);

    // First person: dashboard, gauges, pillars, roof lining and mirror.
    const dashZ = driverZ + (isMatatu ? 0.75 : 0.72);
    const dashY = seatY + (isMatatu ? 0.55 : 0.5);
    const dash = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, s.width - 0.5, 6, 12).rotateZ(Math.PI / 2), MAT.dash);
    dash.scale.set(1, 1, 1.6);
    dash.position.set(0, dashY, dashZ);
    cockpit.add(dash);
    const gauge = new THREE.Mesh(new THREE.CircleGeometry(0.07, 24), new THREE.MeshStandardMaterial({ color: 0x0b0b0c, emissive: 0x1f3a52, emissiveIntensity: 0.8 }));
    for (const dx of [-0.08, 0.08]) {
      const g = gauge.clone();
      g.position.set(-0.4 + dx, dashY + 0.12, dashZ - 0.22);
      g.rotation.x = -0.4;
      g.rotation.y = Math.PI;
      cockpit.add(g);
    }
    const sw = new THREE.Group();
    sw.position.set(-0.4, dashY + 0.05, dashZ - 0.36);
    sw.rotation.x = -0.4;
    sw.add(new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.022, 10, 32), MAT.plastic));
    sw.add(box(0.3, 0.05, 0.03, MAT.plastic, 0, -0.04, 0));
    sw.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 16).rotateX(Math.PI / 2), MAT.trim));
    cockpit.add(sw);
    steeringWheel = sw;
    const roofY = s.cabin[1][1] - 0.04;
    cockpit.add(box(s.width - 0.2, 0.04, 2.2, new THREE.MeshStandardMaterial({ color: 0xc9c3b6, roughness: 0.95 }), 0, roofY, driverZ - 0.6));
    const paintMat = (body.material as THREE.Material[])[parts.slots.indexOf('paint')];
    for (const x of [-1, 1]) {
      const pillar = box(0.07, 0.75, 0.07, paintMat, x * (s.width / 2 - 0.14), dashY + 0.4, dashZ - 0.05);
      pillar.rotation.x = -0.55;
      cockpit.add(pillar);
    }
    cockpit.add(box(0.22, 0.06, 0.02, MAT.glass, 0, roofY - 0.09, dashZ - 0.35));
  }

  return {
    root,
    tilt,
    rider,
    cockpit,
    wheel: steeringWheel,
    setCargo(kind, count) {
      if (cargoLoad) cargoLoad.visible = kind === 'cargo';
      if (parcel) {
        parcel.visible = kind !== null;
        parcelMat.color.setHex(kind === 'express' ? 0xc0223f : kind === 'fragile' ? 0x2f78c4 : 0xb07a45);
      }
      passengers.forEach((p, i) => (p.visible = i < count));
    },
    spin(distance) {
      for (const w of wheels) w.rotation.x += distance / wheelRadius;
    },
    update(night, boosting, t, steer) {
      head.intensity = night * 60;
      flame.visible = boosting;
      if (boosting) flame.scale.set(1, 1, 0.7 + Math.sin(t * 60) * 0.25 + Math.random() * 0.2);
      if (steeringWheel) {
        if (id === 'boda' || id === 'bicycle') steeringWheel.rotation.y = steer * 0.3;
        else steeringWheel.rotation.z = steer * 1.4;
      }
    },
  };
}

// ---------- Traffic cars ----------

export function setCarLights(night: number): void {
  setVehicleLights(night);
}

export interface CarModel {
  root: THREE.Group;
  spin(distance: number): void;
}

/** Saloons, station wagons, pickups and matatus for traffic. Faces +z. */
export function buildCar(kind: number, shadows = true): CarModel {
  const root = new THREE.Group();
  const parts = vehicleBody(trafficStyle(kind));
  const mesh = new THREE.Mesh(parts.geometry, vehicleMaterials(parts, trafficLook(kind)));
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  root.add(mesh);
  return { root, spin() {} };
}

// ---------- Markers ----------

export interface Marker {
  root: THREE.Group;
  update(t: number): void;
  setColour(color: number): void;
}

/** Glowing ring and light beam marking where to go. */
export function buildMarker(color: number): Marker {
  const root = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.2, 8, 40), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.25;
  const inner = new THREE.Mesh(
    new THREE.CircleGeometry(3, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }),
  );
  inner.position.y = 0.2;
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 120, 20, 1, true), beamMat);
  beam.position.y = 60;
  root.add(ring, inner, beam);
  return {
    root,
    update(t) {
      ring.scale.setScalar(1 + Math.sin(t * 5) * 0.08);
      beamMat.opacity = 0.18 + Math.sin(t * 3) * 0.05;
    },
    setColour(c) {
      ringMat.color.setHex(c).multiplyScalar(1.6);
      (inner.material as THREE.MeshBasicMaterial).color.setHex(c);
      beamMat.color.setHex(c);
    },
  };
}

// ---------- Petrol stations ----------

export interface Station extends Vec2 {
  brand: string;
  colour: string;
  heading: number;
}

const BRANDS: [string, string][] = [['TWIGA', '#e2231a'], ['SIMBA', '#0a5bd3'], ['JUA ENERGY', '#f2a900'], ['KIFARU', '#0f8a4b']];

/** Pick well-spread kerbside spots on main roads for petrol stations. */
export function pickStations(world: World, count: number): Station[] {
  // Main streets, but not the elevated expressway.
  const candidates = world.spots.filter((s) => world.edges[s.edge].major && !/expressway/i.test(world.edges[s.edge].name ?? ''));
  const pool = candidates.length > count * 4 ? candidates : world.spots;
  const chosen: Vec2[] = [];
  const out: Station[] = [];
  const r = makeRng(99);
  for (let k = 0; k < count && pool.length; k++) {
    let best = pool[0];
    let bestD = -1;
    for (let i = 0; i < 300; i++) {
      const s = pool[Math.floor(r() * pool.length)];
      const d = chosen.length ? Math.min(...chosen.map((c) => Math.hypot(c.x - s.x, c.z - s.z))) : 1e9;
      if (d > bestD) {
        bestD = d;
        best = s;
      }
    }
    chosen.push(best);
    const near = nearestEdge(world, best, 20);
    let heading = 0;
    if (near) {
      const e = near.edge;
      let i = 1;
      while (i < e.pts.length - 1 && e.cum[i] < near.s) i++;
      heading = Math.atan2(e.pts[i].x - e.pts[i - 1].x, e.pts[i].z - e.pts[i - 1].z);
    }
    const [brand, colour] = BRANDS[k % BRANDS.length];
    out.push({ x: best.x, z: best.z, brand, colour, heading });
  }
  return out;
}

function priceBoard(brand: string, colour: string, petrol: number, diesel: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = colour;
  g.fillRect(0, 0, 128, 256);
  g.fillStyle = '#fff';
  g.font = 'bold 22px Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText(brand, 64, 40, 118);
  g.fillStyle = '#111';
  g.fillRect(8, 70, 112, 170);
  g.fillStyle = '#ffb400';
  g.font = 'bold 15px Arial, sans-serif';
  g.fillText('PETROL', 64, 98);
  g.font = 'bold 26px monospace';
  g.fillText(petrol.toFixed(2), 64, 130);
  g.font = 'bold 15px Arial, sans-serif';
  g.fillText('DIESEL', 64, 175);
  g.font = 'bold 26px monospace';
  g.fillText(diesel.toFixed(2), 64, 207);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Forecourts: canopy on pillars, pumps, and a price totem. */
export function buildStations(stations: Station[], petrol: number, diesel: number): { group: THREE.Group; setNight(n: number): void } {
  const group = new THREE.Group();
  const concrete = new THREE.MeshStandardMaterial({ color: 0xdedad2, roughness: 0.8 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.6, roughness: 0.35 });
  const glow = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.3 });
  for (const s of stations) {
    const root = new THREE.Group();
    // Set back from the kerb onto the verge (+x is the left of travel; Kenya drives on the left).
    root.position.set(s.x + Math.cos(s.heading) * 4.5, 0, s.z - Math.sin(s.heading) * 4.5);
    root.rotation.y = s.heading;
    const brand = new THREE.MeshStandardMaterial({ color: s.colour, roughness: 0.4 });
    // Canopy over the kerb lane and forecourt (+x is the left of travel; Kenya drives on the left).
    const canopy = box(7.5, 0.7, 12, brand, 2.2, 5.4, 0);
    canopy.receiveShadow = true;
    root.add(canopy, box(7.3, 0.08, 11.8, glow, 2.2, 5.02, 0));
    for (const [x, z] of [[4.8, -4], [4.8, 4], [0.4, -4], [0.4, 4]]) root.add(box(0.35, 5.1, 0.35, steel, x, 2.55, z));
    // Pump islands.
    for (const z of [-2.2, 2.2]) {
      root.add(box(1.2, 0.2, 2.6, concrete, 4.8, 0.1, z));
      const pump = box(0.6, 1.7, 0.9, steel, 4.8, 1.05, z);
      root.add(pump, box(0.62, 0.35, 0.92, brand, 4.8, 1.75, z));
    }
    // Price totem.
    const sign = new THREE.Mesh(new THREE.BoxGeometry(1.6, 3.2, 0.3), [steel, steel, brand, brand, new THREE.MeshStandardMaterial({ map: priceBoard(s.brand, s.colour, petrol, diesel), emissive: 0xffffff, emissiveIntensity: 0.15, emissiveMap: null }), new THREE.MeshStandardMaterial({ map: priceBoard(s.brand, s.colour, petrol, diesel) })]);
    sign.position.set(6.8, 3.6, -7);
    sign.castShadow = true;
    root.add(sign, box(0.25, 2.2, 0.25, steel, 6.8, 1.1, -7));
    group.add(root);
  }
  return {
    group,
    setNight(n) {
      glow.emissiveIntensity = 0.3 + n * 2.2;
    },
  };
}
