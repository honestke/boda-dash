import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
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
  type Home,
  type Signals,
  findHome,
  buildSignals,
  spawnTraffic,
  startPose,
  stepTraffic,
} from './world';
import {
  type Career,
  type DrivingTest,
  type Job,
  type Offer,
  type Streak,
  type VehicleId,
  VEHICLES,
  APP_NAMES,
  FUEL_PRICE,
  JERRYCAN,
  LICENCES,
  DOCS,
  STORY,
  TIRED,
  cannotGetDoc,
  getDoc,
  addMoney,
  advanceStory,
  beatenToIt,
  eat,
  energyUsed,
  afterCommission,
  buyVehicle,
  canSitTest,
  cannotBuy,
  cannotTake,
  fuelUsed,
  jobLoad,
  jobTarget,
  payOffLoan,
  settleDays,
  startTest,
  stepTest,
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
  buildHomeSign,
  buildSignalLights,
  buildStations,
  pickStations,
  type Station,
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

// v4: Nairobi & Kiambu map, a mabati home in Mathare, papers and gear. Older saves start a fresh career.
const SAVE_KEY = 'boda-dash:nairobi:v4';
const touchDevice = window.matchMedia('(pointer: coarse)').matches;
const DEFAULT_SETTINGS: Settings = { camera: 'chase', quality: touchDevice ? 'low' : 'high', showFps: false, sound: true };

function loadSave(): Save {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Partial<Save> | null;
    if (raw?.career) {
      const fresh = newCareer();
      const career: Career = { ...fresh, ...raw.career, upgrades: { ...fresh.upgrades, ...raw.career.upgrades }, fuel: { ...fresh.fuel, ...raw.career.fuel }, docs: raw.career.docs ?? [] };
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

let resetting = false;
function persist(): void {
  if (mode === 'loading' || resetting) return; // nothing real to save, or the save is being wiped
  localStorage.setItem(SAVE_KEY, JSON.stringify({ career, settings, time: gameTime, pos: player } satisfies Save));
}

// ---------- Renderer ----------

const high = settings.quality === 'high';
const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !high, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, high ? 2 : 1.25));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// ACES keeps strong sun and deep shadow punchy, with highlights that roll off.
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 4000);
const env = createEnvironment(scene, renderer, settings.quality);

