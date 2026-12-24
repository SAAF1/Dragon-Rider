import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, clamp, cross, dot, float, floor, Fn, fract, instancedBufferAttribute, length, max, mix, normalize, positionView, positionWorld, pow, reflect, screenUV, smoothstep, sqrt, texture,
  transformNormalToView, uniform, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { overSolid, softly, solidAway, solidLight } from '../rendering/behind';
import { tornWater, vapour } from '../rendering/froth';
import { SUN } from '../rendering/sun';
import { STEPS, type Course } from './fallCourse';
import { gladeSun } from './glade';
import { rng } from './noise';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Narrower falls than this, in metres, are seen from a few steps away and are clear water, not foam. */
export const BROOK = 4;
/** Nobody can make one out from further off. */
const SEEN = 260;
const ROWS = 36, COLUMNS = 6;
const BEAD = 0, CROWN = 1, MIST = 2;

/** What clear water shows at a place on the screen: whatever lies behind it, shifted by the way it leans, and what it mirrors. */
function glass(n: Vec3, bend: number): Vec3 {
  const p = positionWorld as Vec3, away = positionView.z.negate(), view = normalize(p.sub(cameraPosition)).toVar() as Vec3;
  const lean = transformNormalToView(n).xy.mul(vec2(1, -1)).mul(float(bend).div(away.add(1)));
  const bent = (screenUV as Vec2).sub(lean).clamp(0.002, 0.998).toVar() as unknown as Vec2, place = solidAway(bent).greaterThan(away).select(bent, screenUV) as unknown as Vec2;
  const facing = max(dot(n, view.negate()), 0.03), shine = pow(facing.oneMinus(), 5).mul(0.98).add(0.02), thrown = reflect(view, n) as Vec3;
  const sun = (SUN.colour as unknown as Vec3).mul(gladeSun(p)).toVar();
  // The sun glances off it, and shines through it towards whoever stands on the far side
  const glance = pow(max(dot(thrown, SUN.direction), 0), 260).mul(5), through = pow(max(dot(normalize(view.sub(n.mul(0.34))), SUN.direction), 0), 26).mul(0.55);
  return solidLight(place).mul(vec3(0.9, 0.965, 0.95)).mul(shine.oneMinus()).add(LIGHT.mirror(p, thrown, float(0.1)).mul(shine)).add(sun.mul(glance.add(through))) as Vec3;
}

/** Water full of air in the same light. */
export const airyWater = (thin: number): Vec3 => {
  const p = positionWorld as Vec3, ahead = max(dot(normalize(p.sub(cameraPosition)), SUN.direction), 0);
  return LIGHT.fill(p, vec3(0, 1, 0) as unknown as Vec3).mul(0.3).add((SUN.colour as unknown as Vec3).mul(gladeSun(p)).mul(pow(ahead, 5).mul(thin).add(0.1))) as Vec3;
};

