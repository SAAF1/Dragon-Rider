import type { Spot } from './ground';

/** What an animal is doing at one moment. Every value follows from the clock and where the dragon is. */
export interface Act {
  x: number;
  z: number;
  /** Radians about the vertical axis; 0 faces +z. */
  heading: number;
  mood: 'rest' | 'walk' | 'watch' | 'flee' | 'cover';
  /** Seconds since this mood began, or metres covered while moving. */
  progress: number;
  /** Metres in the whole run or walk, 0 when standing. */
  leg: number;
  /** 0..1: how far the change into this mood has come. */
  settled: number;
}

export interface Habits {
  /** Closed loop of places to stand. */
  route: readonly Spot[];
  /** Seconds spent at each place. */
  rest: number;
  /** Walking speed that matches the clip, in metres per second. */
  pace: number;
  /** Distances at which it stops to watch the dragon, and at which it runs. */
  watchAt: number;
  fleeAt: number;
  fleePace: number;
  /** Places to run to. It picks the one that is furthest from the dragon. */
  cover: readonly Spot[];
}

export interface Threat { x: number; y: number; z: number }

const TURN = 1.3;
const ease = (t: number) => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};
const facing = (from: Spot, to: Spot) => Math.atan2(to[0] - from[0], to[1] - from[1]);
const gap = (a: Spot, b: Spot) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The short way round from one heading to another. */
export function turnTowards(from: number, to: number, share: number): number {
  const d = to - from;
  return from + Math.atan2(Math.sin(d), Math.cos(d)) * ease(share);
}

/** Grazing or prowling round the route: a pure function of the clock. */
export function wander({ route, rest, pace }: Habits, clock: number): Act {
  const legs = route.map((from, i) => ({ from, to: route[(i + 1) % route.length]!, before: route[(i + route.length - 1) % route.length]! }));
  const lap = legs.reduce((sum, { from, to }) => sum + rest + gap(from, to) / pace, 0);
  let t = ((clock % lap) + lap) % lap;
  for (const { from, to, before } of legs) {
    const heading = facing(from, to);
    if (t < rest) {
      // The turn towards the next place happens at the end of the rest.
      return { x: from[0], z: from[1], heading: turnTowards(facing(before, from), heading, (t - (rest - TURN)) / TURN), mood: 'rest', progress: t, leg: 0, settled: ease(t / 0.4) };
    }
    t -= rest;
    const time = gap(from, to) / pace;
    if (t < time) {
      const s = t / time;
      return { x: from[0] + (to[0] - from[0]) * s, z: from[1] + (to[1] - from[1]) * s, heading, mood: 'walk', progress: t * pace, leg: gap(from, to), settled: ease(t / 0.4) };
    }
    t -= time;
  }
  return { x: route[0]![0], z: route[0]![1], heading: 0, mood: 'rest', progress: 0, leg: 0, settled: 1 };
}

/**
 * Carries an animal between wandering and reacting. It only remembers when and where its mood last changed, so a frame
 * drawn on its own is the same every time: a dragon that is near in the first frame counts as having been there all along.
 */
export class Instinct {
  private mood: 'calm' | 'watch' | 'flee' | 'return' = 'calm';
  private since = 0;
  /** Seconds of wandering missed while something else was going on. */
  private missed = 0;
  private clock = 0;
  private from: Act;
  private goal: Spot = [0, 0];
  private last = -Infinity;

  constructor(private readonly habits: Habits) {
    this.from = wander(habits, 0);
  }

  act(time: number, dragon: Threat | null, height = 0): Act {
    const { habits } = this;
    const first = this.last === -Infinity || time < this.last;
    if (first) Object.assign(this, { mood: 'calm', missed: 0, clock: 0 });
    this.last = time;
    let now = this.current(time, dragon);
    const range = dragon ? Math.hypot(dragon.x - now.x, dragon.y - height, dragon.z - now.z) : Infinity;
    const change = (mood: Instinct['mood']) => {
      this.from = now;
      this.mood = mood;
      this.since = first ? time - 60 : time;
      now = this.current(time, dragon);
    };
    const away = (s: Spot) => (dragon ? Math.hypot(s[0] - dragon.x, s[1] - dragon.z) : 0);
    const best = [...habits.cover].sort((a, b) => away(b) - away(a))[0]!;
    // Once in cover it only runs again if the dragon comes right up and there is somewhere better.
    const cornered = this.mood === 'flee' && range < habits.fleeAt * 0.6 && best !== this.goal && this.arrived(time, habits.fleePace);
    if (range < habits.fleeAt && (this.mood !== 'flee' || cornered)) {
      this.goal = best;
      change('flee');
    } else if (this.mood === 'calm' && range < habits.watchAt) change('watch');
    // Leaving needs more room than arriving, or it would flicker at the edge.
    else if (this.mood === 'watch' && range > habits.watchAt * 1.25) {
      this.missed += time - this.since;
      change('calm');
    } else if (this.mood === 'flee' && range > habits.watchAt * 1.25 && this.arrived(time, habits.fleePace)) {
      this.goal = this.resting();
      change('return');
    } else if (this.mood === 'return' && this.arrived(time, habits.pace)) {
      // Pick the wandering up where it was left.
      this.missed = time - this.clock;
      change('calm');
    }
    return now;
  }

  private resting(): Spot {
    const { x, z } = wander(this.habits, this.clock);
    return [x, z];
  }

  private travel(time: number, pace: number): { act: Act; done: boolean; left: number } {
    const start: Spot = [this.from.x, this.from.z];
    const length = gap(start, this.goal);
    const elapsed = time - this.since;
    const along = Math.min(Math.max(elapsed - 0.35, 0) * pace, length);
    const s = length ? along / length : 1;
    const heading = length > 0.05 ? facing(start, this.goal) : this.from.heading;
    return {
      act: {
        x: start[0] + (this.goal[0] - start[0]) * s, z: start[1] + (this.goal[1] - start[1]) * s,
        heading: turnTowards(this.from.heading, heading, elapsed / 0.45), mood: 'walk', progress: along, leg: length, settled: ease(elapsed / 0.3),
      },
      done: along >= length, left: elapsed - 0.35 - length / pace,
    };
  }

  private arrived(time: number, pace: number): boolean {
    return this.travel(time, pace).done;
  }

  private current(time: number, dragon: Threat | null): Act {
    const { habits } = this;
    if (this.mood === 'calm') {
      this.clock = time - this.missed;
      return wander(habits, this.clock);
    }
    const look = (x: number, z: number, otherwise: number) => (dragon ? Math.atan2(dragon.x - x, dragon.z - z) : otherwise);
    if (this.mood === 'watch') {
      const { x, z, heading } = this.from;
      const t = time - this.since;
      return { x, z, heading: turnTowards(heading, look(x, z, heading), t / 1.1), mood: 'watch', progress: t, leg: 0, settled: ease(t / 0.4) };
    }
    if (this.mood === 'return') return this.travel(time, habits.pace).act;
    const { act, done, left } = this.travel(time, habits.fleePace);
    if (!done) return { ...act, mood: 'flee' };
    return { ...act, heading: turnTowards(act.heading, look(act.x, act.z, act.heading), left / 1.0), mood: 'cover', progress: left, leg: 0, settled: ease(left / 0.35) };
  }
}
