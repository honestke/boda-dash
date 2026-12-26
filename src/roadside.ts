import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng, type Vec2 } from './logic';
import { leaves } from './textures';
import { type World, buildingAt, roadClearance } from './world';

/**
 * Grass, bushes, stones and roadside kiosks close to the player. The region is far too big to
 * plant in one go, so each small square is planted when you come near it, always the same way.
 */

const CELL = 32;

interface Kind { mesh: THREE.InstancedMesh; max: number }
interface Plant { kind: number; matrix: THREE.Matrix4; colour: THREE.Color }

/** Blades of grass, painted once onto a transparent card. */
function grassCard(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  const r = makeRng(8);
  for (let i = 0; i < 80; i++) {
    // Thick in the middle, thin and short at the edges.
    const off = (r() + r() + r()) / 1.5 - 1;
    const x = 64 + off * 46;
    const lean = off * 26 + (r() - 0.5) * 14;
    const top = 4 + r() * 26 + Math.abs(off) * 30;
    const v = 0.55 + r() * 0.6;
    g.strokeStyle = `rgb(${168 * v},${172 * v},${112 * v})`;
    g.lineWidth = 1.4 + r() * 1.4;
    g.beginPath();
    g.moveTo(x, 64);
    g.quadraticCurveTo(x, 40, x + lean, top);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false; // shrunken copies would fill the gaps between blades
  t.minFilter = THREE.LinearFilter;
  return t;
}

function painted(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  return g;
}

/** A small duka: painted iron-sheet box, counter hatch with goods, and an awning. Faces +z. */
function kiosk(): THREE.BufferGeometry {
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rx = 0) =>
    painted(new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z), hex);
  const parts = [
    box(2.4, 2.2, 1.8, 0, 1.1, 0, 0xffffff), // tinted for each kiosk
    box(2.7, 0.08, 2.2, 0, 2.28, 0.05, 0x7a6a5c, 0.08),
    box(1.9, 0.95, 0.06, 0, 1.45, 0.9, 0x1a1512), // dark hatch
    box(2.1, 0.07, 0.45, 0, 0.95, 1.05, 0x6a4526), // counter
    box(2.1, 0.05, 0.85, 0, 2.06, 1.28, 0xd8d2c4, 0.32), // propped shutter
    box(1.8, 0.04, 0.2, 0, 1.42, 0.95, 0x6a4526),
  ];
  const goods = [0xd23b2f, 0xf2b632, 0x2f6fb8, 0x3f8f4a, 0xe8e2d2, 0xd9722e];
  for (let i = 0; i < 9; i++) parts.push(box(0.14, 0.2 + (i % 3) * 0.04, 0.12, -0.8 + i * 0.2, 1.56, 0.98, goods[i % 6]));
  for (let i = 0; i < 5; i++) parts.push(box(0.3, 0.16, 0.26, -0.75 + i * 0.37, 1.06, 1.08, goods[(i * 2 + 1) % 6]));
  return mergeGeometries(parts)!;
}

const KIOSK_PAINT = [0x2f8f4e, 0xc93a30, 0x2c66a8, 0xe0a52c, 0x4fa3a0, 0xb8b2a6];

export class Roadside {
  readonly group = new THREE.Group();
  private kinds: Kind[];
  private cells = new Map<string, Plant[]>();
  private at = '';
  private queue: string[] = [];
  private readonly radius: number;
  private readonly density: number;

