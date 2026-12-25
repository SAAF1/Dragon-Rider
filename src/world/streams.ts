import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, exp, float, floor, fract, length, max, mix, normalize, positionView, positionWorld, pow, reflect, screenUV, smoothstep, sqrt, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { overSolid, solidAway, solidLight } from '../rendering/behind';
import { tornWater } from '../rendering/froth';
import { rippleTexture, SLOPE_RANGE } from '../rendering/ripples';
import { SUN } from '../rendering/sun';
import type { Placement } from './assets';
import { LEAP, levelAt, widthAt, type Stream } from './streamBed';
import type { Footprint } from './terrainMeadow';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

const { clamp } = THREE.MathUtils;
const ALONG = 18, ACROSS = 6;
/** Metres from which a stream is still more than a thread. */
const SEEN = 1800;
/** The water reaches a little into its banks, and the ground cuts it off there. */
const OVER = 1.16;
/** Boxes along each stream in which nothing grows. */
const PIECES = 5;

const placed: { stream: Stream; matrix: THREE.Matrix4 }[] = [];

/** Where nothing grows and no stones stand: in the beds. */
export function streamPrints(): { print: Footprint; centre: THREE.Vector3; radius: number }[] {
  return placed.flatMap(({ stream: s, matrix }) => Array.from({ length: PIECES }, (_, i) => {
    const share = (i + 0.5) / PIECES, right = widthAt(s, share, -1) * 1.12, left = widthAt(s, share, 1) * 1.12, long = s.long / PIECES / 2 + 0.5, side = new THREE.Vector3(-s.way.z, 0, s.way.x);
    const middle = s.from.clone().addScaledVector(s.way, share * s.long).setY(levelAt(s, share));
    const at = matrix.clone().multiply(new THREE.Matrix4().makeBasis(s.way, new THREE.Vector3(0, 1, 0), side.clone().negate()).setPosition(middle));
    const low = new THREE.Vector3(-long, -4, -left), high = new THREE.Vector3(long, 4, right), ball = new THREE.Box3(low, high).getBoundingSphere(new THREE.Sphere()).applyMatrix4(at);
    return { print: { inverse: at.invert(), low, high }, centre: ball.center, radius: ball.radius };
  }));
}

