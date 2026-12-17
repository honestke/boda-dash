import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { makeRng, type Vec2 } from './logic';
import { type World, pointInPolygon } from './world';

// ---------- Procedural textures ----------

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function speckle(g: CanvasRenderingContext2D, s: number, base: string, dots: [string, number][], seed: number): void {
  const r = makeRng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, s, s);
  for (const [colour, count] of dots) {
    g.fillStyle = colour;
    for (let i = 0; i < count; i++) {
      const size = 1 + r() * 2.5;
      g.globalAlpha = 0.25 + r() * 0.5;
      g.fillRect(r() * s, r() * s, size, size);
    }
  }
  g.globalAlpha = 1;
}

const FLOOR = 3.3; // metres per storey
const BAY = 3.4; // metres per window bay
const TILES = 8; // window bays across the texture

function windowTextures(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const px = 32;
  const size = TILES * px;
  const rng = makeRng(5);
  const lit: boolean[] = Array.from({ length: TILES * TILES }, () => rng() < 0.42);
  const warm = ['#ffd28a', '#ffe7b0', '#ffb86b', '#fff3d6', '#bfe0ff'];
  const map = canvasTexture(size, (g) => {
    speckle(g, size, '#ffffff', [['#d9d2c4', 500], ['#bfb6a6', 200]], 11);
    for (let i = 0; i < TILES; i++) {
      for (let j = 0; j < TILES; j++) {
        const x = i * px;
        const y = j * px;
        g.fillStyle = '#c9c0b0';
        g.fillRect(x + 5, y + 6, 22, 18); // frame
        const grad = g.createLinearGradient(0, y + 7, 0, y + 23);
        grad.addColorStop(0, '#6d8aa3');
        grad.addColorStop(1, '#2c3a49');
        g.fillStyle = grad;
        g.fillRect(x + 7, y + 8, 18, 14);
        g.fillStyle = 'rgba(255,255,255,0.25)';
        g.fillRect(x + 15, y + 8, 1, 14); // mullion
        g.fillStyle = '#a89f90';
        g.fillRect(x + 4, y + 24, 24, 3); // sill
      }
    }
  });
  const glow = canvasTexture(size, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < TILES; i++) {
      for (let j = 0; j < TILES; j++) {
        if (!lit[i * TILES + j]) continue;
        g.fillStyle = warm[(i * 7 + j * 3) % warm.length];
        g.fillRect(i * px + 7, j * px + 8, 18, 14);
      }
    }
  });
  map.repeat.set(1 / (BAY * TILES), 1 / (FLOOR * TILES));
  glow.repeat.copy(map.repeat);
  return { map, glow };
}

function curtainTextures(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const size = 256;
  const cols = 16;
  const rows = 16;
  const rng = makeRng(9);
  const map = canvasTexture(size, (g) => {
    g.fillStyle = '#d7e3ee';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const shade = 70 + Math.floor(rng() * 40);
        g.fillStyle = `rgb(${shade - 20},${shade + 10},${shade + 40})`;
        g.fillRect((i * size) / cols + 1, (j * size) / rows + 2, size / cols - 2, size / rows - 4);
      }
    }
  });
  const glow = canvasTexture(size, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        if (rng() > 0.35) continue;
        g.fillStyle = rng() < 0.7 ? '#fff1d0' : '#cfe6ff';
        g.fillRect((i * size) / cols + 1, (j * size) / rows + 2, size / cols - 2, size / rows - 4);
      }
    }
  });
  map.repeat.set(1 / (1.6 * cols), 1 / (FLOOR * rows));
  glow.repeat.copy(map.repeat);
  return { map, glow };
}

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

// ---------- City ----------

export interface CityView {
  group: THREE.Group;
  setNight(night: number): void;
}

const WALLS = ['#e9dfcc', '#d8cbb2', '#c9c3b6', '#efe6d2', '#d9b48f', '#c98f6b', '#e4d6a8', '#bfc5c2', '#f2efe8', '#cdbfa6'];
const ROOFS = ['#6e6a63', '#7d776c', '#5c5a55', '#8a8173', '#9a5a43'];
const GLASS = ['#7fa3c2', '#6f8fa8', '#8fb3c9', '#5f7f98', '#9ab5c6'];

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

