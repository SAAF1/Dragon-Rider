import * as THREE from 'three/webgpu';
import { Dragon, type Stage } from '../../src/dragon/dragon';
import type { FlightMotion } from '../../src/dragon/flight';
import { SUN } from '../../src/rendering/sun';

/** One picture of a sheet: where the camera stands around the dragon, and what the dragon does. */
export interface Pose extends Partial<FlightMotion> { from: [number, number, number]; pitch?: number; bank?: number; stage?: Stage }
declare global {
  interface Window { drawSheet?: (poses: Pose[], columns: number, width: number, height: number) => Promise<void> }
}

const dragon = await Dragon.load(new URLSearchParams(location.search).get('name') ?? 'vael');
const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
await renderer.init();
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa4ac);
const sun = new THREE.DirectionalLight(0xffe6c0, 3.4);
sun.position.set(6, 7, 9);
SUN.direction.value.copy(sun.position).normalize();
SUN.colour.value.set(0xffe6c0).multiplyScalar(3.4);
scene.add(sun, new THREE.HemisphereLight(0xbfd2e6, 0x59503f, 1.7), dragon.object);
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);

window.drawSheet = async (poses, columns, width, height) => {
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(poses.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  await renderer.compileAsync(scene, camera);
  for (const [i, { from, pitch = 0, bank = 0, stage, ...motion }] of poses.entries()) {
    // Let the springs in neck and tail settle into the pose
    for (let n = 0; n < 30; n++) {
      dragon.fly({ x: 0, y: 0, z: 0, heading: 0, pitch, bank }, {
        beat: 0, effort: 0, time: 0, tuck: 0, flare: 0, load: 1, speed: 20, roll: 0, turnRate: 0, climbRate: 0, ...motion,
      }, 1 / 20);
    }
    if (stage) dragon.grow(stage);
    camera.position.set(...from);
    camera.lookAt(0, 0.4, 0);
    dragon.update(camera, 0);
    // Bones reach the graphics card once per animation frame
    await new Promise<void>((done) => {
      void renderer.setAnimationLoop(() => {
        void renderer.setAnimationLoop(null);
        renderer.render(scene, camera);
        ink.drawImage(renderer.domElement, (i % columns) * width, Math.floor(i / columns) * height, width, height);
        done();
      });
    });
  }
  document.body.replaceChildren(sheet);
};
