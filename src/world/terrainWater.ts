import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, clamp, cross, dot, exp, float, floor, Fn, fract, instancedBufferAttribute, int, ivec2, length, max, min, mix, mx_noise_float, normalize, positionWorld, pow, smoothstep, sqrt,
  texture, textureLoad, uniform, uv, varying, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { fireOn } from '../light/fires';
import { AIR } from '../light/worldField';
import { overSolid, softly } from '../rendering/behind';
import { tornWater, vapour } from '../rendering/froth';
import { rng } from './noise';
import type { Placement } from './assets';
import { fallCourse, STEPS, type Course } from './fallCourse';
import type { Shore } from './shore';
import { LIGHT } from '../light/surroundings';
import { SUN } from '../rendering/sun';
import { SWELL } from '../rendering/sea';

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
  update(time: number): void;
}

const COLUMNS = 4;
const LAYERS = 2;
const ROWS = 30;
/** What the loose water of a fall does: clumps ride down beside the sheets, spray bursts from ledges and foot, mist hangs and drifts. */
const CLUMP = 0, BURST = 1, MIST = 2;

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

/** Every waterfall as one mesh of falling sheets, and one set of loose clumps, spray and mist. */
export function buildFalls(falls: { fall: Fall; at: Placement }[]): Water & { /** Where they come down on the sea, and how far they churn it up. */ feet: { x: number; z: number; reach: number }[] } {
  const time = uniform(0);
  const random = rng(31);
  const helper = new THREE.Object3D(), p = new THREE.Vector3(), side = new THREE.Vector3();
  const courses = falls.map(({ fall, at }) => {
    helper.position.set(...at.position);
    helper.rotation.set(0, at.turn ?? 0, 0);
    const scale = at.scale ?? 1;
    if (typeof scale === 'number') helper.scale.setScalar(scale);
    else helper.scale.set(...scale);
    helper.updateMatrix();
    return fallCourse(fall.path.map((v) => new THREE.Vector3(...v).applyMatrix4(helper.matrix)), fall.width * helper.scale.x);
  });
  const known = new Courses(courses), torn = tornWater(), mist = vapour();

  const position: number[] = [], life: number[] = [], which: number[] = [], index: number[] = [];
  const kind: number[] = [], where: number[] = [];
  courses.forEach((course, row) => {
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
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLUMNS; c++) {
          const a = first + r * (COLUMNS + 1) + c, b = a + COLUMNS + 1;
          index.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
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
  const loose = new THREE.Mesh(quad, looseMaterial(known, torn, mist, time, new Float32Array(kind), new Float32Array(where)));
  loose.renderOrder = 3;
  sheets.frustumCulled = loose.frustumCulled = false;

  const object = new THREE.Group();
  object.add(sheets, loose);
  const feet = courses.filter((c) => c.arrives).map(({ points, half }) => ({ x: points[STEPS - 1]!.x, z: points[STEPS - 1]!.z, reach: half[STEPS - 1]! * 1.5 + 6 }));
  return { object, feet, update: (t) => void (time.value = t) };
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
    const view = normalize(centre.sub(cameraPosition)).toVar(), right = normalize(cross(at.down, view)).toVar();
    const aside = vec3(at.out.z.negate(), 0, at.out.x);
    const half = length(vec2(dot(right, aside).mul(at.half), dot(right, at.out).mul(at.half.mul(0.45)))).mul(back.mul(0.55).add(1)).toVar();
    water.assign(vec4(x, at.run, at.speed, at.much));
    look.assign(vec4(x.mul(half).add(dot(right, at.out).mul(at.half)).add(row.mul(13.7)), at.half, at.age, life.z));
    across.assign(right);
    fall.assign(at.down);
    light.assign(lightOn(centre as Vec3, at.out));
    return centre.add(right.mul(x).mul(half)).sub(view.mul(sqrt(max(x.mul(x).oneMinus(), 0))).mul(at.half).mul(0.3));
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
  const n = normalize(across.mul(x.mul(0.9).add(lean.x.mul(1.5))).add(fall.mul(lean.y.mul(1.5))).add(eye.mul(sqrt(heart).mul(0.7).add(0.35)))) as Vec3;
  const through = exp(thick.mul(-1.6)).toVar();
  const white = foamLight(light as unknown as Vec4, n, through as Float).mul(mix(float(0.7), float(1.12), smoothstep(0.1, 0.75, clumps)));
  const clear = light.xyz.mul(vec3(0.3, 0.42, 0.42));
  material.colorNode = mix(clear, white, airy.mul(0.75).add(small.water.y.mul(0.5)).min(1));
  material.opacityNode = exp(thick.mul(-2.3)).oneMinus().mul(smoothstep(0, 0.25, age)).mul(smoothstep(0, 0.12, heart)).mul(softly(2.5)).mul(smoothstep(2, 14, length(positionWorld.sub(cameraPosition))));
  return material;
}

/** Everything loose, each on a small square of its own. */
function looseMaterial(known: Courses, torn: THREE.Texture, vapours: THREE.Texture, time: THREE.UniformNode<'float', number>, kinds: Float32Array, wheres: Float32Array): THREE.MeshBasicNodeMaterial {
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
    const wide = size.mul(falling.select(age.mul(0.75).add(0.55), hanging.select(age.mul(0.9).add(0.7), age.mul(1.5).add(0.45))));
    const tall = wide.mul(falling.select(1.9, hanging.select(0.75, 1.15)));
    const from = length(centre.sub(cameraPosition));
    const strength = falling.select(
      smoothstep(0.06, 0.25, age).mul(smoothstep(1, 0.93, age).mul(at.much)),
      hanging.select(smoothstep(0, 0.22, age).mul(smoothstep(1, 0.4, age)).mul(0.36), smoothstep(0, 0.08, age).mul(smoothstep(1, 0.3, age))).mul(at.much.mul(0.6).add(0.4)),
    ).mul(smoothstep(wide.mul(0.2), wide.mul(0.9), from));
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
const BREAK_EVERY = 13;

/** Spray thrown up where swells hit the rocks. Each spot bursts, hangs and falls back in its own time. */
export function buildSurf({ line }: Shore): Water {
  const time = uniform(0);
  const random = rng(83);
  const where: number[] = [], look: number[] = [];
  let left = random() * BREAK_EVERY;
  for (let i = 0; i < line.length; i += 4) {
    const dx = line[i + 2]! - line[i]!, dz = line[i + 3]! - line[i + 1]!;
    const run = Math.hypot(dx, dz);
    for (; left < run; left += BREAK_EVERY * (0.4 + random() * 1.2)) {
      const out = 1.5 + random() * 3;
      where.push(line[i]! + (dx * left - dz * out) / run, 0, line[i + 1]! + (dz * left + dx * out) / run);
      // Size, seed, seconds between bursts, height. Most are small; a few are tall.
      const power = 0.35 + random() ** 3;
      look.push(11 + power * 13, random() * 60, 4.5 + random() * 4, 2 + power * 8);
    }
    left -= run;
  }
  const at = instancedBufferAttribute<'vec3'>(new THREE.InstancedBufferAttribute(new Float32Array(where), 3), 'vec3');
  const spot = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(new Float32Array(look), 4), 'vec4');
  const age = time.add(spot.y.mul(7)).div(spot.z).fract();
  const material = overSolid(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  // Up fast, down slowly, spreading as it goes
  const lift = smoothstep(0, 0.14, age).mul(float(1).sub(smoothstep(0.2, 0.75, age).mul(0.85)));
  material.positionNode = at.add(vec3(0, lift.mul(spot.w).mul(SWELL).mul(0.75), 0));
  material.scaleNode = vec2(spot.x.mul(age.mul(0.7).add(0.55)), spot.x.mul(lift.mul(0.4).add(0.3)));
  const now = varying(age), seed = varying(spot.y);
  const from = uv().sub(0.5);
  const drops = mx_noise_float(vec3(uv().mul(vec2(6.5, 5)).add(vec2(seed, now.mul(1.6))), seed)).mul(0.6)
    .add(mx_noise_float(vec3(uv().mul(17).add(seed), now.mul(4))).mul(0.4)).add(0.5);
  const shape = float(1).sub(smoothstep(0, 0.5, length(from)));
  const strength = smoothstep(0, 0.06, now).mul(float(1).sub(smoothstep(0.22, 0.8, now)));
  material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>);
  material.opacityNode = smoothstep(0.12, 0.95, drops.mul(shape).mul(1.5)).mul(strength).mul(0.72);
  const spray = new THREE.Sprite(material);
  spray.count = where.length / 3;
  spray.frustumCulled = false;
  spray.renderOrder = 3;
  return { object: spray, update: (t) => void (time.value = t) };
}