export function buildCity(world: World, quality: 'high' | 'low'): CityView {
  const group = new THREE.Group();
  const rng = makeRng(42);
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ) + 1200;

  // Ground: red soil with patchy grass.
  const groundTex = canvasTexture(256, (g, s) => speckle(g, s, '#8f7b55', [['#6f8a45', 1400], ['#a4734a', 900], ['#5f7a3a', 600]], 3));
  groundTex.repeat.set(span / 24, span / 24);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, 0, cz);
  ground.receiveShadow = true;
  group.add(ground);

  // Parks.
  const grassTex = canvasTexture(256, (g, s) => speckle(g, s, '#5d8a3c', [['#4c7a30', 1600], ['#7aa04e', 900], ['#8f9a55', 200]], 4));
  grassTex.repeat.set(1 / 12, 1 / 12);
  const parkMb = new MeshBuilder();
  for (const park of world.parks) {
    const contour = park.map((p) => new THREE.Vector2(p.x, p.z));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const base = parkMb.pos.length / 3;
    for (const p of park) parkMb.vertex(p.x, 0.03, p.z, 0, 1, 0, p.x, p.z);
    for (const f of faces) parkMb.tri(base + f[0], base + f[1], base + f[2], UP);
  }
  const parks = new THREE.Mesh(parkMb.build(), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  parks.receiveShadow = true;
  group.add(parks);

  // Pavements and roads.
  const paveTex = canvasTexture(128, (g, s) => {
    speckle(g, s, '#b3ab9d', [['#9c9486', 400], ['#c9c1b2', 300]], 6);
    g.strokeStyle = 'rgba(80,70,60,0.35)';
    g.lineWidth = 2;
    for (let i = 0; i <= s; i += s / 4) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(s, i); g.stroke();
    }
  });
  paveTex.repeat.set(1 / 2.4, 1 / 2.4);
  const asphaltTex = canvasTexture(256, (g, s) => {
    speckle(g, s, '#45474b', [['#2f3134', 2500], ['#5d5f63', 1800], ['#6a655c', 300]], 7);
    g.strokeStyle = 'rgba(20,20,20,0.35)';
    const r = makeRng(8);
    for (let i = 0; i < 6; i++) {
      g.lineWidth = 0.6 + r();
      g.beginPath();
      let x = r() * s;
      let y = r() * s;
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) {
        x += (r() - 0.5) * 40;
        y += (r() - 0.5) * 40;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  });
  asphaltTex.repeat.set(1 / 8, 1 / 8);

  const pave = new MeshBuilder();
  const road = new MeshBuilder();
  const paint = new MeshBuilder();
  const yellow = new MeshBuilder();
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

  // Road markings: centre lines, edge lines and zebra crossings.
  for (const e of world.edges) {
    const half = e.width / 2;
    const trimA = nodeRadius[e.a] + (world.nodeEdges[e.a].length > 2 ? 5 : 0);
    const trimB = nodeRadius[e.b] + (world.nodeEdges[e.b].length > 2 ? 5 : 0);
    const inner = trim(e.pts, trimA, trimB);
    if (inner.length < 2) continue;
    if (!e.oneway && e.width >= 8) {
      if (e.major && e.width >= 12) {
        ribbon(yellow, inner, 0.09, 0.11, 0.18);
        ribbon(yellow, inner, 0.09, 0.11, -0.18);
      } else {
        for (const d of dashes(inner, 3, 6)) ribbon(paint, d, 0.08, 0.11);
      }
    }
    if (e.major && e.width >= 9) {
      ribbon(paint, inner, 0.08, 0.11, half - 0.5);
      ribbon(paint, inner, 0.08, 0.11, -(half - 0.5));
      if (e.width >= 14) {
        for (const d of dashes(inner, 3, 9)) {
          ribbon(paint, d, 0.07, 0.11, e.width / 4 + (e.oneway ? -e.width / 4 : 0));
          ribbon(paint, d, 0.07, 0.11, -e.width / 4 + (e.oneway ? e.width / 4 : 0));
        }
      }
    }
    // Zebra crossings where a major road meets a junction.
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
      }
    }
  }

  const layered = (offset: number, params: THREE.MeshStandardMaterialParameters) =>
    new THREE.MeshStandardMaterial({ ...params, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
  const paveMesh = new THREE.Mesh(pave.build(), layered(-2, { map: paveTex, roughness: 0.95 }));
  const roadMesh = new THREE.Mesh(road.build(), layered(-4, { map: asphaltTex, roughness: 0.9 }));
  const paintMesh = new THREE.Mesh(paint.build(), layered(-6, { color: 0xe8e4d8, roughness: 0.8 }));
  const yellowMesh = new THREE.Mesh(yellow.build(), layered(-6, { color: 0xe6b422, roughness: 0.8 }));
  // Road UVs are in metres; scale them to the texture size.
  for (const m of [paveMesh, roadMesh]) m.receiveShadow = true;
  group.add(paveMesh, roadMesh, paintMesh, yellowMesh);

  // Buildings: real footprints, extruded to their height.
  const walls = new MeshBuilder();
  const glass = new MeshBuilder();
  const roofs = new MeshBuilder();
  const tanks: THREE.Matrix4[] = [];
  const n = new THREE.Vector3();
  for (const b of world.buildings) {
    let pts = b.pts;
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      area += p.x * q.z - q.x * p.z;
    }
    if (area < 0) pts = [...pts].reverse();
    const isGlass = !b.colour && (b.h >= 45 || (b.h >= 28 && rng() < 0.45));
    const mb = isGlass ? glass : walls;
    const wallColour = isGlass
      ? new THREE.Color(GLASS[Math.floor(rng() * GLASS.length)])
      : safeColour(b.colour, WALLS[Math.floor(rng() * WALLS.length)]);
    const shift = Math.floor(rng() * 8) * BAY;
    let run = shift;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % pts.length];
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      if (len < 0.05) continue;
      n.set((c.z - a.z) / len, 0, -(c.x - a.x) / len);
      const u0 = run;
      const u1 = run + len;
      run = u1;
      const v0 = mb.vertex(a.x, 0, a.z, n.x, 0, n.z, u0, 0, wallColour);
      const v1 = mb.vertex(c.x, 0, c.z, n.x, 0, n.z, u1, 0, wallColour);
      const v2 = mb.vertex(c.x, b.h, c.z, n.x, 0, n.z, u1, b.h, wallColour);
      const v3 = mb.vertex(a.x, b.h, a.z, n.x, 0, n.z, u0, b.h, wallColour);
      mb.tri(v0, v1, v2, n);
      mb.tri(v0, v2, v3, n);
    }
    const roofColour = safeColour(b.roof, ROOFS[Math.floor(rng() * ROOFS.length)]);
    const faces = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p.x, p.z)), []);
    const base = roofs.pos.length / 3;
    for (const p of pts) roofs.vertex(p.x, b.h, p.z, 0, 1, 0, p.x, p.z, roofColour);
    for (const f of faces) roofs.tri(base + f[0], base + f[1], base + f[2], UP);

    // Black plastic water tanks, a Nairobi rooftop staple.
    if (!isGlass && rng() < 0.5) {
      const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const mz = pts.reduce((s, p) => s + p.z, 0) / pts.length;
      if (pointInPolygon({ x: mx, z: mz }, pts)) tanks.push(new THREE.Matrix4().makeTranslation(mx, b.h + 0.7, mz));
    }
  }
  const win = windowTextures();
  const wallMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: win.map, emissiveMap: win.glow, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.85,
  });
  const curtain = curtainTextures();
  const glassMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: curtain.map, emissiveMap: curtain.glow, emissive: 0xffffff, emissiveIntensity: 0,
    metalness: 0.75, roughness: 0.12, envMapIntensity: 3,
  });
  const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const wallMesh = new THREE.Mesh(walls.build(), wallMat);
  const glassMesh = new THREE.Mesh(glass.build(), glassMat);
  const roofMesh = new THREE.Mesh(roofs.build(), roofMat);
  for (const m of [wallMesh, glassMesh, roofMesh]) m.castShadow = m.receiveShadow = true;
  group.add(wallMesh, glassMesh, roofMesh);
  const tankMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.8, 0.8, 1.4, 12), new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.6 }), Math.max(1, tanks.length));
  tanks.forEach((m, i) => tankMesh.setMatrixAt(i, m));
  tankMesh.count = tanks.length;
  tankMesh.castShadow = true;
  group.add(tankMesh);

  // Street lights along main roads, and trees along quieter ones and in parks.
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
  const spacing = quality === 'high' ? 32 : 48;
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
        const off = (half + 1) * side;
        const spot = { x: px + lx * off, z: pz + lz * off };
        if (e.major) {
          if (side === -1 && e.width < 12) continue;
          if (blocked(spot)) continue;
          q.setFromAxisAngle(UP, h + (side === 1 ? -Math.PI / 2 : Math.PI / 2));
          poles.push(new THREE.Matrix4().compose(new THREE.Vector3(spot.x, 0, spot.z), q, new THREE.Vector3(1, 1, 1)));
          bulbs.push(new THREE.Matrix4().compose(new THREE.Vector3(spot.x - lx * side * 1.6, 7.6, spot.z - lz * side * 1.6), q, new THREE.Vector3(1, 1, 1)));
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
    const count = Math.min(400, ((pmaxX - pminX) * (pmaxZ - pminZ)) / (quality === 'high' ? 260 : 600));
    for (let i = 0; i < count; i++) {
      const p = { x: pminX + rng() * (pmaxX - pminX), z: pminZ + rng() * (pmaxZ - pminZ) };
      if (pointInPolygon(p, park)) trees.push(new THREE.Vector3(p.x, 0, p.z));
    }
  }

  const poleGeo = new THREE.CylinderGeometry(0.1, 0.16, 8, 6).translate(0, 4, 0);
  const armGeo = new THREE.BoxGeometry(0.1, 0.1, 1.8).translate(0, 7.9, 0.9);
  const poleMesh = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x55585c, metalness: 0.5, roughness: 0.5 }), Math.max(1, poles.length));
  const armMesh = new THREE.InstancedMesh(armGeo, poleMesh.material, Math.max(1, poles.length));
  poles.forEach((m, i) => {
    poleMesh.setMatrixAt(i, m);
    armMesh.setMatrixAt(i, m);
  });
  poleMesh.count = armMesh.count = poles.length;
  poleMesh.castShadow = true;
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8, toneMapped: false });
  const bulbMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.16, 0.8), bulbMat, Math.max(1, bulbs.length));
  bulbs.forEach((m, i) => bulbMesh.setMatrixAt(i, m));
  bulbMesh.count = bulbs.length;
  const poolMat = new THREE.MeshBasicMaterial({ color: 0xffc77a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const poolMesh = new THREE.InstancedMesh(new THREE.CircleGeometry(6, 20).rotateX(-Math.PI / 2), poolMat, Math.max(1, bulbs.length));
  const tmp = new THREE.Vector3();
  bulbs.forEach((m, i) => {
    tmp.setFromMatrixPosition(m);
    poolMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(tmp.x, 0.14, tmp.z));
  });
  poolMesh.count = bulbs.length;
  group.add(poleMesh, armMesh, bulbMesh, poolMesh);

  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.16, 0.26, 2.6, 6).translate(0, 1.3, 0),
    new THREE.MeshStandardMaterial({ color: 0x5b4230, roughness: 1 }),
    Math.max(1, trees.length),
  );
  const crowns = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1.7, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.9 }),
    Math.max(1, trees.length),
  );
  const colour = new THREE.Color();
  trees.forEach((p, i) => {
    const s = 0.8 + rng() * 0.7;
    const acacia = rng() < 0.25;
    trunks.setMatrixAt(i, new THREE.Matrix4().compose(p, q.identity(), new THREE.Vector3(s, s * (acacia ? 1.3 : 1), s)));
    crowns.setMatrixAt(
      i,
      new THREE.Matrix4().compose(
        new THREE.Vector3(p.x, (acacia ? 3.6 : 3.2) * s, p.z),
        q.setFromAxisAngle(UP, rng() * 6),
        acacia ? new THREE.Vector3(s * 1.6, s * 0.45, s * 1.6) : new THREE.Vector3(s, s * 0.9, s),
      ),
    );
    crowns.setColorAt(i, colour.set(rng() < 0.22 ? '#8e6fc9' : rng() < 0.5 ? '#4e7a36' : '#5f8c3f'));
  });
  trunks.count = crowns.count = trees.length;
  trunks.castShadow = crowns.castShadow = true;
  group.add(trunks, crowns);

  return {
    group,
    setNight(night) {
      wallMat.emissiveIntensity = night * 0.8;
      glassMat.emissiveIntensity = night * 0.7;
      bulbMat.color.setRGB(0.6 + night * 1.6, 0.56 + night * 1.4, 0.45 + night * 1.0);
      poolMat.opacity = night * 0.1;
    },
  };
}

