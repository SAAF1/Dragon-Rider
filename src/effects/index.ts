import * as THREE from 'three/webgpu';
import { Arcs } from '../combat/arcs';
import type { Vec3 } from '../physics/flightModel';
import { AIR } from '../light/worldField';
import { loadTexture } from '../rendering/ktx2';
import { LAMPS } from '../world/lamps';
import { Pool, type Hold } from './pool';
import { Shimmer } from './shimmer';
import { LITTER } from './litter';
import { FallSpray, SPRAY } from './spray';
import type { Course } from '../world/fallCourse';

/** Colours of light from small fires and from static electricity. */
export const FIRELIGHT = new THREE.Color(1, 0.43, 0.12), STATIC = new THREE.Color(0.22, 0.5, 1);
const GLOWING = new THREE.Color(12, 4, 0.8), CHARGED = new THREE.Color(3, 6.5, 14);
/** Mist with static in it, and the motes that float there. */
const LIT_MIST = new THREE.Color(1.6, 4.2, 11), MOTE = new THREE.Color(1.4, 3.4, 8);

const a = new THREE.Vector3(), b = new THREE.Vector3(), w = new THREE.Vector3(), lean = new THREE.Vector3(), step = new THREE.Vector3();
const off = () => (Math.random() - 0.5) * 2;
/** Any way at all, one metre long. */
const anyway = (out: THREE.Vector3) => { do out.set(off(), off(), off()); while (out.lengthSq() > 1 || out.lengthSq() < 0.01); return out.normalize(); };

interface Flash { at: THREE.Vector3; colour: THREE.Color; strength: number; born: number; fades: number }

/**
 * Everything small that burns, sparks, smokes or drifts, for the whole game: two draws, however much there is of it. The big fire of a
 * fight is in combat/flames.ts.
 *
 *   EFFECTS.crackle(from, to)                       // static leaps from one place to another
 *   EFFECTS.sparks(24, at, way, 3, { ... })         // glowing specks that fly, fall and bounce
 *   const fire = new Torchlight(); fire.burn(at, dt, 1); fire.out();
 *   const blaze = new Blaze(places, 1.5); blaze.burn(dt, 1); blaze.out();
 */
class Effects {
  readonly object = new THREE.Group();
  pool!: Pool;
  /** Films of a flame and of a rolling puff of smoke, 8 by 8 pictures each. */
  films: readonly [THREE.Texture, THREE.Texture] = [new THREE.Texture(), new THREE.Texture()];
  readonly arcs = new Arcs();
  /** Hot air over a fire bends what is seen through it: EFFECTS.shimmer.over(at, 1.5, 4) in every picture. */
  readonly shimmer = new Shimmer();
  private flashes: Flash[] = [];
  /** How thick the cloud is at a place, 0..1. Set by whoever knows where the clouds are. */
  cloudAt: (p: Vec3) => number = () => 0;
  /** Every waterfall of the world, set once it is built. */
  falls: () => readonly Course[] = () => [];
  private readonly spray = new FallSpray();
  private drawn = -1;
  /** For players who asked for less motion: no flashes of light. */
  calm = false;
  now = 0;

  async load(): Promise<THREE.Object3D> {
    const films = await Promise.all(['effect_flame', 'effect_smoke'].map(loadTexture));
    for (const map of films) {
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
      map.anisotropy = 1;
    }
    this.films = [films[0]!, films[1]!];
    this.pool = new Pool(films[0]!, films[1]!);
    this.arcs.object.name = 'static';
    this.object.add(this.pool.object, this.pool.litter, this.arcs.object, this.shimmer.object);
    return this.object;
  }

  /** How much of everything this computer can take. See SMALL_THINGS in core/settings.ts. */
  scale({ share, reach, falls }: { share: number; reach: number; falls: number }): void {
    this.pool.share = share;
    LITTER.share = Math.max(share, 1); // so cheap that nobody has to go without
    this.reach = reach;
    Object.assign(SPRAY, { most: falls, reach });
  }
  reach = 1;

  tick(time: number): void {
    if (time < this.now - 1) {
      this.flashes = [];
      this.waiting = [];
      this.arcs.clear();
    }
    this.now = time;
    this.pool.tick(time);
    if (!this.waiting.length) return;
    const due = this.waiting.filter((o) => o.when <= time);
    this.waiting = this.waiting.filter((o) => o.when > time);
    for (const { act } of due) act();
  }

