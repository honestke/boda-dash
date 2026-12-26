import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng, type Vec2 } from './logic';
import { type Signals, type World, buildingAt, nearestEdge, pointAt, pointInPolygon, roadClearance, signalState } from './world';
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
  lowTextures,
  setTextureQuality,
  shopfronts,
  soil,
} from './textures';
import {
  MAT,
  buildBicycle,
  buildMotorbike,
  carWheel,
  setVehicleLights,
  trafficLook,
  trafficStyle,
  vehicleBody,
  vehicleMaterials,
  BIKE_POD_TILT,
} from './models';
import { bikeInstruments, carInterior, type Gauges } from './cockpit';
import { buildPerson, reach, type Person } from './people';
import { Roadside } from './roadside';
import { buildSky } from './sky';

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
function ribbon(mb: MeshBuilder, pts: Vec2[], half: number, y: number, offset = 0, uScale = 1, vScale = 1, worldUv = false): void {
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
    const lX = cx + lx * half * scale;
    const lZ = cz + lz * half * scale;
    const rX = cx - lx * half * scale;
    const rZ = cz - lz * half * scale;
    // World-space UVs where strips overlap (junctions, dual carriageways), so overlaps match and never flicker.
    const L = mb.vertex(lX, y, lZ, 0, 1, 0, worldUv ? lX : 0, worldUv ? lZ : dist * vScale);
    const R = mb.vertex(rX, y, rZ, 0, 1, 0, worldUv ? rX : half * 2 * uScale, worldUv ? rZ : dist * vScale);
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
  /** Show only the tiles near the camera; the region is far too big to draw at once. */
  update(focus: Vec2): void;
}

/** Tile size in metres: finer on phones, so less of what is off screen gets drawn. */
let TILE = 500;
const PROP_TILE = 150; // trees and lamp posts, which switch to simple shapes with distance

/**
 * Split every mesh in `group` into square tiles so far-away parts can be hidden.
 * Plain meshes are cut by triangle; instanced meshes by instance position.
 */
interface Tile { group: THREE.Group; x: number; z: number }
/** One patch of trees or lamp posts, with full and simple versions. */
interface PropTile { x: number; z: number; full: THREE.Object3D; simple: THREE.Object3D | null }

function tileGroup(group: THREE.Group): { tiles: Tile[]; props: PropTile[] } {
  const tiles = new Map<string, Tile>();
  const props: PropTile[] = [];
  const tileFor = (x: number, z: number) => {
    const ix = Math.floor(x / TILE);
    const iz = Math.floor(z / TILE);
    const key = ix + ',' + iz;
    let t = tiles.get(key);
    if (!t) {
      t = { group: new THREE.Group(), x: (ix + 0.5) * TILE, z: (iz + 0.5) * TILE };
      tiles.set(key, t);
    }
    return t;
  };
  for (const child of [...group.children]) {
    if (child.userData.whole) continue;
    if (child instanceof THREE.InstancedMesh) {
      const isProp = !!child.userData.prop;
      const size = isProp ? PROP_TILE : TILE;
      const buckets = new Map<string, number[]>();
      const m = new THREE.Matrix4();
      for (let i = 0; i < child.count; i++) {
        child.getMatrixAt(i, m);
        const key = Math.floor(m.elements[12] / size) + ',' + Math.floor(m.elements[14] / size);
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = []));
        b.push(i);
      }
      for (const list of buckets.values()) {
        const part = new THREE.InstancedMesh(child.geometry, child.material, list.length);
        list.forEach((src, j) => {
          child.getMatrixAt(src, m);
          part.setMatrixAt(j, m);
          if (child.instanceColor) part.setColorAt(j, new THREE.Color().fromArray(child.instanceColor.array, src * 3));
        });
        part.castShadow = child.castShadow;
        part.receiveShadow = child.receiveShadow;
        part.frustumCulled = true;
        part.computeBoundingSphere();
        child.getMatrixAt(list[0], m);
        if (!isProp) {
          tileFor(m.elements[12], m.elements[14]).group.add(part);
          continue;
        }
        let simple: THREE.InstancedMesh | null = null;
        const far = child.userData.far as THREE.BufferGeometry | undefined;
        if (far) {
          simple = new THREE.InstancedMesh(far, child.material, list.length);
          simple.instanceMatrix = part.instanceMatrix;
          simple.instanceColor = part.instanceColor;
          simple.computeBoundingSphere();
          group.add(simple);
        }
        group.add(part);
        props.push({ x: (Math.floor(m.elements[12] / PROP_TILE) + 0.5) * PROP_TILE, z: (Math.floor(m.elements[14] / PROP_TILE) + 0.5) * PROP_TILE, full: part, simple });
      }
      group.remove(child);
      continue;
    }
    if (!(child instanceof THREE.Mesh)) continue;
    const g = child.geometry as THREE.BufferGeometry;
    const index = g.index;
    const pos = g.getAttribute('position');
    if (!index || !pos) continue;
    // Count each tile's triangles, then deal them out: plain arrays, as this runs over millions of vertices.
    const count = index.count / 3;
    const ix = index.array;
    const p = pos.array;
    const tileIds = new Map<number, number>();
    const keys: [number, number][] = [];
    const sizes: number[] = [];
    const owner = new Uint32Array(count);
    for (let t = 0; t < count; t++) {
      const a = ix[t * 3] * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3;
      const kx = Math.floor((p[a] + p[b] + p[c]) / 3 / TILE);
      const kz = Math.floor((p[a + 2] + p[b + 2] + p[c + 2]) / 3 / TILE);
      const key = (kx + 5000) * 10000 + kz + 5000;
      let id = tileIds.get(key);
      if (id === undefined) {
        id = keys.length;
        tileIds.set(key, id);
        keys.push([kx, kz]);
        sizes.push(0);
      }
      owner[t] = id;
      sizes[id]++;
    }
    const lists = sizes.map((n) => new Uint32Array(n));
    const filled = new Uint32Array(sizes.length);
    for (let t = 0; t < count; t++) lists[owner[t]][filled[owner[t]]++] = t;
    const remap = new Uint32Array(pos.count);
    const stamp = new Uint32Array(pos.count);
    const used = new Uint32Array(pos.count);
    lists.forEach((list, id) => {
      // Compact the vertices this tile uses.
      let n = 0;
      const idx = new Uint32Array(list.length * 3);
      for (let i = 0; i < list.length; i++) {
        for (let k = 0; k < 3; k++) {
          const v = ix[list[i] * 3 + k];
          if (stamp[v] !== id + 1) {
            stamp[v] = id + 1;
            remap[v] = n;
            used[n++] = v;
          }
          idx[i * 3 + k] = remap[v];
        }
      }
      const geo = new THREE.BufferGeometry();
      for (const name of Object.keys(g.attributes)) {
        const src = g.getAttribute(name);
        const w = src.itemSize;
        const from = src.array;
        const out = new Float32Array(n * w);
        for (let i = 0; i < n; i++) for (let k = 0; k < w; k++) out[i * w + k] = from[used[i] * w + k];
        geo.setAttribute(name, new THREE.BufferAttribute(out, w));
      }
      geo.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(idx) : idx, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, child.material);
      mesh.castShadow = child.castShadow;
      mesh.receiveShadow = child.receiveShadow;
      const [kx, kz] = keys[id];
      tileFor((kx + 0.5) * TILE, (kz + 0.5) * TILE).group.add(mesh);
    });
    group.remove(child);
    g.dispose();
  }
  for (const t of tiles.values()) group.add(t.group);
  return { tiles: [...tiles.values()], props };
}

