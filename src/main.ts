import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import {
  type Bike,
  type Car,
  type City,
  type Game,
  type JobKind,
  type UpgradeKey,
  type Upgrades,
  BIKE,
  JOB_KINDS,
  MAX_UPGRADE,
  NO_UPGRADES,
  RULES,
  UPGRADES,
  bikeStats,
  buyUpgrade,
  collide,
  collideCars,
  daylight,
  distance,
  forward,
  generateCity,
  laneOffset,
  makeRng,
  nearMisses,
  newGame,
  payout,
  spawnTraffic,
  stepBike,
  stepGame,
  stepTraffic,
  updateNitro,
  upgradeCost,
} from './logic';
import { type CarModel, type CityView, buildBike, buildCar, buildCity, buildMarker, createEnvironment, setCarLights } from './scene';
import { Crowd, Particles } from './effects';
import { Minimap } from './minimap';
import { Sound } from './audio';

// ---------- Save data ----------

interface Save {
  wallet: number;
  upgrades: Upgrades;
  best: number;
  bestCombo: number;
  muted: boolean;
}

const SAVE_KEY = 'boda-dash:save:v1';

function loadSave(): Save {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Partial<Save>;
    return {
      wallet: Number(raw.wallet) || 0,
      upgrades: { ...NO_UPGRADES, ...(raw.upgrades ?? {}) },
      best: Number(raw.best) || 0,
      bestCombo: Number(raw.bestCombo) || 0,
      muted: Boolean(raw.muted),
    };
  } catch {
    return { wallet: 0, upgrades: { ...NO_UPGRADES }, best: 0, bestCombo: 0, muted: false };
  }
}

const save = loadSave();
function persist(): void {
  localStorage.setItem(SAVE_KEY, JSON.stringify(save));
}

// ---------- Renderer ----------

const touchDevice = window.matchMedia('(pointer: coarse)').matches;
const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !touchDevice, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, touchDevice ? 1.25 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 900);
const env = createEnvironment(scene);
if (touchDevice) env.sun.shadow.mapSize.set(1024, 1024);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.4, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- World ----------

let city!: City;
let cityView: CityView | null = null;
let crowd: Crowd | null = null;
let cars: Car[] = [];
let carModels: CarModel[] = [];
const carGroup = new THREE.Group();
scene.add(carGroup);

const bikeModel = buildBike();
scene.add(bikeModel.root);
const pickupMarker = buildMarker(0xffc531);
const dropoffMarker = buildMarker(0x37d67a);
scene.add(pickupMarker.root, dropoffMarker.root);
const particles = new Particles(600);
scene.add(particles.mesh);

const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.4, 12).rotateX(Math.PI / 2), arrowMat);
scene.add(arrow);

const minimap = new Minimap(document.querySelector<HTMLCanvasElement>('#minimap')!);
const sound = new Sound();
sound.muted = save.muted;

const KIND_COLOUR: Record<JobKind, number> = { standard: 0x37d67a, express: 0xff3d6e, fragile: 0x3db8ff };
const PICKUP_COLOUR = 0xffc531;
const TRAFFIC = touchDevice ? 26 : 40;
const WALKERS = touchDevice ? 70 : 140;

function loadCity(seed: number): void {
  city = generateCity(seed);
  if (cityView) {
    scene.remove(cityView.group);
    disposeTree(cityView.group);
  }
  cityView = buildCity(city);
  scene.add(cityView.group);

  if (crowd) {
    scene.remove(crowd.group);
    crowd.dispose();
  }
  crowd = new Crowd(city, WALKERS, seed + 1);
  scene.add(crowd.group);

  carGroup.clear();
  const rng = makeRng(seed + 2);
  cars = spawnTraffic(rng, city, TRAFFIC, startPoint());
  carModels = cars.map((c) => {
    const m = buildCar(c.kind);
    m.root.position.set(c.x, 0, c.z);
    m.root.rotation.y = c.heading;
    carGroup.add(m.root);
    return m;
  });
  minimap.setCity(city);
}

/** Start in the middle of town, in the left lane, facing up the street. */
function startPoint(): Bike {
  const cell = city.size / city.config.blocks;
  const mid = Math.floor(city.config.blocks / 2) * cell;
  return { x: mid + laneOffset(city), z: mid + 8, heading: 0, speed: 0 };
}

function disposeTree(g: THREE.Object3D): void {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    mats.forEach((mat) => {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    });
  });
}

// ---------- State ----------