  constructor(private world: World, high: boolean) {
    this.radius = high ? 4 : 2;
    this.density = high ? 110 : 64;
    const blade = new THREE.PlaneGeometry(1.15, 0.5).translate(0, 0.23, 0);
    // Light grass from above, not by the way each card happens to face.
    const up = (g: THREE.BufferGeometry) => {
      const n = g.getAttribute('normal');
      for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
      return g;
    };
    // Cards both ways round, as a double-sided material would light the backs from below.
    const tuft = up(mergeGeometries([0, 1.05, 2.1, Math.PI, Math.PI + 1.05, Math.PI + 2.1].map((a) => blade.clone().rotateY(a)))!);
    const lump = (r: number, x: number, y: number, z: number) => new THREE.IcosahedronGeometry(r, high ? 2 : 1).scale(1, 0.8, 1).translate(x, y, z);
    const bush = mergeGeometries([lump(0.6, 0, 0.45, 0), lump(0.45, 0.5, 0.35, 0.15), lump(0.42, -0.42, 0.32, -0.2)])!;
    // Ragged leaves rather than smooth balls.
    const bp = bush.getAttribute('position');
    for (let i = 0; i < bp.count; i++) {
      const [x, y, z] = [bp.getX(i), bp.getY(i), bp.getZ(i)];
      const k = 1 + 0.32 * Math.sin(x * 19 + y * 7) * Math.sin(z * 17 + y * 13);
      bp.setXYZ(i, x * k, Math.max(0, y * (k + 0.1)), z * k);
    }
    const stone = new THREE.IcosahedronGeometry(0.2, 0).scale(1.3, 0.7, 1).translate(0, 0.05, 0);
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material, max: number, shadow: boolean): Kind => {
      const mesh = new THREE.InstancedMesh(geo, mat, max);
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return { mesh, max };
    };
    bush.computeVertexNormals();
    const leaf = leaves(12);
    leaf.repeat.set(3, 2);
    const squares = (this.radius * 2 + 1) ** 2;
    this.kinds = [
      make(tuft, new THREE.MeshLambertMaterial({ map: grassCard(), alphaTest: 0.35 }), squares * this.density, false),
      make(bush, new THREE.MeshLambertMaterial({ map: leaf }), squares * 8, true),
      make(stone, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), squares * 8, false),
      make(kiosk(), new THREE.MeshLambertMaterial({ vertexColors: true }), squares * 2, true),
    ];
  }

  private plant(ix: number, iz: number): Plant[] {
    const rng = makeRng((ix * 73856093) ^ (iz * 19349663));
    const out: Plant[] = [];
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const add = (kind: number, p: Vec2, turn: number, size: number, colour: THREE.Color, y = 0) =>
      out.push({ kind, matrix: new THREE.Matrix4().compose(new THREE.Vector3(p.x, y, p.z), q.setFromAxisAngle(up, turn), new THREE.Vector3(size, size, size)), colour });
    // Paved town pavements stay tidy; grass and stones belong on bare earth.
    const paved = Math.hypot((ix + 0.5) * CELL, (iz + 0.5) * CELL) < 2500 ? 3.6 : 1.7;
    for (let i = 0; i < this.density; i++) {
      const p = { x: (ix + rng()) * CELL, z: (iz + rng()) * CELL };
      const roll = rng();
      const size = rng();
      const tone = rng();
      if (buildingAt(this.world, p, 0.5) || roadClearance(this.world, p, 8) < paved) continue;
      if (roll < 0.9) add(0, p, tone * 6.28, 0.6 + size * 0.75, new THREE.Color().setHSL(0.13 + tone * 0.12, 0.22 + size * 0.16, 0.36 + tone * 0.2));
      else if (roll < 0.95) add(1, p, tone * 6.28, 0.6 + size * 0.9, new THREE.Color().setHSL(0.21 + tone * 0.07, 0.4, 0.5 + size * 0.2));
      else add(2, p, tone * 6.28, 0.6 + size * 1.6, new THREE.Color().setHSL(0.06, 0.12 + tone * 0.15, 0.3 + size * 0.2));
    }
    // A kiosk now and then, set back from the kerb with its counter to the road.
    for (let i = 0; i < 5; i++) {
      const p = { x: (ix + rng()) * CELL, z: (iz + rng()) * CELL };
      const paint = KIOSK_PAINT[Math.floor(rng() * KIOSK_PAINT.length)];
      if (rng() > 0.4) continue;
      const gap = roadClearance(this.world, p, 8);
      if (gap < 3.2 || gap > 5.5 || buildingAt(this.world, p, 2.5)) continue;
      const e = 0.5;
      const dx = roadClearance(this.world, { x: p.x + e, z: p.z }, 8) - roadClearance(this.world, { x: p.x - e, z: p.z }, 8);
      const dz = roadClearance(this.world, { x: p.x, z: p.z + e }, 8) - roadClearance(this.world, { x: p.x, z: p.z - e }, 8);
      const turn = Math.atan2(-dx, -dz);
      const corners = [[1.6, 1.4], [-1.6, 1.4], [1.6, -1.4], [-1.6, -1.4]].map(([a, b]) => ({ x: p.x + a * Math.cos(turn) + b * Math.sin(turn), z: p.z - a * Math.sin(turn) + b * Math.cos(turn) }));
      if (corners.some((c) => buildingAt(this.world, c) || roadClearance(this.world, c, 8) < 1.2)) continue;
      add(3, p, turn, 1, new THREE.Color(paint));
      break;
    }
    return out;
  }

  /** Call every frame: plants at most a couple of squares at a time, so it never causes a hitch. */
  update(focus: Vec2): void {
    const cx = Math.floor(focus.x / CELL);
    const cz = Math.floor(focus.z / CELL);
    const key = `${cx},${cz}`;
    if (key !== this.at) {
      this.at = key;
      const wanted: [string, number][] = [];
      for (let x = -this.radius; x <= this.radius; x++) for (let z = -this.radius; z <= this.radius; z++) wanted.push([`${cx + x},${cz + z}`, x * x + z * z]);
      const keep = new Set(wanted.map((w) => w[0]));
      for (const k of this.cells.keys()) if (!keep.has(k)) this.cells.delete(k);
      this.queue = wanted.filter((w) => !this.cells.has(w[0])).sort((a, b) => a[1] - b[1]).map((w) => w[0]);
      // Starting out, or moved somewhere new: plant it all now instead of piece by piece.
      if (this.cells.size < keep.size / 3) this.grow(this.queue.length);
    }
    if (this.queue.length) this.grow(2);
  }

  private grow(count: number): void {
    for (const k of this.queue.splice(0, count)) {
      const [x, z] = k.split(',').map(Number);
      this.cells.set(k, this.plant(x, z));
    }
    if (this.queue.length) return;
    for (const k of this.kinds) k.mesh.count = 0;
    for (const plants of this.cells.values()) {
      for (const p of plants) {
        const k = this.kinds[p.kind];
        if (k.mesh.count >= k.max) continue;
        k.mesh.setMatrixAt(k.mesh.count, p.matrix);
        k.mesh.setColorAt(k.mesh.count++, p.colour);
      }
    }
    for (const k of this.kinds) {
      k.mesh.instanceMatrix.needsUpdate = true;
      if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;
    }
  }
}
