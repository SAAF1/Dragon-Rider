import type { CopyKey } from '../core/copy';

/**
 * Plays scenes one after another. A scene is a list of steps, and each step waits for something the player does.
 * Nothing here draws or knows about the game, so it can be tested with a make-believe world W.
 */
export interface Hint {
  /** May hold {key}, which becomes the keys. */
  text: CopyKey;
  /** Key codes, as in play/controls.ts. */
  keys: readonly string[];
  /** What nobody can do without: it is read before the next line is spoken. */
  first?: boolean;
}

export interface Step<W> {
  /** Lines spoken when the step begins. */
  say?: readonly CopyKey[];
  /** Which key to press now, and where to go. Asked in every frame. */
  hint?(w: W): Hint | undefined;
  goal?(w: W): { x: number; y: number; z: number } | undefined;
  /** What the step sets up. Runs again when the player restarts at this step. */
  enter?(w: W): void;
  update?(w: W, dt: number, seconds: number): void;
  /** The step is over when this is true. seconds counts from the start of the step. */
  until(w: W, seconds: number): boolean;
  /** Marks a checkpoint: puts everyone in place to begin at this step, both after a failure and when loading. */
  from?(w: W): void;
}

export interface Scene<W> {
  /** Name of the place and of the goal, shown in the corner. */
  place: CopyKey;
  objective: CopyKey;
  /** Where the story goes from here. A scene that is not built yet ends the story for now. */
  next: string;
  /** Puts everyone in place, and is the first checkpoint. */
  begin(w: W): void;
  /** Clears away what begin() and the steps brought in. */
  end?(w: W): void;
  /** True when the player must go back to the last checkpoint. */
  failed?(w: W): boolean;
  /** Runs in every step. */
  update?(w: W, dt: number): void;
  steps: readonly Step<W>[];
}

export type Phase = 'opening' | 'playing' | 'closing' | 'over';

export interface Host<W> {
  world: W;
  say(lines: readonly CopyKey[]): void;
  /** Forget lines that wait to be spoken. */
  hush(): void;
  /** A scene starts, so progress can be saved and shown. */
  started(id: string, scene: Scene<W>): void;
  /** A later checkpoint was reached. */
  checkpoint(): void;
  /** Whether a scene can begin, or still has models to fetch. The curtain stays down until then. */
  ready?(id: string): boolean;
  /** The last scene that exists has ended. next is where the story will go on. */
  finished(next: string): void;
}

const CLOSE = 0.6, OPEN = 0.8;

export class Runner<W> {
  phase: Phase = 'opening';
  /** 1 is a black picture, 0 a clear one. */
  curtain = 1;
  id: string;
  step = 0;
  seconds = 0;
  /** Failures in the current scene. */
  failures = 0;
  private marked = 0;
  private wanted: string;
  private after: () => void = () => undefined;

  constructor(private readonly scenes: Readonly<Record<string, Scene<W>>>, first: string, private readonly host: Host<W>) {
    this.id = this.wanted = first;
    this.open(first);
  }

  get scene(): Scene<W> {
    return this.scenes[this.id]!;
  }

  update(dt: number): void {
    if (this.phase === 'over') return;
    if (this.phase === 'closing') {
      this.curtain = Math.min(1, this.curtain + dt / CLOSE);
      if (this.curtain >= 1 && (this.host.ready?.(this.wanted) ?? true)) this.after();
      return;
    }
    this.curtain = Math.max(0, this.curtain - dt / OPEN);
    if (!this.curtain) this.phase = 'playing';
    const { host: { world }, scene } = this;
    this.seconds += dt;
    scene.update?.(world, dt);
    scene.steps[this.step]!.update?.(world, dt, this.seconds);
    if (scene.failed?.(world)) return this.retry(true);
    if (!scene.steps[this.step]!.until(world, this.seconds)) return;
    if (this.step + 1 < scene.steps.length) this.enter(this.step + 1);
    else {
      this.wanted = scene.next;
      this.close(() => this.leave());
    }
  }

  /** Back to the last checkpoint. */
  retry(failed = false): void {
    if (this.phase === 'closing' || this.phase === 'over') return;
    if (failed) this.failures++;
    this.close(() => {
      const { world } = this.host;
      const { from } = this.scene.steps[this.marked]!;
      if (this.marked && from) from(world);
      else this.scene.begin(world);
      this.reveal();
      this.enter(this.marked);
    });
  }

  /** Straight to a step of this scene, for tests and for looking at pictures. */
  jump(step: number): void {
    this.close(() => {
      const { world } = this.host;
      this.scene.begin(world);
      this.scene.steps.slice(0, step + 1).findLast((s) => s.from)?.from!(world);
      this.reveal();
      this.enter(step);
    });
  }

  private open(id: string): void {
    this.id = id;
    this.failures = this.marked = 0;
    this.scene.begin(this.host.world);
    this.host.started(id, this.scene);
    this.reveal();
    this.enter(0);
  }

  private leave(): void {
    const { next } = this.scene;
    this.scene.end?.(this.host.world);
    if (this.scenes[next]) return this.open(next);
    this.phase = 'over';
    this.host.finished(next);
  }

  private enter(step: number): void {
    const { host } = this, { steps } = this.scene;
    this.step = step;
    this.seconds = 0;
    if (steps[step]!.from && step > this.marked) {
      this.marked = step;
      host.checkpoint();
    }
    steps[step]!.enter?.(host.world);
    host.say(steps[step]!.say ?? []);
  }

  private close(after: () => void): void {
    this.phase = 'closing';
    this.after = after;
    this.host.hush();
  }

  private reveal(): void {
    this.phase = 'opening';
    this.curtain = 1;
  }
}
