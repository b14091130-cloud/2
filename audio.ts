/**
 * Дуже легкий процедурний ембієнт: гул порожньої зали, вітер у вікнах,
 * рідкісні скрипи, птахи надворі та кроки. Жодних аудіофайлів.
 */
export type StepKind = "stone" | "wood" | "metal";

export class Ambience {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private loops: AudioScheduledSourceNode[] = [];
  private muted = false;
  private ducked = false;
  private nextCreak = 6;
  private nextBird = 3;
  private nextGust = 5;

  start() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ctx: AudioContext;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.8;
    const duck = ctx.createGain();
    duck.gain.value = 1;
    master.connect(duck);
    duck.connect(ctx.destination);
    this.master = master;
    this.duckGain = duck;

    // 3 секунди «коричневого» шуму
    const len = Math.floor(ctx.sampleRate * 3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      d[i] = last * 3.2;
    }
    this.noise = buf;

    this.loopNoise("lowpass", 200, 0.8, 0.05);
    this.loopNoise("bandpass", 880, 1.0, 0.011);
    const wind = this.loopNoise("bandpass", 380, 0.7, 0.034);
    if (wind) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 150;
      lfo.connect(lfoGain);
      lfoGain.connect(wind.frequency);
      lfo.start();
      this.loops.push(lfo);
    }
    void ctx.resume();
  }

  private loopNoise(type: BiquadFilterType, freq: number, q: number, gainValue: number) {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.master) return null;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = gainValue;
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start();
    this.loops.push(src);
    return filter;
  }

  setMuted(m: boolean) {
    this.muted = m;
    const ctx = this.ctx;
    if (ctx && this.master) {
      this.master.gain.cancelScheduledValues(ctx.currentTime);
      this.master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.08);
    }
  }

  setDucked(d: boolean) {
    if (d === this.ducked) return;
    this.ducked = d;
    const ctx = this.ctx;
    if (ctx && this.duckGain) {
      this.duckGain.gain.setTargetAtTime(d ? 0.3 : 1, ctx.currentTime, 0.18);
    }
  }

  /** Викликається щокадру; планує поодинокі звуки. */
  tick(dt: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    this.nextCreak -= dt;
    this.nextBird -= dt;
    this.nextGust -= dt;
    if (this.nextCreak <= 0) {
      this.nextCreak = 11 + Math.random() * 19;
      this.creak();
    }
    if (this.nextBird <= 0) {
      this.nextBird = 5 + Math.random() * 12;
      this.bird();
    }
    if (this.nextGust <= 0) {
      this.nextGust = 8 + Math.random() * 11;
      this.gust();
    }
  }

  private creak() {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    const f0 = 90 + Math.random() * 130;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.linearRampToValueAtTime(f0 * (0.62 + Math.random() * 0.2), t + 1.7);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 420 + Math.random() * 380;
    bp.Q.value = 7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.028, t + 0.35 + Math.random() * 0.4);
    g.gain.linearRampToValueAtTime(0.0001, t + 2.3);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 2.5);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = Math.random() * 1.6 - 0.8;
      g.disconnect();
      g.connect(pan);
      pan.connect(this.master);
    }
  }

  private bird() {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + Math.random() * 0.2;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = Math.random() * 1.8 - 0.9;
      pan.connect(this.master);
    }
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 2300 + Math.random() * 1500;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * (0.13 + Math.random() * 0.05);
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.35), t + 0.055);
      osc.frequency.exponentialRampToValueAtTime(base * 0.92, t + 0.11);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.013, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(g);
      g.connect(pan ?? this.master);
      osc.start(t);
      osc.stop(t + 0.16);
    }
  }

  private gust() {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(260, t);
    bp.frequency.linearRampToValueAtTime(620, t + 1.6);
    bp.frequency.linearRampToValueAtTime(300, t + 3.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 1.5);
    g.gain.linearRampToValueAtTime(0.0001, t + 3.3);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + 3.4);
  }

  step(kind: StepKind, strength = 1) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = kind === "wood" ? 1.35 : kind === "metal" ? 1.7 : 1.9;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = kind === "wood" ? 330 : kind === "metal" ? 1500 : 720;
    f.Q.value = kind === "wood" ? 1.3 : kind === "metal" ? 2.8 : 0.85;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.075 * strength, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "wood" ? 0.17 : 0.115));
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t, Math.random() * 2, 0.3);

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(kind === "wood" ? 118 : kind === "metal" ? 96 : 84, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.045 * strength, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    osc.connect(og);
    og.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  dispose() {
    try {
      for (const n of this.loops) {
        try {
          n.stop();
        } catch {
          /* вже зупинено */
        }
      }
      this.loops = [];
      void this.ctx?.close();
    } catch {
      /* ignore */
    }
    this.ctx = null;
    this.master = null;
    this.duckGain = null;
  }
}
