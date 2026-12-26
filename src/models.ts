import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './logic';
import { loft, ring, smoothNormals, type Ring } from './surface';
import { matatuLivery, numberPlate } from './textures';

/*
 * Realistic-proportioned people and vehicles, built from smooth shapes:
 * capsules for limbs, bevelled extrusions of real side profiles for car bodies,
 * lathed tyres and spoked rims.
 */

// ---------- Shared materials ----------

const physical = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(p);
const standard = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);

export const MAT = {
  rubber: standard({ color: 0x1a1a1a, roughness: 0.92 }),
  chrome: standard({ color: 0xd8dde2, metalness: 1, roughness: 0.18 }),
  alloy: standard({ color: 0xa9afb5, metalness: 0.9, roughness: 0.32 }),
  steelRim: standard({ color: 0x8a8f94, metalness: 0.7, roughness: 0.45 }),
  trim: standard({ color: 0x141516, roughness: 0.6 }),
  plastic: standard({ color: 0x232426, roughness: 0.75 }),
  glass: physical({ color: 0x0b1117, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4 }),
  clearGlass: physical({ color: 0x24313b, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.42, envMapIntensity: 1.4, depthWrite: false }),
  lens: physical({ color: 0x30353b, metalness: 0.75, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.3 }),
  mirror: standard({ color: 0xc4d0d8, metalness: 1, roughness: 0.05 }),
  head: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 0.4, roughness: 0.1 }),
  tail: new THREE.MeshStandardMaterial({ color: 0x5a0606, emissive: 0xff1a1a, emissiveIntensity: 0.25, roughness: 0.2 }),
  indicator: standard({ color: 0xd98a1a, roughness: 0.3, emissive: 0x3a1a00 }),
  seat: standard({ color: 0x1b1b1c, roughness: 0.55 }),
  engine: standard({ color: 0x4a4d52, metalness: 0.6, roughness: 0.45 }),
  cover: standard({ color: 0x141516, roughness: 0.8 }), // closes the cabin floor at window height
};

const paints = new Map<number, THREE.MeshPhysicalMaterial>();
/** Car paint with a clear coat, shared by colour. */
export function carPaint(colour: number): THREE.MeshPhysicalMaterial {
  let m = paints.get(colour);
  if (!m) {
    const metallic = colour !== 0xffffff && colour !== 0xf4f4f4;
    m = physical({ color: colour, metalness: metallic ? 0.55 : 0.1, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.06 });
    paints.set(colour, m);
  }
  return m;
}

/** Brighten head and tail lights at night. */
export function setVehicleLights(night: number): void {
  MAT.head.emissiveIntensity = 0.4 + night * 5;
  MAT.tail.emissiveIntensity = 0.25 + night * 3;
}

// ---------- Geometry helpers ----------

type Pt = [number, number];

/** A part of a model: a geometry and the material slot it uses. */
interface Part {
  geo: THREE.BufferGeometry;
  slot: string;
}

/** Collects parts and merges them into one geometry with one group per material slot. */
class Assembly {
  parts: Part[] = [];

  add(geo: THREE.BufferGeometry, slot: string, m?: THREE.Matrix4): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
    g.clearGroups();
    if (m) g.applyMatrix4(m);
    this.parts.push({ geo: g, slot });
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, slot: string, rx = 0, ry = 0, rz = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), slot, compose(x, y, z, rx, ry, rz));
  }

  /** A cylinder between two points. */
  rod(a: THREE.Vector3, b: THREE.Vector3, r: number, slot: string, segments = 8): this {
    const len = a.distanceTo(b);
    const geo = new THREE.CylinderGeometry(r, r, len, segments);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    return this.add(geo, slot, new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  }

  /** Merge into one geometry; returns it with the slot order for the materials array. */
  build(): { geometry: THREE.BufferGeometry; slots: string[] } {
    const slots = [...new Set(this.parts.map((p) => p.slot))];
    const perSlot = slots.map((s) => mergeGeometries(this.parts.filter((p) => p.slot === s).map((p) => p.geo), false)!);
    const geometry = mergeGeometries(perSlot, true)!;
    geometry.computeBoundingSphere();
    return { geometry, slots };
  }
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function compose(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(v3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), v3(s, s, s));
}

/** A tyre with rounded shoulders, axis along x. */
function tyre(r: number, w: number, hole = 0.62): THREE.BufferGeometry {
  const inner = r * hole;
  const sh = Math.min(0.05, w * 0.25);
  const pts = [
    new THREE.Vector2(inner, -w / 2), new THREE.Vector2(r - sh, -w / 2), new THREE.Vector2(r - sh * 0.3, -w / 2 + sh * 0.3),
    new THREE.Vector2(r, -w / 2 + sh), new THREE.Vector2(r, w / 2 - sh), new THREE.Vector2(r - sh * 0.3, w / 2 - sh * 0.3),
    new THREE.Vector2(r - sh, w / 2), new THREE.Vector2(inner, w / 2),
  ];
  return new THREE.LatheGeometry(pts, 28).rotateZ(Math.PI / 2);
}

/** Car wheel: tyre plus a five-spoke alloy, axis along x, outer face toward +x. */
function addCarWheel(a: Assembly, x: number, y: number, z: number, r: number, w: number, side: 1 | -1, rim = 'alloy'): void {
  const m = compose(x, y, z);
  a.add(tyre(r, w), 'rubber', m);
  const face = side * (w / 2 - 0.02);
  a.add(new THREE.CylinderGeometry(r * 0.6, r * 0.6, 0.04, 20).rotateZ(Math.PI / 2), 'trim', compose(x + face * 0.4, y, z));
  a.add(new THREE.TorusGeometry(r * 0.6, 0.016, 8, 32).rotateY(Math.PI / 2), rim, compose(x + face, y, z));
  a.add(new THREE.CylinderGeometry(r * 0.6, r * 0.56, w * 0.5, 28, 1, true).rotateZ((-side * Math.PI) / 2), rim, compose(x + face - side * w * 0.25, y, z));
  a.add(new THREE.CylinderGeometry(r * 0.42, r * 0.42, 0.02, 24).rotateZ(Math.PI / 2), 'engine', compose(x + face - side * 0.05, y, z)); // brake disc
  for (let k = 0; k < 10; k++) {
    const ang = (Math.floor(k / 2) / 5) * Math.PI * 2 + (k % 2 ? 0.17 : -0.17);
    a.box(0.025, r * 0.52, 0.026, x + face - side * 0.012, y + Math.cos(ang) * r * 0.33, z + Math.sin(ang) * r * 0.33, rim, ang, 0, 0);
  }
  a.add(new THREE.CylinderGeometry(0.05, 0.055, 0.03, 16).rotateZ(Math.PI / 2), rim, compose(x + face, y, z));
}

/** A plate quad facing +z (front, white) or -z (rear, yellow). */
function plate(front: boolean, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.52, 0.13);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, front ? 0.5 + uv.getY(i) * 0.5 : uv.getY(i) * 0.5);
  if (!front) g.rotateY(Math.PI);
  g.translate(x, y, z);
  return g;
}

// ---------- Vehicle bodies ----------

