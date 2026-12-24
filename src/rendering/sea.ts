import * as THREE from 'three/webgpu';
import {
  cameraPosition, clamp, color, cos, dot, exp, float, length, max, min, mix, mx_noise_float, normalize, positionLocal, positionWorld, pow, reflect, sin,
  smoothstep, texture, transformNormalToView, uniform, varying, vec2, vec3,
} from 'three/tsl';
import { AIR } from '../light/worldField';
import { rippleTexture, SLOPE_RANGE } from './ripples';
import { SHORE_REACH, type Shore } from '../world/shore';
import { SUN } from './sun';
import type { Surroundings } from '../light/surroundings';

type Scalar = ReturnType<typeof uniform<'float', number>>;

/** What the sea reflects, shared with the dome. */
export interface SeaSky {
  light: Surroundings;
  cover: Scalar;
  time: Scalar;
}

/** Swells big enough to be real geometry: length and height in metres, and heading in radians from +x. The wind blows along +x. */
const SWELLS = [
  { length: 137, height: 1.05, heading: 0.35 },
  { length: 83, height: 0.7, heading: -0.42 },
  { length: 51, height: 0.46, heading: 0.95 },
  { length: 33, height: 0.31, heading: -0.1 },
  { length: 21, height: 0.2, heading: -1.05 },
  { length: 13, height: 0.13, heading: 0.6 },
].map((w) => {
  const k = (2 * Math.PI) / w.length;
  return { ...w, k, speed: Math.sqrt(9.81 * k), x: Math.cos(w.heading), z: Math.sin(w.heading) };
});
/** How far crests lean over their fronts. 1 would fold them. */
const SHARPNESS = 0.62;
const TOTAL_STEEPNESS = SWELLS.reduce((sum, w) => sum + w.k * w.height, 0);

/** Colours are three numbers in the shader, but the types keep them apart. */
const rgb = (c: unknown) => c as THREE.Node<'vec3'>;

/** How rough the sea is, from 0 to 1. Atmosphere sets it for each look. */
export const SWELL = uniform(1);

const SHORE_SIZE = 1024;
const shoreMap = new THREE.DataTexture(new Uint16Array(SHORE_SIZE ** 2 * 2).fill(THREE.DataUtils.toHalfFloat(SHORE_REACH)), SHORE_SIZE, SHORE_SIZE, THREE.RGFormat, THREE.HalfFloatType);
shoreMap.minFilter = shoreMap.magFilter = THREE.LinearFilter;
shoreMap.needsUpdate = true;
/** Corner and span of the map in the world. */
const shoreArea = uniform(new THREE.Vector3(0, 0, 1));

/** Height of the swell in metres at a place and time, for things that float or leap. Ignores the small ripples. */
export function swellHeight(x: number, z: number, seconds: number): number {
  return SWELL.value * SWELLS.reduce((sum, w) => sum + w.height * Math.cos(w.k * (w.x * x + w.z * z) - w.speed * seconds), 0);
}

/** Tell the sea where the rocks are. */
export function setShore(shore: Shore): void {
  const half = shoreMap.image.data as unknown as Uint16Array;
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(shore.cells[i]!);
  shoreMap.needsUpdate = true;
  shoreArea.value.set(shore.centre[0] - shore.span / 2, shore.centre[1] - shore.span / 2, shore.span);
}

