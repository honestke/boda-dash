import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import {
  type Bike,
  type UpgradeKey,
  NO_UPGRADES,
  buyUpgrade,
  clockText,
  daylight,
  distance,
  forward,
  makeRng,
  stepBike,
  updateNitro,
} from './logic';
import {
  type Car,
  type MapData,
  type World,
  buildWorld,
  collideCars,
  collideWorld,
  nearMisses,
  nearestEdge,
  recycleTraffic,
  spawnTraffic,
  startPose,
  stepTraffic,
} from './world';
import {
  type Career,
  type Job,
  type Offer,
  type Streak,
  type VehicleId,
  VEHICLES,
  addMoney,
  buyVehicle,
  cannotTake,
  jobTarget,
  newCareer,
  rating,
  refreshOffers,
  startJob,
  stepJob,
  stepStreak,
  vehicleStats,
} from './career';
import {
  type CarModel,
  type CityView,
  type VehicleModel,
  buildCar,
  buildCity,
  buildMarker,
  buildPlayerVehicle,
  createEnvironment,
  setCarLights,
} from './scene';
import { Crowd, Particles } from './effects';
import { MapImage, Minimap } from './minimap';
import { Phone, type Settings } from './phone';
import { Sound } from './audio';

// ---------- Save ----------

interface Save {
  career: Career;
  settings: Settings;
  time: number;
  pos: Bike | null;
}

const SAVE_KEY = 'boda-dash:nairobi:v1';
const touchDevice = window.matchMedia('(pointer: coarse)').matches;
const DEFAULT_SETTINGS: Settings = { camera: 'chase', quality: touchDevice ? 'low' : 'high', showFps: false, sound: true };

function loadSave(): Save {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Partial<Save> | null;
    if (raw?.career) {
      const fresh = newCareer();
      const career: Career = { ...fresh, ...raw.career, upgrades: { ...fresh.upgrades, ...raw.career.upgrades } };
      for (const id of Object.keys(career.upgrades) as VehicleId[]) career.upgrades[id] = { ...NO_UPGRADES, ...career.upgrades[id] };
      return { career, settings: { ...DEFAULT_SETTINGS, ...raw.settings }, time: Number(raw.time) || 0, pos: raw.pos ?? null };
    }
  } catch {
    // A broken save starts a new game.
  }
  return { career: newCareer(), settings: { ...DEFAULT_SETTINGS }, time: 0, pos: null };
}

const save = loadSave();
let career = save.career;
const settings = save.settings;

function persist(): void {
  if (mode === 'loading') return; // nothing real to save yet
  localStorage.setItem(SAVE_KEY, JSON.stringify({ career, settings, time: gameTime, pos: player } satisfies Save));
}

// ---------- Renderer ----------

const high = settings.quality === 'high';
const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: high, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, high ? 2 : 1));
renderer.shadowMap.enabled = high;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.75;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 4000);
const env = createEnvironment(scene, renderer);
if (!high) env.sun.castShadow = false;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.4, 1.0);
bloom.enabled = high;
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

// ---------- DOM ----------

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const hud = {
  root: $('hud'),
  wallet: $('wallet'),
  clock: $('clock'),
  stars: $('stars'),
  fps: $('fps'),
  job: $('job'),
  jobBadge: $('job-badge'),
  jobTitle: $('job-title'),
  jobTime: $('job-time'),
  jobStep: $('job-step'),
  jobDist: $('job-dist'),
  jobExtra: $('job-extra'),
  combo: $('combo'),
  comboCount: $('combo-count'),
  comboFill: $('combo-fill'),
  toast: $('toast'),
  notice: $('notice'),
  street: $('street'),
  speed: $('speed'),
  nitro: $('nitro-fill'),
  phoneDot: $('phone-dot'),
  speedLines: $('speed-lines'),
  flash: $('flash'),
};
const screens = { title: $('title-screen'), pause: $('pause-screen'), settings: $('settings-screen'), loading: $('loading') };
function show(name: keyof typeof screens | null): void {
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
}

let toastTimer = 0;
function toast(text: string, tone: 'good' | 'bad' | '' = ''): void {
  hud.toast.textContent = text;
  hud.toast.className = `toast show ${tone}`;
  toastTimer = 2;
}

