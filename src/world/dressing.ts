import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, fract, fwidth, hash, length, max, min, mix, normalMap, positionLocal, positionWorld, screenCoordinate, sin, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HERO_LAYER } from '../rendering/atmosphere';
import { AIR } from '../light/worldField';
import { mergePieces, placed, windTime, type Kit, type Placed } from './architecture';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** One thing in a group: [piece, metres along, up and outwards, degrees], and how far it is tipped over. */
type Item = readonly [piece: string, x: number, y: number, z: number, degrees?: number, tip?: number];

/** Things that belong together, as people leave them. Outwards (+z) is the edge of the deck. Names in capitals come from the props kit. */
export const GROUPS = {
  stores: [
    ['BARREL', -1.6, 0, 0, 20], ['BARREL', -0.72, 0, 0.12, 130], ['BARREL', -1.18, 0, -0.78, 250], ['BARREL', -2.55, 0.415, 0.5, 74, 90],
    ['CRATE', 0.35, 0, -0.35, 84], ['CRATE', 0.32, 0.392, -0.4, 97], ['CHEST', 0.45, 0, 0.5, -8], ['sacks', 1.55, 0, -0.35, 15], ['BUCKET', -0.1, 0, 0.95, 40], ['coil', 2.1, 0, 0.75, 80], ['MALLET', 0.36, 0.45, 0.46, 60, 90],
  ],
  barrels: [['BARREL', 0, 0, 0, 70], ['BARREL', 0.88, 0, 0.1, 10], ['TUB', 0.35, 0, 0.92, 0], ['BUCKET', -0.62, 0, 0.55, 200]],
  landing: [
    ['table', 0, 0, 0, 0], ['TUB', -1.75, 0, 0.35, 30], ['catch', -1.75, 0.25, 0.35, 0], ['TUB', 1.8, 0, -0.1, 100], ['catch', 1.8, 0.2, -0.1, 120], ['BASKET', 0.35, 0, 0.85, 12], ['catch', 0.35, 0.06, 0.85, 50], ['BUCKET', -0.75, 0, 0.72, 0],
    ['BUCKET', -1.35, 0, 1.0, 150], ['AXE', 0.95, 0.915, 0.12, 100, 90],
  ],
  mending: [['bench', 0, 0, -0.6, 4], ['STOOL', 1.5, 0, 0.25, 30], ['BASKET', -1.35, 0, -0.35, 70], ['coil', 1.45, 0, -0.75, 200], ['MALLET', 0.5, 0.49, -0.6, 20, 90]],
  boatyard: [['boat', 0, 0, 0, 0], ['tar', 0.9, 0, 1.65, 20], ['BUCKET', 1.7, 0, 1.25, 80], ['STOOL', -0.7, 0, 1.35, 10], ['AXE', -0.68, 0.41, 1.36, 60, 90], ['coil', -2.5, 0, 1.3, 0]],
  washday: [['laundry', 0, 0, 0, 0], ['TUB', 1.2, 0, 0.8, 0], ['BASKET', 0.4, 0, 0.95, 30], ['BUCKET', 1.85, 0, 1.1, 0]],
  hearth: [['logs', 0, 0, 0, 0], ['AXE', 1.55, 0, 0.35, 40, 18], ['BUCKET', -1.4, 0, 0.3, 0], ['BASKET', 1.6, 0, -0.1, 80]],
} as const satisfies Record<string, readonly Item[]>;

function lie([piece, x, y, z, degrees = 0, tip = 0]: Item): Placed {
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(tip), THREE.MathUtils.degToRad(degrees), 0, 'YXZ'));
  return { piece: piece.toLowerCase(), matrix: new THREE.Matrix4().compose(v(x, y, z), turn, v(1, 1, 1)) };
}

const isProp = ([piece]: Item) => piece === piece.toUpperCase();

/** Teach both kits a group of its own, laid out from groups and single things. */
export function composeQuay(near: Kit, props: Kit, name: string, items: readonly Placed[]): void {
  for (const kit of [near, props]) {
    const share = items.filter((i) => kit.has(i.piece));
    if (share.length) kit.compose(name, share);
  }
}

