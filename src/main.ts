import * as THREE from 'three';
import './style.css';
import {
  type Bike,
  type City,
  type Controls,
  type Game,
  BIKE,
  RULES,
  collide,
  distance,
  forward,
  generateCity,
  makeRng,
  newGame,
  stepBike,
  stepGame,
} from './logic';
import { buildBike, buildCity, buildMarker } from './scene';

const BEST_KEY = 'boda-dash:best';

// ---------- Renderer, scene, camera ----------

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4c58a);
scene.fog = new THREE.Fog(0xf4c58a, 60, 170);

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 400);

scene.add(new THREE.HemisphereLight(0xfff1dc, 0x5a4a3a, 1.4));
const sun = new THREE.DirectionalLight(0xffe2b8, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = sc.bottom = -50;
sc.right = sc.top = 50;
sc.near = 1;
sc.far = 160;
scene.add(sun, sun.target);

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- World ----------

let city: City;
let cityGroup: THREE.Group | null = null;
const bikeModel = buildBike();
scene.add(bikeModel.root);
const pickupMarker = buildMarker(0xffc531);
const dropoffMarker = buildMarker(0x37d67a);
scene.add(pickupMarker.root, dropoffMarker.root);

// Arrow floating over the rider that points at the current target.
const arrow = new THREE.Mesh(
  new THREE.ConeGeometry(0.45, 1.4, 12),
  new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x333333 }),
);
arrow.geometry.rotateX(Math.PI / 2);
scene.add(arrow);

// ---------- State ----------

let bike: Bike = { x: 0, z: 0, heading: 0, speed: 0 };
let game: Game | null = null;
let rng = makeRng(1);
let running = false;

// ---------- Input ----------

const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if ((e.code === 'Enter' || e.code === 'Space') && !running) start();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const touch = { gas: false, brake: false, left: false, right: false };
document.querySelectorAll<HTMLButtonElement>('[data-touch]').forEach((btn) => {
  const name = btn.dataset.touch as keyof typeof touch;
  const set = (v: boolean) => (e: Event) => {
    e.preventDefault();
    touch[name] = v;
    btn.classList.toggle('down', v);
  };
  btn.addEventListener('pointerdown', set(true));
  btn.addEventListener('pointerup', set(false));
  btn.addEventListener('pointercancel', set(false));
  btn.addEventListener('pointerleave', set(false));
});

function readControls(): Controls {
  const k = (...codes: string[]) => codes.some((c) => keys.has(c));
  const gas = k('KeyW', 'ArrowUp') || touch.gas;
  const brake = k('KeyS', 'ArrowDown', 'Space') || touch.brake;
  const left = k('KeyA', 'ArrowLeft') || touch.left;
  const right = k('KeyD', 'ArrowRight') || touch.right;
  return { throttle: (gas ? 1 : 0) - (brake ? 1 : 0), steer: (left ? 1 : 0) - (right ? 1 : 0) };
}

// ---------- HUD ----------

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const hud = {
  root: $('hud'),
  score: $('score'),
  time: $('time'),
  delivered: $('delivered'),
  task: $('task'),
  dist: $('dist'),
  speed: $('speed'),
  toast: $('toast'),
};
const startScreen = $('start-screen');
const overScreen = $('over-screen');
const finalScore = $('final-score');
const finalDetail = $('final-detail');
const bestLine = $('best-line');

let toastTimer = 0;
function toast(text: string): void {
  hud.toast.textContent = text;
  hud.toast.classList.add('show');
  toastTimer = 1.6;
}

function bestScore(): number {
  return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
}

function updateHud(): void {
  if (!game) return;
  const target = game.phase === 'pickup' ? game.pickup : game.dropoff;
  hud.score.textContent = String(game.score);
  hud.time.textContent = game.timeLeft.toFixed(1);
  hud.time.classList.toggle('low', game.timeLeft < 10);
  hud.delivered.textContent = String(game.delivered);
  hud.task.textContent = game.phase === 'pickup' ? 'Collect the parcel' : 'Deliver the parcel';
  hud.task.dataset.phase = game.phase;
  hud.dist.textContent = `${Math.round(distance(bike, target))} m`;
  hud.speed.textContent = `${Math.round(Math.abs(bike.speed) * 3.6)} km/h`;
}

// ---------- Game flow ----------

function start(): void {
  const seed = Math.floor(Math.random() * 1e9);
  rng = makeRng(seed);
  city = generateCity(seed);
  if (cityGroup) {
    scene.remove(cityGroup);
    disposeGroup(cityGroup);
  }
  cityGroup = buildCity(city);
  scene.add(cityGroup);

  bike = { x: 0, z: 0, heading: Math.PI / 4, speed: 0 };
  game = newGame(rng, city, bike, seed);
  placeMarkers();
  snapCamera();

  running = true;
  startScreen.hidden = true;
  overScreen.hidden = true;
  hud.root.hidden = false;
  toast('Go! Collect the parcel');
}