/** Falls of a metre or two: clear sheets that part into threads and beads, a crown of drops where they strike, and thin spray. level: height of the water they drop into. */
export function buildBrooks(courses: Course[], level: number): { object: THREE.Object3D; update(time: number, camera: THREE.Vector3): void } {
  const object = new THREE.Group(), time = uniform(0), random = rng(71);
  const position: number[] = [], life: number[] = [], flow: number[] = [], outs: number[] = [], index: number[] = [];
  const from: number[] = [], speed: number[] = [], look: number[] = [];
  const middle = new THREE.Vector3(), foot = new THREE.Vector3();
  for (const c of courses) {
    const at = (share: number) => { const k = Math.min(share * (STEPS - 1), STEPS - 1.001), i = Math.floor(k), f = k - i; return { p: new THREE.Vector3().lerpVectors(c.points[i]!, c.points[i + 1]!, f), run: c.run[i]! + (c.run[i + 1]! - c.run[i]!) * f, v: c.speed[i]! + (c.speed[i + 1]! - c.speed[i]!) * f, half: c.half[i]! }; };
    for (let layer = 0; layer < 2; layer++) {
      const first = position.length / 3;
      for (let r = 0; r <= ROWS; r++) {
        const { p, run, v, half } = at(r / ROWS);
        for (let k = 0; k <= COLUMNS; k++) {
          position.push(p.x, p.y, p.z);
          life.push((k / COLUMNS) * 2 - 1, r / ROWS, layer, half);
          flow.push(run, v);
          outs.push(c.out.x, c.out.z);
        }
      }
      for (let r = 0; r < ROWS; r++) for (let k = 0; k < COLUMNS; k++) {
        const a = first + r * (COLUMNS + 1) + k, b = a + COLUMNS + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const end = at(1), side = new THREE.Vector3(-c.out.z, 0, c.out.x), half = end.half;
    foot.copy(end.p).setY(level);
    middle.add(foot);
    const loose = (p: THREE.Vector3, v: THREE.Vector3, seconds: number, size: number, kind: number) => {
      from.push(p.x, p.y, p.z, random());
      speed.push(v.x, v.y, v.z, seconds);
      look.push(kind, size, random(), level);
    };
    const across = () => (random() + random() - 1) * half * 1.15;
    for (let i = 0; i < 200; i++) {
      // Beads leave the sheet somewhere on its way and keep its speed
      const { p, v } = at(0.12 + random() * 0.6), down = v * 0.97;
      p.addScaledVector(side, across()).addScaledVector(c.out, (random() - 0.35) * 0.2);
      loose(p, new THREE.Vector3(side.x * (random() - 0.5) * 0.5 + c.out.x * 0.25 * random(), -down, side.z * (random() - 0.5) * 0.5 + c.out.z * 0.25 * random()), (Math.sqrt(down * down + 2 * 9.81 * Math.max(p.y - level, 0.05)) - down) / 9.81, 0.0025 + random() ** 3 * 0.0065, BEAD);
    }
    for (let i = 0; i < 170; i++) {
      const up = 0.7 + random() ** 1.6 * 2.3, turn = random() * Math.PI * 2, wide = 0.25 + random() * 0.95;
      const p = foot.clone().addScaledVector(side, across() * 0.95).addScaledVector(c.out, (random() - 0.5) * 0.3);
      loose(p, new THREE.Vector3(Math.cos(turn) * wide, up, Math.sin(turn) * wide), (2 * up) / 9.81, 0.0035 + random() ** 3 * 0.011, CROWN);
    }
    for (let i = 0; i < 44; i++) {
      // Some of the spray hangs at the foot, some lies on the pool and creeps over it
      const lying = i > 11, turn = random() * Math.PI * 2, far = lying ? 0.4 + random() * 2.1 : random() * 0.5;
      const p = foot.clone().add(new THREE.Vector3(Math.cos(turn) * far, lying ? 0.1 + random() * 0.12 : 0.25 + random() * 0.7, Math.sin(turn) * far)).addScaledVector(c.out, lying ? 0.9 : 0.15);
      loose(p, new THREE.Vector3(c.out.x * 0.12 + Math.cos(turn) * 0.05, lying ? 0.012 : 0.09, c.out.z * 0.12 + Math.sin(turn) * 0.05), 5 + random() * 6, lying ? 0.8 + random() * 0.9 : 0.4 + random() * 0.5, MIST);
    }
  }
  middle.divideScalar(Math.max(courses.length, 1));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('strand', new THREE.Float32BufferAttribute(life, 4));
  geometry.setAttribute('flow', new THREE.Float32BufferAttribute(flow, 2));
  geometry.setAttribute('outward', new THREE.Float32BufferAttribute(outs, 2));
  geometry.setIndex(index);
  const sheet = new THREE.Mesh(geometry, sheetMaterial(time));
  sheet.renderOrder = 2;
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.instanceCount = from.length / 4;
  const drops = new THREE.Mesh(quad, dropMaterial(time, from, speed, look));
  drops.renderOrder = 3;
  sheet.frustumCulled = drops.frustumCulled = false;
  object.add(sheet, drops);
  return {
    object,
    update(t, camera) {
      time.value = t;
      object.visible = courses.length > 0 && camera.distanceTo(middle) < SEEN;
    },
  };
}

function sheetMaterial(time: THREE.UniformNode<'float', number>): THREE.MeshBasicNodeMaterial {
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const strand = attribute<'vec4'>('strand', 'vec4'), flow = attribute<'vec2'>('flow', 'vec2'), outward = attribute<'vec2'>('outward', 'vec2');
  const water = varyingProperty('vec4', 'brookWater'), look = varyingProperty('vec2', 'brookLook'), across = varyingProperty('vec3', 'brookAcross');
  material.positionNode = Fn(() => {
    const centre = attribute<'vec3'>('position', 'vec3').toVar(), out = vec3(outward.x, 0, outward.y), aside = vec3(outward.y.negate(), 0, outward.x);
    const view = normalize(centre.sub(cameraPosition)).toVar(), right = normalize(cross(vec3(0, -1, 0), view)).toVar();
    const half = length(vec2(dot(right, aside).mul(strand.w), dot(right, out).mul(strand.w).mul(0.3))).add(0.06).mul(strand.z.mul(0.14).add(1)).toVar();
    water.assign(vec4(strand.x, flow.x, flow.y, strand.y));
    look.assign(vec2(strand.x.mul(half).add(dot(right, out).mul(strand.w)), strand.z));
    across.assign(right);
    // The second sheet falls a hand's breadth before the first, and wind sways both
    return centre.add(right.mul(strand.x).mul(half)).add(out.mul(strand.z.mul(strand.y).mul(0.16))).add(AIR.carried(centre as Vec3, strand.y.mul(strand.y).mul(0.022) as Float));
  })();
  const x = water.x, run = water.y, speed = water.z, share = water.w, u = look.x, layer = look.y;
  const torn = tornWater(), wander = vapour();
  /** Carried down with the water and made anew all the while, as in the great falls. */
  const riding = (map: THREE.Texture, wide: number, tall: number, seconds: number, seed: number) => {
    const read = (offset: number) => {
      const turn = time.div(seconds).add(offset + seed * 0.31), since = fract(turn).toVar(), n = floor(turn);
      return { value: texture(map, vec2(u.div(wide).add(n.mul(0.377)).add(seed).add(layer.mul(0.43)), run.sub(speed.mul(since.sub(0.5)).mul(seconds)).div(tall).add(n.mul(0.713)))).toVar(), weight: float(1).sub(since.mul(2).sub(1).abs()) };
    };
    const a = read(0), b = read(0.5);
    return a.value.mul(a.weight).add(b.value.mul(b.weight)).toVar();
  };
  // Threads: ridges in the thickness of the water that part, wander and join. They stand almost still while the water runs through them
  const ropes = riding(wander, 1.5, 15, 0.9, 0.17), threads = riding(wander, 0.52, 6.5, 0.5, 0.63), beads = riding(torn, 0.62, 1.15, 0.24, 0.39);
  const thick = ropes.x.mul(0.5).add(threads.x.mul(0.5)).add(beads.y.sub(0.27).mul(share).mul(0.3)).toVar();
  const rim = x.mul(x).toVar(), broken = smoothstep(0.3, 0.95, share).toVar();
  // Whole at the lip. As it speeds up there is less and less of it at any height, so it parts
  const needed = mix(float(0.06), float(0.31), sqrt(share)).add(rim.mul(rim).mul(0.4)).add(layer.mul(0.1)).toVar();
  const whole = smoothstep(needed, needed.add(0.09), thick);
  const beaded = smoothstep(0.2, 0.55, beads.x.mul(0.8).add(beads.y.mul(0.7)).add(thick.sub(needed).mul(1.4)));
  const cover = whole.mul(mix(float(1), beaded, broken.mul(0.8))).toVar();
  // Rounded towards the edge of every thread, like a lens
  const edge = smoothstep(needed.add(0.26), needed, thick);
  const lean = ropes.zw.sub(0.5).mul(1.1).add(threads.zw.sub(0.5).mul(1.6)).add(beads.zw.sub(0.5).mul(mix(float(0.35), float(1.1), broken))).toVar();
  const eye = normalize(cameraPosition.sub(positionWorld));
  const n = normalize(across.mul(lean.x.mul(edge.mul(1.2).add(1)).add(x.mul(0.3))).add(vec3(0, lean.y.mul(-0.55).add(0.06), 0)).add(eye.mul(0.8))).toVar() as unknown as Vec3;
  const airy = clamp(smoothstep(0.35, 0.95, beads.x.add(beads.y.mul(0.5))).mul(broken.mul(0.8).add(0.15)).add(broken.mul(0.22)).add(smoothstep(0.86, 1, share).mul(0.35)), 0, 0.9);
  material.colorNode = mix(glass(n, 0.16), airyWater(0.85), airy);
  material.opacityNode = cover.mul(smoothstep(0, 0.02, share)).mul(smoothstep(1, 0.93, share)).mul(smoothstep(1, 0.8, rim)).mul(softly(0.05)).mul(smoothstep(0.3, 1, length(positionWorld.sub(cameraPosition))));
  return material;
}

function dropMaterial(time: THREE.UniformNode<'float', number>, froms: number[], speeds: number[], looks: number[]): THREE.MeshBasicNodeMaterial {
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const each = (values: number[]) => instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(new Float32Array(values), 4), 'vec4');
  const from = each(froms), speed = each(speeds), look = each(looks);
  const place = varyingProperty('vec4', 'dropPlace'), state = varyingProperty('vec3', 'dropState'), across = varyingProperty('vec3', 'dropAcross');
  material.positionNode = Fn(() => {
    const corner = attribute<'vec3'>('position', 'vec3').xy, misty = look.x.greaterThan(1.5);
    const turn = time.div(speed.w).add(from.w.mul(13)).toVar(), age = fract(turn).toVar(), again = fract(floor(turn).mul(0.618).add(look.z)).toVar(), seconds = age.mul(speed.w).toVar();
    // Never twice from quite the same place
    const start = from.xyz.add(vec3(again.sub(0.5), 0, fract(again.mul(7.3)).sub(0.5)).mul(0.22));
    const pull = misty.select(float(0), float(9.81)), moving = vec3(speed.x, speed.y.sub(pull.mul(seconds)), speed.z).toVar();
    const centre = start.add(vec3(speed.x.mul(seconds), speed.y.mul(seconds).sub(pull.mul(seconds).mul(seconds).mul(0.5)), speed.z.mul(seconds))).add(AIR.carried(start as Vec3, seconds.mul(misty.select(float(0.012), seconds.mul(0.06))) as Float)).toVar();
    const view = normalize(centre.sub(cameraPosition)).toVar();
    // The eye sees a drop for a hundredth of a second, so it is as long as its way in that time
    const long = length(moving).mul(0.011), course = normalize(moving.add(vec3(0, 1e-3, 0)));
    const up = misty.select(normalize(vec3(0, 1, 0).sub(view.mul(view.y)).add(vec3(0, 1e-3, 0))), course).toVar(), right = normalize(cross(view, up)).toVar();
    const wide = look.y.mul(misty.select(age.mul(0.7).add(0.7), float(1))), tall = misty.select(wide.mul(0.45), wide.add(long));
    place.assign(vec4(corner, look.x, look.z.add(again)));
    state.assign(vec3(age, wide, misty.select(smoothstep(0, 0.25, age).mul(smoothstep(1, 0.5, age)), smoothstep(0, 0.04, age).mul(smoothstep(1, 0.97, age)))));
    across.assign(right);
    return centre.add(right.mul(corner.x).mul(wide)).add(up.mul(corner.y).mul(tall));
  })();
  const at = place.xy, seed = place.w, misty = smoothstep(1.4, 1.6, place.z), off = length(at).toVar();
  const eye = normalize(cameraPosition.sub(positionWorld));
  const n = normalize(across.mul(at.x).add(vec3(0, at.y, 0)).add(eye.mul(sqrt(max(off.mul(off).oneMinus(), 0.02))))) as Vec3;
  const cloud = texture(vapour(), at.mul(vec2(0.2, 0.12)).add(vec2(seed.mul(3.7), seed.mul(5.1).add(time.mul(0.01)))));
  const mist = smoothstep(1, 0.1, off).mul(cloud.x.mul(0.8).add(cloud.y.mul(0.35)).sub(0.15).max(0)).mul(0.1);
  material.colorNode = mix(mix(glass(n, 0.5), airyWater(0.7), 0.6), airyWater(0.75), misty);
  material.opacityNode = mix(smoothstep(1, 0.55, off), mist.mul(softly(0.35)), misty).mul(state.z).mul(smoothstep(misty.mul(0.9).add(0.25), misty.mul(2.6).add(0.9), length(positionWorld.sub(cameraPosition))));
  return material;
}