type Mode = 'title' | 'playing' | 'paused' | 'over';
let mode: Mode = 'title';
let bike: Bike = { x: 0, z: 0, heading: 0, speed: 0 };
let game: Game | null = null;
let rng = makeRng(1);
let trafficRng = makeRng(2);
let stats = bikeStats(save.upgrades);
let boosting = false;
let dayClock = 0;
let crashCooldown = 0;
let shake = 0;

// ---------- Input ----------

const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  if (e.repeat) {
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    return;
  }
  keys.add(e.code);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyH' && mode === 'playing') sound.horn();
  if (e.code === 'KeyM') toggleMute();
  if ((e.code === 'KeyP' || e.code === 'Escape') && (mode === 'playing' || mode === 'paused')) togglePause();
  if (e.code === 'Enter' && (mode === 'title' || mode === 'over')) start();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  if (mode === 'playing') togglePause();
});

const touch = { gas: false, brake: false, left: false, right: false, boost: false };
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

function readControls(): { throttle: number; steer: number; boost: boolean } {
  const k = (...codes: string[]) => codes.some((c) => keys.has(c));
  const gas = k('KeyW', 'ArrowUp') || touch.gas;
  const brake = k('KeyS', 'ArrowDown', 'Space') || touch.brake;
  const left = k('KeyA', 'ArrowLeft') || touch.left;
  const right = k('KeyD', 'ArrowRight') || touch.right;
  return {
    throttle: (gas ? 1 : 0) - (brake ? 1 : 0),
    steer: (left ? 1 : 0) - (right ? 1 : 0),
    boost: k('ShiftLeft', 'ShiftRight', 'KeyN') || touch.boost,
  };
}

// ---------- HUD and screens ----------

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const hud = {
  root: $('hud'),
  score: $('score'),
  time: $('time'),
  delivered: $('delivered'),
  kind: $('job-kind'),
  task: $('task'),
  dist: $('dist'),
  pips: $('pips'),
  combo: $('combo'),
  comboCount: $('combo-count'),
  comboFill: $('combo-fill'),
  toast: $('toast'),
  speed: $('speed'),
  nitro: $('nitro-fill'),
  speedLines: $('speed-lines'),
  flash: $('flash'),
};
const screens = {
  start: $('start-screen'),
  garage: $('garage-screen'),
  pause: $('pause-screen'),
  over: $('over-screen'),
};

function show(screen: keyof typeof screens | null): void {
  for (const [name, el] of Object.entries(screens)) el.hidden = name !== screen;
}

let toastTimer = 0;
function toast(text: string, tone: 'good' | 'bad' | '' = ''): void {
  hud.toast.textContent = text;
  hud.toast.className = `toast show ${tone}`;
  toastTimer = 1.5;
}

function flash(): void {
  hud.flash.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => hud.flash.classList.remove('on')));
}

function refreshWallet(): void {
  document.querySelectorAll('.wallet-amount').forEach((el) => (el.textContent = save.wallet.toLocaleString()));
  const best = document.querySelector('.start-best')!;
  best.textContent = save.best > 0 ? `Best shift: KSh ${save.best.toLocaleString()} · Best combo: x${save.bestCombo}` : '';
}

function renderGarage(): void {
  const box = $('upgrades');
  box.innerHTML = '';
  (Object.keys(UPGRADES) as UpgradeKey[]).forEach((key) => {
    const level = save.upgrades[key];
    const maxed = level >= MAX_UPGRADE;
    const cost = upgradeCost(level);
    const card = document.createElement('div');
    card.className = 'upgrade';
    card.innerHTML = `
      <h3>${UPGRADES[key].name}</h3>
      <p>${UPGRADES[key].desc}</p>
      <div class="levels">${Array.from({ length: MAX_UPGRADE }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('')}</div>
      <button ${maxed || save.wallet < cost ? 'disabled' : ''}>${maxed ? 'Maxed out' : `Buy · KSh ${cost.toLocaleString()}`}</button>`;
    card.querySelector('button')!.addEventListener('click', () => {
      const res = buyUpgrade(save.wallet, save.upgrades, key);
      if (!res) return;
      save.wallet = res.wallet;
      save.upgrades = res.upgrades;
      stats = bikeStats(save.upgrades);
      persist();
      sound.start();
      sound.cash();
      renderGarage();
      refreshWallet();
    });
    box.appendChild(card);
  });
}