let noticeTimer = 0;
function notice(title: string, body: string): void {
  hud.notice.innerHTML = '';
  const b = document.createElement('b');
  b.textContent = title;
  hud.notice.append(b, document.createTextNode(body));
  hud.notice.hidden = false;
  noticeTimer = 4;
}

function flash(): void {
  hud.flash.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => hud.flash.classList.remove('on')));
}

// ---------- World state ----------

let world!: World;
let mapImage: MapImage | null = null;
let cityView: CityView | null = null;
let crowd: Crowd | null = null;
let cars: Car[] = [];
let carModels: CarModel[] = [];
const carGroup = new THREE.Group();
scene.add(carGroup);
const particles = new Particles(500);
scene.add(particles.mesh);
const marker = buildMarker(0xffd23f);
scene.add(marker.root);
marker.root.visible = false;
const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffd23f, toneMapped: false });
const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.4, 12).rotateX(Math.PI / 2), arrowMat);
scene.add(arrow);
const minimap = new Minimap($('minimap') as unknown as HTMLCanvasElement);
const sound = new Sound();

let player: Bike = { x: 0, z: 0, heading: 0, speed: 0 };
let vehicle: VehicleModel | null = null;
let eye = new THREE.Object3D();
let gameTime = save.time;
let job: Job | null = null;
let offers: Offer[] = [];
let offerId = 1;
let streak: Streak = { combo: 0, timer: 0, best: 0 };
let nitro = 0.5;
let boosting = false;
let crashCooldown = 0;
let shake = 0;
const rng = makeRng(Date.now() % 1e9);
const trafficRng = makeRng((Date.now() + 7) % 1e9);
type Mode = 'loading' | 'title' | 'playing' | 'paused';
let mode: Mode = 'loading';

const TRAFFIC = high ? 55 : 30;
const WALKERS = high ? 120 : 50;

const KIND_COLOUR: Record<string, number> = { standard: 0x37d67a, express: 0xff3d6e, fragile: 0x3db8ff, ride: 0xffd23f, route: 0xb48cff };
const EYES: Record<VehicleId, [number, number, number]> = { boda: [0, 1.95, 0.15], saloon: [-0.42, 1.28, 0.1], matatu: [-0.42, 2.0, 1.6] };
const CHASE: Record<VehicleId, [number, number]> = { boda: [7, 3.4], saloon: [8.5, 3.6], matatu: [11.5, 4.8] };

function setVehicle(id: VehicleId): void {
  if (vehicle) scene.remove(vehicle.root);
  vehicle = buildPlayerVehicle(id);
  eye = new THREE.Object3D();
  eye.position.set(...EYES[id]);
  vehicle.tilt.add(eye);
  scene.add(vehicle.root);
  applyCamera();
  updateCargo();
}

function applyCamera(): void {
  if (!vehicle) return;
  const first = settings.camera === 'first';
  vehicle.rider.visible = !first;
  vehicle.cockpit.visible = first;
  camera.near = first ? 0.05 : 0.1;
  camera.updateProjectionMatrix();
}

function updateCargo(): void {
  if (!vehicle) return;
  if (!job) return vehicle.setCargo(null, 0);
  const o = job.offer;
  if (o.type === 'delivery') vehicle.setCargo(job.phase === 'dropoff' ? (o.kind === 'standard' ? 'parcel' : (o.kind as 'express' | 'fragile')) : null, 0);
  else if (o.type === 'ride') vehicle.setCargo(null, job.phase === 'dropoff' ? o.passengers : 0);
  else vehicle.setCargo(null, Math.min(8, job.aboard));
}

// ---------- Loading ----------

async function load(): Promise<void> {
  const fill = $('load-fill');
  const text = $('load-text');
  const step = async (pct: number, msg: string) => {
    fill.style.width = `${pct}%`;
    text.textContent = msg;
    await new Promise((r) => setTimeout(r, 30));
  };
  await step(10, 'Downloading the Nairobi street map…');
  const res = await fetch(`${import.meta.env.BASE_URL}maps/nairobi-cbd.json`);
  const data = (await res.json()) as MapData;
  await step(35, 'Building the road network…');
  world = buildWorld(data);
  await step(55, 'Raising 1,500 buildings…');
  cityView = buildCity(world, settings.quality);
  scene.add(cityView.group);
  await step(75, 'Drawing the map…');
  mapImage = new MapImage(world);
  minimap.map = mapImage;
  await step(88, 'Filling the streets…');
  // Resume where you parked, as long as that is on or beside a road.
  const saved = save.pos && Number.isFinite(save.pos.x) ? { ...save.pos, speed: 0 } : null;
  player = saved && nearestEdge(world, saved, 12) && !collideWorld(saved, world).crashed ? saved : startPose(world);
  spawnCars();
  crowd = new Crowd(world, WALKERS, 5, player);
  scene.add(crowd.group);
  setVehicle(career.vehicle);
  snapCamera();
  await step(100, 'Ready');
  mode = 'title';
  show('title');
}

