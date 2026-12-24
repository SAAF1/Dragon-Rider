import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { Figure } from '../src/characters/figure';

/** Someone with one bone, which each clip holds at a height of its own. */
function someone(): { figure: Figure; height(): number } {
  const scene = new THREE.Group(), rig = new THREE.Object3D(), bone = new THREE.Bone();
  rig.name = 'toy_rig'; bone.name = 'bone';
  rig.userData.clips = JSON.stringify({ wave: { seconds: 1, loop: false } });
  scene.add(rig.add(bone));
  const clip = (name: string, y: number) => new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack('bone.position', [0, 1], [0, y, 0, 0, y, 0]), new THREE.QuaternionKeyframeTrack('bone.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])]);
  const figure = new Figure('toy', { scene, animations: [clip('idle', 1), clip('walk', 2), clip('wave', 3)] } as unknown as GLTF);
  return { figure, height: () => figure.object.getObjectByName('bone')!.position.y };
}

it('blends from what is seen, however often it changes its mind', () => {
  const { figure, height } = someone();
  figure.play('idle');
  figure.step(0.01);
  let last = height(), most = 0;
  const run = (seconds: number) => { for (let t = 0; t < seconds; t += 1 / 120) { figure.step(1 / 120); most = Math.max(most, Math.abs(height() - last)); last = height(); } };
  for (const [clip, fade, seconds] of [['walk', 0.4, 0.15], ['idle', 0.25, 0.1], ['wave', 0.25, 0.1], ['walk', 0.3, 0.12], ['idle', 0.4, 0.6]] as const) { figure.play(clip, { fade }); run(seconds); }
  // The quickest of these blends goes from 1 to 3 in a quarter of a second
  expect(most).toBeLessThan(0.08);
  expect(height()).toBeCloseTo(1);
});

it('plays a clip once and says when it is over', () => {
  const { figure, height } = someone();
  figure.play('idle');
  figure.play('wave', { fade: 0.2 });
  figure.step(0.5);
  expect(figure.finished).toBe(false);
  figure.step(0.6);
  expect(figure.finished).toBe(true);
  expect(height()).toBeCloseTo(3);
  figure.mix({ idle: 0.5, walk: 0.5 });
  figure.step(0.1);
  expect(height()).toBeCloseTo(1.5);
  figure.play('idle', { fade: 0 });
  figure.step(0.1);
  expect(height()).toBeCloseTo(1);
});

it('forgets what was bent on top of a clip that holds still', () => {
  const { figure } = someone(), bone = figure.object.getObjectByName('bone')!;
  figure.play('idle');
  for (let i = 0; i < 50; i++) {
    figure.step(1 / 60);
    bone.rotateY(0.1);
  }
  expect(2 * Math.acos(Math.min(bone.quaternion.w, 1))).toBeCloseTo(0.1);
});
