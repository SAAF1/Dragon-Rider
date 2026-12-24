import { DEFAULTS, type Volumes } from '../core/settings';
import { echoOf } from './echo';
import { MUSIC, SOUNDS, TAKES, track, type Call, type LoopName, type Mood, type OnceName, type Stage } from './bank';
import {
  busGains, canvasFor, decibels, distanceTo, eggPulse, eggRate, falloff, FlightCues, hearFalls, hearSea, hearSkim, hearVillage, lag, letGo, muffled, overWind, panOf, pickTake, placeFor, ROOMS, untilBar, windFor,
  type Bus, type Ear, type Fall, type Motion, type Place, type Playing, type Space,
} from './mixer';

/** Most one-off sounds at once, and most placed loops at once. */
export const VOICES = 24;
const PLACED_LOOPS = 8;
/** Decoded sound is large: eight bytes for every moment of stereo. This much is kept of effects, and of music fetched ahead, in bytes. What plays comes on top. */
const KEEP = { effects: 80e6, music: 50e6 };
/** Seconds after which wind and water that nobody hears are taken down. */
const IDLE = 15;
const sizeOf = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;
/** Seconds between two starts of the same small sound. */
const BETWEEN = 0.14;
/** Brings a scene up to about -18 LUFS; found with `npm run story -- --record` and pipeline/audio/check_mix.py. */
const LOUDER = 1;
/** A sound that has to be fetched first is still worth playing this many seconds late, by priority: the story's own rather late than never. */
const LATE = { 1: 0.15, 2: 0.3, 3: 1.5 } as const;

interface Voice extends Playing { source: AudioBufferSourceNode; gain: GainNode; starts: number }

export interface Once { gain?: number; speed?: number; /** Seconds from now, for example until the sound gets here. */ delay?: number; /** However far away, it is never quieter than this share, as long as it can be heard at all. */ least?: number }
export interface Change { /** Seconds that it takes. */ fade?: number; /** Start here in the piece, in seconds. */ from?: number; /** Do not wait for the bar to end. */ now?: boolean }

/** A lasting sound with a place. It may be started before the player's first key press, and is heard from then on. */
export interface Lasting {
  move(position: Place): void;
  /** 0..1 on top of the distance. */
  level(level: number): void;
  /** How fast it goes round, 1 as recorded: canvas flutters faster in a stronger wind. */
  rate(rate: number): void;
  stop(fade?: number): void;
}
/** warm() takes 0, asleep, to 1, about to hatch. */
export interface Egg extends Lasting { warm(warmth: number): void }

interface Strand {
  name?: LoopName;
  position?: Place;
  level: number;
  near: number;
  far: number;
  gain: number;
  rate?: number;
  begin(out: AudioNode, ctx: AudioContext): { end: () => void; rate?: AudioParam } | undefined;
  /** Set while it sounds. */
  live?: { gain: GainNode; pan: StereoPannerNode; end: () => void; rate?: AudioParam | undefined };
  update?: (dt: number) => void;
}

/** Straight up to 0.7, and then ever flatter towards 0.84, which is -1.5 dB. */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(4097), knee = 0.7, top = 0.84;
  for (let i = 0; i < curve.length; i++) {
    // The curve covers inputs up to twice full scale; engine.ts halves the signal first
    const x = ((i / 2048) - 1) * 2, a = Math.abs(x);
    curve[i] = Math.sign(x) * (a <= knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee)));
  }
  return curve;
}

const isMusic = (url: string) => MUSIC.has(url);

/** What the engine plays by itself, wherever the listener is. */
interface Bed { gain: GainNode; pan?: StereoPannerNode; source?: AudioBufferSourceNode | undefined; /** When it was last heard. */ heard: number; name: LoopName }

export class AudioEngine {
  /** How big Vael is, and so which voice he has. */
  stage: Stage = 'grown';
  /** How far he is within that: above 1 he is smaller, below 1 larger. */
  tone = 1;

