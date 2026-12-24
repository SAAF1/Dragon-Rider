import copy from '../../content/copy.json';
import directions from '../../content/direction.json';
import { PLACEHOLDER, type CopyKey } from '../core/copy';
import type { Mood } from '../characters/expression';
import { moodOf } from './moods';

/**
 * Talks as data. content/copy.json says what is spoken and content/direction.json how; this file joins the two, fills in whatever
 * nobody directed, and keeps the time. It knows nothing about the game or the screen.
 */

export const VOICES = ['whisper', 'quiet', 'plain', 'call', 'shout'] as const;
export const GESTURES = ['none', 'nod', 'shake_head', 'shrug', 'point', 'offer', 'step_in', 'turn_away', 'hand_to_chest', 'arms_crossed', 'lower_head'] as const;
export const SHOTS = ['wide', 'two', 'over_shoulder', 'close', 'face', 'vael'] as const;
/** What somebody can speak to or look at besides the people of the story. */
export const THINGS = ['egg', 'sky', 'away', 'down'] as const;
export type Voice = (typeof VOICES)[number];
export type Gesture = (typeof GESTURES)[number];
export type ShotName = (typeof SHOTS)[number];

/** Everyone who has a name can speak. */
export const SPEAKERS: readonly string[] = Object.keys(copy.names);

/** One line in content/direction.json. */
export interface Direction {
  to?: string; look?: string; mood?: Mood; voice?: Voice; gesture?: Gesture; before?: number; after?: number; shot?: ShotName; overlap?: boolean; does?: string;
  /** Whose face the picture is about, if not the speaker's: for a line that hurts. */
  on?: string;
}
/** How Vael can answer. */
export const ANSWERS = ['look', 'chirp', 'huff', 'turn_away', 'lower_head', 'tilt', 'nuzzle', 'shake', 'step_in', 'rise', 'roar'] as const;
export type Answer = (typeof ANSWERS)[number];

/** A line, or a silence, with everything decided. */
export interface Cue {
  key: string;
  /** Number and letter: 03a. */
  id: string;
  who: string;
  /** Empty for a silence, or for what somebody does without a word. */
  text: string;
  /** Seconds that the line is on screen, and the part of them in which the mouth moves. */
  seconds: number;
  spoken: number;
  before: number;
  after: number;
  to: string;
  look: string;
  mood: Mood;
  /** 0 to 1: how much of the mood shows. */
  strength: number;
  voice: Voice;
  gesture: Gesture;
  shot: ShotName;
  /** The picture is the one that every talk opens with, because nobody asked for another. */
  opening: boolean;
  /** Whom the picture is about. */
  on: string;
  overlap: boolean;
  /** What Vael does: in a beat of their own, or as an answer in the silence after a line. */
  answer?: Answer | undefined;
}

export type Table = Readonly<Record<string, Readonly<Record<string, string>>>>;
export type Directed = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

const ID = /^(\d{2})([a-z]?)_([a-z]+)$/;
/** 03a_vael as its number, its place among the lines and its speaker. */
export function parseId(id: string): { number: number; order: number; short: string; who: string } | undefined {
  const [, number, letter, who] = ID.exec(id) ?? [];
  return who ? { number: Number(number), order: Number(number) * 100 + (letter ? letter.charCodeAt(0) - 96 : 0), short: `${number}${letter}`, who } : undefined;
}

const { barks, ...scenes } = copy.dialogue;
export const BARKS = barks as Table;
const TALKS: Table = scenes;

/** Every line and every silent beat of a scene, from one moment (the number in the key) to another, in order. */
export function lines(scene: string, from = 0, to = Infinity, table: Table = TALKS, directed = directions as unknown as Directed): CopyKey[] {
  const names = new Set([...Object.keys(table[scene] ?? {}), ...Object.keys(directed[scene] ?? {}).filter((id) => !id.startsWith('_'))]);
  return [...names].map((id) => ({ id, at: parseId(id) })).filter(({ at }) => at && at.number >= from && at.number <= to)
    .sort((a, b) => a.at!.order - b.at!.order || (a.id < b.id ? -1 : 1)).map(({ id }) => `dialogue.${scene}.${id}` as CopyKey);
}