const MABATI_TINTS = ['#b8b2a6', '#a9a399', '#9c6a4a', '#8a5a3c', '#7f9bb0', '#6f9a7c', '#c9c1b0', '#a3794f'];

const PLASTER = ['#efe6d2', '#e9dfcc', '#d8cbb2', '#f2efe8', '#e4d6a8', '#d9b48f', '#c98f6b', '#cfd5d2', '#e8d9c0', '#f0e2c8', '#e3b25a', '#8fb8ab', '#d98f70', '#a9bccf', '#c9d3a4'];
const SPLASH = new THREE.Color(0.74, 0.6, 0.5);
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
    ...(lowTextures() ? { roughness: 0.9 } : { normalMap: set.normalMap, normalScale: new THREE.Vector2(normal, normal), roughnessMap: set.roughnessMap, roughness: 1 }),
    ...extra,
  });
}

/**
 * Bare earth seen over a whole city: large patches of dust and scrub grass mixed over the soil
 * photo by position, so it never looks like one repeated tile. `scrub` 0 gives trodden dust only.
 */
function earth(m: THREE.MeshStandardMaterial, scrub: number): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (s) => {
    s.uniforms.scrub = { value: scrub };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vGround; uniform float scrub;
        float gHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.y); }
        float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float gl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        float patchy = gNoise(vGround * 0.04) * 0.5 + gNoise(vGround * 0.17) * 0.32 + gNoise(vGround * 1.1) * 0.18;
        vec3 dust = mix(vec3(0.31, 0.165, 0.095), vec3(0.35, 0.235, 0.15), gNoise(vGround * 0.09 + 40.0)) * (0.42 + gl * 2.8);
        vec3 grassy = mix(vec3(0.15, 0.17, 0.05), vec3(0.25, 0.235, 0.09), gNoise(vGround * 0.3 + 9.0)) * (0.42 + gl * 2.8);
        diffuseColor.rgb = mix(dust, grassy, scrub * smoothstep(0.32, 0.52, patchy));`);
  };
  m.customProgramCacheKey = () => 'earth';
  return m;
}

/** Smooth, lumpy canopy made of several blobs. */
function canopy(blobs: [number, number, number, number][], seed: number, detail = 2): THREE.BufferGeometry {
  const parts = blobs.map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, detail).translate(x, y, z));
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
  TILE = high ? 500 : 250;
  const group = new THREE.Group();
  const rng = makeRng(42);
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ) + 1600;

  // Ground: red murram soil with scrub, beyond the mapped area.
  const soilSet = photo(repeat(soil(), span / 10), 'red_laterite_soil_stones', 5);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span), earth(pbrMaterial(soilSet), 0.9));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, 0, cz);
  ground.receiveShadow = true;
  ground.renderOrder = 2; // drawn last, so nothing hidden behind buildings is shaded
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
  const verge = new MeshBuilder();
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
    // Paved footways in town; bare murram verges on side streets out in the estates.
    const estate = !e.major && Math.hypot(e.pts[0].x, e.pts[0].z) > 2500;
    if (!estate) ribbon(pave, e.pts, half + 3.2, 0.05, 0, 1, 1, true);
    else ribbon(verge, e.pts, half + 1.5, 0.04, 0, 1, 1, true);
    ribbon(road, e.pts, half, 0.08, 0, 1, 1, true);
  }
  world.nodes.forEach((n, i) => {
    if (!nodeRadius[i]) return;
    if (Math.hypot(n.x, n.z) <= 2500 || world.nodeEdges[i].some((id) => world.edges[id].major)) disc(pave, n.x, n.z, nodeRadius[i] + 3.2, 0.05, 1);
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
  const vergeMesh = new THREE.Mesh(verge.build(), layered(-1, earth(pbrMaterial(photo(repeat(soil(), 1 / 10), 'red_laterite_soil_stones', 5)), 0)));
  vergeMesh.receiveShadow = true;
  group.add(vergeMesh);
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
  const quad = (mb: MeshBuilder, a: Vec2, b: Vec2, y0: number, y1: number, nn: THREE.Vector3, u0: number, u1: number, v0: number, v1: number, c?: THREE.Color, foot = c) => {
    const i0 = mb.vertex(a.x, y0, a.z, nn.x, nn.y, nn.z, u0, v0, foot);
    const i1 = mb.vertex(b.x, y0, b.z, nn.x, nn.y, nn.z, u1, v0, foot);
    const i2 = mb.vertex(b.x, y1, b.z, nn.x, nn.y, nn.z, u1, v1, c);
    const i3 = mb.vertex(a.x, y1, a.z, nn.x, nn.y, nn.z, u0, v1, c);
    mb.tri(i0, i1, i2, nn);
    mb.tri(i0, i2, i3, nn);
  };
  const shackWalls = new MeshBuilder();
  const shackRoofs = new MeshBuilder();
  for (const b of world.buildings) {
    let pts = b.pts;
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      area += p.x * q.z - q.x * p.z;
    }
    if (area < 0) pts = [...pts].reverse();
    if (b.style === 'mabati') {
      // Iron-sheet house: corrugated walls (often painted, often rusty) and a low roof with an overhang.
      const tint = new THREE.Color(MABATI_TINTS[Math.floor(rng() * MABATI_TINTS.length)]);
      let run = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const c = pts[(i + 1) % pts.length];
        const len = Math.hypot(c.x - a.x, c.z - a.z);
        if (len < 0.05) continue;
        n.set((c.z - a.z) / len, 0, -(c.x - a.x) / len);
        quad(shackWalls, a, c, 0, b.h, n, run, run + len, 0, b.h, tint, tint.clone().multiply(SPLASH));
        run += len;
      }
      const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const mz = pts.reduce((s, p) => s + p.z, 0) / pts.length;
      const grow = (p: Vec2) => {
        const dx = p.x - mx;
        const dz = p.z - mz;
        const l = Math.hypot(dx, dz) || 1;
        return { x: p.x + (dx / l) * 0.35, z: p.z + (dz / l) * 0.35 };
      };
      const eave = pts.map(grow);
      const rusty = new THREE.Color().setHSL(0.07, 0.25 + rng() * 0.3, 0.38 + rng() * 0.25);
      const roofFaces = THREE.ShapeUtils.triangulateShape(eave.map((p) => new THREE.Vector2(p.x, p.z)), []);
      const tilt = (rng() - 0.5) * 0.12; // single-pitch roof, falling one way
      const base0 = shackRoofs.pos.length / 3;
      for (const p of eave) shackRoofs.vertex(p.x, b.h + 0.15 + (p.x - mx) * tilt, p.z, 0, 1, 0, p.x, p.z, rusty);
      for (const f of roofFaces) shackRoofs.tri(base0 + f[0], base0 + f[1], base0 + f[2], UP);
      const base1 = shackRoofs.pos.length / 3;
      for (const p of eave) shackRoofs.vertex(p.x, b.h + 0.1 + (p.x - mx) * tilt, p.z, 0, -1, 0, p.x, p.z, rusty);
      for (const f of roofFaces) shackRoofs.tri(base1 + f[0], base1 + f[1], base1 + f[2], new THREE.Vector3(0, -1, 0));
      continue;
    }
    const roll = rng();
    const kind: FacadeKind = b.h >= 45 || (b.h >= 28 && roll < 0.35)
      ? 'curtain'
      : b.h >= 18
        ? (roll < 0.45 ? 'ribbon' : roll < 0.75 ? 'frame' : 'punched')
        : (roll < 0.7 ? 'punched' : 'ribbon');
    const palette = kind === 'curtain' ? GLASS_TINTS : kind === 'punched' ? PLASTER : CONCRETE;
    const tint = kind === 'punched' ? safeColour(b.colour, palette[Math.floor(rng() * palette.length)]) : new THREE.Color(palette[Math.floor(rng() * palette.length)]);
    const mb = walls[kind];
    const foot = tint.clone().multiply(SPLASH); // red dust thrown up by the rain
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
      quad(mb, a, c, base, top, n, u0, u1, base, top, tint, base ? tint : foot);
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
      if (kind !== 'curtain' && b.h < 30 && rng() < 0.35) {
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
  if (shackWalls.pos.length) {
    const wallSet = photo(repeat(roof(9), 1 / 2), 'rusty_corrugated_iron', 1);
    const shackWallMesh = new THREE.Mesh(shackWalls.build(), pbrMaterial(wallSet, { vertexColors: true, metalness: 0.1, side: THREE.DoubleSide }));
    const shackRoofMesh = new THREE.Mesh(shackRoofs.build(), pbrMaterial(mabati, { vertexColors: true, metalness: 0.15 }));
    shackWallMesh.castShadow = shackWallMesh.receiveShadow = shackRoofMesh.castShadow = shackRoofMesh.receiveShadow = true;
    group.add(shackWallMesh, shackRoofMesh);
  }

  const tankMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.75, 0.8, 1.5, 10), new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.45 }), Math.max(1, tanks.length));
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
  const blocked = (p: Vec2) => !!buildingAt(world, p, 1);
  for (const e of world.edges) {
    if (e.length < 20) continue;
    const half = e.width / 2;
    // Lamps every 30 m in town; out on the highways, wider apart and only on the big roads.
    const inTown = Math.hypot(e.pts[0].x, e.pts[0].z) < 4500;
    if (!inTown && e.major && e.width < 11) continue;
    const spacing = (high ? 30 : 45) * (inTown ? 1 : 2.5);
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
          if (blocked(spot) || roadClearance(world, spot) < 0.5) continue; // never stand in another road
          q.setFromAxisAngle(UP, h + (side === 1 ? -Math.PI / 2 : Math.PI / 2));
          poles.push(new THREE.Matrix4().compose(new THREE.Vector3(spot.x, 0, spot.z), q, new THREE.Vector3(1, 1, 1)));
          bulbs.push(new THREE.Matrix4().compose(new THREE.Vector3(spot.x - lx * side * 2.1, 8.55, spot.z - lz * side * 2.1), q, new THREE.Vector3(1, 1, 1)));
        } else if (rng() < 0.45) {
          const tp = { x: px + lx * (half + 2.2) * side, z: pz + lz * (half + 2.2) * side };
          if (!blocked(tp) && roadClearance(world, tp) > 1) trees.push(new THREE.Vector3(tp.x, 0, tp.z));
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
      // Roads cross parks (Uhuru Park, the Haile Selassie exit): keep trees off them.
      if (pointInPolygon(p, park) && roadClearance(world, p) > 1.5) trees.push(new THREE.Vector3(p.x, 0, p.z));
    }
  }

  // Wooden power poles with sagging wires along the smaller streets.
  const powerPoles: THREE.Matrix4[] = [];
  const wires = new MeshBuilder();
  for (const e of world.edges) {
    if (e.major || e.kind === 'service' || e.length < 60 || rng() > 0.6) continue;
    const side = rng() < 0.5 ? 1 : -1;
    let prev: { x: number; z: number; heading: number } | null = null;
    for (let s = 14; s < e.length - 10; s += 38) {
      const p = pointAt(e, s, side * (e.width / 2 + 1.9));
      if (blocked(p) || roadClearance(world, p) < 1) {
        prev = null;
        continue;
      }
      powerPoles.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0, p.z), q.setFromAxisAngle(UP, p.heading), new THREE.Vector3(1, 1, 1)));
      if (prev) {
        for (const arm of [-0.55, 0.55]) {
          const ax = prev.x + Math.cos(prev.heading) * arm, az = prev.z - Math.sin(prev.heading) * arm;
          const bx = p.x + Math.cos(p.heading) * arm, bz = p.z - Math.sin(p.heading) * arm;
          let a0 = 0, a1 = 0;
          for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const y = 7.35 - 4 * 0.8 * t * (1 - t);
            const b0 = wires.vertex(ax + (bx - ax) * t, y, az + (bz - az) * t, 0, 1, 0, 0, 0);
            const b1 = wires.vertex(ax + (bx - ax) * t, y + 0.035, az + (bz - az) * t, 0, 1, 0, 0, 0);
            if (k) {
              wires.tri(a0, b0, b1, UP);
              wires.tri(a0, b1, a1, UP);
            }
            a0 = b0;
            a1 = b1;
          }
        }
      }
      prev = p;
    }
  }
  if (powerPoles.length) {
    const poleShape = mergeGeometries([new THREE.CylinderGeometry(0.09, 0.14, 7.8, 6).translate(0, 3.9, 0), new THREE.BoxGeometry(1.5, 0.12, 0.12).translate(0, 7.25, 0)])!;
    const power = new THREE.InstancedMesh(poleShape, new THREE.MeshLambertMaterial({ color: 0x4a3a2c }), powerPoles.length);
    powerPoles.forEach((m, i) => power.setMatrixAt(i, m));
    power.castShadow = true;
    power.userData.prop = true;
    power.userData.far = new THREE.CylinderGeometry(0.1, 0.13, 7.8, 3, 1, true).translate(0, 3.9, 0);
    group.add(power);
    if (wires.pos.length) group.add(new THREE.Mesh(wires.build(), new THREE.MeshBasicMaterial({ color: 0x17181a, side: THREE.DoubleSide })));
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
  poleMesh.userData.prop = true;
  poleMesh.userData.far = mergeGeometries([new THREE.CylinderGeometry(0.1, 0.14, 9, 3, 1, true).translate(0, 4.5, 0), new THREE.BoxGeometry(0.2, 0.12, 2.4).translate(0, 8.98, 1.3)])!;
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
      far: canopy([[0, 4.6, 0, 1.9], [1.1, 4.2, 0.3, 1.4], [-1.0, 4.3, -0.4, 1.5], [0.2, 5.4, -0.3, 1.3], [-0.2, 4.1, 1.0, 1.3]], 1, 0),
      height: 4,
    },
    { // flat-topped acacia
      trunk: trunk(3.6, [[1.4, 4.2, 0.2], [-1.2, 4.0, -0.5], [0.3, 4.3, 1.2]]),
      crown: canopy([[0, 4.6, 0, 1.6], [1.6, 4.5, 0.3, 1.4], [-1.5, 4.4, -0.5, 1.5], [0.4, 4.6, 1.5, 1.3], [-0.4, 4.6, -1.6, 1.3]], 2).scale(1, 0.38, 1).translate(0, 2.9, 0),
      far: canopy([[0, 4.6, 0, 1.6], [1.6, 4.5, 0.3, 1.4], [-1.5, 4.4, -0.5, 1.5], [0.4, 4.6, 1.5, 1.3], [-0.4, 4.6, -1.6, 1.3]], 2, 0).scale(1, 0.38, 1).translate(0, 2.9, 0),
      height: 3.8,
    },
    { // tall eucalyptus-like
      trunk: trunk(6, [[0.6, 6.5, 0.2], [-0.5, 6.0, -0.3]]),
      crown: canopy([[0, 7, 0, 1.4], [0.5, 8.2, 0.2, 1.2], [-0.4, 6.2, -0.3, 1.3], [0.1, 9.2, -0.1, 0.9]], 3),
      far: canopy([[0, 7, 0, 1.4], [0.5, 8.2, 0.2, 1.2], [-0.4, 6.2, -0.3, 1.3], [0.1, 9.2, -0.1, 0.9]], 3, 0),
      height: 6.6,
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
    trunks.userData.prop = crowns.userData.prop = true;
    trunks.userData.far = new THREE.CylinderGeometry(0.1, 0.16, sp.height, 4, 1, true).translate(0, sp.height / 2, 0);
    crowns.userData.far = sp.far;
    crowns.receiveShadow = true;
    group.add(trunks, crowns);
  });

  ground.userData.whole = true;
  const { tiles, props } = tileGroup(group);
  const roadside = new Roadside(world, high);
  group.add(roadside.group);
  const viewRange = high ? 1500 : VIEW_LOW;
  const fullRange = high ? 170 : 75; // trees and lamps at full detail
  const simpleRange = high ? 800 : 380;
  let lastX = Infinity;
  let lastZ = Infinity;
  return {
    group,
    update(focus) {
      roadside.update(focus);
      if (Math.hypot(focus.x - lastX, focus.z - lastZ) < 8) return;
      lastX = focus.x;
      lastZ = focus.z;
      const reach = viewRange + TILE / 2;
      for (const t of tiles) t.group.visible = Math.abs(t.x - focus.x) < reach && Math.abs(t.z - focus.z) < reach;
      for (const p of props) {
        const d = Math.max(Math.abs(p.x - focus.x), Math.abs(p.z - focus.z)) - PROP_TILE / 2;
        p.full.visible = d < fullRange;
        if (p.simple) p.simple.visible = d >= fullRange && d < simpleRange;
      }
    },
    setNight(night) {
      for (const m of facadeMats) m.emissiveIntensity = night * 1.1;
      shopMat.emissiveIntensity = night * 1.4;
      bulbMat.color.setRGB(0.6 + night * 1.8, 0.56 + night * 1.6, 0.45 + night * 1.1);
      poolMat.opacity = night * 0.35;
    },
  };
}

// ---------- Sky and light ----------

/** How far phones draw the city; haze hides the edge. */
const VIEW_LOW = 550;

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
  const { mesh: sky, uniforms: u } = buildSky();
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
  scene.fog = quality === 'high' ? new THREE.Fog(fogColour, 300, 1500) : new THREE.Fog(fogColour, 160, VIEW_LOW);
  const background = new THREE.Color();
  scene.background = background;

  const hemi = new THREE.HemisphereLight(0xcfe0f5, 0x8a6a50, 0.3);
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
      const night = 1 - THREE.MathUtils.smoothstep(d, 0.2, 0.55);

      if (d > 0.5) fogColour.copy(DUSK_FOG).lerp(DAY_FOG, (d - 0.5) * 2);
      else fogColour.copy(NIGHT_FOG).lerp(DUSK_FOG, Math.pow(d * 2, 1.5));
      (scene.fog as THREE.Fog).color.copy(fogColour);
      background.copy(fogColour);

      const noon = THREE.MathUtils.smoothstep(d, 0.35, 0.8);
      const dusky = THREE.MathUtils.smoothstep(d, 0.12, 0.5);
      u.sunDir.value.copy(sunDir);
      u.drift.value = time * 0.004;
      u.horizon.value.copy(fogColour);
      u.zenith.value.set(0x050a1c).lerp(tmp.set(0x3a4f86), Math.min(1, d * 2)).lerp(tmp.set(0x1f5fb4), noon);
      u.cloud.value.set(0x10131f).lerp(tmp.set(0xf0a878), dusky).lerp(tmp.set(0xffffff), noon);
      u.shade.value.set(0x080a13).lerp(tmp.set(0x8a6a78), dusky).lerp(tmp.set(0xa9b8cc), noon);
      u.sunColour.value.setHSL(0.09, 0.9, 0.62).multiplyScalar(Math.min(1, d * 3));

      warm.setHSL(0.085, 0.9, 0.6 + d * 0.27);
      sun.color.copy(warm).lerp(moon, night);
      sun.intensity = 0.2 + 3.7 * d;
      hemi.intensity = 0.3 + 1.05 * d; // light bounced from sky and ground keeps shaded sides readable
      starMat.opacity = Math.max(0, 1 - d * 2.5);
      stars.position.copy(focus);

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
  update(night: number, boosting: boolean, t: number, steer: number, kmh?: number, fuel?: number): void;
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

/** Lean a rider forward until both hands rest on the grips. */
function holdBars(p: Person, bars: THREE.Object3D, grips: [THREE.Vector3, THREE.Vector3], space: THREE.Object3D): void {
  space.updateMatrixWorld(true);
  for (let lean = 0.1; lean <= 0.75; lean += 0.05) {
    p.spine.rotation.x = lean;
    p.head.rotation.x = -lean * 0.8;
    p.spine.updateWorldMatrix(true, false);
    const to = grips.map((g) => p.spine.worldToLocal(bars.localToWorld(g.clone())));
    if (lean < 0.74 && to.some((t, i) => t.distanceTo(p.shoulder[i].position) > 0.55)) continue;
    to.forEach((t, i) => reach(p, i as 0 | 1, t));
    return;
  }
}

/** Hide everything but the arms, for first person. */
function armsOnly(p: Person): void {
  const arms = new Set<THREE.Object3D>();
  for (const s of p.shoulder) s.traverse((o) => arms.add(o));
  p.root.traverse((o) => {
    if (o instanceof THREE.Mesh && !arms.has(o)) o.visible = false;
  });
}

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
  let gauges: Gauges | null = null;
  let hold = () => {};
  let holdFirst = () => {};
  let heldAt = 0;
  let firstPerson = (_on: boolean) => {};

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
    const riderPerson = buildPerson(cycle ? { skin: 0x5a3825, top: 0xd7263d, bottom: 0x2e3a59, grip: true } : { skin: 0x5a3825, top: 0x2c3442, bottom: 0x1f1f22, helmet: 0xf2b705, vest: true, grip: true });
    riderPerson.pose('ride');
    rider.add(riderPerson.root);
    riderPerson.root.position.set(0, cycle ? 1.02 : 1.0, cycle ? -0.2 : -0.28);
    holdBars(riderPerson, bike.front, bike.grips, tilt);
    hold = () => holdBars(riderPerson, bike.front, bike.grips, tilt);
    // In first person only the arms are drawn, from a second copy of the rider.
    const arms = buildPerson(cycle ? { skin: 0x5a3825, top: 0xd7263d, bottom: 0x2e3a59, grip: true } : { skin: 0x5a3825, top: 0x2c3442, bottom: 0x1f1f22, vest: true, grip: true });
    armsOnly(arms);
    arms.pose('ride');
    arms.root.position.copy(riderPerson.root.position);
    cockpit.add(arms.root);
    holdBars(arms, bike.front, bike.grips, tilt);
    holdFirst = () => holdBars(arms, bike.front, bike.grips, tilt);
    if (!cycle) {
      const dial = bikeInstruments();
      dial.panel.rotation.set(BIKE_POD_TILT, Math.PI, 0, 'XYZ');
      dial.panel.position.set(0, 0.19, 0.03).add(new THREE.Vector3(0, Math.sin(BIKE_POD_TILT) * 0.027, -Math.cos(BIKE_POD_TILT) * 0.027));
      bike.front.add(dial.panel);
      gauges = dial.gauges;
    }
    parcel = box(0.5, 0.42, 0.46, parcelMat, bike.rack.x, bike.rack.y + 0.22, bike.rack.z);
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
        w.position.set(x * (s.width / 2 - s.wheelW / 2 - 0.02), s.wheelR, z);
        tilt.add(w);
        wheels.push(w);
      }
    }
    // Cabin interior, seen through the glass.
    const seatY = isMatatu ? 0.85 : isPickup ? 0.66 : 0.48;
    const rows = isMatatu ? [s.length / 2 - 1.25, 0.6, -0.3, -1.2, -2.0] : isPickup ? [0.0] : [-0.2, -1.0];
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
    const driver = buildPerson({ ...randomLook(3), top: isMatatu ? 0x6b2d8f : 0x2a5aa8, grip: true });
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

    // First person: the interior, with the driver's arms on the wheel.
    const mats = body.material as THREE.Material[];
    const cover = mats[parts.slots.indexOf('cover')].clone();
    mats[parts.slots.indexOf('cover')] = cover;
    firstPerson = (on) => (cover.visible = !on);
    const dash = new THREE.Vector3(0, seatY + (isMatatu ? 0.5 : 0.49), driverZ + (isMatatu ? 0.52 : 0.56));
    const cabin = carInterior({ width: s.width, dash, driverX: -0.4, roofY: s.roofY - 0.06, seatY, topSpeed: isMatatu ? 160 : 180, van: isMatatu, glass: s.glass, beltY: s.beltY });
    cockpit.add(cabin.group);
    steeringWheel = cabin.wheel;
    gauges = cabin.gauges;
    const look = { ...randomLook(3), top: isMatatu ? 0x6b2d8f : 0x2a5aa8, grip: true };
    const arms = buildPerson(look);
    armsOnly(arms);
    arms.pose('sit');
    arms.root.position.copy(driver.root.position);
    cockpit.add(arms.root);
    const holdWheel = (p: Person) => {
      p.spine.rotation.x = 0.02;
      p.spine.updateWorldMatrix(true, false);
      ([0, 1] as const).forEach((i) => {
        // Hands sit at ten to two and slide on the rim as it turns further.
        const a = (i === 0 ? Math.PI - 0.35 : 0.35) + cabin.wheel.rotation.z * 0.55;
        const at = new THREE.Vector3(Math.cos(a) * cabin.rim, Math.sin(a) * cabin.rim, -0.02).applyEuler(new THREE.Euler(cabin.wheel.rotation.x, 0, 0)).add(cabin.wheel.position);
        reach(p, i, p.spine.worldToLocal(tilt.localToWorld(at)));
      });
    };
    tilt.updateMatrixWorld(true);
    holdWheel(driver);
    holdWheel(arms);
    hold = () => holdWheel(driver);
    holdFirst = () => holdWheel(arms);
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
    update(night, boosting, t, steer, kmh = 0, fuel = 1) {
      head.intensity = night * 60;
      flame.visible = boosting;
      if (boosting) flame.scale.set(1, 1, 0.7 + Math.sin(t * 60) * 0.25 + Math.random() * 0.2);
      if (steeringWheel) {
        if (id === 'boda' || id === 'bicycle') steeringWheel.rotation.y = steer * 0.3;
        else steeringWheel.rotation.z = steer * 1.4;
        // Arms follow the bars, but only when they have moved enough to see.
        if (Math.abs(steer - heldAt) > 0.004) {
          heldAt = steer;
          if (cockpit.visible) holdFirst();
          else hold();
        }
      }
      firstPerson(cockpit.visible);
      if (gauges && cockpit.visible) {
        const gear = [18, 34, 54, 80, 999].findIndex((top) => kmh < top);
        const span = [18, 34, 54, 80, 150][gear];
        gauges.set(kmh, 0.85 + (kmh / span) * 2.9 + (boosting ? 0.8 : 0), fuel);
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
export function pickStations(world: World, count: number, where: (p: Vec2) => boolean = () => true, seed = 99): Station[] {
  // Main streets, but not the elevated expressway.
  const candidates = world.spots.filter((s) => where(s) && world.edges[s.edge].major && !/expressway/i.test(world.edges[s.edge].name ?? ''));
  const pool = candidates.length > count * 4 ? candidates : world.spots;
  const chosen: Vec2[] = [];
  const out: Station[] = [];
  const r = makeRng(seed);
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

// ---------- Traffic lights ----------

/** Signal heads on the left kerb of each road into a signalled junction, facing oncoming traffic. */
export function buildSignalLights(world: World, sig: Signals): { group: THREE.Group; update(): void } {
  const group = new THREE.Group();
  const heads: { node: number; edge: number; m: THREE.Matrix4 }[] = [];
  const q = new THREE.Quaternion();
  for (const [node, edges] of sig.nodes) {
    for (const id of edges.keys()) {
      const e = world.edges[id];
      const intoB = e.b === node; // traffic entering the junction travels a→b on this edge
      if (e.oneway && !intoB) continue; // nobody drives into the junction this way
      const s = intoB ? e.length - 9 : 9;
      if (s < 2 || s > e.length - 2) continue;
      const p = pointAt(e, s);
      const heading = intoB ? p.heading : p.heading + Math.PI; // direction of travel towards the node
      const lx = Math.cos(heading);
      const lz = -Math.sin(heading);
      const spot = { x: p.x + lx * (e.width / 2 + 0.6), z: p.z + lz * (e.width / 2 + 0.6) };
      if (roadClearance(world, spot) < 0.3) continue;
      q.setFromAxisAngle(UP, heading + Math.PI); // face the drivers
      heads.push({ node, edge: id, m: new THREE.Matrix4().compose(new THREE.Vector3(spot.x, 0, spot.z), q, new THREE.Vector3(1, 1, 1)) });
    }
  }
  const n = Math.max(1, heads.length);
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.55, metalness: 0.3 });
  const poleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.06, 0.08, 3.4, 10).translate(0, 1.7, 0),
    new THREE.BoxGeometry(0.34, 1.0, 0.24).translate(0, 3.6, 0),
    new THREE.BoxGeometry(0.5, 1.2, 0.03).translate(0, 3.6, -0.13), // backboard
  ]);
  const poles = new THREE.InstancedMesh(poleGeo, dark, n);
  const lampGeo = new THREE.CircleGeometry(0.1, 8);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const lamps = [0, 1, 2].map((k) => {
    const m = new THREE.InstancedMesh(lampGeo, lampMat, n);
    heads.forEach((h, i) => m.setMatrixAt(i, h.m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 3.92 - k * 0.31, 0.125))));
    m.count = heads.length;
    group.add(m);
    return m;
  });
  heads.forEach((h, i) => poles.setMatrixAt(i, h.m));
  poles.count = heads.length;
  poles.castShadow = true;
  group.add(poles);
  const on = [new THREE.Color(0xff2a1a).multiplyScalar(3), new THREE.Color(0xffa01a).multiplyScalar(3), new THREE.Color(0x2aff6a).multiplyScalar(3)];
  const off = [new THREE.Color(0x2a0806), new THREE.Color(0x2a1a06), new THREE.Color(0x062a10)];
  let last = '';
  return {
    group,
    update() {
      const states = heads.map((h) => signalState(sig, h.node, h.edge));
      const key = states.join();
      if (key === last) return;
      last = key;
      states.forEach((st, i) => {
        const lit = st === 'red' ? 0 : st === 'amber' ? 1 : 2;
        lamps.forEach((m, k) => m.setColorAt(i, k === lit ? on[k] : off[k]));
      });
      for (const m of lamps) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    },
  };
}

// ---------- Home ----------

/** A hand-painted board outside your mabati room, and a soft glow over the door at night. */
export function buildHomeSign(house: { pts: Vec2[] }, door: Vec2): THREE.Group {
  const g = new THREE.Group();
  // Stand the board on the pavement between the road and the house, facing the road.
  let best = house.pts[0];
  for (const p of house.pts) if (Math.hypot(p.x - door.x, p.z - door.z) < Math.hypot(best.x - door.x, best.z - door.z)) best = p;
  const at = { x: (best.x * 2 + door.x) / 3, z: (best.z * 2 + door.z) / 3 };
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const x = c.getContext('2d')!;
  x.fillStyle = '#1d5a8a';
  x.fillRect(0, 0, 512, 192);
  x.strokeStyle = '#f4e9d0';
  x.lineWidth = 10;
  x.strokeRect(10, 10, 492, 172);
  x.fillStyle = '#f4e9d0';
  x.font = 'bold 84px system-ui, sans-serif';
  x.textAlign = 'center';
  x.fillText('NYUMBANI', 256, 112);
  x.font = '32px system-ui, sans-serif';
  x.fillText('Home · Mathare', 256, 160);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.6), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
  board.position.y = 2.1;
  const back = new THREE.Mesh(board.geometry, new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: 0.9 }));
  back.position.set(0, 2.1, -0.01);
  back.rotation.y = Math.PI;
  g.add(back);
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3c22, roughness: 0.9 });
  for (const dx of [-0.7, 0.7]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.4, 0.08), wood);
    post.position.set(dx, 1.2, -0.03);
    post.castShadow = true;
    g.add(post);
  }
  const bulb = new THREE.PointLight(0xffc27a, 6, 12, 2);
  bulb.position.set(0, 2.8, 0.6);
  g.add(board, bulb);
  g.position.set(at.x, 0, at.z);
  g.rotation.y = Math.atan2(door.x - at.x, door.z - at.z);
  return g;
}
