import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './logic';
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
  head: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 0.4, roughness: 0.1 }),
  tail: new THREE.MeshStandardMaterial({ color: 0x5a0606, emissive: 0xff1a1a, emissiveIntensity: 0.25, roughness: 0.2 }),
  indicator: standard({ color: 0xd98a1a, roughness: 0.3, emissive: 0x3a1a00 }),
  seat: standard({ color: 0x1b1b1c, roughness: 0.55 }),
  engine: standard({ color: 0x4a4d52, metalness: 0.6, roughness: 0.45 }),
  dash: standard({ color: 0x1c1d1f, roughness: 0.8 }),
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

/**
 * Extrude a side profile (x forward, y up) across the vehicle's width, with
 * rounded edges. Returns geometry facing +z, centred on x = 0. Group 0 is the two
 * flat sides (uv = profile metres, mirrored on the left so text reads right),
 * group 1 the surfaces that wrap round the top, front and back.
 */
function profileBody(outline: Pt[], width: number, bevel = 0.06, holes: Pt[][] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  const depth = Math.max(0.01, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 6,
  });
  // Mirror the side texture on one side so liveries read left to right on both.
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const capCount = g.groups[0]?.count ?? 0;
  for (let i = 0; i < capCount; i++) if (pos.getZ(i) < depth / 2) uv.setX(i, -uv.getX(i));
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/** Wheel-arch cut-outs along the bottom edge, from rear to front. */
function bottomWithArches(rear: number, front: number, bottom: number, wheels: number[], radius: number, axle: number): Pt[] {
  const pts: Pt[] = [[rear, bottom]];
  const R = radius + 0.07;
  for (const wx of [...wheels].sort((a, b) => a - b)) {
    const e = Math.asin(Math.min(1, Math.max(-1, (axle - bottom) / R)));
    for (let k = 0; k <= 12; k++) {
      const a = Math.PI + e - (k / 12) * (Math.PI + 2 * e);
      pts.push([wx + Math.cos(a) * R, axle + Math.sin(a) * R]);
    }
  }
  pts.push([front, bottom]);
  return pts;
}

/** A tyre with rounded shoulders, axis along x. */
function tyre(r: number, w: number): THREE.BufferGeometry {
  const inner = r * 0.62;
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
  a.add(new THREE.TorusGeometry(r * 0.57, 0.025, 6, 24).rotateY(Math.PI / 2), rim, compose(x + face, y, z));
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2;
    a.box(0.03, r * 0.5, 0.07, x + face, y + Math.cos(ang) * r * 0.27, z + Math.sin(ang) * r * 0.27, rim, ang, 0, 0);
  }
  a.add(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 10).rotateZ(Math.PI / 2), rim, compose(x + face, y, z));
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

interface BodySpec {
  length: number;
  width: number;
  wheelBase: number;
  wheelR: number;
  wheelW: number;
  lower: Pt[]; // top half of the outline from the front bottom corner round to the rear bottom corner
  cabin: Pt[]; // glass greenhouse outline
  roof: Pt[]; // roof panel outline
  beltY: number;
  light: number; // light height
}

