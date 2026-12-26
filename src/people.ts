import * as THREE from 'three';
import { makeRng } from './logic';
import { MAT } from './models';
import { join, loft, ring, smoothNormals, tint } from './surface';

/*
 * People with natural proportions: sculpted heads, shaped torsos, hands with
 * fingers and clothes with folds. The street crowd uses the same shapes with
 * fewer polygons, split into instanced parts.
 */

export interface Look {
  skin: number;
  top: number;
  bottom: number;
  shoes?: number;
  hair?: number;
  helmet?: number;
  vest?: boolean;
  sleeves?: 'short' | 'long';
  grip?: boolean; // hands closed round a handlebar or wheel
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
}

// ---------- Shapes ----------

const smooth = THREE.MathUtils.smoothstep;
const bump = (v: number, at: number, width: number) => Math.exp(-(((v - at) / width) ** 2));

/** The face and skull: a point on the head for a direction from its centre. */
function skullPoint(d: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const down = Math.max(0, -d.y);
  const front = Math.max(0, d.z);
  const x = Math.sign(d.x) * Math.abs(d.x) ** 0.9 * 0.079 * (1 - 0.3 * smooth(down, 0.25, 1));
  const y = Math.sign(d.y) * Math.abs(d.y) ** (d.y > 0 ? 0.86 : 1) * 0.115;
  let z = d.z * (d.z > 0 ? 0.09 : 0.102);
  if (d.z < 0) z *= 1 - 0.5 * smooth(down, 0.15, 0.85); // nape
  z += 0.022 * smooth(down, 0.35, 0.85); // jaw sits forward
  if (front > 0.2) {
    const ax = Math.abs(x);
    const nose = y > -0.024 ? smooth(0.03 - y, 0, 0.052) : 1 - smooth(-0.024 - y, 0, 0.012);
    z += 0.024 * nose * Math.exp(-((x / (0.009 + 0.009 * smooth(-y, -0.005, 0.024))) ** 2));
    z -= 0.009 * bump(ax, 0.031, 0.015) * bump(y, 0.012, 0.012); // eye sockets
    z += 0.005 * bump(y, 0.034, 0.01) * bump(ax, 0.028, 0.028); // brow
    z += 0.004 * bump(ax, 0.045, 0.018) * bump(y, -0.016, 0.018); // cheekbones
    z += 0.01 * bump(ax, 0, 0.022) * (bump(y, -0.045, 0.0055) + bump(y, -0.058, 0.0065)); // lips
    z += 0.006 * bump(ax, 0, 0.02) * bump(y, -0.088, 0.014); // chin
  }
  return out.set(x, y, z);
}