/** Letters that a voice gets through in a second. */
const PACE: Readonly<Record<Voice, number>> = { whisper: 12.5, quiet: 13.5, plain: 15.5, call: 15, shout: 14 };
/** Seconds that a line needs: to say it, and to read it. */
export function timing(text: string, voice: Voice = 'plain'): { seconds: number; spoken: number } {
  if (!text) return { seconds: 0, spoken: 0 };
  // Commas and dots are breaths
  const breaths = (text.match(/[,;:—]|\.\.\./g)?.length ?? 0) * 0.14 + (text.match(/[.!?](?=\s)/g)?.length ?? 0) * 0.28;
  const spoken = 0.25 + text.length / PACE[voice] + breaths;
  return { spoken, seconds: Math.max(spoken + 0.35, 1.25, 0.7 + text.length * 0.052) };
}

/** What Vael does, from plain words. */
export function readAnswer(does: string): Answer {
  const has = (words: RegExp) => words.test(does.toLowerCase());
  if (has(/roar|bellow/)) return 'roar';
  if (has(/turn\w* (\w+ )?(away|back)|looks? away|ignor/)) return 'turn_away';
  if (has(/huff|snort|growl|grumbl|snarl/)) return 'huff';
  if (has(/nuzzl|nudge|lean|push|rests?|against/)) return 'nuzzle';
  if (has(/lower|bow|lies? down|settle|crouch|flatten/)) return 'lower_head';
  if (has(/chirp|trill|purr|answers|calls?\b|croon/)) return 'chirp';
  if (has(/tilt|cock|curious|sniff/)) return 'tilt';
  if (has(/shak|shiver|ruffle/)) return 'shake';
  if (has(/step|closer|between|comes?\b|front/)) return 'step_in';
  if (has(/rise|stand|lift|raise|wing/)) return 'rise';
  return 'look';
}
/** Seconds that each of them takes. */
export const ANSWER_FOR: Readonly<Record<Answer, number>> = { look: 1.2, chirp: 1.3, huff: 1.4, turn_away: 1.9, lower_head: 1.7, tilt: 1.4, nuzzle: 2.2, shake: 1.3, step_in: 1.8, rise: 1.8, roar: 2.6 };

const NAMES = SPEAKERS.map((id) => [id, (copy.names as Record<string, string>)[id]!.split(' ').at(-1)!] as const);
/** Whom a line calls by name, set apart from the rest of it: "Kael, wait", "Easy, Vael!". Not "Vael loves a race". */
export function addressed(text: string): string | undefined {
  return NAMES.find(([, name]) => new RegExp(`(^|[,!?.—] *)${name}( of \\w+)?( *[,!?.—]|$)`).test(text))?.[0];
}

const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
/** What hands and heads do by themselves with a mood. */
const HABITS: Readonly<Record<Mood, readonly Gesture[]>> = {
  calm: ['none', 'nod', 'shrug', 'none'], warm: ['nod', 'hand_to_chest', 'none'], amused: ['shrug', 'shake_head', 'none'], awed: ['none', 'hand_to_chest'], proud: ['nod', 'hand_to_chest', 'none'],
  afraid: ['shake_head', 'none', 'hand_to_chest'], angry: ['point', 'shake_head', 'step_in'], grieving: ['lower_head', 'none', 'hand_to_chest'], strained: ['none', 'shake_head', 'none'],
};

/** How much of a directed mood shows. Whoever lowers their voice holds back. */
const FELT: Readonly<Record<Voice, number>> = { whisper: 0.7, quiet: 0.7, plain: 0.75, call: 0.85, shout: 1 };

/** Lines in which the face carries the story, at most two in a scene: head and shoulders of whoever speaks, unless a direction says otherwise. */
export const KEY: Readonly<Record<string, readonly string[]>> = {
  a1_hatch: ['03_kael', '06_kael'], a2_tithe: ['05_halvard', '10_kael'], a2_horn: ['03_kael', '04_halvard'],
};