  /** Once per picture, before the lamps are counted. */
  update(camera: THREE.Camera, time: number): void {
    this.tick(time);
    // A clock that stands still, or goes back, throws up no spray
    if (time !== this.drawn) this.spray.update(this.pool, this.falls(), camera.position, Math.max(time - this.drawn, 0));
    this.drawn = time;
    this.arcs.update(camera.position, time);
    this.shimmer.update();
    this.flashes = this.flashes.filter((flash) => time - flash.born < flash.fades * 5);
    for (const { at, colour, strength, born, fades } of this.flashes) LAMPS.shine(at, colour, strength * Math.exp(-Math.max(time - born, 0) / fades));
  }

  /** Light that comes at once and is soon gone. */
  flash(at: Vec3, colour: THREE.Color, strength: number, fades = 0.045): void {
    if (this.calm) strength *= 0.3;
    // Flashes right beside each other are one light
    const near = this.flashes.find((o) => o.at.distanceToSquared(at as THREE.Vector3) < 0.25 && this.now - o.born < 0.1);
    if (near) {
      near.strength = Math.max(near.strength, strength);
      near.born = this.now;
    } else this.flashes.push({ at: new THREE.Vector3(at.x, at.y, at.z), colour, strength, born: this.now, fades });
  }

  /** Static leaps from one place to another: a thin branching thread for two or three pictures, a faint glow after it, and a fine spark or two where it lands. */
  crackle(from: Vec3, to: Vec3, { power = 1, floor = -1e4, sparks = 0.6 }: { power?: number; floor?: number; sparks?: number } = {}): void {
    const long = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    this.arcs.strike(from, to, this.now, { width: Math.min(0.0005 + long * 0.001, 0.008), rough: 0.17, forks: 3 + Math.floor(Math.random() * 3), life: 0.05 + Math.random() * 0.05, linger: 0.16, light: 0.11 * power });
    this.flash(a.set((from.x + to.x) / 2, (from.y + to.y) / 2 + 0.03, (from.z + to.z) / 2), STATIC, 0.22 * power * Math.min(long * 2.5, 2.5));
    if (Math.random() < sparks) this.specks(1 + Math.floor(Math.random() * 3), to, { x: 0, y: 0.5, z: 0 }, 0.8, floor);
  }

  /** Fine blue embers that static knocks loose. */
  specks(n: number, at: Vec3, way: Vec3, spread: number, floor = -1e4): void {
    this.sparks(n, at, way, spread, { colour: CHARGED, size: 0.0016, life: 0.8, floor });
  }

  sparks(n: number, at: Vec3, way: Vec3, spread: number, { colour = GLOWING, size = 0.004, life = 0.8, floor = -1e4, fall = 9.8, drag = 1.1, carried = 0.3 }: { colour?: THREE.Color; size?: number; life?: number; floor?: number; fall?: number; drag?: number; carried?: number } = {}): void {
    for (let k = Math.max(Math.round(n * this.pool.share), 1); k > 0; k--) {
      // Many slow ones and a few that fly far
      anyway(w).multiplyScalar(spread * (0.25 + Math.random() ** 2 * 1.3));
      w.x += way.x; w.y += way.y; w.z += way.z;
      this.pool.ember(at, w, { size: size * (0.6 + Math.random() ** 2 * 1.1), life: life * (0.35 + Math.random() * 0.9), colour, floor, fall, drag, carried });
    }
  }