/** Head with face, ears, eyes and close-cropped hair, coloured per vertex. Centre at the origin. */
function headGeometry(skin: THREE.Color, hair: THREE.Color, detail: 'high' | 'low'): THREE.BufferGeometry {
  const [W, H] = detail === 'high' ? [56, 44] : [22, 18];
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const d = new THREE.Vector3();
  const p = new THREE.Vector3();
  const c = new THREE.Color();
  const lips = skin.clone().multiply(new THREE.Color(0.8, 0.55, 0.55));
  for (let i = 0; i <= H; i++) {
    const v = (i / H) * Math.PI;
    for (let j = 0; j <= W; j++) {
      // Longitude from the back, packed more tightly over the face.
      const u = ((j % W) / W) * Math.PI * 2;
      const a = u + 0.45 * Math.sin(u) * (detail === 'high' ? 1 : 0.6);
      d.set(-Math.sin(a) * Math.sin(v), Math.cos(v), -Math.cos(a) * Math.sin(v));
      skullPoint(d, p);
      const ax = Math.abs(p.x);
      // Hairline: high on the forehead, down past the temples, low at the nape.
      const line = p.z > 0.03 ? 0.066 - 0.012 * smooth(ax, 0.03, 0.06) : THREE.MathUtils.lerp(-0.05, 0.05, smooth(p.z, -0.045, 0.03));
      const h = smooth(p.y, line - 0.004, line + 0.006);
      p.addScaledVector(d, 0.005 * h);
      c.copy(skin);
      if (p.z > 0.04) {
        c.lerp(lips, 0.85 * bump(ax, 0, 0.02) * Math.max(bump(p.y, -0.045, 0.006), bump(p.y, -0.057, 0.007)));
        c.multiplyScalar(1 - 0.35 * bump(ax, 0.031, 0.015) * bump(p.y, 0.012, 0.01));
        c.lerp(hair, 0.85 * bump(ax, 0.031, 0.014) * bump(p.y, 0.034, 0.0045)); // eyebrows
        c.multiplyScalar(1 - 0.5 * bump(p.y, -0.0515, 0.002) * (ax < 0.022 ? 1 : 0)); // mouth line
      }
      c.lerp(hair, h);
      pos.push(p.x, p.y, p.z);
      uv.push(j / W, 1 - i / H);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) {
    const a = i * (W + 1) + j;
    idx.push(a, a + W + 1, a + 1, a + 1, a + W + 1, a + W + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  smoothNormals(g);
  const parts = [g];
  for (const s of [-1, 1]) {
    parts.push(tint(new THREE.SphereGeometry(1, detail === 'high' ? 12 : 6, detail === 'high' ? 10 : 5).scale(0.009, 0.029, 0.018).rotateY(s * 0.35).rotateX(-0.12).translate(s * 0.079, 0, -0.008), skin.r * 0.92, skin.g * 0.9, skin.b * 0.9));
    if (detail === 'low') continue;
    const at = skullPoint(new THREE.Vector3(s * 0.405, 0.1, 0.91).normalize(), new THREE.Vector3());
    const ball = (r: number, dz: number, sx: number, sy: number) => new THREE.SphereGeometry(r, 14, 10).scale(sx, sy, 1).translate(at.x, at.y, at.z - 0.0065 + dz);
    parts.push(tint(ball(0.0115, 0, 1.15, 0.72), 0.62, 0.58, 0.54));
    parts.push(tint(ball(0.0058, 0.0068, 1, 0.95), 0.025, 0.014, 0.01));
    // Upper eyelid, so the eyes look relaxed and not staring.
    parts.push(tint(new THREE.SphereGeometry(0.0126, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.4).scale(1.2, 0.8, 1).rotateX(0.2).translate(at.x, at.y + 0.0005, at.z - 0.0062), skin.r * 0.8, skin.g * 0.78, skin.b * 0.78));
  }
  return join(parts);
}

/** Shirt or jacket from the hem (over the hips) to the collar. y = 0 is the base of the spine. */
const torso = (seg: number, sub: number, grow = 0) => loft([
  ring(-0.13, 0.176 + grow, 0.112 + grow, 0.122 + grow, 0, 2.5),
  ring(-0.03, 0.169 + grow, 0.108 + grow, 0.118 + grow, 0, 2.4),
  ring(0.09, 0.15 + grow, 0.1 + grow, 0.09 + grow, 0, 2.3),
  ring(0.2, 0.158 + grow, 0.107 + grow, 0.1 + grow, 0, 2.4),
  ring(0.31, 0.176 + grow, 0.11 + grow, 0.112 + grow, 0, 2.4),
  ring(0.385, 0.194 + grow, 0.094 + grow, 0.112 + grow, -0.004, 2.2),
  ring(0.435, 0.178 + grow, 0.072 + grow, 0.092 + grow, -0.008, 2),
  ring(0.468, 0.122 + grow, 0.058 + grow, 0.077 + grow, -0.01),
  ring(0.5, 0.066 + grow, 0.052 + grow, 0.058 + grow, -0.008),
], seg, sub, 0.012);

const neck = (seg: number) => loft([ring(0.45, 0.062, 0.05, 0.056, -0.012), ring(0.52, 0.052, 0.048, 0.052, -0.008), ring(0.59, 0.052, 0.052, 0.055, -0.004)], seg, 2);

const hips = (seg: number, sub: number) => loft([
  ring(-0.13, 0.07, 0.06, 0.07), ring(-0.09, 0.14, 0.09, 0.105), ring(-0.02, 0.153, 0.097, 0.112), ring(0.08, 0.142, 0.094, 0.092), ring(0.12, 0.138, 0.09, 0.086),
], seg, sub);

const sleeve = (kind: 'short' | 'long', seg: number, sub: number) => loft([
  ring(0.034, 0.01, 0.014, 0.014, 0, 2, -0.008), ring(0.024, 0.032, 0.036, 0.036, 0, 2, -0.004), ring(-0.02, 0.05, 0.056), ring(-0.09, 0.053, 0.057),
  ...(kind === 'short' ? [ring(-0.16, 0.058, 0.06), ring(-0.19, 0.06, 0.062), ring(-0.188, 0.045, 0.046)] : [ring(-0.18, 0.052, 0.053), ring(-0.28, 0.047, 0.049), ring(-0.315, 0.03, 0.03)]),
], seg, sub, 0.03);

const upperArm = (seg: number, sub: number) => loft([ring(0, 0.04), ring(-0.1, 0.045, 0.049), ring(-0.2, 0.041, 0.043), ring(-0.29, 0.038, 0.037, 0.041), ring(-0.32, 0.02)], seg, sub);

const forearm = (seg: number, sub: number) => loft([ring(0.03, 0.02), ring(0, 0.038, 0.037, 0.04), ring(-0.07, 0.042, 0.041), ring(-0.16, 0.034, 0.032), ring(-0.225, 0.028, 0.02), ring(-0.255, 0.022, 0.012)], seg, sub);
const cuff = (seg: number, sub: number) => loft([ring(0.035, 0.03), ring(0, 0.047, 0.047, 0.05), ring(-0.08, 0.05, 0.049), ring(-0.18, 0.043, 0.042), ring(-0.235, 0.039, 0.034), ring(-0.232, 0.028, 0.022)], seg, sub, 0.03);

/** Hand hanging from the wrist: palm toward -z, thumb on the `side` away from the body. */
function hand(side: number, grip: boolean, seg: number): THREE.BufferGeometry {
  const parts = [loft([ring(-0.2, 0.022, 0.014), ring(-0.235, 0.0275, 0.0185), ring(-0.275, 0.037, 0.0155), ring(-0.32, 0.041, 0.013), ring(-0.337, 0.038, 0.01)], seg, 2)];
  const curl = grip ? 1.25 : 0.32;
  const finger = (x: number, y: number, len: number, r: number, bend: number, splay: number) => {
    const a = new THREE.CapsuleGeometry(r, len, 2, 6).translate(0, -len / 2, 0);
    const b = new THREE.CapsuleGeometry(r * 0.9, len * 0.85, 2, 6).translate(0, -len * 0.42, 0).rotateX(bend).applyMatrix4(new THREE.Matrix4().makeTranslation(0, -len, 0));
    for (const g of [a, b]) parts.push(g.rotateX(bend * 0.75).rotateZ(splay).translate(x, y, 0));
  };
  [0.041, 0.047, 0.044, 0.034].forEach((len, i) => finger(side * (-0.029 + i * 0.0195), -0.332, len, 0.0088, curl, 0));
  finger(-side * 0.034, -0.275, 0.036, 0.0105, grip ? 0.9 : 0.25, -side * 0.55);
  const g = join(parts);
  return grip ? g : g.rotateY(side * Math.PI / 2);
}

const thigh = (seg: number, sub: number) => loft([ring(0.07, 0.05, 0.06, 0.07), ring(0.04, 0.078, 0.086, 0.1), ring(-0.06, 0.084, 0.09, 0.1), ring(-0.2, 0.075, 0.082, 0.08), ring(-0.34, 0.066, 0.069, 0.066), ring(-0.43, 0.062, 0.066, 0.06), ring(-0.475, 0.035, 0.04, 0.03)], seg, sub, 0.014);
const shin = (seg: number, sub: number) => loft([ring(0.045, 0.035, 0.04, 0.03), ring(0, 0.062, 0.064, 0.06), ring(-0.11, 0.06, 0.055, 0.072), ring(-0.25, 0.054, 0.05, 0.064), ring(-0.37, 0.053, 0.053, 0.06), ring(-0.425, 0.056, 0.06, 0.062), ring(-0.42, 0.04, 0.04)], seg, sub, 0.03);

/** Lace-up shoe: upper and sole, below the ankle joint of the shin. */
function shoe(seg: number, sub: number): { upper: THREE.BufferGeometry; sole: THREE.BufferGeometry } {
  // Lofted heel to toe, then laid flat: front depth becomes the sole side, back depth the instep.
  const lay = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2).translate(0, -0.45, 0);
  const upper = lay(loft([ring(-0.078, 0.014, 0.02, 0.03), ring(-0.066, 0.034, 0.026, 0.055), ring(-0.01, 0.038, 0.026, 0.066), ring(0.05, 0.043, 0.026, 0.046), ring(0.11, 0.049, 0.026, 0.026), ring(0.155, 0.042, 0.026, 0.014), ring(0.178, 0.018, 0.022, 0.002)], seg, sub));
  const sole = lay(loft([ring(-0.084, 0.018, 0.04, -0.02), ring(-0.07, 0.038, 0.04, -0.02), ring(0, 0.041, 0.04, -0.02), ring(0.1, 0.053, 0.04, -0.02), ring(0.155, 0.046, 0.04, -0.02), ring(0.186, 0.02, 0.04, -0.02)].map((r) => ({ ...r, z: 0.03, f: 0.01, b: 0.01, p: 3 })), seg, sub));
  return { upper, sole };
}

// ---------- Materials ----------

let foldMap: THREE.CanvasTexture | null = null;
/** Soft creases, used as a bump map on clothes. */
function folds(): THREE.CanvasTexture {
  if (foldMap) return foldMap;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 256, 256);
  const r = makeRng(41);
  g.filter = 'blur(3px)';
  for (let k = 0; k < 90; k++) {
    const x = r() * 256;
    const y = r() * 256;
    const a = (r() - 0.5) * 1.3;
    const len = 18 + r() * 60;
    for (const [shade, off] of [['rgba(255,255,255,0.3)', 0], ['rgba(0,0,0,0.3)', 5]] as const) {
      g.strokeStyle = shade;
      g.lineWidth = 3 + r() * 4;
      g.beginPath();
      g.moveTo(x, y + off);
      g.quadraticCurveTo(x + Math.cos(a) * len * 0.5, y + off + Math.sin(a) * len * 0.5 + (r() - 0.5) * 14, x + Math.cos(a) * len, y + off + Math.sin(a) * len);
      g.stroke();
    }
  }
  foldMap = new THREE.CanvasTexture(c);
  foldMap.wrapS = foldMap.wrapT = THREE.RepeatWrapping;
  return foldMap;
}

const fabrics = new Map<string, THREE.MeshStandardMaterial>();
function cloth(colour: number, rough = 0.88, creased = true): THREE.MeshStandardMaterial {
  const key = `${colour}:${rough}:${creased}`;
  let m = fabrics.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: colour, roughness: rough, ...(creased ? { bumpMap: folds(), bumpScale: 2.5 } : {}) });
    fabrics.set(key, m);
  }
  return m;
}

