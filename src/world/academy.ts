import * as THREE from 'three/webgpu';
import { Buildings, fireMaterial, flags, loadKit, placed, showShadowCasters, Surveyor, windTime, type Placed } from './architecture';
import type { WorldPart } from './index';
import { rootOf } from './skarhold';
import { ZONES } from './zones';

const [dx, dz] = ZONES.academy.centre;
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
  const ground = (x: number, z: number, expected: number) => v(x, survey.ground(x, z, expected), z);
  const cloth: Placed[] = [];
  const fires: { at: THREE.Vector3; size: number }[] = [];
  const brazier = (at: THREE.Vector3, size: number): Placed => {
    fires.push({ at: at.clone().setY(at.y + 5.1 * size), size });
    return placed('brazier', at, 0, size);
  };
  const tower = (at: THREE.Vector3, size: number, turn = 0): Placed => {
    cloth.push(placed('banner', v(at.x + Math.sin(turn) * 7.9 * size, at.y + 30 * size, at.z + Math.cos(turn) * 7.9 * size), turn, size * 0.62));
    return placed('tower', at, turn, size);
  };

  // The two rim isles mirror each other: a great tower against the ring, a lesser one, steps and braziers.
  const rims = [-1, 1].map((side) => {
    const x = dx + side * 520, z = dz + 260, top = 1583;
    const spot = (ox: number, oz: number) => ground(x - side * ox, z + oz, top);
    const items = [
      tower(spot(-20, -75), 2.0, side * -0.25), tower(spot(95, -70), 1.35, side * 0.3), tower(spot(-125, 30), 1.1),
      placed('stairs', spot(38, -48).add(v(0, -1, 0)), side * -0.3, 1.5),
      brazier(spot(20, 105), 1.9), brazier(spot(105, 75), 1.6), brazier(spot(-70, 95), 1.6), brazier(spot(130, 10), 1.3),
    ];
    return { items, side, landing: spot(128, -88) };
  });

  // The back isle carries the amphitheatre, open towards the view.
  const arena = ground(dx, dz - 300, 1540);
  const wedge = 1.75;
  const theatre = Array.from({ length: 10 }, (_, i) => {
    const a = THREE.MathUtils.degToRad((i - 4.5) * 20);
    return placed('amphitheatre', arena, a, wedge);
  });
  const heart = [
    ...[-1, 1].map((s) => tower(ground(dx + s * 135, dz - 270, 1540), 1.7, -s * 0.2)),
    ...[-1, 1].map((s) => brazier(ground(dx + s * 62, dz - 215, 1540), 1.7)),
    brazier(arena.clone(), 2.2),
    placed('stairs', ground(dx, dz - 105, 1535).add(v(0, -3, 0)), 0, 1.8),
  ];

  // Arched bridges from each rim isle, over the foot of the middle ring, to the back isle.
  const bridges = rims.map(({ landing, side }) => {
    const pier = v(dx + side * 226, 1572, dz);
    const end = ground(dx + side * 180, dz - 190, 1540).add(v(0, 3, 0));
    return [...bridge(landing.clone().add(v(0, 3, 0)), pier, 2), ...bridge(pier, end, 1)];
  });

  // Banners hang inside the crowns of the rings.
  for (const { at, radius, turn } of RINGS) {
    for (const a of [-0.62, -0.31, 0.31, 0.62]) {
      const r = radius * (297 / MODEL_RADIUS);
      const local = v(Math.sin(a) * r, Math.cos(a) * r, 0).applyAxisAngle(v(0, 1, 0), turn);
      cloth.push(placed('banner', local.add(v(...at)), turn, 2.6));
    }
  }
  return { items: [...rims.flatMap((r) => r.items), ...theatre, ...heart, ...bridges.flat()], cloth, fires };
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

/** The Aether Ring: plate 12's citadel, with three rings. */
export async function buildAcademy(): Promise<WorldPart> {
  const kit = await loadKit('arch_stone');
  const object = new THREE.Group();
  const rings = new Buildings(kit, ringSegments(), [170, 620]);
  object.add(rings);
  let citadel: Buildings | undefined;
  return {
    object,
    update(camera, time) {
      windTime.value = time;
      if (!citadel) {
        const { items, cloth, fires } = layOut(new Surveyor(object.parent, object));
        citadel = new Buildings(kit, items, [130, 700]);
        object.add(citadel, flags(kit, cloth), flames(fires));
        showShadowCasters(rootOf(object));
      }
      citadel.update(camera);
      rings.update(camera);
    },
  };
}
