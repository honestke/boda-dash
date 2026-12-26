import * as THREE from 'three';
import { makeRng } from './logic';

/**
 * Procedural PBR textures: colour, roughness and normal maps, made in code so the
 * game ships with no image files. Every texture tiles seamlessly.
 */

export interface PBRSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

type RGB = [number, number, number];

let SIZE = 512;
/** Lower texture resolution on slow devices. */
export function setTextureQuality(q: 'high' | 'low'): void {
  SIZE = q === 'high' ? 512 : 256;
}

export const lowTextures = (): boolean => SIZE < 512;

// ---------- Noise ----------

/** Tileable value noise with `cells` lattice cells across the tile. */
function valueNoise(size: number, cells: number, seed: number): Float32Array {
  const r = makeRng(seed);
  const lattice = Float32Array.from({ length: cells * cells }, () => r());
  const out = new Float32Array(size * size);
  const f = cells / size;
  for (let y = 0; y < size; y++) {
    const gy = y * f;
    const y0 = Math.floor(gy);
    const ty = gy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    const r0 = (y0 % cells) * cells;
    const r1 = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const gx = x * f;
      const x0 = Math.floor(gx);
      const tx = gx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const c0 = x0 % cells;
      const c1 = (x0 + 1) % cells;
      const a = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * sx;
      const b = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * sx;
      out[y * size + x] = a + (b - a) * sy;
    }
  }
  return out;
}

