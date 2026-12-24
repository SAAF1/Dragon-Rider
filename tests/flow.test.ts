import { describe, expect, it } from 'vitest';
import { MOVES, Rehearsal } from '../pipeline/capture/rehearsal';
import { FlyingBody } from '../src/dragon/flight';

const NAMES = Object.keys(MOVES);
const FPS = 60;
type Frame = Record<string, readonly number[]>;

/** Every joint, and the whole body, in degrees for each picture while the dragon goes from one move to the next. */
function play(first: string, second: string, after = 1.4): { frames: Frame[]; change: number } {
  const flight = new Rehearsal(), body = new FlyingBody(), frames: Frame[] = [];
  const degrees = 180 / Math.PI;
  const watch = (seconds: number) => {
    for (let i = 0; i < seconds * FPS; i++) {
      flight.step();
      const { state: s } = flight, turns = body.update(flight.motion, 1 / FPS), { x, y, z } = body.lean;
      const frame: Record<string, readonly number[]> = { body: [s.pitch * degrees + x, s.heading * degrees + y, s.bank * degrees + z] };
      for (const [name, turn] of Object.entries(turns)) frame[name] = [...turn];
      frames.push(frame);
    }
  };
  watch(0.5);
  flight.cue(MOVES[first]!, body);
  // Moves that end by themselves are cut off in the middle, so the second always interrupts the first
  watch(MOVES[first]!.act || MOVES[first]!.blow ? 0.4 : 1.1);
  const change = frames.length;
  flight.cue(MOVES[second]!, body);
  watch(after);
  return { frames, change };
}

/** The hardest jerk: how much any joint's speed changes from one picture to the next, in degrees per second. */
function hardest({ frames, change }: ReturnType<typeof play>): [jerk: number, where: string] {
  let worst: [number, string] = [0, ''];
  for (let i = Math.max(change - 2, 2); i < frames.length; i++) {
    for (const [name, now] of Object.entries(frames[i]!)) {
      const [last, older] = [frames[i - 1]![name]!, frames[i - 2]![name]!];
      const jerk = Math.hypot(...now.map((v, c) => v - 2 * last[c]! + older[c]!)) * FPS;
      if (jerk > worst[0]) worst = [jerk, `${name}, ${((i - change) / FPS).toFixed(2)} s in`];
    }
  }
  return worst;
}

describe('one move into the next', () => {
  // Before the body moved on springs, folding for a dive took the wrist from rest to 447 degrees a second in one picture
  it.each(NAMES)('flows from %s into every other move without a jerk', (first) => {
    for (const second of NAMES) {
      const [jerk, where] = hardest(play(first, second));
      // Only a blow may be sudden, and even then the body bends instead of snapping
      expect(jerk, `${first} into ${second}: ${where}`).toBeLessThan(MOVES[second]!.blow ? 260 : 170);
    }
  });

  it('comes back to level, calm flight after anything', () => {
    for (const name of NAMES) {
      if (MOVES[name]!.wish && !MOVES[name]!.act) continue;
      const { frames } = play('glide', name, 6);
      const [end, plain] = [frames.at(-1)!, play('glide', 'glide', 6).frames.at(-1)!];
      expect(Math.abs(end.body![2]!), `${name}: bank`).toBeLessThan(3);
      for (const bone of ['neck_02', 'head', 'jaw']) end[bone]!.forEach((v, i) => expect(Math.abs(v - plain[bone]![i]!), `${name}: ${bone}`).toBeLessThan(4));
      // The wind holds the legs back, and a blow from behind leaves 8 m/s more of it
      end.leg_front_L!.forEach((v, i) => expect(Math.abs(v - plain.leg_front_L![i]!), `${name}: leg_front_L`).toBeLessThan(7));
    }
  });

  it('looks where it is going before the body rolls', () => {
    const { frames, change } = play('glide', 'bank right');
    const reaches = (name: string, axis: number, share: number) => {
      const [from, to] = [frames[change]![name]![axis]!, frames.at(-1)![name]![axis]!];
      return frames.slice(change).findIndex((f) => (f[name]![axis]! - from) / (to - from) > share);
    };
    expect(reaches('head', 1, 0.3)).toBeLessThan(reaches('body', 2, 0.3));
    expect(reaches('body', 2, 0.3)).toBeLessThan(reaches('tail_08', 1, 0.3));
  });

  it('folds from the hand inwards and opens from the shoulder outwards', () => {
    const halfway = (first: string, second: string, bone: string) => {
      const { frames, change } = play(first, second);
      const y = (f: Frame) => f[bone]![1]!, [from, to] = [y(frames[change]!), y(frames.at(-1)!)];
      return frames.slice(change).findIndex((f) => (y(f) - from) / (to - from) > 0.5);
    };
    expect(halfway('glide', 'dive', 'wing_wrist_L')).toBeLessThan(halfway('glide', 'dive', 'wing_shoulder_L'));
    expect(halfway('dive', 'pull up', 'wing_shoulder_L')).toBeLessThan(halfway('dive', 'pull up', 'wing_wrist_L'));
  });

  it('is shaken on the side that was struck, the same from either side', () => {
    const [left, right] = ['hit from left', 'hit from right'].map((name) => play('glide', name));
    const at = left!.change + 10;
    const wrist = (run: typeof left, side: string) => Math.abs(run!.frames[at]![`wing_wrist_${side}`]![1]!);
    expect(wrist(left, 'L')).toBeGreaterThan(wrist(left, 'R') + 25);
    expect(wrist(right, 'R')).toBeCloseTo(wrist(left, 'L'), 0);
    // The head stays behind as the body is thrown, so it bends towards the blow: right is a negative turn
    expect(right!.frames[at]!.neck_02![1]!).toBeLessThan(-4);
    expect(left!.frames[at]!.neck_02![1]!).toBeGreaterThan(4);
  });
});