let vestMaterial: THREE.MeshStandardMaterial | null = null;
/** High-visibility vest with silver tape, a zip and the stage name on the back. */
function vestMat(): THREE.MeshStandardMaterial {
  if (vestMaterial) return vestMaterial;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b9e61c';
  g.fillRect(0, 0, 1024, 512);
  // u runs from the middle of the back, round the front (0.5) and back again.
  g.fillStyle = '#c9ced2';
  for (const y of [330, 420]) g.fillRect(0, y, 1024, 34);
  for (const x of [120, 392, 600, 872]) g.fillRect(x, 0, 32, 330);
  g.fillStyle = '#23262a';
  g.fillRect(508, 0, 8, 512);
  g.fillRect(0, 498, 1024, 14);
  g.font = '900 62px Arial, sans-serif';
  g.textAlign = 'center';
  for (const x of [0, 1024]) {
    g.fillText('BODA', x, 232);
    g.fillText('047', x, 300);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  vestMaterial = new THREE.MeshStandardMaterial({ map: t, roughness: 0.62, bumpMap: folds(), bumpScale: 2 });
  return vestMaterial;
}

// ---------- A person ----------

const cache = new Map<string, THREE.BufferGeometry>();
function shared(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = make()));
  return g;
}

const skinMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.56, sheen: 0.25, sheenRoughness: 0.5, sheenColor: new THREE.Color(0x8a5a40) });

