import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type City, cellSize, makeRng } from './logic';

const WARM_WALLS = [0xe8d5b5, 0xd98e5f, 0xc9b79c, 0xf0e2c8, 0x9fb7a5, 0xdcb36b, 0xb8a48d, 0xe6a57e, 0xc7d3c0];
const GLASS_WALLS = [0x8fb3c9, 0x9aa7b4, 0x7f9db5, 0xa9b8c2, 0x6f8fa8];
const NEON = [0xff3d8b, 0x2de2e6, 0xa6ff3d, 0xffa62b, 0xb36bff];
const FLOOR = 3; // metres per storey
const BAY = 3.2; // metres per window bay
const TILES = 8; // window bays across the window texture

export interface CityView {
  group: THREE.Group;
  setNight(night: number): void; // 0 day .. 1 full night
}

/** Canvas textures for building fronts: wall with windows, and which windows glow at night. */
function windowTextures(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const tiles = TILES;
  const px = 32;
  const size = tiles * px;
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return [c, c.getContext('2d')!] as const;
  };
  const [wallCanvas, wall] = make();
  const [glowCanvas, glow] = make();
  wall.fillStyle = '#ffffff';
  wall.fillRect(0, 0, size, size);
  glow.fillStyle = '#000000';
  glow.fillRect(0, 0, size, size);

  const rng = makeRng(5);
  const lit = ['#ffd28a', '#ffe7b0', '#ffb86b', '#fff3d6', '#9fd0ff'];
  for (let i = 0; i < tiles; i++) {
    for (let j = 0; j < tiles; j++) {
      const x = i * px;
      const y = j * px;
      wall.fillStyle = '#3e4d5f';
      wall.fillRect(x + 7, y + 7, 18, 15);
      wall.fillStyle = 'rgba(255,255,255,0.18)';
      wall.fillRect(x + 7, y + 7, 18, 4);
      wall.fillStyle = '#cfc6b8';
      wall.fillRect(x + 5, y + 22, 22, 3);
      if (rng() < 0.4) {
        glow.fillStyle = lit[Math.floor(rng() * lit.length)];
        glow.fillRect(x + 7, y + 7, 18, 15);
      }
    }
  }
  const finish = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: finish(wallCanvas), glow: finish(glowCanvas) };
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, mats.length));
  mats.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = mats.length;
  return mesh;
}

const tmpQ = new THREE.Quaternion();
const one = new THREE.Vector3(1, 1, 1);
function at(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rotY = 0): THREE.Matrix4 {
  tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), tmpQ, sx === 1 && sy === 1 && sz === 1 ? one : new THREE.Vector3(sx, sy, sz));
}

