import * as THREE from 'three/webgpu';
import { Dragon, type Stage } from '../../../src/dragon/dragon';
import type { Act } from '../../../src/dragon/acts';
import { steadyMotion, type FlightMotion } from '../../../src/dragon/flight';
import { plainFace, type Expression } from '../../../src/characters/expression';
import { Figure } from '../../../src/characters/figure';
import { Egg, loadFish, loadGlider } from '../../../src/story/figures';
import { Hatchling, type Feelings } from '../../../src/story/hatchling';
import { Rider } from '../../../src/characters/rider';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { FINE, loadAsset } from '../../../src/world/assets';
import { look } from '../../../src/world/folk';
import { Herd } from '../../../src/world/herd';
import { MOODS, STORY_MOODS, type Mood } from '../../../src/light/moods';
import { Atmosphere } from '../../../src/rendering/atmosphere';
import { CloudField } from '../../../src/rendering/clouds';
import { Picture } from '../../../src/rendering/picture';

/** One picture: which clip and moment, from where, looking at what (metres), and how wide the lens is (degrees). */
export interface View { clip?: string; time?: number; from: [number, number, number]; at: [number, number, number]; lens?: number; light?: keyof typeof LIGHTS; level?: number; /** Another figure on its back: its name, clip and moment. */ wear?: [string, string, number] }
/** Kael on Vael: seconds of steady flight before the picture, or `course` to change the motion as it goes. from and at turn with Vael unless `still`. */
export interface Ride { /** The makeshift harness instead of the saddle. */ harness?: boolean; motion?: Partial<FlightMotion>; pitch?: number; before?: Partial<FlightMotion>; after?: number; from: [number, number, number]; at?: [number, number, number]; lens?: number; light?: keyof typeof LIGHTS; still?: boolean; /** A move, and how many seconds after its start. */ act?: Act; since?: number; /** How grown it is. */ stage?: Stage; heat?: number; tired?: number; calm?: number; lids?: number; pupil?: number; /** from is this many metres from at, whatever the size of the dragon. */ metres?: number; /** Picture the model just as it was sculpted, turned by these. */ level?: number }
/** The hatchling after some seconds of a feeling, walking if walk is set. from and at are metres from where it stands. */
export interface Chick { /** 0 just hatched, 1 a scout, 2 a soarer. from and at count in lengths of its own size. */ age?: number; /** 0 is the finest model. */ level?: number; wants?: Partial<Feelings>; after?: number; walk?: boolean; /** The camera does not go along, so that a planted foot stays in its place in the picture. */ still?: boolean; blink?: number; watch?: [number, number, number]; from: [number, number, number]; at: [number, number, number]; lens?: number; light?: keyof typeof LIGHTS }
/** A person's face some seconds into an expression. look, from and at are metres from the feet; shapes are laid on top. */
export interface Portrait { name?: string; wants?: Partial<Omit<Expression, 'look' | 'line'>>; line?: [string, number, number]; look?: [number, number, number]; shapes?: Record<string, number>; clip?: string; from: [number, number, number]; at: [number, number, number]; lens?: number; light?: keyof typeof LIGHTS; level?: number }
/** The egg, `after` seconds from its hatching. */
export interface Hatched { after: number; from: [number, number, number]; at: [number, number, number]; lens?: number; light?: keyof typeof LIGHTS }
declare global {
  interface Window { drawFaces?: (views: Portrait[], columns: number, width: number, height: number) => Promise<void>; drawEgg?: (views: Hatched[], columns: number, width: number, height: number) => Promise<void>; drawChick?: (views: Chick[], columns: number, width: number, height: number) => Promise<void>; drawRides?: (rides: Ride[], columns: number, width: number, height: number, dragon?: string) => Promise<void>; drawViews?: (name: string, views: View[], columns: number, width: number, height: number) => Promise<void> }
}