/** Rings of quads that widen with distance, so near water is finely cut and the horizon costs almost nothing. */
function rings(first = 1.2, growth = 1.095, count = 104, around = 144): THREE.BufferGeometry {
  const position = [0, 0, 0], index: number[] = [];
  for (let r = 0; r < count; r++) {
    const radius = r === count - 1 ? 13500 : first * growth ** r;
    for (let a = 0; a < around; a++) {
      const angle = ((a + (r % 2) / 2) / around) * Math.PI * 2;
      position.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    }
  }
  const at = (r: number, a: number) => 1 + r * around + (a % around);
  for (let a = 0; a < around; a++) index.push(0, at(0, a + 1), at(0, a));
  for (let r = 0; r < count - 1; r++) {
    for (let a = 0; a < around; a++) {
      if (r % 2) index.push(at(r, a), at(r + 1, a + 1), at(r + 1, a), at(r, a), at(r, a + 1), at(r + 1, a + 1));
      else index.push(at(r, a), at(r, a + 1), at(r + 1, a), at(r, a + 1), at(r + 1, a + 1), at(r + 1, a));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  return geometry;
}

export function makeSea(shared: SeaSky): { mesh: THREE.Mesh; follow(camera: THREE.Vector3): void } {
  const { time, cover, light } = shared;
  const white = rgb(color(0xdfe8e6));
  const at = uniform(new THREE.Vector2());
  const ripples = rippleTexture();

  // Swells. Each one fades out where the rings get too wide to carry it; from there on it only bends the light.
  const rest = positionLocal.xz.add(at);
  const away = length(vec3(positionLocal.x, cameraPosition.y, positionLocal.z));
  const phase = (w: (typeof SWELLS)[number], p: THREE.Node<'vec2'>) => p.x.mul(w.x * w.k).add(p.y.mul(w.z * w.k)).sub(time.mul(w.speed));
  let moved: THREE.Node<'vec3'> = vec3(rest.x.sub(at.x), 0, rest.y.sub(at.y));
  for (const w of SWELLS) {
    const size = SWELL.mul(float(1).sub(smoothstep(w.length * 1.3, w.length * 2.8, away))).mul(w.height);
    const lean = sin(phase(w, rest)).mul(size).mul(-SHARPNESS);
    moved = moved.add(vec3(lean.mul(w.x), cos(phase(w, rest)).mul(size), lean.mul(w.z)));
  }

  const p = varying(rest);
  const toEye = cameraPosition.sub(positionWorld);
  const distance = length(toEye);
  const view = toEye.div(distance);
  let slope: THREE.Node<'vec2'> = vec2(0, 0);
  let bunch: THREE.Node<'float'> = float(0);
  let lift: THREE.Node<'float'> = float(0);
  for (const w of SWELLS) {
    const steep = SWELL.mul(w.k * w.height).toVar();
    const wave = phase(w, p).toVar();
    slope = slope.sub(vec2(w.x, w.z).mul(sin(wave).mul(steep)));
    bunch = bunch.add(cos(wave).mul(steep));
    lift = lift.add(cos(wave).mul(w.height));
  }
  slope = slope.div(max(float(1).sub(bunch.mul(SHARPNESS)), 0.4));

  // Currents bend everything that lies on the water, so nothing repeats in straight rows
  const bend = vec2(mx_noise_float(vec3(p.mul(0.0031), time.mul(0.008))), mx_noise_float(vec3(p.mul(0.0031), time.mul(0.008).add(40)))).mul(95).toVar();

  // Wind ripples: one texture at several sizes, turned and sliding at different speeds so no pattern shows.
  const layer = (metres: number, turn: number, speed: number) => {
    const c = Math.cos(turn), s = Math.sin(turn);
    const q = p.add(bend.mul(Math.min(metres / 90, 1.6)));
    const place = vec2(q.x.mul(c).add(q.y.mul(s)).sub(time.mul(speed)), q.y.mul(c).sub(q.x.mul(s))).div(metres);
    const read = texture(ripples, place).toVar();
    const lean = read.xy.sub(0.5).mul(SLOPE_RANGE * 2);
    return { slope: vec2(lean.x.mul(c).sub(lean.y.mul(s)), lean.x.mul(s).add(lean.y.mul(c))), fold: read.z.sub(0.3) };
  };
  // The wind lies on the sea in patches: broad regions, cat's paws running through them, and slicks that stay smooth and drawn out along the wind
  const region = mx_noise_float(vec3(p.mul(0.00085), time.mul(0.004))).toVar();
  const paws = AIR.gust(p).toVar(), wake = length(AIR.wash(vec3(p.x, 0, p.y))).toVar();
  const slick = smoothstep(0.1, 0.42, mx_noise_float(vec3(AIR.along(p.add(bend) as THREE.Node<'vec2'>).mul(vec2(0.0011, 0.0068)), time.mul(0.006)))).toVar();
  const gust = clamp(region.mul(0.7).add(paws.mul(0.95)).add(0.5), 0.3, 1.8).mul(slick.mul(0.62).oneMinus()).toVar();
  const long = layer(1130, 0.45, 8), wide = layer(263, 0.2, 5.5), middle = layer(71, -0.5, 3.1), fine = layer(17.3, 0.75, 1.5);
  const chop = SWELL.mul(gust).toVar();
  slope = slope.add(long.slope.mul(SWELL).mul(0.3)).add(wide.slope.mul(chop).mul(0.62)).add(middle.slope.mul(chop).mul(0.6)).add(fine.slope.mul(chop).mul(0.5));
  const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();

  // How rough the water is inside one pixel, where separate waves can no longer be seen
  const blur = SWELL.mul(float(1).sub(exp(distance.mul(-0.0022)))).mul(0.13).mul(gust.mul(0.75).add(0.3)).toVar();

  // Rocks
  const shore = (q: THREE.Node<'vec2'>) => texture(shoreMap, q.sub(shoreArea.xy).div(shoreArea.z)).level(float(0));
  const toRock = shore(p).x.toVar();

  // What the surface mirrors: the painted sky, or the cliff standing in the way
  const bounced = reflect(view.negate(), normal);
  const mirror = normalize(vec3(bounced.x, bounced.y.abs().add(blur.mul(1.2)).add(0.01), bounced.z)).toVar();
  const flat = max(length(mirror.xz), 0.05).toVar();
  const course = mirror.xz.div(flat);
  let run: THREE.Node<'float'> = max(toRock.mul(0.9), 2);
  for (let i = 0; i < 3; i++) run = run.add(max(shore(p.add(course.mul(run))).x.mul(0.95), 2)).toVar();
  const met = shore(p.add(course.mul(run))).toVar();
  const rise = run.mul(mirror.y).div(flat);
  const blocked = float(1).sub(smoothstep(4, 22, met.x)).mul(float(1).sub(smoothstep(blur.mul(-3).add(0.6), blur.mul(3).add(1), rise.div(max(met.y, 1)))));
  const clear = light.skyAt(mirror, float(0.1));
  const cloudy = rgb(light.cloudShade).mul(1.15);
  const above = mix(clear, cloudy, cover.mul(0.6).mul(smoothstep(0.02, 0.2, mirror.y)));
  // Cliffs in the mirror are lit like the cliffs themselves: a dark foot, a paler top, and sun on the sides that face it
  const lit = rgb(SUN.colour).mul(max(dot(course, SUN.direction.xz).negate(), 0).mul(0.55)).add(rgb(light.down).mul(0.24));
  const stone = lit.mul(vec3(0.052, 0.049, 0.043)).mul(rise.div(max(met.y, 1)).mul(0.9).add(0.35));
  const there = p.add(course.mul(run));
  const cliff = mix(stone, light.haze(vec3(course.x, 0, course.y)), light.mistShare(cameraPosition, vec3(there.x, rise, there.y)));
  const mirrored = mix(above, cliff, blocked);
  const facing = max(dot(normal, view), 0.001);
  // Fresnel, averaged over the unseen waves in the pixel
  const fresnel = pow(float(1).sub(facing), exp(blur.mul(-2.69)).mul(5)).div(pow(blur, 1.5).mul(22.7).add(1)).mul(0.98).add(0.02).toVar();

  // Water: dark from above, and green where light comes through the thin top of a wave
  const height = lift.mul(SWELL).add(wide.fold.mul(1.4)).toVar();
  const through = smoothstep(0.1, 2.4, height).mul(pow(max(dot(view.negate(), SUN.direction), 0), 2).mul(0.7).add(0.3)).mul(smoothstep(0.75, 0.15, view.y)).mul(exp(distance.mul(-0.0035)));
  // Blue where it is deep, greener towards the rocks, milky where surf has beaten air into it
  const shelf = exp(toRock.mul(-0.011)).toVar(), milk = exp(toRock.mul(-0.045)).mul(SWELL).mul(0.55);
  const deep = mix(mix(vec3(0.004, 0.026, 0.043), vec3(0.006, 0.036, 0.039), region.mul(0.8).add(0.5).clamp(0, 1)), vec3(0.011, 0.062, 0.056), shelf);
  const body = mix(mix(deep, vec3(0.05, 0.17, 0.16), milk), vec3(0.016, 0.16, 0.15), through);

  // Foam: caps on folding crests, thin drifting streaks, and surf that swells and drains against the rocks
  const net = texture(ripples, vec2(p.x.add(p.y.mul(0.35)), p.y.sub(p.x.mul(0.35))).div(23).sub(time.mul(0.011))).a;
  const grain = texture(ripples, vec2(p.y, p.x).div(7.7).add(time.mul(0.013))).a;
  const coarse = texture(ripples, vec2(p.x.sub(p.y.mul(0.4)), p.y.add(p.x.mul(0.4))).div(97).add(time.mul(0.004))).a;
  const lace = mix(net.mul(0.62).add(grain.mul(0.5)), coarse.mul(0.7).add(0.22), smoothstep(150, 900, distance)).toVar();
  const cap = smoothstep(0.16, 0.46, bunch.mul(0.7 / TOTAL_STEEPNESS * 0.6).add(wide.fold.mul(0.34)).add(middle.fold.mul(0.42)).mul(chop));
  const streak = smoothstep(1.05, 1.6, gust).mul(0.3).add(0.09).mul(SWELL);
  const ragged = mx_noise_float(vec3(p.mul(0.07), time.mul(0.12))).toVar();
  const breath = sin(toRock.mul(0.24).add(time.mul(0.85)).add(ragged.mul(5))).mul(0.5).add(0.5);
  const reach = ragged.mul(16).add(27).add(breath.mul(9)).mul(SWELL.mul(0.6).add(0.4));
  const surf = pow(clamp(float(1).sub(toRock.sub(2.5).div(reach)), 0, 1), 1.15).mul(mix(float(1.2), breath.mul(0.45).add(0.6), smoothstep(3, 12, toRock)));
  // Long lines of old foam that the wind and currents have drawn out, bending round each other
  const lines = mx_noise_float(vec3(AIR.along(p.add(bend) as THREE.Node<'vec2'>).mul(vec2(0.0036, 0.0135)), time.mul(0.012))).abs();
  const patches = smoothstep(0.02, 0.34, mx_noise_float(vec3(p.mul(0.0024), 7)));
  // Broken where the wind has torn them, and spread wide in some places
  const torn = mx_noise_float(vec3(p.mul(0.021), time.mul(0.03))).mul(0.5).add(0.5).toVar();
  const trail = smoothstep(torn.mul(0.2).add(0.05), 0, lines).mul(patches).mul(smoothstep(0.28, 0.62, torn)).mul(SWELL.mul(0.5).add(0.5)).mul(0.92);
  // Wings beating low whip the water white
  const amount = clamp(max(max(cap.mul(0.95), surf.mul(1.1)), trail).add(streak).add(smoothstep(3, 15, wake).mul(0.75)), 0, 1.25).toVar();
  const foam = smoothstep(float(1).sub(amount), float(1.62).sub(amount), lace).mul(smoothstep(0.02, 0.2, amount)).toVar();

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  material.positionNode = moved;
  material.normalNode = transformNormalToView(normal);
  material.userData.ownMirror = true; // the mirror above replaces the usual sky reflection
  material.colorNode = mix(body, white, foam);
  material.roughnessNode = mix(min(blur.mul(1.6).add(0.16), 0.5), float(0.9), foam);
  material.emissiveNode = mirrored.mul(fresnel).mul(float(1).sub(foam));

  const mesh = new THREE.Mesh(rings(), material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {
    mesh,
    follow(camera) {
      mesh.position.set(camera.x, 0, camera.z);
      at.value.set(camera.x, camera.z);
    },
  };
}