/** Teach both kits the groups. Each then has() the ones that it holds a share of. */
export function composeGroups(near: Kit, props: Kit): void {
  for (const [name, items] of Object.entries(GROUPS) as [string, readonly Item[]][]) {
    const wood = items.filter((i) => !isProp(i)).map(lie), scanned = items.filter(isProp).map(lie);
    if (wood.length) near.compose(name, wood);
    if (scanned.length) props.compose(name, scanned);
  }
}

/** Knotted twine, drawn by its pattern alone on a plain sheet: two centimetres from knot to knot, laid diagonally. */
export function netMaterial(loose: boolean): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.95 });
  const at = uv().toVar(); // in metres; see net_sheet in near.py
  const mesh = 0.05, twine = 0.09;
  const across = vec2(at.x.add(at.y), at.x.sub(at.y)).div(mesh).toVar();
  const wide = fwidth(across).toVar();
  const thread = (x: THREE.Node<'float'>, w: THREE.Node<'float'>) => smoothstep(float(twine).add(w), float(twine).sub(w.mul(0.4)), fract(x).sub(0.5).abs().oneMinus().sub(0.5));
  const threads = max(thread(across.x as THREE.Node<'float'>, wide.x.min(0.5) as THREE.Node<'float'>), thread(across.y as THREE.Node<'float'>, wide.y.min(0.5) as THREE.Node<'float'>));
  // Where the pattern is finer than the pixels, as much is drawn as the threads cover on average
  const solid = length(uv()).lessThan(0.01); // the body of a heap
  const share = solid.select(1, mix(threads, float(0.34), smoothstep(0.35, 0.8, max(wide.x, wide.y))));
  material.alphaTest = 0.5;
  // The camera may back into a net: it opens before the eye instead of filling the picture
  const clear = smoothstep(0.9, 2.4, length(positionWorld.sub(cameraPosition)));
  material.opacityNode = share.mul(clear).add(hash(screenCoordinate.x.add(screenCoordinate.y.mul(1733))).sub(0.5).mul(smoothstep(0.12, 0.5, max(wide.x, wide.y)))).clamp(0, 1);
  const masks = attribute<'vec4'>('color', 'vec4');
  material.colorNode = vec3(0.175, 0.148, 0.118).mul(masks.b.mul(1.6).add(0.2)).mul(masks.r).mul(sin(at.x.mul(3)).mul(0.12).add(1));
  if (loose) material.positionNode = swaying(attribute<'float'>('slack', 'float') as unknown as THREE.Node<'float'>);
  return material;
}

/** Cloth and nets on a line: the wind fills them from below, and they swing back in a lull. light: 1 for linen, less for what is heavy. */
export function swaying(slack: THREE.Node<'float'>, light = 1): THREE.Node<'vec3'> {
  const wind = AIR.blow(positionLocal as unknown as THREE.Node<'vec3'>).toVar();
  const wave = sin(windTime.mul(3.1).add(positionLocal.x.mul(2.1)).add(positionLocal.z.mul(1.7)).sub(slack.mul(2.2)));
  const push = slack.mul(min(slack, 1.2)).mul(wave.mul(0.35).add(0.75)).mul(0.042 * light);
  return positionLocal.add(vec3(wind.x.mul(push), slack.mul(slack).mul(wind.length()).mul(0.006 * light * light), wind.y.mul(push))) as unknown as THREE.Node<'vec3'>;
}

// --- the cranes ------------------------------------------------------------------------------------------------------

/** In the crane's own metres, as in near.py: y up, z outwards. */
const DRUM = v(0, 1.6, -0.95), TIP = v(0, 9.4, 9.5), HOOK = v(0, 0, 9.82), DRUM_SIZE = 0.21, SHEAVE_SIZE = 0.28;
/** Metres below and above the deck between which the tray travels, and its speed. */
const LOW = -34, HIGH = 1.1, PACE = 1.15;
/** Seconds at the top, where it is emptied, and at the bottom. */
const EMPTYING = 16, LOADING = 9;
const TRIP = (HIGH - LOW) / PACE, ROUND = 2 * TRIP + EMPTYING + LOADING;

