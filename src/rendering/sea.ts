import * as THREE from 'three/webgpu';
import {
  abs, Break, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, color, cos, dFdx, dFdy, dot, exp, float, Fn, getScreenPosition, If, length, log2, Loop, max, min, mix, normalize, output,
  positionLocal, positionView, positionWorld, pow, reflect, screenUV, sin, smoothstep, sqrt, texture, transformNormalToView, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { AIR } from '../light/worldField';
import { FIRES } from '../light/fires';
import { solidAway, solidLight } from './behind';
import { vapour } from './froth';
import { makeSpindrift } from './spindrift';
import { rippleTexture, SLOPE_RANGE } from './ripples';
import { flicker } from './steady';
import { heave, phaseOf, surge, SWELL, swellHeight, SWELLS, WIND } from './surge';
import { SHORE_REACH, type Shore } from '../world/shore';
import { SUN } from './sun';
import { WAKE } from './wake';
import type { Quality } from '../core/settings';
import type { Surroundings } from '../light/surroundings';

export { SWELL, swellHeight };

type Scalar = ReturnType<typeof uniform<'float', number>>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type Float = THREE.Node<'float'>;

/** What the sea reflects, shared with the dome. */
export interface SeaSky {
  light: Surroundings;
  cover: Scalar;
  time: Scalar;
}

/** How far crests lean over their fronts. 1 would fold them. */
const SHARPNESS = 0.8;

/** Colours are three numbers in the shader, but the types keep them apart. */
const rgb = (c: unknown) => c as Vec3;

const SHORE_SIZE = 1024;
/** Metres to the nearest rock, how tall it stands, how hard falling water beats on the sea, and how much foam the wind has carried here from the rocks. */
const shoreMap = new THREE.DataTexture(new Uint16Array(SHORE_SIZE ** 2 * 4), SHORE_SIZE, SHORE_SIZE, THREE.RGBAFormat, THREE.HalfFloatType);
for (let i = 0; i < SHORE_SIZE ** 2; i++) (shoreMap.image.data as unknown as Uint16Array)[i * 4] = THREE.DataUtils.toHalfFloat(SHORE_REACH);
shoreMap.minFilter = shoreMap.magFilter = THREE.LinearFilter;
shoreMap.needsUpdate = true;
/** Corner and span of the map in the world. */
const shoreArea = uniform(new THREE.Vector3(0, 0, 1));

/** Tell the sea where the rocks are, and where waterfalls come down on it. */
export function setShore(shore: Shore, falls: readonly { x: number; z: number; reach: number }[] = []): void {
  const { size, span, cells } = shore, cell = span / size, left = shore.centre[0] - span / 2, back = shore.centre[1] - span / 2;
  // A tall rock ends at no hard line in the mirror
  let tall = Float32Array.from({ length: size * size }, (_, i) => cells[i * 2 + 1]!), next = new Float32Array(size * size);
  for (let pass = 0; pass < 4; pass++) {
    const step = pass % 2 ? size : 1, R = 4;
    for (let i = 0; i < tall.length; i++) {
      let sum = 0;
      for (let k = -R; k <= R; k++) sum += tall[Math.min(Math.max(i + k * step, 0), tall.length - 1)]!;
      next[i] = sum / (R * 2 + 1);
    }
    [tall, next] = [next, tall];
  }
  // Foam torn off the rocks drifts away down the wind, cell by cell
  const trail = new Float32Array(size * size), [wx, wz] = [Math.cos(WIND), Math.sin(WIND)], fade = Math.exp(-cell / 140);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const i = r * size + c, from = r && c ? (trail[i - 1]! * wx * (1 - wz) + trail[i - size]! * wz * (1 - wx) + trail[i - size - 1]! * wx * wz) / (wx + wz - wx * wz) : 0;
      trail[i] = Math.max(Math.min(1, Math.max(0, 1.25 - cells[i * 2]! / 14)), from * fade);
    }
  }
  const pool = new Float32Array(size * size);
  for (const { x, z, reach } of falls) {
    const c0 = (x - left) / cell - 0.5, r0 = (z - back) / cell - 0.5, far = (reach * 2.6) / cell;
    for (let r = Math.max(0, Math.ceil(r0 - far)); r <= Math.min(size - 1, r0 + far); r++) {
      for (let c = Math.max(0, Math.ceil(c0 - far)); c <= Math.min(size - 1, c0 + far); c++) pool[r * size + c] = Math.max(pool[r * size + c]!, Math.exp(-(((r - r0) ** 2 + (c - c0) ** 2) * cell * cell) / (reach * reach)));
    }
  }
  const half = shoreMap.image.data as unknown as Uint16Array, to = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < size * size; i++) half.set([to(cells[i * 2]!), to(tall[i]!), to(pool[i]!), to(trail[i]!)], i * 4);
  shoreMap.needsUpdate = true;
  shoreArea.value.set(left, back, span);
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

