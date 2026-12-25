import { Euler, MathUtils, Quaternion, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Footing, LEG_BONES, type Lying } from '../src/dragon/footing';
import type { Turns } from '../src/dragon/flight';

/** Vael's joints as measured on the model, for the left side. */
const JOINTS: Record<string, [number, number, number]> = {
  leg_front: [0.25, 1.231, 0.476], leg_front_lower: [0.402, 0.836, 0.263], leg_front_foot: [0.45, 0.21, 0.485],
  leg_rear: [0.264, 1.175, -0.716], leg_rear_lower: [0.489, 0.657, -0.614], leg_rear_hock: [0.499, 0.421, -0.962], leg_rear_foot: [0.509, 0.134, -0.879],
};
const joint = (name: string) => { const [x, y, z] = JOINTS[name.slice(0, -2)]!; return new Vector3(name.endsWith('L') ? x : -x, y, z); };
const LYING: Lying = { front: [44, -86, 42], rear: [-40, 76, -48, 12], drop: 0.65 };
const turned = (d: readonly number[] | undefined) => new Quaternion().setFromEuler(new Euler(...((d ?? [0, 0, 0]).map(MathUtils.degToRad) as [number, number, number]), 'YXZ'));

/** Walks a body along and gives the place of every ankle in the world, worked out from the turns alone, as the model would show it. */
function walk(path: (t: number) => { x: number; z: number; heading: number; down?: number }, seconds: number, each: (t: number, ankles: Vector3[], feet: Footing['feet'], tail: number[]) => void, size = 1) {
  const footing = new Footing(), turns: Turns = {}, dt = 1 / 60;
  footing.measure(joint);
  for (let t = 0; t < seconds; t += dt) {
    const { x, z, heading, down = 0 } = path(t);
    for (let i = 1; i <= 8; i++) turns[`tail_0${i}`] = [0, 0, 0];
    footing.update(dt, { x, z, heading, size, step: 1.5 * size, down, air: false }, LYING, turns);
    const { left, drop, pitch, roll } = footing.body, body = turned([0, MathUtils.radToDeg(heading), 0]).multiply(turned([pitch, 0, roll]));
    const ankles = LEG_BONES.map((names) => {
      const at = joint(names[0]!), way = new Quaternion();
      names.slice(1).forEach((name, i) => { way.multiply(turned(turns[names[i]!])); at.add(joint(name).sub(joint(names[i]!)).applyQuaternion(way)); });
      return at.applyQuaternion(body).multiplyScalar(size).add(new Vector3(x + left * Math.cos(heading), -drop, z - left * Math.sin(heading)));
    });
    each(t, ankles, footing.feet, Array.from({ length: 8 }, (_, i) => turns[`tail_0${i + 1}`]![1]));
  }
}

describe('the feet of a dragon on the ground', () => {
  const still = (path: Parameters<typeof walk>[0], seconds: number, size = 1) => {
    const down = new Map<number, Vector3>(), steps = [0, 0, 0, 0];
    let slid = 0;
    walk(path, seconds, (_, ankles, feet) => ankles.forEach((ankle, i) => {
      if (feet[i]!.swing >= 0) { if (down.delete(i)) steps[i]!++; return; }
      const was = down.get(i);
      if (was) slid = Math.max(slid, was.distanceTo(ankle)); else down.set(i, ankle.clone());
    }), size);
    return { slid: slid / size, steps };
  };
  it('stay where they were put down while it walks', () => {
    const { slid, steps } = still((t) => ({ x: 0, z: t < 0.625 ? 1.6 * t * t : 0.625 + (t - 0.625) * 2, heading: 0 }), 5);
    expect(slid).toBeLessThan(0.03);
    expect(Math.min(...steps)).toBeGreaterThan(3);
  });
  it('and while it turns on the spot, which it does in steps', () => {
    const { slid, steps } = still((t) => ({ x: 0, z: 0, heading: MathUtils.smoothstep(t, 0, 2.2) * 2.4 }), 4);
    expect(slid).toBeLessThan(0.03);
    expect(Math.min(...steps)).toBeGreaterThan(1);
  });
  it('come back under it once it stands', () => {
    walk((t) => ({ x: 0, z: Math.min(t * 2, 4), heading: 0 }), 6, (t, ankles) => {
      if (t < 5.9) return;
      ankles.forEach((ankle, i) => { const rest = joint(LEG_BONES[i]!.at(-1)!); expect(Math.hypot(ankle.x - rest.x, ankle.z - 4 - rest.z)).toBeLessThan(0.16); });
    });
  });
  it('never more than two are off the ground', () => {
    walk((t) => ({ x: 0, z: t * 2, heading: 0 }), 4, (_, __, feet) => expect(feet.filter((f) => f.swing >= 0).length).toBeLessThanOrEqual(2));
  });
  it('do not jump, whatever it does', () => {
    let last: Vector3[] | undefined, most = 0;
    walk((t) => ({ x: 0, z: 4 * MathUtils.smoothstep(t, 0, 2.6), heading: Math.max(0, Math.min(t - 2, 1)) * 1.4, down: MathUtils.clamp((t - 4) * 1.2, 0, 1) }), 6, (_, ankles) => {
      ankles.forEach((a, i) => { if (last) most = Math.max(most, a.distanceTo(last[i]!)); });
      last = ankles;
    });
    expect(most).toBeLessThan(0.17); // a foot in the air is three times as fast as the body
  });
});

describe('the tail of a dragon on the ground', () => {
  it('follows a turn late, and the tip last', () => {
    const peaks = [0, 0], at = [0, 0];
    walk((t) => ({ x: 0, z: 0, heading: MathUtils.smoothstep(t, 0, 1) * 1.5 }), 4, (t, _, __, tail) => [tail[0]!, tail[6]!].forEach((turn, i) => { if (Math.abs(turn) > peaks[i]!) { peaks[i] = Math.abs(turn); at[i] = t; } }));
    expect(peaks[0]).toBeGreaterThan(2);
    expect(at[1]).toBeGreaterThan(at[0]! + 0.1);
  });
});
