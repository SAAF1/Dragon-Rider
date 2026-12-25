import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, clamp, cross, dot, exp, float, floor, Fn, fract, instancedBufferAttribute, int, ivec2, length, max, min, mix, normalize, positionWorld, pow, smoothstep, sqrt, step,
  texture, textureLoad, uniform, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { sprayed } from '../effects/spray';
import { fireOn } from '../light/fires';
import { AIR } from '../light/worldField';
import { overSolid, softly } from '../rendering/behind';
import { tornWater, vapour } from '../rendering/froth';
import { rng } from './noise';
import type { Placement } from './assets';
import { BROOK, buildBrooks } from './brook';
import { POOL } from './glade';
import { GLADE } from './terrainLayout';
import { fallCourse, STEPS, type Course } from './fallCourse';
import type { Shore } from './shore';
import type { Stream } from './streamBed';
import { LIGHT } from '../light/surroundings';
import { SUN } from '../rendering/sun';
import { surge } from '../rendering/surge';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type Float = THREE.Node<'float'>;

/** A path from the lip to the foot, already clear of the rock. Worked out by scatter.py. */
export interface Fall {
  width: number;
  path: [number, number, number][];
}

export interface Water {
  object: THREE.Object3D;
  update(time: number, camera: THREE.Vector3): void;
}

const COLUMNS = 5;
const LAYERS = 2;
const ROWS = 24;
/** What the loose water of a fall does: clumps ride down beside the sheets, spray bursts from ledges and foot, mist hangs and drifts. */
const CLUMP = 0, BURST = 1, MIST = 2;
/** Seconds in which the spray near the eye takes the place of what is drawn here, about as long as it hangs in the air. */
const TAKES = 2;

/** The courses of all falls as rows of numbers that the shaders read: three rows for each fall. */
class Courses {
  private readonly map: THREE.DataTexture;

  constructor(courses: Course[]) {
    const data = new Float32Array(STEPS * courses.length * 3 * 4);
    courses.forEach((c, row) => {
      for (let i = 0; i < STEPS; i++) {
        const p = c.points[i]!;
        data.set([p.x, p.y, p.z, c.speed[i]!], (row * 3 * STEPS + i) * 4);
        data.set([c.half[i]!, c.run[i]!, c.much[i]!, (i / (STEPS - 1)) * c.seconds], ((row * 3 + 1) * STEPS + i) * 4);
        data.set([c.out.x, c.out.z, c.seconds, c.arrives ? 1 : 0], ((row * 3 + 2) * STEPS + i) * 4);
      }
    });
    this.map = new THREE.DataTexture(data, STEPS, courses.length * 3, THREE.RGBAFormat, THREE.FloatType);
    this.map.needsUpdate = true;
  }

  /** Everything about a fall at a share of its seconds. Only for vertex shaders. */
  read(row: Float, share: Float) {
    const along = clamp(share, 0, 1).mul(STEPS - 1).toVar(), i = floor(min(along, STEPS - 1.001)).toVar(), part = along.sub(i);
    const at = (line: number, k: Float) => textureLoad(this.map, ivec2(int(k), int(row.mul(3).add(line).add(0.5)))) as unknown as Vec4;
    const [p, q] = [0, 1].map((line) => mix(at(line, i), at(line, i.add(1) as Float), part).toVar()) as unknown as [Vec4, Vec4];
    const fixed = at(2, float(0)).toVar(), next = at(0, i.add(1) as Float).toVar(), last = at(0, i).toVar();
    const out = vec3(fixed.x, 0, fixed.y).toVar() as Vec3;
    return {
      centre: p.xyz as Vec3, speed: p.w as Float, half: q.x as Float, run: q.y as Float, much: q.z as Float, age: q.w as Float, seconds: fixed.z as Float, arrives: fixed.w as Float,
      out, down: normalize(next.xyz.sub(last.xyz).add(vec3(0, -1e-3, 0))) as Vec3,
    };
  }
}

/** Where the wind takes falling water after some seconds, but never into the cliff behind it. */
const blown = (p: Vec3, out: Vec3, seconds: Float): Vec3 => {
  const by = AIR.carried(p, seconds).toVar();
  return by.sub(out.mul(min(dot(by, out), 0)).mul(0.9)) as Vec3;
};

/** What reaches white water from the sun (alpha: its share) and from all sides (rgb), worked out per corner. It hangs before the rock, so the light is read a little way out from it. */
const lightOn = (p: Vec3, out: Vec3): Vec4 => {
  const place = p.add(out.mul(26)).toVar() as Vec3;
  return vec4(LIGHT.fill(place, normalize(out.add(vec3(0, 0.35, 0))) as Vec3).mul(0.17).add((LIGHT.cloudShade as unknown as Vec3).mul(0.88)).add(fireOn(p).mul(0.26)), max(LIGHT.sunShare(place), LIGHT.sunShare(p.add(out.mul(64)) as Vec3).mul(0.85))) as Vec4;
};