/** How far the search for a mirrored thing goes: steps along the ray, how much longer each is than the last, and halvings once it is found. */
export const MIRROR: Record<Quality, { steps: number; growth: number; halvings: number }> = {
  performance: { steps: 0, growth: 2, halvings: 0 }, balanced: { steps: 8, growth: 2.25, halvings: 2 }, cinematic: { steps: 15, growth: 1.55, halvings: 4 },
  ultra: { steps: 30, growth: 1.26, halvings: 5 },
};
const mirror = { steps: uniform(MIRROR.balanced.steps, 'int'), growth: uniform(MIRROR.balanced.growth), halvings: uniform(MIRROR.balanced.halvings, 'int'), /** 1 where long steps may miss a cliff, so that the map is asked as well. */ doubt: uniform(1) };
export function setMirror(quality: Quality): void {
  const { steps, growth, halvings } = MIRROR[quality];
  mirror.steps.value = steps;
  mirror.growth.value = growth;
  mirror.halvings.value = halvings;
  mirror.doubt.value = quality === 'cinematic' || quality === 'ultra' ? 0 : 1;
}

/** What the water mirrors of the solid things on the screen. Alpha: how surely it was found. Below zero: the ray left the screen before it met anything. */
export const solidMirror = Fn(([from, way]: [Vec3, Vec3]) => {
  const found = vec4(0, 0, 0, -1).toVar(), last = float(0).toVar(), t = flicker().mul(1.1).add(1.2).toVar();
  const start = cameraViewMatrix.mul(vec4(from, 1)).xyz.toVar(), along = cameraViewMatrix.mul(vec4(way, 0)).xyz.toVar();
  const at = (far: Float) => start.add(along.mul(far)) as Vec3;
  Loop(mirror.steps, () => {
    const q = at(t).toVar(), place = getScreenPosition(q, cameraProjectionMatrix).toVar();
    If(q.z.greaterThan(-0.5).or(place.x.lessThan(0)).or(place.x.greaterThan(1)).or(place.y.lessThan(0)).or(place.y.greaterThan(1)), () => {
      found.a.assign(-1);
      Break();
    });
    const beyond = q.z.negate().sub(solidAway(place as Vec2)).toVar();
    If(beyond.greaterThan(0).and(beyond.lessThan(t.sub(last).mul(1.6).add(3))), () => {
      const low = last.toVar(), high = t.toVar();
      Loop(mirror.halvings, () => {
        const middle = low.add(high).mul(0.5).toVar(), m = at(middle as Float).toVar();
        const behind = m.z.negate().greaterThan(solidAway(getScreenPosition(m, cameraProjectionMatrix) as Vec2)).toVar();
        high.assign(behind.select(middle, high));
        low.assign(behind.select(low, middle));
      });
      const end = getScreenPosition(at(high as Float), cameraProjectionMatrix).toVar();
      const edge = max(smoothstep(0, 0.06, end.x).mul(smoothstep(1, 0.94, end.x)).mul(smoothstep(0, 0.08, end.y)), 0.01);
      found.assign(vec4(min(solidLight(end as Vec2), 8), edge));
      Break();
    });
    last.assign(t);
    t.assign(t.mul(mirror.growth).add(1));
    found.a.assign(0);
  });
  return found;
});

