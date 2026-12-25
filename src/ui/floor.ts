/**
 * Who has the floor: of all the words that want to be on the screen, one line at a time. Signs (marks, bars, chevrons) and numbers are not
 * words and may stay. Each display says in every frame what it would like to show, and shows it only while it holds the floor.
 *
 *   card      the title of an act, alone in a quiet opening
 *   brief     what a trial asks for, for a few seconds, before Soren goes on
 *   teach     a key that the player cannot do without, between two lines of a talk
 *   speech    what somebody says; nothing talks over it
 *   danger    two words of warning in a fight; warning is the same for flying. While something else is read, their chevrons have to do
 *   fight     how a fight goes: staggered, cleared
 *   drill     which key to press in a fight
 *   lesson    how to walk and look, until it has been done once
 *   mission   where to go now, for a moment
 *   prompt    which key to press
 *   news      a checkpoint, a warm wind; no news while people talk
 *   place     the name of a reach that one flies into
 */
export const ORDER = ['card', 'brief', 'teach', 'speech', 'danger', 'warning', 'fight', 'drill', 'lesson', 'mission', 'prompt', 'news', 'place'] as const;
export type Line = (typeof ORDER)[number];

/** Seconds of quiet between two lines, so that one has gone before the next one comes. */
const BREATH = 0.3;

export class Floor {
  private readonly wishes = new Set<Line>();
  private now: Line | undefined;
  private rest = 0;
  private readonly followers = new Map<Line, (lit: boolean, dt: number) => void>();

  /** Say in every frame whether there is something to show. Returns whether it may be seen now. */
  ask(line: Line, wanted: boolean): boolean {
    if (wanted) this.wishes.add(line);
    else this.wishes.delete(line);
    return this.has(line);
  }

  has(line: Line): boolean {
    return this.now === line && this.rest <= 0 && this.wishes.has(line);
  }

  /** For displays that are not called in every frame: they ask once, and are told in every frame whether they are seen. */
  follow(line: Line, call: (lit: boolean, dt: number) => void): void {
    this.followers.set(line, call);
  }

  /** Once per frame, by the display that is always there. Whatever matters more goes first, at once if need be. */
  settle(dt: number): void {
    this.rest = Math.max(0, this.rest - dt);
    const next = ORDER.find((line) => this.wishes.has(line));
    if (next !== this.now) {
      // After a silence there is nothing to wait for
      if (this.now && next) this.rest = next === 'danger' || next === 'warning' ? 0 : BREATH;
      this.now = next;
    }
    for (const [line, call] of this.followers) call(this.has(line), dt);
  }

  /** Whether somebody speaks or the mission is shown: then keys may stand beside it as a sign. */
  get talking(): boolean {
    return this.now === 'speech' || this.now === 'mission';
  }

  clear(): void {
    this.wishes.clear();
    this.followers.clear();
    this.now = undefined;
    this.rest = 0;
  }
}

/** There is one screen, so there is one floor. */
export const floor = new Floor();
