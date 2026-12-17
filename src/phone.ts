import type { Bike, UpgradeKey } from './logic';
import { MAX_UPGRADE, UPGRADES, clockText, distance, upgradeCost } from './logic';
import {
  type BuyMode,
  type DocId,
  type Career,
  type DrivingTest,
  type Job,
  type JobType,
  type LicenceClass,
  type Offer,
  type VehicleId,
  COMMISSION,
  DOCS,
  cannotGetDoc,
  FOOD,
  FUEL_PRICE,
  RENT,
  STORY,
  demandAt,
  JERRYCAN,
  LICENCES,
  TEST,
  VEHICLES,
  VEHICLE_ORDER,
  canSitTest,
  cannotBuy,
  cannotTake,
  jobTarget,
  rating,
} from './career';
import { type MapImage, drawPhoneMap } from './minimap';

export interface Settings {
  camera: 'chase' | 'first';
  quality: 'high' | 'low';
  showFps: boolean;
  sound: boolean;
}

export interface PhoneState {
  career: Career;
  offers: Offer[];
  job: Job | null;
  player: Bike;
  time: number;
  settings: Settings;
  map: MapImage | null;
  test: DrivingTest | null;
  nearStation: string | null; // brand of the forecourt you are stopped at
  stations: { x: number; z: number }[];
}

export interface PhoneActions {
  accept(offer: Offer): void;
  cancelJob(): void;
  buyVehicle(id: VehicleId, mode: BuyMode): void;
  payOffLoan(id: VehicleId): void;
  bookTest(cls: LicenceClass): void;
  cancelTest(): void;
  refuel(litres: number): void;
  eat(food: string): void;
  getDoc(id: DocId): void;
  callJerrycan(): void;
  useVehicle(id: VehicleId): void;
  buyUpgrade(key: UpgradeKey): void;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  close(): void;
}

type AppId = 'story' | 'food' | 'home' | 'deliveries' | 'rides' | 'routes' | 'cargo' | 'wallet' | 'map' | 'garage' | 'school' | 'fuel' | 'settings';

const APPS: { id: Exclude<AppId, 'home'>; name: string; icon: string; colour: string; jobs?: JobType }[] = [
  { id: 'deliveries', name: 'Haraka', icon: '📦', colour: '#ff6b1a', jobs: 'delivery' },
  { id: 'rides', name: 'Safiri', icon: '🚕', colour: '#111111', jobs: 'ride' },
  { id: 'routes', name: 'Stage', icon: '🚌', colour: '#7b2dff', jobs: 'route' },
  { id: 'cargo', name: 'Mizigo', icon: '🛻', colour: '#8a5a2b', jobs: 'cargo' },
  { id: 'story', name: 'Maisha', icon: '💬', colour: '#25a244' },
  { id: 'food', name: 'Chakula', icon: '🍲', colour: '#d9822b' },
  { id: 'fuel', name: 'Mafuta', icon: '⛽', colour: '#e2231a' },
  { id: 'school', name: 'Leseni', icon: '🪪', colour: '#0b6e4f' },
  { id: 'map', name: 'Ramani', icon: '🗺️', colour: '#2a7de1' },
  { id: 'wallet', name: 'Pesa', icon: '💰', colour: '#13a05f' },
  { id: 'garage', name: 'Motors', icon: '🔧', colour: '#c0223f' },
  { id: 'settings', name: 'Settings', icon: '⚙️', colour: '#5c6370' },
];