  /**
   * A newly hatched storm dragon sneezes: a breath of mist, lit blue from inside by a few short threads, and motes that hang in it. Gone in 0.6 s.
   * nose: where it is just now, since the head moves. way: where the breath goes; keep it below the eyes.
   */
  sneeze(nose: () => Vec3, way: Vec3, size: number): void {
    const ahead = new THREE.Vector3(way.x, way.y, way.z).normalize();
    for (let k = 0; k < 9; k++) this.after(k * 0.022, () => {
      const at = nose(), far = 1 - k / 14;
      this.pool.puff(at, w.copy(ahead).multiplyScalar(size * 5.2 * far).add(anyway(b).multiplyScalar(size * 0.8)), { soft: true, size: size * (0.07 + Math.random() * 0.07), grow: 4.4, life: 0.42 + Math.random() * 0.12, rise: 0.05, white: 0.95, cover: 0.4, drag: 7, carried: 0.05, under: LIT_MIST });
      for (let m = 0; m < 2; m++) this.pool.ember(at, w.copy(ahead).multiplyScalar(size * (2.5 + Math.random() * 5)).add(anyway(b).multiplyScalar(size * 1.5)), { size: 0.0013 + Math.random() * 0.0012, life: 0.3 + Math.random() * 0.28, colour: MOTE, fall: 0.35, drag: 8, dance: 0.02 });
    });
    for (let k = 0; k < 5; k++) this.after(0.02 + k * 0.05, () => {
      const at = nose(), long = size * (0.3 + 0.09 * k + Math.random() * 0.12);
      b.copy(ahead).add(anyway(a).multiplyScalar(0.34)).normalize().multiplyScalar(long);
      b.x += at.x; b.y += at.y; b.z += at.z;
      this.arcs.strike(at, b, this.now, { width: 0.00045, rough: 0.12, forks: 2, life: 0.06, linger: 0.14, light: 0.075 });
    });
    const at = nose();
    this.flash(b.copy(at as THREE.Vector3).addScaledVector(ahead, size * 0.45), STATIC, 0.75, 0.13);
  }

  private waiting: { when: number; act: () => void }[] = [];
  /** Do something a moment from now, by the game's clock. */
  private after(seconds: number, act: () => void): void {
    this.waiting.push({ when: this.now + seconds, act });
  }
}
export const EFFECTS = new Effects();

/** Gives off so many things per second, whatever the length of a step. */
class Rate {
  private owed = Math.random();
  due(perSecond: number, dt: number): number {
    this.owed += perSecond * dt * EFFECTS.pool.share;
    const whole = Math.floor(this.owed);
    this.owed -= whole;
    return whole;
  }
}

/** The flame of a torch or a lamp in the open: it leans with the wind and trails behind whoever carries it. */
export class Torchlight {
  private hold?: Hold | undefined;
  private readonly last = new THREE.Vector3();
  private readonly drift = new THREE.Vector3();
  private readonly soot = new Rate();
  private readonly bits = new Rate();
  private readonly tail = new Rate();
  private readonly seeds = [Math.random() * 9, Math.random() * 9, Math.random() * 9];

  /** size: height of the flame in metres. */
  constructor(private readonly size = 0.6) {}

  out(): void {
    if (this.hold) EFFECTS.pool.drop(this.hold);
    this.hold = undefined;
  }

  /** Once per step. fierce: 1 burns quietly, more flares up. */
  burn(at: Vec3, dt: number, fierce = 1): void {
    const { pool } = EFFECTS, { size, last, drift } = this;
    if (!this.hold) {
      this.hold = pool.hold(3);
      last.copy(at as THREE.Vector3);
      drift.set(0, 0, 0);
    }
    const slots = this.hold.slots, high = size * (0.55 + 0.45 * fierce);
    step.copy(at as THREE.Vector3).sub(last);
    // Carried off somewhere else: a cut, not a stroke
    if (step.length() > 3) step.set(0, 0, 0);
    const pace = dt > 0 ? step.length() / dt : 0, gust = AIR.gustAt(at.x, at.z), { x, y } = AIR.wind.value;
    if (dt > 0) drift.lerp(lean.copy(step).divideScalar(-dt).add(w.set(x, 0, y).multiplyScalar(0.06 + gust * 0.17)), 1 - Math.exp(-14 * dt));
    // Hot air climbs at about two metres a second. What blows across it pushes the tip aside by that measure, and never quite flat
    const push = drift.length();
    lean.copy(drift).multiplyScalar((high * 0.42) / (1 + push * 0.22));
    const shrink = 1 / (1 + push * 0.035);
    [[1, 0.95, 0], [0.7, 1.15, 0.03], [0.46, 1.4, -0.03]].forEach(([tall, wide, aside], i) => {
      pool.flame(a.set(at.x + aside! * size, at.y - size * 0.06, at.z - aside! * size), { height: high * tall! * shrink, lean: b.copy(lean).multiplyScalar(tall!), wide: wide! * 0.95, light: 0.62 + 0.1 * i, pace: 30 + i * 7, seed: this.seeds[i]! }, slots[i]);
    });
    // Swung about, it leaves a sheet of fire on its way
    for (let k = this.tail.due(pace > 2.2 ? Math.min(pace * 11, 110) : 0, dt), n = k; k > 0; k--) {
      const share = (k - Math.random()) / n;
      a.copy(last).addScaledVector(step, share);
      pool.flame(a, { height: high * (0.75 + Math.random() * 0.4), lean: b.copy(step).multiplyScalar(-0.03 / Math.max(dt, 1e-3)).add(w.set(off(), off(), off()).multiplyScalar(0.05)), light: 0.5, wide: 1.1, life: 0.13 + Math.random() * 0.12 }, undefined, (1 - share) * dt);
    }
    for (let k = this.bits.due(5 + pace * 5 + (fierce - 1) * 40, dt); k > 0; k--) {
      w.copy(step).multiplyScalar(0.3 / Math.max(dt, 1e-3)).add(anyway(b).multiplyScalar(0.5)).setY(1.4 + Math.random());
      pool.ember(a.set(at.x + off() * 0.04, at.y + Math.random() * high * 0.6, at.z + off() * 0.04), w, { size: 0.0022 + Math.random() * 0.002, life: 0.7 + Math.random(), colour: GLOWING, fall: -0.7, drag: 1.6, carried: 0.7, dance: 0.09 });
    }
    for (let k = this.soot.due(7, dt); k > 0; k--) {
      pool.puff(a.set(at.x + lean.x * 0.9, at.y + high * 0.85 * shrink, at.z + lean.z * 0.9), w.copy(lean).setY(1.5), { size: size * 0.2, grow: 6, life: 1.7 + Math.random(), rise: 0.9, white: 0.1, cover: 0.13, drag: 2, carried: 0.8, under: FIRELIGHT });
    }
    last.copy(at as THREE.Vector3);
  }
}