  private ctx?: AudioContext;
  private volumes: Volumes = DEFAULTS.volumes;
  private paused = false;
  private buses?: Record<Bus, GainNode>;
  private readonly buffers = new Map<string, Promise<AudioBuffer | undefined>>();
  /** Decoded sounds, the longest unused first. */
  private readonly ready = new Map<string, AudioBuffer>();
  /** What plays, and how many times over. */
  private readonly inUse = new Map<AudioBuffer, number>();
  private voices: Voice[] = [];
  private readonly lastTake = new Map<string, number>();
  private readonly strands = new Set<Strand>();
  private readonly ear: Ear = { x: 0, y: 0, z: 0, right: { x: 1, y: 0, z: 0 } };
  private heard = 0;

  private wanted: Mood | null = null;
  /** zero: the moment, on the context's clock, at which the piece's own time was 0. */
  private music?: { mood: Mood; source: AudioBufferSourceNode; gain: GainNode; zero: number };
  private loading?: Mood;
  private change: Change = {};
  private tune = 1;
  /** Music stays in the background until then. */
  private hushed = 0;
  private stand?: GainNode;
  /** The same for wind and water. */
  private shade?: GainNode;

  private room: Space = 'open';
  private readonly rooms = new Map<Space, { send: GainNode; echo: ConvolverNode }>();
  private leaving?: ReturnType<typeof setTimeout>;
  private cloud = 0;
  private veil?: BiquadFilterNode;
  private crackled = 0;
  /** When each small sound last began. */
  private readonly begun = new Map<string, number>();
  /** Sounds that were out of earshot a moment ago. */
  private unheard: { name: OnceName; position: Place; options: Once; until: number }[] = [];
  /** How often each sound was heard, for tests. */
  private readonly log = new Map<string, number>();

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
  play(name: OnceName, position?: Place, options: Once = {}): void {
    const { ctx } = this;
    const sound = SOUNDS[name], takes = TAKES.get(name);
    if (!ctx || ctx.state !== 'running' || this.paused || !takes || this.volumes[sound.bus] === 0) return;
    const level = (options.gain ?? 1) * (position ? this.reach(distanceTo(this.ear, position), sound, options.least) : 1);
    if (level < 0.003) {
      // A scene that has just begun elsewhere speaks before the camera has followed: ask again in a moment
      if (position && this.unheard.length < 32) this.unheard.push({ name, position: { x: position.x, y: position.y, z: position.z }, options, until: ctx.currentTime + 0.5 });
      return;
    }
    const delay = options.delay ?? 0;
    // Many feet or fins at once become a rattle, so one of a kind has to be over the threshold before the next
    if (sound.priority === 1 && !delay) {
      if (ctx.currentTime - (this.begun.get(name) ?? -1) < BETWEEN) return;
      this.begun.set(name, ctx.currentTime);
    }
    this.note(name);
    if (sound.hush && level > 0.1) this.hushed = Math.max(this.hushed, ctx.currentTime + delay + sound.hush);
    const take = pickTake(takes.length, this.lastTake.get(name) ?? -1, Math.random());
    this.lastTake.set(name, take);
    const url = takes[take]!, asked = ctx.currentTime;
    const at = position && { x: position.x, y: position.y, z: position.z };
    const go = (buffer: AudioBuffer | undefined) => {
      if (buffer && !this.paused && ctx.currentTime - asked < LATE[sound.priority] + delay) this.voice(buffer, sound.priority, level * decibels(sound.gain), (options.speed ?? 1) * (1 + (Math.random() * 2 - 1) * sound.vary), sound.bus, at, asked + delay, name);
    };
    const buffer = this.take(url);
    if (buffer) go(buffer);
    else void this.load(url).then(go);
  }

  /** Vael says something in the voice of his age; see stage. */
  vael(call: Call, position?: Place): void {
    this.play(`vael_${this.stage}_${call}`, position, { speed: this.tone, gain: overWind(this.motion?.airspeed ?? 0), least: 0.45 });
  }

  /**
   * Lightning from one place to another. The flash is there at once; the thunder comes when sound has had the time, and from far off
   * only its low roll. Thin strokes, such as those that play over a wing, crackle instead.
   */
  bolt(from: Place, to: Place, width: number): void {
    if (!this.ctx) return;
    if (width < 0.3) return this.crackle(to);
    // It is heard first from the nearest part of the stroke
    let near = Infinity, at = to;
    for (let k = 0; k <= 8; k++) {
      const p = { x: from.x + ((to.x - from.x) * k) / 8, y: from.y + ((to.y - from.y) * k) / 8, z: from.z + ((to.z - from.z) * k) / 8 }, d = distanceTo(this.ear, p);
      if (d < near) [near, at] = [d, p];
    }
    this.play(near < 620 ? 'thunder' : 'thunder_far', at, { delay: lag(near), gain: Math.min(1.5, 0.75 + width * 0.25) });
  }