export type BodyStyle = 'saloon' | 'wagon' | 'pickup' | 'matatu';

/** Dimensions in metres; z runs forward and y up. Widths are half widths. */
interface BodySpec {
  length: number;
  width: number;
  wheelBase: number;
  wheelR: number;
  wheelW: number;
  front: number;
  rear: number;
  sill: number;
  nose: number; // plan radius of the front corners
  tail: number; // plan radius of the rear corners
  deck: Pt[]; // bonnet, waist and boot heights as [z, y], rear to front
  glass: { front: Pt; rear: Pt; w0: number; w1: number; posts: Pt[]; cPost: number }; // [z at the waist, z at the roof]; posts as fractions of the side
  roofY: number;
  beltY: number;
  light: number; // light height
  doors: number[]; // door shut lines
}

const SPECS: Record<BodyStyle, BodySpec> = {
  saloon: {
    length: 4.5, width: 1.78, wheelBase: 2.65, wheelR: 0.31, wheelW: 0.2, front: 2.26, rear: -2.24, sill: 0.22, nose: 0.42, tail: 0.3, beltY: 0.98, light: 0.68, roofY: 1.45,
    deck: [[-2.24, 0.93], [-2.0, 1.0], [-1.4, 1.0], [0.6, 0.96], [1.3, 0.9], [1.9, 0.8], [2.26, 0.7]],
    glass: { front: [0.95, 0.12], rear: [-1.72, -0.98], w0: 0.79, w1: 0.6, posts: [[0.43, 0.48]], cPost: 0.86 }, doors: [0.78, -0.24, -1.08],
  },
  wagon: {
    length: 4.25, width: 1.72, wheelBase: 2.55, wheelR: 0.3, wheelW: 0.19, front: 2.13, rear: -2.12, sill: 0.22, nose: 0.38, tail: 0.24, beltY: 0.97, light: 0.7, roofY: 1.5,
    deck: [[-2.12, 0.98], [-1.4, 0.99], [0.6, 0.95], [1.3, 0.9], [1.8, 0.82], [2.13, 0.72]],
    glass: { front: [0.95, 0.18], rear: [-2.06, -1.86], w0: 0.76, w1: 0.61, posts: [[0.33, 0.37], [0.64, 0.68]], cPost: 0.93 }, doors: [0.78, -0.2, -1.0],
  },
  pickup: {
    length: 4.9, width: 1.8, wheelBase: 3.0, wheelR: 0.36, wheelW: 0.24, front: 2.46, rear: -2.44, sill: 0.34, nose: 0.34, tail: 0.1, beltY: 1.12, light: 0.86, roofY: 1.7,
    deck: [[-2.44, 1.1], [-0.6, 1.12], [0.7, 1.12], [1.5, 1.08], [2.1, 1.02], [2.46, 0.92]],
    glass: { front: [1.0, 0.36], rear: [-0.6, -0.48], w0: 0.8, w1: 0.65, posts: [], cPost: 0.9 }, doors: [0.86, -0.34],
  },
  matatu: {
    length: 4.7, width: 1.9, wheelBase: 2.57, wheelR: 0.33, wheelW: 0.21, front: 2.37, rear: -2.34, sill: 0.26, nose: 0.3, tail: 0.14, beltY: 1.2, light: 0.8, roofY: 2.12,
    deck: [[-2.34, 1.2], [1.4, 1.18], [1.95, 1.1], [2.37, 0.95]],
    glass: { front: [2.05, 1.42], rear: [-2.3, -2.24], w0: 0.875, w1: 0.77, posts: [[0.2, 0.225], [0.45, 0.475], [0.7, 0.725]], cPost: 0.96 }, doors: [1.5, 0.62, -0.5],
  },
};

export interface BodyParts {
  geometry: THREE.BufferGeometry;
  slots: string[];
  spec: BodySpec;
}

const ease = THREE.MathUtils.smoothstep;
const mix = THREE.MathUtils.lerp;

/** Straight-line lookup through sorted [x, y] points. */
function along(pts: Pt[], x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) return mix(pts[i - 1][1], pts[i][1], (x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
  return pts[pts.length - 1][1];
}

interface PlanPoint { x: number; z: number; nx: number; nz: number; d: number }

/** Right half of a rounded-rectangle plan, from the middle of the front round to the middle of the back. */
function halfPlan(w: number, front: number, rear: number, rf: number, rr: number, side: number[], n = 7): PlanPoint[] {
  const out: PlanPoint[] = [];
  const push = (x: number, z: number, nx: number, nz: number) => {
    const l = out[out.length - 1];
    out.push({ x, z, nx, nz, d: l ? l.d + Math.hypot(x - l.x, z - l.z) : 0 });
  };
  for (let i = 0; i < n; i++) push(((w - rf) * i) / n, front, 0, 1);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 0.5;
    push(w - rf + Math.sin(a) * rf, front - rf + Math.cos(a) * rf, Math.sin(a), Math.cos(a));
  }
  for (const z of side) if (z < front - rf - 0.004 && z > rear + rr + 0.004) push(w, z, 1, 0);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 0.5;
    push(w - rr + Math.cos(a) * rr, rear + rr - Math.sin(a) * rr, Math.cos(a), -Math.sin(a));
  }
  for (let i = n - 1; i >= 0; i--) push(((w - rr) * i) / n, rear, 0, -1);
  return out;
}

/** Smooth-shaded grid (columns along the plan, rows upward), split by material slot, and its mirror image. */
function addGrid(a: Assembly, grid: THREE.Vector3[][], slotOf: (col: number, row: number) => string): void {
  const cols = grid[0].length;
  const pos: number[] = [];
  for (const row of grid) for (const p of row) pos.push(p.x, p.y, p.z);
  const idx: number[] = [];
  const cells: string[] = [];
  for (let r = 0; r < grid.length - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const i = r * cols + c;
    idx.push(i, i + 1, i + cols, i + 1, i + cols + 1, i + cols);
    cells.push(slotOf(c, r));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  smoothNormals(g);
  const P = g.attributes.position;
  const N = g.attributes.normal;
  // The two halves meet at x = 0: no sideways lean there, or a crease shows.
  const n = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i)) < 1e-4) {
    n.set(0, N.getY(i), N.getZ(i)).normalize();
    N.setXYZ(i, n.x, n.y, n.z);
  }
  for (const slot of new Set(cells)) {
    for (const s of [1, -1]) {
      const vp: number[] = [];
      const vn: number[] = [];
      const vu: number[] = [];
      cells.forEach((k, c) => {
        if (k !== slot) return;
        for (let t = 0; t < 6; t += 3) for (const o of s > 0 ? [0, 1, 2] : [0, 2, 1]) {
          const i = idx[c * 6 + t + o];
          vp.push(P.getX(i) * s, P.getY(i), P.getZ(i));
          vn.push(N.getX(i) * s, N.getY(i), N.getZ(i));
          vu.push(-s * P.getZ(i), P.getY(i)); // metres, so liveries read left to right on both sides
        }
      });
      const part = new THREE.BufferGeometry();
      part.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
      part.setAttribute('normal', new THREE.Float32BufferAttribute(vn, 3));
      part.setAttribute('uv', new THREE.Float32BufferAttribute(vu, 2));
      a.add(part, slot);
    }
  }
}