// ---------- Sky and light ----------

export interface Environment {
  sun: THREE.DirectionalLight;
  update(daylight: number, focus: THREE.Vector3, time: number): number; // returns night 0..1
}

const DAY_FOG = new THREE.Color(0x9fbcd6);
const DUSK_FOG = new THREE.Color(0xd9a27a);
const NIGHT_FOG = new THREE.Color(0x0c1226);

export function createEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer): Environment {
  const sky = new Sky();
  sky.scale.setScalar(5000);
  const u = sky.material.uniforms;
  u.turbidity.value = 2.5;
  u.rayleigh.value = 1.2;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.8;
  scene.add(sky);

  // A second sky in its own scene, used to make reflections for glass and paint.
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(5000);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envTarget: THREE.WebGLRenderTarget | null = null;
  let envAge = Infinity;

  const fogColour = new THREE.Color();
  scene.fog = new THREE.Fog(fogColour, 260, 1300);
  const background = new THREE.Color();
  scene.background = background;

  const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x5a4a3a, 1.1);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -90;
  sc.right = sc.top = 90;
  sc.near = 1;
  sc.far = 500;
  scene.add(hemi, sun, sun.target);

  const starPos: number[] = [];
  const r = makeRng(77);
  for (let i = 0; i < 1200; i++) {
    const theta = r() * Math.PI * 2;
    const phi = Math.acos(r() * 0.95);
    starPos.push(Math.sin(phi) * Math.cos(theta) * 1500, Math.cos(phi) * 1500, Math.sin(phi) * Math.sin(theta) * 1500);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  const sunDir = new THREE.Vector3();
  const moon = new THREE.Color(0x8aa4ff);
  const warm = new THREE.Color();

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

      warm.setHSL(0.08, 0.7, 0.6 + d * 0.3);
      sun.color.copy(warm).lerp(moon, night);
      sun.intensity = 0.25 + 2.6 * d;
      hemi.intensity = 0.25 + 0.95 * d;
      hemi.color.setHSL(0.6, 0.35, 0.5 + 0.3 * d);
      starMat.opacity = Math.max(0, 1 - d * 2.5);
      stars.position.copy(focus);
      sky.visible = d > 0.04;

      const light = night > 0.5 ? sunDir.clone().setY(Math.abs(sunDir.y) + 0.6).normalize() : sunDir;
      sun.position.copy(focus).addScaledVector(light, 200);
      sun.target.position.copy(focus);

      // Refresh reflections now and then, not every frame.
      envAge += 1;
      if (envAge > 240) {
        envAge = 0;
        envSky.material.uniforms.sunPosition.value.copy(u.sunPosition.value);
        for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'] as const) {
          envSky.material.uniforms[k].value = u[k].value;
        }
        envSky.material.uniforms.cloudCoverage.value = 0;
        const next = pmrem.fromScene(envScene, 0, 0.1, 6000);
        envTarget?.dispose();
        envTarget = next;
        scene.environment = next.texture;
        // The sky shader is very bright (HDR), so its reflections need scaling right down.
        scene.environmentIntensity = 0.02 + 0.1 * d;
      }
      return night;
    },
  };
}

