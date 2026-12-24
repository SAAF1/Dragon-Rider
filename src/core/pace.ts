/** Shares of the full resolution that the game may draw at, and never fewer pixels than this per point of the screen. */
const STEPS = [1, 0.88, 0.77, 0.67, 0.58, 0.5] as const, LEAST = 0.6;
/** Pictures that are judged together, and rounds of plenty before it dares to draw finer again. */
const ROUND = 36, PLENTY = 8;
/** Milliseconds until a resolution that was too much is tried again. */
const FORGET = 90_000;

/**
 * Keeps the game quick under the hand: when pictures come too slowly it draws fewer pixels, and more again when there is room. Steps are few and
 * far between, because each one makes the renderer build its pictures anew.
 */
export class Pace {
  /** Milliseconds per picture: slower than heavy feels heavy in the hand, and faster than light leaves room to spare. */
  aim = { heavy: 24, light: 17.6 };
  private step = 0;
  private readonly times: number[] = [];
  private plenty = 0;
  private spoilt = { step: -1, at: 0 };
  /** Milliseconds per picture in the last round: the middle one, so that a single hitch does not count. */
  typical = 0;

  /** Pixels per point of the screen, of at most cap. */
  ratio(cap: number): number {
    return Math.max(cap * STEPS[this.step]!, Math.min(LEAST, cap));
  }

  /** Begin again, for example when the player has chosen another quality. */
  reset(): void {
    this.step = this.times.length = this.plenty = 0;
    this.spoilt.step = -1;
  }

  /** A picture took this long. True when the resolution should change. now: milliseconds. */
  note(took: number, now: number, cap: number): boolean {
    // Loading, or another tab
    if (took > 300 || took <= 0) {
      this.times.length = 0;
      return false;
    }
    this.times.push(took);
    if (this.times.length < ROUND) return false;
    const typical = this.typical = this.times.sort((a, b) => a - b)[ROUND >> 1]!, before = this.ratio(cap), from = this.step;
    this.times.length = 0;
    this.plenty = typical < this.aim.light ? this.plenty + 1 : 0;
    if (typical > this.aim.heavy && this.step < STEPS.length - 1) {
      this.spoilt = { step: this.step, at: now };
      // Far too slow: two at once
      this.step = Math.min(this.step + (typical > this.aim.heavy * 1.6 ? 2 : 1), STEPS.length - 1);
    } else if (this.plenty >= PLENTY && this.step > 0 && (this.step - 1 > this.spoilt.step || now - this.spoilt.at > FORGET)) {
      this.step--;
      this.plenty = 0;
    }
    return this.step !== from && this.ratio(cap) !== before;
  }
}