const GLARE = new THREE.Color(7.5, 2.1, 0.34);

/** Burning wood: tongues of several sizes along whatever burns, a rolling column of black smoke, and embers that the heat takes up. */
export class Blaze {
  private hold?: Hold | undefined;
  private readonly soot = new Rate();
  private readonly bits = new Rate();
  private readonly torn = new Rate();
  private readonly tongues: { at: THREE.Vector3; height: number; wide: number; seed: number; pace: number }[];
  private readonly middle = new THREE.Vector3();
  private grown = 0;

  /** places: spots on the wood, from which fire comes. size: how high its flames are in the middle, in metres. */
  constructor(places: readonly Vec3[], private readonly size: number, private readonly smoke = 1) {
    for (const p of places) this.middle.add(p as THREE.Vector3);
    this.middle.divideScalar(places.length);
    const reach = Math.max(...places.map((p) => this.middle.distanceTo(p as THREE.Vector3)), 0.5);
    this.tongues = places.flatMap((p) => {
      const inner = 1 - 0.6 * (this.middle.distanceTo(p as THREE.Vector3) / reach);
      // A tall one, a smaller one beside it, and a broad low sheet of fire from which both rise, so that no gap stays between a place and the next
      return ([[0.8, 0.45, 1.15, 21, 0.16], [0.45, 0.3, 1.15, 27, 0.16], [0.42, 0.14, 2.7, 18, 0.05]] as const).map(([low, more, wide, pace, aside]) => ({ at: new THREE.Vector3(p.x + off() * size * aside, p.y, p.z + off() * size * aside), height: size * inner * (low + Math.random() * more), wide, seed: Math.random() * 9, pace: pace / Math.sqrt(Math.max(size, 0.5)) }));
    });
  }

  out(): void {
    if (this.hold) EFFECTS.pool.drop(this.hold);
    this.hold = undefined;
    this.grown = 0;
  }