const SPECS: Record<BodyStyle, BodySpec> = {
  saloon: {
    length: 4.5, width: 1.78, wheelBase: 2.65, wheelR: 0.31, wheelW: 0.2, beltY: 0.98, light: 0.78,
    lower: [[2.25, 0.36], [2.3, 0.55], [2.26, 0.76], [2.05, 0.86], [1.2, 0.95], [0.62, 0.99], [-1.45, 1.0], [-2.05, 0.98], [-2.24, 0.86], [-2.28, 0.6], [-2.22, 0.36]],
    cabin: [[0.68, 0.96], [-0.02, 1.38], [-0.95, 1.4], [-1.62, 0.98]],
    roof: [[0.0, 1.35], [-0.08, 1.43], [-0.95, 1.45], [-1.0, 1.37]],
  },
  wagon: {
    length: 4.25, width: 1.72, wheelBase: 2.55, wheelR: 0.3, wheelW: 0.19, beltY: 0.97, light: 0.8,
    lower: [[2.12, 0.36], [2.17, 0.55], [2.12, 0.78], [1.9, 0.88], [1.15, 0.95], [0.6, 0.98], [-2.0, 1.0], [-2.12, 0.95], [-2.14, 0.6], [-2.1, 0.36]],
    cabin: [[0.66, 0.95], [0.02, 1.42], [-2.0, 1.45], [-2.08, 0.97]],
    roof: [[0.04, 1.39], [-0.02, 1.48], [-2.02, 1.5], [-2.06, 1.42]],
  },
  pickup: {
    length: 4.9, width: 1.8, wheelBase: 3.0, wheelR: 0.35, wheelW: 0.22, beltY: 1.12, light: 0.92,
    lower: [[2.45, 0.42], [2.5, 0.68], [2.44, 0.92], [2.2, 1.04], [1.3, 1.1], [0.72, 1.12], [-0.6, 1.14], [-0.62, 1.12], [-2.4, 1.12], [-2.45, 0.9], [-2.42, 0.42]],
    cabin: [[0.78, 1.1], [0.22, 1.62], [-0.5, 1.64], [-0.58, 1.12]],
    roof: [[0.24, 1.58], [0.2, 1.68], [-0.5, 1.7], [-0.56, 1.6]],
  },
  matatu: {
    length: 4.7, width: 1.9, wheelBase: 2.57, wheelR: 0.33, wheelW: 0.21, beltY: 1.22, light: 0.86,
    lower: [[2.35, 0.4], [2.39, 0.62], [2.37, 0.95], [2.2, 1.12], [1.88, 1.2], [-2.33, 1.24], [-2.36, 0.62], [-2.32, 0.4]],
    cabin: [[1.9, 1.18], [1.42, 1.88], [-2.3, 1.9], [-2.34, 1.2]],
    roof: [[1.44, 1.84], [1.18, 2.12], [-2.28, 2.16], [-2.35, 2.06], [-2.35, 1.86]],
  },
};

export interface BodyParts {
  geometry: THREE.BufferGeometry;
  slots: string[];
  spec: BodySpec;
}

const bodyCache = new Map<string, BodyParts>();

/**
 * One merged geometry for a whole vehicle body. Slots: 'paint', 'side' (flat
 * sides, for liveries), 'glass', 'trim', 'rubber', 'alloy', 'chrome', 'head',
 * 'tail', 'plate'. Wheels are left out when `wheels` is false (the player's
 * vehicle spins its own).
 */
