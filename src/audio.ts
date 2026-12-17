/** All game sound is made live with Web Audio, so there are no sound files to load. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineGain!: GainNode;
  private engineA!: OscillatorNode;
  private engineB!: OscillatorNode;
  private engineFilter!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private boostGain!: GainNode;
  muted = false;

  /** Browsers only allow audio after a click or key press, so call this from one. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    // Engine: two detuned oscillators through a low-pass filter.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 600;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineA = ctx.createOscillator();
    this.engineA.type = 'sawtooth';
    this.engineB = ctx.createOscillator();
    this.engineB.type = 'square';
    this.engineA.connect(this.engineFilter);
    this.engineB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineA.start();
    this.engineB.start();

    // White noise, reused for crashes, whooshes and the nitro hiss.
    const len = ctx.sampleRate * 1.5;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    const hiss = ctx.createBufferSource();
    hiss.buffer = this.noise;
    hiss.loop = true;
    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.value = 2400;
    this.boostGain = ctx.createGain();
    this.boostGain.gain.value = 0;
    hiss.connect(hissFilter).connect(this.boostGain).connect(this.master);
    hiss.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  /** Call every frame. speed is 0..1 of top speed. */
  engine(speed: number, throttle: number, boosting: boolean, running: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rev = 0.15 + Math.abs(speed) * 0.85 + (throttle > 0 ? 0.08 : 0) + (boosting ? 0.25 : 0);
    const base = 42 + rev * 110;
    this.engineA.frequency.setTargetAtTime(base, t, 0.06);
    this.engineB.frequency.setTargetAtTime(base * 0.5 + 3, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(380 + rev * 1400, t, 0.08);
    this.engineGain.gain.setTargetAtTime(running ? 0.09 + rev * 0.07 : 0, t, 0.1);
    this.boostGain.gain.setTargetAtTime(boosting && running ? 0.18 : 0, t, 0.05);
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number, slideTo?: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(this.master);
    o.start(start);
    o.stop(start + dur + 0.05);
  }

  private burst(dur: number, freq: number, q: number, vol: number, sweepTo?: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  pickup(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(660, t, 0.12, 'triangle', 0.25);
    this.tone(990, t + 0.09, 0.18, 'triangle', 0.25);
  }

  deliver(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, t + i * 0.08, 0.25, 'triangle', 0.22));
    this.tone(2093, t + 0.32, 0.35, 'sine', 0.12);
  }

  nearMiss(combo: number): void {
    if (!this.ctx) return;
    this.burst(0.35, 900, 1.2, 0.35, 3500);
    this.tone(500 + Math.min(combo, 12) * 70, this.ctx.currentTime, 0.12, 'square', 0.08);
  }

  crash(hard: number): void {
    if (!this.ctx) return;
    this.burst(0.4, 300, 0.8, 0.3 + hard * 0.5, 120);
    this.tone(110, this.ctx.currentTime, 0.25, 'sawtooth', 0.15 * (0.5 + hard), 50);
  }

  horn(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(420, t, 0.32, 'square', 0.1);
    this.tone(528, t, 0.32, 'square', 0.08);
  }

  fail(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(330, t, 0.25, 'sawtooth', 0.15, 220);
    this.tone(220, t + 0.22, 0.4, 'sawtooth', 0.15, 110);
  }

  /** Phone notification. */
  ping(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(1175, t, 0.09, 'sine', 0.18);
    this.tone(1568, t + 0.1, 0.14, 'sine', 0.18);
  }

  click(): void {
    if (!this.ctx) return;
    this.tone(880, this.ctx.currentTime, 0.06, 'square', 0.08);
  }

  cash(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(1318, t, 0.08, 'square', 0.1);
    this.tone(1760, t + 0.07, 0.16, 'square', 0.1);
  }
}
