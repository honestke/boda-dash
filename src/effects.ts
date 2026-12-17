import * as THREE from 'three';
import { type Vec2, distance, makeRng } from './logic';
import { type World, pointAt } from './world';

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

const SKIN = [0x5a3825, 0x6e4530, 0x8d5a3b, 0x3f2a1d, 0xa8754f];
const CLOTHES = [0xd7263d, 0x2a5aa8, 0xffb800, 0x2f6b3a, 0xf4f4f4, 0x7b2dff, 0x1f2a36, 0xff5a1f, 0x00b3a4, 0x9c6b3c];

/** People walking the pavements of real streets near the player. They jump clear of vehicles. */
export class Crowd {
  readonly group = new THREE.Group();
  private walkers: Walker[] = [];
  private bodies: THREE.InstancedMesh;
  private heads: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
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
    const mat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    this.bodies = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.7, 0.3), mat(), count);
    this.legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.36, 0.75, 0.22), mat(), count);
    this.heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 10, 8), mat(), count);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.bodies.setColorAt(i, c.setHex(CLOTHES[Math.floor(this.rng() * CLOTHES.length)]));
      this.legs.setColorAt(i, c.setHex(this.rng() < 0.5 ? 0x2e3a59 : 0x3b3b3b));
      this.heads.setColorAt(i, c.setHex(SKIN[Math.floor(this.rng() * SKIN.length)]));
    }
    this.bodies.castShadow = true;
    for (const m of [this.bodies, this.legs, this.heads]) m.frustumCulled = false;
    this.group.add(this.bodies, this.legs, this.heads);
  }

  private spawn(near: Vec2, min: number, max: number): Walker {
    for (let tries = 0; tries < 30; tries++) {
      const id = this.streets[Math.floor(this.rng() * this.streets.length)];
      const e = this.world.edges[id];
      const s = this.rng() * e.length;
      const p = pointAt(e, s);
      const d = distance(p, near);
      if (d < min || d > max) continue;
      return {
        edge: id, side: this.rng() < 0.5 ? 1 : -1, s, dir: this.rng() < 0.5 ? 1 : -1,
        speed: 1.1 + this.rng() * 0.7, dodge: 0, hop: 0, phase: this.rng() * 10,
      };
    }
    return { edge: this.streets[0], side: 1, s: 0, dir: 1, speed: 1.2, dodge: 0, hop: 0, phase: 0 };
  }

  update(dt: number, t: number, player: Vec2, playerSpeed: number): void {
    this.walkers.forEach((w, i) => {
      const e = this.world.edges[w.edge];
      const off = (e.width / 2 + 1.6 + w.dodge * 0.9) * w.side;
      const p = pointAt(e, w.s, off);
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
      const bob = Math.abs(Math.sin((t + w.phase) * 7)) * 0.06 * (1 - w.dodge);
      const jump = Math.sin(w.hop * Math.PI) * 0.5;
      this.q.setFromAxisAngle(this.up, p.heading + (w.dir < 0 ? Math.PI : 0));
      const base = 0.15 + bob + jump;
      this.legs.setMatrixAt(i, this.m.compose(this.v.set(p.x, base + 0.38, p.z), this.q, this.one));
      this.bodies.setMatrixAt(i, this.m.compose(this.v.set(p.x, base + 1.1, p.z), this.q, this.one));
      this.heads.setMatrixAt(i, this.m.compose(this.v.set(p.x, base + 1.65, p.z), this.q, this.one));
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.legs.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const m of [this.bodies, this.legs, this.heads]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