export function vehicleBody(style: BodyStyle, wheels = true, glassSlot = 'glass'): BodyParts {
  const key = `${style}:${wheels}:${glassSlot}`;
  const hit = bodyCache.get(key);
  if (hit) return hit;
  const s = SPECS[style];
  const a = new Assembly();
  const half = s.wheelBase / 2;
  const front = s.lower[0][0];
  const rear = s.lower[s.lower.length - 1][0];
  const outline: Pt[] = [...bottomWithArches(rear, front, s.lower[0][1], [-half, half], s.wheelR, s.wheelR), ...s.lower.slice(1, -1)];
  const body = profileBody(outline, s.width, 0.08);
  // Split the body's groups: flat sides go to 'side', the rest to 'paint'.
  const g0 = body.groups[0];
  const all = body; // extrusions are not indexed
  const sidePart = new THREE.BufferGeometry();
  const paintPart = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const attr = all.attributes[name];
    const size = attr.itemSize;
    const arr = attr.array as Float32Array;
    sidePart.setAttribute(name, new THREE.Float32BufferAttribute(arr.slice(g0.start * size, (g0.start + g0.count) * size), size));
    paintPart.setAttribute(name, new THREE.Float32BufferAttribute(arr.slice((g0.start + g0.count) * size), size));
  }
  a.add(sidePart, 'side').add(paintPart, 'paint');
  a.add(profileBody(s.cabin, s.width - 0.2, 0.05), glassSlot);
  a.add(profileBody(s.roof, s.width - 0.16, 0.05), 'paint');

  // Pillars, so the glass reads as separate windows.
  const side = s.width / 2 - 0.1;
  const [c0, c1, c2, c3] = [s.cabin[0], s.cabin[1], s.cabin[s.cabin.length - 2], s.cabin[s.cabin.length - 1]];
  for (const x of [-side, side]) {
    a.rod(v3(x, c0[1], c0[0] - 0.04), v3(x, c1[1] + 0.02, c1[0]), 0.045, 'paint'); // A
    a.rod(v3(x, c3[1], c3[0] + 0.04), v3(x, c2[1] + 0.02, c2[0]), 0.06, 'paint'); // C / D
    const posts = style === 'matatu' ? [0.95, 0.0, -0.95, -1.75] : style === 'pickup' ? [] : style === 'wagon' ? [-0.62, -1.45] : [-0.5];
    for (const z of posts) a.box(0.05, c1[1] - s.beltY + 0.06, 0.12, x * 1.02, (s.beltY + c1[1]) / 2, z, 'paint');
  }
  // Lower trim, bumper lips and grille.
  a.box(s.width + 0.02, 0.1, s.length - 1.9, 0, s.lower[0][1] + 0.04, 0, 'trim');
  a.box(s.width - 0.1, 0.12, 0.12, 0, s.lower[0][1] + 0.05, front + 0.02, 'trim');
  a.box(s.width - 0.1, 0.12, 0.12, 0, s.lower[0][1] + 0.05, rear - 0.02, 'trim');
  a.box(s.width * 0.42, 0.16, 0.06, 0, s.light - 0.02, front + 0.04, 'trim');
  for (let k = 0; k < 3; k++) a.box(s.width * 0.4, 0.015, 0.07, 0, s.light - 0.07 + k * 0.05, front + 0.045, 'chrome');
  // Lights.
  for (const x of [-1, 1]) {
    a.box(0.36, 0.13, 0.08, x * (s.width / 2 - 0.26), s.light, front + 0.0, 'head');
    a.box(0.08, 0.06, 0.06, x * (s.width / 2 - 0.05), s.light - 0.1, front - 0.02, 'indicator');
    a.box(0.32, 0.14, 0.06, x * (s.width / 2 - 0.24), s.light + 0.04, rear - 0.0, 'tail');
    // Mirrors.
    a.box(0.18, 0.11, 0.06, x * (s.width / 2 + 0.1), s.beltY + 0.1, c0[0] - 0.12, 'trim');
    // Door handles.
    a.box(0.02, 0.03, 0.14, x * (s.width / 2 + 0.005), s.beltY - 0.08, 0.2, 'chrome');
  }
  a.add(plate(true, 0, s.lower[0][1] + 0.22, front + 0.1), 'plate');
  a.add(plate(false, 0, s.lower[0][1] + 0.3, rear - 0.1), 'plate');

  if (style === 'pickup') {
    // Open load bed.
    const bedFront = -0.62;
    const bedLen = bedFront - (rear + 0.1);
    a.box(s.width - 0.2, 0.05, -bedLen, 0, s.beltY - 0.35, (bedFront + rear) / 2, 'trim');
  }
  if (style === 'matatu') {
    // Roof rails and a chrome front bar.
    for (const x of [-1, 1]) a.box(0.05, 0.05, 3.6, x * (s.width / 2 - 0.2), 2.2, -0.5, 'chrome');
    a.box(s.width - 0.2, 0.06, 0.06, 0, 0.62, front + 0.1, 'chrome');
  }
  if (wheels) {
    for (const z of [-half, half]) {
      for (const x of [-1, 1] as const) addCarWheel(a, x * (s.width / 2 - s.wheelW / 2 + 0.02), s.wheelR, z, s.wheelR, s.wheelW, x, style === 'matatu' ? 'alloy' : 'alloy');
    }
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
}

