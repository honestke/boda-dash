import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MAT } from './models';

/*
 * First-person interiors: a moulded dashboard with working dials, vents, radio,
 * door cards, mirror and steering wheel. Everything faces the driver, who looks
 * along +z and sits on the right (negative x).
 */

export interface Gauges {
  set(kmh: number, rpm: number, fuel: number): void;
}

interface DialSpec { x: number; y: number; r: number; max: number; step: number; label: string; red?: number; marks?: string[] }

const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;

/** Printed instrument face: white markings on black, lit from behind. */
function face(w: number, h: number, dials: DialSpec[], extra?: (g: CanvasRenderingContext2D) => void): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#08090a';
  g.fillRect(0, 0, w, h);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const d of dials) {
    const glow = g.createRadialGradient(d.x, d.y, d.r * 0.2, d.x, d.y, d.r * 1.08);
    glow.addColorStop(0, '#1a1c1f');
    glow.addColorStop(1, '#0c0d0e');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(d.x, d.y, d.r * 1.06, 0, 7);
    g.fill();
    g.strokeStyle = '#8d9398';
    g.lineWidth = d.r * 0.03;
    g.stroke();
    const n = Math.round(d.max / d.step) * (d.marks ? 1 : 2);
    for (let i = 0; i <= n; i++) {
      const v = (i / n) * d.max;
      const a = START + (i / n) * SWEEP;
      const major = !!d.marks || i % 2 === 0;
      const at = (r: number) => [d.x + Math.cos(a) * r, d.y + Math.sin(a) * r] as const;
      g.strokeStyle = d.red !== undefined && v >= d.red ? '#ff3b30' : '#f1f1ec';
      g.lineWidth = d.r * (major ? 0.03 : 0.015);
      g.beginPath();
      g.moveTo(...at(d.r * 0.97));
      g.lineTo(...at(d.r * (major ? 0.85 : 0.9)));
      g.stroke();
      if (major) {
        g.fillStyle = '#f1f1ec';
        g.font = `600 ${d.r * (d.marks ? 0.26 : 0.17)}px Arial, sans-serif`;
        g.fillText(d.marks ? (d.marks[i] ?? '') : String(Math.round(v)), ...at(d.r * 0.69));
      }
    }
    g.fillStyle = '#b8bcbf';
    g.font = `${d.r * (d.marks ? 0.22 : 0.13)}px Arial, sans-serif`;
    g.fillText(d.label, d.x, d.y + d.r * 0.42);
  }
  extra?.(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.55, roughness: 0.35 });
}

const needleMat = new THREE.MeshStandardMaterial({ color: 0xff3b1f, emissive: 0xff2a10, emissiveIntensity: 0.9 });

/** Instrument panel in its own plane: +z toward the viewer, x to the viewer's right. */
function instruments(width: number, px: [number, number], dials: DialSpec[], extra?: (g: CanvasRenderingContext2D) => void, round = false): { panel: THREE.Group; needles: ((v: number) => void)[] } {
  const k = width / px[0];
  const panel = new THREE.Group();
  const geo = round ? new THREE.CircleGeometry(width / 2, 40) : new THREE.PlaneGeometry(width, px[1] * k);
  panel.add(new THREE.Mesh(geo, face(px[0], px[1], dials, extra)));
  const needles = dials.map((d) => {
    const pivot = new THREE.Group();
    pivot.position.set((d.x - px[0] / 2) * k, (px[1] / 2 - d.y) * k, 0.003);
    const len = d.r * 0.82 * k;
    const n = new THREE.Mesh(new THREE.ConeGeometry(len * 0.035, len * 1.15, 6).rotateZ(-Math.PI / 2).translate(len * 0.42, 0, 0), needleMat);
    n.scale.z = 0.25;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(len * 0.13, len * 0.15, 0.005, 18).rotateX(Math.PI / 2), MAT.trim);
    pivot.add(n, cap);
    panel.add(pivot);
    return (v: number) => {
      pivot.rotation.z = -(START + Math.max(0, Math.min(1.04, v / d.max)) * SWEEP);
    };
  });
  return { panel, needles };
}

/** Instrument face for the motorbike, or a small bell-shaped speedometer. */
export function bikeInstruments(): { panel: THREE.Group; gauges: Gauges } {
  const { panel, needles } = instruments(0.108, [512, 512], [
    { x: 256, y: 256, r: 228, max: 140, step: 20, label: 'km/h', red: 120 },
    { x: 256, y: 404, r: 62, max: 1, step: 0.5, label: '', marks: ['E', '', 'F'] },
  ], (g) => {
    g.fillStyle = '#35c46a';
    g.font = '700 34px Arial, sans-serif';
    g.fillText('N', 160, 372);
  }, true);
  return { panel, gauges: { set: (kmh, _rpm, fuel) => (needles[0](kmh), needles[1](fuel)) } };
}

