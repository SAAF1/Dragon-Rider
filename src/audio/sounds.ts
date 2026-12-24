/** Simple sounds made on the spot, so that the story can be heard before recorded ones exist. Silent where audio is blocked. */
type Voice = { gain: GainNode; goal: number };
export type Cue = 'swing' | 'burst' | 'growl' | 'hiss' | 'thud' | 'crack' | 'hook' | 'open' | 'chirp' | 'sneeze' | 'chime';

export class Sounds {
  private readonly context?: AudioContext;
  private readonly out?: GainNode;
  private noise?: AudioBuffer;
  private hum?: Voice;
  private wind?: Voice;

  constructor(volume = 0.5) {
    try {
      this.context = new AudioContext();
      this.out = this.context.createGain();
      this.out.gain.value = volume;
      this.out.connect(this.context.destination);
      const { sampleRate } = this.context;
      this.noise = this.context.createBuffer(1, sampleRate * 2, sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.hum = this.makeHum(this.context, this.out);
      this.wind = this.makeWind(this.context, this.out);
    } catch {
      // No audio here: play on in silence.
    }
  }

  private makeHum(ctx: AudioContext, out: AudioNode): Voice {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(out);
    for (const [hz, level] of [[73.4, 0.5], [110, 0.32], [146.8, 0.2], [220.4, 0.09]] as const) {
      const tone = ctx.createOscillator(), part = ctx.createGain();
      tone.frequency.value = hz;
      part.gain.value = level;
      tone.connect(part).connect(gain);
      tone.start();
    }
    return { gain, goal: 0 };
  }

  private makeWind(ctx: AudioContext, out: AudioNode): Voice {
    const gain = ctx.createGain(), band = ctx.createBiquadFilter(), source = ctx.createBufferSource();
    gain.gain.value = 0;
    band.type = 'bandpass';
    band.frequency.value = 420;
    band.Q.value = 0.5;
    source.buffer = this.noise!;
    source.loop = true;
    source.connect(band).connect(gain).connect(out);
    source.start();
    return { gain, goal: 0 };
  }

  /** Loudness of the egg's hum and of the wind, 0 to 1. */
  levels(hum: number, wind: number): void {
    const { context: ctx } = this;
    if (!ctx) return;
    for (const [voice, level] of [[this.hum, hum * 0.55], [this.wind, wind * 0.5]] as const) {
      if (!voice || Math.abs(voice.goal - level) < 0.004) continue;
      voice.goal = level;
      voice.gain.gain.cancelScheduledValues(ctx.currentTime); // or the list of changes grows for ever
      voice.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.06);
    }
  }

  play(cue: Cue): void {
    switch (cue) {
      case 'swing': return this.hiss(700, 1900, 0.22, 0.5);
      case 'burst': this.hiss(2600, 500, 0.7, 0.9); return this.tone(180, 60, 0.35, 0.4, 'triangle');
      case 'growl': return this.tone(74, 92, 0.8, 0.5, 'sawtooth', 420);
      case 'hiss': return this.hiss(3800, 2500, 0.6, 0.45);
      case 'thud': return this.tone(120, 45, 0.25, 0.8, 'sine');
      case 'crack': this.hiss(5200, 900, 0.16, 0.8); return this.tone(700, 160, 0.12, 0.3, 'square');
      case 'hook': this.hiss(1500, 4200, 0.3, 0.4); return this.tone(1900, 1500, 0.12, 0.15, 'triangle');
      case 'open': return this.hiss(260, 900, 0.4, 0.9);
      case 'chirp': this.tone(900, 1700, 0.13, 0.25, 'triangle'); return this.tone(1500, 1100, 0.2, 0.2, 'triangle', 0, 0.15);
      case 'sneeze': this.hiss(1400, 6000, 0.14, 0.7); return this.hiss(7000, 5000, 0.35, 0.25, 0.12);
      case 'chime': this.tone(523, 523, 0.7, 0.16, 'sine'); return this.tone(784, 784, 0.9, 0.13, 'sine', 0, 0.12);
    }
  }

  dispose(): void {
    void this.context?.close().catch(() => undefined);
  }

  setActive(active: boolean): void {
    void (active ? this.context?.resume() : this.context?.suspend())?.catch(() => undefined);
  }

  private shape(ctx: AudioContext, seconds: number, level: number, at: number): GainNode {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + Math.min(0.03, seconds / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    gain.connect(this.out!);
    return gain;
  }

  private tone(from: number, to: number, seconds: number, level: number, type: OscillatorType, muffle = 0, wait = 0): void {
    const { context: ctx } = this;
    if (!ctx || !this.out) return;
    const at = ctx.currentTime + wait;
    const tone = ctx.createOscillator();
    tone.type = type;
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + seconds);
    let end: AudioNode = tone;
    if (muffle) {
      const low = ctx.createBiquadFilter();
      low.frequency.value = muffle;
      end = tone.connect(low);
    }
    end.connect(this.shape(ctx, seconds, level, at));
    tone.start(at);
    tone.stop(at + seconds + 0.05);
  }

  private hiss(from: number, to: number, seconds: number, level: number, wait = 0): void {
    const { context: ctx } = this;
    if (!ctx || !this.out || !this.noise) return;
    const at = ctx.currentTime + wait;
    const source = ctx.createBufferSource(), band = ctx.createBiquadFilter();
    source.buffer = this.noise;
    band.type = 'bandpass';
    band.Q.value = 0.9;
    band.frequency.setValueAtTime(from, at);
    band.frequency.exponentialRampToValueAtTime(to, at + seconds);
    source.connect(band).connect(this.shape(ctx, seconds, level, at));
    source.start(at, Math.random());
    source.stop(at + seconds + 0.05);
  }
}
