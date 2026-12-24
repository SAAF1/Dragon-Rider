import * as THREE from 'three/webgpu';
import { Figure } from '../../../src/characters/figure';
import { HERO_LAYER } from '../../../src/rendering/atmosphere';

/** One picture: which clip and moment, from where, looking at what (metres), and how wide the lens is (degrees). */
export interface View { clip?: string; time?: number; from: [number, number, number]; at: [number, number, number]; lens?: number; light?: 'soft' | 'dusk'; level?: number; hold?: boolean }
declare global {
  interface Window { drawViews?: (name: string, views: View[], columns: number, width: number, height: number) => Promise<void> }
}

const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: true });
renderer.toneMapping = THREE.NeutralToneMapping; // shows the colours as they are; the game's own grading comes on top
renderer.toneMappingExposure = 1.55;
renderer.shadowMap.enabled = true;
await renderer.init();

/** A sky and a few large bright panels, so that eyes, brass and leather have something to reflect. */
function surroundings(sky: number, ground: number, panels: [number, number, [number, number, number], number][]): THREE.Texture {
  const room = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true }));
  const { position } = dome.geometry.attributes as { position: THREE.BufferAttribute };
  const tint = new Float32Array(position.count * 3);
  const [top, low] = [new THREE.Color(sky), new THREE.Color(ground)];
  for (let i = 0; i < position.count; i++) low.clone().lerp(top, THREE.MathUtils.smoothstep(position.getY(i) / 20, -0.25, 0.5)).toArray(tint, i * 3);
  dome.geometry.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  room.add(dome);
  for (const [colour, power, at, size] of panels) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(power), side: THREE.DoubleSide }));
    panel.position.set(...at);
    panel.lookAt(0, 0, 0);
    room.add(panel);
  }
  return new THREE.PMREMGenerator(renderer).fromScene(room, 0.02).texture;
}

const LIGHTS = {
  soft: {
    back: 0x70757b, size: 1.5, key: [0xfff4ea, 1.25, [-1.5, 2.1, 4.8]], rim: [0xe6eeff, 1.2, [2.8, 3.2, -3.6]], fill: 1.0,
    room: surroundings(0x9aa7b5, 0x4a4540, [[0xfff2e2, 5, [-8, 7, 11], 9], [0xe4eeff, 3, [11, 7, -8], 7], [0xffffff, 2.2, [9, 2, 10], 9]]),
  },
  dusk: {
    back: 0x39404f, size: 0.5, key: [0xffb878, 3.4, [4.5, 1.6, -1.2]], rim: [0xffa055, 2.0, [-3, 2.4, -4]], fill: 0.75,
    room: surroundings(0x5c7196, 0x2c2a30, [[0xffb070, 9, [14, 4, -4], 9], [0x8fb0e8, 1.2, [-9, 9, 9], 10]]),
  },
} as const;

const scene = new THREE.Scene();
/** The key light is a cluster of weaker ones, so that its shadows have soft edges like those of a window or a cloudy sky. */
const SPREAD = [[0, 0], [-1, 0.45], [1, 0.45], [-0.6, -0.7], [0.6, -0.7]] as const;
const keys = SPREAD.map(() => new THREE.DirectionalLight());
const rim = new THREE.DirectionalLight();
for (const key of keys) {
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 2.2, bottom: -1.2, near: 0.1, far: 12 });
  key.shadow.camera.layers.set(HERO_LAYER);
  key.shadow.normalBias = 0.008;
  key.shadow.radius = 4;
}
const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 48), new THREE.MeshStandardMaterial({ color: 0x6b6f74, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(...keys, rim, floor);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 60);

window.drawViews = async (name, views, columns, width, height) => {
  const figure = await Figure.load(name);
  if (!figure) throw new Error(`no ${name}`);
  scene.add(figure.object);
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(views.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  for (const [i, { clip = 'idle', time = 0, from, at, lens = 30, light = 'soft', level }] of views.entries()) {
    const set = LIGHTS[light];
    scene.background = new THREE.Color(set.back);
    floor.visible = true;
    scene.environment = set.room;
    scene.environmentIntensity = set.fill;
    const place = new THREE.Vector3(...set.key[2]);
    const across = new THREE.Vector3(0, 1, 0).cross(place).normalize();
    keys.forEach((key, k) => {
      key.color.set(set.key[0]);
      key.intensity = set.key[1] / keys.length;
      key.position.copy(place).addScaledVector(across, SPREAD[k]![0] * set.size).add(new THREE.Vector3(0, SPREAD[k]![1] * set.size, 0));
    });
    rim.color.set(set.rim[0]);
    rim.intensity = set.rim[1];
    rim.position.set(...set.rim[2]);
    camera.fov = lens;
    camera.position.set(...from);
    camera.lookAt(...at);
    camera.updateProjectionMatrix();
    figure.play(clip === 'idle' ? 'run' in figure.clips ? 'run' : 'walk' : 'idle', { fade: 0 }); // so that a looping clip starts from its beginning
    figure.play(clip, { fade: 0 });
    floor.visible = !clip.startsWith('ride') && !['glide', 'fall'].includes(clip);
    if (level !== undefined) camera.position.add(new THREE.Vector3(...at).negate()).setLength([4, 10, 40][level]!).add(new THREE.Vector3(...at));
    figure.update(time, camera);
    if (level !== undefined) { camera.fov = lens / [1, 2.5, 10][level]!; camera.updateProjectionMatrix(); }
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