/** Fractal noise, roughly 0..1. */
function fbm(size: number, cells: number, octaves: number, seed: number, gain = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = valueNoise(size, Math.min(size, cells << o), seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// ---------- Canvas helpers ----------

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

function texture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Fill a canvas from a per-pixel function. */
function paint(size: number, fn: (x: number, y: number, i: number) => RGB): HTMLCanvasElement {
  const [c, g] = makeCanvas(size);
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const [r, gg, b] = fn(x, y, i);
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = gg;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Tangent-space normal map (OpenGL, green up) from a height field. */
function normalsFrom(h: Float32Array, size: number, strength: number): HTMLCanvasElement {
  return paint(size, (x, y) => {
    const l = h[y * size + ((x + size - 1) % size)];
    const r = h[y * size + ((x + 1) % size)];
    const u = h[((y + size - 1) % size) * size + x];
    const d = h[((y + 1) % size) * size + x];
    const nx = (l - r) * strength;
    const ny = (d - u) * strength; // canvas rows run down, texture v runs up
    const len = Math.hypot(nx, ny, 1);
    return [(nx / len * 0.5 + 0.5) * 255, (ny / len * 0.5 + 0.5) * 255, (1 / len * 0.5 + 0.5) * 255];
  });
}

function greyFrom(v: Float32Array, size: number): HTMLCanvasElement {
  return paint(size, (_x, _y, i) => {
    const g = clamp01(v[i]) * 255;
    return [g, g, g];
  });
}

/** Read a canvas the caller drew with 2D shapes back as a height/value field (red channel). */
function fieldFrom(c: HTMLCanvasElement): Float32Array {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const out = new Float32Array(c.width * c.height);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4] / 255;
  return out;
}

function set(map: HTMLCanvasElement, height: Float32Array, rough: Float32Array, size: number, strength: number, glow?: HTMLCanvasElement): PBRSet {
  return {
    map: texture(map, true),
    normalMap: texture(normalsFrom(height, size, strength), false),
    roughnessMap: texture(greyFrom(rough, size), false),
    emissiveMap: glow ? texture(glow, true) : undefined,
  };
}

/** Apply the same repeat to every map in a set. */
export function repeat(s: PBRSet, u: number, v = u): PBRSet {
  for (const t of [s.map, s.normalMap, s.roughnessMap, s.emissiveMap]) t?.repeat.set(u, v);
  return s;
}

// ---------- Ground surfaces ----------

/** Worn asphalt with aggregate, patch repairs, cracks and tyre polish. One tile = 6 m. */
export function asphalt(seed = 1): PBRSet {
  const s = SIZE;
  const fine = fbm(s, 64, 3, seed, 0.6);
  const coarse = fbm(s, 4, 4, seed + 7);
  const patch = fbm(s, 3, 3, seed + 13);
  const r = makeRng(seed);
  const stones = new Float32Array(s * s);
  for (let i = 0; i < s * s * 0.05; i++) stones[Math.floor(r() * s * s)] = 0.6 + r() * 0.4;
  // Hairline cracks.
  const [cc, cg] = makeCanvas(s);
  cg.fillStyle = '#000';
  cg.fillRect(0, 0, s, s);
  cg.strokeStyle = '#fff';
  for (let k = 0; k < 4; k++) {
    cg.lineWidth = 0.5 + r() * 0.6;
    let x = r() * s;
    let y = r() * s;
    cg.beginPath();
    cg.moveTo(x, y);
    for (let j = 0; j < 14; j++) {
      x += (r() - 0.5) * s * 0.08;
      y += (r() - 0.5) * s * 0.08;
      cg.lineTo(x, y);
    }
    cg.stroke();
  }
  const cracks = fieldFrom(cc);
  const height = new Float32Array(s * s);
  const rough = new Float32Array(s * s);
  const base = hex('#3a3c3f');
  const light = hex('#6b6a66');
  const repair = hex('#26282b');
  const map = paint(s, (_x, _y, i) => {
    const p = patch[i] > 0.62 ? 1 : 0;
    let c = mix(base, light, fine[i] * 0.5 + stones[i] * 0.6);
    c = mix(c, repair, p * 0.35);
    c = mix(c, hex('#4a4b4c'), coarse[i] * 0.35);
    c = mix(c, [28, 28, 28], cracks[i] * 0.45);
    height[i] = fine[i] * 0.6 + stones[i] * 0.5 - cracks[i] * 0.5 + p * 0.1;
    rough[i] = 0.78 + fine[i] * 0.15 - coarse[i] * 0.12 - p * 0.08;
    return c;
  });
  return set(map, height, rough, s, 3.5);
}

/** Concrete paving slabs with grout lines. One tile = 2.4 m, 4 x 4 slabs. */
export function paving(seed = 2): PBRSet {
  const s = SIZE;
  const n = 4;
  const cell = s / n;
  const dirt = fbm(s, 6, 4, seed);
  const fine = fbm(s, 96, 2, seed + 3);
  const r = makeRng(seed);
  const tint = Array.from({ length: n * n }, () => 0.85 + r() * 0.25);
  const height = new Float32Array(s * s);
  const rough = new Float32Array(s * s);
  const map = paint(s, (x, y, i) => {
    const cx = x % cell;
    const cy = y % cell;
    const edge = Math.min(cx, cy, cell - 1 - cx, cell - 1 - cy);
    const grout = edge < 2 ? 1 : 0;
    const bevel = clamp01(edge / 5);
    const t = tint[Math.floor(y / cell) * n + Math.floor(x / cell)];
    const v = (168 * t - dirt[i] * 55 + fine[i] * 18);
    height[i] = bevel * 0.8 + fine[i] * 0.2;
    rough[i] = 0.85 + dirt[i] * 0.1;
    return grout ? [70, 66, 60] : [v, v * 0.97, v * 0.92];
  });
  return set(map, height, rough, s, 4);
}

/** Kerb stones: plain concrete or the painted black-and-white bands of city roads. */
export function kerb(painted: boolean, seed = 3): PBRSet {
  const s = SIZE / 2;
  const dirt = fbm(s, 8, 3, seed);
  const height = new Float32Array(s * s);
  const rough = new Float32Array(s * s);
  // v runs along the road: one tile = 2 m, so each band is 1 m.
  const map = paint(s, (x, y, i) => {
    const band = painted ? (y < s / 2 ? 230 : 30) : 175;
    const joint = y % (s / 2) < 2 ? 0.6 : 1;
    const edge = x < s * 0.15 ? 0.75 : 1; // the sloped face is a little darker
    height[i] = (joint < 1 ? 0 : 1) * 0.5 + dirt[i] * 0.3;
    rough[i] = painted ? 0.6 : 0.9;
    const v = (band - dirt[i] * 50) * joint * edge;
    return [v, v, v * 0.96];
  });
  return set(map, height, rough, s, 2);
}

/** Grass with dry patches, as in Nairobi's parks for most of the year. One tile = 8 m. */
export function grass(seed = 4): PBRSet {
  const s = SIZE;
  const blades = fbm(s, 128, 2, seed, 0.7);
  const patches = fbm(s, 5, 4, seed + 5);
  const height = new Float32Array(s * s);
  const rough = new Float32Array(s * s);
  const green = hex('#4f7a2f');
  const dry = hex('#9a8a52');
  const soil = hex('#7a5a3a');
  const map = paint(s, (_x, _y, i) => {
    const d = clamp01((patches[i] - 0.45) * 3);
    let c = mix(green, dry, d);
    c = mix(c, soil, clamp01((patches[i] - 0.68) * 5) * 0.7);
    c = mix(c, [c[0] * 0.6, c[1] * 0.7, c[2] * 0.5], 1 - blades[i]);
    height[i] = blades[i];
    rough[i] = 0.95;
    return c;
  });
  return set(map, height, rough, s, 3);
}

/** Red murram soil, the edge of the world. One tile = 10 m. */
export function soil(seed = 5): PBRSet {
  const s = SIZE / 2;
  const n = fbm(s, 8, 5, seed);
  const fine = fbm(s, 64, 2, seed + 1);
  const height = new Float32Array(s * s);
  const rough = new Float32Array(s * s);
  const map = paint(s, (_x, _y, i) => {
    height[i] = n[i] * 0.6 + fine[i] * 0.4;
    rough[i] = 0.97;
    const g = clamp01((n[i] - 0.58) * 4);
    // Dusty, trodden urban ground: grey-brown with a hint of red murram and worn grass.
    const dusty = mix(hex('#7d7366'), hex('#8f7560'), fine[i]);
    return mix(mix(dusty, hex('#6f6a5e'), clamp01(1 - n[i] * 1.6)), hex('#5f6b3e'), g * 0.6);
  });
  return set(map, height, rough, s, 2.5);
}

/** Flat concrete roofs with stains and patches. One tile = 12 m. */
export function roof(seed = 6): PBRSet {
  const s = SIZE / 2;
  const n = fbm(s, 6, 5, seed);
  const fine = fbm(s, 64, 2, seed + 2);
  const height = new Float32Array(s * s);
  const rough = new Float32Array(s * s);
  const map = paint(s, (_x, _y, i) => {
    height[i] = fine[i];
    rough[i] = 0.9;
    const v = 150 + fine[i] * 30 - n[i] * 70;
    return [v, v * 0.97, v * 0.93];
  });
  return set(map, height, rough, s, 1.5);
}

// ---------- Building facades ----------

export const FLOOR = 3.3; // metres per storey
export const BAY = 3.4; // metres per window bay
export const TILES = 8; // bays (and floors) across one facade texture

export type FacadeKind = 'punched' | 'ribbon' | 'frame' | 'curtain';

const WINDOW_LIGHTS: string[] = ['#ffd9a0', '#ffe9c4', '#ffc684', '#fff6e4', '#d6e8ff'];

/**
 * Facade texture for one style. Covers TILES bays across and TILES floors up,
 * so lit windows at night do not repeat too obviously. The wall is near-white:
 * each building tints it with its own colour.
 */
export function facade(kind: FacadeKind, seed = 10): PBRSet {
  const s = SIZE;
  const px = s / TILES;
  const r = makeRng(seed);
  const [hc, hg] = makeCanvas(s); // height, drawn with shapes
  const [mc, mg] = makeCanvas(s); // colour
  const [rc, rg] = makeCanvas(s); // roughness
  const [gc, gg] = makeCanvas(s); // night glow
  gg.fillStyle = '#000';
  gg.fillRect(0, 0, s, s);
  const grime = fbm(s, 6, 4, seed + 3);

  const glassGradient = (y: number, h: number) => {
    const gr = mg.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#5d7183');
    gr.addColorStop(0.45, '#2b3946');
    gr.addColorStop(1, '#1b232c');
    return gr;
  };
  const lit = (x: number, y: number, w: number, h: number, chance: number) => {
    if (r() > chance) return;
    gg.fillStyle = WINDOW_LIGHTS[Math.floor(r() * WINDOW_LIGHTS.length)];
    gg.globalAlpha = 0.55 + r() * 0.45;
    gg.fillRect(x, y, w, h);
    // Curtains or blinds in some windows.
    if (r() < 0.4) {
      gg.fillStyle = '#000';
      gg.globalAlpha = 0.5;
      gg.fillRect(x, y, w, h * (0.2 + r() * 0.5));
    }
    gg.globalAlpha = 1;
  };

  if (kind === 'punched') {
    // Plastered wall with recessed windows, frames and sills.
    mg.fillStyle = '#f3efe6';
    mg.fillRect(0, 0, s, s);
    hg.fillStyle = '#c8c8c8';
    hg.fillRect(0, 0, s, s);
    rg.fillStyle = '#e0e0e0';
    rg.fillRect(0, 0, s, s);
    for (let i = 0; i < TILES; i++) {
      for (let j = 0; j < TILES; j++) {
        const x = i * px;
        const y = j * px;
        const wx = x + px * 0.2;
        const wy = y + px * 0.22;
        const ww = px * 0.6;
        const wh = px * 0.52;
        hg.fillStyle = '#707070';
        hg.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        hg.fillStyle = '#3a3a3a';
        hg.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        hg.fillStyle = '#ffffff';
        hg.fillRect(wx - 4, wy + wh + 2, ww + 8, px * 0.05); // sill
        mg.fillStyle = '#b8b4ab';
        mg.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        mg.fillStyle = glassGradient(wy, wh);
        mg.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        mg.fillStyle = '#9c978d';
        mg.fillRect(wx + ww / 2 - 1, wy + 2, 2, wh - 4); // mullion
        mg.fillStyle = '#dcd6ca';
        mg.fillRect(wx - 4, wy + wh + 2, ww + 8, px * 0.05);
        rg.fillStyle = '#1a1a1a';
        rg.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        lit(wx + 2, wy + 2, ww - 4, wh - 4, 0.4);
      }
    }
  } else if (kind === 'ribbon') {
    // Concrete spandrel bands with continuous strip windows, a 1970s office classic.
    mg.fillStyle = '#e8e2d6';
    mg.fillRect(0, 0, s, s);
    hg.fillStyle = '#d0d0d0';
    hg.fillRect(0, 0, s, s);
    rg.fillStyle = '#e6e6e6';
    rg.fillRect(0, 0, s, s);
    for (let j = 0; j < TILES; j++) {
      const y = j * px + px * 0.3;
      const h = px * 0.5;
      hg.fillStyle = '#404040';
      hg.fillRect(0, y, s, h);
      mg.fillStyle = glassGradient(y, h);
      mg.fillRect(0, y, s, h);
      rg.fillStyle = '#141414';
      rg.fillRect(0, y, s, h);
      hg.fillStyle = '#ffffff';
      hg.fillRect(0, y - px * 0.06, s, px * 0.06); // slab edge
      for (let i = 0; i < TILES * 2; i++) {
        const x = (i * px) / 2;
        mg.fillStyle = '#6b6f72';
        mg.fillRect(x, y, 2, h);
        hg.fillStyle = '#5a5a5a';
        hg.fillRect(x, y, 2, h);
        lit(x + 2, y, px / 2 - 2, h, 0.38);
      }
    }
  } else if (kind === 'frame') {
    // Exposed concrete grid with deep-set glazing.
    mg.fillStyle = '#d9d4ca';
    mg.fillRect(0, 0, s, s);
    hg.fillStyle = '#ffffff';
    hg.fillRect(0, 0, s, s);
    rg.fillStyle = '#ebebeb';
    rg.fillRect(0, 0, s, s);
    for (let i = 0; i < TILES; i++) {
      for (let j = 0; j < TILES; j++) {
        const x = i * px + px * 0.12;
        const y = j * px + px * 0.14;
        const w = px * 0.76;
        const h = px * 0.7;
        const shade = hg.createLinearGradient(0, y, 0, y + h);
        shade.addColorStop(0, '#202020');
        shade.addColorStop(1, '#404040');
        hg.fillStyle = shade;
        hg.fillRect(x, y, w, h);
        mg.fillStyle = glassGradient(y, h);
        mg.fillRect(x, y, w, h);
        mg.fillStyle = 'rgba(0,0,0,0.35)';
        mg.fillRect(x, y, w, px * 0.08); // shadow under the slab
        rg.fillStyle = '#1c1c1c';
        rg.fillRect(x, y, w, h);
        lit(x, y + px * 0.08, w, h - px * 0.08, 0.36);
      }
    }
  } else {
    // Curtain wall: reflective glass with thin aluminium mullions and spandrels.
    hg.fillStyle = '#808080';
    hg.fillRect(0, 0, s, s);
    rg.fillStyle = '#0d0d0d';
    rg.fillRect(0, 0, s, s);
    const cols = TILES * 2;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < TILES; j++) {
        const x = (i * s) / cols;
        const y = j * px;
        const tone = 70 + Math.floor(r() * 30);
        mg.fillStyle = `rgb(${tone - 25},${tone},${tone + 25})`;
        mg.fillRect(x, y, s / cols, px);
        mg.fillStyle = 'rgba(30,40,50,0.6)';
        mg.fillRect(x, y + px * 0.82, s / cols, px * 0.18); // spandrel
        lit(x + 2, y + 2, s / cols - 4, px * 0.78, 0.3);
      }
    }
    mg.fillStyle = '#a7adb2';
    rg.fillStyle = '#5a5a5a';
    hg.fillStyle = '#d0d0d0';
    for (let i = 0; i <= cols; i++) {
      const x = (i * s) / cols - 1;
      mg.fillRect(x, 0, 2, s);
      rg.fillRect(x, 0, 2, s);
      hg.fillRect(x, 0, 3, s);
    }
    for (let j = 0; j <= TILES; j++) {
      const y = j * px - 1;
      mg.fillRect(0, y, s, 3);
      rg.fillRect(0, y, s, 3);
      hg.fillRect(0, y, s, 3);
    }
  }

  // Weathering: rain streaks and grime, stronger lower down each floor.
  const streak = fbm(s, 32, 2, seed + 9);
  const colour = mg.getImageData(0, 0, s, s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const k = kind === 'curtain' ? 0.25 : 1;
      const dirt = clamp01(grime[i] * 0.55 + streak[(i + x * 7) % (s * s)] * 0.2 - 0.2) * k;
      for (let c = 0; c < 3; c++) colour.data[i * 4 + c] *= 1 - dirt * 0.45;
    }
  }
  mg.putImageData(colour, 0, 0);

  const height = fieldFrom(hc);
  const rough = fieldFrom(rc);
  return set(mc, height, rough, s, kind === 'curtain' ? 2 : 6, gc);
}