function updateHud(): void {
  if (!game) return;
  const pickup = game.phase === 'pickup';
  const target = pickup ? game.pickup : game.dropoff;
  hud.score.textContent = game.score.toLocaleString();
  hud.time.textContent = game.timeLeft.toFixed(1);
  hud.time.classList.toggle('low', game.timeLeft < 10);
  hud.delivered.textContent = String(game.delivered);
  hud.kind.textContent = pickup ? 'Pickup' : JOB_KINDS[game.kind].label;
  hud.kind.className = `badge ${pickup ? 'pickup' : game.kind}`;
  hud.task.textContent = pickup
    ? `${JOB_KINDS[game.kind].label} job: collect it`
    : `Deliver for KSh ${payout(game, game.timeLeft).toLocaleString()}`;
  hud.dist.textContent = `${Math.round(distance(bike, target))} m`;
  hud.pips.hidden = !(game.kind === 'fragile' && !pickup);
  hud.pips.querySelectorAll('i').forEach((el, i) => el.classList.toggle('broken', i < game!.damage));
  hud.speed.innerHTML = `${Math.round(Math.abs(bike.speed) * 3.6)}<small>km/h</small>`;
  hud.nitro.style.width = `${game.nitro * 100}%`;
  hud.nitro.classList.toggle('active', boosting);
  hud.combo.classList.toggle('show', game.combo > 0);
  hud.comboFill.style.width = `${(game.comboTimer / RULES.comboWindow) * 100}%`;
}

function toggleMute(): void {
  save.muted = !save.muted;
  sound.setMuted(save.muted);
  $('mute').textContent = save.muted ? '🔇' : '🔊';
  persist();
}
$('mute').textContent = save.muted ? '🔇' : '🔊';
$('mute').addEventListener('click', toggleMute);
$('pause-btn').addEventListener('click', togglePause);

function togglePause(): void {
  if (mode === 'playing') {
    mode = 'paused';
    show('pause');
  } else if (mode === 'paused') {
    mode = 'playing';
    show(null);
    last = performance.now();
  }
}

// ---------- Game flow ----------

function start(): void {
  sound.start();
  sound.setMuted(save.muted);
  sound.click();
  const seed = Math.floor(Math.random() * 1e9);
  rng = makeRng(seed);
  trafficRng = makeRng(seed + 3);
  loadCity(seed);
  stats = bikeStats(save.upgrades);

  bike = startPoint();
  game = newGame(rng, city, bike, seed);
  // ?clock=90 starts the shift later in the day (handy for testing night).
  dayClock = Number(new URLSearchParams(location.search).get('clock')) || 0;
  placeMarkers();
  snapCamera();

  mode = 'playing';
  show(null);
  hud.root.hidden = false;
  toast('Shift started!');
}

function end(): void {
  if (!game) return;
  mode = 'over';
  sound.fail();
  const earned = game.score;
  const newBest = earned > save.best;
  save.wallet += earned;
  save.best = Math.max(save.best, earned);
  save.bestCombo = Math.max(save.bestCombo, game.bestCombo);
  persist();
  $('final-score').textContent = earned.toLocaleString();
  $('final-drops').textContent = String(game.delivered);
  $('final-combo').textContent = `x${game.bestCombo}`;
  $('final-wallet').textContent = save.wallet.toLocaleString();
  $('best-line').textContent = newBest && earned > 0 ? 'New best shift!' : `Best shift: KSh ${save.best.toLocaleString()}`;
  refreshWallet();
  hud.root.hidden = true;
  show('over');
}

function placeMarkers(): void {
  if (!game) return;
  const pickup = game.phase === 'pickup';
  pickupMarker.root.position.set(game.pickup.x, 0, game.pickup.z);
  dropoffMarker.root.position.set(game.dropoff.x, 0, game.dropoff.z);
  pickupMarker.root.visible = pickup;
  pickupMarker.setColour(PICKUP_COLOUR);
  dropoffMarker.root.visible = !pickup;
  dropoffMarker.setColour(KIND_COLOUR[game.kind]);
  bikeModel.setParcel(pickup ? null : game.kind);
}

document.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', start));
document.querySelectorAll('[data-garage]').forEach((b) =>
  b.addEventListener('click', () => {
    sound.start();
    sound.click();
    renderGarage();
    show('garage');
  }),
);
document.querySelector('[data-back]')!.addEventListener('click', () => {
  sound.click();
  show(game && mode === 'over' ? 'over' : 'start');
});
document.querySelector('[data-resume]')!.addEventListener('click', togglePause);
document.querySelector('[data-quit]')!.addEventListener('click', () => {
  mode = 'playing';
  end();
});
refreshWallet();

