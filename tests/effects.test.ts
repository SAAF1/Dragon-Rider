import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { EFFECTS, Torchlight } from '../src/effects';
import { Pool } from '../src/effects/pool';
import { AIR } from '../src/light/worldField';

const O = { x: 0, y: 0, z: 0 }, colour = new THREE.Color(1, 1, 1);
const make = () => new Pool(new THREE.DataTexture(), new THREE.DataTexture());
const drawn = (p: Pool) => (p.object.geometry as THREE.InstancedBufferGeometry).instanceCount;

describe('pool of small effects', () => {
  it('draws nothing while nothing burns', () => {
    const pool = make();
    pool.tick(1);
    expect(pool.object.visible).toBe(false);
    pool.ember(O, O, { size: 1, life: 0.5, colour });
    pool.tick(1.2);
    expect(pool.object.visible).toBe(true);
    pool.tick(2);
    expect(pool.object.visible).toBe(false);
    expect(drawn(pool)).toBe(0);
  });

  it('takes no more places than there are things alive', () => {
    const pool = make();
    pool.tick(0);
    pool.ember(O, O, { size: 1, life: 0.1, colour });
    const one = drawn(pool);
    for (let t = 1; t < 60; t++) {
      pool.tick(t);
      pool.ember(O, O, { size: 1, life: 0.1, colour });
    }
    expect(drawn(pool)).toBe(one);
  });

  it('never takes a place from something that is still alive before all are taken', () => {
    const pool = make();
    pool.tick(1);
    for (let i = 0; i < 500; i++) pool.ember(O, O, { size: 1, life: i === 0 ? 0.1 : 9, colour });
    const before = drawn(pool);
    pool.tick(2);
    pool.ember(O, O, { size: 1, life: 9, colour }); // the first place has become free
    expect(drawn(pool)).toBe(before);
    pool.ember(O, O, { size: 1, life: 9, colour });
    expect(drawn(pool)).toBe(before + 1);
  });

  it('gives places back when something is put out', () => {
    const pool = make(), a = pool.hold(3), b = pool.hold(2);
    pool.tick(1);
    expect(drawn(pool)).toBe(5);
    pool.drop(b);
    pool.tick(2);
    expect(drawn(pool)).toBe(3);
    pool.drop(a);
    pool.tick(3);
    expect(pool.object.visible).toBe(false);
  });

  it('runs out politely', () => {
    const pool = make();
    expect(pool.hold(1e4).slots.length).toBeLessThan(1e4);
    expect(pool.hold(5).slots).toEqual([]);
  });
});

describe('a torch carried along', () => {
  /** How far the flame leans in every step of the last second, and how many embers and puffs it gave off. held: steps for which the hand stands still between two poses. */
  const carry = (fps: number, held = 1) => {
    const pool = EFFECTS.pool = make(), torch = new Torchlight(), leans: number[] = [];
    let thrown = 0;
    const { flame, ember, puff } = pool;
    pool.flame = (foot, tongue, slot, before) => { if (slot === 0) leans.push(tongue.lean!.x); flame.call(pool, foot, tongue, slot, before); };
    pool.ember = (...rest) => { thrown++; ember.apply(pool, rest); };
    pool.puff = (...rest) => { thrown++; puff.apply(pool, rest); };
    AIR.wind.value.set(0, 0);
    for (let i = 0; i < fps * 4; i++) {
      EFFECTS.tick(i / fps);
      torch.burn({ x: ((Math.floor(i / held) * held) / fps) * 1.5, y: 0, z: 0 }, 1 / fps, 1);
    }
    torch.out();
    return { leans: leans.slice(-fps), thrown };
  };
  const middle = (n: number[]) => n.reduce((a, b) => a + b) / n.length;

  it('leans back as far at 120 steps a second as at 20', () => {
    const slow = middle(carry(20).leans), fast = middle(carry(120).leans);
    expect(slow).toBeLessThan(-0.02);
    expect(fast / slow).toBeGreaterThan(0.9);
    expect(fast / slow).toBeLessThan(1.1);
  });

  it('does not tremble when the hand is posed only in every second step', () => {
    const { leans } = carry(120, 2);
    expect((Math.max(...leans) - Math.min(...leans)) / Math.abs(middle(leans))).toBeLessThan(0.3);
  });

  it('gives off as much, however long a step is', () => {
    const slow = carry(20).thrown, fast = carry(120).thrown;
    expect(fast / slow).toBeGreaterThan(0.9);
    expect(fast / slow).toBeLessThan(1.1);
  });
});
