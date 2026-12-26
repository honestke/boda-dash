import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** One cross-section of a lofted shape: half width, and depth to the front and back of its centre. */
export interface Ring {
  y: number;
  w: number;
  f: number;
  b: number;
  x?: number;
  z?: number;
  p?: number; // 2 is an ellipse; higher is squarer
}

export const ring = (y: number, w: number, f = w, b = f, z = 0, p = 2, x = 0): Ring => ({ y, w, f, b, z, p, x });

const cubic = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** A smooth skin over a stack of cross-sections (y up, front +z), closed at both ends unless `open`. */
export function loft(rings: Ring[], seg = 16, sub = 3, fold = 0, open = false): THREE.BufferGeometry {
  const src = rings[0].y > rings[rings.length - 1].y ? [...rings].reverse() : rings;
  const rows: Required<Ring>[] = [];
  const full = src.map((r) => ({ x: 0, z: 0, p: 2, ...r }));
  const keys = ['y', 'w', 'f', 'b', 'x', 'z', 'p'] as const;
  for (let i = 0; i < full.length - 1; i++) {
    const [a, b, c, d] = [full[Math.max(0, i - 1)], full[i], full[i + 1], full[Math.min(full.length - 1, i + 2)]];
    for (let k = 0; k < sub; k++) {
      const r = {} as Required<Ring>;
      for (const key of keys) r[key] = cubic(a[key], b[key], c[key], d[key], k / sub);
      for (const key of ['w', 'f', 'b'] as const) r[key] = Math.max(0.0005, r[key]);
      rows.push(r);
    }
  }
  rows.push(full[full.length - 1]);

  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const y0 = rows[0].y;
  const span = rows[rows.length - 1].y - y0 || 1;
  // Start the seam at the back, where it is least visible.
  for (const r of rows) {
    for (let j = 0; j <= seg; j++) {
      const a = -Math.PI / 2 + ((j % seg) / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const e = 2 / r.p;
      const k = 1 + fold * (Math.sin(r.y * 90 + a * 3) * 0.6 + Math.sin(r.y * 47 - a * 5 + 1.3) * 0.4);
      pos.push(r.x + Math.sign(c) * Math.abs(c) ** e * r.w * k, r.y, r.z + Math.sign(s) * Math.abs(s) ** e * (s > 0 ? r.f : r.b) * k);
      uv.push(1 - j / seg, (r.y - y0) / span);
    }
  }
  const n = seg + 1;
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * n + j;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  if (!open) {
    for (const [row, top] of [[0, false], [rows.length - 1, true]] as const) {
      const r = rows[row];
      const c = pos.length / 3;
      pos.push(r.x, r.y, r.z);
      uv.push(0.5, top ? 1 : 0);
      for (let j = 0; j < seg; j++) {
        const a = row * n + j;
        if (top) idx.push(a, c, a + 1);
        else idx.push(a, a + 1, c);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  smoothNormals(g);
  return g;
}

/** Vertex normals that match wherever two vertices share a position, so seams do not show. */
export function smoothNormals(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.computeVertexNormals();
  const p = g.attributes.position;
  const nrm = g.attributes.normal;
  const sums = new Map<string, THREE.Vector3>();
  const key = (i: number) => `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const k = key(i);
    const s = sums.get(k);
    v.fromBufferAttribute(nrm, i);
    if (s) s.add(v);
    else sums.set(k, v.clone());
  }
  for (let i = 0; i < p.count; i++) {
    v.copy(sums.get(key(i))!).normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** Fill a geometry with one vertex colour. */
export function tint(g: THREE.BufferGeometry, r: number, gr = r, b = r): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([r, gr, b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** Merge parts that may or may not be indexed. */
export function join(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
}