const bodyCache = new Map<string, BodyParts>();

/**
 * One merged geometry for a whole vehicle body: a curved shell with wheel arches,
 * a glasshouse with pillars, and lights and trim that follow the panels. Slots:
 * 'paint', 'side' (flat sides, for liveries), 'glass', 'trim', 'lens', 'head',
 * 'tail', 'chrome', 'plate' and the wheels'. Wheels are left out when `wheels` is
 * false (the player's vehicle spins its own).
 */
export function vehicleBody(style: BodyStyle, wheels = true, glassSlot = 'glass'): BodyParts {
  const key = `${style}:${wheels}:${glassSlot}`;
  const hit = bodyCache.get(key);
  if (hit) return hit;
  const s = SPECS[style];
  const a = new Assembly();
  const W = s.width / 2;
  const half = s.wheelBase / 2;
  const van = style === 'matatu';
  const truck = style === 'pickup';

  // ----- Lower body -----
  const archR = s.wheelR + (truck ? 0.09 : 0.055);
  const bottom = (z: number) => {
    for (const w of [-half, half]) if (Math.abs(z - w) <= archR) return Math.max(s.sill, s.wheelR + Math.sqrt(archR * archR - (z - w) ** 2));
    return s.sill;
  };
  const sideZ: number[] = [];
  for (let z = s.front; z > s.rear; z -= 0.14) if (Math.abs(Math.abs(z) - half) > archR + 0.02) sideZ.push(z);
  for (const w of [-half, half]) {
    sideZ.push(w + archR + 0.001, w - archR - 0.001);
    for (let k = 0; k <= 14; k++) sideZ.push(w + Math.cos((k / 14) * Math.PI) * archR);
  }
  sideZ.sort((p, q) => q - p);
  const plan = halfPlan(W, s.front, s.rear, s.nose, s.tail, sideZ);
  const total = plan[plan.length - 1].d;
  const edge = (z: number) => along(s.deck, z) - 0.03;
  // How far the panels tuck in at each height (0 sill, 1 waist).
  const flat = van ? 0.4 : 1;
  const sideIn: Pt[] = [[0, 0.055], [0.1, 0.016], [0.4, 0], [0.62, 0.004 * flat], [0.7, 0.02 * flat], [0.9, 0.032 * flat], [0.96, 0.045 * flat], [1, 0.075 * (van ? 0.6 : 1)]];
  const frontIn: Pt[] = [[0, 0.09], [0.15, 0.02], [0.4, 0], [0.6, 0.012], [0.85, 0.05], [1, 0.11]];
  const rearIn: Pt[] = van ? [[0, 0.03], [0.2, 0], [1, 0.03]] : [[0, 0.08], [0.15, 0.015], [0.45, 0], [0.55, 0.035], [0.9, 0.05], [1, 0.09]];
  const skin = (p: { x: number; z: number }, y: number, out = new THREE.Vector3()) => {
    const e = THREE.MathUtils.clamp((y - s.sill) / (edge(p.z) - s.sill), 0, 1);
    const fw = ease(p.z, s.front - 0.65, s.front);
    const bw = ease(-p.z, -s.rear - 0.65, -s.rear);
    const taper = 1 - 0.07 * ease(p.z, s.front - 1.2, s.front) - (van || truck ? 0.015 : 0.05) * ease(-p.z, -s.rear - 1, -s.rear);
    return out.set(
      p.x * taper * (1 - along(sideIn, e) / W),
      y,
      p.z - along(frontIn, e) * fw + along(rearIn, e) * bw - (van ? 0.1 : 0.15) * fw * (p.x / W) ** 2 + 0.05 * bw * (p.x / W) ** 2,
    );
  };
  const rows = [0, 0.05, 0.1, 0.18, 0.3, 0.42, 0.54, 0.62, 0.7, 0.8, 0.9, 0.96, 1];
  const grid = rows.map((e) => plan.map((p) => skin(p, Math.max(mix(s.sill, edge(p.z), e), Math.min(bottom(Math.abs(p.nx) > 0.99 ? p.z : 99), edge(p.z) - 0.02)))));
  const rim = grid[grid.length - 1];
  const bedEnd = -0.64;
  const inBed = (z: number) => truck && z < bedEnd;
  const steps = truck ? [0.07, 0.075, 0.3, 0.6, 1] : [0.05, 0.14, 0.3, 0.5, 0.75, 1];
  for (const k of steps) {
    grid.push(rim.map((p) => {
      const spine = THREE.MathUtils.clamp(p.z, s.rear + 0.75, s.front - 0.75);
      const z = inBed(p.z) && k < 0.1 ? Math.max(p.z, s.rear + 0.1) : mix(p.z, spine, k);
      const x = p.x * (1 - k);
      if (inBed(p.z) && k > 0.072) return v3(x, 0.68, z);
      return v3(x, along(s.deck, z) - 0.03 + 0.045 * Math.sin((Math.min(1, k * 1.6) * Math.PI) / 2), z);
    }));
  }
  addGrid(a, grid, (c, r) => {
    const p = plan[c];
    const q = plan[c + 1];
    if (r < rows.length - 1) {
      if (rows[r + 1] <= (truck ? 0.18 : 0.1)) return 'trim';
      return Math.min(p.nx, q.nx) > 0.9 ? 'side' : 'paint';
    }
    const mid = grid[r + 1][c];
    if (inBed(mid.z) && r >= rows.length) return 'trim';
    return mid.z < s.glass.front[0] - 0.1 && mid.z > s.glass.rear[0] + 0.1 && Math.abs(mid.x) < s.glass.w0 - 0.02 ? 'cover' : 'paint';
  });
  // Dark floor and wheel wells.
  a.box(s.width - 0.52, 0.5, s.length - 0.5, 0, s.sill + 0.24, (s.front + s.rear) / 2, 'trim');

  // ----- Panels that follow the shell -----
  const at = (d: number) => {
    const t = THREE.MathUtils.clamp(d, 0, total);
    let i = 1;
    while (i < plan.length - 1 && plan[i].d < t) i++;
    const [p, q] = [plan[i - 1], plan[i]];
    const k = (t - p.d) / (q.d - p.d || 1);
    return { x: mix(p.x, q.x, k), z: mix(p.z, q.z, k), nx: mix(p.nx, q.nx, k), nz: mix(p.nz, q.nz, k) };
  };
  type Edge = number | ((u: number) => number);
  const val = (e: Edge, u: number) => (typeof e === 'number' ? e : e(u));
  const patch = (d0: number, d1: number, y0: Edge, y1: Edge, off: number, slot: string, nd = 8, ny = 2) => {
    const g: THREE.Vector3[][] = [];
    for (let j = 0; j <= ny; j++) {
      const row: THREE.Vector3[] = [];
      for (let i = 0; i <= nd; i++) {
        const u = i / nd;
        const p = at(mix(d0, d1, u));
        const v = skin(p, mix(val(y0, u), val(y1, u), j / ny));
        row.push(v.add(v3(p.nx * off, 0, p.nz * off)));
      }
      g.push(row);
    }
    addGrid(a, g, () => slot);
  };
  const nose = W - s.nose; // distance along the plan to the front corner
  const tail = total - (W - s.tail);
  const sideD = (z: number) => nose + s.nose * 1.5647 + (s.front - s.nose - z);
  const L = s.light;
  // Headlamps: dark glossy lens, bright reflector and an indicator at the corner.
  const h0 = nose - (van ? 0.2 : 0.24);
  const h1 = nose + s.nose * (van ? 0.9 : 1.15);
  patch(h0, h1, (u) => L - 0.065 + 0.03 * u, (u) => L + 0.05 + 0.035 * Math.sqrt(u), 0.006, 'lens', 14, 3);
  patch(mix(h0, h1, 0.1), mix(h0, h1, 0.42), (u) => L - 0.02 + 0.01 * u, (u) => L + 0.032 + 0.008 * u, 0.018, 'head', 14);
  patch(mix(h0, h1, 0.56), mix(h0, h1, 0.76), L - 0.002, L + 0.045, 0.018, 'head', 12);
  patch(mix(h0, h1, 0.86), mix(h0, h1, 0.96), L - 0.01, L + 0.055, 0.016, 'indicator', 6);
  // Grille, lower intake, fog lamps.
  const g1 = h0 - 0.03;
  patch(0, g1, L - 0.06, (u) => L + 0.06 - 0.015 * u, 0.005, 'trim');
  for (let k = 0; k < 4; k++) patch(0, g1 - 0.01, L - 0.045 + k * 0.026, L - 0.037 + k * 0.026, 0.012, k === 3 ? 'chrome' : 'plastic', 8, 1);
  patch(0, 0.075, L - 0.02, L + 0.025, 0.018, 'chrome', 2, 1); // badge
  patch(0, W * 0.62, s.sill + 0.09, (u) => s.sill + 0.2 - 0.02 * u, 0.004, 'trim');
  patch(W * 0.68, W * 0.8, s.sill + 0.11, s.sill + 0.18, 0.006, 'lens', 4);
  // Tail lamps.
  if (van) {
    patch(tail - 0.16, tail + 0.05, 0.62, 1.05, 0.008, 'tail', 6, 4);
    patch(tail - 0.16, tail + 0.05, 0.54, 0.61, 0.008, 'indicator', 6);
  } else {
    const t0 = tail - s.tail * 1.1;
    const t1 = tail + (truck ? 0.06 : 0.3);
    const ty = truck ? 0.84 : 0.8;
    const th = truck ? 0.16 : 0.075;
    patch(t0, t1, (u) => ty - th + 0.02 * u, ty + th, 0.008, 'tail', 12, 3);
    patch(mix(t0, t1, 0.55), mix(t0, t1, 0.95), ty - 0.02, ty + 0.02, 0.013, 'lens', 5);
    patch(mix(t0, t1, 0.05), mix(t0, t1, 0.35), ty - 0.025, ty + 0.03, 0.013, 'indicator', 5);
  }
  patch(tail + 0.05, total, s.sill + 0.05, s.sill + 0.17, 0.004, 'trim');
  if (!truck) patch(tail + 0.38, total, 0.86, 0.885, 0.01, 'chrome'); // boot trim
  // Shut lines, rubbing strip, handles and mirrors.
  const seam = (d: number, y0: number, y1: number) => patch(d - 0.0045, d + 0.0045, y0, y1, 0.0015, 'trim', 1, 10);
  for (const z of s.doors) seam(sideD(z), Math.max(bottom(z) + 0.03, s.sill + 0.12), edge(z) - 0.01);
  patch(sideD(half - archR - 0.05), sideD(-half + archR + 0.05), s.sill + 0.1, s.sill + 0.108, 0.0015, 'trim', 6, 1);
  const p = new THREE.Vector3();
  for (const z of s.doors.slice(1)) {
    skin(at(sideD(z + 0.16)), s.beltY - 0.13, p);
    for (const x of [-1, 1]) a.add(new THREE.CapsuleGeometry(0.013, 0.13, 3, 8).rotateX(Math.PI / 2), van ? 'trim' : 'chrome', compose(x * (p.x + 0.014), p.y, p.z));
  }
  skin(at(sideD(s.glass.front[0] - 0.22)), s.beltY, p);
  for (const x of [-1, 1]) {
    a.add(new THREE.SphereGeometry(1, 16, 10), van || truck ? 'trim' : 'paint', new THREE.Matrix4().compose(v3(x * (p.x + 0.13), s.beltY + 0.1, p.z), new THREE.Quaternion(), v3(0.105, van ? 0.12 : 0.07, 0.05)));
    a.add(new THREE.CircleGeometry(1, 18).scale(0.088, van ? 0.1 : 0.055, 1).rotateY(Math.PI), 'mirror', compose(x * (p.x + 0.13), s.beltY + 0.1, p.z - 0.052));
    a.rod(v3(x * (p.x - 0.05), s.beltY + 0.02, p.z), v3(x * (p.x + 0.07), s.beltY + 0.07, p.z), 0.014, 'trim');
  }
  // Wheel arch lips.
  for (const w of [-half, half]) {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 16; k++) {
      const ang = (k / 16) * Math.PI;
      const z = w + Math.cos(ang) * archR;
      pts.push(skin({ x: W, z }, s.wheelR + Math.sin(ang) * archR).add(v3(0.002, 0, 0)));
    }
    const lip = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, truck ? 0.03 : 0.011, 6);
    a.add(lip, truck ? 'trim' : 'paint').add(lip.clone().rotateY(Math.PI).translate(0, 0, w * 2), truck ? 'trim' : 'paint');
  }

  // ----- Glasshouse and roof -----
  const G = s.glass;
  const fr = 0.09;
  const rr = 0.12;
  const cuts = [...new Set([...Array.from({ length: 13 }, (_, i) => i / 12), ...G.posts.flat(), G.cPost])].sort((x, y) => x - y);
  const top = 0.94; // the glass stops just below the roof edge
  const levels = [0, 0.05, 0.3, 0.55, 0.78, top, 0.97, 1];
  const house = (h: number, roll = 0) => {
    const zf = mix(G.front[0], G.front[1], h) - roll;
    const zr = mix(G.rear[0], G.rear[1], h) + roll;
    const w = mix(G.w0, G.w1, h ** 1.15) - roll;
    const span = [zf - fr, zr + rr];
    return halfPlan(w, zf, zr, fr, rr, cuts.map((c) => mix(span[0], span[1], THREE.MathUtils.clamp(c, 0.015, 0.985))), 5).map((q) => {
      const z = q.z - Math.max(0, q.nz) * 0.09 * (q.x / w) ** 2 + Math.max(0, -q.nz) * 0.05 * (q.x / w) ** 2;
      return v3(q.x, mix(along(s.deck, z) - 0.03, s.roofY - 0.05, h), z);
    });
  };
  // Every level has the same columns: the clamp above keeps side points clear of the corners even on short cabs.
  const glassGrid = levels.map((h) => house(h));
  const cols = glassGrid[0].length;
  const roofRim = house(1, 0.03).map((q) => q.setY(s.roofY - 0.022));
  glassGrid.push(roofRim);
  const [zMin, zMax] = [G.rear[1], G.front[1]];
  for (const k of [0.15, 0.35, 0.65, 1]) {
    glassGrid.push(roofRim.map((q) => {
      const spine = THREE.MathUtils.clamp(q.z, zMin + (zMax - zMin) * 0.4, zMax - (zMax - zMin) * 0.4);
      return v3(q.x * (1 - k), s.roofY - 0.022 + 0.022 * Math.sin((k * Math.PI) / 2) + 0.012 * k, mix(q.z, spine, k));
    }));
  }
  const sideStart = 5 + 5; // columns before the first side point
  const sideCells = cols - 1 - 2 * sideStart;
  addGrid(a, glassGrid, (c, r) => {
    if (r >= levels.indexOf(top)) return 'paint';
    if (r === 0) return 'trim';
    if (c >= 5 && c < sideStart) return 'paint'; // windscreen pillar
    if (c >= sideStart + sideCells && c < sideStart + sideCells + 5) return 'paint'; // rear pillar
    if (c >= sideStart && c < sideStart + sideCells) {
      const f = (cuts[Math.min(cuts.length - 1, c - sideStart)] + cuts[Math.min(cuts.length - 1, c - sideStart + 1)]) / 2;
      if (f > G.cPost) return 'paint';
      if (G.posts.some(([p0, p1]) => f > p0 && f < p1)) return van ? 'paint' : 'trim';
    }
    return glassSlot;
  });
  // Wipers.
  const wy = along(s.deck, G.front[0]);
  for (const x of [-0.1, 0.42]) a.rod(v3(x, wy + 0.015, G.front[0] - 0.02), v3(x - 0.42, wy + 0.05, G.front[0] - 0.075), 0.006, 'trim', 5);

  // ----- Extras -----
  skin(at(0), s.sill + 0.24, p);
  a.add(plate(true, 0, s.sill + 0.24, p.z + 0.02), 'plate');
  skin(at(total), van || truck ? 0.6 : 0.62, p);
  a.add(plate(false, 0, p.y, p.z - 0.02), 'plate');
  a.add(new THREE.CylinderGeometry(0.028, 0.028, 0.16, 12, 1, true).rotateX(Math.PI / 2), 'chrome', compose(0.5, s.sill + 0.02, s.rear + 0.06));
  if (van) {
    // Roof rails and a chrome bar low on the nose.
    for (const x of [-1, 1]) {
      a.rod(v3(x * 0.62, 2.2, 0.9), v3(x * 0.62, 2.2, -2.0), 0.018, 'chrome');
      for (const z of [0.8, -0.1, -1, -1.9]) a.rod(v3(x * 0.62, 2.08, z), v3(x * 0.62, 2.2, z), 0.014, 'chrome', 6);
    }
    for (const z of [0.6, -0.3, -1.2, -1.9]) a.rod(v3(-0.62, 2.2, z), v3(0.62, 2.2, z), 0.012, 'chrome', 6);
  }
  if (truck) {
    // Headboard bar behind the cab.
    a.rod(v3(-0.72, 1.62, -0.72), v3(0.72, 1.62, -0.72), 0.025, 'trim');
    for (const x of [-0.72, 0.72]) a.rod(v3(x, 1.08, -0.72), v3(x, 1.62, -0.72), 0.025, 'trim');
  }
  if (wheels) {
    for (const z of [-half, half]) for (const x of [-1, 1] as const) addCarWheel(a, x * (W - s.wheelW / 2 - 0.02), s.wheelR, z, s.wheelR, s.wheelW, x);
  }
  const built = { ...a.build(), spec: s };
  bodyCache.set(key, built);
  return built;
}

