import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { describe, expect, it } from 'vitest';
import { aloft, overSolid, shines } from '../src/rendering/behind';

/** See-through things that belong to something solid or to the sky, and are rightly drawn with those. */
const WITH_SOLIDS = ['src/characters/eyes.ts', 'src/story/stormSky.ts'];

describe('Things in the air', () => {
  it('are marked, so that they are drawn after the clouds', () => {
    const plain = () => new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    for (const material of [aloft(plain()), overSolid(plain()), shines(plain(), vec3(1) as unknown as THREE.Node<'vec3'>)]) {
      expect(material.userData.air).toBe(true);
      expect(material.outputNode).toBeTruthy();
    }
  });

  it('all go through behind.ts, or they would vanish wherever a cloud lies behind them', () => {
    const files = readdirSync('src', { recursive: true }).map((f) => join('src', String(f))).filter((f) => f.endsWith('.ts') && !WITH_SOLIDS.includes(f));
    const forgotten = files.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, i) => (/transparent: true, depthWrite: false/.test(line) && !/aloft\(|overSolid\(/.test(line) ? [`${file}:${i + 1}`] : [])));
    expect(forgotten).toEqual([]);
  });
});