/** White water in that light. n: which way it leans. thin: 0 where it is thick, 1 where light comes through it. */
const foamLight = (light: Vec4, n: Vec3, thin: Float): Vec3 => {
  const way = normalize(positionWorld.sub(cameraPosition)) as Vec3;
  const facing = dot(n, SUN.direction).mul(0.5).add(0.5), ahead = max(dot(way, SUN.direction), 0);
  // Light goes round and through a cloud of drops: soft on the side of the sun, and a glow where it comes through towards the eye
  const direct = facing.mul(facing).mul(0.27).add(pow(ahead, 5).mul(thin.mul(0.5).add(0.08))).mul(light.w);
  return (SUN.colour as unknown as Vec3).mul(direct).add(light.xyz.mul(n.y.mul(0.28).add(1).add(thin.mul(0.15)))) as Vec3;
};

let falling: readonly Course[] = [];
/** How the water of every fall moves, once the world is built. */
export const fallCourses = (): readonly Course[] => falling;
/** How much of a fall comes down on a place: 1 within it, less in the spray beside it and round its foot, 0 away from all of them. */
export function underFall({ x, y, z }: { x: number; y: number; z: number }, falls = falling): number {
  let most = 0;
  for (const { points, half } of falls) {
    const last = STEPS - 1, lip = points[0]!, foot = points[last]!;
    if (y > lip.y + 1 || y < foot.y - 3 || Math.hypot(x - foot.x, z - foot.z) > half[last]! * 3 + 60) continue;
    let i = 0;
    while (i < last && points[i + 1]!.y > y) i++;
    const wide = half[i]!, off = Math.hypot(x - points[i]!.x, z - points[i]!.z), nearFoot = Math.max(0, 1 - (y - foot.y) / (wide * 2));
    const whole = wide * 0.9 + 0.4, reach = whole + (wide + 1) * (0.5 + nearFoot);
    most = Math.max(most, 1 - THREE.MathUtils.smoothstep(off, whole, reach));
  }
  return most;
}

/** Which falls effects/spray.ts gives their spray just now, and how far it has taken over the foot of each. One takes over as the other dies down. */
export class Handover {
  /** The rows of up to four falls, and how much of each is taken over. */
  readonly rows = uniform(new THREE.Vector4(-1, -1, -1, -1));
  readonly shares = uniform(new THREE.Vector4());
  private readonly taken = new Map<number, number>();
  private before = -Infinity;
  private readonly stood = new THREE.Vector3(Infinity, 0, 0);

  constructor(private readonly courses: readonly Course[]) {}

  update(time: number, eye: THREE.Vector3): void {
    // A new view starts with everything in its place
    const passed = time - this.before, pace = passed >= 0 && passed < 0.5 && this.stood.distanceTo(eye) < 30 ? passed / TAKES : 1;
    this.before = time;
    this.stood.copy(eye);
    const wanted = new Map(sprayed(this.courses, eye).map(({ fall, strength }) => [this.courses.indexOf(fall), strength]));
    for (const row of new Set([...this.taken.keys(), ...wanted.keys()])) {
      const now = this.taken.get(row) ?? 0, share = now + THREE.MathUtils.clamp((wanted.get(row) ?? 0) - now, -pace, pace);
      if (share > 0) this.taken.set(row, share);
      else this.taken.delete(row);
    }
    const most = [...this.taken].sort((a, b) => b[1] - a[1]);
    for (let i = 0; i < 4; i++) {
      this.rows.value.setComponent(i, most[i]?.[0] ?? -1);
      this.shares.value.setComponent(i, most[i]?.[1] ?? 0);
    }
  }

  /** How much of its foot a fall still draws itself. Half of it stays: the high cloud and the mist that hang about for longer than the spray. */
  left(row: Float): Float {
    return dot(step(abs(vec4(this.rows).sub(row)), vec4(0.5)), this.shares).mul(-0.5).add(1) as Float;
  }
}