/** Spoked motorbike wheel, axis along x. */
function bikeWheel(): THREE.Mesh {
  const a = new Assembly();
  const r = 0.31;
  a.add(tyre(r, 0.09), 'rubber');
  a.add(new THREE.TorusGeometry(r * 0.66, 0.012, 6, 32).rotateY(Math.PI / 2), 'chrome');
  a.add(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 12).rotateZ(Math.PI / 2), 'engine');
  for (let k = 0; k < 18; k++) {
    const ang = (k / 18) * Math.PI * 2;
    const side = k % 2 ? 0.035 : -0.035;
    a.rod(v3(side, Math.cos(ang) * 0.05, Math.sin(ang) * 0.05), v3(0, Math.cos(ang + 0.3) * r * 0.65, Math.sin(ang + 0.3) * r * 0.65), 0.004, 'chrome', 4);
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
  const fz = 0.68;
  const rz = -0.68;
  // Frame tubes.
  a.rod(v3(0, 0.98, 0.5), v3(0, 0.45, 0.05), 0.03, 'frame');
  a.rod(v3(0, 0.98, 0.5), v3(0, 0.82, -0.3), 0.025, 'frame');
  a.rod(v3(0, 0.45, 0.05), v3(0, 0.5, -0.25), 0.03, 'frame');
  for (const x of [-0.09, 0.09]) {
    a.rod(v3(x, 0.82, -0.3), v3(x, 0.86, -0.85), 0.018, 'frame'); // subframe
    a.rod(v3(x, 0.48, -0.15), v3(x, wy, rz), 0.025, 'frame'); // swingarm
    a.rod(v3(x, 0.84, -0.6), v3(x, wy + 0.05, rz + 0.05), 0.022, 'chrome'); // shock
  }
  // Fuel tank, side covers and seat.
  a.add(new THREE.SphereGeometry(1, 20, 14), 'paint', new THREE.Matrix4().compose(v3(0, 0.95, 0.25), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 0, 0)), v3(0.17, 0.12, 0.3)));
  a.add(new THREE.CapsuleGeometry(0.11, 0.6, 6, 12).rotateX(Math.PI / 2), 'seat', compose(0, 0.93, -0.35, 0.05));
  a.box(0.26, 0.16, 0.34, 0, 0.78, -0.3, 'paint');
  a.add(new THREE.SphereGeometry(1, 14, 10), 'paint', new THREE.Matrix4().compose(v3(0, 0.86, -0.82), new THREE.Quaternion(), v3(0.12, 0.08, 0.2))); // tail
  // Engine block with fins and the exhaust.
  a.box(0.24, 0.26, 0.32, 0, 0.42, 0.0, 'engine');
  for (let k = 0; k < 5; k++) a.box(0.27, 0.012, 0.2, 0, 0.5 + k * 0.035, 0.2, 'engine', -0.5);
  a.add(new THREE.CylinderGeometry(0.1, 0.1, 0.14, 16).rotateZ(Math.PI / 2), 'alloy', compose(-0.12, 0.38, -0.02));
  a.rod(v3(0.06, 0.45, 0.2), v3(0.16, 0.3, -0.1), 0.022, 'chrome');
  a.rod(v3(0.16, 0.3, -0.1), v3(0.17, 0.42, -0.75), 0.025, 'chrome');
  a.add(new THREE.CylinderGeometry(0.055, 0.045, 0.42, 14).rotateX(Math.PI / 2 - 0.15), 'chrome', compose(0.17, 0.45, -0.68));
  // Footpegs, chain guard, rear mudguard, carrier rack and lights.
  for (const x of [-1, 1]) a.rod(v3(x * 0.1, 0.36, -0.05), v3(x * 0.24, 0.36, -0.05), 0.014, 'trim');
  a.box(0.03, 0.08, 0.68, -0.1, 0.4, -0.38, 'trim');
  a.add(new THREE.TorusGeometry(0.36, 0.05, 6, 16, Math.PI * 0.6).rotateY(Math.PI / 2), 'paint', compose(0, wy, rz, Math.PI * 0.35));
  a.box(0.36, 0.025, 0.4, 0, 0.9, -0.82, 'chrome');
  for (const x of [-0.17, 0.17]) a.rod(v3(x, 0.9, -1.0), v3(x, 0.72, -0.86), 0.012, 'chrome');
  a.box(0.16, 0.06, 0.05, 0, 0.82, -1.03, 'tail');
  for (const x of [-0.13, 0.13]) a.box(0.05, 0.03, 0.06, x, 0.82, -1.02, 'indicator');
  a.add(plate(false, 0, 0.7, -1.01).scale(0.55, 0.9, 1), 'plate');
  const { geometry, slots } = a.build();
  const plateMat = plateMaterial(Math.floor(Math.random() * 24));
  const mats = slots.map((s) => (s === 'paint' ? paint : s === 'frame' ? MAT.trim : s === 'plate' ? plateMat : (MAT as Record<string, THREE.Material>)[s]));
  const frame = new THREE.Mesh(geometry, mats);
  frame.castShadow = true;

  // Steering assembly, pivoting about the head tube.
  const front = new THREE.Group();
  front.position.set(0, 0.98, 0.52);
  front.rotation.x = 0.45; // rake
  const f = new Assembly();
  for (const x of [-0.08, 0.08]) {
    f.rod(v3(x, 0.08, 0), v3(x, -0.4, 0), 0.026, 'chrome');
    f.rod(v3(x, -0.4, 0), v3(x, -0.74, 0), 0.03, 'trim');
  }
  f.box(0.22, 0.05, 0.06, 0, 0.06, 0, 'trim'); // triple clamp
  f.rod(v3(-0.36, 0.2, -0.08), v3(0.36, 0.2, -0.08), 0.014, 'chrome'); // handlebar
  for (const x of [-1, 1]) {
    f.rod(v3(x * 0.25, 0.2, -0.08), v3(x * 0.37, 0.2, -0.08), 0.02, 'trim'); // grips
    f.rod(v3(x * 0.22, 0.2, -0.08), v3(x * 0.3, 0.45, -0.1), 0.007, 'chrome'); // mirror stalks
    f.add(new THREE.CylinderGeometry(0.06, 0.06, 0.015, 14).rotateX(Math.PI / 2), 'trim', compose(x * 0.31, 0.47, -0.1));
  }
  f.add(new THREE.CylinderGeometry(0.09, 0.08, 0.1, 18).rotateX(Math.PI / 2), 'trim', compose(0, 0.02, 0.1));
  f.add(new THREE.CircleGeometry(0.085, 18), 'head', compose(0, 0.02, 0.152));
  f.add(new THREE.TorusGeometry(0.36, 0.045, 6, 14, Math.PI * 0.55).rotateY(Math.PI / 2), 'paint', compose(0, -0.78, 0, Math.PI * 0.12));
  f.box(0.14, 0.08, 0.06, 0, 0.16, 0.04, 'dash'); // speedometer
  const built = f.build();
  const frontMesh = new THREE.Mesh(built.geometry, built.slots.map((s) => (s === 'paint' ? paint : (MAT as Record<string, THREE.Material>)[s])));
  frontMesh.castShadow = true;
  front.add(frontMesh);
  const frontWheel = bikeWheel();
  frontWheel.position.set(0, -0.78, 0);
  front.add(frontWheel);
  const rearWheel = bikeWheel();
  rearWheel.position.set(0, wy, rz);
  // Keep the front wheel on the ground despite the rake: pull the steering group to land it at fz.
  front.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  frontWheel.getWorldPosition(p);
  front.position.y += wy - p.y;
  front.position.z += fz - p.z;
  return { frame, front, frontWheel, rearWheel, rack: v3(0, 0.92, -0.82) };
}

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
  const fz = 0.56;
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
  front.rotation.x = 0.3;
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
  return { frame, front, frontWheel, rearWheel, rack: v3(0, 0.81, -0.6) };
}