// ---------- Player vehicles ----------

export type PlayerVehicle = 'boda' | 'saloon' | 'matatu';

export interface VehicleModel {
  root: THREE.Group;
  tilt: THREE.Group;
  rider: THREE.Object3D; // hidden in first-person view
  cockpit: THREE.Object3D; // only shown in first-person view
  wheel: THREE.Object3D | null; // steering wheel or handlebar, turned with steering
  setCargo(kind: 'parcel' | 'express' | 'fragile' | null, passengers: number): void;
  spin(distance: number): void;
  update(night: number, boosting: boolean, t: number, steer: number): void;
}

const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...extra });

function addBox(parent: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function addPerson(parent: THREE.Object3D, x: number, y: number, z: number, shirt: number, skin = 0x6e4530): THREE.Group {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  addBox(p, 0.48, 0.6, 0.3, mat(shirt), 0, 0.3, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), mat(skin));
  head.position.y = 0.78;
  p.add(head);
  parent.add(p);
  return p;
}

export function buildPlayerVehicle(id: PlayerVehicle): VehicleModel {
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  root.add(tilt);
  const rider = new THREE.Group();
  const cockpit = new THREE.Group();
  cockpit.visible = false;
  tilt.add(rider, cockpit);
  const wheels: THREE.Mesh[] = [];
  const passengers: THREE.Object3D[] = [];
  let steeringWheel: THREE.Object3D | null = null;
  let parcel: THREE.Mesh | null = null;
  let parcelMat: THREE.MeshStandardMaterial | null = null;

  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff4c2, toneMapped: false });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a, toneMapped: false });
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x6fd3ff, toneMapped: false, transparent: true, opacity: 0.9 });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.9, 8).rotateX(-Math.PI / 2), flameMat);
  flame.visible = false;
  tilt.add(flame);
  const head = new THREE.SpotLight(0xfff0c8, 0, 60, 0.6, 0.6, 1.1);
  head.target.position.set(0, 0, 14);
  root.add(head, head.target);

  const wheel = (x: number, y: number, z: number, r: number, w: number) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 16).rotateZ(Math.PI / 2), mat(0x151515, { roughness: 0.9 }));
    m.position.set(x, y, z);
    m.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 10).rotateZ(Math.PI / 2), mat(0xb8bcc2, { metalness: 0.8, roughness: 0.3 }));
    m.add(rim);
    tilt.add(m);
    wheels.push(m);
  };

  if (id === 'boda') {
    const red = mat(0xc4162a, { metalness: 0.4, roughness: 0.35 });
    addBox(tilt, 0.32, 0.32, 1.5, red, 0, 0.72, 0);
    addBox(tilt, 0.5, 0.16, 0.85, mat(0x1d1d1f), 0, 0.96, -0.25);
    addBox(tilt, 0.42, 0.5, 0.32, red, 0, 0.98, 0.62);
    addBox(tilt, 0.12, 0.12, 0.7, mat(0x888888, { metalness: 0.9, roughness: 0.3 }), 0.22, 0.55, -0.55);
    const bar = new THREE.Group();
    bar.position.set(0, 1.28, 0.72);
    addBox(bar, 0.9, 0.06, 0.06, mat(0x2b2b2b), 0, 0, 0);
    tilt.add(bar);
    steeringWheel = bar;
    const lamp = addBox(tilt, 0.22, 0.18, 0.05, lampMat, 0, 1.05, 0.8);
    lamp.castShadow = false;
    addBox(tilt, 0.22, 0.1, 0.05, tailMat, 0, 0.92, -0.9).castShadow = false;
    wheel(0, 0.42, 0.75, 0.42, 0.2);
    wheel(0, 0.42, -0.75, 0.42, 0.2);
    // Rider in a reflective vest.
    addBox(rider, 0.5, 0.65, 0.32, mat(0x8bd450), 0, 1.43, -0.15);
    addBox(rider, 0.52, 0.08, 0.34, mat(0xf0f0f0), 0, 1.38, -0.15);
    addBox(rider, 0.16, 0.5, 0.16, mat(0x2e3a59), -0.18, 1.03, 0.05);
    addBox(rider, 0.16, 0.5, 0.16, mat(0x2e3a59), 0.18, 1.03, 0.05);
    addBox(rider, 0.12, 0.12, 0.6, mat(0x8bd450), -0.3, 1.5, 0.25);
    addBox(rider, 0.12, 0.12, 0.6, mat(0x8bd450), 0.3, 1.5, 0.25);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.25, 14, 10), mat(0xf5b700, { roughness: 0.3 }));
    helmet.position.set(0, 1.97, -0.1);
    helmet.castShadow = true;
    rider.add(helmet);
    parcel = addBox(tilt, 0.62, 0.46, 0.52, mat(0xb07a45), 0, 1.24, -0.82);
    parcelMat = parcel.material as THREE.MeshStandardMaterial;
    flame.position.set(0.22, 0.55, -1.3);
    head.position.set(0, 1.1, 0.9);
    // First person: speedo and mirrors.
    addBox(cockpit, 0.3, 0.16, 0.12, mat(0x111111), 0, 1.36, 0.66);
    addBox(cockpit, 0.12, 0.08, 0.02, mat(0x223344, { metalness: 1, roughness: 0.05 }), -0.42, 1.55, 0.7);
    addBox(cockpit, 0.12, 0.08, 0.02, mat(0x223344, { metalness: 1, roughness: 0.05 }), 0.42, 1.55, 0.7);
    root.scale.setScalar(1.1);
  } else {
    const isMatatu = id === 'matatu';
    const paint = mat(isMatatu ? 0xffb800 : 0xf2f2f2, { metalness: 0.5, roughness: 0.25 });
    const glassMat = mat(0x1d2833, { metalness: 0.6, roughness: 0.05 });
    const L = isMatatu ? 5.6 : 4.5;
    const W = isMatatu ? 2.15 : 1.85;
    if (isMatatu) {
      addBox(tilt, W, 2.0, L, paint, 0, 1.4, 0);
      addBox(tilt, W + 0.02, 0.6, L - 1.4, glassMat, 0, 1.85, -0.4);
      addBox(tilt, W - 0.2, 0.7, 0.04, glassMat, 0, 1.8, L / 2);
      addBox(tilt, W + 0.04, 0.25, L + 0.02, mat(0x7b2dff, { metalness: 0.4, roughness: 0.3 }), 0, 1.05, 0);
      addBox(tilt, W + 0.04, 0.08, L + 0.02, mat(0xffffff), 0, 1.25, 0);
      addBox(tilt, W - 0.4, 0.12, L - 1.6, mat(0x2a2a2a), 0, 2.48, -0.4);
    } else {
      addBox(tilt, W, 0.7, L, paint, 0, 0.72, 0);
      addBox(tilt, W - 0.15, 0.58, 2.3, paint, 0, 1.35, -0.25);
      addBox(tilt, W - 0.12, 0.42, 2.1, glassMat, 0, 1.38, -0.25);
      addBox(tilt, W - 0.4, 0.04, 0.9, mat(0xffcc00), 0, 1.66, -0.2); // taxi sign base
    }
    for (const x of [-0.6, 0.6]) {
      addBox(tilt, 0.42, 0.18, 0.05, lampMat, x, 0.85, L / 2 + 0.01).castShadow = false;
      addBox(tilt, 0.4, 0.16, 0.05, tailMat, x, 0.85, -L / 2 - 0.01).castShadow = false;
    }
    const wz = L / 2 - 0.9;
    for (const x of [-W / 2 + 0.1, W / 2 - 0.1]) {
      wheel(x, 0.42, wz, 0.42, 0.28);
      wheel(x, 0.42, -wz, 0.42, 0.28);
    }
    // Driver on the right, as in Kenya.
    addPerson(rider, -0.42, isMatatu ? 0.95 : 0.6, isMatatu ? L / 2 - 1.2 : 0.2, 0x2a5aa8);
    const seats = isMatatu ? 8 : 3;
    for (let i = 0; i < seats; i++) {
      const p = isMatatu
        ? addPerson(tilt, (i % 2 === 0 ? -0.5 : 0.5), 0.95, L / 2 - 2.4 - Math.floor(i / 2) * 0.9, [0xd7263d, 0x2f6b3a, 0xffb800, 0xf4f4f4][i % 4], [0x5a3825, 0x8d5a3b, 0x3f2a1d][i % 3])
        : addPerson(tilt, i === 0 ? 0.42 : (i === 1 ? -0.42 : 0.42), 0.6, i === 0 ? 0.2 : -0.75, [0xd7263d, 0x7b2dff, 0x00b3a4][i], [0x5a3825, 0x8d5a3b, 0x3f2a1d][i]);
      p.visible = false;
      passengers.push(p);
    }
    flame.position.set(0.6, 0.35, -L / 2 - 0.4);
    head.position.set(0, 0.9, L / 2);
    // First person: dashboard and steering wheel on the right.
    const dashZ = isMatatu ? L / 2 - 0.55 : 0.95;
    const dashY = isMatatu ? 1.55 : 1.05;
    addBox(cockpit, W - 0.1, 0.25, 0.5, mat(0x1b1b1d, { roughness: 0.8 }), 0, dashY, dashZ);
    const sw = new THREE.Group();
    sw.position.set(-0.42, dashY + 0.18, dashZ - 0.35);
    sw.rotation.x = -0.35;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.025, 8, 24), mat(0x111111));
    sw.add(ring);
    addBox(sw, 0.36, 0.04, 0.03, mat(0x222222), 0, 0, 0);
    cockpit.add(sw);
    steeringWheel = sw;
    // Pillars that frame the windscreen.
    addBox(cockpit, 0.08, 0.7, 0.08, paint, -W / 2 + 0.1, dashY + 0.45, dashZ - 0.1);
    addBox(cockpit, 0.08, 0.7, 0.08, paint, W / 2 - 0.1, dashY + 0.45, dashZ - 0.1);
    addBox(cockpit, W - 0.1, 0.06, 0.5, mat(0xd9d4c8), 0, dashY + 0.82, dashZ - 0.4);
  }

  return {
    root,
    tilt,
    rider,
    cockpit,
    wheel: steeringWheel,
    setCargo(kind, count) {
      if (parcel && parcelMat) {
        parcel.visible = kind !== null;
        parcelMat.color.setHex(kind === 'express' ? 0xd7263d : kind === 'fragile' ? 0x3d8bd7 : 0xb07a45);
      }
      passengers.forEach((p, i) => (p.visible = i < count));
    },
    spin(distance) {
      for (const w of wheels) w.rotation.x += distance / 0.42;
    },
    update(night, boosting, t, steer) {
      head.intensity = night * 45;
      lampMat.color.setScalar(0.9 + night * 2.2);
      tailMat.color.setRGB(0.8 + night * 2, 0.1, 0.1);
      flame.visible = boosting;
      if (boosting) flame.scale.set(1, 1, 0.7 + Math.sin(t * 60) * 0.25 + Math.random() * 0.2);
      if (steeringWheel) {
        if (id === 'boda') steeringWheel.rotation.y = steer * 0.35;
        else steeringWheel.rotation.z = steer * 1.4;
      }
    },
  };
}