const APP_INFO: Record<JobType, { title: string; blurb: string; empty: string }> = {
  delivery: { title: 'Haraka Deliveries', blurb: 'Parcels across the CBD. Faster = bigger tip.', empty: 'No parcels right now. Orders are scarce: wait near busy streets, and try the lunch (12–2) and evening (5–8) rush.' },
  ride: { title: 'Safiri Rides', blurb: 'Pick up passengers. Stop fully so they can get in.', empty: 'No ride requests right now.' },
  route: { title: 'Stage Matatu Routes', blurb: 'Run a route, stop at each stage, collect fares. KSh 70 a head.', empty: 'No routes open right now.' },
  cargo: { title: 'Mizigo Logistics', blurb: 'Move goods by pickup. Stop 3 s to load and unload. Heavy loads slow you down.', empty: 'No loads right now.' },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ksh = (n: number) => `KSh ${Math.round(n).toLocaleString()}`;
const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const km = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

function demandLabel(t: number): string {
  const d = demandAt(t);
  return d >= 1 ? '🔥 Rush hour: lots of orders' : d >= 0.7 ? 'Morning rush: orders picking up' : d >= 0.4 ? 'Quiet: few orders' : '🌙 Night: almost no orders';
}

export class Phone {
  isOpen = false;
  private app: AppId = 'home';
  private history: AppId[] = [];
  private lastKey = '';
  private zoom = 1;
  private screen: HTMLElement;

  constructor(
    private root: HTMLElement,
    private state: () => PhoneState,
    private actions: PhoneActions,
  ) {
    this.screen = root.querySelector<HTMLElement>('#phone-screen')!;
    root.querySelectorAll<HTMLButtonElement>('[data-phone]').forEach((b) =>
      b.addEventListener('click', () => {
        const what = b.dataset.phone;
        if (what === 'close') this.actions.close();
        else if (what === 'home') this.go('home', false);
        else this.back();
      }),
    );
    // Clicks inside the phone are handled by delegation so re-rendering never loses listeners.
    this.screen.addEventListener('click', (e) => this.onClick(e));
    this.screen.addEventListener('change', (e) => this.onChange(e));
  }

  open(app: AppId = this.app): void {
    this.isOpen = true;
    this.root.hidden = false;
    this.go(app, false);
  }

  close(): void {
    this.isOpen = false;
    this.root.hidden = true;
  }

  /** Offers your current vehicle can take, per app, for the badge on the HUD button. */
  pending(): number {
    const s = this.state();
    return s.job ? 0 : s.offers.filter((o) => !cannotTake(o, s.career.vehicle, s.career.docs)).length;
  }

  private go(app: AppId, push = true): void {
    if (push && this.app !== app) this.history.push(this.app);
    if (!push) this.history = app === 'home' ? [] : ['home'];
    this.app = app;
    this.lastKey = '';
    this.refresh(true);
  }

  private back(): void {
    const prev = this.history.pop();
    if (prev) {
      this.app = prev;
      this.lastKey = '';
      this.refresh(true);
    } else this.actions.close();
  }

  /** Re-render only when something the current app shows has changed. */
  refresh(force = false): void {
    if (!this.isOpen) return;
    const s = this.state();
    (this.root.querySelector('#phone-clock') as HTMLElement).textContent = clockText(s.time);
    if (this.app === 'map') {
      if (force || !this.screen.querySelector('canvas')) this.renderMap();
      this.drawMap();
      return;
    }
    const key = this.key(s);
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    this.screen.innerHTML = this.render(s);
  }

  private key(s: PhoneState): string {
    const offerIds = s.offers.map((o) => o.id).join(',');
    const job = s.job ? `${s.job.offer.id}:${s.job.phase}:${s.job.stop}` : '-';
    const minute = this.app === 'home' ? clockText(s.time) : '';
    const near = ['deliveries', 'rides', 'routes', 'cargo', 'fuel'].includes(this.app) ? Math.round(s.player.x / 50) + ':' + Math.round(s.player.z / 50) : '';
    return [this.app, offerIds, job, s.career.wallet, s.career.vehicle, s.career.owned.join(), JSON.stringify(s.career.upgrades), JSON.stringify(s.settings), minute, near, s.career.licences.join(), s.career.docs.join(), JSON.stringify(s.career.loans), Math.round(s.career.fuel[s.career.vehicle] * 2), Math.round(s.career.energy / 5), s.career.story, s.nearStation, s.test ? s.test.index + ':' + s.test.score : '-'].join('|');
  }

  private render(s: PhoneState): string {
    switch (this.app) {
      case 'home':
        return this.renderHome(s);
      case 'deliveries':
        return this.renderJobs(s, 'delivery', '#ff6b1a');
      case 'rides':
        return this.renderJobs(s, 'ride', '#111');
      case 'routes':
        return this.renderJobs(s, 'route', '#7b2dff');
      case 'cargo':
        return this.renderJobs(s, 'cargo', '#8a5a2b');
      case 'school':
        return this.renderSchool(s);
      case 'fuel':
        return this.renderFuel(s);
      case 'food':
        return this.renderFood(s);
      case 'story':
        return this.renderStory(s);
      case 'wallet':
        return this.renderWallet(s);
      case 'garage':
        return this.renderGarage(s);
      case 'settings':
        return this.renderSettings(s);
      default:
        return '';
    }
  }

  private renderHome(s: PhoneState): string {
    const counts: Partial<Record<JobType, number>> = {};
    for (const o of s.offers) if (!cannotTake(o, s.career.vehicle, s.career.docs)) counts[o.type] = (counts[o.type] ?? 0) + 1;
    const apps = APPS.map((a) => {
      const n = a.jobs && !s.job ? counts[a.jobs] ?? 0 : 0;
      return `<button class="app" data-app="${a.id}"><span class="icon" style="background:${a.colour}">${a.icon}</span>${a.name}${n ? `<span class="count">${n}</span>` : ''}</button>`;
    }).join('');
    return `<div class="home">
      <p class="home-time">${clockText(s.time)}</p>
      <p class="home-date">Nairobi · ${esc(VEHICLES[s.career.vehicle].name)}</p>
      <p class="home-date">${demandLabel(s.time)}</p>
      <div class="apps">${apps}</div>
    </div>`;
  }

  private activeCard(s: PhoneState): string {
    if (!s.job) return '';
    const j = s.job;
    const target = jobTarget(j);
    const step = j.offer.type === 'route'
      ? `Stop ${j.stop + 1} of ${j.offer.stops.length} · ${j.aboard} on board`
      : j.phase === 'pickup' ? 'Heading to pickup' : 'Heading to drop-off';
    return `<div class="offer active-card">
      <h4>${esc(j.offer.title)} <span>${ksh(j.offer.pay)}</span></h4>
      <p>${esc(step)} · ${km(distance(s.player, target))} · ${mmss(j.timeLeft)} left</p>
      <button data-cancel>Cancel job</button>
    </div>`;
  }

  private renderJobs(s: PhoneState, type: JobType, colour: string): string {
    const info = APP_INFO[type];
    const list = s.offers
      .filter((o) => o.type === type)
      .sort((a, b) => distance(s.player, a.from) - distance(s.player, b.from))
      .map((o) => {
        const why = s.job ? 'Finish your current job first' : cannotTake(o, s.career.vehicle, s.career.docs);
        const who = o.type === 'ride' ? ` · ${o.passengers} ${o.passengers === 1 ? 'passenger' : 'passengers'}` : '';
        const cut = COMMISSION[o.type] ? ` · you keep ${ksh(o.pay * (1 - COMMISSION[o.type]))}` : '';
        return `<div class="offer">
          <h4>${esc(o.title)} <span>${ksh(o.pay)}</span></h4>
          <p>${esc(o.detail)}${who}<small class="muted">${cut}</small></p>
          <div class="meta"><span>📍 ${km(distance(s.player, o.from))} away</span><span>⏱ ${mmss(o.timeLimit)}</span><span>Expires ${mmss(o.expires - s.time)}</span></div>
          <button data-accept="${o.id}" ${why ? 'disabled' : ''}>${why ? esc(why) : 'Accept'}</button>
        </div>`;
      })
      .join('');
    return `<div class="app-page">
      <div class="app-head" style="background:${colour}"><h3>${info.title}</h3><p>${info.blurb}</p></div>
      <div class="app-body">${this.activeCard(s)}${list || `<div class="empty">${info.empty}</div>`}</div>
    </div>`;
  }

  private renderWallet(s: PhoneState): string {
    const c = s.career;
    const rows = c.history
      .map((t) => `<div class="txn"><span>${esc(t.text)}<br><small class="muted">${clockText(t.time)}</small></span><span class="${t.amount >= 0 ? 'plus' : 'minus'}">${t.amount >= 0 ? '+' : '−'}${ksh(Math.abs(t.amount))}</span></div>`)
      .join('');
    return `<div class="app-page">
      <div class="app-head" style="background:#13a05f"><h3>Pesa Wallet</h3><p>Earnings, loans and running costs</p></div>
      <div class="app-body">
        <div class="offer"><p>Balance</p><div class="balance">${ksh(c.wallet)}</div>
        <p>★ ${rating(c).toFixed(2)} rating · ${c.trips} trips · best combo x${c.bestCombo}</p></div>
        ${this.renderLoans(s)}
        <div class="offer">${rows || '<div class="empty">No transactions yet</div>'}</div>
      </div>
    </div>`;
  }

  private renderGarage(s: PhoneState): string {
    const c = s.career;
    const vehicles = VEHICLE_ORDER.map((id) => {
      const v = VEHICLES[id];
      const owned = c.owned.includes(id);
      const current = c.vehicle === id;
      let button: string;
      if (current) button = '<button disabled>In use</button>';
      else if (owned) button = `<button data-use="${id}" ${s.job ? 'disabled' : ''}>${s.job ? 'Finish your job to switch' : 'Use this'}</button>`;
      else {
        const cash = cannotBuy(c, id, 'cash');
        const loan = cannotBuy(c, id, 'loan');
        const deposit = Math.round(v.price * v.deposit);
        button = `<div class="buy-row"><button data-buy="${id}" data-mode="cash" ${cash ? 'disabled' : ''}>${cash && cash.startsWith('Needs') ? esc(cash) : `Cash · ${ksh(v.price)}`}</button>
          <button data-buy="${id}" data-mode="loan" ${loan ? 'disabled' : ''}>${loan && loan.startsWith('Needs') ? 'Licence first' : `Loan · ${ksh(deposit)} down`}</button></div>`;
      }
      const facts = v.pedal ? `No licence · no fuel, pedal power · ${ksh(v.dailyCost)}/day` : `Class ${v.licence} · ${v.fuel} ${v.litresPer100km} L/100km · ${v.tank} L tank · ${ksh(v.dailyCost)}/day`;
      return `<div class="vehicle ${current ? 'current' : ''}"><h4>${esc(v.name)} <small>${owned ? 'Owned' : ksh(v.price)}</small></h4><p>${esc(v.blurb)}</p><p class="muted small">${esc(facts)}</p>${button}</div>`;
    }).join('');
    const spec = VEHICLES[c.vehicle];
    const ups = (Object.keys(UPGRADES) as UpgradeKey[]).map((k) => {
      const level = c.upgrades[c.vehicle][k];
      const cost = upgradeCost(level, spec.upgradeScale);
      const maxed = level >= MAX_UPGRADE;
      return `<div class="upgrade"><div class="upgrade-head"><span>${UPGRADES[k].name}</span><small>${UPGRADES[k].desc}</small></div>
        <div class="levels">${Array.from({ length: MAX_UPGRADE }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('')}</div>
        <button data-upgrade="${k}" ${maxed || c.wallet < cost ? 'disabled' : ''}>${maxed ? 'Maxed out' : `Upgrade · ${ksh(cost)}`}</button></div>`;
    }).join('');
    return `<div class="app-page">
      <div class="app-head" style="background:#c0223f"><h3>Motors</h3><p>Wallet ${ksh(c.wallet)}</p></div>
      <div class="app-body">${vehicles}<h4 style="margin:8px 4px 0">Tune your ${esc(spec.name.toLowerCase())}</h4>${ups}</div>
    </div>`;
  }

  private renderLoans(s: PhoneState): string {
    const c = s.career;
    if (!c.loans.length) return '<div class="offer"><p>No loans. Every shilling is yours.</p></div>';
    return c.loans.map((l) => {
      const v = VEHICLES[l.vehicle];
      const days = Math.ceil(l.balance / l.daily);
      const warn = l.arrears > 0 ? `<p class="minus">Arrears ${ksh(l.arrears)} · ${l.missed} missed · repossessed after 3</p>` : '';
      return `<div class="offer"><h4>${esc(l.lender)} <span>${ksh(l.balance + l.arrears)}</span></h4>
        <p>${esc(v.name)} · ${ksh(l.daily)} a day, taken at midnight · about ${days} days left</p>${warn}
        <button data-payoff="${l.vehicle}" ${c.wallet < l.balance + l.arrears ? 'disabled' : ''}>Pay off now</button></div>`;
    }).join('');
  }

  private renderSchool(s: PhoneState): string {
    const c = s.career;
    if (s.test) {
      const t = s.test;
      return `<div class="app-page"><div class="app-head" style="background:#0b6e4f"><h3>Driving test · class ${t.cls}</h3><p>Follow the checkpoints. Stop fully at STOP points.</p></div>
        <div class="app-body"><div class="offer active-card"><h4>Checkpoint ${t.index + 1} of ${t.points.length} <span>${t.score}/100</span></h4>
        <p>${t.stopAt[t.index] ? 'STOP here for 2 seconds' : 'Drive through'} · ${km(distance(s.player, t.points[t.index]))} · ${mmss(t.timeLeft)} left</p>
        <p class="muted small">Pass mark ${TEST.passMark}. Faults: ${t.faults.length ? esc(t.faults.join(', ')) : 'none yet'}</p>
        <button data-canceltest>Abandon test</button></div></div></div>`;
    }
    const rows = (Object.keys(LICENCES) as LicenceClass[]).map((cls) => {
      const l = LICENCES[cls];
      const has = c.licences.includes(cls);
      const why = canSitTest(c, cls);
      const busy = s.job ? 'Finish your job first' : null;
      return `<div class="vehicle ${has ? 'current' : ''}"><h4>${esc(l.name)} <small>${has ? 'Licensed' : ksh(l.fee)}</small></h4>
        <p>Tested in a ${esc(VEHICLES[l.vehicle].name.toLowerCase())}. 5 checkpoints, 50 km/h limit, no collisions.</p>
        ${has ? '' : `<button data-test="${cls}" ${why || busy ? 'disabled' : ''}>${esc(why ?? busy ?? `Book test · ${ksh(l.fee)}`)}</button>`}</div>`;
    }).join('');
    const docs = (Object.keys(DOCS) as DocId[]).map((id) => {
      const d = DOCS[id];
      const has = c.docs.includes(id);
      const why = cannotGetDoc(c, id);
      return `<div class="vehicle ${has ? 'current' : ''}"><h4>${esc(d.name)} <small>${has ? '✓' : ksh(d.price)}</small></h4><p>${esc(d.why)}</p>
        ${has ? '' : `<button data-doc="${id}" ${why ? 'disabled' : ''}>${esc(why ?? `Get it · ${ksh(d.price)}`)}</button>`}</div>`;
    }).join('');
    return `<div class="app-page"><div class="app-head" style="background:#0b6e4f"><h3>Leseni Driving School</h3><p>Lessons, tests and papers. Licences: ${c.licences.join(', ') || 'none yet'}</p></div>
      <div class="app-body">${rows}<h4 style="margin:8px 4px 0">Papers and gear</h4>${docs}</div></div>`;
  }

  private renderStory(s: PhoneState): string {
    const c = s.career;
    const rows = STORY.map((ch, i) => {
      const state = i < c.story ? 'done' : i === c.story ? 'now' : 'later';
      if (state === 'later') return `<div class="offer muted"><h4>${i + 1}. ???</h4></div>`;
      return `<div class="offer ${state === 'now' ? 'active-card' : ''}"><h4>${i + 1}. ${esc(ch.title)} <span>${state === 'done' ? '✓' : 'Now'}</span></h4>
        <p><b>${esc(ch.from)}:</b> ${esc(ch.text)}</p><p class="small">🎯 ${esc(ch.goal)}</p></div>`;
    }).join('');
    return `<div class="app-page"><div class="app-head" style="background:#25a244"><h3>Maisha</h3><p>Messages and your road from a bicycle to a fleet</p></div>
      <div class="app-body">${rows}</div></div>`;
  }

  private renderFood(s: PhoneState): string {
    const c = s.career;
    const pct = Math.round(c.energy);
    const rows = FOOD.map((f) => `<div class="offer"><h4>${esc(f.name)} <span>${ksh(f.price)}</span></h4><p>+${f.energy}% energy</p>
      <button data-eat="${f.id}" ${c.wallet < f.price || pct >= 100 ? 'disabled' : ''}>Buy and eat</button></div>`).join('');
    return `<div class="app-page"><div class="app-head" style="background:#d9822b"><h3>Chakula</h3><p>Kibanda food by the roadside</p></div>
      <div class="app-body"><div class="offer"><h4>Your energy <span>${pct}%</span></h4><div class="fuel-bar"><i style="width:${pct}%"></i></div>
        <p class="small">Pedalling burns energy fast; driving slowly too. Below ${8}% you can barely move. Sleep at midnight restores you. Rent is ${ksh(RENT.daily)} a night.</p></div>${rows}</div></div>`;
  }

  private renderFuel(s: PhoneState): string {
    const c = s.career;
    const v = VEHICLES[c.vehicle];
    if (v.tank === 0) {
      return `<div class="app-page"><div class="app-head" style="background:#e2231a"><h3>Mafuta</h3><p>Petrol KSh ${FUEL_PRICE.petrol.toFixed(2)} · Diesel KSh ${FUEL_PRICE.diesel.toFixed(2)} per litre</p></div>
        <div class="app-body"><div class="offer"><h4>No tank</h4><p>Your bicycle runs on chai and chapati. Open Chakula to eat.</p></div></div></div>`;
    }
    const have = c.fuel[c.vehicle];
    const price = FUEL_PRICE[v.fuel];
    const space = Math.max(0, v.tank - have);
    const range = (have / v.litresPer100km) * 100;
    const pct = Math.round((have / v.tank) * 100);
    const at = s.nearStation;
    const buy = (litres: number) => {
      const l = Math.min(space, litres, Math.floor(c.wallet / price));
      return `<button data-refuel="${litres}" ${!at || l <= 0 ? 'disabled' : ''}>${litres >= 999 ? 'Fill up' : `${litres} L`} · ${ksh(Math.min(space, litres) * price)}</button>`;
    };
    return `<div class="app-page"><div class="app-head" style="background:#e2231a"><h3>Mafuta</h3><p>Petrol KSh ${FUEL_PRICE.petrol.toFixed(2)} · Diesel KSh ${FUEL_PRICE.diesel.toFixed(2)} per litre</p></div>
      <div class="app-body">
        <div class="offer"><h4>${esc(v.name)} <span>${have.toFixed(1)} / ${v.tank} L</span></h4>
          <div class="fuel-bar"><i style="width:${pct}%"></i></div>
          <p>${v.fuel} · about ${km(range * 1000)} left at ${v.litresPer100km} L/100km</p></div>
        <div class="offer"><h4>${at ? `At ${esc(at)} station` : 'Not at a station'}</h4>
          <p>${at ? 'Engine off, pump ready.' : 'Stop under a petrol station canopy (red ⛽ on the map) to buy fuel.'}</p>
          <div class="buy-row">${buy(2)}${buy(5)}${buy(999)}</div></div>
        <div class="offer"><h4>Run dry? <span>${ksh(JERRYCAN.fee + JERRYCAN.litres * price)}</span></h4>
          <p>A rider brings ${JERRYCAN.litres} L in a jerrycan to wherever you are, plus a KSh ${JERRYCAN.fee} call-out fee.</p>
          <button data-jerrycan ${c.wallet < JERRYCAN.fee + JERRYCAN.litres * price || space < 1 ? 'disabled' : ''}>Call for fuel</button></div>
      </div></div>`;
  }

  private renderSettings(s: PhoneState): string {
    const st = s.settings;
    return `<div class="app-page">
      <div class="app-head" style="background:#5c6370"><h3>Settings</h3><p>Camera, graphics and sound</p></div>
      <div class="app-body settings-list">
        <label>Camera <select data-setting="camera"><option value="chase" ${st.camera === 'chase' ? 'selected' : ''}>Behind</option><option value="first" ${st.camera === 'first' ? 'selected' : ''}>First person</option></select></label>
        <label>Graphics <select data-setting="quality"><option value="high" ${st.quality === 'high' ? 'selected' : ''}>High</option><option value="low" ${st.quality === 'low' ? 'selected' : ''}>Low (faster)</option></select></label>
        <label>Show FPS <input type="checkbox" data-setting="showFps" ${st.showFps ? 'checked' : ''}></label>
        <label>Sound <input type="checkbox" data-setting="sound" ${st.sound ? 'checked' : ''}></label>
        <p class="muted small">Graphics changes apply after restarting the game. Map data © OpenStreetMap contributors.</p>
      </div>
    </div>`;
  }

  private renderMap(): void {
    this.screen.innerHTML = `<div class="map-app"><canvas width="620" height="1000"></canvas>
      <div class="map-zoom"><button data-zoom="1">+</button><button data-zoom="-1">−</button><button data-zoom="0" title="Whole map">🌍</button></div>
      <span class="map-credit">© OpenStreetMap contributors</span></div>`;
  }

  private drawMap(): void {
    const s = this.state();
    const canvas = this.screen.querySelector('canvas');
    if (!canvas || !s.map) return;
    const points: { p: { x: number; z: number }; colour: string }[] = [];
    if (s.test) {
      s.test.points.slice(s.test.index).forEach((p, i) => points.push({ p, colour: i === 0 ? '#2de27a' : '#8fe3b4' }));
    } else if (s.job) {
      const o = s.job.offer;
      const rest = o.type === 'route' ? o.stops.slice(s.job.stop) : [jobTarget(s.job)];
      rest.forEach((p, i) => points.push({ p, colour: i === 0 ? '#ffd23f' : '#b48cff' }));
    } else {
      for (const o of s.offers) if (!cannotTake(o, s.career.vehicle, s.career.docs)) points.push({ p: o.from, colour: '#ff6b1a' });
    }
    for (const p of s.stations) points.push({ p, colour: '#e2231a' });
    drawPhoneMap(canvas, s.map, s.player, points, 1.4 * this.zoom);
  }

  private onClick(e: Event): void {
    const el = (e.target as HTMLElement).closest('button');
    if (!el) return;
    const s = this.state();
    const d = el.dataset;
    if (d.app) this.go(d.app as AppId);
    else if (d.accept) {
      const offer = s.offers.find((o) => o.id === Number(d.accept));
      if (offer) this.actions.accept(offer);
    } else if (d.cancel !== undefined) this.actions.cancelJob();
    else if (d.buy) this.actions.buyVehicle(d.buy as VehicleId, (d.mode as BuyMode) ?? 'cash');
    else if (d.payoff) this.actions.payOffLoan(d.payoff as VehicleId);
    else if (d.test) this.actions.bookTest(d.test as LicenceClass);
    else if (d.canceltest !== undefined) this.actions.cancelTest();
    else if (d.refuel) this.actions.refuel(Number(d.refuel));
    else if (d.eat) this.actions.eat(d.eat);
    else if (d.doc) this.actions.getDoc(d.doc as DocId);
    else if (d.jerrycan !== undefined) this.actions.callJerrycan();
    else if (d.use) this.actions.useVehicle(d.use as VehicleId);
    else if (d.upgrade) this.actions.buyUpgrade(d.upgrade as UpgradeKey);
    else if (d.zoom) {
      this.zoom = Number(d.zoom) === 0 ? (this.zoom < 0.1 ? 1 : 0.008) : Math.min(4, Math.max(0.008, this.zoom * (Number(d.zoom) > 0 ? 1.6 : 1 / 1.6)));
      this.drawMap();
      return;
    }
    this.refresh(true);
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const key = el.dataset.setting as keyof Settings | undefined;
    if (!key) return;
    const value = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
    this.actions.setSetting(key, value as never);
  }
}