function spawnCars(): void {
  carGroup.clear();
  cars = spawnTraffic(trafficRng, world, TRAFFIC, player);
  carModels = cars.map((c) => {
    const m = buildCar(c.kind);
    m.root.position.set(c.x, 0, c.z);
    m.root.rotation.y = c.heading;
    carGroup.add(m.root);
    return m;
  });
}

// ---------- Input ----------

const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (mode === 'playing') {
    if (e.code === 'KeyH') sound.horn();
    if (e.code === 'KeyV') toggleCamera();
    if (e.code === 'Tab' || e.code === 'KeyF') togglePhone();
  }
  if (e.code === 'KeyM') setSetting('sound', !settings.sound);
  if ((e.code === 'KeyP' || e.code === 'Escape') && (mode === 'playing' || mode === 'paused')) {
    if (e.code === 'Escape' && phone.isOpen) togglePhone();
    else togglePause();
  }
  if (e.code === 'Enter' && mode === 'title') play();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  if (mode === 'playing') togglePause();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) persist();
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
  if (phone.isOpen && !touchDevice) {
    // Typing in the phone should not drive the bike, but keep coasting.
    return { throttle: 0, steer: 0, boost: false };
  }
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

// ---------- Phone ----------

const phone = new Phone(
  $('phone'),
  () => ({ career, offers, job, player, time: gameTime, settings, map: mapImage }),
  {
    accept(offer) {
      const why = job ? 'Finish your current job first' : cannotTake(offer, career.vehicle);
      if (why) return toast(why, 'bad');
      job = startJob(offer);
      offers = offers.filter((o) => o.id !== offer.id);
      sound.click();
      toast(offer.type === 'route' ? 'Route started!' : 'Job accepted!', 'good');
      updateCargo();
      togglePhone(false);
    },
    cancelJob() {
      if (!job) return;
      career = { ...career, ratingSum: career.ratingSum + 3, ratingCount: career.ratingCount + 1 };
      job = null;
      updateCargo();
      toast('Job cancelled', 'bad');
      persist();
    },
    buyVehicle(id) {
      const next = buyVehicle(career, id, gameTime);
      if (!next) return;
      career = next;
      sound.cash();
      setVehicle(id);
      toast(`You bought a ${VEHICLES[id].name.toLowerCase()}!`, 'good');
      persist();
    },
    useVehicle(id) {
      if (job || !career.owned.includes(id)) return;
      career = { ...career, vehicle: id };
      setVehicle(id);
      persist();
    },
    buyUpgrade(key: UpgradeKey) {
      const res = buyUpgrade(career.wallet, career.upgrades[career.vehicle], key, VEHICLES[career.vehicle].upgradeScale);
      if (!res) return;
      const spent = career.wallet - res.wallet;
      career = { ...addMoney(career, -spent, `${VEHICLES[career.vehicle].name} upgrade`, gameTime), upgrades: { ...career.upgrades, [career.vehicle]: res.upgrades } };
      sound.cash();
      persist();
    },
    setSetting: (k, v) => setSetting(k, v),
    close: () => togglePhone(false),
  },
);

function togglePhone(open = !phone.isOpen): void {
  if (open) {
    phone.open();
    sound.click();
  } else phone.close();
}

function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  settings[key] = value;
  if (key === 'camera') applyCamera();
  if (key === 'sound') sound.setMuted(!value);
  hud.fps.hidden = !settings.showFps;
  syncSettingsForm();
  persist();
}

function toggleCamera(): void {
  setSetting('camera', settings.camera === 'first' ? 'chase' : 'first');
}

// ---------- Menus ----------