/** Static city: ground, roads, pavements, buildings, lights, signs, trees and hills. */
export function buildCity(city: City): CityView {
  const group = new THREE.Group();
  const { size } = city;
  const { roadWidth, blocks: n, blockSize } = city.config;
  const cell = cellSize(city.config);
  const rng = makeRng(city.buildings.length * 31 + Math.round(size));
  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  // Ground and road.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(size + 900, size + 900),
    new THREE.MeshStandardMaterial({ color: 0xb98d5e }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(size / 2, -0.03, size / 2);
  ground.receiveShadow = true;
  group.add(ground);

  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(size + roadWidth, size + roadWidth),
    new THREE.MeshStandardMaterial({ color: 0x3d4045, roughness: 0.92 }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(size / 2, 0, size / 2);
  road.receiveShadow = true;
  group.add(road);

  // Pavements.
  const pavement = instanced(
    unitBox,
    new THREE.MeshStandardMaterial({ color: 0xb9b0a2 }),
    city.blocks.map((b) => at(b.x, b.h / 2, b.z, b.w, b.h, b.d)),
  );
  pavement.receiveShadow = true;
  group.add(pavement);

  // Kerb edge, a little darker than the pavement.
  const kerb = instanced(
    unitBox,
    new THREE.MeshStandardMaterial({ color: 0x8c857a }),
    city.blocks.map((b) => at(b.x, 0.12, b.z, b.w + 0.3, 0.24, b.d + 0.3)),
  );
  group.add(kerb);

  // Centre line dashes and zebra crossings.
  const marks: THREE.Matrix4[] = [];
  const dashLen = 2.2;
  for (let k = 0; k <= n; k++) {
    for (let j = 0; j < n; j++) {
      const from = j * cell + roadWidth / 2 + 3.5;
      const to = (j + 1) * cell - roadWidth / 2 - 3.5;
      for (let s = from; s + dashLen <= to; s += dashLen * 2) {
        const mid = s + dashLen / 2;
        marks.push(at(k * cell, 0.02, mid, 0.22, 0.02, dashLen));
        marks.push(at(mid, 0.02, k * cell, dashLen, 0.02, 0.22));
      }
    }
  }
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const jx = i * cell;
      const jz = j * cell;
      const reach = roadWidth / 2 + 1.6;
      for (const side of [-1, 1]) {
        for (let s = -roadWidth / 2 + 0.9; s <= roadWidth / 2 - 0.9; s += 1.1) {
          const zc = jz + side * reach;
          if (zc > 0 && zc < size) marks.push(at(jx + s, 0.02, zc, 0.55, 0.02, 2.2));
          const xc = jx + side * reach;
          if (xc > 0 && xc < size) marks.push(at(xc, 0.02, jz + s, 2.2, 0.02, 0.55));
        }
      }
    }
  }
  group.add(instanced(unitBox, new THREE.MeshStandardMaterial({ color: 0xd9d5c8, roughness: 0.9 }), marks));

  // Buildings: one merged mesh with window bays mapped to real wall sizes.
  const { map, glow } = windowTextures();
  const parts: THREE.BufferGeometry[] = [];
  const colour = new THREE.Color();
  for (const b of city.buildings) {
    const g = new THREE.BoxGeometry(b.w, b.h, b.d);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const ox = Math.floor(rng() * 8);
    const oy = Math.floor(rng() * 8);
    for (let face = 0; face < 6; face++) {
      for (let v = 0; v < 4; v++) {
        const idx = face * 4 + v;
        let u = uv.getX(idx);
        let w = uv.getY(idx);
        if (face < 2) {
          u *= Math.max(1, Math.round(b.d / BAY)) / TILES;
          w *= b.h / FLOOR / TILES;
        } else if (face < 4) {
          u = 0.01;
          w = 0.01; // roof: plain wall colour
        } else {
          u *= Math.max(1, Math.round(b.w / BAY)) / TILES;
          w *= b.h / FLOOR / TILES;
        }
        uv.setXY(idx, u + ox / TILES, w + oy / TILES);
      }
    }
    const tower = b.h >= 24;
    colour.setHex(tower ? GLASS_WALLS[Math.floor(rng() * GLASS_WALLS.length)] : WARM_WALLS[Math.floor(rng() * WARM_WALLS.length)]);
    const roof = colour.clone().multiplyScalar(0.62);
    const colours = new Float32Array(24 * 3);
    for (let i = 0; i < 24; i++) {
      const c = i >= 8 && i < 12 ? roof : colour;
      colours.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    g.translate(b.x, 0.3 + b.h / 2, b.z);
    parts.push(g);
  }
  const buildingMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map,
    emissiveMap: glow,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.85,
  });
  const buildings = new THREE.Mesh(mergeGeometries(parts), buildingMat);
  buildings.castShadow = buildings.receiveShadow = true;
  group.add(buildings);
  parts.forEach((p) => p.dispose());

  // Rooftop water tanks and air-con boxes.
  const tanks: THREE.Matrix4[] = [];
  const acs: THREE.Matrix4[] = [];
  for (const b of city.buildings) {
    const top = 0.3 + b.h;
    if (rng() < 0.55) tanks.push(at(b.x + (rng() - 0.5) * (b.w - 2), top + 0.7, b.z + (rng() - 0.5) * (b.d - 2)));
    if (rng() < 0.5) acs.push(at(b.x + (rng() - 0.5) * (b.w - 2), top + 0.4, b.z + (rng() - 0.5) * (b.d - 2), 1.2, 0.8, 0.9));
  }
  const tankMesh = instanced(new THREE.CylinderGeometry(0.75, 0.75, 1.4, 10), new THREE.MeshStandardMaterial({ color: 0x1d1f22 }), tanks);
  const acMesh = instanced(unitBox, new THREE.MeshStandardMaterial({ color: 0xa8acaf }), acs);
  tankMesh.castShadow = acMesh.castShadow = true;
  group.add(tankMesh, acMesh);

  // Neon strips on taller buildings, brighter at night.
  const neonMats: THREE.Matrix4[] = [];
  const neonColours: number[] = [];
  for (const b of city.buildings) {
    if (b.h < 12 || rng() > 0.45) continue;
    const c = NEON[Math.floor(rng() * NEON.length)];
    const facesX = rng() < 0.5;
    const sign = rng() < 0.5 ? -1 : 1;
    const len = Math.min(b.h * 0.7, 18);
    if (facesX) {
      const x = b.x + sign * (b.w / 2 + 0.08);
      neonMats.push(at(x, 0.3 + b.h - len / 2 - 1, b.z + (b.d / 2 - 0.8) * (rng() < 0.5 ? -1 : 1), 0.15, len, 0.35));
      neonMats.push(at(x, 0.3 + b.h - 0.6, b.z, 0.15, 0.35, b.d * 0.9));
    } else {
      const z = b.z + sign * (b.d / 2 + 0.08);
      neonMats.push(at(b.x + (b.w / 2 - 0.8) * (rng() < 0.5 ? -1 : 1), 0.3 + b.h - len / 2 - 1, z, 0.35, len, 0.15));
      neonMats.push(at(b.x, 0.3 + b.h - 0.6, z, b.w * 0.9, 0.35, 0.15));
    }
    neonColours.push(c, c);
  }
  const neonMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const neon = instanced(unitBox, neonMat, neonMats);
  neonColours.forEach((c, i) => neon.setColorAt(i, colour.setHex(c)));
  group.add(neon);

  // Street lights on every block corner, with a soft pool of light on the road.
  const poles: THREE.Matrix4[] = [];
  const arms: THREE.Matrix4[] = [];
  const bulbs: THREE.Matrix4[] = [];
  const pools: THREE.Matrix4[] = [];
  const inset = blockSize / 2 - 0.6;
  for (const b of city.blocks) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = b.x + sx * inset;
        const pz = b.z + sz * inset;
        const ang = Math.atan2(sx, sz);
        poles.push(at(px, 3.1, pz, 1, 1, 1));
        const ax = px + Math.sin(ang) * 0.8;
        const az = pz + Math.cos(ang) * 0.8;
        arms.push(at(ax, 5.8, az, 0.12, 0.12, 1.7, ang));
        const bx = px + Math.sin(ang) * 1.6;
        const bz = pz + Math.cos(ang) * 1.6;
        bulbs.push(at(bx, 5.65, bz, 0.5, 0.18, 0.7, ang));
        pools.push(at(bx + Math.sin(ang) * 1.5, 0.035, bz + Math.cos(ang) * 1.5));
      }
    }
  }
  const poleMesh = instanced(new THREE.CylinderGeometry(0.09, 0.13, 5.6, 6), new THREE.MeshStandardMaterial({ color: 0x4a4e54 }), poles);
  const armMesh = instanced(unitBox, new THREE.MeshStandardMaterial({ color: 0x4a4e54 }), arms);
  poleMesh.castShadow = true;
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8, toneMapped: false });
  const poolGeo = new THREE.CircleGeometry(5.5, 24).rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({
    color: 0xffc77a,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(poleMesh, armMesh, instanced(unitBox, bulbMat, bulbs), instanced(poolGeo, poolMat, pools));

  // Trees: green and jacaranda purple, kept clear of buildings and lamp posts.
  const trees: THREE.Vector3[] = [];
  for (const b of city.blocks) {
    for (let t = 0; t < 5; t++) {
      const side = Math.floor(rng() * 4);
      const along = (rng() - 0.5) * (b.w - 6);
      const edge = b.w / 2 - 0.7;
      const p =
        side === 0 ? new THREE.Vector3(b.x + along, 0.3, b.z - edge)
        : side === 1 ? new THREE.Vector3(b.x + along, 0.3, b.z + edge)
        : side === 2 ? new THREE.Vector3(b.x - edge, 0.3, b.z + along)
        : new THREE.Vector3(b.x + edge, 0.3, b.z + along);
      const clear = city.buildings.every(
        (h) => Math.abs(p.x - h.x) > h.w / 2 + 1 || Math.abs(p.z - h.z) > h.d / 2 + 1,
      );
      if (clear) trees.push(p);
    }
    // Small parks: fill empty lots with a few trees.
    for (const a of [-1, 1]) {
      for (const c of [-1, 1]) {
        const lx = b.x + (a * b.w) / 4;
        const lz = b.z + (c * b.d) / 4;
        const empty = city.buildings.every((h) => Math.abs(lx - h.x) > 1 || Math.abs(lz - h.z) > 1);
        if (empty) {
          for (let t = 0; t < 3; t++) trees.push(new THREE.Vector3(lx + (rng() - 0.5) * 6, 0.3, lz + (rng() - 0.5) * 6));
        }
      }
    }
  }
  const trunks = instanced(
    new THREE.CylinderGeometry(0.15, 0.22, 1.8, 6),
    new THREE.MeshStandardMaterial({ color: 0x6b4a2f }),
    trees.map((p) => at(p.x, p.y + 0.9, p.z)),
  );
  const crowns = instanced(
    new THREE.IcosahedronGeometry(1.25, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true }),
    trees.map((p) => {
      const s = 0.8 + rng() * 0.6;
      return at(p.x, p.y + 2.5, p.z, s, s * 0.9, s, rng() * 6);
    }),
  );
  trees.forEach((_, i) => crowns.setColorAt(i, colour.setHex(rng() < 0.25 ? 0x9a72d6 : rng() < 0.5 ? 0x4f8a3c : 0x5f9a46)));
  trunks.castShadow = crowns.castShadow = true;
  group.add(trunks, crowns);

  // Hills on the horizon.
  const hills: THREE.Matrix4[] = [];
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rng() * 0.2;
    const r = size * 0.9 + 120 + rng() * 80;
    const s = 40 + rng() * 60;
    hills.push(at(size / 2 + Math.cos(a) * r, 0, size / 2 + Math.sin(a) * r, s, 18 + rng() * 40, s, rng() * 6));
  }
  group.add(instanced(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x7c6a58, flatShading: true }), hills));

  return {
    group,
    setNight(night: number) {
      buildingMat.emissiveIntensity = night * 0.75;
      neonMat.color.setScalar(0.55 + night * 1.4);
      bulbMat.color.setRGB(0.6 + night * 1.4, 0.56 + night * 1.2, 0.45 + night * 0.9);
      poolMat.opacity = night * 0.09;
    },
  };
}