const plates = new Map<number, THREE.MeshStandardMaterial>();
function plateMaterial(n: number): THREE.MeshStandardMaterial {
  let m = plates.get(n);
  if (!m) {
    m = standard({ map: numberPlate(n * 31 + 7), roughness: 0.4 });
    plates.set(n, m);
  }
  return m;
}

const liveries = new Map<number, THREE.MeshPhysicalMaterial>();
function liveryMaterial(n: number, base: number): THREE.MeshPhysicalMaterial {
  let m = liveries.get(n);
  if (!m) {
    const t = matatuLivery(n * 13 + 1, `#${base.toString(16).padStart(6, '0')}`);
    // Side UVs are profile metres: fit the texture to the body.
    t.repeat.set(1 / 4.8, 1 / 1.3);
    t.offset.set(0.5, -0.3 / 1.3);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    m = physical({ map: t, metalness: 0.2, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.08 });
    liveries.set(n, m);
  }
  return m;
}

export interface VehicleLook {
  paint: number;
  livery?: number; // matatus: which livery
  plate: number;
}

/** Materials array matching a body's slots. */
export function vehicleMaterials(parts: BodyParts, look: VehicleLook): THREE.Material[] {
  const paint = carPaint(look.paint);
  return parts.slots.map((slot) => {
    switch (slot) {
      case 'paint':
        return paint;
      case 'side':
        return look.livery !== undefined ? liveryMaterial(look.livery, look.paint) : paint;
      case 'plate':
        return plateMaterial(look.plate % 24);
      default:
        return (MAT as Record<string, THREE.Material>)[slot] ?? MAT.trim;
    }
  });
}