// ---------- Traffic cars ----------

const BODY_COLOURS = [0xf4f4f4, 0x1f2a36, 0xa3a9ad, 0xb3202a, 0x2a5aa8, 0x2f6b3a, 0xd9c7a0, 0x5c5f63, 0xe9e9e9, 0x8c8f93];
const MATATU_COLOURS = [0xff3d8b, 0x7b2dff, 0x00b3a4, 0xffb800, 0xff5a1f, 0x111111];
const carShared = {
  box: new THREE.BoxGeometry(1, 1, 1),
  wheel: new THREE.CylinderGeometry(0.4, 0.4, 0.3, 12).rotateZ(Math.PI / 2),
  wheelMat: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1d2833, roughness: 0.05, metalness: 0.6 }),
  head: new THREE.MeshBasicMaterial({ color: 0xfff6d8, toneMapped: false }),
  tail: new THREE.MeshBasicMaterial({ color: 0xff2020, toneMapped: false }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xffffff }),
  paints: new Map<number, THREE.MeshStandardMaterial>(),
};

function carPaint(c: number): THREE.MeshStandardMaterial {
  let m = carShared.paints.get(c);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.25, metalness: 0.55 });
    carShared.paints.set(c, m);
  }
  return m;
}

export function setCarLights(night: number): void {
  carShared.head.color.setScalar(0.8 + night * 2.4);
  carShared.tail.color.setRGB(0.6 + night * 2.2, 0.08, 0.08);
}