// ---------- Sky and light ----------

export interface Environment {
  sun: THREE.DirectionalLight;
  update(daylight: number, focus: THREE.Vector3): number; // returns night 0..1
}

const DAY_SKY = new THREE.Color(0x8fc8ee);
const DUSK_SKY = new THREE.Color(0xf09a62);
const NIGHT_SKY = new THREE.Color(0x0b1028);

export function createEnvironment(scene: THREE.Scene): Environment {
  const sky = new THREE.Color();
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 90, 420);

  const hemi = new THREE.HemisphereLight(0xfff1dc, 0x5a4a3a, 1.3);
  const sun = new THREE.DirectionalLight(0xffe2b8, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -60;
  sc.right = sc.top = 60;
  sc.near = 1;
  sc.far = 220;
  scene.add(hemi, sun, sun.target);

  // Stars on a big dome, fading in after dusk.
  const starPos: number[] = [];
  const r = makeRng(77);
  for (let i = 0; i < 900; i++) {
    const theta = r() * Math.PI * 2;
    const phi = Math.acos(r() * 0.95);
    starPos.push(Math.sin(phi) * Math.cos(theta) * 600, Math.cos(phi) * 600, Math.sin(phi) * Math.sin(theta) * 600);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  const moonColour = new THREE.Color(0x8aa4ff);
  const sunColour = new THREE.Color();

  return {
    sun,
    update(d, focus) {
      if (d > 0.5) sky.copy(DUSK_SKY).lerp(DAY_SKY, (d - 0.5) * 2);
      else sky.copy(NIGHT_SKY).lerp(DUSK_SKY, Math.pow(d * 2, 1.5));
      (scene.fog as THREE.Fog).color.copy(sky);

      const night = 1 - THREE.MathUtils.smoothstep(d, 0.2, 0.6);
      sunColour.setHSL(0.08, 0.8, 0.55 + d * 0.35);
      sun.color.copy(sunColour).lerp(moonColour, night);
      sun.intensity = 0.35 + 2.1 * d;
      hemi.intensity = 0.35 + 1.0 * d;
      hemi.color.setHSL(0.6 - 0.5 * d, 0.5, 0.55 + 0.25 * d);
      starMat.opacity = Math.max(0, 1 - d * 2.5);
      stars.position.copy(focus);

      const elevation = 0.35 + d * 0.9;
      sun.position.set(focus.x + Math.cos(elevation) * 70, Math.sin(elevation) * 90 + 10, focus.z + 35);
      sun.target.position.copy(focus);
      return night;
    },
  };
}

// ---------- Bike ----------

export interface BikeModel {
  root: THREE.Group;
  tilt: THREE.Group;
  parcel: THREE.Mesh;
  setParcel(kind: 'standard' | 'express' | 'fragile' | null): void;
  spin(distance: number): void;
  update(night: number, boosting: boolean, t: number): void;
}

/** A low-poly motorbike taxi with rider. Faces +z. */
export function buildBike(): BikeModel {
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  root.add(tilt);

  const mat = (color: number) => new THREE.MeshStandardMaterial({ color, flatShading: true });
  const box = (w: number, h: number, d: number, color: number, x: number, y: number, z: number, parent: THREE.Object3D = tilt) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };

  box(0.35, 0.35, 1.6, 0xd7263d, 0, 0.75, 0);
  box(0.5, 0.18, 0.85, 0x1d1d1f, 0, 0.98, -0.25);
  box(0.42, 0.52, 0.32, 0xd7263d, 0, 1.0, 0.65);
  box(0.9, 0.06, 0.06, 0x2b2b2b, 0, 1.3, 0.75);
  box(0.12, 0.12, 0.7, 0x777777, 0.22, 0.55, -0.55); // exhaust

  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff4c2, toneMapped: false });
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.05), lampMat);
  lamp.position.set(0, 1.05, 0.82);
  tilt.add(lamp);
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a, toneMapped: false });
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.05), tailMat);
  tail.position.set(0, 0.95, -0.92);
  tilt.add(tail);

  const wheels: THREE.Mesh[] = [];
  for (const z of [0.75, -0.75]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.22, 14), mat(0x1a1a1a));
    w.rotation.z = Math.PI / 2;
    w.position.set(0, 0.42, z);
    w.castShadow = true;
    w.add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.5, 0.08), mat(0x9a9a9a)));
    tilt.add(w);
    wheels.push(w);
  }

  // Rider in a reflective vest and helmet.
  box(0.5, 0.65, 0.32, 0x8bd450, 0, 1.45, -0.15);
  box(0.52, 0.08, 0.34, 0xf0f0f0, 0, 1.4, -0.15); // reflective band
  box(0.16, 0.5, 0.16, 0x2e3a59, -0.18, 1.05, 0.05);
  box(0.16, 0.5, 0.16, 0x2e3a59, 0.18, 1.05, 0.05);
  box(0.12, 0.12, 0.6, 0x8bd450, -0.3, 1.5, 0.25);
  box(0.12, 0.12, 0.6, 0x8bd450, 0.3, 1.5, 0.25);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), mat(0xf5b700));
  helmet.position.set(0, 1.98, -0.1);
  helmet.castShadow = true;
  tilt.add(helmet);
  box(0.3, 0.1, 0.05, 0x22303d, 0, 1.97, 0.13); // visor

  const parcel = box(0.62, 0.46, 0.52, 0xb07a45, 0, 1.26, -0.82);
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.07, 0.09), mat(0xe8d9b0));
  strap.position.y = 0.05;
  parcel.add(strap);
  parcel.visible = false;
  const parcelMat = parcel.material as THREE.MeshStandardMaterial;

  // Nitro flame out of the exhaust.
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x6fd3ff, toneMapped: false, transparent: true, opacity: 0.9 });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.9, 8).rotateX(-Math.PI / 2), flameMat);
  flame.position.set(0.22, 0.55, -1.3);
  flame.visible = false;
  tilt.add(flame);

  // Headlight that lights the road at night.
  const head = new THREE.SpotLight(0xfff0c8, 0, 45, 0.55, 0.6, 1.2);
  head.position.set(0, 1.1, 0.9);
  head.target.position.set(0, 0, 12);
  root.add(head, head.target);

  root.scale.setScalar(1.15);

  return {
    root,
    tilt,
    parcel,
    setParcel(kind) {
      parcel.visible = kind !== null;
      parcelMat.color.setHex(kind === 'express' ? 0xd7263d : kind === 'fragile' ? 0x3d8bd7 : 0xb07a45);
    },
    spin(distance) {
      for (const w of wheels) w.rotation.x += distance / 0.42;
    },
    update(night, boosting, t) {
      head.intensity = night * 35;
      lampMat.color.setScalar(0.9 + night * 2.5);
      tailMat.color.setRGB(0.8 + night * 2.2, 0.1, 0.1);
      flame.visible = boosting;
      if (boosting) flame.scale.set(1, 1, 0.7 + Math.sin(t * 60) * 0.25 + Math.random() * 0.2);
    },
  };
}