// ---------- Camera ----------

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const tmpV = new THREE.Vector3();

function cameraTargets(): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const f = forward(bike.heading);
  const sp = Math.abs(bike.speed);
  const back = 7.5 + sp * 0.12;
  return {
    pos: new THREE.Vector3(bike.x - f.x * back, 3.8 + sp * 0.06, bike.z - f.z * back),
    look: new THREE.Vector3(bike.x + f.x * 5, 1.4, bike.z + f.z * 5),
  };
}

function snapCamera(): void {
  const t = cameraTargets();
  camPos.copy(t.pos);
  camLook.copy(t.look);
}

function updateCamera(dt: number): void {
  const t = cameraTargets();
  const k = 1 - Math.exp(-dt * 6);
  camPos.lerp(t.pos, k);
  camLook.lerp(t.look, k);
  camera.position.copy(camPos);
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    shake = Math.max(0, shake - dt * 3);
  }
  camera.lookAt(camLook);
  const speedFrac = Math.min(1.4, Math.abs(bike.speed) / BIKE.maxSpeed);
  const fov = 60 + speedFrac * 10 + (boosting ? 8 : 0);
  camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
  camera.updateProjectionMatrix();
}

// ---------- Loop ----------

// Title screen: a demo city at golden hour with the rider cruising down a street.
loadCity(7);
pickupMarker.root.visible = false;
dropoffMarker.root.visible = false;
const demoCell = city.size / city.config.blocks;
bike = { x: demoCell * 4 + laneOffset(city), z: 0, heading: 0, speed: 14 };
snapCamera();

