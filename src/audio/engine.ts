import { DEFAULTS, type Volumes } from '../core/settings';
import { SOUNDS, TAKES, track, type Call, type LoopName, type Mood, type OnceName, type Stage } from './bank';
import {
  busGains, decibels, distanceTo, eggPulse, eggRate, falloff, FlightCues, hearFalls, hearSea, hearVillage, panOf, pickTake, placeFor, windFor,
  type Bus, type Ear, type Fall, type Motion, type Place, type Playing,
} from './mixer';

/** Most one-off sounds at once, and most placed loops at once. */
export const VOICES = 24;
const PLACED_LOOPS = 8;
/** A sound that has to be fetched first is still worth playing this many seconds late. */
const LATE = 0.3;

interface Voice extends Playing { source: AudioBufferSourceNode; gain: GainNode }

/** A lasting sound with a place. It may be started before the player's first key press, and is heard from then on. */
export interface Lasting {
  move(position: Place): void;
  /** 0..1 on top of the distance. */
  level(level: number): void;
  stop(fade?: number): void;
}
/** warm() takes 0, asleep, to 1, about to hatch. */
export interface Egg extends Lasting { warm(warmth: number): void }

interface Strand {
  position?: Place;
  level: number;
  near: number;
  far: number;
  gain: number;
  begin(out: AudioNode, ctx: AudioContext): (() => void) | undefined;
  /** Set while it sounds. */
  live?: { gain: GainNode; pan: StereoPannerNode; end: () => void };
  update?: (dt: number) => void;
}

/** What the engine plays by itself, wherever the listener is. */
interface Bed { gain: GainNode; pan?: StereoPannerNode; started: boolean; name: LoopName }

export class AudioEngine {
  /** How big Vael is, and so which voice he has. */
  stage: Stage = 'grown';

  private ctx?: AudioContext;
  private volumes: Volumes = DEFAULTS.volumes;
  private paused = false;
  private buses?: Record<Bus, GainNode>;
  private readonly buffers = new Map<string, Promise<AudioBuffer | undefined>>();
  private readonly ready = new Map<string, AudioBuffer>();
  private voices: Voice[] = [];
  private readonly lastTake = new Map<string, number>();
  private readonly strands = new Set<Strand>();
  private readonly ear: Ear = { x: 0, y: 0, z: 0, right: { x: 1, y: 0, z: 0 } };
  private heard = 0;

  private wanted: Mood | null = null;
  private music?: { mood: Mood; source: AudioBufferSourceNode; gain: GainNode };
  private loading?: Mood;
  private fade = 3;

  private falls: readonly Fall[] = [];
  private village?: Place;
  private beds?: Bed[];
  private wind?: { body: [BiquadFilterNode, GainNode]; rush: [BiquadFilterNode, GainNode]; whistle: [BiquadFilterNode, GainNode] };
  private motion: Motion | null = null;
  private craft: 'dragon' | 'glider' = 'dragon';
  private cues = new FlightCues();
  private canvas?: Lasting;

  /** Wait for the first key or click, which is when browsers allow sound. Safe to call where there is no sound at all. */
  start(volumes: Volumes): void {
    this.setVolumes(volumes);
    if (typeof AudioContext === 'undefined') return;
    const events = ['pointerdown', 'pointerup', 'keydown', 'touchend'] as const;
    const wake = () => {
      this.unlock();
      // Some keys, Escape for one, do not count for the browser: listen on until it really runs
      void this.ctx?.resume().then(() => {
        if (this.ctx?.state === 'running') for (const e of events) removeEventListener(e, wake, true);
      }, () => undefined);
    };
    for (const e of events) addEventListener(e, wake, true);
    document.addEventListener('visibilitychange', () => {
      const change = document.hidden ? this.ctx?.suspend() : this.ctx?.resume();
      change?.catch(() => undefined);
    });
  }

  /** Slider positions, 0..1. */
  setVolumes(volumes: Volumes): void {
    this.volumes = { ...volumes };
    this.setBuses();
    this.playWanted();
  }

  /** Silence the world and lower the music, or bring both back. */
  pause(paused: boolean): void {
    this.paused = paused;
    this.setBuses();
  }

  /** Fetch sounds or music now that are needed soon, so that the first one is on time. */
  prepare(...names: (OnceName | LoopName | Mood)[]): void {
    if (!this.ctx) return;
    for (const name of names) {
      if (name in SOUNDS) for (const url of TAKES.get(name) ?? []) void this.load(url);
      else void this.load(track(name as Mood).url);
    }
  }

