import type { TileKind } from '../logic/types';

type FilterType = 'lowpass' | 'highpass' | 'bandpass';

/**
 * Sound effects synthesised with the Web Audio API - no audio files needed.
 * Call unlock() from a user gesture (browsers block audio until then).
 */
export class SoundFx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineLow: OscillatorNode | null = null;
  private engineHigh: OscillatorNode | null = null;
  private muted = false;
  private readonly lastPlayed = new Map<string, number>();

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.6;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.startEngine();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  // ---- engine -----------------------------------------------------------

  private startEngine(): void {
    const ctx = this.ctx!;
    this.engineLow = ctx.createOscillator();
    this.engineLow.type = 'sawtooth';
    this.engineLow.frequency.value = 40;
    this.engineHigh = ctx.createOscillator();
    this.engineHigh.type = 'square';
    this.engineHigh.frequency.value = 20;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 240;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineLow.connect(this.engineFilter);
    this.engineHigh.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master!);
    this.engineLow.start();
    this.engineHigh.start();
  }

  /**
   * @param speed 0..1 fraction of top speed
   * @param load  0..1 how hard the engine is working (pushing through a building = high)
   */
  setEngine(speed: number, load: number): void {
    if (!this.ctx || !this.engineGain || !this.engineLow || !this.engineHigh || !this.engineFilter) return;
    const t = this.ctx.currentTime;
    const freq = 38 + speed * 30 - load * 6 + load * Math.random() * 4;
    this.engineLow.frequency.setTargetAtTime(freq, t, 0.08);
    this.engineHigh.frequency.setTargetAtTime(freq / 2, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(200 + speed * 260 + load * 120, t, 0.1);
    this.engineGain.gain.setTargetAtTime(0.05 + speed * 0.05 + load * 0.07, t, 0.1);
  }

  // ---- effects ----------------------------------------------------------

  /** Returns true if enough time has passed since the last `key` sound. */
  private ready(key: string, minGapMs: number): boolean {
    if (!this.ctx || this.muted) return false;
    const now = performance.now();
    if (now - (this.lastPlayed.get(key) ?? -Infinity) < minGapMs) return false;
    this.lastPlayed.set(key, now);
    return true;
  }

  private noiseBurst(dur: number, type: FilterType, f0: number, f1: number, peak: number, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, peak: number, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(this.master!);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** A structure square just fell. */
  demolish(kind: TileKind): void {
    if (!this.ready(`demolish-${kind}`, 60)) return;
    switch (kind) {
      case 'building':
        this.noiseBurst(0.9, 'lowpass', 1000, 120, 0.9);
        this.tone('sine', 110, 30, 0.7, 0.9);
        this.tone('sawtooth', 70, 35, 0.5, 0.2);
        for (let i = 0; i < 4; i++) this.noiseBurst(0.12, 'bandpass', 1500 + Math.random() * 1500, 600, 0.3, 0.1 + i * 0.09);
        break;
      case 'wall':
        this.noiseBurst(0.45, 'bandpass', 1200, 300, 0.7);
        this.tone('square', 150, 60, 0.25, 0.25);
        this.noiseBurst(0.1, 'bandpass', 2400, 900, 0.3, 0.12);
        break;
      case 'tree':
        this.noiseBurst(0.12, 'highpass', 2800, 1600, 0.6);
        this.noiseBurst(0.5, 'bandpass', 2200, 600, 0.3, 0.05);
        this.tone('triangle', 320, 120, 0.15, 0.2);
        break;
      case 'road':
        this.noiseBurst(0.3, 'highpass', 1800, 600, 0.45);
        this.tone('square', 90, 50, 0.15, 0.18);
        break;
      default:
        break;
    }
  }

  /** Scraping/crunching while pushing through something that has not fallen yet. */
  grind(kind: TileKind): void {
    if (!this.ready('grind', 110)) return;
    const heavy = kind === 'building' || kind === 'wall';
    this.noiseBurst(0.09, heavy ? 'lowpass' : 'bandpass', heavy ? 700 : 1800, heavy ? 250 : 900, heavy ? 0.35 : 0.22);
  }

  bump(strength: number): void {
    if (!this.ready('bump', 250)) return;
    this.tone('sine', 90, 40, 0.18, Math.min(0.6, 0.2 + strength * 0.003));
    this.noiseBurst(0.1, 'lowpass', 500, 150, 0.3);
  }

  honk(): void {
    if (!this.ready('honk', 150)) return;
    this.tone('square', 392, 388, 0.28, 0.16);
    this.tone('square', 494, 490, 0.28, 0.14);
  }

  /** Another car's horn, a bit higher and shorter. */
  carHorn(): void {
    if (!this.ready('carhorn', 400)) return;
    const base = 330 + Math.random() * 80;
    this.tone('square', base, base, 0.16, 0.07);
    this.tone('square', base * 1.26, base * 1.26, 0.16, 0.06);
  }

  /** A startled person. */
  yelp(): void {
    if (!this.ready('yelp', 200)) return;
    const f = 650 + Math.random() * 350;
    this.tone('sine', f, f * 1.6, 0.09, 0.09);
    this.tone('sine', f * 1.6, f * 1.1, 0.12, 0.08, 0.09);
  }

  /** Coin ding for a destroyed building. */
  coin(): void {
    if (!this.ready('coin', 80)) return;
    this.tone('square', 988, 988, 0.07, 0.09);
    this.tone('square', 1319, 1319, 0.25, 0.09, 0.07);
  }

  /** Coins lost for damaging a healthy building. */
  penalty(): void {
    if (!this.ready('penalty', 150)) return;
    this.tone('sawtooth', 220, 110, 0.25, 0.14);
    this.tone('square', 110, 80, 0.3, 0.1, 0.05);
  }

  /** One knock of the repair crew's hammers. */
  hammer(): void {
    if (!this.ready('hammer', 120)) return;
    this.tone('square', 260, 120, 0.05, 0.07);
    this.tone('triangle', 900, 700, 0.04, 0.05, 0.02);
  }

  /** The repair crew has finished. */
  built(): void {
    if (!this.ready('built', 300)) return;
    [392, 523, 659].forEach((f, i) => this.tone('triangle', f, f, 0.14, 0.12, i * 0.08));
  }

  /** Coins ran out. */
  gameOver(): void {
    if (!this.ready('gameOver', 800)) return;
    [392, 330, 262, 196].forEach((f, i) => this.tone('sawtooth', f, f * 0.96, 0.3, 0.14, i * 0.22));
  }

  /** A star is earned. */
  star(): void {
    if (!this.ready('star', 120)) return;
    this.tone('triangle', 880, 1320, 0.12, 0.1);
  }

  /** Police are on their way: two-tone siren. */
  siren(): void {
    if (!this.ready('siren', 1500)) return;
    for (let i = 0; i < 6; i++) this.tone('square', i % 2 ? 660 : 880, i % 2 ? 660 : 880, 0.22, 0.09, i * 0.24);
  }

  /** A town has been opened. */
  fanfare(): void {
    if (!this.ready('fanfare', 500)) return;
    [523, 659, 784, 1047].forEach((f, i) => this.tone('triangle', f, f, 0.22, 0.16, i * 0.11));
    this.tone('triangle', 1047, 1047, 0.5, 0.14, 0.45);
  }

  /** Bumped into a locked town's barricade. */
  locked(): void {
    if (!this.ready('locked', 400)) return;
    this.tone('sawtooth', 160, 150, 0.12, 0.12);
    this.tone('sawtooth', 120, 110, 0.18, 0.12, 0.14);
  }

  click(): void {
    if (!this.ready('click', 50)) return;
    this.tone('square', 600, 400, 0.05, 0.08);
  }
}