/** Ground-floor shopfronts: signboards, roller shutters and lit displays. 8 shops across, one storey tall. */
export const SHOP_WIDTH = 6;
export const SHOP_HEIGHT = 4.2;
const SIGNS = ['HARDWARE', 'PHARMACY', 'SALON', 'HOTEL', 'BUTCHERY', 'MOBILE MONEY', 'STATIONERS', 'BOUTIQUE', 'CHEMIST', 'ELECTRONICS', 'BAKERY', 'TAILOR', 'CAFE', 'SUPERMARKET', 'BOOKSHOP', 'PHONE REPAIR'];
const SIGN_COLOURS = ['#c0223f', '#1f5fae', '#13a05f', '#f2b705', '#7b2dff', '#ff6b1a', '#111111', '#e6e6e6'];

export function shopfronts(seed = 20): PBRSet {
  const w = SIZE * 2;
  const h = Math.round((SIZE / 4) * (SHOP_HEIGHT / SHOP_WIDTH) * 2);
  const shops = 8;
  const sw = w / shops;
  const r = makeRng(seed);
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
  };
  const [mc, mg] = mk();
  const [hc, hg] = mk();
  const [rc, rg] = mk();
  const [gc, gg] = mk();
  mg.fillStyle = '#d8d2c6';
  mg.fillRect(0, 0, w, h);
  hg.fillStyle = '#c0c0c0';
  hg.fillRect(0, 0, w, h);
  rg.fillStyle = '#e0e0e0';
  rg.fillRect(0, 0, w, h);
  gg.fillStyle = '#000';
  gg.fillRect(0, 0, w, h);
  const signTop = h * 0.08;
  const signH = h * 0.2;
  const openTop = signTop + signH + h * 0.04;
  for (let i = 0; i < shops; i++) {
    const x = i * sw + sw * 0.04;
    const ww = sw * 0.92;
    const colour = SIGN_COLOURS[Math.floor(r() * SIGN_COLOURS.length)];
    const text = SIGNS[Math.floor(r() * SIGNS.length)];
    // Signboard.
    mg.fillStyle = colour;
    mg.fillRect(x, signTop, ww, signH);
    hg.fillStyle = '#e8e8e8';
    hg.fillRect(x, signTop, ww, signH);
    rg.fillStyle = '#707070';
    rg.fillRect(x, signTop, ww, signH);
    mg.fillStyle = colour === '#e6e6e6' || colour === '#f2b705' ? '#111' : '#fff';
    mg.font = `bold ${Math.floor(signH * 0.55)}px Arial, sans-serif`;
    mg.textAlign = 'center';
    mg.textBaseline = 'middle';
    mg.fillText(text, x + ww / 2, signTop + signH / 2, ww * 0.9);
    if (r() < 0.6) {
      gg.fillStyle = colour;
      gg.globalAlpha = 0.6;
      gg.fillRect(x, signTop, ww, signH);
      gg.globalAlpha = 1;
    }
    const oh = h - openTop;
    if (r() < 0.35) {
      // Roller shutter.
      mg.fillStyle = '#8d9094';
      mg.fillRect(x, openTop, ww, oh);
      for (let y = openTop; y < h; y += 4) {
        mg.fillStyle = 'rgba(0,0,0,0.25)';
        mg.fillRect(x, y, ww, 1);
        hg.fillStyle = '#909090';
        hg.fillRect(x, y, ww, 2);
        hg.fillStyle = '#606060';
        hg.fillRect(x, y + 2, ww, 2);
      }
      rg.fillStyle = '#909090';
      rg.fillRect(x, openTop, ww, oh);
    } else {
      // Glass display and door, with goods inside.
      hg.fillStyle = '#404040';
      hg.fillRect(x, openTop, ww, oh);
      const g = mg.createLinearGradient(0, openTop, 0, h);
      g.addColorStop(0, '#3e4b55');
      g.addColorStop(1, '#1c2228');
      mg.fillStyle = g;
      mg.fillRect(x, openTop, ww, oh);
      for (let k = 0; k < 14; k++) {
        mg.fillStyle = SIGN_COLOURS[Math.floor(r() * SIGN_COLOURS.length)];
        mg.globalAlpha = 0.45;
        mg.fillRect(x + r() * ww * 0.9, openTop + oh * (0.35 + r() * 0.5), 4 + r() * 10, 3 + r() * 10);
      }
      mg.globalAlpha = 1;
      mg.fillStyle = '#2a2a2a';
      mg.fillRect(x + ww * 0.62, openTop, 3, oh);
      rg.fillStyle = '#151515';
      rg.fillRect(x, openTop, ww, oh);
      gg.fillStyle = r() < 0.5 ? '#ffe2b0' : '#f4f8ff';
      gg.globalAlpha = 0.5 + r() * 0.4;
      gg.fillRect(x, openTop, ww, oh);
      gg.globalAlpha = 1;
    }
    // Pillar between shops.
    mg.fillStyle = '#bdb6a8';
    mg.fillRect(i * sw - sw * 0.04, 0, sw * 0.08, h);
    hg.fillStyle = '#ffffff';
    hg.fillRect(i * sw - sw * 0.04, 0, sw * 0.08, h);
  }
  const height = fieldFrom(hc);
  const rough = fieldFrom(rc);
  // Normal map for a non-square canvas: build it at the canvas size.
  const nc = document.createElement('canvas');
  nc.width = w;
  nc.height = h;
  const ng = nc.getContext('2d')!;
  const img = ng.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = (xx: number, yy: number) => height[((yy + h) % h) * w + ((xx + w) % w)];
      const nx = (at(x - 1, y) - at(x + 1, y)) * 4;
      const ny = (at(x, y + 1) - at(x, y - 1)) * 4;
      const len = Math.hypot(nx, ny, 1);
      const i = (y * w + x) * 4;
      img.data[i] = (nx / len * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ng.putImageData(img, 0, 0);
  return {
    map: texture(mc, true),
    normalMap: texture(nc, false),
    roughnessMap: texture(paint2(rough, w, h), false),
    emissiveMap: texture(gc, true),
  };
}

