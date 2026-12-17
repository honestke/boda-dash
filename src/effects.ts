import * as THREE from 'three';
import { type Vec2, distance, makeRng } from './logic';
import { type World, edgesNear, pointAt, roadClearance } from './world';
import { crowdGeometry } from './models';

// ---------- Particles ----------

interface Particle {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  age: number;
  size: number;
  gravity: number;
  spin: number;
}

/** One instanced mesh for all smoke, sparks, dust and confetti. Particles shrink as they age. */
export class Particles {
  readonly mesh: THREE.InstancedMesh;
  private items: Particle[] = [];
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(private cap = 500) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), cap);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < cap; i++) {
      this.items.push({ alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 1, age: 0, size: 0, gravity: 0, spin: 0 });
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, this.c.setHex(0xffffff));
    }
  }

  emit(pos: THREE.Vector3, vel: THREE.Vector3, color: number, life: number, size: number, gravity = 0, glow = 1): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    const p = this.items[i];
    p.alive = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.life = life;
    p.age = 0;
    p.size = size;
    p.gravity = gravity;
    p.spin = Math.random() * 6;
    this.mesh.setColorAt(i, this.c.setHex(color).multiplyScalar(glow));
    this.mesh.instanceColor!.needsUpdate = true;
  }

  burst(at: THREE.Vector3, count: number, colors: number[], speed: number, life: number, size: number, gravity: number, glow = 1): void {
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.2 + 0.2, (Math.random() - 0.5) * 2)
        .normalize()
        .multiplyScalar(speed * (0.4 + Math.random() * 0.6));
      this.emit(at, v, colors[Math.floor(Math.random() * colors.length)], life * (0.6 + Math.random() * 0.6), size, gravity, glow);
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.cap; i++) {
      const p = this.items[i];
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.vel.multiplyScalar(1 - Math.min(1, dt * 1.5));
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.12) {
        p.pos.y = 0.12;
        p.vel.y *= -0.3;
      }
      this.s.setScalar(p.size * (1 - p.age / p.life));
      this.q.setFromEuler(this.e.set(p.spin * p.age, p.spin * p.age * 0.7, 0));
      this.mesh.setMatrixAt(i, this.m.compose(p.pos, this.q, this.s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------- Pedestrians ----------

interface Walker {
  edge: number;
  side: 1 | -1;
  s: number;
  dir: 1 | -1;
  speed: number;
  dodge: number;
  hop: number;
  phase: number;
}

const SKIN = [0x5a3825, 0x6e4530, 0x8d5a3b, 0x3f2a1d, 0xa8754f, 0x4a2e1f];
const TOPS = [0xd7263d, 0x2a5aa8, 0xffb800, 0x2f6b3a, 0xf4f4f4, 0x7b2dff, 0x1f2a36, 0xff5a1f, 0x00b3a4, 0x9c6b3c, 0xe8d9c0, 0x3c3c3c];
const BOTTOMS = [0x2e3a59, 0x1f1f22, 0x4a4136, 0x5c5f63, 0x283a2e, 0x6b5a45, 0x7a1f3d];

/** People walking the pavements of real streets near the player. They jump clear of vehicles. */
export class Crowd {
  readonly group = new THREE.Group();
  private walkers: Walker[] = [];
  private body: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private shins: THREE.InstancedMesh;
  private knee = new THREE.Matrix4();
  private base = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private joint = new THREE.Matrix4();
  private swing = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private one = new THREE.Vector3(1, 1, 1);
  private v = new THREE.Vector3();
  private rng: () => number;
  private streets: number[];

  constructor(private world: World, count: number, seed: number, near: Vec2) {
    this.rng = makeRng(seed);
    this.streets = world.edges.filter((e) => e.length > 20 && e.kind !== 'service').map((e) => e.id);
    for (let i = 0; i < count; i++) this.walkers.push(this.spawn(near, 0, 180));
    const geo = crowdGeometry();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, vertexColors: true });
    this.body = new THREE.InstancedMesh(geo.body, mat, count);
    this.head = new THREE.InstancedMesh(geo.head, mat, count);
    this.arms = new THREE.InstancedMesh(geo.arm, mat, count * 2);
    this.legs = new THREE.InstancedMesh(geo.leg, mat, count * 2);
    this.shins = new THREE.InstancedMesh(geo.shin, mat, count * 2);
    const c = new THREE.Color();
    const pick = (a: number[]) => a[Math.floor(this.rng() * a.length)];
    for (let i = 0; i < count; i++) {
      const top = pick(TOPS);
      const bottom = pick(BOTTOMS);
      this.body.setColorAt(i, c.setHex(top));
      this.head.setColorAt(i, c.setHex(pick(SKIN)));
      for (const k of [0, 1]) {
        this.arms.setColorAt(i * 2 + k, c.setHex(top));
        this.legs.setColorAt(i * 2 + k, c.setHex(bottom));
        this.shins.setColorAt(i * 2 + k, c.setHex(bottom));
      }
    }
    for (const m of [this.body, this.head, this.arms, this.legs, this.shins]) {
      m.frustumCulled = false;
      m.castShadow = true;
    }
    this.group.add(this.body, this.head, this.arms, this.legs, this.shins);
  }

  private spawn(near: Vec2, min: number, max: number): Walker {
    // Only streets near the player: the map is far too big to pick at random.
    const local = edgesNear(this.world, near, max).filter((e) => e.length > 20 && e.kind !== 'service' && !e.kind.startsWith('motorway') && e.kind !== 'trunk');
    for (let tries = 0; tries < 30 && local.length; tries++) {
      const e = local[Math.floor(this.rng() * local.length)];
      const id = e.id;
      const s = this.rng() * e.length;
      const p = pointAt(e, s);
      const d = distance(p, near);
      if (d < min || d > max) continue;
      const side = this.rng() < 0.5 ? 1 : -1;
      if (roadClearance(this.world, pointAt(e, s, (e.width / 2 + 1.6) * side), 12) < 0.6) continue;
      return {
        edge: id, side, s, dir: this.rng() < 0.5 ? 1 : -1,
        speed: 1.1 + this.rng() * 0.6, dodge: 0, hop: 0, phase: this.rng() * 10,
      };
    }
    return { edge: this.streets[0], side: 1, s: 0, dir: 1, speed: 1.2, dodge: 0, hop: 0, phase: 0 };
  }

  /** Thigh at the hip, then the shin hanging from the knee, bent back by `knee` radians. */
  private leg(index: number, x: number, swing: number, knee: number): void {
    this.joint.makeTranslation(x, 0.92, 0);
    this.swing.makeRotationX(swing - knee * 0.35);
    this.m.copy(this.base).multiply(this.joint).multiply(this.swing);
    this.legs.setMatrixAt(index, this.m);
    this.knee.makeTranslation(0, -0.44, 0).multiply(this.swing.makeRotationX(knee));
    this.m.multiply(this.knee);
    this.shins.setMatrixAt(index, this.m);
  }

  private limb(mesh: THREE.InstancedMesh, index: number, x: number, y: number, angle: number): void {
    this.joint.makeTranslation(x, y, 0);
    this.swing.makeRotationX(angle);
    this.m.copy(this.base).multiply(this.joint).multiply(this.swing);
    mesh.setMatrixAt(index, this.m);
  }

  update(dt: number, t: number, player: Vec2, playerSpeed: number): void {
    this.walkers.forEach((w, i) => {
      const e = this.world.edges[w.edge];
      const off = (e.width / 2 + 1.6 + w.dodge * 0.9) * w.side;
      let p = pointAt(e, w.s, off);
      if (w.dodge < 0.05 && roadClearance(this.world, p, 12) < 0.4) {
        // Never walk into the carriageway (junctions, other roads): turn back.
        w.dir = (w.dir * -1) as 1 | -1;
        w.s += w.speed * w.dir * dt * 2;
        p = pointAt(e, w.s, off);
      }
      if (distance(p, player) > 220) {
        Object.assign(w, this.spawn(player, 120, 200));
        return;
      }
      const near = distance(p, player) < 5 && Math.abs(playerSpeed) > 3;
      w.dodge = THREE.MathUtils.damp(w.dodge, near ? 1 : 0, near ? 12 : 2, dt);
      w.hop = near ? Math.min(1, w.hop + dt * 6) : Math.max(0, w.hop - dt * 3);
      if (!near) w.s += w.speed * w.dir * dt;
      if (w.s < 0 || w.s > e.length) {
        w.dir = (w.dir * -1) as 1 | -1;
        w.s = Math.max(0, Math.min(e.length, w.s));
      }
      const stride = near ? 0 : 1;
      const phase = (t + w.phase) * w.speed * 5.2;
      const swing = Math.sin(phase) * 0.42 * stride;
      const bob = Math.abs(Math.cos(phase)) * 0.03 * stride;
      const jump = Math.sin(w.hop * Math.PI) * 0.45;
      this.q.setFromAxisAngle(this.up, p.heading + (w.dir < 0 ? Math.PI : 0));
      this.base.compose(this.v.set(p.x, 0.15 + bob + jump, p.z), this.q, this.one);
      this.m.copy(this.base).multiply(this.joint.makeTranslation(0, 0.92, 0));
      this.body.setMatrixAt(i, this.m);
      this.m.copy(this.base).multiply(this.joint.makeTranslation(0, 1.42, 0));
      this.head.setMatrixAt(i, this.m);
      const arm = near ? -1.2 : -swing * 0.8; // arms up when jumping clear
      this.limb(this.arms, i * 2, -0.2, 1.4, arm);
      this.limb(this.arms, i * 2 + 1, 0.2, 1.4, near ? -1.2 : swing * 0.8);
      // Knees bend as each leg swings through; feet stay under the body.
      const bend = (p: number) => stride * (0.12 + 0.75 * Math.max(0, Math.sin(p))) + (1 - stride) * 0.05;
      this.leg(i * 2, -0.09, swing, bend(phase + 0.9));
      this.leg(i * 2 + 1, 0.09, -swing, bend(phase + 0.9 + Math.PI));
    });
    for (const m of [this.body, this.head, this.arms, this.legs, this.shins]) m.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const m of [this.body, this.head, this.arms, this.legs, this.shins]) m.geometry.dispose();
    (this.body.material as THREE.Material).dispose();
  }
}