/** Hours and weathers of the game. aside: degrees that the sun stands to the side of straight behind the subject (180 lights the face from the front). */
const LIGHTS = {
  noon: { ...MOODS.academy_gold, height: 58, haze: 1.5, aside: 140 },
  gold: { ...MOODS.arches_golden, height: 9, aside: 115 },
  behind: { ...MOODS.arches_golden, height: 12, aside: 25 },
  storm: { ...MOODS.storm_crown, height: 3, storm: 0.8, aside: 60 },
  raid: { ...STORY_MOODS.raid, aside: 25 },
  /** The same low sun, skimming over the wings: every flaw of the shadows shows. */
  skim: { ...STORY_MOODS.raid, aside: 100 },
  skim_front: { ...STORY_MOODS.raid, aside: 160 },
  /** A bare sun from beside the camera, and the low one of the glade: metal and wax give themselves away in these. */
  hard: { ...MOODS.academy_gold, height: 32, haze: 0.8, veil: 0, cover: 0.2, mist: 0, aside: 155 },
  glade: { ...STORY_MOODS.hatched, aside: 100 },
  /** The same sun from all round: a folded wing has a side to it that is only just lit, or only just not. */
  glade_30: { ...STORY_MOODS.hatched, aside: 30 }, glade_70: { ...STORY_MOODS.hatched, aside: 70 }, glade_130: { ...STORY_MOODS.hatched, aside: 130 }, glade_160: { ...STORY_MOODS.hatched, aside: 160 },
  glade_left: { ...STORY_MOODS.hatched, aside: -60 }, glade_far: { ...STORY_MOODS.hatched, aside: -110 },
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
  if (location.search.includes('bald')) figure.object.traverse((n) => { if (n.name.endsWith('_fur')) ((n as THREE.Mesh).material as THREE.Material).visible = false; });
  scene.add(figure.object);
  const worn = views.find((v) => v.wear)?.wear?.[0];
  const pack = worn === 'kael_glider' ? await loadGlider() : worn ? await Figure.load(worn) : undefined;
  if (pack) figure.socket('back')!.add(pack.object);
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(views.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  const target = new THREE.Vector3(), ahead = new THREE.PerspectiveCamera();
  ahead.lookAt(0, 0, -1); // the subject faces +z, so "straight behind" is -z
  let lit = '';
  for (const [i, { clip = 'idle', time = 0, from, at, lens = 30, light = 'noon', level, wear }] of views.entries()) {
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
    const names = Object.keys(figure.clips);
    if (names.length) {
      figure.play(names.find((n) => n !== clip)!, { fade: 0 }); // so that a looping clip starts from its beginning
      figure.play(clip, { fade: 0 });
    }
    if (pack && wear) {
      pack.play(Object.keys(pack.clips).find((n) => n !== wear[1])!, { fade: 0 });
      pack.play(wear[1], { fade: 0 });
      pack.update(wear[2], camera);
    }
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

if (new URLSearchParams(location.search).has('ultra')) FINE.reach = 2.6;
window.drawRides = async (rides, columns, width, height, name = 'vael') => {
  const vael = await Dragon.load(name);
  const rider = name === 'crimson_drake' ? undefined : await (name === 'vael' ? Rider.load(vael) : Rider.load(vael, 'astrid', ['saddle']));
  if (rides[0]!.harness) rider?.wear({ saddle: false, harness: true, fin: false, winch: false });
  scene.add(vael.object);
  floor.visible = false;
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(rides.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  const target = new THREE.Vector3(), ahead = new THREE.PerspectiveCamera();
  ahead.lookAt(0, 0, -1);
  let lit = '';
  for (const [i, { motion = {}, pitch = 0, before = {}, after = 0, from, at = [0, 0.5, 0.4], lens = 30, light = 'noon', still = false, act, since = 0, heat, tired = 0, calm = 0, lids = 0, pupil, metres, stage }] of rides.entries()) {
    if (light !== lit) {
      const { aside, ...mood } = LIGHTS[light];
      atmosphere.apply('arches_golden', ahead, aside, mood);
      lit = light;
    }
    const step = 1 / 30, all = { ...steadyMotion(), ...before };
    const fly = (m: FlightMotion) => {
      const where = { ...PLACE, x: PLACE.x, y: PLACE.y, z: PLACE.z, heading: 0, pitch: THREE.MathUtils.degToRad(pitch), bank: THREE.MathUtils.degToRad(m.bank) };
      vael.fly(where, m, step);
      vael.object.updateMatrixWorld(true);
      rider?.fly(where, m, step);
    };
    if (stage) vael.grow(stage);
    Object.assign(vael.mood, { tired, calm });
    if (heat !== undefined) vael.hearth.heat = heat;
    vael.gaze.light = light === 'storm' ? 0.25 : light === 'overcast' ? 0.5 : 0.85;
    vael.gaze.droop = lids;
    for (let n = 0; n < 90; n++) fly(all);
    const then = { ...all, ...motion };
    for (let n = 0; n < (after || 3) * 30; n++) fly(then);
    if (act) {
      vael.act(act);
      for (let n = 0; n < since * 30; n++) {
        const beat = then.beat, m = { ...then, time: n / 30, beat: beat + (motion.effort ? (n / 30) * 0.45 : 0) };
        if (act === 'blow') vael.act(act);
        fly(m);
      }
    }
    vael.gaze.lids = lids;
    if (pupil !== undefined) vael.gaze.sight.pupil = pupil;
    vael.object.updateMatrixWorld(true);
    target.set(...at);
    camera.position.set(...from);
    if (still) { target.add(PLACE); camera.position.add(PLACE); } else { vael.object.localToWorld(target.add(new THREE.Vector3(0, 1.45, 0))); vael.object.localToWorld(camera.position.add(new THREE.Vector3(0, 1.45, 0))); }
    if (metres) camera.position.sub(target).setLength(metres).add(target);
    camera.up.set(0, 1, 0);
    camera.fov = lens;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    vael.update(camera, 0);
    rider?.update(camera);
    atmosphere.update(camera, 40, target);
    await new Promise<void>((done) => {
      let frame = 0;
      void renderer.setAnimationLoop(() => {
        picture.restart();
        picture.render(scene, camera, 0, frame ? 4 : 1);
        if (!frame++) return;
        void renderer.setAnimationLoop(null);
        ink.drawImage(renderer.domElement, (i % columns) * width, Math.floor(i / columns) * height, width, height);
        done();
      });
    });
  }
  document.body.replaceChildren(sheet);
};

window.drawFaces = async (views, columns, width, height) => {
  const people = new Map<string, Figure>(), crowd = new Map<string, Herd>();
  await MeshoptSimplifier.ready;
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(views.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.near = 0.05;
  const target = new THREE.Vector3(), ahead = new THREE.PerspectiveCamera();
  ahead.lookAt(0, 0, -1);
  let lit = '';
  for (let [i, { name = 'kael', wants = {}, line, look, shapes = {}, clip = 'idle', from, at, lens = 20, light = 'noon', level }] of views.entries()) {
    if (light !== lit) {
      const { aside, ...mood } = LIGHTS[light];
      atmosphere.apply('arches_golden', ahead, aside, mood);
      lit = light;
    }
    const shownName = name;
    if (name.endsWith('_crowd') && !crowd.has(name)) { // as the villagers in the background are drawn
      const model = name.replace('_crowd', ''), herd = new Herd(model, await loadAsset(model), 1, { look });
      herd.join().position.copy(PLACE);
      herd.members[0]!.play('idle', { fade: 0 });
      crowd.set(name, herd);
      scene.add(herd);
    }
    if (!people.has(name.replace('_crowd', ''))) {
      name = name.replace('_crowd', '');
      const made = (await Figure.load(name.replace(/\d$/, '')))!; // villager_a2 is a second villager_a
      made.object.position.copy(PLACE);
      scene.add(made.object);
      people.set(name, made);
    }
    for (const [n, p] of people) p.object.visible = n === shownName;
    for (const [n, h] of crowd) h.visible = n === shownName;
    const figure = people.get(shownName.replace('_crowd', ''))!;
    target.set(...at).add(PLACE);
    camera.position.set(...from).add(PLACE);
    if (level) camera.position.sub(target).multiplyScalar(6).add(target);
    camera.fov = level ? lens / 6 : lens;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    Object.assign(figure.expression, plainFace(), { strength: 1, line: undefined, look: look ? new THREE.Vector3(...look).add(PLACE) : camera.position.clone() }, wants);
    if (line) figure.expression.line = { text: line[0], seconds: line[1], at: line[2] };
    const face = figure.face;
    if (face) face.still = true;
    figure.play(Object.keys(figure.clips).find((n) => n !== clip)!, { fade: 0 });
    figure.play(clip, { fade: 0 });
    for (let t = 0; t < 90; t++) { figure.object.updateMatrixWorld(true); figure.step(1 / 60); }
    for (const [shape, share] of Object.entries(shapes)) face?.put(shape, share);
    figure.choose(camera);
    if (shownName.endsWith('_crowd')) figure.object.visible = false;
    crowd.get(shownName)?.update(1 / 60, camera);
    atmosphere.update(camera, 40, target);
    await new Promise<void>((done) => {
      let frame = 0;
      void renderer.setAnimationLoop(() => {
        picture.restart();
        picture.render(scene, camera, 0, frame ? 6 : 1);
        if (!frame++) return;
        void renderer.setAnimationLoop(null);
        ink.drawImage(renderer.domElement, (i % columns) * width, Math.floor(i / columns) * height, width, height);
        const label = [wants.mood, line && `"${line[0]}" ${line[2]}s`, ...Object.entries(shapes).map(([k, v]) => `${k} ${v}`)].filter(Boolean).join(', ');
        ink.font = '600 13px sans-serif';
        ink.lineWidth = 3;
        ink.strokeText(label, (i % columns) * width + 8, Math.floor(i / columns) * height + 18);
        ink.fillStyle = '#fff';
        ink.fillText(label, (i % columns) * width + 8, Math.floor(i / columns) * height + 18);
        done();
      });
    });
  }
  document.body.replaceChildren(sheet);
};

window.drawChick = async (views, columns, width, height) => {
  const [grown, young] = [await Dragon.load('vael'), await Dragon.load('vael_hatchling')];
  scene.add(grown.object, young.object);
  const chick = new Hatchling(grown, young);
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(views.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.near = 0.05;
  const target = new THREE.Vector3(), ahead = new THREE.PerspectiveCamera();
  ahead.lookAt(0, 0, -1);
  let lit = '';
  for (const [i, { age = 0, level = 0, wants = {}, after = 2, walk = false, still = false, blink, watch, from, at, lens = 26, light = 'noon' }] of views.entries()) {
    if (light !== lit) {
      const { aside, ...mood } = LIGHTS[light];
      atmosphere.apply('arches_golden', ahead, aside, mood);
      lit = light;
    }
    chick.put(PLACE.clone(), 0, age);
    if (walk) { chick.at.z -= 3; chick.goal = PLACE.clone().add(new THREE.Vector3(0, 0, 3)); }
    if (watch) chick.watch = new THREE.Vector3(...watch).add(PLACE);
    Object.assign(chick.wants, wants);
    for (let t = 0; t < after; t += 1 / 60) chick.update(1 / 60, t);
    if (blink !== undefined) young.blink(blink);
    chick.detail(level);
    young.object.updateMatrixWorld(true);
    const here = new THREE.Vector3(PLACE.x, PLACE.y, still ? PLACE.z : chick.at.z);
    target.set(...at).add(here);
    camera.position.set(...from).add(here);
    camera.up.set(0, 1, 0);
    camera.fov = lens;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    atmosphere.update(camera, 40, target);
    await new Promise<void>((done) => {
      let frame = 0;
      void renderer.setAnimationLoop(() => {
        picture.restart();
        picture.render(scene, camera, 0, frame ? 6 : 1);
        if (!frame++) return;
        void renderer.setAnimationLoop(null);
        ink.drawImage(renderer.domElement, (i % columns) * width, Math.floor(i / columns) * height, width, height);
        done();
      });
    });
  }
  document.body.replaceChildren(sheet);
};

/** The egg after `after` seconds of being hatched (whole if 0), with a fish beside it, 1 m from the eye and more. */
window.drawEgg = async (views, columns, width, height) => {
  const egg = await Egg.load(), fish = await loadFish();
  scene.add(egg, fish);
  egg.position.copy(PLACE);
  fish.position.copy(PLACE).add(new THREE.Vector3(-0.5, 0.06, 0.6));
  fish.rotation.set(0, 1.2, 1.4);
  const sheet = document.createElement('canvas');
  sheet.width = width * columns;
  sheet.height = height * Math.ceil(views.length / columns);
  const ink = sheet.getContext('2d')!;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.near = 0.05;
  const target = new THREE.Vector3(), ahead = new THREE.PerspectiveCamera();
  ahead.lookAt(0, 0, -1);
  for (const [i, { after, from, at, lens = 30, light = 'noon' }] of views.entries()) {
    const { aside, ...mood } = LIGHTS[light];
    atmosphere.apply('arches_golden', ahead, aside, mood);
    egg.reset();
    if (after) egg.split();
    for (let t = 0; t < after; t += 1 / 60) egg.update(1 / 60, 0.2, 1.2, t);
    egg.update(1e-4, 0.2, 1.2, 0);
    target.set(...at).add(PLACE);
    camera.position.set(...from).add(PLACE);
    camera.fov = lens;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    atmosphere.update(camera, 40, target);
    await new Promise<void>((done) => {
      let frame = 0;
      void renderer.setAnimationLoop(() => {
        picture.restart();
        picture.render(scene, camera, 0, frame ? 6 : 1);
        if (!frame++) return;
        void renderer.setAnimationLoop(null);
        ink.drawImage(renderer.domElement, (i % columns) * width, Math.floor(i / columns) * height, width, height);
        done();
      });
    });
  }
  document.body.replaceChildren(sheet);
};