  /** Play a sound once. Without a position it is right at the listener. */
  play(name: OnceName, position?: Place, options: { gain?: number; speed?: number } = {}): void {
    const { ctx } = this;
    const sound = SOUNDS[name], takes = TAKES.get(name);
    if (!ctx || ctx.state !== 'running' || this.paused || !takes || this.volumes[sound.bus] === 0) return;
    const level = (options.gain ?? 1) * (position ? falloff(distanceTo(this.ear, position), sound.near, sound.far) : 1);
    if (level < 0.003) return;
    const take = pickTake(takes.length, this.lastTake.get(name) ?? -1, Math.random());
    this.lastTake.set(name, take);
    const url = takes[take]!, asked = ctx.currentTime;
    const at = position && { x: position.x, y: position.y, z: position.z };
    const go = (buffer: AudioBuffer | undefined) => {
      if (buffer && !this.paused && ctx.currentTime - asked < LATE) this.voice(buffer, sound.priority, level * decibels(sound.gain), (options.speed ?? 1) * (1 + (Math.random() * 2 - 1) * sound.vary), sound.bus, at);
    };
    const buffer = this.ready.get(url);
    if (buffer) go(buffer);
    else void this.load(url).then(go);
  }

  /** Vael says something in the voice of his age; see stage. */
  vael(call: Call, position?: Place): void {
    this.play(`vael_${this.stage}_${call}`, position);
  }

  /** A sound that goes on until it is stopped. */
  loop(name: LoopName, position?: Place, level = 1): Lasting {
    const { gain, near, far } = SOUNDS[name];
    return this.last({ position: position && { ...position }, level, near, far, gain: decibels(gain), begin: (out, ctx) => {
      const url = TAKES.get(name)?.[0];
      const buffer = url && this.ready.get(url);
      if (!buffer) {
        if (url) void this.load(url);
        return undefined;
      }
      const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
      source.connect(out);
      source.start(0, Math.random() * buffer.duration);
      return () => source.stop();
    } });
  }

  /** The storm egg: a low hum that beats like a heart, faster and brighter as it warms. Heard from 350 m away. */
  egg(position: Place): Egg {
    let warmth = 0, phase = 0;
    let parts: { beat: GainNode; bright: GainNode; tones: OscillatorNode[] } | undefined;
    const strand: Strand = { position: { ...position }, level: 1, near: 30, far: 450, gain: 0.3,
      begin: (out, ctx) => {
        const beat = new GainNode(ctx, { gain: 0 }), bright = new GainNode(ctx, { gain: 0 });
        beat.connect(out);
        bright.connect(beat);
        // A hollow chord on a low D, each tone a little off so that they drift against each other
        const tones = [[73.4, 0.5, beat], [110.3, 0.34, beat], [146.5, 0.42, beat], [220.7, 0.16, beat], [293.2, 0.3, bright], [440.9, 0.2, bright], [587.9, 0.1, bright]] as const;
        parts = { beat, bright, tones: tones.map(([frequency, gain, to]) => {
          const tone = new OscillatorNode(ctx, { frequency });
          tone.connect(new GainNode(ctx, { gain })).connect(to);
          tone.start();
          return tone;
        }) };
        return () => {
          for (const tone of parts!.tones) tone.stop();
          parts = undefined;
        };
      },
      update: (dt) => {
        phase += dt * eggRate(warmth);
        if (!parts) return;
        const now = this.ctx!.currentTime;
        parts.beat.gain.setTargetAtTime(eggPulse(phase) * (0.65 + 0.35 * warmth), now, 0.03);
        parts.bright.gain.setTargetAtTime(0.45 + 0.55 * warmth, now, 0.2);
        for (const tone of parts.tones) tone.detune.setTargetAtTime(warmth * 200, now, 0.4);
      } };
    return { ...this.last(strand), warm: (w) => void (warmth = Math.min(1, Math.max(0, w))) };
  }

  /** Cross over to other music, or to none. Asking again for what is playing changes nothing. */
  mood(mood: Mood | null, fade = 3): void {
    this.wanted = mood;
    this.fade = fade;
    this.playWanted();
  }

