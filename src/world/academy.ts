import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import { Buildings, fireMaterial, flags, loadKit, placed, Surveyor, windTime, type Placed } from './architecture';
import { loadAsset } from './assets';
import { Spectators } from './spectators';
import { Stabled, type Bed } from './stabled';
import { buildCourt, COURT as ARENA } from './court';
import { swaying } from './dressing';
import { Folk, RIDERS, type Post, type Round } from './folk';
import type { WorldPart } from './index';
import { LAMPS } from './lamps';
import { PlantCards } from './terrainPlants';
import { ZONES } from './zones';

const [dx, dz] = ZONES.academy.centre;
/** Middle of the amphitheatre's floor, which looks out at the rings (+z). */
export const COURT_AT = new THREE.Vector3(1532, 1679.6, -2218.5);
const MODEL_RADIUS = 330;
const SEGMENTS = 24;

/** Three interlocking rings. The world bible's count: plate 12 shows two. */
const RINGS: { at: [number, number, number]; radius: number; turn: number }[] = [
  { at: [dx - 235, 1700, dz], radius: 330, turn: 0.42 },
  { at: [dx + 235, 1700, dz], radius: 330, turn: -0.42 },
  { at: [dx, 1700, dz], radius: 270, turn: 0 },
];

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function ringSegments(): Placed[] {
  return RINGS.flatMap(({ at, radius, turn }, k) => Array.from({ length: SEGMENTS }, (_, i) => {
    const size = radius / MODEL_RADIUS;
    const matrix = new THREE.Matrix4()
      .compose(v(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, turn, 0)), v(size, size, size))
      .multiply(new THREE.Matrix4().makeRotationZ(((i + k * 0.31) / SEGMENTS) * Math.PI * 2))
      // Turning every other segment end for end breaks up the repeat.
      .multiply(new THREE.Matrix4().makeRotationY(i % 2 ? Math.PI : 0));
    return { piece: i === 0 ? 'ring_gallery' : i % 3 ? 'ring' : 'ring_clasp', matrix };
  }));
}

/** A row of arched spans between two points, stretched slightly to fit. */
function bridge(from: THREE.Vector3, to: THREE.Vector3, spans: number): Placed[] {
  const step = to.clone().sub(from).divideScalar(spans);
  const flat = Math.hypot(step.x, step.z);
  const size = flat / 68;
  return Array.from({ length: spans }, (_, i) =>
    placed('span', from.clone().addScaledVector(step, i + 0.5), Math.atan2(-step.z, step.x), [size, Math.min(size, 1.7), Math.min(size, 1.5)]));
}

function layOut(survey: Surveyor): { items: Placed[]; cloth: Placed[]; fires: { at: THREE.Vector3; size: number }[] } {
  const cloth: Placed[] = [];
  const fires: { at: THREE.Vector3; size: number }[] = [];
  const items: Placed[] = [];
  const taken: { at: THREE.Vector3; radius: number }[] = [];
  const find = (x: number, z: number, radius: number) => survey.site(x, z, radius, taken);

  const tower = (x: number, z: number, size: number, turn = 0) => {
    const at = find(x, z, 9 * size);
    if (!at) return;
    cloth.push(placed('banner', v(at.x + Math.sin(turn) * 8.6 * size, at.y + 30 * size, at.z + Math.cos(turn) * 8.6 * size), turn, size * 0.62));
    items.push(placed('tower', at, turn, size));
  };
  const brazier = (x: number, z: number, size: number) => {
    const at = find(x, z, 2.5 * size);
    if (!at) return;
    fires.push({ at: at.clone().setY(at.y + 5.1 * size), size });
    items.push(placed('brazier', at, 0, size));
  };

  // Arched bridges first, because they need the rims: each rim isle to the back isle, over the foot of the middle ring.
  for (const side of [-1, 1]) {
    const from = find(dx + side * 390, dz + 170, 12), to = find(dx + side * 190, dz - 200, 12);
    if (!from || !to) continue;
    const top = Math.max(from.y, to.y) + 4;
    items.push(...bridge(from.setY(top), to.setY(top), 2));
  }
  // The back isle carries the amphitheatre, open towards the view.
  const arena = find(dx, dz - 250, 42);
  if (arena) for (let i = 0; i < 9; i++) items.push(placed('amphitheatre', arena.clone().setY(arena.y + 3), THREE.MathUtils.degToRad((i - 4) * 20)));
  // Two fires beside the edge where riders land
  for (const side of [-1, 1]) {
    const at = COURT_AT.clone().add(v(side * (ARENA.gate / 2 + 2.6), 0, Math.sqrt(ARENA.radius ** 2 - (ARENA.gate / 2 + 2.6) ** 2) - 2.4));
    fires.push({ at: at.clone().setY(at.y + 5.1 * 0.62), size: 0.62 });
    items.push(placed('brazier', at, 0, 0.62));
  }
  for (const side of [-1, 1]) {
    tower(dx + side * 160, dz - 280, 1.6, -side * 0.2);
    // On the rim isles: a great tower by the ring, two lesser ones, steps and braziers along the front.
    const x = dx + side * 520, z = dz + 260;
    tower(x + side * 20, z - 90, 1.9, side * -0.25);
    tower(x - side * 100, z - 20, 1.35, side * 0.3);
    tower(x + side * 130, z + 40, 1.1);
    const steps = find(x - side * 40, z + 20, 12);
    if (steps) items.push(placed('stairs', steps, side * -0.3, 1.4));
    for (const [ox, oz, size] of [[0, 110, 1.9], [-100, 80, 1.6], [80, 100, 1.6], [-130, 20, 1.3]] as const) brazier(x + side * ox, z + oz, size);
  }

  // Banners hang inside the crowns of the rings.
  for (const { at, radius, turn } of RINGS) {
    for (const a of [-0.62, -0.31, 0.31, 0.62]) {
      const r = radius * (297 / MODEL_RADIUS);
      const local = v(Math.sin(a) * r, Math.cos(a) * r, 0).applyAxisAngle(v(0, 1, 0), turn);
      cloth.push(placed('banner', local.add(v(...at)), turn, 2.6));
    }
  }
  return { items, cloth, fires };
}