export interface CarModel {
  root: THREE.Group;
  spin(distance: number): void;
}

/** Saloons, pickups and matatus for traffic. Footprint about 2.1 x 4.4. Faces +z. */
export function buildCar(kind: number): CarModel {
  const root = new THREE.Group();
  const part = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(carShared.box, m);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    root.add(mesh);
  };
  const style = kind % 10;
  const r = makeRng(kind + 1);
  if (style >= 7) {
    const body = carPaint(MATATU_COLOURS[Math.floor(r() * MATATU_COLOURS.length)]);
    part(body, 2.1, 1.9, 4.4, 0, 1.35, 0);
    part(carShared.glass, 2.14, 0.55, 3.3, 0, 1.75, -0.3);
    part(carShared.glass, 1.9, 0.6, 0.05, 0, 1.7, 2.2);
    part(carPaint(MATATU_COLOURS[Math.floor(r() * MATATU_COLOURS.length)]), 2.16, 0.22, 4.42, 0, 1.1, 0);
    part(carShared.stripe, 2.16, 0.06, 4.42, 0, 1.28, 0);
    part(carPaint(0x2a2a2a), 1.7, 0.12, 3.2, 0, 2.38, -0.3);
  } else if (style >= 5) {
    const body = carPaint(BODY_COLOURS[Math.floor(r() * BODY_COLOURS.length)]);
    part(body, 2.0, 0.75, 4.4, 0, 0.8, 0);
    part(body, 1.9, 0.75, 1.6, 0, 1.55, 0.7);
    part(carShared.glass, 1.92, 0.5, 1.4, 0, 1.6, 0.75);
    part(carPaint(0x3a3a3a), 1.8, 0.1, 2.0, 0, 1.2, -1.15);
  } else {
    const body = carPaint(BODY_COLOURS[Math.floor(r() * BODY_COLOURS.length)]);
    part(body, 1.9, 0.68, 4.3, 0, 0.74, 0);
    part(body, 1.7, 0.6, 2.3, 0, 1.36, -0.25);
    part(carShared.glass, 1.72, 0.44, 2.1, 0, 1.38, -0.25);
  }
  part(carShared.head, 0.45, 0.2, 0.05, -0.65, 0.85, 2.2);
  part(carShared.head, 0.45, 0.2, 0.05, 0.65, 0.85, 2.2);
  part(carShared.tail, 0.4, 0.18, 0.05, -0.7, 0.85, -2.2);
  part(carShared.tail, 0.4, 0.18, 0.05, 0.7, 0.85, -2.2);
  const wheels: THREE.Mesh[] = [];
  for (const x of [-0.95, 0.95]) {
    for (const z of [1.35, -1.35]) {
      const w = new THREE.Mesh(carShared.wheel, carShared.wheelMat);
      w.position.set(x, 0.4, z);
      root.add(w);
      wheels.push(w);
    }
  }
  return {
    root,
    spin(distance) {
      for (const w of wheels) w.rotation.x += distance / 0.4;
    },
  };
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