  /** Call every frame while something flies: wind, wingbeats and canvas follow from it. null when back on the ground. */
  flight(motion: Motion | null, craft: 'dragon' | 'glider' = 'dragon'): void {
    if (!motion || craft !== this.craft || !this.motion) {
      const was = this.motion && this.craft === 'glider';
      const glides = motion !== null && craft === 'glider';
      if (was && !glides) {
        this.play('glider_close', this.motion!.position);
        this.canvas?.stop(0.3);
        this.canvas = undefined;
      }
      if (glides && !was) {
        this.play('glider_open', motion.position);
        this.canvas = this.loop('glider_canvas', motion.position, 0);
      }
      this.cues = new FlightCues();
      if (motion && craft === 'dragon') this.prepare('wing_beat', 'wing_fold', 'wing_flare', `vael_${this.stage}_joy`);
    }
    this.motion = motion;
    this.craft = craft;
    if (!motion) return;
    if (craft === 'glider') {
      this.canvas?.move(motion.position);
      this.canvas?.level(Math.min(1, motion.airspeed / 24) ** 1.5);
      return;
    }
    const size = this.stage === 'grown' ? 1 : 1.25;
    for (const cue of this.cues.read(motion, performance.now() / 1000)) {
      if (cue === 'beat') this.play('wing_beat', motion.position, { gain: 0.35 + 0.65 * (motion.effort ?? 1), speed: size * (0.94 + 0.12 * (motion.effort ?? 1)) });
      else if (cue === 'fold') this.play('wing_fold', motion.position, { speed: size });
      else if (cue === 'flare') this.play('wing_flare', motion.position, { speed: size, gain: Math.min(1, 0.4 + motion.airspeed / 45) });
      else this.vael('joy', motion.position);
    }
  }

  /** What makes sound in the world by itself: its waterfalls, and the middle of the village. */
  world(falls: readonly Fall[], village: Place): void {
    this.falls = falls;
    this.village = village;
  }

  /** Call every frame with the camera. camera.matrixWorld says where the listener is. */
  listen(camera: { matrixWorld: { elements: ArrayLike<number> } }): void {
    const { ctx, ear } = this;
    const m = camera.matrixWorld.elements;
    ear.right.x = m[0]!; ear.right.y = m[1]!; ear.right.z = m[2]!;
    ear.x = m[12]!; ear.y = m[13]!; ear.z = m[14]!;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime, dt = Math.min(now - this.heard, 0.25);
    this.heard = now;
    this.setWind(now);
    this.setBeds(now);
    this.setStrands(now, dt);
  }

  /** For tests: what is going on, and how loud the result is. */
  report(): object {
    const level = this.meter ? this.meter() : 0;
    return { state: this.ctx?.state ?? 'none', music: this.music?.mood ?? null, voices: this.voices.length, loops: [...this.strands].filter((s) => s.live).length,
      beds: this.beds?.filter((b) => b.started).map((b) => [b.name, +b.gain.gain.value.toFixed(3)]), wind: this.wind && +this.wind.rush[1].gain.value.toFixed(3), loaded: this.ready.size, falls: hearFalls(this.falls, this.ear), level };
  }
  private meter?: () => number;

  // ---------------------------------------------------------------- inside