// ---------- People ----------

export interface Look {
  skin: number;
  top: number;
  bottom: number;
  shoes?: number;
  hair?: number;
  helmet?: number;
  vest?: boolean;
}

export interface Person {
  root: THREE.Group;
  spine: THREE.Group;
  head: THREE.Group;
  shoulder: [THREE.Group, THREE.Group];
  elbow: [THREE.Group, THREE.Group];
  hip: [THREE.Group, THREE.Group];
  knee: [THREE.Group, THREE.Group];
  pose(kind: 'stand' | 'sit' | 'ride'): void;
  walk(phase: number, amount: number): void;
}

const fabric = new Map<number, THREE.MeshStandardMaterial>();
function cloth(c: number, rough = 0.85): THREE.MeshStandardMaterial {
  const key = c * 10 + Math.round(rough * 9);
  let m = fabric.get(key);
  if (!m) {
    m = standard({ color: c, roughness: rough });
    fabric.set(key, m);
  }
  return m;
}

function limb(r: number, len: number, m: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), m);
  mesh.position.y = -len / 2;
  mesh.castShadow = true;
  return mesh;
}

/** A person about 1.72 m tall with jointed limbs. Origin between the feet; faces +z. */
export function buildPerson(look: Look): Person {
  const root = new THREE.Group();
  const skin = cloth(look.skin, 0.6);
  const top = cloth(look.top);
  const bottom = cloth(look.bottom);
  const shoes = cloth(look.shoes ?? 0x1a1a1a, 0.5);

  const pelvis = new THREE.Group();
  pelvis.position.y = 0.94;
  root.add(pelvis);
  const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.1, 4, 10).rotateZ(Math.PI / 2), bottom);
  hips.scale.set(1, 1, 0.8);
  hips.castShadow = true;
  pelvis.add(hips);

  const spine = new THREE.Group();
  spine.position.y = 0.05;
  pelvis.add(spine);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.26, 6, 14), top);
  torso.position.y = 0.26;
  torso.scale.set(1.18, 1, 0.72);
  torso.castShadow = true;
  spine.add(torso);
  if (look.vest) {
    const vest = new THREE.Mesh(new THREE.CapsuleGeometry(0.155, 0.22, 6, 14), standard({ color: 0xc6ff2e, roughness: 0.5, emissive: 0x2a3a00 }));
    vest.position.y = 0.25;
    vest.scale.set(1.2, 1, 0.76);
    spine.add(vest);
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.035, 18, 1, true), standard({ color: 0xdfe3e6, metalness: 0.6, roughness: 0.25, side: THREE.DoubleSide }));
    stripe.position.y = 0.2;
    stripe.scale.set(0.95, 1, 0.6);
    spine.add(stripe);
  }
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 10), skin);
  neck.position.y = 0.5;
  spine.add(neck);
  const head = new THREE.Group();
  head.position.y = 0.6;
  spine.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 18, 14), skin);
  skull.scale.set(0.88, 1.12, 1);
  skull.position.y = 0.04;
  skull.castShadow = true;
  head.add(skull);
  // Nose and ears for a readable face silhouette.
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), skin);
  nose.position.set(0, 0.03, 0.098);
  head.add(nose);
  for (const x of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), skin);
    ear.scale.set(0.5, 1, 0.8);
    ear.position.set(x * 0.088, 0.04, 0);
    head.add(ear);
  }
  if (look.helmet !== undefined) {
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), physical({ color: look.helmet, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 }));
    helmet.position.y = 0.05;
    helmet.scale.set(0.95, 1.05, 1.08);
    helmet.castShadow = true;
    head.add(helmet);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.138, 18, 10, -Math.PI * 0.32, Math.PI * 0.64, Math.PI * 0.32, Math.PI * 0.26), MAT.glass);
    visor.position.y = 0.05;
    visor.scale.set(0.95, 1.05, 1.08);
    head.add(visor);
  } else {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.104, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), cloth(look.hair ?? 0x161210, 0.95));
    hair.position.y = 0.05;
    hair.scale.set(0.9, 1.1, 1.04);
    head.add(hair);
  }

  const shoulder: Person['shoulder'] = [new THREE.Group(), new THREE.Group()];
  const elbow: Person['elbow'] = [new THREE.Group(), new THREE.Group()];
  const hip: Person['hip'] = [new THREE.Group(), new THREE.Group()];
  const knee: Person['knee'] = [new THREE.Group(), new THREE.Group()];
  [-1, 1].forEach((x, i) => {
    shoulder[i].position.set(x * 0.2, 0.42, 0);
    spine.add(shoulder[i]);
    shoulder[i].add(limb(0.048, 0.2, top));
    elbow[i].position.y = -0.29;
    shoulder[i].add(elbow[i]);
    elbow[i].add(limb(0.04, 0.19, skin));
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), skin);
    hand.scale.set(0.7, 1.1, 0.9);
    hand.position.y = -0.3;
    elbow[i].add(hand);

    hip[i].position.set(x * 0.09, -0.02, 0);
    pelvis.add(hip[i]);
    hip[i].add(limb(0.068, 0.3, bottom));
    knee[i].position.y = -0.43;
    hip[i].add(knee[i]);
    knee[i].add(limb(0.056, 0.32, bottom));
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.14, 4, 8).rotateX(Math.PI / 2), shoes);
    shoe.position.set(0, -0.47, 0.05);
    shoe.scale.set(1.05, 0.75, 1);
    shoe.castShadow = true;
    knee[i].add(shoe);
  });

  const person: Person = {
    root, spine, head, shoulder, elbow, hip, knee,
    pose(kind) {
      for (const j of [...shoulder, ...elbow, ...hip, ...knee, spine, head]) j.rotation.set(0, 0, 0);
      pelvis.position.y = 0.94;
      if (kind === 'stand') {
        shoulder[0].rotation.z = -0.08;
        shoulder[1].rotation.z = 0.08;
        elbow[0].rotation.x = elbow[1].rotation.x = -0.15;
        return;
      }
      pelvis.position.y = 0;
      if (kind === 'sit') {
        hip[0].rotation.x = hip[1].rotation.x = -1.5;
        knee[0].rotation.x = knee[1].rotation.x = 1.45;
        hip[0].rotation.z = -0.06;
        hip[1].rotation.z = 0.06;
        shoulder[0].rotation.x = shoulder[1].rotation.x = -0.75;
        elbow[0].rotation.x = elbow[1].rotation.x = -0.55;
        spine.rotation.x = -0.08;
      } else {
        // Astride a motorbike: knees out, feet back on the pegs, leaning into the bars.
        hip[0].rotation.set(-1.15, 0, -0.22);
        hip[1].rotation.set(-1.15, 0, 0.22);
        knee[0].rotation.x = knee[1].rotation.x = 1.75;
        spine.rotation.x = 0.28;
        head.rotation.x = -0.25;
        shoulder[0].rotation.set(-1.05, 0, -0.25);
        shoulder[1].rotation.set(-1.05, 0, 0.25);
        elbow[0].rotation.x = elbow[1].rotation.x = -0.45;
      }
    },
    walk(phase, amount) {
      const s = Math.sin(phase) * amount;
      hip[0].rotation.x = s * 0.5;
      hip[1].rotation.x = -s * 0.5;
      knee[0].rotation.x = Math.max(0, -Math.cos(phase)) * 0.7 * amount;
      knee[1].rotation.x = Math.max(0, Math.cos(phase)) * 0.7 * amount;
      shoulder[0].rotation.x = -s * 0.4;
      shoulder[1].rotation.x = s * 0.4;
      pelvis.position.y = 0.94 + Math.abs(Math.cos(phase)) * 0.025 * amount;
    },
  };
  person.pose('stand');
  return person;
}