/** Film-style finish: gentle contrast curve, vignette and fine grain. */
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, res: { value: new THREE.Vector2(1, 1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; uniform vec2 res; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 x = c.rgb;
      x = mix(x, x * x * (3.0 - 2.0 * x), 0.2);
      float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
      x = mix(vec3(l), x, 1.08);
      vec2 d = (vUv - 0.5) * vec2(1.0, 0.8);
      x *= mix(0.7, 1.0, smoothstep(0.8, 0.2, length(d)));
      float n = fract(sin(dot(vUv * res + time, vec2(12.9898, 78.233))) * 43758.5453);
      x += (n - 0.5) * 0.02;
      gl_FragColor = vec4(x, c.a);
    }`,
};

// High quality: multisampled HDR buffer, ambient occlusion, bloom and grading.
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const ao = new GTAOPass(scene, camera, 1, 1);
ao.output = GTAOPass.OUTPUT.Default;
ao.blendIntensity = 0.85;
ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.5, thickness: 1.5, scale: 1, samples: 12 });
composer.addPass(ao);
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.5, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass(GradeShader);
composer.addPass(grade);

function draw(dt: number): void {
  grade.uniforms.time.value = (grade.uniforms.time.value + dt) % 100;
  if (high) composer.render(dt);
  else renderer.render(scene, camera);
}

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  if (high) {
    composer.setSize(w, h);
    const pr = renderer.getPixelRatio();
    ao.setSize(w * pr, h * pr);
    grade.uniforms.res.value.set(w * pr, h * pr);
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Trade sharpness for smoothness: drop the resolution while frames are slow, restore it when there is room.
const fullRatio = renderer.getPixelRatio();
let scale = 1;
let scaleFrames = 0;
let scaleTime = 0;
let steadyTime = 0;
function adaptResolution(ms: number): void {
  if (ms > 1000) return; // the app was in the background
  scaleFrames++;
  scaleTime += ms;
  if (scaleTime < 1500) return;
  const fps = (scaleFrames * 1000) / scaleTime;
  scaleFrames = scaleTime = 0;
  steadyTime = fps > 54 ? steadyTime + 1 : 0;
  let next = scale;
  if (fps < 32) next = Math.max(0.5, scale - (fps < 20 ? 0.2 : 0.1));
  else if (steadyTime >= 6) next = Math.min(1, scale + 0.1);
  if (next === scale) return;
  scale = next;
  steadyTime = 0;
  renderer.setPixelRatio(fullRatio * scale);
  composer.setPixelRatio(fullRatio * scale);
  resize();
}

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
  nitro: $('nitro-fill'),
  fuel: $('hud-fuel'),
  fuelIcon: $('fuel-icon'),
  pump: $('pump'),
  pumpTitle: $('pump-title'),
  pumpFill: $('pump-fill'),
  nitroLabel: $('nitro-label'),
  fuelFill: $('fuel-fill'),
  fuelText: $('fuel-text'),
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
const EYES: Record<VehicleId, [number, number, number]> = { bicycle: [0, 1.62, -0.16], boda: [0, 1.56, -0.22], saloon: [-0.4, 1.19, -0.2], pickup: [-0.4, 1.42, 0.0], matatu: [-0.4, 1.66, 1.08] };
const CHASE: Record<VehicleId, [number, number]> = { bicycle: [4.6, 2.1], boda: [5.2, 2.2], saloon: [7, 2.6], pickup: [8, 3], matatu: [9.5, 3.6] };

function setVehicle(id: VehicleId): void {
  if (vehicle) scene.remove(vehicle.root);
  vehicle = buildPlayerVehicle(id);
  driving = id;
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
  else if (o.type === 'cargo') vehicle.setCargo(job.phase === 'dropoff' ? 'cargo' : null, 0);
  else vehicle.setCargo(null, Math.min(8, job.aboard));
}

// ---------- Loading ----------

async function load(): Promise<void> {
  const fill = $('load-fill');
  const text = $('load-text');
  let mark = performance.now();
  const step = async (pct: number, msg: string) => {
    if (import.meta.env.DEV) console.debug(`[load] ${Math.round(performance.now() - mark)} ms before: ${msg}`);
    fill.style.width = `${pct}%`;
    text.textContent = msg;
    await new Promise((r) => setTimeout(r, 30));
    mark = performance.now();
  };
  await step(10, 'Downloading the Nairobi street map…');
  const res = await fetch(`${import.meta.env.BASE_URL}maps/nairobi-kiambu.json`);
  const data = (await res.json()) as MapData;
  await step(35, 'Building the road network…');
  world = buildWorld(data);
  await step(55, `Raising ${world.buildings.length.toLocaleString()} buildings…`);
  cityView = buildCity(world, settings.quality);
  scene.add(cityView.group);
  // Many forecourts in town, fewer out along the highways.
  const town = (p: { x: number; z: number }) => Math.hypot(p.x, p.z) < 7000;
  stations = [...pickStations(world, 16, town, 99), ...pickStations(world, 24, (p) => !town(p), 7)];
  stationView = buildStations(stations, FUEL_PRICE.petrol, FUEL_PRICE.diesel);
  home = findHome(world);
  if (home) scene.add(buildHomeSign(home.house, home.door));
  signals = buildSignals(world);
  signalView = buildSignalLights(world, signals);
  scene.add(signalView.group);
  scene.add(stationView.group);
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
    const m = buildCar(c.kind, high);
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

// On-screen steering wheel: drag it round; it springs back to centre when let go.
const WHEEL_LOCK = 135; // degrees either way
let wheelSteer = 0;
{
  const wheel = $('wheel');
  const rim = wheel.querySelector<HTMLElement>('.wheel-rim')!;
  let grab: { id: number; start: number; base: number } | null = null;
  let angle = 0;
  const pointerAngle = (e: PointerEvent) => {
    const r = wheel.getBoundingClientRect();
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const show = (a: number) => {
    angle = Math.max(-WHEEL_LOCK, Math.min(WHEEL_LOCK, a));
    rim.style.transform = `rotate(${angle}deg)`;
    wheelSteer = -angle / WHEEL_LOCK; // turning clockwise steers right
  };
  wheel.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    wheel.setPointerCapture(e.pointerId);
    grab = { id: e.pointerId, start: pointerAngle(e), base: angle };
    wheel.classList.add('held');
  });
  wheel.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id) return;
    let d = pointerAngle(e) - grab.start;
    d = ((d + 540) % 360) - 180; // shortest way round
    show(grab.base + d);
    // Re-anchor so the wheel can be turned past half a turn.
    grab.start = pointerAngle(e);
    grab.base = angle;
  });
  const release = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    grab = null;
    wheel.classList.remove('held');
    show(0);
  };
  wheel.addEventListener('pointerup', release);
  wheel.addEventListener('pointercancel', release);
}

// Speedometer dial, redrawn only when the reading changes.
const dial = $('dial') as unknown as HTMLCanvasElement;
const dialCtx = dial.getContext('2d')!;
let dialKey = '';
function drawDial(kmh: number, top: number, nitroFrac: number, boost: boolean, fuelFrac: number | null): void {
  const key = `${Math.round(kmh)}|${top}|${Math.round(nitroFrac * 40)}|${boost}|${fuelFrac === null ? '-' : Math.round(fuelFrac * 60)}`;
  if (key === dialKey) return;
  dialKey = key;
  const g = dialCtx;
  const s = dial.width;
  const c = s / 2;
  const r = s * 0.42;
  const a0 = Math.PI * 0.75;
  const a1 = Math.PI * 2.25;
  const at = (v: number) => a0 + (a1 - a0) * Math.min(1.1, v / top);
  g.clearRect(0, 0, s, s);
  g.fillStyle = 'rgba(12,12,16,0.62)';
  g.beginPath();
  g.arc(c, c, r + s * 0.06, 0, Math.PI * 2);
  g.fill();
  // Ticks and numbers.
  g.lineCap = 'round';
  const step = top <= 120 ? 10 : 20;
  for (let v = 0; v <= top; v += step / 2) {
    const a = at(v);
    const major = v % step === 0;
    const red = v > top * 0.85;
    g.strokeStyle = red ? '#ff4d6a' : 'rgba(255,255,255,0.85)';
    g.lineWidth = major ? s * 0.012 : s * 0.006;
    g.beginPath();
    g.moveTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
    g.lineTo(c + Math.cos(a) * (r - (major ? s * 0.05 : s * 0.028)), c + Math.sin(a) * (r - (major ? s * 0.05 : s * 0.028)));
    g.stroke();
    if (major && v % (step * 2) === 0) {
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.font = `600 ${s * 0.055}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(v), c + Math.cos(a) * (r - s * 0.1), c + Math.sin(a) * (r - s * 0.1));
    }
  }
  // Speed arc.
  g.strokeStyle = boost ? '#2de2e6' : '#ffd23f';
  g.lineWidth = s * 0.018;
  g.beginPath();
  g.arc(c, c, r + s * 0.025, a0, at(kmh));
  g.stroke();
  // Nitro arc along the bottom.
  g.strokeStyle = 'rgba(255,255,255,0.15)';
  g.lineWidth = s * 0.02;
  g.beginPath();
  g.arc(c, c, r * 0.62, Math.PI * 0.3, Math.PI * 0.7);
  g.stroke();
  g.strokeStyle = '#2de2e6';
  g.beginPath();
  g.arc(c, c, r * 0.62, Math.PI * 0.7 - Math.PI * 0.4 * nitroFrac, Math.PI * 0.7);
  g.stroke();
  // Fuel gauge, E to F, inside the dial like a real dashboard.
  if (fuelFrac !== null) {
    const f0 = Math.PI * 1.2;
    const f1 = Math.PI * 1.8;
    const fr = r * 0.42;
    const fy = c + r * 0.12;
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = s * 0.03;
    g.beginPath();
    g.arc(c, fy, fr, f0, f1);
    g.stroke();
    g.strokeStyle = fuelFrac < 0.15 ? '#ff4d4d' : '#ffb800';
    g.beginPath();
    g.arc(c, fy, fr, f0, f0 + (f1 - f0) * Math.max(0, Math.min(1, fuelFrac)));
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.font = `700 ${s * 0.045}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.fillText('E', c + Math.cos(f0) * (fr + s * 0.06), fy + Math.sin(f0) * (fr + s * 0.04));
    g.fillText('F', c + Math.cos(f1) * (fr + s * 0.06), fy + Math.sin(f1) * (fr + s * 0.04));
    g.font = `${s * 0.05}px system-ui, sans-serif`;
    g.fillText('⛽', c, fy - fr + s * 0.09);
  }
  // Needle.
  const a = at(kmh);
  g.strokeStyle = '#ff3d6e';
  g.lineWidth = s * 0.016;
  g.beginPath();
  g.moveTo(c - Math.cos(a) * s * 0.04, c - Math.sin(a) * s * 0.04);
  g.lineTo(c + Math.cos(a) * (r - s * 0.03), c + Math.sin(a) * (r - s * 0.03));
  g.stroke();
  // Readout.
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `italic 800 ${s * 0.2}px system-ui, sans-serif`;
  g.fillText(String(Math.round(kmh)), c, c + s * 0.12);
  g.font = `600 ${s * 0.05}px system-ui, sans-serif`;
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.fillText('km/h', c, c + s * 0.25);
}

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
    steer: Math.max(-1, Math.min(1, (left ? 1 : 0) - (right ? 1 : 0) + wheelSteer)),
    boost: k('ShiftLeft', 'ShiftRight', 'KeyN') || touch.boost,
  };
}

// ---------- Phone ----------

const phone = new Phone(
  $('phone'),
  () => ({ career, offers, job, player, time: gameTime, settings, map: mapImage, test, nearStation: stationHere()?.brand ?? null, stations }),
  {
    accept(offer) {
      const why = test ? 'Finish your driving test first' : job ? 'Finish your current job first' : cannotTake(offer, career.vehicle, career.docs);
      if (why) return toast(why, 'bad');
      if (beatenToIt(offer, rating(career), rng)) {
        offers = offers.filter((o) => o.id !== offer.id);
        sound.fail();
        return toast('Too slow! Another rider took that order.', 'bad');
      }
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
    buyVehicle(id, how) {
      if (job || test) return toast('Finish what you are doing first', 'bad');
      const why = cannotBuy(career, id, how);
      if (why) return toast(why, 'bad');
      const next = buyVehicle(career, id, gameTime, how);
      if (!next) return;
      career = next;
      sound.cash();
      setVehicle(id);
      toast(how === 'loan' ? `Financed: ${VEHICLES[id].name}. Repayments start at midnight.` : `You bought a ${VEHICLES[id].name}!`, 'good');
      if (VEHICLES[id].tank > 0 && career.fuel[id] < 1) notice('Empty tank', ' Dealers hand over vehicles on reserve. Find a petrol station (⛽) before you run dry.');
      persist();
    },
    payOffLoan(id) {
      const next = payOffLoan(career, id, gameTime);
      if (!next) return toast('Not enough money', 'bad');
      career = next;
      sound.cash();
      toast('Loan cleared! The logbook is yours.', 'good');
      persist();
    },
    bookTest(cls) {
      if (job || test) return;
      const why = canSitTest(career, cls);
      if (why) return toast(why, 'bad');
      const l = LICENCES[cls];
      career = addMoney(career, -l.fee, `Driving school: class ${cls}`, gameTime);
      test = startTest(cls, rng, world.spots, player);
      setVehicle(l.vehicle);
      sound.click();
      togglePhone(false);
      notice(`Class ${cls} test`, ' Drive through each green checkpoint. Stop fully at red STOP points. Keep under 50 km/h and hit nothing.');
      persist();
    },
    cancelTest() {
      if (!test) return;
      endTest();
      toast('Test abandoned. The fee is not refunded.', 'bad');
    },
    getDoc(id) {
      const why = cannotGetDoc(career, id);
      if (why) return toast(why, 'bad');
      career = getDoc(career, id, gameTime)!;
      sound.cash();
      toast(`✓ ${DOCS[id].name}`, 'good');
      persist();
    },
    eat(food) {
      const next = eat(career, food, gameTime);
      if (!next) return toast(career.energy >= 100 ? 'You are full' : 'Not enough money', 'bad');
      career = next;
      sound.cash();
      toast(`Nguvu ${Math.round(career.energy)}%`, 'good');
      persist();
    },
    refuel(litres) {
      refuel(litres);
    },
    callJerrycan() {
      const v = VEHICLES[career.vehicle];
      if (v.tank === 0) return toast('A bicycle runs on chai, not petrol', 'bad');
      const cost = Math.round(JERRYCAN.fee + JERRYCAN.litres * FUEL_PRICE[v.fuel]);
      if (career.wallet < cost) return toast('Not enough money', 'bad');
      const l = Math.min(JERRYCAN.litres, v.tank - career.fuel[career.vehicle]);
      career = addMoney(career, -cost, `Jerrycan delivery: ${l.toFixed(1)} L`, gameTime);
      career = { ...career, fuel: { ...career.fuel, [career.vehicle]: career.fuel[career.vehicle] + l } };
      fuelWarned = false;
      toast(`A rider brought ${l.toFixed(1)} L`, 'good');
      persist();
    },

    useVehicle(id) {
      if (job || test || !career.owned.includes(id)) return;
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
  resetting = true; // stop the reload from saving the old career again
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
document.querySelectorAll<HTMLButtonElement>('[data-pump]').forEach((b) => b.addEventListener('click', () => refuel(Number(b.dataset.pump))));
$('pause-btn').addEventListener('click', togglePause);

function play(): void {
  // In a phone browser: fill the screen and turn to landscape (either way round), like a console game.
  // The Android app is already full screen and landscape.
  const inApp = !!(window as { Capacitor?: { isNativePlatform?(): boolean } }).Capacitor?.isNativePlatform?.();
  if (touchDevice && !inApp && !document.fullscreenElement) {
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => undefined);
  }
  sound.start();
  sound.setMuted(!settings.sound);
  sound.click();
  mode = 'playing';
  show(null);
  hud.root.hidden = false;
  last = performance.now();
  if (!offers.length) refreshJobs();
  if (career.trips === 0 && !job) {
    const ch = STORY[career.story];
    notice(`SMS from ${ch.from}`, ` ${ch.text} Goal: ${ch.goal}. Open your phone (📱 or Tab): orders come to Haraka, and fast hands get them.`);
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
  const res = refreshOffers(offers, rng, world.spots, player, gameTime, career.vehicle, () => offerId++, rating(career), career.trips);
  offers = res.offers;
  if (job || mode !== 'playing') return;
  const mine = res.added.filter((o) => !before.has(o.id) && !cannotTake(o, career.vehicle, career.docs));
  if (mine.length) {
    const o = mine[0];
    const app = APP_NAMES[o.type];
    notice(`${app}: new ${o.type === 'route' ? 'route' : o.type === 'ride' ? 'ride request' : o.type === 'cargo' ? 'load' : 'order'}`, ` ${o.title} · KSh ${o.pay.toLocaleString()}`);
    sound.ping();
  }
}

// ---------- Fuel, days, loans and driving tests ----------

let stations: Station[] = [];
let signals: Signals | null = null;
let home: Home | null = null;
let signalView: { group: THREE.Group; update(): void } | null = null;
let hootTimer = 3;
let stationView: { group: THREE.Group; setNight(n: number): void } | null = null;
let test: DrivingTest | null = null;
let driving: VehicleId = career.vehicle; // differs from career.vehicle during a driving test
let fuelWarned = false;
let dayTimer = 0;

function drivingStats() {
  const ups = test ? NO_UPGRADES : career.upgrades[driving];
  return vehicleStats(driving, ups, jobLoad(job));
}

/** The forecourt you are stopped at, if any. */
function stationHere(): Station | null {
  if (Math.abs(player.speed) > 1) return null;
  return stations.find((s) => distance(s, player) < 14) ?? null;
}

let tiredWarned = false;
function burnFuel(metres: number, throttle: number, boost: boolean, dt: number): void {
  if (test) return; // the school car is fuelled by the school
  const id = career.vehicle;
  const spec = VEHICLES[id];
  career.energy = Math.max(0, career.energy - energyUsed(id, throttle, boost, dt));
  if (career.energy < 25 && !tiredWarned) {
    tiredWarned = true;
    toast(career.energy < TIRED ? 'Exhausted! Eat something (Chakula app)' : 'You are getting tired: eat something soon', 'bad');
  } else if (career.energy > 30) tiredWarned = false;
  if (spec.tank === 0) return;
  const left = Math.max(0, career.fuel[id] - fuelUsed(id, metres, throttle, boost, dt));
  career.fuel = { ...career.fuel, [id]: left };
  if (left <= 0 && !fuelWarned) {
    fuelWarned = true;
    sound.fail();
    notice('Out of fuel!', ' Push it to a petrol station, or open Mafuta on your phone and call a rider with a jerrycan.');
  } else if (left < spec.tank * 0.15 && left > 0 && !fuelWarned) {
    fuelWarned = true;
    toast('Fuel low: find a petrol station ⛽', 'bad');
  }
}

function handleStory(): void {
  const res = advanceStory(career);
  if (res.career === career) return;
  career = res.career;
  sound.cash();
  const next = STORY[career.story];
  const done = res.finished[res.finished.length - 1];
  if (next) notice(`✓ ${done.title} · SMS from ${next.from}`, ` ${next.text} Next goal: ${next.goal}.`);
  else notice('✓ Mwenye fleet', ' You made it: from a bicycle to your own fleet, all paid for. Keep driving, keep earning.');
  persist();
}

function refuel(litres: number): void {
  if (VEHICLES[career.vehicle].tank === 0) return toast('A bicycle runs on chai, not petrol', 'bad');
  const at = stationHere();
  if (!at) return toast('Stop at a petrol station first', 'bad');
  const v = VEHICLES[career.vehicle];
  const price = FUEL_PRICE[v.fuel];
  const l = Math.min(v.tank - career.fuel[career.vehicle], litres, Math.floor((career.wallet / price) * 10) / 10);
  if (l <= 0.05) return toast(career.wallet < price ? 'Not enough money' : 'Tank is full', 'bad');
  const cost = Math.round(l * price);
  career = addMoney(career, -cost, `${at.brand}: ${l.toFixed(1)} L ${v.fuel}`, gameTime);
  career = { ...career, fuel: { ...career.fuel, [career.vehicle]: career.fuel[career.vehicle] + l } };
  fuelWarned = false;
  sound.cash();
  toast(`+${l.toFixed(1)} L · KSh ${cost.toLocaleString()}`, 'good');
  persist();
}

function atHome(): boolean {
  return !!home && distance(player, home.door) < 60;
}

function handleDays(): void {
  handleStory();
  const res = settleDays(career, gameTime, atHome());
  if (res.career === career || !res.events.length) {
    career = res.career;
    return;
  }
  const had = career.vehicle;
  career = res.career;
  let paid = 0;
  for (const e of res.events) {
    if (e.type === 'paid') paid += e.amount;
    else if (e.type === 'missed') toast(`Missed ${e.loan.lender} payment! Arrears KSh ${e.loan.arrears.toLocaleString()}`, 'bad');
    else if (e.type === 'repossessed') {
      sound.fail();
      notice('Repossessed', ` ${e.vehicle} taken back by the lender after 3 missed payments.`);
    }
  }
  if (paid) toast(`Midnight: KSh ${paid.toLocaleString()} for rent, loans and running costs`);
  if (career.wallet < 0) notice('Deni (debt)', ` You owe KSh ${Math.round(-career.wallet).toLocaleString()}. The landlord is asking for rent. Work the lunch and evening rush, when the apps are busiest.`);
  if (career.vehicle !== had && !test) setVehicle(career.vehicle);
  persist();
}

function endTest(): void {
  test = null;
  setVehicle(career.vehicle);
  persist();
}

function handleTest(dt: number, crashed: boolean): void {
  if (!test) return;
  const cls = test.cls;
  const res = stepTest(test, player, player.speed, dt, crashed);
  test = res.test;
  for (const e of res.events) {
    if (e.type === 'checkpoint') sound.pickup();
    else if (e.type === 'fault') toast(`Fault: ${e.text} (−${e.points})`, 'bad');
    else if (e.type === 'passed') {
      sound.deliver();
      career = { ...career, licences: [...career.licences, cls] };
      notice(`Passed! Class ${cls}`, ` Score ${e.score}/100. You can now buy a ${VEHICLES[LICENCES[cls].vehicle].name.toLowerCase()} in the Motors app, with cash or on a loan.`);
      endTest();
    } else if (e.type === 'failed') {
      sound.fail();
      notice('Test failed', ` ${e.reason} (score ${e.score}/100). Book again in the Leseni app.`);
      endTest();
    }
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
      toast(o.type === 'cargo' ? 'Loaded. Drive gently, you are heavier now.' : 'Parcel collected. Deliver it!', 'good');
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
      const { net, fee } = afterCommission(o.type, e.pay);
      const total = net + e.tip;
      toast(`+KSh ${total.toLocaleString()}${fee ? ` (app fee ${fee})` : ''}  ${stars}`, 'good');
      particles.burst(new THREE.Vector3(player.x, 1.5, player.z), 50, [0xffd23f, 0x37d67a, 0xff3d8b, 0x2de2e6, 0xffffff], 12, 1.3, 0.28, 14, 1.6);
      const label = o.type === 'route' ? `${o.title} completed` : o.type === 'ride' ? `Ride: ${o.title}` : o.type === 'cargo' ? `Load: ${o.title}` : `Delivery: ${o.title}`;
      finishTrip(total, e.stars, `${label}${fee ? ` (after ${APP_NAMES[o.type]} fee KSh ${fee})` : ''}`);
      if (o.type === 'ride') career = { ...career, rides: career.rides + 1 };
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
  const stats = drivingStats();
  const tankSize = VEHICLES[career.vehicle].tank;
  drawDial(Math.abs(player.speed) * 3.6, Math.ceil((stats.maxSpeed * 3.6 * 1.25) / 20) * 20, nitro, boosting, test ? 1 : tankSize > 0 ? career.fuel[career.vehicle] / tankSize : null);
  hud.nitro.style.width = `${nitro * 100}%`;
  const tank = VEHICLES[career.vehicle].tank;
  const litres = career.fuel[career.vehicle];
  hud.fuel.hidden = !!test || tank > 0; // fuel lives in the dial; the bar shows a cyclist's energy
  if (!test && tank === 0) {
    // Bicycle: show the rider's energy instead of fuel.
    hud.fuelIcon.textContent = '💪';
    hud.nitroLabel.textContent = 'SPRINT';
    hud.fuelFill.style.width = `${career.energy}%`;
    hud.fuel.classList.toggle('low', career.energy < 25);
    hud.fuelText.textContent = `${Math.round(career.energy)}%`;
  } else {
    hud.fuelIcon.textContent = '⛽';
    hud.nitroLabel.textContent = 'NITRO';
    hud.fuelFill.style.width = `${test ? 100 : (litres / tank) * 100}%`;
    hud.fuel.classList.toggle('low', !test && litres < tank * 0.15);
    hud.fuelText.textContent = test ? 'School car' : `${litres.toFixed(1)} L`;
  }
  if (test) {
    const p = test.points[test.index];
    hud.job.hidden = false;
    hud.jobBadge.textContent = `Test ${test.cls}`;
    hud.jobBadge.className = 'badge route';
    hud.jobTitle.textContent = `Checkpoint ${test.index + 1}/${test.points.length} · ${test.score}/100`;
    hud.jobTime.textContent = mmss(test.timeLeft);
    hud.jobTime.classList.toggle('low', test.timeLeft < 20);
    const d = distance(player, p);
    hud.jobDist.textContent = d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`;
    hud.jobStep.textContent = test.stopAt[test.index] ? 'STOP fully at the red point' : 'Drive through the green point';
    hud.jobExtra.textContent = Math.abs(player.speed) * 3.6 > 50 ? 'Slow down! 50 km/h' : 'Limit 50 km/h';
    return finishHud(dt);
  }
  hud.combo.classList.toggle('show', streak.combo > 0);
  hud.comboFill.style.width = `${(streak.timer / 3) * 100}%`;
  const pending = phone.pending();
  hud.phoneDot.hidden = pending === 0 || phone.isOpen;

  hud.job.hidden = !job;
  finishHud(dt);
  if (!job) return;
  if (job) {
    const o = job.offer;
    const t = jobTarget(job);
    const d = distance(player, t);
    hud.jobBadge.textContent = o.type === 'delivery' ? (o.kind === 'standard' ? 'Parcel' : o.kind) : o.type === 'ride' ? 'Ride' : o.type === 'cargo' ? 'Cargo' : 'Matatu';
    hud.jobBadge.className = `badge ${o.type === 'delivery' ? o.kind : o.type}`;
    hud.jobTitle.textContent = o.title;
    hud.jobTime.textContent = mmss(job.timeLeft);
    hud.jobTime.classList.toggle('low', job.timeLeft < 20);
    hud.jobDist.textContent = d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`;
    const where = t.name ? ` on ${t.name}` : '';
    const stopNow = d < 15 && o.type !== 'delivery';
    if (o.type === 'delivery') hud.jobStep.textContent = job.phase === 'pickup' ? `Collect the parcel${where}` : `Deliver it${where}`;
    else if (o.type === 'ride') hud.jobStep.textContent = stopNow ? 'Stop to let them in or out' : job.phase === 'pickup' ? `Pick up ${o.title}${where}` : `Drop off${where}`;
    else if (o.type === 'cargo') hud.jobStep.textContent = stopNow ? 'Stop and wait while it is loaded' : job.phase === 'pickup' ? `Collect the load${where}` : `Deliver the load${where}`;
    else hud.jobStep.textContent = stopNow ? 'Stop at the stage' : `Next stage${where} (${job.stop + 1}/${o.stops.length})`;
    hud.jobExtra.textContent = o.type === 'route' ? `${job.aboard} on board` : o.kind === 'fragile' && job.phase === 'dropoff' ? `Damage ${job.damage}/3` : `KSh ${o.pay.toLocaleString()}`;
  }

}

function finishHud(dt: number): void {
  streetTimer -= dt;
  if (streetTimer <= 0) {
    streetTimer = 0.5;
    const at = stationHere();
    hud.street.textContent = at ? `⛽ ${at.brand} station` : nearestEdge(world, player, 20)?.edge.name ?? '';
    const v = VEHICLES[career.vehicle];
    const show = !!at && v.tank > 0 && !test;
    hud.pump.hidden = !show;
    if (show) {
      const price = FUEL_PRICE[v.fuel];
      const space = Math.max(0, v.tank - career.fuel[career.vehicle]);
      hud.pumpTitle.textContent = `${at!.brand} · ${v.fuel} KSh ${price.toFixed(2)}/L`;
      hud.pumpFill.textContent = space < 0.1 ? 'Tank full' : `Fill up · KSh ${Math.round(space * price).toLocaleString()}`;
    }
  }
}

// ---------- Camera ----------

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.06);
const ridePitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.2); // riders look down over the bars

function chaseTargets(): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const f = forward(player.heading);
  const [back, height] = CHASE[driving];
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
  const stats = drivingStats();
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
    camera.quaternion.copy(tmpQ).multiply(flip).multiply(driving === 'boda' || driving === 'bicycle' ? ridePitch : pitch);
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
  if (mode === 'playing') adaptResolution(now - last);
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
    if (mode === 'paused') draw(0);
    return;
  }
  clock += dt;
  gameTime += dt;
  const spec = VEHICLES[driving];
  const stats = drivingStats();

  let steer = 0;
  let throttle = 0;
  boosting = false;
  let crashed = false;

  if (mode === 'playing') {
    const input = readControls();
    const tankEmpty = !test && VEHICLES[career.vehicle].tank > 0 && career.fuel[career.vehicle] <= 0;
    if (tankEmpty && input.throttle > 0) {
      input.throttle = 0;
      input.boost = false;
    }
    if (!test && career.energy < TIRED) {
      // Exhausted: you can barely pedal (or keep your eyes open).
      input.throttle = Math.min(input.throttle, VEHICLES[career.vehicle].pedal ? 0.25 : 0.5);
      input.boost = false;
    }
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
    burnFuel(distance(player, hit.bike), input.throttle, boosting, dt);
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
    handleTest(dt, crashed);
    dayTimer -= dt;
    if (dayTimer <= 0) {
      dayTimer = 1;
      handleDays();
    }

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

  if (signals && signalView) {
    signals.time += dt;
    signalView.update();
  }
  stepTraffic(cars, world, player, spec.radius, trafficRng, dt, signals ?? undefined);
  hootTimer -= dt;
  if (hootTimer <= 0 && mode === 'playing' && cars.some((c) => c.waiting && c.speed < 0.5 && distance(c, player) < 14)) {
    hootTimer = 4 + Math.random() * 4;
    sound.horn(); // a matatu driver behind you loses patience
  }
  recycleTimer -= dt;
  if (recycleTimer <= 0) {
    recycleTimer = 1;
    recycleTraffic(cars, world, player, trafficRng, 420);
    cityView?.update(player);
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
    const twoWheels = driving === 'boda' || driving === 'bicycle';
    const leanMax = twoWheels ? 0.5 : 0.04;
    lean += (steer * Math.min(1, Math.abs(player.speed) / stats.maxSpeed) * leanMax - lean) * Math.min(1, dt * 8);
    vehicle.root.position.set(player.x, 0, player.z);
    vehicle.root.rotation.set(0, player.heading, 0);
    vehicle.tilt.rotation.z = twoWheels ? -lean : lean;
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
  const goal = test ? test.points[test.index] : job ? jobTarget(job) : null;
  if (mode === 'playing' && goal) {
    const t = goal;
    const colour = test ? (test.stopAt[test.index] ? 0xff3d4d : 0x2de27a) : job!.phase === 'pickup' && job!.offer.type !== 'route' ? 0xffd23f : KIND_COLOUR[job!.offer.kind] ?? 0x37d67a;
    marker.root.visible = true;
    marker.root.position.set(t.x, 0, t.z);
    marker.setColour(colour);
    arrow.visible = settings.camera !== 'first';
    arrow.position.set(player.x, (driving === 'matatu' ? 4.6 : 3.6) + Math.sin(clock * 4) * 0.15, player.z);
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
  stationView?.setNight(night);
  setCarLights(night);
  const tankLitres = VEHICLES[career.vehicle].tank;
  vehicle?.update(night, boosting, clock, steer, Math.abs(player.speed) * 3.6, test || !tankLitres ? 1 : career.fuel[career.vehicle] / tankLitres);
  // Glow only for lights after dark: by day the HDR sky would bloom into a haze.
  bloom.strength = night * 0.55;
  bloom.enabled = night > 0.05;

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
  draw(dt);
}

// Development-only handle for automated play-testing. Not included in production builds.
if (import.meta.env.DEV) {
  Object.assign(window, {
    __game: {
      THREE, scene, renderer, camera, bloom, ao, env, settings, phone,
      get world() { return world; },
      get player() { return player; },
      set player(p: Bike) { player = p; },
      get career() { return career; },
      set career(c: Career) { career = c; },
      get job() { return job; },
      get test() { return test; },
      set test(t: DrivingTest | null) { test = t; },
      get stations() { return stations; },
      get driving() { return driving; },
      handleDays,
      get offers() { return offers; },
      get mode() { return mode; },
      get cars() { return cars; },
      set time(t: number) { gameTime = t; },
      get time() { return gameTime; },
      jobTarget,
      buildCar,
      buildPlayerVehicle,
      setVehicle,
      refreshJobs,
      persist,
    },
  });
}

show('loading');
requestAnimationFrame(frame);
load().catch((err) => {
  $('load-text').textContent = `Could not load the map: ${err instanceof Error ? err.message : String(err)}`;
});
