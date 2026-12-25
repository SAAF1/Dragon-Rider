import { Group, Object3D, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Feet, limbTo } from '../src/characters/feet';
import type { Collider } from '../src/physics/collider';

/** Hips and two legs, knees a little bent forwards. */
function legs() {
  const body = new Group(), add = (name: string, to: Object3D, x: number, y: number, z: number) => { const o = new Object3D(); o.name = name; o.position.set(x, y, z); to.add(o); return o; };
  const hips = add('hips', body, 0, 0.95, 0);
  for (const [s, x] of [['L', 0.1], ['R', -0.1]] as const) add(`toe_${s}`, add(`foot_${s}`, add(`shin_${s}`, add(`thigh_${s}`, hips, x, 0, 0), 0, -0.43, 0.08), 0, -0.42, -0.08), 0, -0.06, 0.14);
  body.updateMatrixWorld(true);
  return { body, hips };
}
/** The world as a height for each place, found the way Collider.sweep() finds it. */
const ground = (height: (x: number, z: number) => number) => ({
  sweep: (a: { x: number; y: number; z: number }, b: { y: number }, r: number) => Math.min((a.y - height(a.x, a.z) - r - 0.02) / (a.y - b.y), 1),
}) as unknown as Collider;
const at = (body: Object3D, name: string) => body.getObjectByName(name)!.getWorldPosition(new Vector3());

describe('feet', () => {
  it('bend a leg to a place without stretching it, and keep the way the foot points', () => {
    const { body } = legs(), get = (n: string) => body.getObjectByName(n)!, goal = new Vector3(0.12, 0.25, 0.1);
    limbTo(get('thigh_L'), get('shin_L'), get('foot_L'), goal);
    expect(at(body, 'foot_L').distanceTo(goal)).toBeLessThan(1e-3);
    expect(at(body, 'shin_L').distanceTo(at(body, 'thigh_L'))).toBeCloseTo(Math.hypot(0.43, 0.08), 5);
    expect(at(body, 'toe_L').sub(at(body, 'foot_L')).distanceTo(new Vector3(0, -0.06, 0.14))).toBeLessThan(1e-5);
  });
  it('stand on two steps of a stair at once, with the body lowered to the lower one', () => {
    const { body, hips } = legs(), before = [at(body, 'foot_L').y, at(body, 'foot_R').y] as const, height = hips.position.y;
    const feet = new Feet(body, hips, ground((x) => (x > 0 ? 0 : -0.18)));
    for (let i = 0; i < 120; i++) { feet.lift(); for (const name of ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) body.getObjectByName(name)!.quaternion.identity(); feet.update(1 / 60, true); }
    expect(at(body, 'foot_L').y).toBeCloseTo(before[0], 2);
    expect(at(body, 'foot_R').y).toBeCloseTo(before[1] - 0.18, 2);
    expect(hips.position.y).toBeCloseTo(height - 0.18, 2);
    feet.lift();
    expect(hips.position.y).toBeCloseTo(height, 5);
  });
  it('leave a level floor alone', () => {
    const { body, hips } = legs(), feet = new Feet(body, hips, ground(() => 0));
    feet.update(1 / 60, true);
    expect(at(body, 'foot_L').y).toBeCloseTo(0.1, 5);
  });
});