/** Height of the tray over the deck at a time. It starts and stops gently. */
export function trayAt(time: number): number {
  let t = ((time % ROUND) + ROUND) % ROUND;
  const ride = (x: number) => { const k = THREE.MathUtils.clamp(x / TRIP, 0, 1), e = 0.04; return k < e ? (k * k) / (2 * e) / (1 - e) : k > 1 - e ? 1 - ((1 - k) ** 2) / (2 * e) / (1 - e) : (k - e / 2) / (1 - e); };
  if (t < EMPTYING) return HIGH;
  t -= EMPTYING;
  if (t < TRIP) return HIGH + (LOW - HIGH) * ride(t);
  t -= TRIP;
  if (t < LOADING) return LOW;
  return LOW + (HIGH - LOW) * ride(t - LOADING);
}

const matrix = new THREE.Matrix4(), turned = new THREE.Matrix4(), hung = new THREE.Matrix4();

/** What feet meet on a tray: its floor, the barrel, the crate and the basket. */
function trayShape(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.BoxGeometry(2.16, 0.18, 1.7).translate(0, -0.09, 0), new THREE.BoxGeometry(0.62, 0.9, 0.62).translate(-0.45, 0.45, -0.25),
    new THREE.BoxGeometry(0.75, 0.42, 0.55).translate(0.5, 0.21, 0), new THREE.BoxGeometry(0.45, 0.3, 0.45).translate(-0.4, 0.15, 0.45),
  ])!;
}

/** What moves on every crane: drum, wheel, tray and rope. The rope really runs: its strands travel, over the wheel and round the drum. */
export class Cranes extends THREE.Group {
  private readonly parts: { drum: THREE.InstancedMesh; sheave: THREE.InstancedMesh; load: THREE.InstancedMesh; cargo: THREE.InstancedMesh; line: THREE.InstancedMesh; fall: THREE.InstancedMesh };
  private readonly runs: THREE.InstancedBufferAttribute;
  /** Never drawn. The collider looks where they are. */
  private readonly solids: THREE.Mesh[];

