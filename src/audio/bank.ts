import type { Bus } from './mixer';
import music from '../../assets/raw/music/SOURCES.json';

const musicUrls = import.meta.glob<string>('/assets/raw/music/*.ogg', { query: '?url', import: 'default', eager: true });
const soundUrls = import.meta.glob<string>('/assets/raw/sounds/*.ogg', { query: '?url', import: 'default', eager: true });

export const MOODS = ['title', 'calm_flight', 'grotto', 'village_night', 'fight', 'last_fight'] as const;
export type Mood = (typeof MOODS)[number];

/** Where a piece of music is, and the part of it that goes round, in seconds. What comes before plays once. */
export function track(mood: Mood): { url: string; from: number; to: number } {
  const [from, to] = music.files[`${mood}.ogg`].loop as [number, number];
  return { url: musicUrls[`/assets/raw/music/${mood}.ogg`]!, from, to };
}

export const STAGES = ['hatchling', 'scout', 'grown'] as const;
export type Stage = (typeof STAGES)[number];
export const CALLS = ['chirp', 'question', 'joy', 'worry', 'anger', 'roar'] as const;
export type Call = (typeof CALLS)[number];

export interface Sound {
  bus: Bus;
  /** Loudness in dB against the level that all files share. */
  gain: number;
  /** Metres: full level up to near, silent from far. */
  near: number;
  far: number;
  /** When too much plays at once, higher stays. 3 story, 2 creatures and the player's own actions, 1 the rest. */
  priority: 1 | 2 | 3;
  /** Speed may differ by this share each time, so repeats do not sound the same. */
  vary: number;
}

const effect = (gain: number, priority: Sound['priority'], near: number, far: number, vary = 0.05): Sound => ({ bus: 'effects', gain, near, far, priority, vary });
const loop = (gain: number, priority: Sound['priority'], near: number, far: number, bus: Bus = 'effects'): Sound => ({ bus, gain, near, far, priority, vary: 0 });

/** Every sound but Vael's by name. Files are assets/raw/sounds/<name>.ogg, or <name>_1.ogg and up for several takes. */
const THINGS = {
  wing_beat: effect(-2, 1, 16, 260, 0.07),
  wing_fold: effect(-7, 2, 16, 200),
  wing_flare: effect(-4, 2, 16, 260),

  glider_open: effect(-3, 2, 6, 120),
  glider_close: effect(-6, 2, 6, 120),
  hook_throw: effect(-6, 2, 5, 90),
  hook_catch: effect(-4, 2, 6, 160),
  step_rock: effect(-10, 1, 4, 45, 0.08),
  step_wood: effect(-9, 1, 4, 45, 0.08),
  step_grass: effect(-12, 1, 4, 35, 0.08),
  whistle: effect(-3, 3, 20, 600, 0.02),
  tempest: effect(3, 3, 60, 1800, 0.03),
  torch_whoosh: effect(-4, 2, 5, 90, 0.08),

  lynx_growl: effect(-6, 2, 6, 140, 0.07),
  lynx_snarl: effect(-3, 2, 7, 180, 0.07),
  lynx_yelp: effect(-5, 2, 7, 180, 0.07),
  thunder: effect(5, 2, 90, 2600, 0.12),
  thunder_far: effect(3, 1, 400, 6000, 0.12),
  storm_bolt: effect(3, 3, 30, 900, 0.08),
  tempest_start: effect(2, 3, 25, 700),
  ignis_roar: effect(6, 3, 70, 2600, 0.03),
  ignis_pain: effect(5, 3, 60, 2200, 0.03),
  ignis_calm: effect(4, 3, 50, 1500, 0.02),

  egg_crack: effect(-4, 3, 6, 120),
  egg_hatch: effect(-2, 3, 8, 160, 0),
};

/** Sounds that go round for ever; start them with audio.loop(). */
const LOOPS = {
  glider_canvas: loop(-4, 2, 6, 90),
  tempest_beam: loop(3, 3, 25, 800),
  storm_drink: loop(-1, 2, 18, 300),
  fire_breath: loop(1, 2, 22, 600),
  torch_burn: loop(-2, 2, 3, 60),
  vael_hatchling_purr: loop(-8, 2, 3, 45),
  vael_scout_purr: loop(-6, 2, 7, 120),
  vael_grown_purr: loop(-4, 2, 10, 200),
  // The engine plays these by itself, wherever the listener is
  sea: loop(2, 1, 1, 2, 'ambience'),
  waterfall: loop(9, 1, 1, 2, 'ambience'),
  village_day: loop(3, 1, 1, 2, 'ambience'),
  village_night: loop(3, 1, 1, 2, 'ambience'),
};

type Voice = `vael_${Stage}_${Call}` | 'vael_hatchling_sneeze';
const vael = (stage: Stage, gain: number, near: number, far: number) =>
  CALLS.map((call): [string, Sound] => [`vael_${stage}_${call}`, effect(gain + (call === 'roar' ? 3 : call === 'worry' ? -3 : 0), 3, near, far, 0.04)]);
const VAEL = Object.fromEntries([
  ...vael('hatchling', -5, 5, 160), ...vael('scout', -3, 12, 500), ...vael('grown', -1, 18, 900), ['vael_hatchling_sneeze', effect(-5, 3, 5, 120)],
]) as Record<Voice, Sound>;

export type OnceName = keyof typeof THINGS | Voice;
export type LoopName = keyof typeof LOOPS;
export const SOUNDS: Record<OnceName | LoopName, Sound> = { ...THINGS, ...LOOPS, ...VAEL };

const takesOf = new Map<string, string[]>();
for (const path of Object.keys(soundUrls).sort()) {
  const name = path.replace(/^.*\/|(_\d+)?\.ogg$/g, '');
  takesOf.set(name, [...(takesOf.get(name) ?? []), soundUrls[path]!]);
}
/** The files behind each name, in order. */
export const TAKES: ReadonlyMap<string, readonly string[]> = takesOf;
