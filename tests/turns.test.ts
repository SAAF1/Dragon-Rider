import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three/webgpu';
import { inTurn } from '../src/core/turns';
import { OFTEN, retire } from '../src/rendering/hold';

describe('loading in turn', () => {
  it('never does more than a few things at once, and does all of them though some fail', async () => {
    let going = 0, most = 0, done = 0;
    const all = Array.from({ length: 40 }, (_, i) => inTurn(`${i}`, async () => {
      most = Math.max(most, ++going);
      await new Promise((r) => setTimeout(r, i % 3));
      going--;
      if (i % 7 === 0) throw new Error('no such file');
      done++;
    }));
    const ends = await Promise.allSettled(all);
    expect(most).toBe(6);
    expect(done).toBe(34);
    expect(ends.filter((e) => e.status === 'rejected')).toHaveLength(6);
    // Every place has been given back
    expect(await inTurn('last', async () => 'done')).toBe('done');
  });
});

describe('what the card holds', () => {
  it('retires a thing with every mesh in it', () => {
    const root = new THREE.Group(), world = new THREE.Group().add(root), mesh = new THREE.Mesh(), many = new THREE.InstancedMesh(new THREE.BufferGeometry(), undefined, 3);
    root.add(mesh, many);
    const gone: string[] = [];
    (mesh as unknown as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => gone.push('mesh'));
    many.addEventListener('dispose', () => gone.push('many'));
    for (const m of [mesh, many]) m.geometry.addEventListener('dispose', () => gone.push('shape'));
    retire(root);
    expect(world.children).toHaveLength(0);
    expect(gone.sort()).toEqual(['many', 'mesh', 'shape', 'shape']);
  });

  it('sends nothing that has not changed: DynamicDrawUsage would, see hold.ts', () => {
    expect(OFTEN).not.toBe(THREE.DynamicDrawUsage);
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('hold.ts'));
    expect(files.filter((f) => readFileSync(join('src', f), 'utf8').includes('DynamicDrawUsage'))).toEqual([]);
  });
});
