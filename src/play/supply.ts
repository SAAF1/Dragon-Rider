/** Something that the game needs sooner or later: models, or a part of the world. */
export interface Load<N extends string> {
  name: N;
  /** Roughly what it weighs, for the line that shows how far things have come. */
  megabytes: number;
  fetch(): Promise<unknown>;
}

/**
 * Fetches things one after another behind the running game, in the order in which the story will want them. Whoever cannot go on without
 * something calls need(), and that goes to the front.
 */
export class Supply<N extends string> {
  private readonly done = new Set<N>();
  private readonly waiting: Load<N>[];
  private readonly wanted: { names: readonly N[]; go: () => void; fail: (error: unknown) => void }[] = [];
  private running?: Load<N> | undefined;
  private started = false;

  constructor(private readonly loads: readonly Load<N>[]) {
    this.waiting = [...loads];
  }

  start(): void {
    this.started = true;
    this.next();
  }

  has(names: readonly N[]): boolean {
    return names.every((name) => this.done.has(name));
  }

  /** Resolves once all of these are there, and rejects if one of them cannot be fetched. Asking again tries again. */
  need(names: readonly N[]): Promise<void> {
    if (this.has(names)) return Promise.resolve();
    const first = names.flatMap((name) => this.waiting.filter((load) => load.name === name));
    this.waiting.splice(0, Infinity, ...first, ...this.waiting.filter((load) => !first.includes(load)));
    return new Promise((go, fail) => {
      this.wanted.push({ names, go, fail });
      this.start();
    });
  }

  /** How much of these is there, 0 to 1. part: how far the one that is under way has come. */
  share(names: readonly N[], part = 0): number {
    let all = 0, here = 0;
    for (const { name, megabytes } of this.loads) {
      if (!names.includes(name)) continue;
      all += megabytes;
      here += megabytes * (this.done.has(name) ? 1 : this.running?.name === name ? part : 0);
    }
    return all ? here / all : 1;
  }

  /** Called whenever another one begins. */
  begins?: () => void;

  private next(): void {
    if (this.running || !this.started) return;
    const load = this.running = this.waiting.shift();
    if (!load) return;
    this.begins?.();
    load.fetch().then(() => { this.done.add(load.name); }, (error: unknown) => {
      // Not again by itself: whoever needs it asks again
      this.waiting.push(load);
      this.started = false;
      for (const one of this.wanted.filter(({ names }) => names.includes(load.name))) {
        this.wanted.splice(this.wanted.indexOf(one), 1);
        one.fail(error);
      }
      if (this.wanted.length) this.started = true;
      else console.warn(`Could not fetch ${load.name}`, error);
    }).then(() => {
      this.running = undefined;
      for (const one of this.wanted.filter(({ names }) => this.has(names))) {
        this.wanted.splice(this.wanted.indexOf(one), 1);
        one.go();
      }
      this.next();
    }).catch(console.error);
  }
}

/** Everything that is not there when the title appears, in the order of the story. */
export type Goods = 'rock' | 'village' | 'cast' | 'egg' | 'lynx' | 'hatchling' | 'halvard' | 'rider' | 'wildlife' | 'court';

/** The first scene that cannot do without it. */
const FROM: readonly (readonly [scene: string, ...goods: Goods[]])[] = [
  ['a1_hum', 'rock', 'village', 'cast'], ['a1_nest', 'egg'], ['a1_defend', 'lynx'], ['a1_hatch', 'hatchling'], ['a2_tithe', 'halvard'], ['a2_first_flight', 'rider'], ['a3', 'wildlife', 'court'],
];
/** Scenes of the second act before Vael carries Kael, whose names do not follow the alphabet. */
const ON_FOOT = new Set(['a2_tithe', 'a2_first_catch', 'a2_growing', 'a2_lanterns']);
/** The order of the scenes of the first act. */
const ACT_ONE = ['a1_hum', 'a1_nest', 'a1_defend', 'a1_hatch'];

/** What has to be there before a scene can begin. */
export function neededFor(scene: string): Goods[] {
  const comes = (from: string) => {
    if (scene.slice(0, 2) !== from.slice(0, 2)) return scene.slice(0, 2) > from.slice(0, 2);
    if (from === 'a2_first_flight') return !ON_FOOT.has(scene);
    return from.startsWith('a1') ? ACT_ONE.indexOf(scene) >= ACT_ONE.indexOf(from) : true;
  };
  return FROM.flatMap(([from, ...goods]) => (comes(from) ? goods : []));
}
/** For free flight, and for looking at far places from the title. */
export const OPEN_SKY: readonly Goods[] = ['rock', 'village', 'rider', 'wildlife', 'court'];