/** A separate spinning wheel for the player's vehicle, axis along x. */
export function carWheel(r: number, w: number, side: 1 | -1): THREE.Mesh {
  const a = new Assembly();
  addCarWheel(a, 0, 0, 0, r, w, side);
  const { geometry, slots } = a.build();
  const m = new THREE.Mesh(geometry, slots.map((s) => (MAT as Record<string, THREE.Material>)[s]));
  m.castShadow = true;
  return m;
}

// ---------- Motorbike ----------

export interface BikeParts {
  frame: THREE.Mesh;
  front: THREE.Group; // steering: fork, front wheel and handlebar
  frontWheel: THREE.Object3D;
  rearWheel: THREE.Object3D;
  rack: THREE.Vector3; // where the parcel box sits
  grips: [THREE.Vector3, THREE.Vector3]; // in the steering group's space
}

/** Spoked motorbike wheel, axis along x. */
function bikeWheel(): THREE.Mesh {
  const a = new Assembly();
  const r = 0.31;
  a.add(tyre(r, 0.085, 0.76), 'rubber');
  a.add(new THREE.CylinderGeometry(r * 0.765, r * 0.765, 0.05, 36, 1, true).rotateZ(Math.PI / 2), 'chrome');
  a.add(new THREE.TorusGeometry(r * 0.75, 0.01, 6, 36).rotateY(Math.PI / 2), 'chrome');
  a.add(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 12).rotateZ(Math.PI / 2), 'engine');
  for (let k = 0; k < 18; k++) {
    const ang = (k / 18) * Math.PI * 2;
    const side = k % 2 ? 0.035 : -0.035;
    a.rod(v3(side, Math.cos(ang) * 0.05, Math.sin(ang) * 0.05), v3(0, Math.cos(ang + 0.3) * r * 0.75, Math.sin(ang + 0.3) * r * 0.75), 0.003, 'chrome', 4);
  }
  // Brake disc.
  a.add(new THREE.CylinderGeometry(0.11, 0.11, 0.008, 20).rotateZ(Math.PI / 2), 'alloy', compose(0.055, 0, 0));
  const { geometry, slots } = a.build();
  const m = new THREE.Mesh(geometry, slots.map((s) => (MAT as Record<string, THREE.Material>)[s]));
  m.castShadow = true;
  return m;
}