/** Lines with all that is needed to play them. cast is who stands there; without it, whoever speaks does. */
export function stage(keys: readonly string[], cast?: ReadonlySet<string>, table?: Table, directed = directions as unknown as Directed): Cue[] {
  const all = keys.map((key) => {
    const dot = key.lastIndexOf('.'), scene = key.slice('dialogue.'.length, dot), id = key.slice(dot + 1), at = parseId(id);
    if (!at) throw new Error(`Not the key of a line: ${key}`);
    const raw = (table ?? { ...TALKS, ...Object.fromEntries(Object.entries(BARKS).map(([k, v]) => [`barks.${k}`, v])) })[scene]?.[id] ?? '';
    return { key, at, close: KEY[scene]?.includes(id) ?? false, text: PLACEHOLDER.test(raw) ? `[${key}]` : raw, how: (directed[scene]?.[id] ?? {}) as Direction };
  });
  const there = cast ?? new Set(all.map(({ at }) => at.who));
  const cues: Cue[] = [];
  /** How often the present speaker has been in the picture without a break. */
  let run = 0;
  all.forEach(({ key, at: { who, short }, close, text, how }, i) => {
    const last = cues.at(-1), after = all.slice(i + 1).find((n) => n.at.who !== who)?.at.who;
    const heard = [...cues].reverse().find((c) => c.who !== who && c.text)?.who;
    const named = addressed(text);
    const others = [...there].filter((name) => name !== who);
    const to = how.to ?? (named && named !== who && there.has(named) ? named : heard ?? after ?? others[0] ?? 'away');
    const answer = who === 'vael' ? readAnswer(how.does ?? '') : undefined;
    const quiet = /^(\.\.\.|easy|shh)/i.test(text), loud = (text.match(/!/g)?.length ?? 0) > 0;
    const voice = how.voice ?? (quiet ? 'quiet' : loud ? 'call' : 'plain');
    const felt = moodOf(text, who), mood = how.mood ?? felt.mood, strength = how.mood ? FELT[voice] : felt.strength;
    const { seconds, spoken } = timing(text, voice);
    const habits = HABITS[mood], habit = habits[hash(key) % habits.length]!;
    const gesture = how.gesture ?? (!text || who === 'vael' || habit === last?.gesture ? 'none' : habit);
    run = last?.who === who ? run + 1 : 0;

    // The picture: first where everybody is, then whoever speaks, over the shoulder of whoever listens, and closer the longer it goes on
    const people = there.size > 1, asks = text.endsWith('?');
    const hurts = (mood === 'angry' || mood === 'grieving') && there.has(to) && run > 0 && last?.on === who;
    let on = how.on ?? (close ? who : hurts || (run >= 2 && run % 3 === 2 && there.has(to)) ? to : who), shot = how.shot;
    if (shot === 'vael') on = 'vael';
    if (!shot) {
      if (on === 'vael') shot = 'vael';
      else if (on !== who) shot = 'close';
      else if (close) shot = 'face';
      else if (!i && people) shot = 'two';
      else if ((voice === 'whisper' || mood === 'afraid' || mood === 'grieving') && last?.shot !== 'face') shot = 'face';
      else if (run === 0 && there.has(to)) shot = 'over_shoulder';
      else shot = run === 1 || last?.shot === 'face' ? 'close' : 'face';
    }

    const overlap = !!how.overlap && (!last || !!last.text);
    // Somebody else takes a breath first; one who goes on talking hardly does; and a question hangs in the air
    const pause = overlap ? 0 : !last ? 0.5 : last.who === who ? 0.18 : last.text.endsWith('?') ? 0.55 : 0.34;
    // Whoever speaks of Vael makes one look at Vael
    const mentioned = named !== 'vael' && who !== 'vael' && to !== 'vael' && there.has('vael') && /\bVael\b|\b[Dd]ragon\b|\b[Bb]east\b/.test(text) && all[i + 1]?.at.who !== 'vael' && !cues.slice(-2).some((c) => c.answer);
    const reply = mentioned ? 'look' as const : asks && to === 'vael' && who !== 'vael' && there.has('vael') && all[i + 1]?.at.who !== 'vael' ? (['tilt', 'chirp', 'look'] as const)[hash(key) % 3]! : undefined;
    cues.push({
      key, id: short, who, text, seconds, spoken, to, mood, strength, voice, gesture, shot, opening: !how.shot && !close && !i, on, overlap, look: how.look ?? to,
      before: how.before ?? pause,
      // Whoever was asked gets the time to answer, even without words
      after: how.after ?? (answer ? ANSWER_FOR[answer] : reply ? ANSWER_FOR[reply] : text ? 0 : 1.2), answer: answer ?? reply,
    });
  });
  return cues;
}