  constructor(near: Kit, props: Kit, private readonly at: readonly THREE.Matrix4[]) {
    super();
    const n = at.length, own = (piece: string) => mergePieces(near, [placed(piece, v(0, 0, 0))], 0, v(0, 0, 0));
    const several = (geometry: THREE.BufferGeometry, material: THREE.Material, shades = false) => {
      const mesh = new THREE.InstancedMesh(geometry, material, n);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.castShadow = shades;
      if (shades) mesh.layers.enable(HERO_LAYER);
      this.add(mesh);
      return mesh;
    };
    const shape = trayShape();
    this.solids = at.map((crane) => {
      const solid = new THREE.Mesh(shape);
      solid.visible = solid.matrixAutoUpdate = false;
      solid.matrix.multiplyMatrices(crane, turned.makeTranslation(HOOK.x, HIGH, HOOK.z));
      solid.userData.solid = solid.userData.moves = true;
      this.add(solid);
      return solid;
    });
    this.runs = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2);
    const strand = ropeMaterial(near);
    const cargo = mergePieces(props, ([['BARREL', -0.45, 0.03, -0.25, 0], ['CRATE', 0.5, 0.03, 0, 5], ['BASKET', -0.4, 0.03, 0.45, 80]] as const).map((i) => lie(i)), 1, v(0, 0, 0));
    // From the drum to the wheel at the tip, and from there down to the hook
    const from = DRUM.clone().add(v(0, DRUM_SIZE, 0)), to = TIP.clone().add(v(0, 0.28, 0));
    const line = ropeTube(to.clone().sub(from).length(), 0.022, 1);
    line.applyMatrix4(new THREE.Matrix4().compose(from, new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), to.clone().sub(from).normalize()), v(1, 1, 1)));
    const fall = ropeTube(1, 0.022, 0).rotateX(Math.PI);
    for (const g of [line, fall]) g.setAttribute('run', this.runs);
    this.parts = {
      drum: several(own('drum'), near.material, true), sheave: several(own('sheave'), near.material), load: several(own('load'), near.material, true), cargo: several(cargo, props.material),
      line: several(line, strand), fall: several(fall, strand),
    };
  }

  update(time: number, camera: THREE.Camera): void {
    const { drum, sheave, load, cargo, line, fall } = this.parts, all = [drum, sheave, load, cargo, line, fall];
    let shown = 0, nearest = Infinity;
    this.at.forEach((crane, i) => {
      const far = Math.hypot(crane.elements[12]! - camera.position.x, crane.elements[13]! - camera.position.y, crane.elements[14]! - camera.position.z);
      nearest = Math.min(nearest, far);
      if (far > 140) return;
      const height = trayAt(time + i * 23), out = height - HIGH, k = shown++;
      const put = (mesh: THREE.InstancedMesh, local: THREE.Matrix4) => mesh.setMatrixAt(k, matrix.multiplyMatrices(crane, local));
      put(drum, turned.makeRotationX(out / DRUM_SIZE).setPosition(DRUM));
      put(sheave, turned.makeRotationX(-out / SHEAVE_SIZE).setPosition(TIP));
      put(line, turned.identity());
      // The tray swings a little under the wheel, more slowly the longer its rope
      const top = TIP.y, long = top - height, slow = Math.sqrt(9.8 / Math.max(long, 2)), sway = 0.035 / (1 + long * 0.05);
      hung.makeRotationFromEuler(new THREE.Euler(Math.sin(time * slow) * sway, Math.sin(time * 0.21 + i) * 0.22, Math.cos(time * slow * 0.93 + 1) * sway * 0.8, 'XZY')).setPosition(HOOK.x, top, HOOK.z);
      put(load, turned.copy(hung).multiply(new THREE.Matrix4().makeTranslation(0, -long, 0)));
      put(cargo, turned);
      const solid = this.solids[i]!;
      solid.matrixWorld.copy(solid.matrix.copy(matrix));
      const rope = long - 2.66;
      put(fall, turned.copy(hung).multiply(new THREE.Matrix4().makeScale(1, rope, 1)));
      this.runs.setXY(k, out, rope);
    });
    for (const mesh of all) {
      // From the air only the tray on its rope is seen to move
      mesh.count = nearest > 45 && mesh !== load && mesh !== fall ? 0 : shown;
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.runs.needsUpdate = true;
  }
}

/** A tube along +y. known: 1 if its length stays the same, 0 if it is stretched to the length that run.y gives. */
function ropeTube(long: number, radius: number, known: 0 | 1): THREE.BufferGeometry {
  const tube = new THREE.CylinderGeometry(radius, radius, long, 7, 1, true).translate(0, long / 2, 0);
  return tube.setAttribute('span', new THREE.Float32BufferAttribute(new Float32Array(tube.attributes.position!.count).fill(long * known), 1));
}

/** Rope from the near sheet, whose strands move along by run.x metres. run.y is its length where the model is 1 m long and stretched. */
function ropeMaterial(near: Kit): THREE.MeshStandardNodeMaterial {
  const { map, normalMap: bumps } = near.material as unknown as THREE.MeshPhysicalNodeMaterial;
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  const run = attribute<'vec2'>('run', 'vec2'), long = attribute<'float'>('span', 'float');
  const high = uv().y.mul(long.greaterThan(0).select(long, run.y));
  // Where the rope lies on the sheet, as near_sheet.py packs it (texture v runs downwards here)
  const low = 1 - 0.3759765625, tall = 0.03125;
  const at = vec2(high.add(run.x).mul(1.1), uv().x.mul(2).fract().sub(0.5).abs().mul(2).mul(tall * 0.94).add(low + tall * 0.03));
  material.colorNode = texture(map!, at).rgb.mul(1.15);
  material.normalNode = normalMap(texture(bumps!, at));
  return material;
}
