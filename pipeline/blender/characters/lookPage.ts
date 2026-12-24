import * as THREE from 'three/webgpu';
import { Figure } from '../../../src/characters/figure';
import { MOODS, type Mood } from '../../../src/light/moods';
import { Atmosphere } from '../../../src/rendering/atmosphere';
import { CloudField } from '../../../src/rendering/clouds';
import { Picture } from '../../../src/rendering/picture';

/** One picture: which clip and moment, from where, looking at what (metres), and how wide the lens is (degrees). */
export interface View { clip?: string; time?: number; from: [number, number, number]; at: [number, number, number]; lens?: number; light?: keyof typeof LIGHTS; level?: number }
declare global {
  interface Window { drawViews?: (name: string, views: View[], columns: number, width: number, height: number) => Promise<void> }
}

/** Hours and weathers of the game. aside: degrees that the sun stands to the side of straight behind the subject (180 lights the face from the front). */
const LIGHTS = {
  noon: { ...MOODS.academy_gold, height: 58, haze: 1.5, aside: 140 },
  gold: { ...MOODS.arches_golden, height: 9, aside: 115 },
  behind: { ...MOODS.arches_golden, height: 12, aside: 25 },
  storm: { ...MOODS.storm_crown, height: 3, storm: 0.8, aside: 60 },
  overcast: { ...MOODS.overcast_canyon, aside: 150 },
} satisfies Record<string, Mood & { aside: number }>;

const params = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: params.get('renderer') !== 'webgpu' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
await renderer.init();
document.body.append(renderer.domElement);

/** Where the subject stands: high enough for the sea to be out of the way. */
const PLACE = new THREE.Vector3(0, 960, 0);
const scene = new THREE.Scene();
const clouds = await CloudField.load();
const atmosphere = new Atmosphere(scene, clouds);
atmosphere.setShadowSize(2048);
const picture = new Picture(renderer, atmosphere, clouds);
picture.setQuality('balanced');
const floor = new THREE.Mesh(new THREE.CylinderGeometry(7, 5, 3, 48), new THREE.MeshStandardNodeMaterial({ color: 0x57534a, roughness: 0.95 }));
floor.position.copy(PLACE).y -= 1.5;
floor.receiveShadow = true;
scene.add(floor);
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20000);

window.drawViews = async (name, views, columns, width, height) => {
  const figure = await Figure.load(name);
  if (!figure) throw new Error(`no ${name}`);
  figure.object.position.copy(PLACE);
  scene.add(figure.object);
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(views.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  const target = new THREE.Vector3(), ahead = new THREE.PerspectiveCamera();
  ahead.lookAt(0, 0, -1); // the subject faces +z, so "straight behind" is -z
  let lit = '';
  for (const [i, { clip = 'idle', time = 0, from, at, lens = 30, light = 'noon', level }] of views.entries()) {
    if (light !== lit) {
      const { aside, ...mood } = LIGHTS[light];
      atmosphere.apply('arches_golden', ahead, aside, mood);
      lit = light;
    }
    target.set(...at).add(PLACE);
    camera.position.set(...from).add(PLACE);
    if (level !== undefined) camera.position.sub(target).setLength([4, 10, 40][level]!).add(target);
    camera.fov = level === undefined ? lens : lens / [1, 2.5, 10][level]!;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    figure.play(clip === 'idle' ? 'run' in figure.clips ? 'run' : 'walk' : 'idle', { fade: 0 }); // so that a looping clip starts from its beginning
    figure.play(clip, { fade: 0 });
    floor.visible = !clip.startsWith('ride') && !['glide', 'fall'].includes(clip);
    figure.update(time, camera);
    atmosphere.update(camera, 40, target);
    await new Promise<void>((done) => {
      let frame = 0;
      void renderer.setAnimationLoop(() => {
        picture.restart();
        picture.render(scene, camera, 0, frame ? 6 : 1);
        if (!frame++) return; // the first picture uploads bones and shadow maps
        void renderer.setAnimationLoop(null);
        ink.drawImage(renderer.domElement, (i % columns) * width, Math.floor(i / columns) * height, width, height);
        done();
      });
    });
  }
  document.body.replaceChildren(sheet);
};