function paint2(v: Float32Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  for (let i = 0; i < v.length; i++) {
    const x = clamp01(v[i]) * 255;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = x;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------- Small textures ----------

/** Kenyan number plates: white at the front, yellow at the back. Top half front, bottom half rear. */
export function numberPlate(seed: number): THREE.CanvasTexture {
  const r = makeRng(seed);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const text = `K${L[Math.floor(r() * 4) + 2]}${L[Math.floor(r() * L.length)]} ${100 + Math.floor(r() * 900)}${L[Math.floor(r() * L.length)]}`;
  for (const [y, bg] of [[0, '#f4f4f0'], [64, '#f2c418']] as const) {
    g.fillStyle = bg;
    g.fillRect(0, y, 256, 64);
    g.strokeStyle = '#111';
    g.lineWidth = 4;
    g.strokeRect(4, y + 4, 248, 56);
    g.fillStyle = '#111';
    g.font = 'bold 40px Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, y + 34);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const MATATU_NAMES = ['KASI', 'NDOTO', 'SHUJAA', 'MAJESTIC', 'NYOTA', 'BARAKA', 'UPENDO', 'MOTO MOTO', 'SAFARI', 'JUA KALI'];

/**
 * Matatu side livery: bold stripes, a name and a route number, in the street-art
 * style matatus are known for. u covers the vehicle length, v its height.
 */
export function matatuLivery(seed: number, base: string): THREE.CanvasTexture {
  const r = makeRng(seed);
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 256);
  const colours = ['#ff3d8b', '#7b2dff', '#00b3a4', '#ffb800', '#ff5a1f', '#111111', '#2de2e6', '#ffffff'];
  const pick = () => colours[Math.floor(r() * colours.length)];
  // Diagonal swooshes.
  for (let k = 0; k < 4; k++) {
    g.fillStyle = pick();
    g.globalAlpha = 0.9;
    const y = 60 + k * 34 + r() * 10;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(170, y - 50, 330, y + 50, 512, y - 20);
    g.lineTo(512, y - 4);
    g.bezierCurveTo(330, y + 66, 170, y - 34, 0, y + 14);
    g.closePath();
    g.fill();
  }
  g.globalAlpha = 1;
  // Name in a heavy outlined font.
  g.font = 'italic 900 64px Arial Black, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 8;
  g.strokeStyle = '#111';
  const name = MATATU_NAMES[Math.floor(r() * MATATU_NAMES.length)];
  g.strokeText(name, 256, 150, 420);
  g.fillStyle = pick() === '#111111' ? '#ffffff' : '#ffe14d';
  g.fillText(name, 256, 150, 420);
  // Route number and chequered band (the yellow band required on public service vehicles).
  g.fillStyle = '#f2c418';
  g.fillRect(0, 214, 512, 18);
  g.fillStyle = '#111';
  for (let x = 0; x < 512; x += 18) g.fillRect(x, 214, 9, 9), g.fillRect(x + 9, 223, 9, 9);
  g.fillStyle = '#fff';
  g.font = 'bold 30px Arial, sans-serif';
  g.fillText(String([23, 33, 46, 58, 105, 111, 125, 237][Math.floor(r() * 8)]), 470, 40);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Leaf texture with alpha, for tree canopies. */
export function leaves(seed = 30): THREE.CanvasTexture {
  const s = 256;
  const r = makeRng(seed);
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 900; i++) {
    const x = r() * s;
    const y = r() * s;
    const v = 0.6 + r() * 0.5;
    g.fillStyle = `rgb(${Math.floor(90 * v)},${Math.floor(130 * v)},${Math.floor(60 * v)})`;
    g.beginPath();
    g.ellipse(x, y, 3 + r() * 4, 1.5 + r() * 2, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Bark for trunks. */
export function bark(seed = 31): THREE.CanvasTexture {
  const s = 128;
  const n = fbm(s, 4, 4, seed);
  const lines = fbm(s, 32, 2, seed + 1);
  const c = paint(s, (x, _y, i) => {
    const v = 70 + n[i] * 40 - Math.abs(Math.sin((x / s) * Math.PI * 12 + lines[i] * 4)) * 25;
    return [v * 1.05, v * 0.85, v * 0.65];
  });
  return texture(c, true);
}

// ---------- Photo-scanned textures ----------

/**
 * Swap a procedural set for photo-scanned CC0 maps from Poly Haven (public/assets/tex).
 * The procedural maps show until the photos have loaded, so the game never waits.
 * `scale` multiplies the set's repeat: the procedural tile size over the photo's real size.
 */
export function photo(s: PBRSet, id: string, scale: number): PBRSet {
  const base = `${import.meta.env.BASE_URL}assets/tex/${id}_`;
  const swap = (t: THREE.Texture, file: string) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      t.image = img;
      t.repeat.multiplyScalar(scale);
      t.needsUpdate = true;
    };
    img.src = base + file;
  };
  swap(s.map, 'diff.jpg');
  if (lowTextures()) return s; // phones skip the relief and gloss maps
  swap(s.normalMap, 'nor_gl.jpg');
  swap(s.roughnessMap, 'rough.jpg');
  return s;
}