  private unlock(): void {
    if (this.ctx) return;
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return; // No sound device, or sound is blocked: the game goes on without
    }
    this.ctx = ctx;
    // Loud moments that pile up are pressed together instead of crackling
    const master = new DynamicsCompressorNode(ctx, { threshold: -12, knee: 10, ratio: 10, attack: 0.003, release: 0.2 });
    master.connect(ctx.destination);
    const meter = new AnalyserNode(ctx, { fftSize: 4096 });
    master.connect(meter);
    this.meter = () => {
      const data = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
    };
    const gains = busGains(this.volumes, this.paused);
    const bus = (name: Bus) => {
      const node = new GainNode(ctx, { gain: gains[name] });
      node.connect(master);
      return node;
    };
    this.buses = { music: bus('music'), effects: bus('effects'), ambience: bus('ambience') };
    this.makeWind(ctx);
    this.beds = (['sea', 'waterfall', 'village_day', 'village_night'] as const).map((name) => {
      const gain = new GainNode(ctx, { gain: 0 });
      const pan = name === 'waterfall' ? new StereoPannerNode(ctx) : undefined;
      (pan ? gain.connect(pan) : gain).connect(this.buses!.ambience);
      return { name, gain, pan, started: false };
    });
    this.playWanted();
  }

  private setBuses(): void {
    const { ctx, buses } = this;
    if (!ctx || !buses) return;
    const gains = busGains(this.volumes, this.paused);
    for (const name of Object.keys(gains) as Bus[]) buses[name].gain.setTargetAtTime(gains[name], ctx.currentTime, 0.06);
  }

  /** Fetch and decode once. Gives undefined if that fails, and tries again next time. */
  private load(url: string): Promise<AudioBuffer | undefined> {
    let loading = this.buffers.get(url);
    if (!loading) {
      loading = (async () => {
        const response = await fetch(url);
        if (!response.ok) return undefined;
        const buffer = await this.ctx!.decodeAudioData(await response.arrayBuffer());
        this.ready.set(url, buffer);
        return buffer;
      })().catch(() => undefined).then((buffer) => {
        if (!buffer) this.buffers.delete(url);
        return buffer;
      });
      this.buffers.set(url, loading);
    }
    return loading;
  }

  private forget(url: string): void {
    this.buffers.delete(url);
    this.ready.delete(url);
  }

  private voice(buffer: AudioBuffer, priority: number, level: number, speed: number, bus: Bus, at?: Place): void {
    const ctx = this.ctx!, now = ctx.currentTime;
    const next = { priority, level, ends: now + buffer.duration / speed };
    const place = placeFor(this.voices, next, VOICES);
    if (place < 0) return;
    const old = this.voices[place];
    if (old) {
      old.gain.gain.setTargetAtTime(0, now, 0.01);
      old.source.stop(now + 0.05);
    }
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: speed });
    const gain = new GainNode(ctx, { gain: level });
    source.connect(gain).connect(new StereoPannerNode(ctx, { pan: at ? panOf(this.ear, at) : 0 })).connect(this.buses![bus]);
    const voice: Voice = { ...next, source, gain };
    this.voices[place] = voice;
    source.onended = () => void (this.voices = this.voices.filter((v) => v !== voice));
    source.start();
  }

  private last(strand: Strand): Lasting {
    this.strands.add(strand);
    return {
      move: (p) => {
        strand.position ??= { x: 0, y: 0, z: 0 };
        strand.position.x = p.x; strand.position.y = p.y; strand.position.z = p.z;
      },
      level: (level) => void (strand.level = level),
      stop: (fade = 0.5) => {
        this.strands.delete(strand);
        this.hush(strand, fade);
      },
    };
  }

  private hush(strand: Strand, fade: number): void {
    const { live } = strand;
    if (!live) return;
    strand.live = undefined;
    live.gain.gain.setTargetAtTime(0, this.ctx!.currentTime, fade / 4);
    setTimeout(() => {
      live.end();
      live.pan.disconnect();
    }, fade * 1500);
  }

  private setStrands(now: number, dt: number): void {
    const ranked = [...this.strands].map((strand) => ({ strand, level: strand.level * (strand.position ? falloff(distanceTo(this.ear, strand.position), strand.near, strand.far) : 1) }));
    if (ranked.length > PLACED_LOOPS) ranked.sort((a, b) => b.level - a.level);
    ranked.forEach(({ strand, level }, i) => {
      strand.update?.(dt);
      if (level < 0.002 || i >= PLACED_LOOPS) return this.hush(strand, 0.5);
      if (!strand.live) {
        const gain = new GainNode(this.ctx!, { gain: 0 }), pan = new StereoPannerNode(this.ctx!);
        const end = strand.begin(gain, this.ctx!);
        if (!end) return;
        gain.connect(pan).connect(this.buses!.effects);
        strand.live = { gain, pan, end };
      }
      strand.live.gain.gain.setTargetAtTime(level * strand.gain, now, 0.08);
      strand.live.pan.pan.setTargetAtTime(strand.position ? panOf(this.ear, strand.position) : 0, now, 0.08);
    });
  }

  private setBeds(now: number): void {
    const falls = hearFalls(this.falls, this.ear);
    const village = this.village ? hearVillage(distanceTo(this.ear, this.village)) : 0;
    const night = this.wanted === 'village_night';
    const levels: Partial<Record<LoopName, number>> = { sea: hearSea(this.ear.y), waterfall: falls.level, village_day: night ? 0 : village, village_night: night ? village : 0 };
    for (const bed of this.beds!) {
      const level = levels[bed.name]!;
      if (!bed.started && level > 0.004 && this.volumes.ambience > 0) {
        const url = TAKES.get(bed.name)?.[0];
        const buffer = url && this.ready.get(url);
        if (buffer) {
          const source = new AudioBufferSourceNode(this.ctx!, { buffer, loop: true });
          source.connect(bed.gain);
          source.start();
          bed.started = true;
        } else if (url) void this.load(url);
      }
      if (!bed.started) continue;
      bed.gain.gain.setTargetAtTime(level * decibels(SOUNDS[bed.name].gain), now, 0.25);
      if (bed.pan && level > 0) bed.pan.pan.setTargetAtTime(falls.pan, now, 0.25);
    }
  }

  private makeWind(ctx: AudioContext): void {
    // Six seconds of soft noise, different in each ear, with its end blended into its start
    const length = 6 * ctx.sampleRate, blend = ctx.sampleRate >> 1;
    const noise = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: ctx.sampleRate });
    for (let c = 0; c < 2; c++) {
      const raw = new Float32Array(length + blend);
      let slow = 0, slower = 0;
      for (let i = 0; i < raw.length; i++) {
        const white = Math.random() * 2 - 1;
        slow += (white - slow) * 0.12;
        slower += (white - slower) * 0.012;
        raw[i] = white * 0.12 + slow * 0.55 + slower * 1.6;
      }
      const out = noise.getChannelData(c);
      for (let i = 0; i < length; i++) {
        const t = Math.min(i / blend, 1) * (Math.PI / 2);
        out[i] = raw[i]! * Math.sin(t) + (i < blend ? raw[length + i]! * Math.cos(t) : 0);
      }
    }
    const source = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
    const strip = (type: BiquadFilterType, Q: number): [BiquadFilterNode, GainNode] => {
      const filter = new BiquadFilterNode(ctx, { type, Q, frequency: 400 }), gain = new GainNode(ctx, { gain: 0 });
      source.connect(filter).connect(gain).connect(this.buses!.ambience);
      return [filter, gain];
    };
    this.wind = { body: strip('lowpass', 0.5), rush: strip('bandpass', 0.6), whistle: strip('bandpass', 9) };
    source.start();
  }

  private setWind(now: number): void {
    const m = this.motion;
    // On the ground there is a breeze, stronger higher up
    const air = m ? m.airspeed : 5 + Math.min(Math.max(this.ear.y, 0) / 220, 7);
    const w = windFor(air, m?.tuck, m?.flare);
    const gust = 1 + w.gusts * (0.5 * Math.sin(now * 1.9 + Math.sin(now * 0.73) * 2) + 0.35 * Math.sin(now * 5.3 + Math.sin(now * 1.7) * 3));
    const set = ([filter, gain]: [BiquadFilterNode, GainNode], level: number, at: number) => {
      gain.gain.setTargetAtTime(level, now, 0.12);
      filter.frequency.setTargetAtTime(at, now, 0.15);
    };
    set(this.wind!.body, w.body * gust, w.bodyTop);
    set(this.wind!.rush, w.rush * (0.5 + 0.5 * gust), w.rushAt * (0.92 + 0.08 * gust));
    set(this.wind!.whistle, w.whistle, w.whistleAt * (0.97 + 0.03 * gust));
  }

  private playWanted(): void {
    const { ctx, wanted } = this;
    if (!ctx || (this.music?.mood ?? null) === wanted || (wanted && this.loading === wanted)) return;
    if (!wanted) return this.endMusic(this.fade);
    if (this.volumes.music === 0) return; // Nobody would hear it, so do not fetch it
    this.loading = wanted;
    const { url, from, to } = track(wanted);
    void this.load(url).then((buffer) => {
      if (this.loading === wanted) this.loading = undefined;
      // The mood may have moved on, or back to what still plays, in the meantime
      if (this.wanted !== wanted || !buffer || this.music?.mood === wanted) {
        if (this.wanted !== wanted && this.music?.mood !== wanted) this.forget(url);
        return;
      }
      const first = !this.music, now = ctx.currentTime;
      this.endMusic(this.fade);
      const source = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: from, loopEnd: Math.min(to, buffer.duration) });
      const gain = new GainNode(ctx, { gain: 0 });
      gain.gain.setTargetAtTime(1, now, first ? 0.25 : this.fade / 4);
      source.connect(gain).connect(this.buses!.music);
      source.start();
      this.music = { mood: wanted, source, gain };
    });
  }

  private endMusic(fade: number): void {
    const { music, ctx } = this;
    if (!music || !ctx) return;
    this.music = undefined;
    music.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 4);
    music.source.stop(ctx.currentTime + fade * 1.6);
    // Decoded music takes tens of megabytes, so keep only what plays
    this.forget(track(music.mood).url);
  }
}
