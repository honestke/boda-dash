import type { Vec2 } from './logic';
import type { Car, World } from './world';

const LAND = '#d8cdb8';

/**
 * The map, drawn on demand in square tiles (cached) so a 50 km region stays cheap, plus
 * one small overview picture of the whole region for zoomed-out views. Shared by the
 * HUD minimap and the phone's map app. Callers set a canvas transform from world metres
 * to screen pixels and call draw().
 */
export class MapImage {
  readonly tileSize = 1024; // metres per tile
  readonly tileScale = 0.7; // pixels per metre inside a tile
  readonly overview: HTMLCanvasElement;
  readonly overviewScale: number;
  private tiles = new Map<string, HTMLCanvasElement>();

  constructor(readonly world: World) {
    const { minX, minZ, maxX, maxZ } = world.bounds;
    this.overviewScale = Math.min(0.7, 4096 / Math.max(maxX - minX, maxZ - minZ));
    const c = document.createElement('canvas');
    c.width = Math.ceil((maxX - minX) * this.overviewScale);
    c.height = Math.ceil((maxZ - minZ) * this.overviewScale);
    const g = c.getContext('2d')!;
    g.fillStyle = LAND;
    g.fillRect(0, 0, c.width, c.height);
    g.scale(this.overviewScale, this.overviewScale);
    g.translate(-minX, -minZ);
    this.paint(g, minX, minZ, maxX, maxZ, 1 / this.overviewScale);
    this.overview = c;
  }

  /** Draw the map region in view. `pxPerMetre` picks tiles or the overview; `view` is in world metres. */
  draw(g: CanvasRenderingContext2D, pxPerMetre: number, view: { minX: number; minZ: number; maxX: number; maxZ: number }): void {
    const b = this.world.bounds;
    if (pxPerMetre < 0.25) {
      g.drawImage(this.overview, b.minX, b.minZ, this.overview.width / this.overviewScale, this.overview.height / this.overviewScale);
      return;
    }
    const t = this.tileSize;
    for (let iz = Math.floor(view.minZ / t); iz <= Math.floor(view.maxZ / t); iz++) {
      for (let ix = Math.floor(view.minX / t); ix <= Math.floor(view.maxX / t); ix++) {
        g.drawImage(this.tile(ix, iz), ix * t, iz * t, t + 0.5, t + 0.5);
      }
    }
  }

  private tile(ix: number, iz: number): HTMLCanvasElement {
    const key = ix + ',' + iz;
    let c = this.tiles.get(key);
    if (c) {
      this.tiles.delete(key); // most recently used goes last
      this.tiles.set(key, c);
      return c;
    }
    const t = this.tileSize;
    c = document.createElement('canvas');
    c.width = c.height = Math.ceil(t * this.tileScale);
    const g = c.getContext('2d')!;
    g.fillStyle = LAND;
    g.fillRect(0, 0, c.width, c.height);
    g.scale(this.tileScale, this.tileScale);
    g.translate(-ix * t, -iz * t);
    this.paint(g, ix * t - 30, iz * t - 30, (ix + 1) * t + 30, (iz + 1) * t + 30, 1);
    this.tiles.set(key, c);
    if (this.tiles.size > 48) this.tiles.delete(this.tiles.keys().next().value!);
    return c;
  }

  /** Paint parks, roads and buildings inside a box. `minWidth` keeps far-out roads visible. */
  private paint(g: CanvasRenderingContext2D, minX: number, minZ: number, maxX: number, maxZ: number, minWidth: number): void {
    const w = this.world;
    const inBox = (x0: number, z0: number, x1: number, z1: number) => x1 >= minX && x0 <= maxX && z1 >= minZ && z0 <= maxZ;
    g.fillStyle = '#a9c98f';
    for (const park of w.parks) {
      g.beginPath();
      park.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
      g.fill();
    }
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const edges = w.edges.filter((e) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const p of e.pts) {
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
      }
      return inBox(x0, z0, x1, z1);
    });
    const drawRoads = (colour: string, extra: number, major: boolean | null) => {
      g.strokeStyle = colour;
      for (const e of edges) {
        if (major !== null && e.major !== major) continue;
        g.lineWidth = Math.max(e.width + extra, minWidth * (e.major ? 3 : 1.5));
        g.beginPath();
        e.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
        g.stroke();
      }
    };
    if (minWidth > 2) {
      // Overview: bold, darker roads so the whole region reads at a glance.
      drawRoads('#7d7262', 4, null);
      drawRoads('#f2a93b', 1, true);
      return; // buildings are too small to see
    }
    drawRoads('#ffffff', 6, null);
    drawRoads('#f6d77b', 2, true);
    g.lineWidth = 1;
    for (const b of w.buildings) {
      if (!inBox(b.minX, b.minZ, b.maxX, b.maxZ)) continue;
      g.fillStyle = b.style === 'mabati' ? '#a7744e' : '#b4a993';
      g.strokeStyle = b.style === 'mabati' ? '#8a5a38' : '#9a8f78';
      g.beginPath();
      b.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
      g.closePath();
      g.fill();
      g.stroke();
    }
  }
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.fillStyle = fill;
  g.strokeStyle = '#1f1a17';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
}