/** A 150cc commuter motorbike of the kind used for boda bodas. Faces +z. */
export function buildMotorbike(colour: number): BikeParts {
  const paint = carPaint(colour);
  const a = new Assembly();
  const wy = 0.31;
  const fz = 0.74;
  const rz = -0.66;
  // Lofted shapes run back to front: front depth hangs down, back depth rises.
  const lay = (rings: Ring[], y: number, slot: string, seg = 24, x = 0) => a.add(loft(rings, seg, 5).rotateX(Math.PI / 2), slot, compose(x, y, 0));
  // Frame tubes.
  a.rod(v3(0, 0.98, 0.4), v3(0, 0.36, 0.22), 0.024, 'frame');
  a.rod(v3(0, 0.96, 0.38), v3(0, 0.8, -0.3), 0.024, 'frame');
  for (const x of [-0.09, 0.09]) {
    a.rod(v3(x, 0.8, -0.2), v3(x, 0.86, -0.92), 0.013, 'frame'); // subframe
    a.rod(v3(x, 0.8, -0.24), v3(x, 0.4, -0.2), 0.016, 'frame');
    a.rod(v3(x, 0.4, -0.16), v3(x, wy, rz), 0.02, 'frame'); // swingarm
    // Shock absorber with its spring.
    const top = v3(x * 1.25, 0.82, -0.52);
    const low = v3(x * 1.25, wy + 0.06, rz + 0.04);
    a.rod(top, low, 0.012, 'chrome');
    const turns = 9;
    const coil = Array.from({ length: turns * 8 + 1 }, (_, i) => {
      const k = i / (turns * 8);
      const c = top.clone().lerp(low, 0.1 + k * 0.62);
      return c.add(v3(Math.cos(k * turns * 6.283) * 0.027, 0, Math.sin(k * turns * 6.283) * 0.027));
    });
    a.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), turns * 8, 0.005, 5), 'chrome');
  }
  // Tank with knee dents, seat, side covers and tail.
  lay([ring(-0.13, 0.05, 0.02, 0.03), ring(-0.08, 0.085, 0.05, 0.075), ring(0.02, 0.105, 0.07, 0.12, 0, 2.4), ring(0.14, 0.142, 0.085, 0.142, 0, 2.5), ring(0.26, 0.15, 0.08, 0.13, 0, 2.5), ring(0.34, 0.12, 0.06, 0.09), ring(0.375, 0.05, 0.03, 0.04)], 0.93, 'paint', 32);
  a.add(new THREE.CylinderGeometry(0.032, 0.035, 0.014, 20), 'chrome', compose(0, 1.075, 0.15, -0.05)); // fuel cap
  lay([ring(-0.9, 0.09, 0.02, 0.05, 0, 3), ring(-0.8, 0.12, 0.04, 0.075, 0, 3), ring(-0.55, 0.135, 0.05, 0.07, 0, 3), ring(-0.32, 0.135, 0.06, 0.04, 0, 3), ring(-0.15, 0.1, 0.06, 0.05, 0, 3), ring(-0.06, 0.05, 0.04, 0.06, 0, 3)], 0.89, 'seat', 28);
  for (const x of [-1, 1]) lay([ring(-0.46, 0.012, 0.02, 0.03), ring(-0.4, 0.028, 0.06, 0.07, 0, 3), ring(-0.24, 0.034, 0.1, 0.08, 0, 3), ring(-0.12, 0.025, 0.06, 0.06, 0, 3), ring(-0.08, 0.01, 0.03, 0.03)], 0.72, 'paint', 18, x * 0.105);
  lay([ring(-1.02, 0.05, 0.02, 0.02), ring(-0.96, 0.085, 0.035, 0.03, 0, 2.6), ring(-0.7, 0.12, 0.045, 0.03, 0, 2.6), ring(-0.45, 0.11, 0.04, 0.02, 0, 2.6)], 0.825, 'paint', 24);
  // Engine: crankcase, finned cylinder and head, clutch and generator covers.
  lay([ring(-0.2, 0.08, 0.09, 0.08, 0, 3), ring(-0.1, 0.105, 0.11, 0.09, 0, 3), ring(0.08, 0.105, 0.11, 0.09, 0, 3), ring(0.18, 0.07, 0.08, 0.06, 0, 3)], 0.36, 'engine', 20);
  for (const x of [-1, 1]) {
    a.add(new THREE.CylinderGeometry(0.088, 0.1, 0.05, 28).rotateZ((-x * Math.PI) / 2), 'alloy', compose(x * 0.125, 0.37, 0.05));
    a.add(new THREE.CylinderGeometry(0.06, 0.075, 0.045, 24).rotateZ((-x * Math.PI) / 2), 'engine', compose(x * 0.12, 0.38, -0.11));
  }
  for (let k = 0; k < 8; k++) a.box(0.17 - (k > 5 ? 0.02 : 0), 0.008, 0.17, 0, 0.475 + k * 0.026, 0.09 + k * 0.007, 'alloy', 0.25);
  a.box(0.11, 0.22, 0.11, 0, 0.56, 0.11, 'engine', 0.25);
  a.box(0.13, 0.06, 0.14, 0, 0.7, 0.14, 'alloy', 0.25);
  // Exhaust: header pipe sweeping under the engine into the silencer.
  const pipe = new THREE.CatmullRomCurve3([v3(0.04, 0.62, 0.2), v3(0.07, 0.54, 0.31), v3(0.1, 0.36, 0.3), v3(0.13, 0.24, 0.12), v3(0.155, 0.25, -0.2), v3(0.165, 0.33, -0.44)]);
  a.add(new THREE.TubeGeometry(pipe, 32, 0.017, 10), 'chrome');
  a.add(new THREE.CapsuleGeometry(0.043, 0.42, 5, 18).rotateX(Math.PI / 2 + 0.2), 'chrome', compose(0.172, 0.4, -0.7));
  a.box(0.012, 0.045, 0.24, 0.216, 0.42, -0.66, 'trim', 0.2); // heat shield
  // Footpegs, chain guard, mudguards, carrier and lights.
  for (const x of [-1, 1]) {
    a.rod(v3(x * 0.1, 0.33, -0.06), v3(x * 0.25, 0.33, -0.06), 0.013, 'trim');
    a.rod(v3(x * 0.1, 0.42, -0.44), v3(x * 0.22, 0.42, -0.44), 0.011, 'trim');
  }
  a.box(0.02, 0.05, 0.5, -0.115, 0.42, -0.4, 'trim', -0.08);
  a.add(new THREE.TorusGeometry(0.35, 0.05, 8, 24, Math.PI * 0.62).rotateY(Math.PI / 2).scale(1.1, 1, 1), 'trim', compose(0, wy, rz, Math.PI * 0.3));
  // The torus arc is swept so it covers the top and back of the wheel.
  for (const x of [-0.15, 0.15]) {
    a.rod(v3(x, 0.93, -0.56), v3(x, 0.93, -1.02), 0.009, 'chrome');
    a.rod(v3(x, 0.93, -0.98), v3(x * 0.6, 0.8, -0.8), 0.009, 'chrome');
  }
  for (let k = 0; k < 5; k++) a.rod(v3(-0.15, 0.93, -0.58 - k * 0.11), v3(0.15, 0.93, -0.58 - k * 0.11), 0.007, 'chrome', 6);
  a.add(new THREE.SphereGeometry(1, 16, 10), 'tail', new THREE.Matrix4().compose(v3(0, 0.83, -1.01), new THREE.Quaternion(), v3(0.07, 0.035, 0.035)));
  for (const x of [-1, 1]) {
    a.rod(v3(x * 0.06, 0.81, -0.98), v3(x * 0.13, 0.81, -0.99), 0.007, 'trim', 6);
    a.add(new THREE.SphereGeometry(1, 12, 8), 'indicator', new THREE.Matrix4().compose(v3(x * 0.15, 0.81, -0.99), new THREE.Quaternion(), v3(0.022, 0.022, 0.036)));
  }
  a.box(0.2, 0.15, 0.008, 0, 0.67, -1.0, 'trim', 0.12);
  a.add(plate(false, 0, 0, 0).scale(0.36, 0.95, 1), 'plate', compose(0, 0.67, -1.008, 0.12));
  const { geometry, slots } = a.build();
  const plateMat = plateMaterial(Math.floor(Math.random() * 24));
  const mats = slots.map((s) => (s === 'paint' ? paint : s === 'frame' ? MAT.trim : s === 'plate' ? plateMat : (MAT as Record<string, THREE.Material>)[s]));
  const frame = new THREE.Mesh(geometry, mats);
  frame.castShadow = true;
  frame.receiveShadow = true;

  // Steering assembly, pivoting about the head tube: the fork slopes forward to the wheel.
  const front = new THREE.Group();
  const rake = 0.42;
  front.rotation.x = -rake;
  const f = new Assembly();
  for (const x of [-0.085, 0.085]) {
    f.rod(v3(x, 0.1, 0), v3(x, -0.42, 0), 0.017, 'chrome', 14);
    f.rod(v3(x, -0.4, 0), v3(x, -0.78, 0), 0.025, 'alloy', 14);
  }
  f.box(0.23, 0.03, 0.06, 0, 0.08, 0, 'trim').box(0.23, 0.03, 0.06, 0, -0.08, 0, 'trim'); // yokes
  const bar = new THREE.CatmullRomCurve3([v3(-0.37, 0.15, -0.13), v3(-0.24, 0.17, -0.08), v3(-0.12, 0.13, -0.01), v3(0, 0.12, 0), v3(0.12, 0.13, -0.01), v3(0.24, 0.17, -0.08), v3(0.37, 0.15, -0.13)]);
  f.add(new THREE.TubeGeometry(bar, 32, 0.011, 10), 'chrome');
  for (const x of [-1, 1]) {
    f.rod(v3(x * 0.26, 0.17, -0.087), v3(x * 0.375, 0.15, -0.131), 0.017, 'rubber', 12); // grips
    f.rod(v3(x * 0.24, 0.16, -0.05), v3(x * 0.37, 0.14, -0.07), 0.006, 'alloy', 6); // levers
    f.box(0.04, 0.035, 0.035, x * 0.235, 0.17, -0.078, 'trim'); // switches
    f.rod(v3(x * 0.235, 0.18, -0.07), v3(x * 0.33, 0.37, 0.09), 0.005, 'chrome', 6); // mirrors
    f.add(new THREE.SphereGeometry(1, 18, 12), 'trim', new THREE.Matrix4().compose(v3(x * 0.34, 0.4, 0.1), new THREE.Quaternion().setFromEuler(new THREE.Euler(rake, 0, 0)), v3(0.064, 0.04, 0.02)));
    f.add(new THREE.CircleGeometry(1, 20).scale(0.055, 0.033, 1).rotateY(Math.PI), 'mirror', compose(x * 0.34, 0.409, 0.08, rake));
    f.rod(v3(x * 0.08, -0.02, 0.05), v3(x * 0.16, -0.02, 0.06), 0.007, 'trim', 6);
    f.add(new THREE.SphereGeometry(1, 12, 8), 'indicator', new THREE.Matrix4().compose(v3(x * 0.18, -0.02, 0.06), new THREE.Quaternion(), v3(0.022, 0.022, 0.036)));
  }
  // Headlamp in a small painted cowl, level with the road.
  const lamp = (g: THREE.BufferGeometry, slot: string, z: number) => f.add(g.translate(0, 0, z).rotateX(rake).translate(0, 0.0, 0.07), slot);
  lamp(new THREE.SphereGeometry(0.1, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1, 0.85), 'paint', 0.07);
  lamp(new THREE.TorusGeometry(0.093, 0.009, 8, 32), 'chrome', 0.07);
  lamp(new THREE.CircleGeometry(0.09, 28), 'lens', 0.072);
  lamp(new THREE.CircleGeometry(0.05, 24), 'head', 0.076);
  f.add(new THREE.TorusGeometry(0.35, 0.045, 8, 24, Math.PI * 0.62).rotateY(Math.PI / 2).scale(1.1, 1, 1), 'paint', compose(0, -0.78, 0, rake + Math.PI * 0.3 + 0.12));
  // Instrument pod; its face is drawn in first person.
  f.add(new THREE.CylinderGeometry(0.058, 0.05, 0.05, 28).rotateX(BIKE_POD_TILT - Math.PI / 2), 'trim', compose(0, 0.19, 0.03));
  const built = f.build();
  const frontMesh = new THREE.Mesh(built.geometry, built.slots.map((s) => (s === 'paint' ? paint : (MAT as Record<string, THREE.Material>)[s])));
  frontMesh.castShadow = true;
  front.add(frontMesh);
  const frontWheel = bikeWheel();
  frontWheel.position.set(0, -0.78, 0);
  front.add(frontWheel);
  const rearWheel = bikeWheel();
  rearWheel.position.set(0, wy, rz);
  // Place the steering so the front wheel stands on the ground at fz.
  front.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  frontWheel.getWorldPosition(p);
  front.position.y += wy - p.y;
  front.position.z += fz - p.z;
  return { frame, front, frontWheel, rearWheel, rack: v3(0, 0.94, -0.8), grips: [v3(-0.32, 0.165, -0.11), v3(0.32, 0.165, -0.11)] };
}