/** Open tubes of flame, one draw call for every brazier in the zone. */
function flames(fires: { at: THREE.Vector3; size: number }[]): THREE.InstancedMesh {
  const geometry = new THREE.CylinderGeometry(0.35, 1.5, 6.5, 14, 6, true).translate(0, 3.1, 0);
  const material = fireMaterial({ low: 0xffd98a, high: 0xff7a1c, blue: 0x3d7dff, speed: 1.6, twist: 0, turns: 3, tall: 3 });
  const mesh = new THREE.InstancedMesh(geometry, material, fires.length);
  fires.forEach(({ at, size }, i) => mesh.setMatrixAt(i, new THREE.Matrix4().compose(at, new THREE.Quaternion(), v(size, size, size))));
  mesh.computeBoundingSphere();
  return mesh;
}

/** Nothing grows through the court: boxes across it, turned a little further each, that together make a disc. */
export function courtPrints(): { print: { inverse: THREE.Matrix4; low: THREE.Vector3; high: THREE.Vector3 }; centre: THREE.Vector3; radius: number }[] {
  const n = 6, half = (Math.PI / n) / 2, long = ARENA.radius * Math.cos(half), wide = ARENA.radius * Math.sin(half);
  return Array.from({ length: n }, (_, i) => ({
    print: { inverse: new THREE.Matrix4().makeRotationY((i / n) * Math.PI).setPosition(COURT_AT).invert(), low: v(-long, -ARENA.deep, -wide), high: v(long, 1.5, wide) },
    centre: COURT_AT, radius: ARENA.radius + ARENA.deep / 2,
  }));
}

/** What fills each bay of the row, from the court's left to its right. */
const BAYS = ['stall', 'stall', 'mess', 'mess', 'forge'] as const;
const BAY = 7;
/** The row stands at the back of the amphitheatre's floor, before the lowest seats, and looks out over it at the rings. */
const ROW = new THREE.Matrix4().setPosition(COURT_AT.x, COURT_AT.y, COURT_AT.z - 22.5);

/** Everything on the court, in metres from the middle of the row's front: x along the buildings, z out to the open side. Its scenes play round the
 * middle of the floor, so nobody works or walks within 16 m of (0, 29.5),
 * nor in the lane, 20 m wide, by which dragons come in from the open edge. */