let grain: THREE.CanvasTexture | null = null;
/** Moulded-plastic grain. */
function plasticGrain(): THREE.CanvasTexture {
  if (grain) return grain;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const d = g.createImageData(128, 128);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 110 + Math.random() * 60;
    d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  grain = new THREE.CanvasTexture(c);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.repeat.set(6, 6);
  return grain;
}

/** A side profile (z forward, y up) run across the car. */
function moulding(profile: [number, number][], width: number, m: THREE.Material, bevel = 0.012): THREE.Mesh {
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 });
  g.translate(0, 0, -(width - bevel * 2) / 2).rotateY(-Math.PI / 2);
  return new THREE.Mesh(g, m);
}

function radioFace(): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0b0d10';
  g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#12324a';
  g.fillRect(16, 16, 480, 150);
  g.fillStyle = '#d8f1ff';
  g.font = '700 64px Arial, sans-serif';
  g.fillText('FM 98.4', 40, 90);
  g.font = '30px Arial, sans-serif';
  g.fillStyle = '#8fc6e6';
  g.fillText('Nairobi · Bluetooth', 40, 140);
  g.textAlign = 'center';
  g.fillStyle = '#c9ced2';
  g.font = '600 26px Arial, sans-serif';
  ['1', '2', '3', '4', 'AM', 'FM'].forEach((k, i) => {
    g.strokeStyle = '#3a4046';
    g.strokeRect(20 + i * 80, 186, 70, 48);
    g.fillText(k, 55 + i * 80, 219);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.5, roughness: 0.25 });
}

export interface CarInterior {
  group: THREE.Group;
  wheel: THREE.Group;
  rim: number; // steering wheel radius
  gauges: Gauges;
}

