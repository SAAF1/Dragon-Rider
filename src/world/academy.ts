import * as THREE from 'three/webgpu';
import { Buildings, fireMaterial, flags, loadKit, placed, Surveyor, windTime, type Placed } from './architecture';
import { buildCourt, COURT } from './court';
import type { WorldPart } from './index';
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
    const at = COURT_AT.clone().add(v(side * (COURT.gate / 2 + 2.6), 0, Math.sqrt(COURT.radius ** 2 - (COURT.gate / 2 + 2.6) ** 2) - 2.4));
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
  const n = 6, half = (Math.PI / n) / 2, long = COURT.radius * Math.cos(half), wide = COURT.radius * Math.sin(half);
  return Array.from({ length: n }, (_, i) => ({
    print: { inverse: new THREE.Matrix4().makeRotationY((i / n) * Math.PI).setPosition(COURT_AT).invert(), low: v(-long, -COURT.deep, -wide), high: v(long, 1.5, wide) },
    centre: COURT_AT, radius: COURT.radius + COURT.deep / 2,
  }));
}

/** The Aether Ring: plate 12's citadel, with three rings. */
export async function buildAcademy(): Promise<WorldPart> {
  const kit = await loadKit('arch_stone');
  const object = new THREE.Group();
  const rings = new Buildings(kit, ringSegments(), [170, 620]);
  const court = await buildCourt(COURT_AT);
  object.add(rings, court.object);
  let citadel: Buildings | undefined;
  return {
    object,
    update(camera, time) {
      windTime.value = time;
      if (!citadel) {
        const { items, cloth, fires } = layOut(new Surveyor(object.parent));
        citadel = new Buildings(kit, items, [130, 700]);
        object.parent?.traverse((node) => { if (node instanceof PlantCards) node.weed(COURT_AT, COURT.radius + 15, 30); });
        object.add(citadel, flags(kit, cloth), flames(fires));
      }
      citadel.update(camera);
      rings.update(camera);
      court.choose(camera);
    },
  };
}