// ---------- Cars ----------

const BODY_COLOURS = [0xf4f4f4, 0x1f2a36, 0xa3a9ad, 0xb3202a, 0x2a5aa8, 0x2f6b3a, 0xd9c7a0, 0x5c5f63];
const MATATU_COLOURS = [0xff3d8b, 0x7b2dff, 0x00b3a4, 0xffb800, 0xff5a1f, 0x111111];
const carShared = {
  box: new THREE.BoxGeometry(1, 1, 1),
  wheel: new THREE.CylinderGeometry(0.4, 0.4, 0.3, 12).rotateZ(Math.PI / 2),
  wheelMat: new THREE.MeshStandardMaterial({ color: 0x151515 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1d2833, roughness: 0.2, metalness: 0.4 }),
  head: new THREE.MeshBasicMaterial({ color: 0xfff6d8, toneMapped: false }),
  tail: new THREE.MeshBasicMaterial({ color: 0xff2020, toneMapped: false }),
  stripe: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  paints: new Map<number, THREE.MeshStandardMaterial>(),
};

function paint(c: number): THREE.MeshStandardMaterial {
  let m = carShared.paints.get(c);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.25 });
    carShared.paints.set(c, m);
  }
  return m;
}

export function setCarLights(night: number): void {
  carShared.head.color.setScalar(0.8 + night * 2.6);
  carShared.tail.color.setRGB(0.6 + night * 2.4, 0.08, 0.08);
}