export function courtyard() {
  const at = (piece: string, x: number, z: number, degrees = 0, y = 0, mirror = false): Placed => {
    const p = placed(piece, v(x, y, z), THREE.MathUtils.degToRad(degrees), mirror ? [-1, 1, 1] : 1);
    return { piece, matrix: ROW.clone().multiply(p.matrix) };
  };
  const bay = (i: number) => (i - 2) * BAY, half = (BAYS.length * BAY) / 2;
  const stone = [...BAYS.flatMap((fill, i) => [at('bay', bay(i), 0), at(fill, bay(i), 0)]), at('side_wall', half, 0), at('side_wall', -half, 0, 0, 0, true)];
  const cloth: Placed[] = [], lights: { at: THREE.Vector3; strength: number }[] = [], fires: { at: THREE.Vector3; size: number }[] = [];
  const spot = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(ROW);
  for (let i = 0; i <= BAYS.length; i++) cloth.push(at('pennon', bay(i) - BAY / 2, 0.62, 0, 7.55));
  for (const [x, z] of [[-10.5, 1.6], [-3.5, 1.6], [3.5, 1.6], [10.5, 1.6], [-21, 24], [21, 24]] as const) {
    stone.push(at('standard', x, z));
    lights.push({ at: spot(x, 2.35, z), strength: 7 });
    fires.push({ at: spot(x, 1.82, z), size: 0.16 });
  }
  for (const i of [2, 3]) lights.push({ at: spot(bay(i), 1.35, -4.1), strength: 3.5 });
  lights.push({ at: spot(bay(4), 1.35, -7.2), strength: 6 });
  const stands = [at('stand', 9, 3.4, 8), at('stand', 13, 3.2, -5), at('stand', 17, 3.4, -12)];
  const props = [at('barrels', 18.2, 0.4, 0), at('BUCKET', -9.9, -1.4, 0), at('BUCKET', -16.4, 0.9, 40), at('TUB', -6.1, 1.2, 0), at('STOOL', 11.6, -2.6, 0), at('CRATE', 7.6 + 3.1, -5.2, 10), at('CHEST', 16.4, -8.1, 180), at('BASKET', -10.7, -7.7, 30), at('BARREL', 2.6 + 0.4, -7.9, 0), at('BARREL', 3.0, -7.0, 90)];

  const facing = THREE.MathUtils.degToRad;
  const post = (x: number, z: number, degrees: number, clip: string, more: Partial<Post> = {}): Post => ({ at: spot(x, 0, z), heading: facing(degrees), clip, ...more });
  const posts: Post[] = [
    post(bay(0) - 0.9, -2.9, 200, 'gut'), post(-6.1, 2.1, 180, 'gut'), post(bay(2) - 0.95, -3.4, 90, 'sit_talk'), post(bay(2) + 0.95, -3.2, -90, 'sit'), post(bay(3) + 0.95, -5.1, -90, 'sit_talk'),
    post(bay(4) + 1.35, -3.3, 180, 'hammer', { holds: 'mallet' }), post(bay(4) - 0.6, -5.7, 185, 'gut'), post(3.6, 6.4, 40, 'talk'), post(4.5, 7.3, 220, 'listen'), post(-23, 14, 60, 'idle'), post(-22.6, 32, 20, 'idle'),
  ];
  const rounds: Round[] = [
    { way: [spot(-9.8, 0, -2.2), spot(-9.4, 0, 2.6), spot(-12.6, 0, 3.6), spot(-15.9, 0, 1.8), spot(-16.2, 0, -1.6)], holds: 'bucket', rest: 6 },
    { way: [spot(8.8, 0, -2.4), spot(6.2, 0, 0.4), spot(5.6, 0, 4.4), spot(0, 0, 4.4), spot(-1.7, 0, 0.6)], holds: 'crate', rest: 7 },
    { way: [spot(-15, 0, 9), spot(-19, 0, 20), spot(-19.5, 0, 31), spot(-17, 0, 39), spot(-13.5, 0, 45.5)], rest: 9 },
  ];
  // One sleeps rolled up, the other lies with its head towards the court
  const beds: Bed[] = [{ at: spot(bay(0) + 0.2, 0.2, -5.4), heading: facing(50), asleep: true }, { at: spot(bay(1), 0.2, -5.2), heading: facing(-14), asleep: false }];
  return { beds, forge: spot(bay(4), 0, -7.2), stone: [...stone, ...stands], cloth, lights, fires, props: props.map((p) => ({ ...p, piece: p.piece.toLowerCase() })), stands, posts, rounds, shelters: [-1.6, -0.6, 0.6, 1.6, -2.4, 2.4].flatMap((x) => [spot(bay(2) + x, 0, -8), spot(bay(3) + x, 0, -8)]) };
}