/** A person about 1.75 m tall with jointed limbs. Origin between the feet; faces +z. */
export function buildPerson(look: Look): Person {
  const root = new THREE.Group();
  const skinColour = new THREE.Color(look.skin);
  const skin = cloth(look.skin, 0.58, false);
  const top = cloth(look.top);
  const bottom = cloth(look.bottom, 0.92);
  const sleeves = look.sleeves ?? (look.vest ? 'long' : 'short');
  const put = (parent: THREE.Object3D, key: string, make: () => THREE.BufferGeometry, m: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(shared(key, make), m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const pelvis = new THREE.Group();
  root.add(pelvis);
  put(pelvis, 'hips', () => hips(24, 3), bottom);
  const spine = new THREE.Group();
  spine.position.y = 0.05;
  pelvis.add(spine);
  put(spine, 'torso', () => torso(36, 5), top);
  if (look.vest) {
    // The vest stops short of the shirt's hem and collar.
    put(spine, 'vest', () => loft([
      ring(-0.05, 0.18, 0.118, 0.128, 0, 2.4), ring(0.09, 0.16, 0.112, 0.103, 0, 2.3), ring(0.2, 0.17, 0.118, 0.112, 0, 2.4),
      ring(0.31, 0.187, 0.121, 0.123, 0, 2.4), ring(0.385, 0.199, 0.104, 0.121, -0.004, 2.2), ring(0.437, 0.176, 0.08, 0.1, -0.008, 2), ring(0.472, 0.122, 0.064, 0.083, -0.01),
    ], 36, 4, 0.01, true), vestMat());
  } else {
    put(spine, 'collar', () => new THREE.TorusGeometry(0.063, 0.007, 8, 28).rotateX(Math.PI / 2).scale(1, 1, 0.9).translate(0, 0.499, -0.009), top);
  }
  put(spine, 'neck', () => neck(18), skin);
  const head = new THREE.Group();
  head.position.y = 0.58;
  spine.add(head);
  const hairColour = new THREE.Color(look.hair ?? 0x0d0b0a);
  put(head, `head:${look.skin}:${look.hair}`, () => headGeometry(skinColour, hairColour, 'high').translate(0, 0.045, 0), skinMat);
  if (look.helmet !== undefined) {
    // Open-face helmet: painted shell, rubber edge, peak, clear visor and chin strap.
    const shell = new THREE.MeshPhysicalMaterial({ color: look.helmet, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide });
    put(head, 'helmet', () => {
      const g = new THREE.SphereGeometry(1, 40, 28, 0, Math.PI * 2, 0, Math.PI * 0.72);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i);
        const front = smooth(z, 0.05, 0.5);
        const y = Math.max(p.getY(i), THREE.MathUtils.lerp(-0.62, 0.3, front)); // face opening
        p.setXYZ(i, p.getX(i) * 0.119, y * 0.135 + 0.055, z * 0.142 - 0.006);
      }
      return smoothNormals(g);
    }, shell);
    put(head, 'peak', () => new THREE.CylinderGeometry(0.122, 0.13, 0.008, 28, 1, false, -0.85, 1.7).scale(1, 1, 1.35).rotateX(0.16).translate(0, 0.106, 0.0), MAT.trim);
    put(head, 'visor', () => new THREE.SphereGeometry(0.146, 28, 10, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.36, Math.PI * 0.25).scale(0.84, 0.95, 1.02).translate(0, 0.045, 0), MAT.clearGlass);
    put(head, 'strap', () => new THREE.TorusGeometry(0.083, 0.006, 6, 24, Math.PI).rotateZ(Math.PI).scale(1, 1.1, 1.4).translate(0, 0.02, 0.02), MAT.trim);
  }

  const shoulder: Person['shoulder'] = [new THREE.Group(), new THREE.Group()];
  const elbow: Person['elbow'] = [new THREE.Group(), new THREE.Group()];
  const hip: Person['hip'] = [new THREE.Group(), new THREE.Group()];
  const knee: Person['knee'] = [new THREE.Group(), new THREE.Group()];
  const shoes = cloth(look.shoes ?? 0x1b1b1d, 0.5, false);
  const soles = cloth(look.vest ? 0x222222 : 0xcfcac0, 0.8, false);
  [-1, 1].forEach((x, i) => {
    shoulder[i].position.set(x * 0.182, 0.4, -0.004);
    spine.add(shoulder[i]);
    put(shoulder[i], `sleeve:${sleeves}`, () => sleeve(sleeves, 20, 4), top);
    if (sleeves === 'short') put(shoulder[i], 'upperArm', () => upperArm(16, 3), skin);
    elbow[i].position.y = -0.29;
    shoulder[i].add(elbow[i]);
    if (sleeves === 'long') put(elbow[i], 'cuff', () => cuff(18, 4), top);
    else put(elbow[i], 'forearm', () => forearm(16, 3), skin);
    put(elbow[i], `hand:${x}:${!!look.grip}`, () => hand(x, !!look.grip, 14), look.vest ? cloth(0x17181a, 0.7, false) : skin);

    hip[i].position.set(x * 0.083, -0.02, 0);
    pelvis.add(hip[i]);
    put(hip[i], 'thigh', () => thigh(22, 4), bottom);
    knee[i].position.y = -0.43;
    hip[i].add(knee[i]);
    put(knee[i], 'shin', () => shin(20, 4), bottom);
    put(knee[i], 'shoe', () => shoe(20, 4).upper, shoes);
    put(knee[i], 'sole', () => shoe(20, 4).sole, soles);
  });

  const person: Person = {
    root, spine, head, shoulder, elbow, hip, knee,
    pose(kind) {
      for (const j of [...shoulder, ...elbow, ...hip, ...knee, spine, head]) j.rotation.set(0, 0, 0);
      pelvis.position.y = 0.94;
      if (kind === 'stand') {
        shoulder[0].rotation.z = -0.1;
        shoulder[1].rotation.z = 0.1;
        elbow[0].rotation.x = elbow[1].rotation.x = -0.2;
        return;
      }
      pelvis.position.y = 0;
      if (kind === 'sit') {
        hip[0].rotation.set(-1.45, 0, -0.08);
        hip[1].rotation.set(-1.45, 0, 0.08);
        knee[0].rotation.x = knee[1].rotation.x = 0.6; // legs out into the footwell
        shoulder[0].rotation.set(-0.75, 0, -0.06);
        shoulder[1].rotation.set(-0.75, 0, 0.06);
        elbow[0].rotation.x = elbow[1].rotation.x = -0.6;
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
  };
  person.pose('stand');
  return person;
}

/** Bend an arm so the wrist reaches a point given in the spine's space, elbow out and down. */
export function reach(p: Person, side: 0 | 1, target: THREE.Vector3): void {
  const upper = 0.29;
  const lower = 0.3;
  const from = p.shoulder[side].position;
  const to = target.clone().sub(from);
  const d = Math.min(to.length(), upper + lower - 0.004);
  const bend = Math.PI - Math.acos(THREE.MathUtils.clamp((upper * upper + lower * lower - d * d) / (2 * upper * lower), -1, 1));
  p.elbow[side].rotation.set(-bend, 0, 0);
  // Where the wrist sits for a straight-down shoulder, and the turn that carries it to the target.
  const wrist = new THREE.Vector3(0, -upper - lower * Math.cos(bend), lower * Math.sin(bend)).normalize();
  p.shoulder[side].quaternion.setFromUnitVectors(wrist, to.normalize());
  const out = new THREE.Quaternion().setFromAxisAngle(to, (side === 0 ? -1 : 1) * 0.35);
  p.shoulder[side].quaternion.premultiply(out);
}

// ---------- Crowd geometry (instanced) ----------

export interface CrowdGeometry {
  torso: THREE.BufferGeometry;
  hips: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  hair: THREE.BufferGeometry; // tied-back hair
  sleeve: THREE.BufferGeometry;
  arm: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
  shin: THREE.BufferGeometry;
  shoe: THREE.BufferGeometry;
  skirt: THREE.BufferGeometry;
}

/** Low-polygon parts for pedestrians. Each part takes one instance colour. */
export function crowdGeometry(): CrowdGeometry {
  const white = new THREE.Color(1, 1, 1);
  const dark = new THREE.Color(0.06, 0.055, 0.055);
  const one = (g: THREE.BufferGeometry) => tint(g, 1);
  const s = shoe(8, 1);
  return {
    torso: one(torso(12, 1).translate(0, 0.05, 0)),
    hips: one(hips(10, 1).translate(0, 0.02, 0)),
    head: join([tint(neck(8).translate(0, -0.45, 0), 0.9).toNonIndexed(), headGeometry(white, dark, 'low').translate(0, 0.175, 0)]),
    hair: one(new THREE.SphereGeometry(0.055, 10, 8).scale(1, 0.95, 0.9).translate(0, 0.23, -0.115)),
    sleeve: one(sleeve('short', 8, 1)),
    arm: one(join([upperArm(8, 1), forearm(8, 1).rotateX(-0.28).translate(0, -0.29, 0), new THREE.SphereGeometry(1, 7, 6).scale(0.02, 0.055, 0.036).translate(0, -0.29, 0).rotateX(-0.28).translate(0, -0.29, 0)])),
    leg: one(thigh(9, 1)),
    shin: one(shin(9, 1)),
    shoe: join([tint(s.upper, 1), tint(s.sole, 1.6)]),
    skirt: one(loft([ring(0.12, 0.142, 0.096, 0.094), ring(0, 0.162, 0.115, 0.125), ring(-0.25, 0.178, 0.15, 0.155), ring(-0.52, 0.2, 0.19, 0.19)], 14, 1, 0.03, true)),
  };
}
