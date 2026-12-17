import type { Car, City, Vec2 } from './logic';

/** Round GPS-style map that turns with the bike. */
export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  private city: City | null = null;
  private readonly scale = 1.5; // map pixels per world unit in the base image
  private readonly zoom = 0.55; // how much of the base image is shown

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  setCity(city: City): void {
    this.city = city;
    const pad = city.config.roadWidth;
    const px = Math.ceil((city.size + pad * 2) * this.scale);
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d')!;
    g.fillStyle = '#c9a67a';
    g.fillRect(0, 0, px, px);
    g.save();
    g.scale(this.scale, this.scale);
    g.translate(pad, pad);
    g.fillStyle = '#4a4e55';
    g.fillRect(-pad / 2, -pad / 2, city.size + pad, city.size + pad);
    g.fillStyle = '#a79f92';
    for (const b of city.blocks) g.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d);
    g.fillStyle = '#e7ddcc';
    for (const b of city.buildings) g.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d);
    g.restore();
    this.base = c;
  }

  draw(bike: Vec2 & { heading: number }, target: Vec2 | null, targetColour: string, cars: Car[]): void {
    const { ctx, canvas, city, base } = this;
    if (!city || !base) return;
    const w = canvas.width;
    const r = w / 2;
    const pad = city.config.roadWidth;
    const k = this.scale * this.zoom * (w / 170);
    const toMap = (p: Vec2) => ({ x: (p.x + pad) * this.scale, y: (p.z + pad) * this.scale });

    ctx.clearRect(0, 0, w, w);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.clip();

    // Turn the world so the bike always points up, with its left on the left.
    // Screen offset from the centre = -(left component, forward component) * k.
    const ch = Math.cos(bike.heading);
    const sh = Math.sin(bike.heading);
    const u = k / this.scale;
    const a = -ch * u;
    const bb = -sh * u;
    const c = sh * u;
    const d = -ch * u;
    const m = toMap(bike);
    ctx.setTransform(a, bb, c, d, r - (a * m.x + c * m.y), r - (bb * m.x + d * m.y));
    ctx.drawImage(base, 0, 0);

    ctx.fillStyle = '#ffffff';
    for (const c of cars) {
      const p = toMap(c);
      ctx.fillRect(p.x - 2.5, p.y - 2.5, 5, 5);
    }
    ctx.restore();

    // Target, pinned to the edge when it is off the map.
    if (target) {
      const dx = target.x - bike.x;
      const dz = target.z - bike.z;
      const ch = Math.cos(bike.heading);
      const sh = Math.sin(bike.heading);
      const left = dx * ch - dz * sh;
      const fwd = dx * sh + dz * ch;
      const dist = Math.hypot(dx, dz);
      const reach = Math.min(dist * k, r - 12);
      const tx = r - (left / (dist || 1)) * reach;
      const ty = r - (fwd / (dist || 1)) * reach;
      ctx.fillStyle = targetColour;
      ctx.strokeStyle = '#1f1a17';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // The bike: an arrow in the middle.
    ctx.fillStyle = '#ffd23f';
    ctx.strokeStyle = '#1f1a17';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r, r - 9);
    ctx.lineTo(r + 6, r + 7);
    ctx.lineTo(r, r + 3);
    ctx.lineTo(r - 6, r + 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.stroke();
  }
}