export interface CarModel {
  root: THREE.Group;
  spin(distance: number): void;
}

/** Saloons, pickups and brightly painted matatu minibuses. Footprint about 2.1 x 4.4. Faces +z. */
export function buildCar(kind: number): CarModel {
  const root = new THREE.Group();
  const part = (mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(carShared.box, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = true;
    root.add(m);
    return m;
  };
  const style = kind % 10;
  const r = makeRng(kind + 1);

  if (style >= 6) {
    // Matatu: tall minibus with a bold stripe and roof rack.
    const body = paint(MATATU_COLOURS[Math.floor(r() * MATATU_COLOURS.length)]);
    part(body, 2.1, 1.9, 4.4, 0, 1.35, 0);
    part(carShared.glass, 2.14, 0.55, 3.3, 0, 1.75, -0.3);
    part(carShared.glass, 1.9, 0.6, 0.05, 0, 1.7, 2.2);
    part(paint(MATATU_COLOURS[Math.floor(r() * MATATU_COLOURS.length)]), 2.16, 0.22, 4.42, 0, 1.1, 0);
    part(carShared.stripe, 2.16, 0.06, 4.42, 0, 1.28, 0);
    part(paint(0x2a2a2a), 1.7, 0.12, 3.2, 0, 2.38, -0.3);
  } else if (style >= 4) {
    // Pickup: cab in front, open bed behind.
    const body = paint(BODY_COLOURS[Math.floor(r() * BODY_COLOURS.length)]);
    part(body, 2.0, 0.75, 4.4, 0, 0.8, 0);
    part(body, 1.9, 0.75, 1.6, 0, 1.55, 0.7);
    part(carShared.glass, 1.92, 0.5, 1.4, 0, 1.6, 0.75);
    part(paint(0x3a3a3a), 1.8, 0.1, 2.0, 0, 1.2, -1.15);
  } else {
    const body = paint(BODY_COLOURS[Math.floor(r() * BODY_COLOURS.length)]);
    part(body, 2.0, 0.7, 4.3, 0, 0.75, 0);
    part(body, 1.75, 0.62, 2.3, 0, 1.4, -0.25);
    part(carShared.glass, 1.78, 0.45, 2.1, 0, 1.42, -0.25);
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
  setActive(on: boolean): void;
  setColour(color: number): void;
}

/** A glowing ring and light beam that marks a pickup or drop-off spot. */
export function buildMarker(color: number): Marker {
  const root = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.18, 8, 40), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.15;
  const inner = new THREE.Mesh(
    new THREE.CircleGeometry(2.4, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }),
  );
  inner.position.y = 0.06;
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 60, 20, 1, true), beamMat);
  beam.position.y = 30;
  root.add(ring, inner, beam);

  let active = true;
  return {
    root,
    update(t) {
      ring.scale.setScalar(1 + Math.sin(t * 5) * 0.08);
      beamMat.opacity = active ? 0.2 + Math.sin(t * 3) * 0.06 : 0.06;
    },
    setActive(on) {
      active = on;
    },
    setColour(c) {
      ringMat.color.setHex(c).multiplyScalar(1.6);
      (inner.material as THREE.MeshBasicMaterial).color.setHex(c);
      beamMat.color.setHex(c);
    },
  };
}
