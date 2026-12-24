import * as THREE from 'three/webgpu';
import { attribute, float, fract, max, mix, positionGeometry, positionLocal, sin, smoothstep, step, uniform, vec3 } from 'three/tsl';
import { RIDERS } from './folk';
import { rng } from './noise';

/** The benches of the amphitheatre, as pipeline/blender/arch/aether.py builds them: how far out the first starts and the last ends, how high they climb. */
const BENCH = { rows: 14, from: 34, to: 60, foot: 1.6, climb: 15, lip: 0.25 };
/** Nobody sits where the row of buildings stands in the way, nor at the very ends. In degrees to either side of the middle. */
const SIDES = [27, 82] as const;
/** Metres from which they are too small to see. */
const SHOWN = 420;

/** For scenes: 0 is a quiet crowd in which one or another stands up and waves, 1 has them all on their feet. */
export const CROWD = { cheer: 0 };

/** Corners of a tapered block: its middle, half width and half depth at the foot and at the top. */
type End = readonly [x: number, y: number, z: number, wide: number, deep: number];
/** One part of the body, sitting and standing. */
interface Part { sit: readonly [End, End]; stand: readonly [End, End]; cloth: 0 | 1; colour: number; hand?: 0 | 1 }
const SKIN = 0xb5815f, HAIR = 0x2b1d14, TROUSERS = 0x3a2f27, WOOL = 0x6f665c;
/** Feet at 0 when standing. Sitting, 0 is the bench, and the shins hang down before it. +z looks ahead. */
const PARTS: readonly Part[] = [
  { sit: [[0, 0.02, 0, 0.17, 0.12], [0, 0.55, -0.02, 0.21, 0.11]], stand: [[0, 0.78, 0, 0.16, 0.11], [0, 1.45, 0, 0.21, 0.11]], cloth: 1, colour: WOOL },
  { sit: [[0, 0.6, 0.02, 0.075, 0.09], [0, 0.8, 0.02, 0.085, 0.1]], stand: [[0, 1.5, 0.02, 0.075, 0.09], [0, 1.7, 0.02, 0.085, 0.1]], cloth: 0, colour: SKIN },
  { sit: [[0, 0.72, -0.02, 0.1, 0.11], [0, 0.88, -0.01, 0.07, 0.08]], stand: [[0, 1.62, -0.02, 0.1, 0.11], [0, 1.78, -0.01, 0.07, 0.08]], cloth: 0, colour: HAIR },
  { sit: [[0, -0.42, 0.42, 0.15, 0.07], [0, 0.12, 0.4, 0.17, 0.08]], stand: [[0, 0, 0.02, 0.15, 0.09], [0, 0.42, 0.01, 0.15, 0.09]], cloth: 0, colour: TROUSERS },
  { sit: [[0, 0.08, 0.46, 0.17, 0.07], [0, 0.09, 0.02, 0.18, 0.08]], stand: [[0, 0.4, 0.01, 0.15, 0.09], [0, 0.84, 0, 0.17, 0.1]], cloth: 0, colour: TROUSERS },
  { sit: [[-0.2, 0.17, 0.27, 0.045, 0.05], [-0.25, 0.52, 0, 0.055, 0.06]], stand: [[-0.27, 0.82, 0.05, 0.045, 0.05], [-0.25, 1.42, 0, 0.055, 0.06]], cloth: 1, colour: WOOL },
  { sit: [[0.2, 0.17, 0.27, 0.045, 0.05], [0.25, 0.52, 0, 0.055, 0.06]], stand: [[0.36, 2.02, 0.06, 0.045, 0.05], [0.25, 1.42, 0, 0.055, 0.06]], cloth: 1, colour: WOOL, hand: 1 },
];
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;

