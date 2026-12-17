import type { Vec2 } from './logic';
import type { Car, World } from './world';

/** A pre-drawn picture of the whole map, shared by the HUD minimap and the phone's map app. */
export class MapImage {
  readonly canvas: HTMLCanvasElement;
  readonly scale = 0.7; // pixels per metre
  readonly pad = 40;

  constructor(readonly world: World) {
    const { minX, minZ, maxX, maxZ } = world.bounds;
    const c = document.createElement('canvas');
    c.width = Math.ceil((maxX - minX) * this.scale + this.pad * 2);
    c.height = Math.ceil((maxZ - minZ) * this.scale + this.pad * 2);
    const g = c.getContext('2d')!;
    g.fillStyle = '#d8cdb8';
    g.fillRect(0, 0, c.width, c.height);
    g.save();
    g.translate(this.pad, this.pad);
    g.scale(this.scale, this.scale);
    g.translate(-minX, -minZ);

    g.fillStyle = '#a9c98f';
    for (const park of world.parks) {
      g.beginPath();
      park.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
      g.fill();
    }
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const drawRoads = (colour: string, extra: number, filter: (major: boolean) => boolean) => {
      g.strokeStyle = colour;
      for (const e of world.edges) {
        if (!filter(e.major)) continue;
        g.lineWidth = e.width + extra;
        g.beginPath();
        e.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
        g.stroke();
      }
    };
    drawRoads('#ffffff', 6, () => true);
    drawRoads('#f6d77b', 2, (m) => m);
    g.fillStyle = '#b4a993';
    g.strokeStyle = '#9a8f78';
    g.lineWidth = 1;
    for (const b of world.buildings) {
      g.beginPath();
      b.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)));
      g.closePath();
      g.fill();
      g.stroke();
    }
    g.restore();
    this.canvas = c;
  }

  toImage(p: Vec2): { x: number; y: number } {
    return {
      x: (p.x - this.world.bounds.minX) * this.scale + this.pad,
      y: (p.z - this.world.bounds.minZ) * this.scale + this.pad,
    };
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
    const u = k / map.scale; // screen pixels per map-image pixel
    const ch = Math.cos(player.heading);
    const sh = Math.sin(player.heading);

    ctx.clearRect(0, 0, w, w);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.clip();
    // Turn the map so the player always points up, with their left on the left.
    const a = -ch * u;
    const b = -sh * u;
    const c = sh * u;
    const d = -ch * u;
    const m = map.toImage(player);
    ctx.setTransform(a, b, c, d, r - (a * m.x + c * m.y), r - (b * m.x + d * m.y));
    ctx.drawImage(map.canvas, 0, 0);
    ctx.fillStyle = '#3b3b3b';
    for (const car of cars) {
      const p = map.toImage(car);
      ctx.fillRect(p.x - 1.6, p.y - 1.6, 3.2, 3.2);
    }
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
  const k = zoom / map.scale;
  const m = map.toImage(player);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#d8cdb8';
  g.fillRect(0, 0, w, h);
  g.setTransform(k, 0, 0, k, w / 2 - m.x * k, h / 2 - m.y * k);
  g.drawImage(map.canvas, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (const pt of points) {
    const q = map.toImage(pt.p);
    dot(g, w / 2 + (q.x - m.x) * k, h / 2 + (q.y - m.y) * k, 8, pt.colour);
  }
  // Heading 0 faces +z, which is down on a north-up map.
  arrow(g, w / 2, h / 2, Math.PI - player.heading, 11);
}