let last = performance.now();
let clock = 0;
let lean = 0;
let smokeTimer = 0;

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  requestAnimationFrame(frame);
  if (mode === 'paused') return;
  clock += dt;
  dayClock += dt;

  let steer = 0;
  let throttle = 0;
  boosting = false;

  if (mode === 'playing' && game) {
    const input = readControls();
    steer = input.steer;
    throttle = input.throttle;
    const n = updateNitro(game.nitro, input.boost, bike.speed, dt, stats);
    boosting = n.boosting;
    game = { ...game, nitro: n.nitro };

    const moved = stepBike(bike, input, dt, stats, boosting);
    const walls = collide(moved, city);
    const hit = collideCars(walls.bike, cars);
    const impact = Math.abs(moved.speed);
    let crashed = false;
    if ((walls.crashed || hit.crashed) && impact > 6 && crashCooldown <= 0) {
      crashed = true;
      crashCooldown = 0.7;
      shake = Math.min(1.2, impact / 25);
      sound.crash(Math.min(1, impact / 30));
      flash();
      const at = new THREE.Vector3(bike.x, 1, bike.z);
      particles.burst(at, 18, [0xffd23f, 0xff8a2b, 0xffffff], 9, 0.5, 0.16, 12, 2.5);
      particles.burst(at, 10, [0x9a8a78, 0x7d6f60], 3, 0.9, 0.5, -0.5);
    }
    crashCooldown -= dt;
    bike = hit.bike;

    stepTraffic(cars, city, bike, trafficRng, dt);
    const misses = nearMisses(bike, cars);

    const res = stepGame(game, bike, dt, rng, city, { crashed, nearMisses: misses });
    game = res.game;
    for (const e of res.events) {
      if (e === 'picked-up') {
        sound.pickup();
        toast(`${JOB_KINDS[game.kind].label} parcel collected!`, 'good');
      } else if (e === 'delivered') {
        sound.deliver();
        toast('Delivered!', 'good');
        particles.burst(new THREE.Vector3(bike.x, 1.5, bike.z), 50, [0xffd23f, 0x37d67a, 0xff3d8b, 0x2de2e6, 0xffffff], 12, 1.3, 0.28, 14, 1.6);
      } else if (e === 'near-miss') {
        sound.nearMiss(game.combo);
        hud.comboCount.textContent = `x${game.combo}`;
        hud.combo.classList.add('bump');
        requestAnimationFrame(() => hud.combo.classList.remove('bump'));
      } else if (e === 'damaged') {
        toast('Careful! Fragile parcel damaged', 'bad');
      } else if (e === 'broken') {
        sound.fail();
        toast('Parcel smashed! New job', 'bad');
      } else if (e === 'combo-lost' && crashed) {
        toast('Combo lost', 'bad');
      }
    }
    if (res.events.some((e) => e === 'picked-up' || e === 'delivered' || e === 'broken')) placeMarkers();
    if (game.phase === 'over') end();
    updateHud();
  } else {
    // Title and game-over: cruise down the street and keep the city alive.
    if (mode === 'title') {
      bike = { ...bike, z: (bike.z + dt * bike.speed) % city.size, heading: 0 };
    }
    stepTraffic(cars, city, mode === 'title' ? bike : { x: -999, z: -999 }, trafficRng, dt);
  }

  // Cars follow their simulation, turning smoothly at junctions.
  cars.forEach((c, i) => {
    const m = carModels[i];
    m.root.position.set(c.x, 0, c.z);
    let d = c.heading - m.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    m.root.rotation.y += d * Math.min(1, dt * 8);
    m.spin(c.speed * dt);
  });

  // Bike pose and effects.
  lean += (steer * Math.min(1, Math.abs(bike.speed) / BIKE.maxSpeed) * 0.5 - lean) * Math.min(1, dt * 8);
  bikeModel.root.position.set(bike.x, 0, bike.z);
  bikeModel.root.rotation.set(0, bike.heading, 0);
  bikeModel.tilt.rotation.z = -lean;
  bikeModel.spin(bike.speed * dt);

  smokeTimer -= dt;
  if (smokeTimer <= 0 && mode === 'playing') {
    smokeTimer = 0.04;
    const f = forward(bike.heading);
    const back = new THREE.Vector3(bike.x - f.x * 1.4 + Math.cos(bike.heading) * 0.25, 0.6, bike.z - f.z * 1.4 - Math.sin(bike.heading) * 0.25);
    if (boosting) {
      particles.emit(back, tmpV.set(-f.x * 6, 0.5, -f.z * 6), Math.random() < 0.5 ? 0x2de2e6 : 0x9fb8ff, 0.3, 0.3, 0, 2.5);
    } else if (throttle > 0 && Math.abs(bike.speed) < 12) {
      particles.emit(back, tmpV.set(-f.x * 1.5, 1, -f.z * 1.5), 0xbfb8ae, 0.7, 0.35, -0.6);
    }
    if (Math.abs(steer) > 0 && Math.abs(bike.speed) > 16) {
      particles.emit(new THREE.Vector3(bike.x - f.x, 0.15, bike.z - f.z), tmpV.set((Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2), 0xa58e72, 0.6, 0.4, -0.3);
    }
  }
  particles.update(dt);
  const scared = crowd?.update(dt, clock, bike, bike.speed) ?? 0;
  if (scared > 0 && mode === 'playing' && Math.random() < 0.3) sound.horn();

  // Arrow over the rider points at the current target.
  if (mode === 'playing' && game) {
    const pickup = game.phase === 'pickup';
    const target = pickup ? game.pickup : game.dropoff;
    arrow.visible = true;
    arrow.position.set(bike.x, 3.5 + Math.sin(clock * 4) * 0.15, bike.z);
    arrow.lookAt(target.x, 3.5, target.z);
    arrowMat.color.setHex(pickup ? PICKUP_COLOUR : KIND_COLOUR[game.kind]).multiplyScalar(1.6);
    minimap.draw(bike, target, `#${(pickup ? PICKUP_COLOUR : KIND_COLOUR[game.kind]).toString(16).padStart(6, '0')}`, cars);
  } else {
    arrow.visible = false;
  }
  pickupMarker.update(clock);
  dropoffMarker.update(clock);

  // Time of day.
  const focus = new THREE.Vector3(bike.x, 0, bike.z);
  const night = env.update(daylight(dayClock + (mode === 'title' ? 25 : 0)), focus);
  cityView?.setNight(night);
  setCarLights(night);
  bikeModel.update(night, boosting, clock);
  bloom.strength = 0.15 + night * 0.4;

  // Speed lines when going fast.
  const speedFrac = Math.abs(bike.speed) / stats.maxSpeed;
  hud.speedLines.style.opacity = String(boosting ? 0.35 : Math.max(0, (speedFrac - 0.85) * 2) * 0.25);

  sound.engine(Math.min(1.4, Math.abs(bike.speed) / stats.maxSpeed), throttle, boosting, mode === 'playing');

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) hud.toast.classList.remove('show');
  }
  if (game && game.combo === 0) hud.combo.classList.remove('show');

  updateCamera(dt);
  composer.render(dt);
}
requestAnimationFrame(frame);