/** Some seventy triangles for a whole person, in two poses. Faces that lie inside the body are left out. */
export function figure(): THREE.BufferGeometry {
  const sit: number[] = [], stand: number[] = [], tint: number[] = [], look: number[] = [], index: number[] = [], c = new THREE.Color();
  for (const part of PARTS) {
    const first = sit.length / 3;
    c.set(part.colour);
    for (const end of [0, 1] as const) for (const [sx, sz] of CORNERS) {
      for (const [out, pose] of [[sit, part.sit], [stand, part.stand]] as const) {
        const [x, y, z, wide, deep] = pose[end];
        out.push(x + sx * wide, y, z + sz * deep);
      }
      tint.push(c.r, c.g, c.b);
      // Whether it takes the colour of the clothes, and how much of a wave it follows
      look.push(part.cloth, part.hand && !end ? 1 : 0);
    }
    for (let k = 0; k < 4; k++) {
      const a = first + k, b = first + ((k + 1) % 4);
      index.push(a, a + 4, b, b, a + 4, b + 4);
    }
    index.push(first + 4, first + 7, first + 5, first + 5, first + 7, first + 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(sit, 3));
  g.setAttribute('upright', new THREE.Float32BufferAttribute(stand, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  g.setAttribute('look', new THREE.Float32BufferAttribute(look, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Where people sit, in metres from the middle of the arena: in small groups with gaps between them. */
export function seats(): { at: THREE.Vector3; heading: number }[] {
  const random = rng(812), out: { at: THREE.Vector3; heading: number }[] = [], deep = (BENCH.to - BENCH.from) / BENCH.rows;
  for (const side of [-1, 1]) for (let row = 3; row < 12; row++) {
    const far = BENCH.from + deep * row - BENCH.lip + 0.2, y = BENCH.foot + (BENCH.climb * (row + 1)) / BENCH.rows;
    let along = SIDES[0] + random() * 14;
    while (along < SIDES[1]) {
      const group = 1 + Math.floor(random() * 3.4);
      for (let i = 0; i < group && along < SIDES[1]; i++) {
        const a = THREE.MathUtils.degToRad(along) * side;
        out.push({ at: new THREE.Vector3(Math.sin(a) * far, y, -Math.cos(a) * far), heading: -a + (random() - 0.5) * 0.3 });
        along += THREE.MathUtils.radToDeg((0.72 + random() * 0.25) / far);
      }
      along += 7 + random() * 19;
    }
  }
  return out;
}

/** Cadets on the benches of the amphitheatre, all in one drawing. */
export class Spectators extends THREE.Group {
  private readonly clock = uniform(0);
  private readonly cheer = uniform(0);
  private last = 0;

  constructor(private readonly middle: THREE.Vector3) {
    super();
    const places = seats(), geometry = figure(), random = rng(55), who = new THREE.InstancedBufferAttribute(new Float32Array(places.length * 2), 2);
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, flatShading: true });
    const look = attribute<'vec2'>('look', 'vec2'), one = attribute<'vec2'>('who', 'vec2'), phase = one.x, eager = one.y;
    // One in four gets up now and then, for a few seconds of every half minute. In a cheer all do, one after another
    const turn = fract(this.clock.div(phase.mul(14).add(24)).add(phase.mul(7.3)));
    const own = smoothstep(0, 0.025, turn).mul(smoothstep(0.2, 0.17, turn)).mul(step(0.75, eager));
    const up = max(own, smoothstep(phase.mul(0.7), phase.mul(0.7).add(0.3), this.cheer)).toVar();
    const wave = sin(this.clock.mul(phase.mul(3).add(6)).add(phase.mul(40))).mul(0.2).mul(look.y).mul(up);
    const lean = sin(this.clock.mul(phase.mul(0.5).add(0.5)).add(phase.mul(60))).mul(0.03).mul(positionGeometry.y.max(0));
    // The place of each has been worked into positionLocal already. They all stand upright, so only the turn is still to be made
    const change = attribute<'vec3'>('upright', 'vec3').sub(positionGeometry).mul(up).add(vec3(wave.add(lean), float(0), float(0))).toVar();
    const facing = attribute<'vec2'>('facing', 'vec2');
    material.positionNode = positionLocal.add(vec3(change.x.mul(facing.y).add(change.z.mul(facing.x)), change.y, change.z.mul(facing.y).sub(change.x.mul(facing.x))));
    material.colorNode = attribute<'vec3'>('color', 'vec3').mul(mix(vec3(1), attribute<'vec3'>('dye', 'vec3'), look.x)) as unknown as THREE.Node<'vec3'>;
    const mesh = new THREE.InstancedMesh(geometry, material, places.length), m = new THREE.Matrix4();
    const facings = new THREE.InstancedBufferAttribute(new Float32Array(places.length * 2), 2), dyes = new THREE.InstancedBufferAttribute(new Float32Array(places.length * 3), 3);
    places.forEach(({ at, heading }, i) => {
      const dye = RIDERS[Math.floor(random() * RIDERS.length)]!, pale = 0.75 + random() * 0.6;
      mesh.setMatrixAt(i, m.makeRotationY(heading).setPosition(at));
      who.setXY(i, random(), random());
      facings.setXY(i, Math.sin(heading), Math.cos(heading));
      dyes.setXYZ(i, dye[0] * pale, dye[1] * pale, dye[2] * pale);
    });
    geometry.setAttribute('who', who).setAttribute('facing', facings).setAttribute('dye', dyes);
    mesh.receiveShadow = true;
    mesh.name = 'spectators';
    this.position.copy(middle);
    this.add(mesh);
  }

  update(time: number, camera: THREE.Camera): void {
    this.visible = camera.position.distanceTo(this.middle) < SHOWN;
    const dt = THREE.MathUtils.clamp(time - this.last, 0, 0.1);
    this.last = time;
    this.clock.value = time;
    this.cheer.value += THREE.MathUtils.clamp(CROWD.cheer - this.cheer.value, -dt * 0.7, dt * 0.9);
  }
}