/** Let a fall begin as wide as the stream that feeds it, and spread in the air. It never begins so narrow that it would count as a brook. */
export function fed(course: Course, { left, right }: Stream, scale: number): Course {
  const side = new THREE.Vector3(-course.out.z, 0, course.out.x), [l, r] = [left.at(-1)! * scale, right.at(-1)! * scale], lip = Math.min(Math.max((l + r) / 2, BROOK / 2 + 0.1), course.half[0]!);
  course.points.forEach((p, i) => {
    const still = 1 - THREE.MathUtils.smoothstep((i / (STEPS - 1)) * course.seconds, 0, 2.2);
    p.addScaledVector(side, ((l - r) / 2) * still);
    course.half[i] = THREE.MathUtils.lerp(course.half[i]!, lip, still);
  });
  return course;
}

/** Every waterfall as one mesh of falling sheets, and one set of loose clumps, spray and mist. */
export function buildFalls(falls: { fall: Fall; at: Placement; stream?: Stream | undefined }[]): Water & { /** Where they come down on the sea, and how far they churn it up. */ feet: { x: number; z: number; reach: number }[] } {
  const time = uniform(0);
  const random = rng(31);
  const helper = new THREE.Object3D(), p = new THREE.Vector3(), side = new THREE.Vector3();
  const courses = falls.map(({ fall, at, stream }) => {
    helper.position.set(...at.position);
    helper.rotation.set(0, at.turn ?? 0, 0);
    const scale = at.scale ?? 1;
    if (typeof scale === 'number') helper.scale.setScalar(scale);
    else helper.scale.set(...scale);
    helper.updateMatrix();
    const course = fallCourse(fall.path.map((v) => new THREE.Vector3(...v).applyMatrix4(helper.matrix)), fall.width * helper.scale.x);
    return stream ? fed(course, stream, helper.scale.x) : course;
  });
  falling = courses;
  const known = new Courses(courses), handover = new Handover(courses), torn = tornWater(), mist = vapour();

  const position: number[] = [], life: number[] = [], which: number[] = [], index: number[] = [];
  const kind: number[] = [], where: number[] = [];
  const small = courses.filter((c) => c.half[0]! * 2 < BROOK), brooks = buildBrooks(small, GLADE.position[1] + POOL.level);
  courses.forEach((course, row) => {
    const brook = small.includes(course);
    side.set(-course.out.z, 0, course.out.x);
    for (let layer = 0; layer < LAYERS; layer++) {
      const first = position.length / 3;
      for (let r = 0; r <= ROWS; r++) {
        const share = r / ROWS, i = Math.round(share * (STEPS - 1));
        for (let c = 0; c <= COLUMNS; c++) {
          p.copy(course.points[i]!).addScaledVector(side, (c / COLUMNS - 0.5) * 2 * course.half[i]!);
          position.push(p.x, p.y, p.z);
          life.push(c / COLUMNS, share, layer, course.arrives ? 1 : 0);
          which.push(row);
        }
      }
      // brook.ts draws the small ones. Their places stay in the list, for whoever wants to hear them
      for (let r = 0; r < ROWS && !brook; r++) {
        for (let c = 0; c < COLUMNS; c++) {
          const a = first + r * (COLUMNS + 1) + c, b = a + COLUMNS + 1;
          index.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    if (brook) return;
    const width = course.half[0]! * 2, foot = course.half[STEPS - 1]! * 2;
    const loose = (what: number, size: number, at: number, aside: number, seconds: number, force: number) => {
      kind.push(row, what, random(), size);
      where.push(at, aside, seconds, force);
    };
    for (let k = 0; k < 34; k++) loose(CLUMP, width * (0.35 + random() * 0.5), 0, (random() - 0.5) * 2.5, course.seconds, 0);
    for (const { at, force } of course.hits.slice(0, 3)) for (let k = 0; k < 9; k++) loose(BURST, width * (0.35 + random() * 0.5), at, (random() - 0.5) * 2, 1.2 + random() * 0.9, 3 + force * 9);
    if (course.arrives) {
      for (let k = 0; k < 16; k++) loose(BURST, foot * (0.22 + random() * 0.3), 1, (random() - 0.5) * 1.7, 1.3 + random(), 5 + random() * 8);
      for (let k = 0; k < 26; k++) loose(MIST, foot * (0.7 + random() * 0.9) + 6, 1 - random() ** 3 * 0.12, (random() - 0.5) * 2.4, 7 + random() * 7, 1);
    } else {
      for (let k = 0; k < 26; k++) loose(MIST, foot * (0.6 + random() * 0.8), 0.5 + random() * 0.5, (random() - 0.5) * 1.5, 5 + random() * 5, 0.6);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('life', new THREE.Float32BufferAttribute(life, 4));
  geometry.setAttribute('which', new THREE.Float32BufferAttribute(which, 1));
  geometry.setIndex(index);
  const sheets = new THREE.Mesh(geometry, sheetMaterial(known, torn, time));
  sheets.renderOrder = 2;

  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.instanceCount = kind.length / 4;
  const loose = new THREE.Mesh(quad, looseMaterial(known, handover, torn, mist, time, new Float32Array(kind), new Float32Array(where)));
  loose.renderOrder = 3;
  sheets.frustumCulled = loose.frustumCulled = false;

  const object = new THREE.Group();
  object.add(sheets, loose, brooks.object);
  const feet = courses.filter((c) => c.arrives).map(({ points, half }) => ({ x: points[STEPS - 1]!.x, z: points[STEPS - 1]!.z, reach: half[STEPS - 1]! * 1.5 + 6 }));
  return {
    object, feet,
    update(t, camera) {
      time.value = t;
      handover.update(t, camera);
      brooks.update(t, camera);
    },
  };
}

/** Two sheets that always turn their width to the eye, as wide as the fall is seen from there: in front, from the side, from below. */
function sheetMaterial(known: Courses, torn: THREE.Texture, time: THREE.UniformNode<'float', number>): THREE.MeshBasicNodeMaterial {
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const life = attribute<'vec4'>('life', 'vec4'), row = attribute<'float'>('which', 'float');
  const water = varyingProperty('vec4', 'fallWater'), look = varyingProperty('vec4', 'fallLook'), across = varyingProperty('vec3', 'fallAcross'), fall = varyingProperty('vec3', 'fallDown'), light = varyingProperty('vec4', 'fallLight');
  material.positionNode = Fn(() => {
    const at = known.read(row, life.y), x = life.x.mul(2).sub(1).toVar(), back = life.z.oneMinus();
    // The outer water has shed more to the wind than the heart of the fall
    const centre = at.centre.add(blown(at.centre, at.out, at.age.mul(at.age).mul(back.mul(0.016).add(0.007)).min(1.6) as Float)).toVar();
    const view = normalize(centre.sub(cameraPosition)).toVar(), aside = vec3(at.out.z.negate(), 0, at.out.x).toVar();
    // It hangs along the edge of the rock. Only an eye that looks along the cliff sees it turned, as thick as such a fall is
    const turned = normalize(vec3(view.z.negate(), 0, view.x).add(aside.mul(1e-3))).toVar(), facing = dot(turned, aside).toVar();
    const right = normalize(mix(aside.mul(facing.lessThan(0).select(-1, 1)), turned, smoothstep(0.6, 0.2, facing.abs()).mul(smoothstep(0, 1.8, at.age)))).toVar();
    const half = length(vec2(dot(right, aside).mul(at.half), dot(right, at.out).mul(at.half.mul(0.45)))).mul(back.mul(0.55).mul(smoothstep(0.1, 1.6, at.age)).add(1)).toVar();
    water.assign(vec4(x, at.run, at.speed, at.much));
    look.assign(vec4(x.mul(half).add(dot(right, at.out).mul(at.half)).add(row.mul(13.7)), at.half, at.age, life.z));
    across.assign(right);
    fall.assign(at.down);
    light.assign(lightOn(centre as Vec3, at.out));
    // Its thickness lies before the cliff, not in it
    return centre.add(at.out.mul(dot(right, at.out).abs()).mul(half).mul(0.4)).add(right.mul(x).mul(half)).sub(vec3(view.x, view.y.mul(0.3), view.z).mul(sqrt(max(x.mul(x).oneMinus(), 0))).mul(at.half).mul(0.3).mul(smoothstep(0, 1.2, at.age)));
  })();

  const x = water.x, run = water.y, speed = water.z, much = water.w, half = look.y, age = look.z, front = look.w;
  /** Water that rides down with the fall and is torn anew all the while, so its clumps never stretch into streaks. */
  const riding = (metres: Vec2, seconds: number, seed: number) => {
    const read = (offset: number) => {
      const turn = time.div(seconds).add(offset + seed * 0.31), since = fract(turn).toVar(), n = floor(turn);
      const place = vec2(look.x.div(metres.x).add(n.mul(0.377)).add(seed), run.sub(speed.mul(since.sub(0.5)).mul(seconds)).div(metres.y).add(n.mul(0.713)).add(front.mul(0.43)));
      return { value: texture(torn, place).toVar(), share: float(1).sub(since.mul(2).sub(1).abs()) };
    };
    const a = read(0), b = read(0.5), middle = vec2(0.3, 0.27);
    const lively = sqrt(a.share.mul(a.share).add(b.share.mul(b.share)));
    const both = a.value.mul(a.share).add(b.value.mul(b.share)).toVar();
    return { water: both.xy.sub(middle).div(lively).add(middle), lean: both.zw.sub(0.5) };
  };
  const size = clamp(half.div(9), 0.55, 1.9).toVar();
  const big = riding(vec2(size.mul(24), size.mul(46)) as Vec2, 1.3, 0.13), small = riding(vec2(size.mul(9.3), size.mul(19)) as Vec2, 0.8, 0.61);
  const heart = max(x.mul(x).oneMinus(), 0).toVar();
  const clumps = big.water.x.mul(0.74).add(small.water.x.mul(0.28)).add(small.water.y.mul(0.16)).toVar();
  // At the lip the water is whole and clear; within a second it is full of air
  const airy = smoothstep(0.15, 1.5, age).toVar();
  const cover = much.mul(mix(float(0.55), float(1.35), front)).mul(pow(heart, mix(float(0.5), mix(float(0.8), float(1.5), front), airy))).toVar();
  const thick = mix(cover.mul(1.5).add(small.water.y.mul(0.5)), smoothstep(cover.oneMinus(), mix(float(2.1), float(1.7), front).sub(cover), clumps.add(0.5)).mul(cover.mul(2.2).add(0.6)).add(cover.mul(clumps.add(0.2)).mul(1.1)), airy).toVar();
  const lean = big.lean.mul(0.9).add(small.lean.mul(0.8)).mul(airy.mul(0.85).add(0.15));
  const eye = normalize(cameraPosition.sub(positionWorld));
  // Whoever looks down along it sees through between the sheets, into the spray
  const beside = smoothstep(0.985, 0.8, dot(eye, fall).abs());
  const n = normalize(across.mul(x.mul(0.9).add(lean.x.mul(1.5))).add(fall.mul(lean.y.mul(1.5))).add(eye.mul(sqrt(heart).mul(0.7).add(0.35)))) as Vec3;
  const through = exp(thick.mul(-1.6)).toVar();
  const white = foamLight(light as unknown as Vec4, n, through as Float).mul(mix(float(0.7), float(1.12), smoothstep(0.1, 0.75, clumps)));
  const clear = light.xyz.mul(vec3(0.13, 0.2, 0.2));
  material.colorNode = mix(clear, white, airy.mul(0.75).add(small.water.y.mul(0.5)).min(1));
  material.opacityNode = exp(thick.mul(-2.3)).oneMinus().mul(smoothstep(0, 0.25, age).mul(airy.mul(0.4).add(0.6))).mul(beside).mul(smoothstep(0, 0.12, heart)).mul(softly(2.5)).mul(smoothstep(2, 14, length(positionWorld.sub(cameraPosition))));
  return material;
}

/** Everything loose, each on a small square of its own. */
function looseMaterial(known: Courses, handover: Handover, torn: THREE.Texture, vapours: THREE.Texture, time: THREE.UniformNode<'float', number>, kinds: Float32Array, wheres: Float32Array): THREE.MeshBasicNodeMaterial {
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const kind = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(kinds, 4), 'vec4'), where = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(wheres, 4), 'vec4');
  const look = varyingProperty('vec4', 'looseLook'), more = varyingProperty('vec3', 'looseMore'), across = varyingProperty('vec3', 'looseAcross'), upwards = varyingProperty('vec3', 'looseUp'), light = varyingProperty('vec4', 'looseLight');
  material.positionNode = Fn(() => {
    const corner = attribute<'vec3'>('position', 'vec3').xy, seed = kind.z, size = kind.w;
    const falling = kind.y.lessThan(0.5), hanging = kind.y.greaterThan(1.5);
    const turn = time.div(where.z).add(seed.mul(17)).toVar(), age = fract(turn).toVar(), again = fract(floor(turn).mul(0.618).add(seed.mul(7))).toVar();
    const seconds = age.mul(where.z).toVar();
    const at = known.read(kind.x, falling.select(age, where.x) as Float);
    const aside = vec3(at.out.z.negate(), 0, at.out.x).toVar();
    const middle = at.centre.add(aside.mul(at.half).mul(where.y.add(again.sub(0.5).mul(0.6)))).toVar();
    // Clumps ride down, bursts are thrown up and out and fall back, mist swells, rises a little and goes with the wind
    const ride = blown(middle, at.out, at.age.mul(at.age).mul(0.02).min(2.4) as Float).add(at.out.mul(again.mul(at.half).mul(0.7)));
    const slowed = seconds.mul(-1.1).exp().oneMinus().div(1.1).toVar();
    const thrown = at.out.mul(again.mul(0.8).add(0.35)).add(aside.mul(where.y)).mul(where.w).mul(slowed).add(vec3(0, where.w.mul(again.mul(0.8).add(0.55)).mul(slowed).sub(seconds.mul(seconds).mul(1.9)), 0))
      .add(blown(middle, at.out, seconds.mul(seconds).mul(0.18) as Float));
    const drift = blown(middle, at.out, seconds.mul(age.mul(0.4).add(0.35)) as Float).add(vec3(0, seconds.mul(where.w).mul(0.55).add(size.mul(0.12)), 0)).add(at.out.mul(seconds.mul(1.6).add(size.mul(0.2))));
    const move = falling.select(ride, hanging.select(drift, thrown));
    const centre = middle.add(move).toVar();
    const view = normalize(centre.sub(cameraPosition)).toVar();
    const up = falling.select(at.down.negate(), normalize(cross(cross(view, vec3(0, 1, 0)).add(vec3(1e-4, 0, 0)), view))).toVar();
    const right = normalize(cross(view, up)).toVar();
    // Only what the sea throws up is taken over. Ledges, and falls that end in the air, keep what is drawn here
    const left = falling.or(where.x.lessThan(0.86)).or(at.arrives.lessThan(0.5)).select(1, handover.left(kind.x)).toVar();
    const wide = size.mul(falling.select(age.mul(0.75).add(0.55), hanging.select(age.mul(0.9).add(0.7), age.mul(1.5).add(0.45))));
    const tall = wide.mul(falling.select(1.9, hanging.select(0.75, 1.15)));
    const from = length(centre.sub(cameraPosition));
    const strength = falling.select(
      smoothstep(0.06, 0.25, age).mul(smoothstep(1, 0.93, age).mul(at.much)),
      hanging.select(smoothstep(0, 0.22, age).mul(smoothstep(1, 0.4, age)).mul(0.36), smoothstep(0, 0.08, age).mul(smoothstep(1, 0.3, age))).mul(at.much.mul(0.6).add(0.4)),
    ).mul(smoothstep(wide.mul(0.2), wide.mul(0.9), from)).mul(left);
    look.assign(vec4(kind.y, seed.add(again), age, strength));
    more.assign(vec3(corner, wide));
    across.assign(right);
    upwards.assign(up);
    light.assign(lightOn(centre as Vec3, at.out));
    return centre.add(right.mul(corner.x).mul(wide)).add(up.mul(corner.y).mul(tall));
  })();

  const seed = look.y, age = look.z, strength = look.w, place = more.xy, wide = more.z;
  const clump = smoothstep(0.5, 0.2, look.x), hangs = smoothstep(1.4, 1.8, look.x);
  const off = length(place), disc = smoothstep(1, 0.15, off).toVar();
  // Down is ahead for a falling clump
  const water = texture(torn, vec2(place.x.mul(0.13).add(seed.mul(3.1)), place.y.mul(-0.17).add(seed.mul(5.3)))).toVar();
  const cloud = texture(vapours, place.mul(mix(float(0.2), float(0.24), hangs)).mul(age.mul(-0.25).add(1)).add(vec2(seed.mul(7.7), seed.mul(3.3).sub(time.mul(0.012))))).toVar();
  const wisp = texture(vapours, place.mul(0.52).add(vec2(seed.mul(2.9).add(time.mul(0.02)), seed.mul(9.1)))).toVar();
  const spray = smoothstep(age.mul(0.4).add(0.12), age.mul(0.4).add(0.95), cloud.x.mul(0.6).add(wisp.y.mul(0.5)).add(disc.mul(0.35))).mul(disc);
  const bank = disc.mul(cloud.x.mul(0.85).add(wisp.x.mul(0.35)).sub(0.12).max(0));
  const body = mix(mix(spray, bank, hangs), smoothstep(0.62, 1.35, water.x.add(water.y.mul(0.3)).add(disc.mul(0.72))).mul(1.1), clump).toVar();
  const lean = mix(cloud.zw, water.zw, clump).sub(0.5).mul(vec2(1.6, clump.mul(-2).add(1).mul(1.6)));
  const eye = normalize(cameraPosition.sub(positionWorld));
  const n = normalize(across.mul(place.x.mul(0.6).add(lean.x)).add(upwards.mul(place.y.mul(0.6).add(lean.y))).add(eye.mul(0.7))) as Vec3;
  material.colorNode = foamLight(light as unknown as Vec4, n, body.oneMinus().clamp(0, 1) as Float);
  material.opacityNode = clamp(body.mul(strength), 0, 1).mul(mix(float(1), float(0.5), hangs)).mul(softly(wide.mul(mix(float(0.25), float(0.6), hangs)) as Float)).mul(smoothstep(-0.5, 1.5, positionWorld.y));
  return material;
}

/** Metres of waterline for each spot where waves break. */
const BREAK_EVERY = 6;
/** Bursts further off than this, in metres, are smaller than the foam at the foot of the rocks. */
const SURF_SEEN = 1700;

/** Water thrown up where swells strike the rocks: a torn sheet that shoots up by as much as the wave has force, falls back, and leaves mist to the wind. */
export function buildSurf(shore: Shore): Water {
  const time = uniform(0), random = rng(83), { line, cells, size, span, centre } = shore;
  const spots: number[] = [], looks: number[] = [];
  const cell = span / size, far = (x: number, z: number) => {
    const c = Math.min(Math.max(Math.round((x - centre[0]) / cell + size / 2 - 0.5), 0), size - 1), r = Math.min(Math.max(Math.round((z - centre[1]) / cell + size / 2 - 0.5), 0), size - 1);
    return cells[(r * size + c) * 2]!;
  };
  const taken = new Set<string>();
  let left = random() * BREAK_EVERY;
  for (let i = 0; i < line.length; i += 4) {
    const dx = line[i + 2]! - line[i]!, dz = line[i + 3]! - line[i + 1]!, run = Math.hypot(dx, dz);
    for (; left < run; left += BREAK_EVERY * (0.5 + random())) {
      const x = line[i]! + (dx * left) / run, z = line[i + 1]! + (dz * left) / run;
      // The way out as the whole coast has it, not one small stone. In a cleft there is none
      const ox = x - (dz / run) * 14, oz = z + (dx / run) * 14, gx = far(ox + 9, oz) - far(ox - 9, oz), gz = far(ox, oz + 9) - far(ox, oz - 9), steep = Math.hypot(gx, gz);
      // Rocks stand inside each other: only where there is open water before them, and once in each place
      const key = `${Math.round(x / 4)},${Math.round(z / 4)}`;
      if (steep < 5 || far(ox, oz) < 6 || taken.has(key)) continue;
      taken.add(key);
      for (const kind of random() < 0.35 ? [0, 1] : [0]) {
        spots.push(x + (gx / steep) * (0.8 + random() * 1.6), z + (gz / steep) * (0.8 + random() * 1.6), random(), kind);
        looks.push(gx / steep, gz / steep, 3.6 + random() * 5.4, 0.35 + random() ** 1.6 * 1.05);
      }
    }
    left -= run;
  }
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.instanceCount = spots.length / 4;
  const all = [new Float32Array(spots), new Float32Array(looks)] as const;
  const shown = all.map((from) => new THREE.InstancedBufferAttribute(from.slice(), 4)) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
  const mesh = new THREE.Mesh(quad, surfMaterial(time, ...shown)), from = new THREE.Vector2(Infinity, Infinity);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return {
    object: mesh,
    update(t, camera) {
      time.value = t;
      if (Math.hypot(camera.x - from.x, camera.z - from.y) < 120) return;
      from.set(camera.x, camera.z);
      let count = 0;
      for (let i = 0; i < all[0].length; i += 4) {
        if (Math.hypot(all[0][i]! - camera.x, all[0][i + 1]! - camera.z) > SURF_SEEN) continue;
        shown.forEach((to, k) => to.array.set(all[k]!.subarray(i, i + 4), count * 4));
        count++;
      }
      quad.instanceCount = count;
      for (const to of shown) to.needsUpdate = true;
    },
  };
}

function surfMaterial(time: THREE.UniformNode<'float', number>, spots: THREE.InstancedBufferAttribute, looks: THREE.InstancedBufferAttribute): THREE.MeshBasicNodeMaterial {
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const torn = tornWater(), vapours = vapour();
  const spot = instancedBufferAttribute<'vec4'>(spots, 'vec4'), look = instancedBufferAttribute<'vec4'>(looks, 'vec4');
  const place = varyingProperty('vec4', 'surfPlace'), state = varyingProperty('vec4', 'surfState'), across = varyingProperty('vec3', 'surfAcross'), light = varyingProperty('vec4', 'surfLight');
  material.positionNode = Fn(() => {
    const corner = attribute<'vec3'>('position', 'vec3').xy, out = vec3(look.x, 0, look.y).toVar(), mist = spot.w;
    const { since, force } = surge(spot.xy as Vec2, look.xy as Vec2);
    // Water that is thrown to a height takes this long to reach it
    const high = force.mul(force).mul(25).add(force.mul(5)).min(21).mul(look.w).toVar(), rising = sqrt(high.mul(2 / 9.81)).toVar(), age = since.sub(spot.z.mul(0.5)).toVar();
    const lasts = mix(rising.mul(2).add(0.7), float(5.5), mist).toVar(), share = clamp(age.div(lasts), 0, 1).toVar();
    const top = mix(high.mul(float(1).sub(pow(age.div(max(rising, 0.1)).sub(1), 2))).max(0), high.mul(0.75).add(age.mul(0.6)), mist).toVar();
    const tall = mix(high.mul(1.2).add(1.2), high.mul(0.8).add(3).add(age.mul(1.1)), mist);
    const wide = look.z.mul(force.mul(0.7).add(0.55)).mul(share.mul(0.7).add(0.75)).mul(mist.mul(0.9).add(1));
    const foot = vec3(spot.x, -0.6, spot.y).add(out.mul(age.mul(mist.oneMinus().mul(1.1).add(0.4)))).toVar();
    const middle = foot.add(vec3(0, top.mul(0.5), 0)).add(AIR.carried(foot as Vec3, age.mul(mist.mul(0.55).add(0.12)) as Float)).toVar();
    const view = normalize(middle.sub(cameraPosition)).toVar(), right = normalize(cross(vec3(0, 1, 0), view)).toVar();
    // Seen from above it still has a body
    const up = normalize(vec3(0, 1, 0).sub(view.mul(view.y).mul(0.8))).toVar();
    const alive = age.greaterThan(0).and(age.lessThan(lasts)).and(force.greaterThan(0.16));
    const reach = alive.select(float(1), float(0));
    place.assign(vec4(corner, spot.z, mist));
    state.assign(vec4(top.div(tall), share, wide.div(tall), force));
    across.assign(right);
    light.assign(lightOn(vec3(spot.x, 6, spot.y), out as Vec3));
    const lift = up.mul(corner.y.sub(mist.mul(0.35)).mul(tall)).add(vec3(0, mist.mul(top).mul(0.45), 0));
    return middle.sub(vec3(0, top.mul(0.5), 0)).add(right.mul(corner.x).mul(wide).add(lift).add(out.mul(corner.y).mul(tall).mul(0.16)).mul(reach));
  })();
  const u = place.x, v = place.y, seed = place.z, mist = place.w, top = state.x, share = state.y, ratio = state.z, force = state.w;
  const sideways = u.mul(ratio), across01 = u.mul(u).oneMinus().max(0);
  // Each part of the sheet flies to a height of its own, so its upper edge is torn into fingers
  const finger = texture(vapours, vec2(sideways.mul(0.21).add(seed.mul(3.7)), seed.mul(9.1))).x.mul(1.1).add(texture(vapours, vec2(sideways.mul(0.75).add(seed.mul(5.9)), seed.mul(2.3))).y.mul(0.5));
  const edge = top.mul(finger.mul(0.85).add(0.16)).mul(across01.mul(0.65).add(0.35));
  const water = texture(torn, vec2(sideways.mul(0.24).add(seed.mul(7.3)), v.sub(top).mul(-0.3).add(seed.mul(4.1)))).toVar();
  const cloud = texture(vapours, vec2(sideways, v).mul(0.34).add(vec2(seed.mul(6.7), seed.mul(2.9).sub(time.mul(0.03))))).toVar();
  const sheet = smoothstep(edge.add(0.03), edge.sub(0.24), v).mul(smoothstep(0, 0.35, across01));
  const dense = smoothstep(share.mul(0.65).add(v.mul(0.35)), share.mul(0.65).add(v.mul(0.35)).add(share.mul(0.6).add(0.45)), water.x.mul(0.75).add(water.y.mul(0.35)).add(cloud.x.mul(0.35)).add(0.36));
  const burst = sheet.mul(dense).mul(smoothstep(0.96, 0.5, share));
  const off = length(vec2(u, v.sub(0.5).mul(2))), hanging = smoothstep(1, 0.1, off).mul(cloud.x.mul(0.9).add(cloud.y.mul(0.3)).sub(0.2).max(0)).mul(smoothstep(0, 0.2, share)).mul(smoothstep(1, 0.4, share)).mul(force.mul(0.6).min(0.55));
  const body = mix(burst, hanging, mist).toVar();
  const lean = mix(water.zw, cloud.zw, mist).sub(0.5).mul(1.3);
  const eye = normalize(cameraPosition.sub(positionWorld));
  const n = normalize(across.mul(u.mul(0.5).add(lean.x)).add(vec3(0, lean.y.negate().add(0.35), 0)).add(eye.mul(0.7))) as Vec3;
  material.colorNode = foamLight(light as unknown as Vec4, n, body.oneMinus().clamp(0, 1) as Float);
  material.opacityNode = clamp(body, 0, 1).mul(0.95).mul(softly(mix(float(0.7), float(3), mist) as Float)).mul(smoothstep(3, 12, length(positionWorld.sub(cameraPosition))));
  return material;
}