// ---------- Crowd geometry (instanced) ----------

/**
 * Geometry for instanced pedestrians, split so legs and arms can swing.
 * Vertex colours darken the hair and shoes, so one instance colour tints the rest.
 */
export function crowdGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry; arm: THREE.BufferGeometry; leg: THREE.BufferGeometry; shin: THREE.BufferGeometry } {
  const tint = (g: THREE.BufferGeometry, c: number) => {
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3).fill(c);
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  };
  const prep = (g: THREE.BufferGeometry, m: THREE.Matrix4, c = 1) => tint(g.toNonIndexed().applyMatrix4(m), c);

  // Body: hips and torso. Origin at the hip joint height (0.92 m).
  const body = mergeGeometries([
    prep(new THREE.CapsuleGeometry(0.15, 0.26, 4, 10), new THREE.Matrix4().compose(v3(0, 0.31, 0), new THREE.Quaternion(), v3(1.18, 1, 0.72))),
    prep(new THREE.CapsuleGeometry(0.12, 0.1, 4, 8).rotateZ(Math.PI / 2), new THREE.Matrix4().compose(v3(0, 0.02, 0), new THREE.Quaternion(), v3(1, 1, 0.8)), 0.55),
  ])!;
  // Head with neck and dark hair. Origin at the neck base.
  const head = mergeGeometries([
    prep(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 8), compose(0, 0.05, 0)),
    prep(new THREE.SphereGeometry(0.1, 14, 10), new THREE.Matrix4().compose(v3(0, 0.19, 0), new THREE.Quaternion(), v3(0.88, 1.12, 1))),
    prep(new THREE.SphereGeometry(0.104, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), new THREE.Matrix4().compose(v3(0, 0.2, -0.005), new THREE.Quaternion(), v3(0.9, 1.1, 1.04)), 0.12),
  ])!;
  // Arm hanging from the shoulder.
  const arm = mergeGeometries([
    prep(new THREE.CapsuleGeometry(0.048, 0.24, 4, 8), compose(0, -0.16, 0)),
    prep(new THREE.CapsuleGeometry(0.04, 0.22, 4, 8), compose(0, -0.45, 0.02)),
    prep(new THREE.SphereGeometry(0.045, 8, 6), compose(0, -0.62, 0.02), 0.8),
  ])!;
  // Thigh from the hip to the knee (0.44 m down); the shin and shoe hang from the knee so it can bend.
  const leg = prep(new THREE.CapsuleGeometry(0.07, 0.34, 4, 10), compose(0, -0.22, 0));
  const shin = mergeGeometries([
    prep(new THREE.CapsuleGeometry(0.056, 0.34, 4, 10), compose(0, -0.2, 0)),
    prep(new THREE.CapsuleGeometry(0.046, 0.15, 4, 8).rotateX(Math.PI / 2), new THREE.Matrix4().compose(v3(0, -0.45, 0.05), new THREE.Quaternion(), v3(1.05, 0.75, 1)), 0.1),
  ])!;
  return { body, head, arm, leg, shin };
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