/** How far a motorbike's instrument face leans back toward the rider, in the fork's frame. */
export const BIKE_POD_TILT = 0.84;

/** Thin spoked bicycle wheel (28 inch), axis along x. */
function cycleWheel(): THREE.Mesh {
  const a = new Assembly();
  const r = 0.35;
  a.add(new THREE.TorusGeometry(r, 0.022, 8, 36).rotateY(Math.PI / 2), 'rubber');
  a.add(new THREE.TorusGeometry(r - 0.025, 0.008, 6, 36).rotateY(Math.PI / 2), 'chrome');
  a.add(new THREE.CylinderGeometry(0.025, 0.025, 0.08, 10).rotateZ(Math.PI / 2), 'chrome');
  for (let k = 0; k < 24; k++) {
    const ang = (k / 24) * Math.PI * 2;
    const side = k % 2 ? 0.03 : -0.03;
    a.rod(v3(side, 0, 0), v3(0, Math.cos(ang) * (r - 0.03), Math.sin(ang) * (r - 0.03)), 0.0025, 'chrome', 3);
  }
  const { geometry, slots } = a.build();
  const m = new THREE.Mesh(geometry, slots.map((s) => (MAT as Record<string, THREE.Material>)[s]));
  m.castShadow = true;
  return m;
}

