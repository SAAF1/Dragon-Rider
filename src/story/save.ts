import { PIECES, PRICES, type Piece } from '../play/gear';
import type { Medal, TrialId } from '../play/trials';
import { TRIALS } from '../play/trials';

/** Where the player is in the story, and what they have won. scene may name one that is not built yet. */
export interface Progress {
  scene: string;
  /** The best medal and time on each course. */
  medals?: Partial<Record<TrialId, Medal>>;
  best?: Partial<Record<TrialId, number>>;
  gear?: readonly Piece[];
}

const KEY = 'dragonsky.story';

/** undefined: no save. null: a save that cannot be read. */
export function parseProgress(raw: string | null): Progress | null | undefined {
  if (raw === null) return undefined;
  try {
    const { scene, medals, best, gear } = JSON.parse(raw) as Partial<Progress>;
    if (typeof scene !== 'string' || !/^a\d_\w+$/.test(scene)) return null;
    const out: Progress = { scene };
    // What cannot be right is left out
    const kept = <T>(from: Partial<Record<TrialId, T>> | undefined, fits: (v: T) => boolean) =>
      Object.fromEntries(TRIALS.flatMap((id) => { const v = from?.[id]; return v !== undefined && fits(v) ? [[id, v]] : []; })) as Partial<Record<TrialId, T>>;
    if (medals) out.medals = kept(medals, (m) => m === 1 || m === 2 || m === 3);
    if (best) out.best = kept(best, (t) => Number.isFinite(t) && t > 0);
    if (Array.isArray(gear)) out.gear = PIECES.filter((p) => gear.includes(p));
    return out;
  } catch {
    return null;
  }
}

export function loadProgress(): Progress | null | undefined {
  try {
    return parseProgress(localStorage.getItem(KEY));
  } catch {
    return undefined; // Storage can be blocked in private windows.
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Storage blocked: the story lasts for this visit only.
  }
}

/** Wind-Marks won on the courses and not yet spent. */
export function marksOf({ medals = {}, gear = [] }: Omit<Progress, 'scene'>): number {
  return TRIALS.reduce((sum, id) => sum + (medals[id] ?? 0), 0) - gear.reduce((sum, p) => sum + PRICES[p], 0);
}

/** What the player has won, for scenes, for the armory's screen and for free flight. Every change is saved at once. */
export class Winnings {
  private now: Omit<Progress, 'scene'> = {};

  constructor(private scene: string, saved: Progress | null | undefined = loadProgress()) {
    if (saved) this.now = { ...(saved.medals && { medals: saved.medals }), ...(saved.best && { best: saved.best }), ...(saved.gear && { gear: saved.gear }) };
  }

  private save(): void {
    saveProgress({ scene: this.scene, ...this.now });
  }

  /** The story has come to a scene. A new game forgets what was won. */
  reach(scene: string, afresh = false): void {
    this.scene = scene;
    if (afresh) this.now = {};
    this.save();
  }

  get marks(): number { return marksOf(this.now); }
  get gear(): readonly Piece[] { return this.now.gear ?? []; }
  medal(id: TrialId): Medal { return this.now.medals?.[id] ?? 0; }
  best(id: TrialId): number | undefined { return this.now.best?.[id]; }
  has(piece: Piece): boolean { return this.gear.includes(piece); }
  /** Whether a piece can be bought now. */
  affords(piece: Piece): boolean { return !this.has(piece) && this.marks >= PRICES[piece]; }

  /** Write down a run. Returns how many new Wind-Marks it brings, and whether it is the best time so far. */
  win(id: TrialId, medal: Medal, time: number): { marks: number; best: boolean } {
    const before = this.medal(id), old = this.best(id), best = old === undefined || time < old;
    this.now = { ...this.now, medals: { ...this.now.medals, [id]: Math.max(before, medal) as Medal }, best: { ...this.now.best, ...(best && { [id]: Math.round(time * 100) / 100 }) } };
    this.save();
    return { marks: Math.max(medal - before, 0), best: best && old !== undefined };
  }

  /** Pay for a piece and own it. False without enough marks. */
  buy(piece: Piece): boolean {
    if (!this.affords(piece)) return false;
    this.now = { ...this.now, gear: PIECES.filter((p) => p === piece || this.has(p)) };
    this.save();
    return true;
  }
}
