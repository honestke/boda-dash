import * as THREE from 'three';
import { type City, type Vec2, makeRng } from './logic';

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
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(private cap = 500) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      cap,
    );
    this.mesh.frustumCulled = false;
    for (let i = 0; i < cap; i++) {
      this.items.push({
        alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        life: 1, age: 0, size: 0, gravity: 0, spin: 0,
      });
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
      if (p.pos.y < 0.05) {
        p.pos.y = 0.05;
        p.vel.y *= -0.3;
      }
      const k = 1 - p.age / p.life;
      this.s.setScalar(p.size * k);
      this.q.setFromEuler(new THREE.Euler(p.spin * p.age, p.spin * p.age * 0.7, 0));
      this.mesh.setMatrixAt(i, this.m.compose(p.pos, this.q, this.s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------- Pedestrians ----------

interface Walker {
  block: number;
  s: number; // distance along the pavement loop
  speed: number;
  dodge: number; // 0..1, how far they have stepped aside
  hop: number;
  phase: number;
}

const SKIN = [0x5a3825, 0x6e4530, 0x8d5a3b, 0x3f2a1d, 0xa8754f];
const CLOTHES = [0xd7263d, 0x2a5aa8, 0xffb800, 0x2f6b3a, 0xf4f4f4, 0x7b2dff, 0x1f2a36, 0xff5a1f, 0x00b3a4];

/** People walking round the pavements. They jump out of the way of the bike. */
export class Crowd {
  readonly group = new THREE.Group();
  private walkers: Walker[] = [];
  private bodies: THREE.InstancedMesh;
  private heads: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private half: number;

  constructor(private city: City, count: number, seed: number) {
    const rng = makeRng(seed);
    this.half = city.config.blockSize / 2 - 0.7;
    for (let i = 0; i < count; i++) {
      this.walkers.push({
        block: Math.floor(rng() * city.blocks.length),
        s: rng() * this.half * 8,
        speed: (1.1 + rng() * 0.8) * (rng() < 0.5 ? -1 : 1),
        dodge: 0,
        hop: 0,
        phase: rng() * 10,
      });
    }
    const mat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true });
    this.bodies = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.7, 0.3), mat(), count);
    this.legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.36, 0.7, 0.22), mat(), count);
    this.heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6), mat(), count);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.bodies.setColorAt(i, c.setHex(CLOTHES[Math.floor(rng() * CLOTHES.length)]));
      this.legs.setColorAt(i, c.setHex(rng() < 0.5 ? 0x2e3a59 : 0x3b3b3b));
      this.heads.setColorAt(i, c.setHex(SKIN[Math.floor(rng() * SKIN.length)]));
    }
    this.bodies.castShadow = true;
    this.group.add(this.bodies, this.legs, this.heads);
  }

  /** Point and facing at distance s round a square loop of half-size h. */
  private loop(s: number, h: number): { x: number; z: number; dir: number; nx: number; nz: number } {
    const side = 2 * h;
    const per = side * 4;
    const t = ((s % per) + per) % per;
    const k = Math.floor(t / side);
    const u = t - k * side - h;
    // Sides in order: south (+x), east (+z), north (-x), west (-z). n = outward normal.
    if (k === 0) return { x: u, z: -h, dir: Math.PI / 2, nx: 0, nz: -1 };
    if (k === 1) return { x: h, z: u, dir: 0, nx: 1, nz: 0 };
    if (k === 2) return { x: -u, z: h, dir: -Math.PI / 2, nx: 0, nz: 1 };
    return { x: -h, z: -u, dir: Math.PI, nx: -1, nz: 0 };
  }

  update(dt: number, t: number, bike: Vec2, bikeSpeed: number): number {
    let scared = 0;
    this.walkers.forEach((w, i) => {
      const b = this.city.blocks[w.block];
      const p = this.loop(w.s, this.half);
      const wx = b.x + p.x;
      const wz = b.z + p.z;
      const near = Math.hypot(bike.x - wx, bike.z - wz) < 4.5 && Math.abs(bikeSpeed) > 3;
      if (near && w.dodge < 0.1) scared++;
      w.dodge = THREE.MathUtils.damp(w.dodge, near ? 1 : 0, near ? 12 : 2, dt);
      if (near) w.hop = Math.min(1, w.hop + dt * 6);
      else w.hop = Math.max(0, w.hop - dt * 3);
      if (!near) w.s += w.speed * dt * (1 - w.dodge);

      // Step inwards, away from the road, when the bike comes close.
      const x = wx - p.nx * w.dodge * 0.55;
      const z = wz - p.nz * w.dodge * 0.55;
      const bob = Math.abs(Math.sin((t + w.phase) * 7)) * 0.06 * (1 - w.dodge);
      const jump = Math.sin(w.hop * Math.PI) * 0.5;
      const facing = p.dir + (w.speed < 0 ? Math.PI : 0);
      this.q.setFromAxisAngle(this.up, facing);
      const base = 0.3 + bob + jump;
      this.m.compose(new THREE.Vector3(x, base + 0.35, z), this.q, new THREE.Vector3(1, 1, 1));
      this.legs.setMatrixAt(i, this.m);
      this.m.compose(new THREE.Vector3(x, base + 1.05, z), this.q, new THREE.Vector3(1, 1, 1));
      this.bodies.setMatrixAt(i, this.m);
      this.m.compose(new THREE.Vector3(x, base + 1.6, z), this.q, new THREE.Vector3(1, 1, 1));
      this.heads.setMatrixAt(i, this.m);
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.legs.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    return scared;
  }

  dispose(): void {
    for (const m of [this.bodies, this.legs, this.heads]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