/** For scenes: where the saddle, the tail fin and the winch lie on their stands, and the fire of the forge. */
export function armoury(): { saddle: THREE.Vector3; fin: THREE.Vector3; winch: THREE.Vector3; forge: THREE.Vector3 } {
  const { stands, forge } = courtyard(), [saddle, fin, winch] = stands.map(({ matrix }) => new THREE.Vector3().setFromMatrixPosition(matrix)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  return { saddle, fin, winch, forge };
}

/** Pieces that a scene has taken off their stands. */
export const TACK: { taken: readonly ('saddle' | 'fin' | 'winch')[] } = { taken: [] };

/** The riders' gear on its stands: a saddle, a tail fin, a winch. */
async function gear(stands: readonly Placed[]): Promise<THREE.Group> {
  const all = new THREE.Group();
  const models = await Promise.all(['gear_saddle', 'gear_tail_fin', 'gear_winch'].map((name) => loadAsset(name)));
  models.forEach(({ scene }, i) => {
    const stand = stands[i], model = scene.clone();
    if (!stand) return;
    model.traverse((node) => { if (/_LOD[02-9]/.test(node.name)) node.visible = false; });
    const box = new THREE.Box3().setFromObject(model), middle = box.getCenter(new THREE.Vector3());
    model.position.sub(middle).setY(1.16 - box.min.y - (i === 0 ? 0.35 : 0.05));
    const holder = new THREE.Group();
    holder.add(model);
    holder.applyMatrix4(stand.matrix);
    all.add(holder);
  });
  return all;
}

/** The Aether Ring: plate 12's citadel, with three rings. What only those who land there see comes with buildCourtyard. */
export async function buildAcademy(): Promise<WorldPart> {
  const court = courtyard();
  const kit = await loadKit('arch_stone');
  const object = new THREE.Group();
  const rings = new Buildings(kit, ringSegments(), [170, 620]);
  const arena = await buildCourt(COURT_AT);
  const stabled = new Stabled(court.beds);
  object.add(rings, arena.object, stabled);
  LAMPS.add(court.lights);
  let towers: Buildings, crowd: Spectators | undefined;
  return {
    object,
    *erect() {
      const { items, cloth, fires } = layOut(new Surveyor(object.parent));
      object.add(towers = new Buildings(kit, items, [130, 700], { hideAt: 90 }), flags(kit, cloth), flames([...fires, ...court.fires]));
      const benches = items.find((i) => i.piece === 'amphitheatre');
      if (benches) object.add(crowd = new Spectators(new THREE.Vector3().setFromMatrixPosition(benches.matrix)));
      object.parent?.traverse((node) => { if (node instanceof PlantCards) node.weed(COURT_AT, ARENA.radius + 15, 30); });
    },
    update(camera, time) {
      windTime.value = time;
      towers.update(camera);
      rings.update(camera);
      stabled.update(camera, time);
      crowd?.update(time, camera);
      arena.choose(camera);
    },
  };
}

/** Stalls, forge and mess on the court, with those who work there. */
export async function buildCourtyard(): Promise<WorldPart> {
  const court = courtyard(), object = new THREE.Group();
  const [close, props, models, tack] = await Promise.all([loadKit('arch_court'), loadKit('arch_props'), Folk.models(), gear(court.stands)]);
  close.cloth.positionNode = swaying(attribute<'float'>('slack', 'float') as unknown as THREE.Node<'float'>, 0.3);
  object.add(tack);
  let parts: Buildings[] = [], folk: Folk;
  return {
    object,
    *erect() {
      parts = [yield* Buildings.rise(close, court.stone, [16, 90], { hideAt: 200 })];
      parts.push(yield* Buildings.rise(props, court.props.filter((p) => props.has(p.piece)), [5, 22], { hideAt: 70, slight: true }));
      yield* Folk.rehearse(models);
      object.add(...parts, flags(close, court.cloth, 0, 'line'), folk = new Folk(models, props, court.posts, court.rounds, court.shelters, RIDERS));
    },
    update(camera, time) {
      for (const part of parts) part.update(camera);
      folk.update(time, camera);
      tack.children.forEach((piece, i) => { piece.visible = !TACK.taken.includes((['saddle', 'fin', 'winch'] as const)[i]!); });
      tack.visible = camera.position.distanceTo(tack.children[0]!.position) < 60;
    },
  };
}