function syncSettingsForm(): void {
  ($('set-camera') as HTMLSelectElement).value = settings.camera;
  ($('set-quality') as HTMLSelectElement).value = settings.quality;
  ($('set-fps') as HTMLInputElement).checked = settings.showFps;
  ($('set-sound') as HTMLInputElement).checked = settings.sound;
}
syncSettingsForm();
hud.fps.hidden = !settings.showFps;
$('set-camera').addEventListener('change', (e) => setSetting('camera', (e.target as HTMLSelectElement).value as Settings['camera']));
$('set-quality').addEventListener('change', (e) => setSetting('quality', (e.target as HTMLSelectElement).value as Settings['quality']));
$('set-fps').addEventListener('change', (e) => setSetting('showFps', (e.target as HTMLInputElement).checked));
$('set-sound').addEventListener('change', (e) => setSetting('sound', (e.target as HTMLInputElement).checked));

let settingsReturn: keyof typeof screens = 'title';
document.querySelectorAll('[data-settings]').forEach((b) =>
  b.addEventListener('click', () => {
    settingsReturn = mode === 'paused' ? 'pause' : 'title';
    show('settings');
  }),
);
document.querySelector('[data-settings-done]')!.addEventListener('click', () => show(settingsReturn));
document.querySelector('[data-reset]')!.addEventListener('click', () => {
  localStorage.removeItem(SAVE_KEY);
  location.reload();
});
document.querySelector('[data-play]')!.addEventListener('click', play);
document.querySelector('[data-resume]')!.addEventListener('click', togglePause);
document.querySelector('[data-title]')!.addEventListener('click', () => {
  persist();
  mode = 'title';
  hud.root.hidden = true;
  phone.close();
  show('title');
});
$('phone-btn').addEventListener('click', () => togglePhone());
$('cam-btn').addEventListener('click', toggleCamera);
$('horn-btn').addEventListener('click', () => sound.horn());
$('pause-btn').addEventListener('click', togglePause);

function play(): void {
  sound.start();
  sound.setMuted(!settings.sound);
  sound.click();
  mode = 'playing';
  show(null);
  hud.root.hidden = false;
  last = performance.now();
  if (!offers.length) refreshJobs();
  if (career.trips === 0 && !job) {
    notice('Welcome to Nairobi!', ' Open your phone (📱 or Tab) and take a parcel job in the Haraka app.');
  }
}

function togglePause(): void {
  if (mode === 'playing') {
    mode = 'paused';
    phone.close();
    show('pause');
    persist();
  } else if (mode === 'paused') {
    mode = 'playing';
    show(null);
    last = performance.now();
  }
}

// ---------- Jobs ----------

function refreshJobs(): void {
  const before = new Set(offers.map((o) => o.id));
  const res = refreshOffers(offers, rng, world.spots, player, gameTime, career.vehicle, () => offerId++);
  offers = res.offers;
  if (job || mode !== 'playing') return;
  const mine = res.added.filter((o) => !before.has(o.id) && !cannotTake(o, career.vehicle));
  if (mine.length) {
    const o = mine[0];
    const app = o.type === 'delivery' ? 'Haraka' : o.type === 'ride' ? 'Safiri' : 'Stage';
    notice(`${app}: new ${o.type === 'route' ? 'route' : o.type === 'ride' ? 'ride request' : 'order'}`, ` ${o.title} · KSh ${o.pay.toLocaleString()}`);
    sound.ping();
  }
}

function finishTrip(pay: number, stars: number, label: string): void {
  if (pay > 0) career = addMoney(career, pay, label, gameTime);
  career = { ...career, trips: career.trips + 1, ratingSum: career.ratingSum + stars, ratingCount: career.ratingCount + 1 };
  persist();
}