/** Interior for a car, pickup or matatu. `dash` is the top edge of the dashboard nearest the driver. */
export function carInterior(o: { width: number; dash: THREE.Vector3; driverX: number; roofY: number; seatY: number; topSpeed: number; van: boolean; glass: { front: [number, number]; rear: [number, number]; w0: number; w1: number }; beltY: number }): CarInterior {
  const group = new THREE.Group();
  const soft = new THREE.MeshStandardMaterial({ color: 0x1d1e20, roughness: 0.82, bumpMap: plasticGrain(), bumpScale: 0.6 });
  const lower = new THREE.MeshStandardMaterial({ color: 0x4d4a45, roughness: 0.85, bumpMap: plasticGrain(), bumpScale: 0.5 });
  const lining = new THREE.MeshStandardMaterial({ color: 0xb9b3a6, roughness: 0.96 });
  const gloss = new THREE.MeshPhysicalMaterial({ color: 0x0c0d0e, roughness: 0.18, clearcoat: 1 });
  const { x: _x, y: Y, z: Z } = o.dash;
  const add = (m: THREE.Object3D, x: number, y: number, z: number, rx = 0) => {
    m.position.set(x, y, z);
    m.rotation.x = rx;
    group.add(m);
    return m;
  };
  const slab = (w: number, h: number, d: number, m: THREE.Material, r = 0.01) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), m);
  const inner = o.width - 0.24;
  const deep = o.glass.front[0] - Z - (o.van ? 0.14 : 0.04);

  // Dashboard: padded top, a glossy band, and a paler lower half with a knee shelf.
  add(moulding([[deep, -0.03], [deep * 0.5, 0.012], [0.04, 0.0], [0.0, -0.035], [0.03, -0.075], [deep, -0.1]], inner, soft), 0, Y, Z);
  add(moulding([[0.2, -0.075], [0.035, -0.08], [0.03, -0.125], [0.2, -0.13]], inner - 0.02, gloss, 0.004), 0, Y, Z);
  add(moulding([[0.4, -0.125], [0.03, -0.13], [0.0, -0.17], [0.02, -0.3], [0.1, -0.42], [0.4, -0.42]], inner, lower), 0, Y, Z);

  // Instrument binnacle.
  const dx = o.driverX;
  const top = o.topSpeed;
  const { panel, needles } = instruments(0.31, [1024, 420], [
    { x: 300, y: 215, r: 180, max: 8, step: 1, label: 'x1000 r/min', red: 6.5 },
    { x: 700, y: 215, r: 180, max: top, step: 20, label: 'km/h' },
    { x: 932, y: 290, r: 66, max: 1, step: 0.5, label: '', marks: ['E', '', 'F'] },
    { x: 92, y: 290, r: 66, max: 1, step: 0.5, label: '', marks: ['C', '', 'H'] },
  ], (g) => {
    g.fillStyle = '#35c46a';
    g.font = '40px Arial, sans-serif';
    g.fillText('◄', 455, 60);
    g.fillText('►', 548, 60);
    g.fillStyle = '#0e2230';
    g.fillRect(436, 300, 130, 62);
    g.fillStyle = '#bfe4f7';
    g.font = '600 30px Arial, sans-serif';
    g.fillText('142 807', 501, 332);
  });
  panel.rotation.set(0, Math.PI, 0);
  const pod = new THREE.Group();
  pod.add(panel);
  const backing = slab(0.36, 0.21, 0.01, MAT.trim, 0.004);
  backing.position.set(0, -0.025, 0.012);
  pod.add(backing);
  const hood = new THREE.Shape();
  hood.moveTo(-0.185, -0.075).lineTo(-0.185, 0.02).quadraticCurveTo(-0.18, 0.085, -0.1, 0.09).lineTo(0.1, 0.09).quadraticCurveTo(0.18, 0.085, 0.185, 0.02).lineTo(0.185, -0.075).closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.16, -0.062).lineTo(-0.16, 0.018).quadraticCurveTo(-0.155, 0.064, -0.095, 0.067).lineTo(0.095, 0.067).quadraticCurveTo(0.155, 0.064, 0.16, 0.018).lineTo(0.16, -0.062).closePath();
  hood.holes.push(hole);
  const cowl = new THREE.Mesh(new THREE.ExtrudeGeometry(hood, { depth: 0.11, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 3, curveSegments: 10 }), soft);
  cowl.position.z = -0.085;
  pod.add(cowl);
  add(pod, dx, Y + 0.066, Z + 0.1, 0.2);

  // Air vents: a frame with angled slats.
  for (const x of [-inner / 2 + 0.1, -0.075, 0.075, inner / 2 - 0.1]) {
    add(slab(0.135, 0.07, 0.03, MAT.trim, 0.012), x, Y - 0.1, Z + 0.035);
    for (let k = 0; k < 4; k++) add(slab(0.115, 0.004, 0.022, soft, 0.0015), x, Y - 0.122 + k * 0.0145, Z + 0.021, 0.45);
    add(slab(0.012, 0.012, 0.012, MAT.chrome, 0.003), x, Y - 0.1, Z + 0.013);
  }
  // Centre stack: radio, heater knobs and a hazard button.
  add(slab(0.29, 0.25, 0.05, gloss, 0.015), 0, Y - 0.27, Z + 0.015, 0.06);
  const radio = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), radioFace());
  radio.rotation.set(0, Math.PI, 0);
  const holder = new THREE.Group();
  holder.add(radio);
  add(holder, 0, Y - 0.215, Z - 0.015, 0.06);
  for (const x of [-0.125, 0.125]) add(new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.022, 24).rotateX(Math.PI / 2), MAT.chrome), x, Y - 0.215, Z - 0.02);
  for (const x of [-0.08, 0, 0.08]) {
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.027, 0.024, 28).rotateX(Math.PI / 2), MAT.plastic), x, Y - 0.335, Z - 0.012);
    add(slab(0.004, 0.018, 0.004, lining, 0.001), x, Y - 0.327, Z - 0.026);
  }
  add(slab(0.028, 0.016, 0.01, MAT.tail, 0.003), 0, Y - 0.145, Z + 0.0);
  // Glovebox and its catch on the passenger side.
  add(slab(0.4, 0.15, 0.02, lower, 0.012), -dx + 0.03, Y - 0.245, Z + 0.002, -0.14);
  add(slab(0.07, 0.018, 0.01, MAT.trim, 0.004), -dx + 0.03, Y - 0.19, Z - 0.012);
  // Gear lever and console.
  add(slab(0.22, 0.12, 0.7, soft, 0.03), 0, o.seatY + 0.02, Z - 0.3);
  add(new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.1, 16), MAT.seat), 0, o.seatY + 0.12, Z - 0.22);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.18, 10), MAT.chrome), 0, o.seatY + 0.2, Z - 0.225, -0.12);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.026, 20, 14), MAT.trim), 0, o.seatY + 0.3, Z - 0.237);

  // Doors: card, armrest and pull handle. Kept below the glass.
  for (const s of [-1, 1]) {
    const x = s * (o.width / 2 - 0.125);
    add(slab(0.05, 0.5, 1.25, lower, 0.02), x, Y - 0.24, Z - 0.6);
    add(slab(0.05, 0.045, 1.25, soft, 0.02), x - s * 0.004, Y + 0.0, Z - 0.6);
    add(slab(0.08, 0.05, 0.42, soft, 0.02), x - s * 0.04, Y - 0.2, Z - 0.6);
    add(slab(0.012, 0.022, 0.1, MAT.chrome, 0.005), x - s * 0.03, Y - 0.08, Z - 0.3);
  }

  // Headlining, windscreen and door pillars, sun visors and the mirror.
  const { front, rear, w0, w1 } = o.glass;
  add(slab(w1 * 2 - 0.02, 0.03, front[1] - rear[1] - 0.02, lining, 0.012), 0, o.roofY, (front[1] + rear[1]) / 2);
  const post = (x0: number, z0: number, x1: number, z1: number, r: number, m: THREE.Material) => {
    const a = new THREE.Vector3(x0, o.beltY - 0.04, z0);
    const b = new THREE.Vector3(x1, o.roofY + 0.01, z1);
    const bar = new THREE.Mesh(new THREE.CapsuleGeometry(r, a.distanceTo(b), 4, 12), m);
    bar.position.copy(a).add(b).multiplyScalar(0.5);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    group.add(bar);
  };
  for (const s of [-1, 1]) {
    post(s * (w0 - 0.05), front[0] - 0.13, s * (w1 - 0.04), front[1] - 0.1, 0.03, lining);
    post(s * (w0 - 0.03), Z - 0.95, s * (w1 - 0.03), Z - 1.0, 0.04, lining);
  }
  add(slab(w1 * 2 - 0.06, 0.05, 0.06, lining, 0.02), 0, o.roofY - 0.012, front[1] - 0.04);
  const screenTop = front[1] - 0.1;
  for (const x of [dx, -dx]) add(slab(0.34, 0.014, 0.13, lining, 0.006), x * 0.8, o.roofY - 0.03, screenTop + 0.02, -0.25);
  const mirror = new THREE.Group();
  mirror.add(slab(0.23, 0.066, 0.022, MAT.trim, 0.011));
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.212, 0.05), new THREE.MeshStandardMaterial({ color: 0xcfd8de, metalness: 1, roughness: 0.04 }));
  glass.rotation.y = Math.PI;
  glass.position.z = -0.0115;
  mirror.add(glass);
  mirror.rotation.y = 0.22;
  add(mirror, 0, o.roofY - 0.1, screenTop + 0.05).rotation.y = -0.25;
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.09, 8), MAT.trim), 0, o.roofY - 0.045, screenTop + 0.07);

  // Steering wheel: leather rim, three spokes, padded boss and stalks.
  const wheel = new THREE.Group();
  const rim = o.van ? 0.2 : 0.185;
  const leather = new THREE.MeshStandardMaterial({ color: 0x151516, roughness: 0.55, bumpMap: plasticGrain(), bumpScale: 0.8 });
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(rim, 0.0155, 14, 56), leather));
  for (const a of [Math.PI, 0, -Math.PI / 2]) {
    const spoke = slab(rim * 0.72, a === -Math.PI / 2 ? 0.045 : 0.036, 0.014, MAT.plastic, 0.006);
    spoke.position.set(Math.cos(a) * rim * 0.6, Math.sin(a) * rim * 0.6 - (a === -Math.PI / 2 ? 0 : 0.012), 0.012);
    spoke.rotation.z = a;
    wheel.add(spoke);
  }
  const boss = slab(0.135, 0.11, 0.045, soft, 0.022);
  boss.position.set(0, -0.012, 0.006);
  const badge = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0028, 8, 28), MAT.chrome);
  badge.position.set(0, -0.008, -0.018);
  wheel.add(boss, badge);
  add(wheel, dx, Y + 0.005, Z - 0.13, 0.42);
  const column = new THREE.Group();
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.22, 20).rotateX(Math.PI / 2), soft);
  tube.position.z = 0.12;
  column.add(tube);
  for (const s of [-1, 1]) {
    const stalk = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.13, 4, 8).rotateZ(Math.PI / 2 + s * 0.12), MAT.trim);
    stalk.position.set(s * 0.1, 0.012, 0.055);
    column.add(stalk);
  }
  add(column, dx, Y + 0.005, Z - 0.13, 0.42);

  needles[3](0.5);
  return {
    group, wheel, rim,
    gauges: { set: (kmh, rpm, fuel) => (needles[0](rpm), needles[1](kmh), needles[2](fuel)) },
  };
}
