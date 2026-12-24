import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import type { Pool } from '../src/effects/pool';
import { FallSpray, SPRAY_SEEN } from '../src/effects/spray';
import { fallCourse } from '../src/world/fallCourse';

const cliff = (width: number, foot = 0) => fallCourse([new THREE.Vector3(-20, 300, 0), new THREE.Vector3(-1, 300, 0), new THREE.Vector3(0, 299, 0), new THREE.Vector3(0.5, 200, 0), new THREE.Vector3(1, 100, 0), new THREE.Vector3(1.5, foot, 0)], width);

/** Counts what is thrown up instead of drawing it. */
function counted() {
  const puffs: THREE.Vector3[] = [], drops: THREE.Vector3[] = [];
  const pool = { share: 1, puff: (at: THREE.Vector3) => puffs.push(at.clone()), drops: (at: THREE.Vector3) => drops.push(at.clone()) } as unknown as Pool;
  return { pool, puffs, drops };
}

describe('the spray of a waterfall', () => {
  it('is as much at 120 pictures a second as at 20', () => {
    const [few, many] = [20, 120].map((fps) => {
      const { pool, puffs, drops } = counted(), spray = new FallSpray(), fall = [cliff(12)];
      for (let i = 0; i < 20 * fps; i++) spray.update(pool, fall, { x: 40, y: 20, z: 0 }, 1 / fps);
      return puffs.length + drops.length;
    });
    expect(few).toBeGreaterThan(400);
    expect(Math.abs(many! / few! - 1)).toBeLessThan(0.12);
  });

  it('is there at once for whoever is suddenly beside a fall, and not at all far away', () => {
    const near = counted(), far = counted();
    new FallSpray().update(near.pool, [cliff(12)], { x: 40, y: 20, z: 0 }, 0.016);
    new FallSpray().update(far.pool, [cliff(12)], { x: SPRAY_SEEN + 20, y: 20, z: 0 }, 0.016);
    expect(near.puffs.length).toBeGreaterThan(20);
    expect(far.puffs.length + far.drops.length).toBe(0);
  });

  it('is thrown up where the eye is, before a fall as broad as a village', () => {
    const { pool, puffs, drops } = counted();
    new FallSpray().update(pool, [cliff(80)], { x: 30, y: 60, z: 25 }, 0.016);
    const all = [...puffs, ...drops], off = all.filter((p) => Math.abs(p.z - 25) > 26);
    expect(all.length).toBeGreaterThan(60);
    expect(off.length).toBe(0);
  });

  it('leaves small falls to brook.ts', () => {
    const { pool, puffs, drops } = counted();
    new FallSpray().update(pool, [cliff(2)], { x: 10, y: 20, z: 0 }, 0.016);
    expect(puffs.length + drops.length).toBe(0);
  });

  it('does not boil at the foot of a fall that ends in the air', () => {
    const { pool, puffs } = counted();
    new FallSpray().update(pool, [cliff(12, 60)], { x: 40, y: 200, z: 0 }, 0.016);
    expect(puffs.every((p) => p.y > 62)).toBe(true);
  });
});
