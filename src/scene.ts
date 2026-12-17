import * as THREE from 'three';
import { type City, cellSize, makeRng } from './logic';

const BUILDING_COLOURS = [0xe8d5b5, 0xd98e5f, 0xc9b79c, 0xf0e2c8, 0x9fb7a5, 0xdcb36b, 0xb8a48d, 0xe6a57e];

/** Static city: ground, roads, pavements, buildings, trees in empty lots. */
export function buildCity(city: City): THREE.Group {
  const group = new THREE.Group();
  const { size } = city;
  const { roadWidth, blocks: n } = city.config;
  const cell = cellSize(city.config);
  const pad = 60;

  // Dusty ground beyond the city edge.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(size + pad * 2, size + pad * 2),
    new THREE.MeshStandardMaterial({ color: 0xc89a66 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(size / 2, -0.02, size / 2);
  ground.receiveShadow = true;
  group.add(ground);

  // Asphalt under the whole street grid.
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(size + roadWidth, size + roadWidth),
    new THREE.MeshStandardMaterial({ color: 0x4a4d52 }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(size / 2, 0, size / 2);
  road.receiveShadow = true;
  group.add(road);

  // Raised pavement blocks.
  const pavementGeo = new THREE.BoxGeometry(1, 1, 1);
  const pavement = new THREE.InstancedMesh(
    pavementGeo,
    new THREE.MeshStandardMaterial({ color: 0xbdb3a4 }),
    city.blocks.length,
  );
  const m = new THREE.Matrix4();
  city.blocks.forEach((b, i) => {
    m.compose(new THREE.Vector3(b.x, b.h / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w, b.h, b.d));
    pavement.setMatrixAt(i, m);
  });
  pavement.receiveShadow = true;
  group.add(pavement);

  // Dashed centre lines.
  const dashes: THREE.Matrix4[] = [];
  const dashLen = 2;
  for (let k = 0; k <= n; k++) {
    for (let j = 0; j < n; j++) {
      const from = j * cell + roadWidth / 2 + 1;
      const to = (j + 1) * cell - roadWidth / 2 - 1;
      for (let s = from; s + dashLen <= to; s += dashLen * 2) {
        const mid = s + dashLen / 2;
        dashes.push(new THREE.Matrix4().compose(
          new THREE.Vector3(k * cell, 0.02, mid),
          new THREE.Quaternion(),
          new THREE.Vector3(0.25, 0.02, dashLen),
        ));
        dashes.push(new THREE.Matrix4().compose(
          new THREE.Vector3(mid, 0.02, k * cell),
          new THREE.Quaternion(),
          new THREE.Vector3(dashLen, 0.02, 0.25),
        ));
      }
    }
  }
  const dashMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: 0xf2efe6 }),
    dashes.length,
  );
  dashes.forEach((d, i) => dashMesh.setMatrixAt(i, d));
  group.add(dashMesh);

  // Buildings with a darker roof rim.
  const rng = makeRng(city.buildings.length * 31 + Math.round(size));
  const bodies = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff }),
    city.buildings.length,
  );
  const roofs = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x7d6a58 }),
    city.buildings.length,
  );
  const colour = new THREE.Color();
  city.buildings.forEach((b, i) => {
    m.compose(new THREE.Vector3(b.x, 0.3 + b.h / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w, b.h, b.d));
    bodies.setMatrixAt(i, m);
    bodies.setColorAt(i, colour.setHex(BUILDING_COLOURS[Math.floor(rng() * BUILDING_COLOURS.length)]));
    m.compose(new THREE.Vector3(b.x, 0.3 + b.h + 0.2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w + 0.3, 0.4, b.d + 0.3));
    roofs.setMatrixAt(i, m);
  });
  bodies.castShadow = bodies.receiveShadow = true;
  roofs.castShadow = true;
  group.add(bodies, roofs);

  // Trees along pavements, kept clear of buildings.
  const trees: THREE.Vector3[] = [];
  for (const b of city.blocks) {
    for (let t = 0; t < 4; t++) {
      const side = Math.floor(rng() * 4);
      const along = (rng() - 0.5) * (b.w - 3);
      const inset = b.w / 2 - 0.6;
      const p =
        side === 0 ? new THREE.Vector3(b.x + along, 0.3, b.z - inset)
        : side === 1 ? new THREE.Vector3(b.x + along, 0.3, b.z + inset)
        : side === 2 ? new THREE.Vector3(b.x - inset, 0.3, b.z + along)
        : new THREE.Vector3(b.x + inset, 0.3, b.z + along);
      const clear = city.buildings.every(
        (h) => Math.abs(p.x - h.x) > h.w / 2 + 1 || Math.abs(p.z - h.z) > h.d / 2 + 1,
      );
      if (clear) trees.push(p);
    }
  }
  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.15, 0.2, 1.6, 6),
    new THREE.MeshStandardMaterial({ color: 0x6b4a2f }),
    trees.length,
  );
  const crowns = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1.1, 0),
    new THREE.MeshStandardMaterial({ color: 0x4f8a3c, flatShading: true }),
    trees.length,
  );
  trees.forEach((p, i) => {
    m.makeTranslation(p.x, p.y + 0.8, p.z);
    trunks.setMatrixAt(i, m);
    const s = 0.8 + rng() * 0.5;
    m.compose(new THREE.Vector3(p.x, p.y + 2.2, p.z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
    crowns.setMatrixAt(i, m);
  });
  trunks.castShadow = crowns.castShadow = true;
  group.add(trunks, crowns);

  return group;
}

export interface BikeModel {
  root: THREE.Group; // positioned and turned by the game
  tilt: THREE.Group; // leans into corners
  parcel: THREE.Mesh;
  spin(distance: number): void;
}

/** A low-poly motorbike taxi with rider. Faces +z. */
export function buildBike(): BikeModel {
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  root.add(tilt);

  const mat = (color: number) => new THREE.MeshStandardMaterial({ color, flatShading: true });
  const box = (w: number, h: number, d: number, color: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    tilt.add(mesh);
    return mesh;
  };

  // Frame and body.
  box(0.35, 0.35, 1.6, 0xd7263d, 0, 0.75, 0);
  box(0.5, 0.18, 0.8, 0x1d1d1f, 0, 0.98, -0.25); // seat
  box(0.4, 0.5, 0.3, 0xd7263d, 0, 1.0, 0.65); // front cowl
  box(0.9, 0.06, 0.06, 0x2b2b2b, 0, 1.3, 0.75); // handlebar
  const lamp = box(0.18, 0.14, 0.05, 0xfff4c2, 0, 1.05, 0.81);
  (lamp.material as THREE.MeshStandardMaterial).emissive.setHex(0xffe58a);

  // Wheels.
  const wheels: THREE.Mesh[] = [];
  for (const z of [0.75, -0.75]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.22, 14), mat(0x1a1a1a));
    w.rotation.z = Math.PI / 2;
    w.position.set(0, 0.42, z);
    w.castShadow = true;
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.5, 0.08), mat(0x9a9a9a));
    w.add(hub);
    tilt.add(w);
    wheels.push(w);
  }

  // Rider in a green reflective vest and helmet.
  box(0.5, 0.65, 0.32, 0x8bd450, 0, 1.45, -0.15); // torso
  box(0.16, 0.5, 0.16, 0x2e3a59, -0.18, 1.05, 0.05); // legs
  box(0.16, 0.5, 0.16, 0x2e3a59, 0.18, 1.05, 0.05);
  box(0.12, 0.12, 0.6, 0x8bd450, -0.3, 1.5, 0.25); // arms
  box(0.12, 0.12, 0.6, 0x8bd450, 0.3, 1.5, 0.25);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), mat(0xf5b700));
  helmet.position.set(0, 1.98, -0.1);
  helmet.castShadow = true;
  tilt.add(helmet);

  // Parcel on the rack, only shown while carrying.
  const parcel = box(0.6, 0.45, 0.5, 0xb07a45, 0, 1.25, -0.8);
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.08), mat(0xe8d9b0));
  strap.position.y = 0.05;
  parcel.add(strap);
  parcel.visible = false;

  root.scale.setScalar(1.15);

  return {
    root,
    tilt,
    parcel,
    spin(distance: number) {
      for (const w of wheels) w.rotation.x += distance / 0.42;
    },
  };
}

export interface Marker {
  root: THREE.Group;
  update(t: number): void;
  setActive(on: boolean): void;
}

/** A glowing ring and light beam that marks a pickup or drop-off spot. */
export function buildMarker(color: number): Marker {
  const root = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(2.4, 0.18, 8, 32),
    new THREE.MeshBasicMaterial({ color }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.15;
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthWrite: false });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 30, 20, 1, true), beamMat);
  beam.position.y = 15;
  root.add(ring, beam);

  let active = true;
  return {
    root,
    update(t) {
      const pulse = 1 + Math.sin(t * 5) * 0.08;
      ring.scale.setScalar(pulse);
      beamMat.opacity = active ? 0.22 + Math.sin(t * 3) * 0.06 : 0.08;
    },
    setActive(on) {
      active = on;
    },
  };
}