export function makeSea(shared: SeaSky): { mesh: THREE.Mesh; follow(camera: THREE.Vector3): void } {
  const { time, cover, light } = shared;
  const white = rgb(color(0xdfe8e6));
  const at = uniform(new THREE.Vector2());
  const ripples = rippleTexture(512, 8), wander = vapour();

  // Swells. Each one fades out where the rings get too wide to carry it; from there on it only bends the light.
  const rest = positionLocal.xz.add(at);
  const away = length(vec3(positionLocal.x, cameraPosition.y, positionLocal.z));
  const phase = phaseOf;
  let moved: Vec3 = vec3(rest.x.sub(at.x), 0, rest.y.sub(at.y));
  for (const w of SWELLS) {
    const size = SWELL.mul(float(1).sub(smoothstep(w.length * 1.3, w.length * 2.8, away))).mul(w.height);
    const lean = sin(phase(w, rest)).mul(size).mul(-SHARPNESS);
    moved = moved.add(vec3(lean.mul(w.x), cos(phase(w, rest)).mul(size), lean.mul(w.z)));
  }

  /** The nearest rock, from the map. */
  const shore = (q: Vec2) => texture(shoreMap, q.sub(shoreArea.xy).div(shoreArea.z)).level(float(0));
  /** What the last crest does to the rocks nearby. */
  const strike = (q: Vec2) => {
    const step = shoreArea.z.div(SHORE_SIZE).mul(2), here = shore(q).x, lean = vec2(shore(q.add(vec2(step, 0)) as Vec2).x.sub(here), shore(q.add(vec2(0, step)) as Vec2).x.sub(here));
    return { toRock: here, ...surge(q, lean.div(max(length(lean), 0.01)) as Vec2) };
  };
  const nearRock = strike(rest as Vec2);
  moved = moved.add(vec3(0, heave(nearRock.toRock as Float, nearRock.since, nearRock.force).mul(smoothstep(260, 120, away)), 0));

  const p = varying(rest);
  const toEye = cameraPosition.sub(positionWorld);
  const distance = length(toEye).toVar();
  const view = toEye.div(distance).toVar() as Vec3;
  // Metres of sea that one pixel covers. Waves shorter than that can not be seen one by one: they make the mirror rough instead
  const px = dFdx(p).toVar(), py = dFdy(p).toVar(), one = max(length(px), 1e-4), other = max(length(py), 1e-4), grain = sqrt(one.mul(other)).toVar();
  /** Slow noise, 0..1, whose patches are about so many metres wide. */
  const patchy = (q: Vec2, metres: number, seed: number, drift = 0) => texture(wander, q.div(metres * 4).add(vec2(seed, seed * 1.7)).add(time.mul(drift))).toVar();
  // Currents bend everything that lies on the water, so nothing repeats in straight rows
  const current = (metres: number, seed: number, drift: number) => texture(wander, p.div(metres * 4).add(vec2(seed, seed * 1.7)).add(time.mul(drift))).level(float(5)).r;
  const bend = vec2(current(420, 0.13, 0.0005), current(510, 0.57, -0.0004)).sub(0.5).mul(150).toVar();
  // Crests of the long swell are short and wander. Close by they lie where swellHeight says; far off, where nobody can tell, they may bend and break off
  const wandering = smoothstep(250, 1100, distance).toVar(), swept = p.add(bend.mul(wandering).mul(1.7)).toVar() as unknown as Vec2;
  const broken = mix(float(1), smoothstep(0.32, 0.66, current(260, 0.83, 0.0006)).mul(1.5).add(0.15), wandering).toVar();
  let slope: Vec2 = vec2(0, 0);
  let bunch: Float = float(0), lift: Float = float(0), unseen: Float = float(0);
  for (const w of SWELLS) {
    const steep = SWELL.mul(w.k * w.height).mul(broken), way = vec2(w.x, w.z);
    const covers = abs(dot(way, px)).add(abs(dot(way, py))).mul(w.k * 0.5);
    const clear = exp(covers.mul(covers).negate()).toVar();
    const wave = phase(w, swept).toVar();
    slope = slope.sub(way.mul(sin(wave).mul(steep).mul(clear)));
    bunch = bunch.add(cos(wave).mul(steep).mul(clear));
    lift = lift.add(cos(wave).mul(w.height).mul(clear));
    unseen = unseen.add(steep.mul(steep).mul(0.5).mul(clear.mul(clear).oneMinus()));
  }
  bunch = bunch.toVar();
  slope = slope.div(max(float(1).sub(bunch.mul(SHARPNESS)), 0.4));

  // Wind waves: one texture at several sizes, turned and sliding at different speeds so no pattern shows
  const layer = (metres: number, off: number, speed: number) => {
    const c = Math.cos(WIND + off), s = Math.sin(WIND + off);
    const q = p.add(bend.mul(0.75));
    const place = vec2(q.x.mul(c).add(q.y.mul(s)).sub(time.mul(speed)), q.y.mul(c).sub(q.x.mul(s))).div(metres);
    const read = texture(ripples, place).toVar();
    const lean = read.xy.sub(0.5).mul(SLOPE_RANGE * 2);
    // Every size of ripple between an eighth of the square and a hundred-and-fiftieth of it brings about the same share of the slopes
    const lost = clamp(log2(grain.mul(300 / metres).add(1)).div(4.4), 0, 1);
    return { slope: vec2(lean.x.mul(c).sub(lean.y.mul(s)), lean.x.mul(s).add(lean.y.mul(c))), fold: read.z.sub(0.3), lost, place, c, s };
  };
  // The wind lies on the sea in patches: broad regions, cat's paws running through them, and slicks that stay smooth and drawn out along the wind
  const region = patchy(p, 1250, 0.31).r.mul(2).sub(1).toVar();
  const paws = AIR.gust(p).toVar(), wake = length(AIR.wash(vec3(p.x, 0, p.y))).toVar();
  const windward = AIR.along(p.add(bend) as Vec2).toVar();
  const slick = smoothstep(0.52, 0.74, patchy(windward.mul(vec2(0.17, 1)) as Vec2, 150, 0.77).r).toVar();
  const gust = clamp(region.mul(0.5).add(paws.mul(0.95)).add(0.5), 0.3, 1.8).mul(slick.mul(0.55).oneMinus()).toVar();
  const chop = SWELL.mul(gust).toVar();
  // Slicks and wind lanes calm the short waves far more than the long ones, and every size has places of its own where it is high
  const ruffled = chop.mul(slick.mul(0.75).oneMinus()).mul(paws.mul(0.7).add(0.62)).toVar(), uneven = patchy(p, 610, 0.09).r.mul(1.1).add(0.42).toVar();
  /** 0 in fair weather, 1 in a storm at sea. */
  const heavy = smoothstep(0.95, 1.35, SWELL).toVar();
  const parts = [
    { ...layer(640, -0.34, 8), much: chop.mul(region.mul(0.3).add(0.62)) }, { ...layer(173, 0.47, 4.4), much: chop.mul(uneven).mul(0.86) }, { ...layer(47, -0.78, 2.4), much: ruffled.mul(uneven.oneMinus().mul(0.6).add(0.72)) },
    { ...layer(12.9, 0.21, 1.3), much: ruffled.mul(0.62).add(0.03) }, { ...layer(3.9, -0.52, 0.7), much: ruffled.mul(0.44).add(0.05) },
  ] as const;
  for (const { slope: lean, lost, much } of parts) {
    slope = slope.add(lean.mul(much));
    unseen = unseen.add(much.mul(much).mul(0.04).mul(lost));
  }
  const [wide, middle, fine] = parts;

  // Rocks, falls, and the foam that drifts away from both
  const near = shore(p).toVar(), toRock = near.x, pool = near.z.mul(patchy(p, 9, 0.2, 0.05).r.mul(0.9).add(0.5)).toVar(), trailing = near.w;

  // What a low flight does to the water
  const track = WAKE.at(p).toVar();
  slope = slope.add(track.xy).add(WAKE.pressed(p));
  const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar() as Vec3;
  /** How much the slopes inside one pixel differ. */
  const rough = sqrt(unseen.add(0.0004)).toVar();
  const nearby = exp(distance.mul(-0.0035)).toVar();

  // What the surface mirrors: what stands in the way on the screen, cliffs beside the screen as the map knows them, or the sky
  const shaken = normalize(normal.add(vec3(flicker().sub(0.5), 0, flicker().mul(7.31).fract().sub(0.5)).mul(rough.mul(0.9)))) as Vec3;
  const bounced = reflect(view.negate(), shaken);
  const mirrorWay = normalize(vec3(bounced.x, bounced.y.abs().add(rough.mul(0.35)).add(0.01), bounced.z)).toVar() as Vec3;
  const flat = max(length(mirrorWay.xz), 0.05).toVar();
  const course = mirrorWay.xz.div(flat);
  let run: Float = max(toRock.mul(0.9), 2);
  for (let i = 0; i < 3; i++) run = run.add(max(shore(p.add(course.mul(run)) as Vec2).x.mul(0.95), 2)).toVar();
  const met = shore(p.add(course.mul(run)) as Vec2).toVar();
  const rise = run.mul(mirrorWay.y).div(flat);
  const blocked = float(1).sub(smoothstep(4, 30, met.x)).mul(float(1).sub(smoothstep(rough.mul(-2).add(0.5), rough.mul(2).add(1.1), rise.div(max(met.y, 1)))));
  const clearSky = light.skyAt(mirrorWay, clamp(rough.mul(1.6).add(0.05), 0, 0.5));
  const cloudy = rgb(light.cloudShade).mul(1.15);
  const above = mix(clearSky, cloudy, cover.mul(0.6).mul(smoothstep(0.02, 0.2, mirrorWay.y)));
  // Cliffs in the mirror are lit like the cliffs themselves: a dark foot, a paler top, and sun on the sides that face it
  const lit = rgb(SUN.colour).mul(max(dot(course, SUN.direction.xz).negate(), 0).mul(0.55)).add(rgb(light.down).mul(0.24));
  const stone = lit.mul(vec3(0.052, 0.049, 0.043)).mul(rise.div(max(met.y, 1)).mul(0.9).add(0.35));
  const there = p.add(course.mul(run));
  const cliff = mix(stone, light.haze(vec3(course.x, 0, course.y)), light.mistShare(cameraPosition, vec3(there.x, rise, there.y)));
  const seen = solidMirror(positionWorld, mirrorWay).toVar() as unknown as Vec4;
  const beside = mix(above, cliff, blocked.mul(abs(seen.w).greaterThan(0.005).select(float(1), mirror.doubt)));
  const mirrored = mix(beside, seen.rgb, clamp(seen.w, 0, 1).mul(smoothstep(3000, 1200, distance)));
  const facing = max(dot(normal, view), 0.001);
  // Fresnel, averaged over the unseen waves in the pixel
  const fresnel = pow(float(1).sub(facing), exp(rough.mul(-2.69)).mul(5)).div(pow(rough, 1.5).mul(22.7).add(1)).mul(0.98).add(0.02).toVar();

  // Surf: every crest that strikes the rock leaves a white apron, which spreads, tears into lace and fades until the next one comes
  const { since, force } = strike(p as Vec2), ragged = patchy(p, 15, 0.05, 0.004).r.mul(2).sub(1).toVar();
  const spread = exp(since.div(-2.8)).oneMinus();
  const apron = force.mul(spread.mul(25).add(9)).add(heavy.mul(7).add(2)).mul(ragged.mul(0.75).add(1)).toVar();
  const surf = pow(clamp(float(1).sub(toRock.sub(1).div(apron)), 0, 1), 0.8).mul(exp(since.div(-7.5)).mul(force.mul(0.7).add(0.65)).add(heavy.mul(0.34).add(0.24))).toVar();
  // What lies under the water, bent by the waves, and lost in the green the deeper it lies
  const tilt = transformNormalToView(vec3(slope.x.negate(), 0, slope.y.negate())).xy.mul(vec2(1, -1)).mul(float(1.4).div(distance.add(6)));
  const own = positionView.z.negate(), bent = screenUV.add(tilt.clamp(-0.05, 0.05)).toVar() as unknown as Vec2;
  const place = solidAway(bent).greaterThan(own).select(bent, screenUV) as Vec2;
  const sunk = max(solidAway(place).div(own).sub(1), 0).mul(distance).toVar();
  const passes = exp(vec3(0.34, 0.085, 0.1).mul(sunk.add(sunk.mul(view.y))).negate()).mul(max(pool, surf).mul(0.95).oneMinus().max(0)).toVar();
  const under = solidLight(place).mul(passes).mul(0.92);

  // Water: dark from above, and green where light comes through the thin top of a wave
  const height = lift.mul(SWELL).add(wide.fold.mul(1.6)).add(middle.fold.mul(0.5)).toVar();
  const crest = smoothstep(0.5, 2.9, height.add(wide.fold.mul(1.2)).add(middle.fold.mul(1.5))).toVar();
  // Blue where it is deep, greener towards the rocks, milky where surf has beaten air into it
  const shelf = exp(toRock.mul(-0.011)).toVar(), milk = clamp(exp(toRock.mul(-0.05)).mul(SWELL).mul(0.3).add(surf.mul(0.12)).add(pool.mul(0.8)).add(trailing.mul(0.12)), 0, 0.9);
  const deep = mix(mix(vec3(0.004, 0.024, 0.038), vec3(0.006, 0.034, 0.037), region.mul(0.5).add(0.5)), vec3(0.011, 0.043, 0.041), shelf);
  const body = mix(mix(deep, vec3(0.045, 0.105, 0.1), milk), vec3(0.016, 0.086, 0.079), crest.mul(smoothstep(0.75, 0.15, view.y)).mul(nearby).mul(0.75));
  // Under a storm little light goes down, and only the thin tops of the waves pass it on
  const gloom = mix(float(1), crest.mul(1.1).add(0.25), heavy);
  const towards = max(dot(normalize(view.negate().xz.add(1e-5)), normalize(SUN.direction.xz)), 0);
  const glow = rgb(SUN.colour).mul(light.sunShare(positionWorld)).mul(vec3(0.003, 0.026, 0.02)).mul(crest).mul(pow(towards, 3)).mul(smoothstep(0.6, 0.1, view.y)).mul(nearby.mul(0.85).add(0.15))
    .add(rgb(light.down).mul(vec3(0.0015, 0.013, 0.0115)).mul(crest).mul(crest).mul(heavy).mul(smoothstep(0.7, 0.15, view.y)));

  // Foam. It drifts with the water, bends with the currents and is stretched along the wind; how much of the net shows depends on how fresh it is
  const net = (q: Vec2, metres: number, seed: number) => texture(ripples, q.div(metres).add(seed)).a;
  const adrift = p.add(bend.mul(0.3)).sub(AIR.travel.mul(0.03)) as Vec2, drawn = AIR.along(p.add(bend.mul(0.22)) as Vec2).sub(vec2(time.mul(0.35), 0)) as Vec2;
  const lace = net(adrift, 21, 0.1).mul(0.6).add(net(adrift.yx as Vec2, 6.7, 0.4).mul(0.5)).toVar();
  const threads = net(drawn.mul(vec2(0.2, 1)) as Vec2, 15, 0.7).mul(0.6).add(net(drawn.mul(vec2(0.3, 1)) as Vec2, 41, 0.3).mul(0.5)).toVar();
  const afar = net(drawn.mul(vec2(0.24, 1)) as Vec2, 173, 0.55).mul(0.7).add(net(drawn.mul(vec2(0.3, 1)) as Vec2, 67, 0.15).mul(0.45)).toVar();
  const torn0 = patchy(p, 48, 0.9, 0.0015).r.toVar();
  // Caps: where crests fold in a gust. What a crest has shed lies behind it for a while
  const upwind = vec2(Math.cos(WIND), Math.sin(WIND)).mul(7);
  const wake2 = texture(ripples, middle.place.add(vec2(upwind.x.mul(middle.c).add(upwind.y.mul(middle.s)), upwind.y.mul(middle.c).sub(upwind.x.mul(middle.s))).div(173))).z.sub(0.3);
  const needed = mix(float(0.4), float(0.16), smoothstep(0.35, 1.15, chop)).sub(heavy.mul(0.05)).toVar();
  const folds = bunch.mul(1.1).add(wide.fold.mul(0.4)).toVar();
  const cap = smoothstep(needed.sub(0.03), needed.add(0.21), folds.add(middle.fold.mul(0.62)).add(fine.fold.mul(0.16))).toVar();
  const shed = smoothstep(needed.sub(0.05), needed.add(0.16), folds.add(wake2.mul(0.62))).mul(0.7);
  // In a storm the longest crests topple over their whole width, here and there
  const high = lift.div(2.2).toVar(), roller = smoothstep(0.42, 0.95, high.add(wide.fold.mul(0.5)).add(torn0.sub(0.5).mul(0.8))).mul(heavy);
  // Long streaks that the wind has drawn out, thick in some places and torn in others
  const torn = torn0, fields = smoothstep(0.42, 0.75, patchy(p, 420, 0.43).r).toVar();
  const streaks = smoothstep(0.42, 0.8, patchy(drawn.add(vec2(0, torn0.mul(7))).mul(vec2(0.07, 1)) as Vec2, 9, 0.21).r).mul(smoothstep(0.25, 0.75, torn)).mul(fields.mul(0.38).add(0.12).add(smoothstep(0.8, 1.5, gust).mul(0.4))).mul(SWELL.mul(0.8).add(0.1)).mul(heavy.mul(1.5).add(1)).min(0.62).toVar();
  const drifting = pow(trailing, 0.8).mul(smoothstep(0.32, 0.72, torn.mul(0.6).add(patchy(drawn.mul(vec2(0.16, 1)) as Vec2, 23, 0.66).r.mul(0.5)))).mul(SWELL.mul(0.6).add(0.35));
  const fresh = clamp(max(max(max(max(cap, roller), surf.mul(1.15)), pool.mul(1.5)), track.z).add(smoothstep(3, 15, wake).mul(0.6)), 0, 1.25).toVar();
  const old = clamp(max(max(shed, streaks.mul(0.72)), drifting.mul(0.68)).add(fresh.mul(0.3)), 0, 0.95).toVar();
  const showing = (amount: Float, web: Float) => smoothstep(float(0.98).sub(amount), float(1.72).sub(amount), web).mul(smoothstep(0.03, 0.2, amount));
  // Far off the net is finer than a pixel, and only its share of white is left
  const blurred = smoothstep(0.7, 4.5, grain).toVar();
  // Up close it is made of bubbles, thick here and nearly gone there
  const bubbles = mix(net(adrift, 1.9, 0.25).mul(0.75).add(net(adrift.yx as Vec2, 4.3, 0.6).mul(0.55)), float(0.72), smoothstep(0.015, 0.11, grain));
  const foam = clamp(bubbles.mul(0.85).add(0.36).mul(max(mix(showing(fresh, lace), fresh.mul(fresh).mul(0.62), blurred), mix(showing(old, mix(threads.mul(0.62).add(lace.mul(0.38)), afar, smoothstep(0.12, 0.7, grain)) as Float).mul(heavy.mul(0.3).add(0.55)), old.mul(old).mul(0.3), blurred))), 0, 1).toVar();

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, transparent: true, blending: THREE.NoBlending });
  material.positionNode = moved;
  material.normalNode = transformNormalToView(normal);
  material.userData.ownMirror = true; // the mirror above replaces the usual sky reflection
  material.colorNode = mix(body.mul(gloom).mul(passes.g.oneMinus()), white, foam);
  // The spread of slopes, as the mirror of the sun takes it
  material.roughnessNode = mix(clamp(sqrt(sqrt(unseen.mul(2).add(0.0016))), 0.2, 0.62), float(0.9), foam);
  // Great fires stand in the water as long broken streaks
  const burning = [FIRES.beacon, FIRES.lightning].map((fire) => {
    const middle = fire.from.add(fire.to).mul(0.5), off = float(1).sub(dot(normalize(middle.sub(positionWorld)), mirrorWay)), spread = rough.mul(rough).mul(1.4).add(0.004);
    return fire.on(positionWorld as Vec3).mul(fire === FIRES.beacon ? 2 : 1).mul(exp(off.div(spread).negate())).div(spread.mul(4.5 * Math.PI));
  }).reduce((a, b) => a.add(b) as Vec3);
  material.emissiveNode = mirrored.add(burning).mul(fresnel).add(under.add(glow).mul(fresnel.oneMinus())).mul(foam.oneMinus());
  // Light wanders about in water before it comes out again, so shadows on it have no hard edges
  material.receivedShadowPositionNode = positionWorld.add(vec3(flicker().sub(0.5), 0, flicker().mul(13.7).fract().sub(0.5)).mul(clamp(distance.mul(0.07), 0.3, 26)));
  // Even in the shade of a cliff the whole sky still lights the water from within
  material.receivedShadowNode = ((shade: Float) => mix(float(0.2), float(1), shade)) as never;
  // It covers whatever lies below: creases of the sea bed are not to be drawn on it (picture.ts)
  material.outputNode = vec4(output.rgb, -1);

  const mesh = new THREE.Mesh(rings(), material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const spindrift = makeSpindrift(at);
  mesh.add(spindrift);
  mesh.renderOrder = -0.5; // after everything solid, before all other water and mist
  return {
    mesh,
    follow(camera) {
      mesh.position.set(camera.x, 0, camera.z);
      at.value.set(camera.x, camera.z);
      spindrift.visible = SWELL.value > 1.05 && camera.y < 160;
    },
  };
}