  /** A small spark, however many are asked for. */
  crackle(at: Place, gain = 1): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.crackled < 0.15) return;
    this.crackled = now;
    this.play('static', at, { gain });
  }

  /** What the listener stands in: how rock and walls throw every effect back. */
  space(space: Space): void {
    if (space === this.room) return;
    const { ctx } = this;
    this.room = space;
    if (ctx) this.setRoom(ctx);
  }

  /** How deep the listener is in cloud, 0..1. It swallows everything bright. */
  wrapped(cloud: number): void {
    if (Math.abs(cloud - this.cloud) < 0.01) return;
    this.cloud = cloud;
    if (this.ctx) this.veil!.frequency.setTargetAtTime(muffled(cloud), this.ctx.currentTime, 0.4);
  }

  /** Forget what has been ordered for later, such as thunder on its way from a scene that is over. */
  cut(): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const v of this.voices) if (v.starts > now) v.source.stop();
    this.hushed = 0;
    this.unheard.length = 0;
  }

  /** A sound that goes on until it is stopped. */
  loop(name: LoopName, position?: Place, level = 1): Lasting {
    const { gain, near, far } = SOUNDS[name];
    return this.last({ name, position: position && { ...position }, level, near, far, gain: decibels(gain), begin: (out) => {
      const url = TAKES.get(name)?.[0];
      const buffer = url && this.take(url);
      if (!buffer) {
        if (url) void this.load(url);
        return undefined;
      }
      const source = this.source({ buffer, loop: true }, () => undefined);
      source.connect(out);
      source.start(0, Math.random() * buffer.duration);
      return { end: () => source.stop(), rate: source.playbackRate };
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
        return { end: () => {
          for (const tone of parts?.tones ?? []) tone.stop();
          parts = undefined;
        } };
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

  /**
   * Cross over to other music, or to none, on the next bar line of what plays. Asking again for what is playing changes nothing.
   * The second argument is the seconds that it takes, or more: see Change.
   */
  mood(mood: Mood | null, change: number | Change = {}): void {
    if (mood === this.wanted) return;
    this.wanted = mood;
    this.note(`mood:${mood}`);
    this.change = typeof change === 'number' ? { fade: change } : change;
    this.playWanted();
  }

  /** How far forward the music is: 1 as recorded, less under a talk. */
  score(level: number): void {
    this.tune = level;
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
      const { level, rate } = canvasFor(motion.airspeed, motion.load);
      this.canvas?.level(level);
      this.canvas?.rate(rate);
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
    if (this.unheard.length) {
      const again = this.unheard.filter((u) => u.until > now && falloff(distanceTo(ear, u.position), SOUNDS[u.name].near, SOUNDS[u.name].far) > 0.02);
      this.unheard = this.unheard.filter((u) => u.until > now && !again.includes(u));
      for (const { name, position, options } of again) this.play(name, position, options);
    }
    this.setWind(now);
    this.setBeds(now);
    this.setStrands(now, dt);
    const spoken = now < this.speaks, quiet = now < this.hushed ? 0.12 : spoken ? 0.5 : 1;
    this.stand!.gain.setTargetAtTime(this.tune * quiet, now, quiet < 1 ? 0.07 : 0.7);
    this.shade!.gain.setTargetAtTime(spoken ? 0.4 : 1, now, spoken ? 0.05 : 0.6);
  }

  private note(name: string): void {
    this.log.set(name, (this.log.get(name) ?? 0) + 1);
  }

  private reach(distance: number, { near, far }: { near: number; far: number }, least = 0): number {
    const share = falloff(distance, near, far);
    return share > 0.002 ? Math.max(share, least) : share;
  }

  /** For tests: what is going on, and how loud the result is. */
  report(): object {
    const level = this.meter ? this.meter() : 0;
    return { state: this.ctx?.state ?? 'none', music: this.music?.mood ?? null, voices: this.voices.length, loops: [...this.strands].filter((s) => s.live).length,
      beds: this.beds?.filter((b) => b.source).map((b) => [b.name, +b.gain.gain.value.toFixed(3)]), wind: this.wind && +this.wind.rush[1].gain.value.toFixed(3), wanted: this.wanted, stand: this.stand && +this.stand.gain.value.toFixed(2), space: this.room, cloud: +this.cloud.toFixed(2), heard: Object.fromEntries(this.log), trace: this.trace, now: this.ctx?.currentTime, loaded: this.ready.size, held: Math.round(this.held), falls: hearFalls(this.falls, this.ear), level };
  }
  private meter?: () => number;
  private out?: AudioNode;
  /** Vael's voice on its own, before it joins the effects. */
  private speech?: GainNode;
  /** Until when Vael speaks. Music and wind give way. */
  private speaks = 0;
  /** For tests: when each sound began, and where. Filled once it is there. */
  private trace?: { name: string; time: number; pan: number; level: number; speed: number }[];

  /** For tests: the parts of the mix, to be recorded one by one. From now on every start is written down in report().trace. */
  tap(): Record<string, AudioNode> | undefined {
    if (!this.buses) return undefined;
    this.trace ??= [];
    return { out: this.out!, vael: this.speech!, music: this.buses.music, ambience: this.shade! };
  }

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
    // Whatever is still too loud is rounded off just below full scale
    const ceiling = new WaveShaperNode(ctx, { curve: ceilingCurve(), oversample: '4x' });
    master.connect(new GainNode(ctx, { gain: 0.5 * LOUDER })).connect(ceiling).connect(ctx.destination);
    const meter = new AnalyserNode(ctx, { fftSize: 4096 });
    ceiling.connect(meter);
    this.out = ceiling;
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
    this.stand = new GainNode(ctx, { gain: this.tune });
    this.stand.connect(this.buses.music);
    // Everything in the world passes through whatever cloud is round the listener
    this.veil = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.4, frequency: muffled(this.cloud) });
    this.veil.connect(master);
    for (const name of ['effects', 'ambience'] as const) {
      this.buses[name].disconnect();
    }
    this.shade = new GainNode(ctx);
    this.buses.ambience.connect(this.shade).connect(this.veil);
    this.buses.effects.connect(this.veil);
    this.speech = new GainNode(ctx);
    this.speech.connect(this.buses.effects);
    this.setRoom(ctx);
    this.makeWind(ctx);
    this.beds = (['sea', 'skim', 'waterfall', 'village_day', 'village_night'] as const).map((name) => {
      const gain = new GainNode(ctx, { gain: 0 });
      const pan = name === 'waterfall' ? new StereoPannerNode(ctx) : undefined;
      (pan ? gain.connect(pan) : gain).connect(this.buses!.ambience);
      return { name, gain, ...(pan && { pan }), heard: 0 };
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
        this.tidy();
        return buffer;
      })().catch(() => undefined).then((buffer) => {
        if (!buffer) this.buffers.delete(url);
        return buffer;
      });
      this.buffers.set(url, loading);
    }
    return loading;
  }

  /** Keep within the budget. */
  private tidy(): void {
    for (const kind of ['music', 'effects'] as const) {
      const mine = [...this.ready].filter(([url]) => isMusic(url) === (kind === 'music')).map(([url, b]) => [url, sizeOf(b)] as const);
      for (const url of letGo(mine, KEEP[kind])) if (!this.loading || track(this.loading).url !== url) this.forget(url);
    }
  }

  /** A decoded sound, if it is there, which then counts as just used. */
  private take(url: string): AudioBuffer | undefined {
    const buffer = this.ready.get(url);
    if (buffer) {
      this.ready.delete(url);
      this.ready.set(url, buffer);
    }
    return buffer;
  }

  /** Every source goes through here, so that it lets go of everything when it ends. */
  private source(options: AudioBufferSourceOptions & { buffer: AudioBuffer }, ended: () => void): AudioBufferSourceNode {
    const { buffer } = options, source = new AudioBufferSourceNode(this.ctx!, options);
    this.inUse.set(buffer, (this.inUse.get(buffer) ?? 0) + 1);
    source.onended = () => {
      const left = this.inUse.get(buffer)! - 1;
      if (left) this.inUse.set(buffer, left);
      else this.inUse.delete(buffer);
      source.disconnect();
      source.buffer = null;
      ended();
    };
    return source;
  }

  /** Megabytes of decoded sound, playing or kept. */
  private get held(): number {
    return [...new Set([...this.ready.values(), ...this.inUse.keys()])].reduce((sum, b) => sum + sizeOf(b), 0) / 1e6;
  }

  private forget(url: string): void {
    this.buffers.delete(url);
    this.ready.delete(url);
  }

  private voice(buffer: AudioBuffer, priority: number, level: number, speed: number, bus: Bus, at: Place | undefined, starts: number, name: string): void {
    const ctx = this.ctx!, now = ctx.currentTime;
    const begins = Math.max(starts, now), next = { priority, level, ends: begins + buffer.duration / speed };
    const place = placeFor(this.voices, next, VOICES);
    if (place < 0) return;
    const old = this.voices[place];
    if (old) {
      old.gain.gain.setTargetAtTime(0, now, 0.01);
      old.source.stop(now + 0.05);
    }
    const source = this.source({ buffer, playbackRate: speed }, () => {
      gain.disconnect();
      side.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
    });
    const gain = new GainNode(ctx, { gain: level });
    const pan = at ? panOf(this.ear, at) : 0, spoken = name.startsWith('vael_');
    const side = new StereoPannerNode(ctx, { pan });
    source.connect(gain).connect(side).connect(spoken ? this.speech! : this.buses![bus]);
    if (spoken && level > 0.05) this.speaks = Math.max(this.speaks, next.ends);
    this.trace?.push({ name, time: begins, pan, level, speed });
    const voice: Voice = { ...next, source, gain, starts: begins };
    this.voices[place] = voice;
    source.start(begins);
  }

  private last(strand: Strand): Lasting {
    this.strands.add(strand);
    return {
      move: (p) => {
        strand.position ??= { x: 0, y: 0, z: 0 };
        strand.position.x = p.x; strand.position.y = p.y; strand.position.z = p.z;
      },
      level: (level) => void (strand.level = level),
      rate: (rate) => void (strand.rate = rate),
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
      live.gain.disconnect();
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
        const url = strand.name && TAKES.get(strand.name)?.[0];
        if (url && !this.ready.has(url)) return void this.load(url);
        const gain = new GainNode(this.ctx!, { gain: 0 }), pan = new StereoPannerNode(this.ctx!);
        const begun = strand.begin(gain, this.ctx!);
        if (!begun) return;
        gain.connect(pan).connect(this.buses!.effects);
        strand.live = { gain, pan, ...begun };
        if (strand.name) this.note(strand.name);
      }
      strand.live.gain.gain.setTargetAtTime(level * strand.gain, now, 0.08);
      if (strand.rate !== undefined) strand.live.rate?.setTargetAtTime(strand.rate, now, 0.15);
      strand.live.pan.pan.setTargetAtTime(strand.position ? panOf(this.ear, strand.position) : 0, now, 0.08);
    });
  }

  private setBeds(now: number): void {
    const falls = hearFalls(this.falls, this.ear);
    const village = this.village ? hearVillage(distanceTo(this.ear, this.village)) : 0;
    const night = this.wanted === 'village_night';
    const levels: Partial<Record<LoopName, number>> = { sea: hearSea(this.ear.y), skim: this.motion ? hearSkim(this.motion.position.y, this.motion.airspeed) : 0, waterfall: falls.level, village_day: night ? 0 : village, village_night: night ? village : 0 };
    for (const bed of this.beds!) {
      const level = levels[bed.name]!;
      if (level > 0.004) bed.heard = now;
      if (!bed.source && level > 0.004 && this.volumes.ambience > 0) {
        const url = TAKES.get(bed.name)?.[0];
        const buffer = url && this.take(url);
        if (buffer) {
          bed.source = this.source({ buffer, loop: true }, () => undefined);
          bed.source.connect(bed.gain);
          bed.source.start();
          this.note(bed.name);
        } else if (url) void this.load(url);
      }
      if (!bed.source) continue;
      if (now - bed.heard > IDLE) {
        bed.source.stop();
        bed.source = undefined;
        continue;
      }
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
    const w = windFor(air, m?.tuck, m?.flare, m && this.craft === 'glider' ? (m.load ?? 1) - 1 : 0);
    const gust = 1 + w.gusts * (0.5 * Math.sin(now * 1.9 + Math.sin(now * 0.73) * 2) + 0.35 * Math.sin(now * 5.3 + Math.sin(now * 1.7) * 3));
    const set = ([filter, gain]: [BiquadFilterNode, GainNode], level: number, at: number) => {
      gain.gain.setTargetAtTime(level, now, 0.12);
      filter.frequency.setTargetAtTime(at, now, 0.15);
    };
    set(this.wind!.body, w.body * gust, w.bodyTop);
    set(this.wind!.rush, w.rush * (0.5 + 0.5 * gust), w.rushAt * (0.92 + 0.08 * gust));
    set(this.wind!.whistle, w.whistle, w.whistleAt * (0.97 + 0.03 * gust));
  }

  private setRoom(ctx: AudioContext): void {
    const now = ctx.currentTime, name = this.room;
    for (const [space, { send }] of this.rooms) if (space !== name) send.gain.setTargetAtTime(0, now, 0.4);
    clearTimeout(this.leaving);
    // Echoes of a place that is behind us need no more work. They are kept, for whoever turns round
    this.leaving = setTimeout(() => {
      for (const [space, { send }] of this.rooms) if (space !== this.room) send.disconnect();
    }, 6000);
    if (name === 'open') return;
    let room = this.rooms.get(name);
    if (!room) {
      const send = new GainNode(ctx, { gain: 0 }), echo = new ConvolverNode(ctx, { buffer: echoOf(ctx, ROOMS[name]), disableNormalization: true });
      echo.connect(this.veil!);
      this.rooms.set(name, room = { send, echo });
    }
    this.buses!.effects.connect(room.send);
    room.send.connect(room.echo);
    room.send.gain.setTargetAtTime(ROOMS[name].send, now, 0.3);
  }

  private playWanted(): void {
    const { ctx, wanted, change } = this;
    if (!ctx || (this.music?.mood ?? null) === wanted || (wanted && this.loading === wanted)) return;
    const fade = change.fade ?? 3;
    if (!wanted) return this.endMusic(fade);
    if (this.volumes.music === 0) return; // Nobody would hear it, so do not fetch it
    this.loading = wanted;
    const { url, from, to, bar, first } = track(wanted);
    void this.load(url).then((buffer) => {
      if (this.loading === wanted) this.loading = undefined;
      // The mood may have moved on, or back to what still plays, in the meantime
      if (this.wanted !== wanted || !buffer || this.music?.mood === wanted) {
        if (this.wanted !== wanted && this.music?.mood !== wanted) this.forget(url);
        return;
      }
      const { music } = this, now = ctx.currentTime;
      // The old piece ends with a bar, and the new one begins with one
      const old = music && track(music.mood), line = now + (old && !change.now ? untilBar(now - music.zero, old.bar, old.first) : 0);
      this.endMusic(fade, line);
      const gain = new GainNode(ctx, { gain: 0 });
      const source = this.source({ buffer, loop: true, loopStart: from, loopEnd: Math.min(to, buffer.duration) }, () => gain.disconnect());
      const starts = change.from === undefined ? Math.max(now, line - first) : line, offset = change.from ?? (old ? Math.max(0, first - (line - now)) % bar : 0);
      gain.gain.setTargetAtTime(1, starts, music ? fade / 4 : Math.min(fade / 4, 0.25));
      source.connect(gain).connect(this.stand!);
      source.start(starts, offset);
      this.music = { mood: wanted, source, gain, zero: starts - offset };
    });
  }

  private endMusic(fade: number, at = this.ctx!.currentTime): void {
    const { music, ctx } = this;
    if (!music || !ctx) return;
    this.music = undefined;
    // It may not have begun yet
    music.gain.gain.cancelScheduledValues(at);
    music.gain.gain.setTargetAtTime(0, at, fade / 4);
    music.source.stop(at + fade * 1.6);
    // Decoded music takes tens of megabytes, so keep only what plays
    this.forget(track(music.mood).url);
  }
}