/** The streams that feed the great falls, from their springs in the grass to the lip. */
export function buildStreams(all: readonly { stream?: Stream | undefined; at: Placement }[]): { object: THREE.Object3D; update(eye: THREE.Vector3): void } {
  const position: number[] = [], run: number[] = [], course: number[] = [], index: number[] = [], parts: { at: THREE.Vector3; low: number }[] = [], helper = new THREE.Object3D(), p = new THREE.Vector3(), way = new THREE.Vector3();
  placed.length = 0;
  for (const { stream: s, at } of all) {
    if (!s) continue;
    helper.position.set(...at.position);
    helper.rotation.set(0, at.turn ?? 0, 0);
    if (typeof at.scale === 'object') helper.scale.set(...at.scale); else helper.scale.setScalar(at.scale ?? 1);
    helper.updateMatrix();
    const matrix = helper.matrix.clone(), first = position.length / 3, scale = helper.scale.x;
    placed.push({ stream: s, matrix });
    way.copy(s.way).transformDirection(matrix);
    parts.push({ at: s.from.clone().applyMatrix4(matrix), low: p.copy(s.from).setY(s.level.at(-1)!).applyMatrix4(matrix).y });
    for (let i = 0; i <= ALONG; i++) {
      // It begins under the ground, behind the spring
      const along = (i / ALONG) * (s.long + 4) - 1.5, on = clamp(along / s.long, 0, 1), flown = Math.max(along - s.long, 0);
      const steep = (levelAt(s, on - 0.06) - levelAt(s, on + 0.06)) / (0.12 * s.long);
      for (let k = 0; k <= ACROSS; k++) {
        const side = k / ACROSS * 2 - 1, aside = side * widthAt(s, on, side) * OVER;
        p.copy(s.from).addScaledVector(s.way, along).add(helper.position.set(-s.way.z, 0, s.way.x).multiplyScalar(aside)).setY(levelAt(s, on) - LEAP * flown ** 2).applyMatrix4(matrix);
        position.push(p.x, p.y, p.z);
        run.push(along * scale, aside * scale, on, steep);
        course.push(way.x, way.z);
        if (i < ALONG && k < ACROSS) {
          const a = first + i * (ACROSS + 1) + k, b = a + ACROSS + 1;
          index.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('run', new THREE.Float32BufferAttribute(run, 4));
  geometry.setAttribute('course', new THREE.Float32BufferAttribute(course, 2));
  const each = ALONG * ACROSS * 6, shown = new THREE.BufferAttribute(new Uint32Array(index.length), 1).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
  geometry.setIndex(shown);
  const mesh = new THREE.Mesh(geometry, streamMaterial());
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  let known = '';
  return {
    object: mesh,
    update(eye) {
      // Nobody sees into a bed from below
      const seen = parts.flatMap(({ at, low }, i) => (eye.y > low - 2 && at.distanceTo(eye) < SEEN ? [i] : [])), key = seen.join();
      if (key === known && mesh.visible === seen.length > 0) return;
      known = key;
      seen.forEach((i, k) => { for (let n = 0; n < each; n++) shown.setX(k * each + n, index[i * each + n]!); });
      shown.needsUpdate = true;
      geometry.setDrawRange(0, seen.length * each);
      mesh.visible = seen.length > 0;
    },
  };
}

/** Quick clear water over a dark bed: threads of ripples that ride down with it, white where it is shallow or steep, and more so towards the lip. */
function streamMaterial(): THREE.MeshBasicNodeMaterial {
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const ripples = rippleTexture(256), torn = tornWater(), time = AIR.time, p = positionWorld as Vec3, view = normalize(p.sub(cameraPosition)).toVar() as Vec3;
  const run = varying(attribute<'vec4'>('run', 'vec4')).toVar(), way = normalize(varying(attribute<'vec2'>('course', 'vec2'))).toVar() as unknown as Vec2, own = length(p.sub(cameraPosition)).toVar();
  const steep = smoothstep(0.05, 0.5, run.w).toVar(), speed = mix(float(1.1), float(3.4), max(smoothstep(0.55, 1, run.z), steep));
  /** Two readings that ride with the water and take turns, so that none is ever drawn out. */
  const riding = (map: THREE.Texture, long: number, wide: number, seconds: number) => {
    const read = (offset: number) => {
      const turn = time.div(seconds).add(offset), since = fract(turn).toVar(), n = floor(turn);
      return texture(map, vec2(run.x.sub(speed.mul(since.sub(0.5)).mul(seconds)).div(long).add(n.mul(0.37)), run.y.div(wide).add(n.mul(0.71)))).mul(float(1).sub(since.mul(2).sub(1).abs()));
    };
    return read(0).add(read(0.5)).toVar();
  };
  const far = smoothstep(160, 30, own);
  const wide = riding(ripples, 9, 4.2, 1.6).xy.sub(0.5).mul(SLOPE_RANGE * 2), small = riding(ripples, 2.6, 1.3, 0.9).xy.sub(0.5).mul(SLOPE_RANGE * 2);
  const slope = wide.mul(0.24).add(small.mul(0.2).mul(far)).mul(mix(float(0.7), float(1.5), max(steep, run.z))).toVar();
  const n = normalize(vec3(slope.x.mul(way.x).sub(slope.y.mul(way.y)).negate(), 1, slope.x.mul(way.y).add(slope.y.mul(way.x)).negate())).toVar() as unknown as Vec3;

  const flat = positionView.z.negate();
  const lean = transformNormalToView(vec3(n.x, 0, n.z)).xy.mul(vec2(-1, 1)).mul(float(0.3).div(own.add(0.7))).mul(smoothstep(0, 0.35, solidAway().sub(flat)));
  const bent = (screenUV as Vec2).add(lean) as Vec2, where = solidAway(bent).greaterThan(flat).select(bent, screenUV) as unknown as Vec2;
  const path = max(solidAway(where).div(flat).sub(1), 0).mul(own).toVar(), deep = path.mul(max(view.y.negate(), 0.04)).toVar();
  const sun = (SUN.colour as unknown as Vec3).mul(LIGHT.sunShare(p)).toVar(), sky = LIGHT.fill(p, vec3(0, 1, 0) as unknown as Vec3).toVar();
  const clear = exp(vec3(0.55, 0.24, 0.27).mul(path.add(deep)).negate()).toVar();
  const under = solidLight(where).mul(0.86).mul(clear).add(vec3(0.012, 0.03, 0.026).mul(sun.mul(max(SUN.direction.y, 0.08)).add(sky)).mul(0.5).mul(vec3(1).sub(clear)));

  const fresnel = pow(max(dot(n, view.negate()), 0.02).oneMinus(), 5).mul(0.98).add(0.02), thrown = reflect(view, n);
  const mirror = LIGHT.mirror(p, normalize(vec3(thrown.x, max(thrown.y, 0.03), thrown.z)) as Vec3, float(0.1));
  const glint = pow(max(dot(thrown, SUN.direction), 0), 420).mul(5).mul(sun);

  // White water: over shallows, down every step, in threads towards the lip
  const threads = riding(torn, 7.5, 2.4, 1.3), broken = riding(torn, 23, 9, 2.2), much = max(steep.mul(0.7), smoothstep(0.7, 1, run.z).mul(0.5)).add(smoothstep(0.3, 0.06, deep).mul(0.25)).add(0.06);
  const foam = smoothstep(float(1).sub(much), float(1.75).sub(much), threads.x.mul(0.62).add(broken.x.mul(0.5)).add(threads.y.mul(0.35))).mul(0.85).toVar();
  const white = sky.mul(0.24).add(sun.mul(max(dot(n, SUN.direction), 0).mul(0.2).add(0.04)));
  material.colorNode = mix(mix(under, mirror, fresnel).add(glint), white, foam);
  material.opacityNode = smoothstep(0, 0.05, sqrt(deep.mul(0.05)));
  return material;
}
