import { Group, Object3D, Vector3, type BufferAttribute } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { HAIR, SCARF, Windblown } from '../src/characters/windblown';
import { FINE } from '../src/world/assets';

/** Hair or scarf on a head that flies along +z, after a while in the wind. */
function blown(loose: typeof HAIR, air: Vector3, seconds = 2, moving = 0) {
  const body = new Group(), head = new Object3D();
  head.position.set(0, 1.5, 0);
  body.add(head);
  body.position.set(4000, 900, -7000);
  const part = new Windblown(body, head, loose);
  for (let t = 0; t < seconds; t += 1 / 60) {
    body.position.z += moving / 60;
    part.update(1 / 60, air, []);
  }
  const at = part.object.geometry.attributes.position as BufferAttribute;
  return Array.from({ length: (at.count / loose.ribbons) * (FINE.reach > 1 ? loose.ribbons : loose.plain) }, // what is drawn
    (_, i) => new Vector3().fromBufferAttribute(at, i));
}
const middle = (points: Vector3[]) => points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);

describe('loose hair and scarf', () => {
  it('shows more hair where the player wants the finest picture, and all of it blows', () => {
    FINE.reach = 2.6;
    try {
      const all = blown(HAIR, new Vector3(0, 0, -40));
      expect(all.length).toBe(HAIR.ribbons * 16);
      expect(all.every((p) => p.z < -0.05)).toBe(true);
    } finally { FINE.reach = 1; }
  });
  it.each([['hair', HAIR], ['scarf', SCARF]] as const)('%s hangs in still air and streams back in the wind of flight', (_, loose) => {
    const [still, fast] = [middle(blown(loose, new Vector3())), middle(blown(loose, new Vector3(0, 0, -30), 2, 30))];
    expect(fast.z).toBeLessThan(still.z - loose.length * 0.1);
    expect(fast.y).toBeGreaterThan(still.y + loose.length * 0.1);
  });
  it('never stretches or flies off, however hard the wind or long the pause', () => {
    for (const p of blown(HAIR, new Vector3(20, 5, -70), 3, 70)) expect(p.distanceTo(new Vector3(0, 1.51, -0.08))).toBeLessThan(HAIR.length + 0.15);
  });
  it('stays out of the body', () => {
    const body = new Group(), head = new Object3D(), ball = { a: new Vector3(0, 1.3, -0.2), b: new Vector3(0, 1.3, -0.2), radius: 0.15 };
    body.add(head);
    const part = new Windblown(body, head, SCARF);
    for (let i = 0; i < 120; i++) part.update(1 / 60, new Vector3(), [ball]);
    const at = part.object.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < at.count; i++) expect(new Vector3().fromBufferAttribute(at, i).distanceTo(ball.a)).toBeGreaterThan(0.10);
  });
  it.each([['from behind', new Vector3(0, 0, 6)], ['from the side', new Vector3(5, 0, 2)], ['hard from behind', new Vector3(0, 0, 25)]])('goes round the neck and not through it in a wind %s', (_, air) => {
    const neck = { a: new Vector3(0, 1.38, -0.02), b: new Vector3(0, 1.52, 0), radius: 0.066 };
    const body = new Group(), head = new Object3D();
    head.position.set(0, 1.5, 0);
    body.add(head);
    const part = new Windblown(body, head, HAIR), at = part.object.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < 240; i++) part.update(1 / 60, air, [neck]);
    for (let i = 0; i < HAIR.plain * 16; i++) {
      const p = new Vector3().fromBufferAttribute(at, i);
      if (p.y < 1.52 && p.y > 1.38) expect(Math.hypot(p.x, p.z + 0.01)).toBeGreaterThan(0.045);
    }
  });
  it('hangs down in a breeze instead of standing off like wire', () => {
    const roots = 1.517, tips = blown(HAIR, new Vector3(0, 0, -1.4), 4).filter((_, i) => i % 16 > 13);
    expect(middle(tips).y).toBeLessThan(roots - HAIR.length * 0.45);
  });
});