  /** Once per step. fierce: 0..1 how well it burns. */
  burn(dt: number, fierce = 1): void {
    const { pool } = EFFECTS, { size, middle } = this;
    this.hold ??= pool.hold(this.tongues.length);
    this.grown += (fierce - this.grown) * (1 - Math.exp(-1.2 * dt));
    const { grown } = this, { x, y } = AIR.wind.value, gust = AIR.gustAt(middle.x, middle.z), push = (0.03 + gust * 0.085) / Math.sqrt(Math.max(size, 0.5));
    this.tongues.forEach(({ at, height, wide, seed, pace }, i) => {
      const slot = this.hold!.slots[i];
      if (slot === undefined) return;
      // One flares up while another sinks
      const high = height * grown * (0.8 + 0.3 * Math.sin(EFFECTS.now * 1.7 + seed * 5));
      pool.flame(at, { height: high, lean: lean.set(x * push * high, 0, y * push * high), light: 0.7, wide, pace, seed }, slot);
    });
    // Pieces of fire tear off the tips, roll up on their own and go out in the smoke
    for (let k = this.torn.due((5 + size * 1.6) * grown, dt); k > 0; k--) {
      const from = this.tongues[Math.floor(Math.random() * this.tongues.length)]!, up = 2 + size * 0.7;
      pool.flame(a.set(from.at.x + off() * size * 0.14, from.at.y + size * grown * (0.3 + Math.random() * 0.4), from.at.z + off() * size * 0.14), { height: size * (0.22 + Math.random() * 0.3), wide: 1.5, light: 0.6, pace: 24, life: 0.45 + Math.random() * 0.5, lean: b.set(x * push * 2 + off() * 0.3, 1, y * push * 2 + off() * 0.3).normalize(), going: w.set(x * 0.25 + off() * 0.7, up, y * 0.25 + off() * 0.7), drag: 0.8 });
    }
    for (let k = this.soot.due(9 * this.smoke * grown, dt); k > 0; k--) {
      const from = this.tongues[Math.floor(Math.random() * this.tongues.length)]!.at;
      pool.puff(a.set(from.x + x * push * size * 0.7, from.y + size * grown * (0.12 + Math.random() * 0.5), from.z + y * push * size * 0.7), w.set(off() * 0.4, 2.6 + size * 0.6, off() * 0.4), { size: size * 0.5, grow: 6, life: 5.5 + Math.random() * 3, rise: 1.5 + size * 0.25, white: 0.07, cover: 0.62, drag: 0.8, carried: 0.75, under: GLARE });
    }
    for (let k = this.bits.due(9 * size * grown, dt); k > 0; k--) {
      const from = this.tongues[Math.floor(Math.random() * this.tongues.length)]!.at;
      pool.ember(a.set(from.x, from.y + Math.random() * size * 0.7, from.z), w.set(off() * 1.3, 2 + Math.random() * 2.5, off() * 1.3), { size: 0.005 + Math.random() * 0.007, life: 1.2 + Math.random() * 2.2, colour: GLOWING, fall: -1.1, drag: 1.1, carried: 0.9, dance: 0.35 });
    }
  }

  /** Once per picture: light on what stands round it. */
  shine(): void {
    if (!this.hold) return;
    const t = EFFECTS.now;
    EFFECTS.shimmer.over(a.copy(this.middle).setY(this.middle.y + this.size * 1.5), this.size * 0.8, this.size * 1.7, this.grown);
    LAMPS.shine(a.copy(this.middle).setY(this.middle.y + this.size * 0.55), FIRELIGHT, this.grown * this.size ** 1.5 * 9 * (1 + 0.1 * Math.sin(t * 13.1) + 0.07 * Math.sin(t * 23.7)));
  }
}

/** Smoke that has risen for a while and is seen from afar: a leaning column over each of some places. */
export class SmokeColumns {
  private readonly hold: Hold;

  /** size: metres across at the foot. high: metres that it climbs. */
  constructor(feet: readonly Vec3[], { size = 7, high = 170, life = 44, white = 0.13, cover = 0.62, puffs = 17, grow = 6, carried = 0.42, under }: { size?: number; high?: number; life?: number; white?: number; cover?: number; puffs?: number; grow?: number; carried?: number; under?: THREE.Color } = {}) {
    const { pool } = EFFECTS;
    this.hold = pool.hold(feet.length * puffs);
    feet.forEach((p, k) => {
      for (let i = 0; i < puffs; i++) {
        const slot = this.hold.slots[k * puffs + i];
        if (slot === undefined) return;
        pool.puff(a.set(p.x + off() * size * 0.25, p.y, p.z + off() * size * 0.25), w.set(off() * size * 0.05, (high / life) * 0.8, off() * size * 0.05), { size: size * (0.8 + Math.random() * 0.4), grow, life, rise: high / life, white, cover, carried, drag: 0.4, under, again: ((i + Math.random() * 0.5) / puffs + k * 0.37) * life }, slot);
      }
    });
  }

  out(): void {
    EFFECTS.pool.drop(this.hold);
  }
}