function handleJob(dt: number, crashed: boolean): void {
  if (!job) return;
  const o = job.offer;
  const res = stepJob(job, player, player.speed, dt, crashed, rng);
  job = res.job;
  for (const e of res.events) {
    if (e.type === 'picked-up') {
      sound.pickup();
      toast('Parcel collected. Deliver it!', 'good');
    } else if (e.type === 'boarded') {
      sound.pickup();
      if (o.type === 'route') {
        career = addMoney(career, e.fare, `Fares at ${o.stops[Math.max(0, (job?.stop ?? 1) - 1)].name ?? 'stage'}`, gameTime);
        toast(`${e.count} boarded · +KSh ${e.fare}`, 'good');
      } else toast(`${o.title} got in`, 'good');
    } else if (e.type === 'alighted') {
      if (o.type === 'route') toast(`${e.count} got off`);
    } else if (e.type === 'damaged') {
      toast(o.type === 'delivery' ? (o.kind === 'fragile' ? 'Careful! Fragile parcel' : 'Careful!') : 'Your passengers are not happy', 'bad');
    } else if (e.type === 'complete') {
      sound.deliver();
      const stars = '★'.repeat(e.stars) + '☆'.repeat(5 - e.stars);
      toast(`+KSh ${e.pay.toLocaleString()}  ${stars}`, 'good');
      particles.burst(new THREE.Vector3(player.x, 1.5, player.z), 50, [0xffd23f, 0x37d67a, 0xff3d8b, 0x2de2e6, 0xffffff], 12, 1.3, 0.28, 14, 1.6);
      finishTrip(e.pay, e.stars, o.type === 'route' ? `${o.title} completed` : o.type === 'ride' ? `Ride: ${o.title}` : `Delivery: ${o.title}`);
    } else if (e.type === 'failed') {
      sound.fail();
      toast(e.reason, 'bad');
      finishTrip(0, 1, 'Failed job');
    }
  }
  if (res.events.length) updateCargo();
}

// ---------- HUD ----------

const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

