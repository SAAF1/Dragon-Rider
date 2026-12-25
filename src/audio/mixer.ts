import type { Volumes } from '../core/settings';

/** The arithmetic behind what is heard: no Web Audio here, so all of it can be tested. Levels are plain gains, distances metres. */
export interface Place { x: number; y: number; z: number }
export type Bus = keyof Volumes;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (from: number, to: number, v: number) => {
  const t = clamp01((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
export const decibels = (db: number) => 10 ** (db / 20);

/** A slider at half should sound half as loud, which takes far less than half the signal. */
export const sliderGain = (slider: number) => clamp01(slider) ** 2;

/** Music files are as loud as a finished record; the world has to be heard over them. */
const MUSIC_TRIM = 0.7;

/** What each bus lets through. A pause silences the world and lowers the music. */
export function busGains(volumes: Volumes, paused: boolean): Record<Bus, number> {
  const world = paused ? 0 : 1;
  return {
    music: MUSIC_TRIM * sliderGain(volumes.music) * (paused ? 0.35 : 1),
    effects: sliderGain(volumes.effects) * world,
    ambience: sliderGain(volumes.ambience) * world,
  };
}

/** Full level up to near, then halving with each doubling of the distance, and gone at far. */
export function falloff(distance: number, near: number, far: number): number {
  if (distance <= near) return 1;
  return (near / distance) * (1 - smooth(0.6 * far, far, distance));
}

/** Vael calls louder against the wind, by up to 5 dB. */
export const overWind = (airspeed: number) => 1 + 0.8 * smooth(20, 60, airspeed);

/** What to let go of so that the rest fits: the longest unused first. items: oldest first, each with its size. Returns their keys. */
export function letGo<K>(items: Iterable<readonly [K, number]>, room: number): K[] {
  const all = [...items], gone: K[] = [];
  let held = all.reduce((sum, [, size]) => sum + size, 0);
  // The newest always stays, or it would be fetched again and again
  for (const [key, size] of all.slice(0, -1)) {
    if (held <= room) break;
    gone.push(key);
    held -= size;
  }
  return gone;
}

/** Where the listener is and which way their right ear points. */
export interface Ear extends Place { right: Place }

/** -1 left to 1 right. Never fully to one side, and in the middle for things right at the ear. */
export function panOf(ear: Ear, from: Place): number {
  const x = from.x - ear.x, y = from.y - ear.y, z = from.z - ear.z;
  return ((x * ear.right.x + y * ear.right.y + z * ear.right.z) / (Math.hypot(x, y, z) + 4)) * 0.8;
}
export const distanceTo = (ear: Place, from: Place) => Math.hypot(from.x - ear.x, from.y - ear.y, from.z - ear.z);

export interface Playing { priority: number; level: number; ends: number }
/**
 * Which voice makes room for a new one. Returns voices.length while there is a free place, the index to cut off when full,
 * or -1 if everything playing matters more. Least important goes first, then quietest, then the one closest to its end.
 */
export function placeFor(voices: readonly Playing[], next: Playing, cap: number): number {
  if (voices.length < cap) return voices.length;
  let worst = 0;
  const before = (a: Playing, b: Playing) => a.priority - b.priority || a.level - b.level || a.ends - b.ends;
  for (let i = 1; i < voices.length; i++) if (before(voices[i]!, voices[worst]!) < 0) worst = i;
  const w = voices[worst]!;
  return w.priority < next.priority || (w.priority === next.priority && w.level <= next.level) ? worst : -1;
}

/** Any of count takes, but not the same twice in a row. random is 0..1. */
export function pickTake(count: number, last: number, random: number): number {
  if (count < 2) return 0;
  const step = 1 + Math.floor(random * (last < 0 ? count : count - 1));
  return (Math.max(last, 0) + step) % count;
}

/** How something moves through the air. physics/flightModel.ts's FlightState fits; a glider needs only the airspeed. */
export interface Motion {
  position: Place;
  airspeed: number;
  tuck?: number;
  flare?: number;
  /** Wingbeats so far, and how hard they are. */
  beat?: number;
  effort?: number;
  load?: number;
  /** Radians, nose up. */
  pitch?: number;
}

export interface Wind {
  /** The low push of air and its upper frequency limit, then the rush over it, then the whistle of folded wings. */
  body: number; bodyTop: number;
  rush: number; rushAt: number;
  whistle: number; whistleAt: number;
  /** How unsteady it all is, 0..1. */
  gusts: number;
}

/** Wind in the rider's ears. It grows with speed, narrows and whistles in a dive, and thuds against spread wings. */
export function windFor(airspeed: number, tuck = 0, flare = 0, carve = 0): Wind {
  const fast = clamp01(airspeed / 70);
  const dive = tuck * smooth(24, 58, airspeed);
  const brake = flare * smooth(6, 30, airspeed);
  return {
    body: (0.09 + 0.95 * fast ** 1.6) * (1 - 0.3 * dive) * (1 + 0.7 * brake), bodyTop: 220 + 900 * fast,
    rush: 0.05 + 0.8 * fast ** 2.1 + 0.6 * dive + 0.16 * clamp01(carve) * smooth(10, 30, airspeed), rushAt: 520 + 1500 * fast + 700 * dive,
    whistle: 0.45 * dive ** 1.5, whistleAt: 900 + 26 * airspeed,
    gusts: clamp01(0.28 + 0.5 * brake - 0.18 * dive),
  };
}

/**
 * The glider's canvas. It hangs loose below 10 m/s, hums at the 28 m/s of a steady glide, and drums in a dive or when a carve
 * loads it. rate: how fast it flutters.
 */
export function canvasFor(airspeed: number, load = 1): { level: number; rate: number } {
  const wind = clamp01(airspeed / 44) ** 1.4;
  return { level: Math.min(1, 0.05 + wind * (0.95 + 0.5 * clamp01(load - 1))), rate: 0.75 + 0.55 * clamp01(airspeed / 44) + 0.1 * clamp01(load - 1) };
}

export type Cue = 'beat' | 'fold' | 'flare' | 'joy';
/** Picks the moments out of a flight that make a sound. */
export class FlightCues {
  private beats = NaN;
  private folded = false;
  private braking = false;
  private dived = false;
  private quietUntil = 0;

  /** now is any clock in seconds. */
  read(m: Motion, now: number): Cue[] {
    const cues: Cue[] = [];
    const beats = Math.floor(m.beat ?? 0);
    if (beats > this.beats && (m.effort ?? 0) > 0.12) cues.push('beat');
    this.beats = beats;

    const tuck = m.tuck ?? 0, flare = m.flare ?? 0;
    if (!this.folded && tuck > 0.45) cues.push('fold');
    this.folded = tuck > (this.folded ? 0.2 : 0.45);
    if (!this.braking && flare > 0.4) cues.push('flare');
    this.braking = flare > (this.braking ? 0.15 : 0.4);

    // A real dive, then a hard pull-out, is what makes a dragon shout for joy
    if (tuck > 0.6 && m.airspeed > 40 && (m.pitch ?? 0) < -0.4) this.dived = true;
    else if (this.dived && (m.load ?? 1) > 1.9 && tuck < 0.4) {
      this.dived = false;
      if (now >= this.quietUntil) {
        cues.push('joy');
        this.quietUntil = now + 25;
      }
    } else if (m.airspeed < 28) this.dived = false;
    return cues;
  }
}

/** One waterfall: points from lip to foot, and its width. */
export interface Fall { width: number; points: Place[] }

/** All waterfalls as one sound: how loud, and from which side. */
export function hearFalls(falls: readonly Fall[], ear: Ear): { level: number; pan: number } {
  let power = 0, side = 0;
  for (const { width, points } of falls) {
    let nearest = Infinity, at = points[0]!;
    for (const p of points) {
      const d = (p.x - ear.x) ** 2 + (p.y - ear.y) ** 2 + (p.z - ear.z) ** 2;
      if (d < nearest) [nearest, at] = [d, p];
    }
    const d = Math.sqrt(nearest);
    const far = 300 + 25 * width; // a great fall carries a long way
    if (d > far) continue;
    const share = ((width / (d + width * 1.5)) * (1 - smooth(far * 0.4, far, d))) ** 2;
    power += share;
    side += share * panOf(ear, at);
  }
  return { level: Math.min(1, Math.sqrt(power) * 1.5), pan: power > 0 ? side / power : 0 };
}

/** The sea from a height above it, and a village from a distance to its middle. */
export const hearSea = (height: number) => (1 / (1 + Math.max(height, 0) / 22)) * (1 - smooth(150, 480, height));
export const hearVillage = (distance: number) => (1 - smooth(110, 620, distance)) ** 1.5;

/** Spray and rushing water under somebody who flies low and fast over the sea. */
export const hearSkim = (height: number, airspeed: number) => (1 - smooth(2.5, 15, height)) * smooth(10, 34, airspeed);

/** Seconds from now to the next bar line. played: seconds of music so far. */
export function untilBar(played: number, bar: number, first: number): number {
  const into = (((played - first) % bar) + bar) % bar;
  // Too late for a line that is as good as here: that one still counts
  return into < 0.02 ? 0 : bar - into;
}

/** Sound takes its time: a second for every 340 metres. Beyond a few seconds nobody connects it with the flash any more. */
export const lag = (distance: number) => Math.min(distance / 340, 7);

/** How places answer. send: how much of every effect goes round the walls. long: seconds until the echo has died. top: brightness of it in Hz. taps: single clear echoes, as [seconds, gain]. */
export interface Room { send: number; long: number; top: number; taps: readonly (readonly [number, number])[] }
export const ROOMS = {
  /** Behind the fall: wet rock all round, a hole in the roof. */
  grotto: { send: 0.42, long: 1.9, top: 4200, taps: [[0.031, 0.5], [0.052, 0.4]] },
  /** Under the sea arch: a huge roof far overhead. */
  arch: { send: 0.3, long: 3.4, top: 2600, taps: [[0.16, 0.45], [0.29, 0.3]] },
  /** The village decks between cliffs. */
  cliffs: { send: 0.2, long: 1.4, top: 2200, taps: [[0.34, 0.6], [0.71, 0.35]] },
  /** The stone court under the open sky. */
  court: { send: 0.22, long: 1.5, top: 5200, taps: [[0.09, 0.5], [0.17, 0.3]] },
} satisfies Record<string, Room>;
export type Space = keyof typeof ROOMS | 'open';

/** Highest frequency that still gets through when the listener is wrapped in cloud, from 0 to 1. */
export const muffled = (cloud: number) => 19000 * (900 / 19000) ** clamp01(cloud);

/** The egg's hum over one pulse: a quick swell and a long fall that never quite ends. phase counts pulses. */
export function eggPulse(phase: number): number {
  const t = phase - Math.floor(phase);
  return 0.18 + 0.82 * (t < 0.22 ? Math.sin((t / 0.22) * (Math.PI / 2)) ** 2 : Math.exp(-(t - 0.22) * 4.2));
}
/** Pulses per second as the egg warms from 0 to 1. */
export const eggRate = (warmth: number) => 0.55 + 2.2 * clamp01(warmth) ** 1.5;