/** A black steel roadster bicycle, the workhorse of Kenyan streets, with a delivery rack. Faces +z. */
export function buildBicycle(colour = 0x161616): BikeParts {
  const paint = carPaint(colour);
  const a = new Assembly();
  const wy = 0.35;
  const fz = 0.62;
  const rz = -0.56;
  const bb = v3(0, 0.3, -0.02); // bottom bracket
  const seat = v3(0, 0.86, -0.22);
  const head = v3(0, 0.9, 0.42);
  // Diamond frame: top tube, down tube, seat tube, stays.
  a.rod(seat, head, 0.018, 'frame');
  a.rod(head, bb, 0.02, 'frame');
  a.rod(seat, bb, 0.018, 'frame');
  for (const x of [-0.05, 0.05]) {
    a.rod(bb, v3(x, wy, rz), 0.012, 'frame');
    a.rod(seat, v3(x, wy, rz), 0.011, 'frame');
  }
  // Saddle, seat post, cranks, chain and chainring.
  a.rod(seat, v3(0, 0.96, -0.24), 0.012, 'chrome');
  a.add(new THREE.CapsuleGeometry(0.06, 0.16, 4, 10).rotateX(Math.PI / 2), 'seat', compose(0, 0.99, -0.25));
  a.add(new THREE.CylinderGeometry(0.09, 0.09, 0.01, 20).rotateZ(Math.PI / 2), 'chrome', compose(0.06, 0.3, -0.02));
  a.rod(v3(0.07, 0.3, -0.02), v3(0.07, 0.15, 0.05), 0.01, 'chrome');
  a.rod(v3(-0.07, 0.3, -0.02), v3(-0.07, 0.45, -0.09), 0.01, 'chrome');
  for (const [x, y, z] of [[0.11, 0.15, 0.05], [-0.11, 0.45, -0.09]]) a.box(0.08, 0.02, 0.1, x, y, z, 'trim');
  a.rod(v3(0.065, 0.39, -0.02), v3(0.065, 0.38, rz), 0.004, 'engine');
  a.rod(v3(0.065, 0.21, -0.02), v3(0.065, 0.31, rz), 0.004, 'engine');
  // Rear mudguard and the steel carrier rack.
  a.add(new THREE.TorusGeometry(0.38, 0.02, 4, 16, Math.PI * 0.6).rotateY(Math.PI / 2), 'paint', compose(0, wy, rz, Math.PI * 0.3));
  a.box(0.3, 0.02, 0.42, 0, 0.8, -0.6, 'trim');
  for (const x of [-0.13, 0.13]) a.rod(v3(x, 0.8, -0.78), v3(x * 0.4, wy, rz), 0.008, 'trim');
  a.box(0.06, 0.04, 0.02, 0, 0.7, -0.83, 'tail');
  const { geometry, slots } = a.build();
  const mats = slots.map((s) => (s === 'paint' || s === 'frame' ? paint : (MAT as Record<string, THREE.Material>)[s]));
  const frame = new THREE.Mesh(geometry, mats);
  frame.castShadow = true;

  // Fork, handlebar and front lamp, pivoting about the head tube.
  const front = new THREE.Group();
  front.position.copy(head);
  front.rotation.x = -0.3;
  const f = new Assembly();
  for (const x of [-0.045, 0.045]) f.rod(v3(x, 0.05, 0), v3(x, -0.6, 0.02), 0.011, 'frame');
  f.rod(v3(0, 0, 0), v3(0, 0.16, -0.04), 0.014, 'chrome');
  f.rod(v3(-0.3, 0.17, -0.12), v3(0.3, 0.17, -0.12), 0.011, 'chrome');
  for (const x of [-1, 1]) f.rod(v3(x * 0.22, 0.17, -0.12), v3(x * 0.31, 0.17, -0.13), 0.017, 'trim');
  f.add(new THREE.CylinderGeometry(0.04, 0.035, 0.06, 12).rotateX(Math.PI / 2), 'trim', compose(0, 0.02, 0.08));
  f.add(new THREE.CircleGeometry(0.034, 12), 'head', compose(0, 0.02, 0.111));
  const built = f.build();
  const frontMesh = new THREE.Mesh(built.geometry, built.slots.map((s) => (s === 'frame' ? paint : (MAT as Record<string, THREE.Material>)[s])));
  frontMesh.castShadow = true;
  front.add(frontMesh);
  const frontWheel = cycleWheel();
  frontWheel.position.set(0, -0.62, 0.02);
  front.add(frontWheel);
  const rearWheel = cycleWheel();
  rearWheel.position.set(0, wy, rz);
  front.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  frontWheel.getWorldPosition(p);
  front.position.y += wy - p.y;
  front.position.z += fz - p.z;
  return { frame, front, frontWheel, rearWheel, rack: v3(0, 0.81, -0.6), grips: [v3(-0.27, 0.17, -0.125), v3(0.27, 0.17, -0.125)] };
}

// ---------- Traffic looks ----------

export const BODY_COLOURS = [0xf4f4f4, 0xe9e9e9, 0x1f2a36, 0xa3a9ad, 0x8c8f93, 0x5c5f63, 0x9b1b22, 0x234f93, 0x2f5a3a, 0xc9b79a, 0x111214, 0x6e2b2b];
export const MATATU_BASES = [0x111111, 0xf4f4f4, 0xffb800, 0x7b2dff, 0xff3d8b, 0x00b3a4];

export function trafficStyle(kind: number): BodyStyle {
  const s = kind % 10;
  return s <= 2 ? 'saloon' : s <= 4 ? 'wagon' : s <= 6 ? 'pickup' : 'matatu';
}

export function trafficLook(kind: number): VehicleLook {
  const r = makeRng(kind * 7 + 3);
  const style = trafficStyle(kind);
  if (style === 'matatu') return { paint: MATATU_BASES[Math.floor(r() * MATATU_BASES.length)], livery: kind % 12, plate: kind };
  return { paint: BODY_COLOURS[Math.floor(r() * BODY_COLOURS.length)], plate: kind };
}