/** Runs through cues: a silence, the line, a silence. Whoever stages the talk watches `cue` and `part`. */
export class Talk {
  private queue: Cue[] = [];
  cue?: Cue | undefined;
  part: 'before' | 'line' | 'after' = 'before';
  /** Seconds in this part. */
  t = 0;
  /** Counts up with every cue. */
  count = 0;

  /** Say these now. Whatever was left to say is out of date. The present line still ends, unless the first of these cuts it short. */
  play(cues: readonly Cue[]): void {
    this.queue = [...cues];
    if (!this.cue || this.part !== 'line' || cues[0]?.overlap) this.advance();
  }

  /** Say these after all that is still to be said. */
  add(cues: readonly Cue[]): void {
    this.queue.push(...cues);
    if (!this.cue) this.advance();
  }

  hush(): void {
    this.queue = [];
    this.cue = undefined;
  }

  /** The line that can be read and heard now. */
  get line(): Cue | undefined {
    return this.part === 'line' && this.cue?.text ? this.cue : undefined;
  }

  /** True while someone speaks or is about to. */
  get speaking(): boolean {
    return !!this.cue || this.queue.length > 0;
  }

  /** Lines still to be heard, with the present one. */
  get left(): number {
    return this.queue.length + (this.cue ? 1 : 0);
  }

  /** How loud the voice is now, 0 to 1. The mouth's shapes come from the letters, in characters/face.ts. */
  get loud(): number {
    const { line, t } = this;
    return line && t <= line.spoken ? { whisper: 0.4, quiet: 0.6, plain: 0.8, call: 0.95, shout: 1 }[line.voice] : 0;
  }

  /** The player has read enough. In the silence before a line it begins at once, so that no line is ever lost, nor what is done with it. */
  next(): void {
    if (!this.cue) return;
    if (this.part !== 'before') return this.advance(0.1);
    this.part = 'line';
    this.t = 0;
  }

  /** The player lets the scene run by: every line is seen for a moment, and nobody waits. Call it on every step. */
  skim(): void {
    if (this.part === 'before' || this.t > (this.part === 'line' ? 0.6 : 0.3)) this.next();
  }

  /** wait holds the talk where it is as soon as nobody is in the middle of a word, for somebody who has not finished doing something. */
  update(dt: number, wait = false): void {
    if (!this.cue) return;
    this.t += dt;
    for (;;) {
      const { cue, part } = this;
      if (!cue) return;
      const cuts = part === 'line' && this.queue[0]?.overlap;
      const long = part === 'before' ? cue.before : part === 'after' ? cue.after : cuts ? Math.min(cue.spoken * 0.86, cue.seconds) : cue.seconds;
      if (this.t < long || (wait && part === 'after')) return;
      this.t -= long;
      if (part === 'before') this.part = 'line';
      else if (part === 'line' && !cuts) this.part = 'after';
      else this.advance(this.queue[0]?.before, this.t);
    }
  }

  private advance(before?: number, t = 0): void {
    const cue = this.queue.shift();
    this.cue = cue && before !== undefined ? { ...cue, before: Math.min(before, cue.before) } : cue;
    this.part = 'before';
    this.t = t;
    if (cue) this.count++;
  }
}

/** Short calls in the air: never the same one twice running, not too often, and never over something that matters more. */
export class Barker {
  private readonly last = new Map<string, string>();
  private readonly rested = new Map<string, number>();
  private quiet = 0;

  constructor(private readonly table: Table = BARKS, private readonly random: () => number = Math.random) {}

  update(dt: number): void {
    this.quiet -= dt;
    for (const [about, left] of this.rested) this.rested.set(about, left - dt);
  }

  /** The line to call out about something that has just happened, or nothing. busy: somebody is speaking. */
  pick(about: string, busy: boolean): CopyKey | undefined {
    if (busy || this.quiet > 0 || (this.rested.get(about) ?? 0) > 0) return undefined;
    const all = Object.keys(this.table[about] ?? {}).filter((id) => this.table[about]![id]);
    const fresh = all.length > 1 ? all.filter((id) => id !== this.last.get(about)) : all;
    const id = fresh[Math.floor(this.random() * fresh.length)];
    if (!id) return undefined;
    this.last.set(about, id);
    this.quiet = 6;
    this.rested.set(about, 16);
    return `dialogue.barks.${about}.${id}` as CopyKey;
  }
}