function end(): void {
  running = false;
  if (!game) return;
  const best = Math.max(bestScore(), game.score);
  localStorage.setItem(BEST_KEY, String(best));
  finalScore.textContent = String(game.score);
  finalDetail.textContent = `${game.delivered} ${game.delivered === 1 ? 'parcel' : 'parcels'} delivered`;
  bestLine.textContent = game.score >= best && game.score > 0 ? 'New best score!' : `Best: ${best}`;
  overScreen.hidden = false;
}

function placeMarkers(): void {
  if (!game) return;
  pickupMarker.root.position.set(game.pickup.x, 0, game.pickup.z);
  dropoffMarker.root.position.set(game.dropoff.x, 0, game.dropoff.z);
  pickupMarker.root.visible = game.phase === 'pickup';
  dropoffMarker.root.visible = true;
  dropoffMarker.setActive(game.phase === 'dropoff');
  bikeModel.parcel.visible = game.phase === 'dropoff';
}

function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    mats.forEach((mat) => mat.dispose());
  });
}

document.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', start));
bestLine.textContent = '';
const bestStart = bestScore();
$('start-best').textContent = bestStart > 0 ? `Best: ${bestStart}` : '';

// ---------- Camera ----------

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();

function cameraTargets(): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const f = forward(bike.heading);
  const back = 8 + Math.abs(bike.speed) * 0.12;
  return {
    pos: new THREE.Vector3(bike.x - f.x * back, 4.5 + Math.abs(bike.speed) * 0.05, bike.z - f.z * back),
    look: new THREE.Vector3(bike.x + f.x * 4, 1.2, bike.z + f.z * 4),
  };
}

function snapCamera(): void {
  const t = cameraTargets();
  camPos.copy(t.pos);
  camLook.copy(t.look);
}

function updateCamera(dt: number): void {
  const t = cameraTargets();
  const k = 1 - Math.exp(-dt * 5);
  camPos.lerp(t.pos, k);
  camLook.lerp(t.look, k);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  sun.position.set(bike.x + 30, 60, bike.z + 20);
  sun.target.position.set(bike.x, 0, bike.z);
}

// ---------- Loop ----------

// Attract mode: before the first game the bike circles a demo city.
city = generateCity(7);
cityGroup = buildCity(city);
scene.add(cityGroup);
pickupMarker.root.visible = false;
dropoffMarker.root.visible = false;
bike = { x: 0, z: city.size / 2, heading: 0, speed: 10 };
snapCamera();

let last = performance.now();
let lean = 0;
let clock = 0;

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  clock += dt;

  let steer = 0;
  if (running && game) {
    const input = readControls();
    steer = input.steer;
    const moved = collide(stepBike(bike, input, dt), city);
    if (moved.crashed && Math.abs(bike.speed) > 8) toast('Ouch!');
    bike = moved.bike;

    const res = stepGame(game, bike, dt, rng, city);
    game = res.game;
    for (const e of res.events) {
      if (e === 'picked-up') toast('Parcel collected. Deliver it!');
      if (e === 'delivered') toast(`Delivered! +${RULES.baseReward}`);
    }
    if (res.events.length) placeMarkers();
    if (game.phase === 'over') end();
    updateHud();
  } else if (!game) {
    // Demo ride along the middle road.
    bike = { ...bike, z: (bike.z + dt * 10) % city.size, heading: 0 };
  }

  // Bike pose.
  lean += (steer * Math.min(1, Math.abs(bike.speed) / BIKE.maxSpeed) * 0.45 - lean) * Math.min(1, dt * 8);
  bikeModel.root.position.set(bike.x, 0, bike.z);
  bikeModel.root.rotation.set(0, bike.heading, 0);
  bikeModel.tilt.rotation.z = -lean;
  bikeModel.spin(bike.speed * dt);

  // Target arrow.
  if (running && game) {
    const target = game.phase === 'pickup' ? game.pickup : game.dropoff;
    arrow.visible = true;
    arrow.position.set(bike.x, 3.4 + Math.sin(clock * 4) * 0.15, bike.z);
    arrow.lookAt(target.x, 3.4, target.z);
    (arrow.material as THREE.MeshStandardMaterial).color.set(game.phase === 'pickup' ? 0xffc531 : 0x37d67a);
  } else {
    arrow.visible = false;
  }

  pickupMarker.update(clock);
  dropoffMarker.update(clock);

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) hud.toast.classList.remove('show');
  }

  updateCamera(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