let streetTimer = 0;
function updateHud(dt: number): void {
  hud.wallet.textContent = Math.round(career.wallet).toLocaleString();
  hud.clock.textContent = clockText(gameTime);
  hud.stars.textContent = rating(career).toFixed(1);
  hud.speed.innerHTML = `${Math.round(Math.abs(player.speed) * 3.6)}<small>km/h</small>`;
  hud.nitro.style.width = `${nitro * 100}%`;
  hud.combo.classList.toggle('show', streak.combo > 0);
  hud.comboFill.style.width = `${(streak.timer / 3) * 100}%`;
  const pending = phone.pending();
  hud.phoneDot.hidden = pending === 0 || phone.isOpen;

  hud.job.hidden = !job;
  if (job) {
    const o = job.offer;
    const t = jobTarget(job);
    const d = distance(player, t);
    hud.jobBadge.textContent = o.type === 'delivery' ? (o.kind === 'standard' ? 'Parcel' : o.kind) : o.type === 'ride' ? 'Ride' : 'Matatu';
    hud.jobBadge.className = `badge ${o.type === 'delivery' ? o.kind : o.type}`;
    hud.jobTitle.textContent = o.title;
    hud.jobTime.textContent = mmss(job.timeLeft);
    hud.jobTime.classList.toggle('low', job.timeLeft < 20);
    hud.jobDist.textContent = d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`;
    const where = t.name ? ` on ${t.name}` : '';
    const stopNow = d < 15 && o.type !== 'delivery';
    if (o.type === 'delivery') hud.jobStep.textContent = job.phase === 'pickup' ? `Collect the parcel${where}` : `Deliver it${where}`;
    else if (o.type === 'ride') hud.jobStep.textContent = stopNow ? 'Stop to let them in or out' : job.phase === 'pickup' ? `Pick up ${o.title}${where}` : `Drop off${where}`;
    else hud.jobStep.textContent = stopNow ? 'Stop at the stage' : `Next stage${where} (${job.stop + 1}/${o.stops.length})`;
    hud.jobExtra.textContent = o.type === 'route' ? `${job.aboard} on board` : o.kind === 'fragile' && job.phase === 'dropoff' ? `Damage ${job.damage}/3` : `KSh ${o.pay.toLocaleString()}`;
  }

  streetTimer -= dt;
  if (streetTimer <= 0) {
    streetTimer = 0.5;
    hud.street.textContent = nearestEdge(world, player, 20)?.edge.name ?? '';
  }
}

// ---------- Camera ----------

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.06);

function chaseTargets(): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const f = forward(player.heading);
  const [back, height] = CHASE[career.vehicle];
  const sp = Math.abs(player.speed);
  const b = back + sp * 0.1;
  return {
    pos: new THREE.Vector3(player.x - f.x * b, height + sp * 0.05, player.z - f.z * b),
    look: new THREE.Vector3(player.x + f.x * 5, 1.5, player.z + f.z * 5),
  };
}

function snapCamera(): void {
  const t = chaseTargets();
  camPos.copy(t.pos);
  camLook.copy(t.look);
}

function updateCamera(dt: number, title: boolean): void {
  const stats = vehicleStats(career.vehicle, career.upgrades[career.vehicle]);
  const speedFrac = Math.min(1.4, Math.abs(player.speed) / stats.maxSpeed);
  if (title) {
    // Slow orbit around the rider on the title screen.
    const a = gameTime * 0.08;
    camera.position.set(player.x + Math.sin(a) * 26, 12, player.z + Math.cos(a) * 26);
    camera.lookAt(player.x, 3, player.z);
  } else if (settings.camera === 'first' && vehicle) {
    vehicle.root.updateMatrixWorld(true);
    eye.getWorldPosition(camera.position);
    eye.getWorldQuaternion(tmpQ);
    camera.quaternion.copy(tmpQ).multiply(flip).multiply(pitch);
    snapCamera();
  } else {
    const t = chaseTargets();
    const k = 1 - Math.exp(-dt * 6);
    camPos.lerp(t.pos, k);
    camLook.lerp(t.look, k);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
    shake = Math.max(0, shake - dt * 3);
  }
  const base = settings.camera === 'first' ? 70 : 60;
  const fov = base + speedFrac * 10 + (boosting ? 8 : 0);
  camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
  camera.updateProjectionMatrix();
}

// ---------- Loop ----------

let last = performance.now();
let clock = 0;
let lean = 0;
let smokeTimer = 0;
let offerTimer = 0;
let recycleTimer = 0;
let saveTimer = 0;
let fpsFrames = 0;
let fpsTime = 0;

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  requestAnimationFrame(frame);

  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    hud.fps.textContent = `${Math.round(fpsFrames / fpsTime)} fps`;
    fpsFrames = 0;
    fpsTime = 0;
  }

  if (mode === 'loading' || mode === 'paused') {
    if (mode === 'paused') composer.render(dt);
    return;
  }
  clock += dt;
  gameTime += dt;
  const spec = VEHICLES[career.vehicle];
  const stats = vehicleStats(career.vehicle, career.upgrades[career.vehicle]);

  let steer = 0;
  let throttle = 0;
  boosting = false;
  let crashed = false;

  if (mode === 'playing') {
    const input = readControls();
    steer = input.steer;
    throttle = input.throttle;
    const n = updateNitro(nitro, input.boost, player.speed, dt, stats);
    nitro = n.nitro;
    boosting = n.boosting;

    const moved = stepBike(player, input, dt, stats, boosting);
    const walls = collideWorld(moved, world, spec.radius);
    const hit = collideCars(walls.bike, cars, spec.radius);
    const impact = Math.abs(moved.speed);
    if ((walls.crashed || hit.crashed) && impact > 6 && crashCooldown <= 0) {
      crashed = true;
      crashCooldown = 0.8;
      shake = Math.min(1.2, impact / 25);
      sound.crash(Math.min(1, impact / 30));
      flash();
      const at = new THREE.Vector3(player.x, 1, player.z);
      particles.burst(at, 18, [0xffd23f, 0xff8a2b, 0xffffff], 9, 0.5, 0.16, 12, 2.5);
      particles.burst(at, 10, [0x9a8a78, 0x7d6f60], 3, 0.9, 0.5, -0.5);
    }
    crashCooldown -= dt;
    player = hit.bike;

    const misses = nearMisses(player, cars, spec.radius);
    const st = stepStreak(streak, misses, crashed, dt);
    streak = st.streak;
    nitro = Math.min(1, nitro + st.nitro);
    if (st.bonus > 0) {
      career = addMoney(career, st.bonus, `Near-miss bonus x${streak.combo}`, gameTime);
      sound.nearMiss(streak.combo);
      hud.comboCount.textContent = `x${streak.combo}`;
      hud.combo.classList.add('bump');
      requestAnimationFrame(() => hud.combo.classList.remove('bump'));
      if (streak.best > career.bestCombo) career = { ...career, bestCombo: streak.best };
    }
    if (st.lost && crashed) toast('Combo lost', 'bad');

    handleJob(dt, crashed);

    offerTimer -= dt;
    if (offerTimer <= 0) {
      offerTimer = 3;
      refreshJobs();
    }
    saveTimer -= dt;
    if (saveTimer <= 0) {
      saveTimer = 10;
      persist();
    }
    updateHud(dt);
    phone.refresh();
  }

  stepTraffic(cars, world, player, spec.radius, trafficRng, dt);
  recycleTimer -= dt;
  if (recycleTimer <= 0) {
    recycleTimer = 1;
    recycleTraffic(cars, world, player, trafficRng, 420);
  }

  // Traffic models follow the simulation, easing round corners.
  cars.forEach((c, i) => {
    const m = carModels[i];
    const jump = Math.hypot(m.root.position.x - c.x, m.root.position.z - c.z);
    if (jump > 12) m.root.position.set(c.x, 0, c.z);
    else m.root.position.lerp(tmpV.set(c.x, 0, c.z), Math.min(1, dt * 12));
    let d = c.heading - m.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    m.root.rotation.y += jump > 12 ? d : d * Math.min(1, dt * 8);
    m.spin(c.speed * dt);
  });

  // Player vehicle pose.
  if (vehicle) {
    const leanMax = career.vehicle === 'boda' ? 0.5 : 0.04;
    lean += (steer * Math.min(1, Math.abs(player.speed) / stats.maxSpeed) * leanMax - lean) * Math.min(1, dt * 8);
    vehicle.root.position.set(player.x, 0, player.z);
    vehicle.root.rotation.set(0, player.heading, 0);
    vehicle.tilt.rotation.z = career.vehicle === 'boda' ? -lean : lean;
    vehicle.spin(player.speed * dt);
  }

  smokeTimer -= dt;
  if (smokeTimer <= 0 && mode === 'playing') {
    smokeTimer = 0.04;
    const f = forward(player.heading);
    const back = new THREE.Vector3(player.x - f.x * (spec.radius + 0.6), 0.5, player.z - f.z * (spec.radius + 0.6));
    if (boosting) particles.emit(back, tmpV.set(-f.x * 6, 0.5, -f.z * 6), Math.random() < 0.5 ? 0x2de2e6 : 0x9fb8ff, 0.3, 0.3, 0, 2.5);
    else if (throttle > 0 && Math.abs(player.speed) < 10) particles.emit(back, tmpV.set(-f.x * 1.5, 1, -f.z * 1.5), 0xbfb8ae, 0.7, 0.35, -0.6);
  }
  particles.update(dt);
  crowd?.update(dt, clock, player, player.speed);

  // Target marker and arrow.
  if (mode === 'playing' && job) {
    const t = jobTarget(job);
    const o = job.offer;
    const colour = job.phase === 'pickup' && o.type !== 'route' ? 0xffd23f : KIND_COLOUR[o.kind] ?? 0x37d67a;
    marker.root.visible = true;
    marker.root.position.set(t.x, 0, t.z);
    marker.setColour(colour);
    arrow.visible = settings.camera !== 'first';
    arrow.position.set(player.x, (career.vehicle === 'matatu' ? 4.6 : 3.6) + Math.sin(clock * 4) * 0.15, player.z);
    arrow.lookAt(t.x, arrow.position.y, t.z);
    arrowMat.color.setHex(colour).multiplyScalar(1.6);
    minimap.draw(player, t, `#${colour.toString(16).padStart(6, '0')}`, cars);
  } else {
    marker.root.visible = false;
    arrow.visible = false;
    if (mode === 'playing') minimap.draw(player, null, '#fff', cars);
  }
  marker.update(clock);

  // Time of day, lights and glow.
  const focus = tmpV.set(player.x, 0, player.z).clone();
  const night = env.update(daylight(gameTime), focus, clock);
  cityView?.setNight(night);
  setCarLights(night);
  vehicle?.update(night, boosting, clock, steer);
  bloom.strength = 0.12 + night * 0.4;

  const speedFrac = Math.abs(player.speed) / stats.maxSpeed;
  hud.speedLines.style.opacity = String(boosting ? 0.3 : Math.max(0, (speedFrac - 0.9) * 2) * 0.2);
  sound.engine(Math.min(1.4, speedFrac), throttle, boosting, mode === 'playing');

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) hud.toast.classList.remove('show');
  }
  if (noticeTimer > 0) {
    noticeTimer -= dt;
    if (noticeTimer <= 0) hud.notice.hidden = true;
  }

  updateCamera(dt, mode === 'title');
  if (bloom.enabled) composer.render(dt);
  else renderer.render(scene, camera);
}

show('loading');
requestAnimationFrame(frame);
load().catch((err) => {
  $('load-text').textContent = `Could not load the map: ${err instanceof Error ? err.message : String(err)}`;
});
