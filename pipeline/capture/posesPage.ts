import * as THREE from 'three/webgpu';
import { Dragon, type Stage } from '../../src/dragon/dragon';
import { steadyMotion, type FlightMotion } from '../../src/dragon/flight';
import { SUN } from '../../src/rendering/sun';
import { MOVES, Rehearsal } from './rehearsal';

/** One picture of a sheet: where the camera stands around the dragon, and what the dragon does. */
export interface Pose extends Partial<FlightMotion> { from: [number, number, number]; pitch?: number; bank?: number; stage?: Stage }
declare global {
  interface Window { drawFlow?: (moves: [name: string, seconds: number][], every: number, from: [number, number, number], columns: number, width: number, height: number) => Promise<void>; drawSheet?: (poses: Pose[], columns: number, width: number, height: number) => Promise<void> }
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

/** A sheet of pictures that are added one by one. */
function makeSheet(count: number, columns: number, width: number, height: number) {
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(count / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  document.body.replaceChildren(sheet);
  let i = 0;
  // Bones reach the graphics card once per animation frame
  return (words = '') => new Promise<void>((done) => {
    void renderer.setAnimationLoop(() => {
      void renderer.setAnimationLoop(null);
      dragon.update(camera, 0);
      renderer.render(scene, camera);
      const [x, y] = [(i % columns) * width, Math.floor(i / columns) * height];
      ink.drawImage(renderer.domElement, x, y, width, height);
      ink.font = '15px sans-serif';
      ink.fillText(words, x + 8, y + 20);
      i++;
      done();
    });
  });
}

window.drawSheet = async (poses, columns, width, height) => {
  const add = makeSheet(poses.length, columns, width, height);
  await renderer.compileAsync(scene, camera);
  for (const { from, pitch = 0, bank = 0, stage, ...motion } of poses) {
    // Let the springs settle into the pose
    for (let n = 0; n < 60; n++) dragon.fly({ x: 0, y: 0, z: 0, heading: 0, pitch, bank }, { ...steadyMotion(), ...motion }, 1 / 20);
    if (stage) dragon.grow(stage);
    camera.position.set(...from);
    camera.lookAt(0, 0.4, 0);
    await add();
  }
};

window.drawFlow = async (moves, every, from, columns, width, height) => {
  const flight = new Rehearsal(), { state: s } = flight;
  const add = makeSheet(moves.reduce((sum, [, seconds]) => sum + Math.floor(seconds / every + 1e-6), 0), columns, width, height);
  await renderer.compileAsync(scene, camera);
  let first = true;
  const start = { act: (act: Parameters<Dragon['act']>[0]) => dragon.act(act), hit: (x: number, y: number, z: number, strength: number) => dragon.hit(new THREE.Vector3(x, y, z), strength) };
  for (const [name, seconds] of moves) {
    if (!first) flight.cue(MOVES[name]!, start);
    first = false;
    const steps = Math.round(every * 60);
    for (let i = 1; i <= Math.floor(seconds / every + 1e-6) * steps; i++) {
      flight.step();
      dragon.fly({ x: 0, y: 0, z: 0, heading: s.heading, pitch: s.pitch, bank: s.bank }, flight.motion, 1 / 60, s.spin);
      if (i % steps) continue;
      // The camera turns with the dragon's course, so banks and hits show against a level horizon
      camera.position.set(...from).applyAxisAngle(THREE.Object3D.DEFAULT_UP, s.heading);
      camera.lookAt(0, 0.2, 0);
      await add(i === steps ? name : '');
    }
  }
};