function arrow(g: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = '#ffd23f';
  g.strokeStyle = '#1f1a17';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.7, size * 0.8);
  g.lineTo(0, size * 0.35);
  g.lineTo(-size * 0.7, size * 0.8);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}

/** Round GPS-style map that turns with the player. */
export class Minimap {
  private ctx: CanvasRenderingContext2D;
  map: MapImage | null = null;
  metresAcross = 260;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  draw(player: Vec2 & { heading: number }, target: Vec2 | null, targetColour: string, cars: Car[]): void {
    const { ctx, canvas, map } = this;
    if (!map) return;
    const w = canvas.width;
    const r = w / 2;
    const k = w / this.metresAcross; // screen pixels per metre
    const ch = Math.cos(player.heading);
    const sh = Math.sin(player.heading);

    ctx.clearRect(0, 0, w, w);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.clip();
    // Turn the map so the player always points up, with their left on the left.
    const a = -ch * k;
    const b = -sh * k;
    const c = sh * k;
    const d = -ch * k;
    ctx.setTransform(a, b, c, d, r - (a * player.x + c * player.z), r - (b * player.x + d * player.z));
    const half = this.metresAcross * 0.75;
    map.draw(ctx, k, { minX: player.x - half, minZ: player.z - half, maxX: player.x + half, maxZ: player.z + half });
    ctx.fillStyle = '#3b3b3b';
    for (const car of cars) ctx.fillRect(car.x - 1.6, car.z - 1.6, 3.2, 3.2);
    ctx.restore();

    if (target) {
      const dx = target.x - player.x;
      const dz = target.z - player.z;
      const left = dx * ch - dz * sh;
      const fwd = dx * sh + dz * ch;
      const dist = Math.hypot(dx, dz) || 1;
      const reach = Math.min(dist * k, r - 12);
      dot(ctx, r - (left / dist) * reach, r - (fwd / dist) * reach, 7, targetColour);
    }
    arrow(ctx, r, r, 0, 9);

    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** North-up map for the phone, centred on the player, with every job point marked. */
export function drawPhoneMap(
  canvas: HTMLCanvasElement,
  map: MapImage,
  player: Vec2 & { heading: number },
  points: { p: Vec2; colour: string }[],
  zoom: number,
): void {
  const g = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const bd = map.world.bounds;
  const fit = Math.min(w / (bd.maxX - bd.minX), h / (bd.maxZ - bd.minZ));
  const k = Math.max(zoom, fit * 0.95); // screen pixels per metre; never smaller than the whole map
  // Zoomed right out, the whole region is centred; otherwise the player is.
  const whole = k <= fit * 1.2;
  const cx = whole ? (bd.minX + bd.maxX) / 2 : player.x;
  const cz = whole ? (bd.minZ + bd.maxZ) / 2 : player.z;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = LAND;
  g.fillRect(0, 0, w, h);
  g.setTransform(k, 0, 0, k, w / 2 - cx * k, h / 2 - cz * k);
  const hw = w / 2 / k;
  const hh = h / 2 / k;
  map.draw(g, k, { minX: cx - hw, minZ: cz - hh, maxX: cx + hw, maxZ: cz + hh });
  g.setTransform(1, 0, 0, 1, 0, 0);
  const sx = (p: Vec2) => w / 2 + (p.x - cx) * k;
  const sy = (p: Vec2) => h / 2 + (p.z - cz) * k;
  for (const pt of points) dot(g, sx(pt.p), sy(pt.p), whole ? 5 : 8, pt.colour);
  if (whole) {
    g.font = 'bold 22px system-ui, sans-serif';
    g.fillStyle = '#1f1a17';
    g.textAlign = 'center';
    g.fillText(map.world.name, w / 2, 40);
    g.textAlign = 'start';
  }
  // Heading 0 faces +z, which is down on a north-up map.
  arrow(g, sx(player), sy(player), Math.PI - player.heading, 11);
}
