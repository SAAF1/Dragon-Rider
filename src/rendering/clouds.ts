import * as THREE from 'three/webgpu';
import { shared } from '../light/shared';
import {
  abs, Break, clamp, dot, exp, float, Fn, getScreenPosition, getViewPosition, If, int, length, Loop, max, min, mix, normalize,
  pow, smoothstep, texture, texture3D, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { AIR } from '../light/worldField';
import noiseUrl from '../../assets/processed/cloud_noise.bin?url';
import type { Quality } from '../core/settings';
import { ZONES } from '../world/zones';
import { CLOUDS } from './behind';
import { evenNoise } from './blueNoise';
import { SUN } from './sun';

const NOISE_SIZE = 128;
/** The middle of the maelstrom, between the three beacons. */
export const MAELSTROM = [-980, -2670] as const;
/** Clouds are drawn as far as this many metres away, and further for an eye that looks down on them from high up: it meets their tops later. */
const REACH = 11000;
/** Beyond that, simpler clouds stand one behind the other as far as the horizon. */
const HORIZON = 75000;
/** No cloud reaches below or above these heights. */
const LOWEST = 440, HIGHEST = 1900;
/** Thunderheads round the Storm Crown stand from the wall of cloud up to here. */
const ANVIL = 2980;
/** Metres across one cell of the pattern that says where thunderheads stand and where lanes of open air run between them. */
const CELLS = 3100;
/** The high deck, far above everything: height of its underside, and how tall it stands. */
const DECK = 3000, DECK_TALL = 1150;
/**
 * steps, high, far: how many steps each ray may take through the banks, the high deck and the banks out to the horizon. stride: metres that it may go through clear
 * air for every unit that the field is below zero there; there is hardly ever cloud within 24. short: size of its steps inside a cloud, where 1 is
 * 11 m close by. shrink: how many times fewer pixels than the screen has the clouds get along each side.
 */
export const CLOUD_DETAIL: Record<Quality, { steps: number; high: number; far: number; stride: number; short: number; shrink: number }> = {
  performance: { steps: 72, high: 9, far: 12, stride: 36, short: 1.1, shrink: 3 }, balanced: { steps: 104, high: 14, far: 18, stride: 30, short: 1, shrink: 2 },
  cinematic: { steps: 140, high: 24, far: 26, stride: 24, short: 0.75, shrink: 2 }, ultra: { steps: 220, high: 40, far: 40, stride: 20, short: 0.5, shrink: 2 },
};

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

async function loadNoise(): Promise<THREE.Data3DTexture> {
  const noise = new THREE.Data3DTexture(new Uint8Array(await (await fetch(noiseUrl)).arrayBuffer()), NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  noise.format = THREE.RGFormat;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.unpackAlignment = 1;
  noise.needsUpdate = true;
  return noise;
}

/** Points along each side of the softened wisps, and what they are on average. */
const SOFT_SIZE = 32, EVEN = 0.6;

/** The wisps with everything smoothed away that is finer than a sixteenth of the pattern. */
export function soften(noise: Uint8Array): Uint8Array {
  const out = new Uint8Array(SOFT_SIZE ** 3), step = NOISE_SIZE / SOFT_SIZE;
  let made = 0;
  for (let z = 0; z < NOISE_SIZE; z += step) for (let y = 0; y < NOISE_SIZE; y += step) for (let x = 0; x < NOISE_SIZE; x += step) {
    let sum = 0;
    for (let c = 0; c < step ** 3; c++) sum += noise[(((z + Math.floor(c / step / step)) * NOISE_SIZE + y + (Math.floor(c / step) % step)) * NOISE_SIZE + x + (c % step)) * 2 + 1]!;
    out[made++] = Math.round(sum / step ** 3);
  }
  return out;
}

interface Bank { floor: Float; tall: Float; cover: Float }

/** Billows of 70 m against those of 26 m that grow on them. The smaller, the flatter: with equal shares a cloud falls apart into a thousand equal dots. */
const PUFF = 0.8;

/** Where the clouds are. Shared by the clouds themselves and the shadows they throw. */
export class CloudField {
  /** How full the high deck is, and the banks below. */
  readonly cover = shared(0.5);
  readonly low = shared(0.5);
  readonly storm = shared(0);
  /** How far thunderheads have risen round the crown: 0 none, 1 the full maelstrom. */
  readonly tempest = shared(0);
  /** Rents in the maelstrom: x, z, radius in metres, and 0..1 how far each has opened. The first belongs to the storm's eye, the others to the beacons. */
  readonly tears = Array.from({ length: 4 }, () => shared(new THREE.Vector4(0, 0, 1, 0)));
  /** No cloud but the high deck stands above this. */
  readonly top = shared(HIGHEST);
  private readonly wind = shared(new THREE.Vector3());

  /** How wide a pixel of the cloud picture is one metre away, in metres. */
  readonly grain = shared(0.002);
  private readonly soft: THREE.Data3DTexture;

  constructor(private readonly noise: THREE.Data3DTexture) {
    this.soft = new THREE.Data3DTexture(soften(noise.image.data as unknown as Uint8Array), SOFT_SIZE, SOFT_SIZE, SOFT_SIZE);
    this.soft.format = THREE.RedFormat;
    this.soft.minFilter = this.soft.magFilter = THREE.LinearFilter;
    this.soft.wrapS = this.soft.wrapT = this.soft.wrapR = THREE.RepeatWrapping;
    this.soft.unpackAlignment = 1;
    this.soft.needsUpdate = true;
    this.clearEye();
  }

  /** As plate 27 has it: a ring of thunderheads, and open air within. Scenes tear it open piece by piece instead. */
  clearEye(): void {
    this.tears.forEach(({ value }, i) => value.set(MAELSTROM[0], MAELSTROM[1], 1500, i ? 0 : 1));
  }

  static async load(): Promise<CloudField> {
    return new CloudField(await loadNoise());
  }

  /** The noise itself, for clouds painted on the sky: R billows, G wisps. */
  sample(at: Vec3): THREE.Node<'vec4'> {
    return texture3D(this.noise, at, int(0)) as unknown as THREE.Node<'vec4'>;
  }

  /**
   * The wisps at a point, where 1 is the size of the whole pattern: tile metres. away: metres to the eye, if it is looked at. What is too fine for a
   * pixel at that distance is left out. It would draw dots in the sky that stay where they are, so that no averaging over time removes them.
   */
  private wisps(at: Vec3, tile: number, away?: Float): Float {
    if (!away) return this.sample(at).g as Float;
    const pixel = away.mul(this.grain).div(tile).toVar(), found = float(EVEN).toVar();
    If(pixel.lessThan(1 / 8), () => {
      If(pixel.lessThan(1 / 20), () => { found.assign(this.sample(at).g); });
      If(pixel.greaterThan(1 / 40), () => { found.assign(mix(found, texture3D(this.soft, at, int(0)).r, smoothstep(1 / 40, 1 / 20, pixel))); });
      found.assign(mix(found, float(EVEN), smoothstep(1 / 16, 1 / 8, pixel)));
    });
    return found as unknown as Float;
  }

  update(): void {
    this.wind.value.set(AIR.aloft.value.x, 0, AIR.aloft.value.y);
    this.top.value = this.tempest.value > 0.004 ? ANVIL : HIGHEST;
  }

  /** 1 where a rent has cleared the storm away, 0 outside all of them. */
  private torn(at: THREE.Node<'vec2'>, ragged: Float): Float {
    return this.tears.map((t) => smoothstep(t.z, t.z.mul(0.72), length(at.sub(t.xy)).add(ragged)).mul(t.w) as unknown as Float).reduce((a, b) => max(a, b) as unknown as Float);
  }

  /** The bank at a point with the maelstrom's thunderheads on it. Only clouds that are looked at need this: they stand far above everything that they would shade. */
  heaped(p: Vec3): Bank {
    const at = p.xz as THREE.Node<'vec2'>, { floor, tall, cover } = this.bank(at);
    const high = tall.toVar(), full = cover.toVar();
    If(this.tempest.greaterThan(0.004), () => {
      const cells = this.sample(vec3(at.x.add(this.wind.x).div(CELLS), 0.19, at.y.add(this.wind.z).div(CELLS)) as Vec3).toVar();
      const knobs = this.sample(p.add(this.wind).div(vec3(1500, 1250, 1500)) as Vec3).g;
      const off = length(at.sub(vec2(...MAELSTROM))), open = this.torn(at, cells.g.sub(0.5).mul(420) as Float).toVar();
      // Their sides bulge, and at the top they spread into an anvil
      const lean = knobs.sub(0.5).mul(0.24).add(smoothstep(2350, ANVIL, p.y).mul(0.07)).add(smoothstep(1300, 2100, off).mul(0.12));
      const tower = smoothstep(0.44, 0.52, cells.r.add(lean)).mul(smoothstep(2300, 1650, off)).mul(this.tempest).mul(open.oneMinus()).toVar();
      const above = smoothstep(-120, 160, p.y.sub(floor.add(tall)));
      full.assign(mix(cover.mul(open.mul(0.5).oneMinus()), mix(float(0.3), float(0.94), tower), above.mul(smoothstep(0, 0.2, this.tempest))));
      high.assign(mix(high, float(ANVIL).sub(floor), smoothstep(0, 0.12, tower)));
    });
    return { floor, tall: high as unknown as Float, cover: full as unknown as Float };
  }

  /** The bank of cloud over or under a place: height of its floor, how tall it stands, and how much of the sky it fills. */
  bank(at: THREE.Node<'vec2'>): Bank {
    const near = (zone: 'arches' | 'academy' | 'crown', inner: number, outer: number) =>
      smoothstep(outer, inner, length(at.sub(vec2(...ZONES[zone].centre))));
    const arches = near('arches', 1350, 2100), academy = near('academy', 1000, 1700), crown = near('crown', 1300, 2300);
    // Out past the last islands an endless sea of cloud hides the horizon
    const beyond = smoothstep(2700, 4600, length(at.sub(vec2(0, -800))));
    // Each region has one bank of cloud: cumulus above the sea, seas of cloud under the arches and the academy, a wall under the crown
    const wide = texture3D(this.noise, vec3(at.add(this.wind.xz).div(6800), 0.37), int(0)).r;
    // Some heads tower over the rest and others stay flat, most of all over the open sea
    const head = smoothstep(0.32, 0.86, texture3D(this.noise, vec3(at.add(this.wind.xz).div(2700), 0.71), int(0)).r);
    const grown = mix(mix(float(0.5), float(1.75), head), mix(float(0.75), float(1.2), head), max(max(arches, academy), crown));
    return {
      floor: mix(mix(mix(float(470), float(520), arches), float(1050), academy), float(1330), crown) as Float,
      tall: mix(mix(mix(wide.mul(520).add(130), wide.mul(110).add(160), arches), wide.mul(200).add(290), academy), wide.mul(240).add(420), crown).mul(grown) as Float,
      cover: clamp(this.low.mul(0.62).add(wide.sub(0.5).mul(0.75)).add(max(max(max(arches.mul(0.62), academy.mul(0.56)), crown.mul(0.56)), beyond.mul(0.34))), 0, 0.96) as Float,
    };
  }

  /** Share of the ground hidden by cloud below a point, 0..1: that cloud lights things from underneath. */
  below(p: Vec3): Float {
    const { floor, tall, cover } = this.bank(p.xz as THREE.Node<'vec2'>);
    return smoothstep(0.45, 0.85, cover).mul(smoothstep(0.1, 0.9, p.y.sub(floor).div(tall))) as Float;
  }

  /**
   * How thick the cloud is at a point, from 0 to 1. fine adds the billows and wisps at the edges, as fine as can be seen from away metres, and curls
   * finer ones still when it is near. bank saves work where it is already known for a place close by.
   */
  thickness(p: Vec3, fine: boolean, away?: Float, bank?: Bank, curls = true): Float {
    return clamp(this.field(p, fine, away, bank, curls), 0, 1) as Float;
  }

  /** The same before it is cut off at 0 and 1. The further below zero, the further away is the nearest cloud. */
  field(p: Vec3, fine: boolean, away?: Float, bank?: Bank, curls = true): Float {
    const { floor, tall, cover } = bank ?? this.bank(p.xz as THREE.Node<'vec2'>);
    const drift = p.add(this.wind);
    const billow = texture3D(this.noise, drift.div(vec3(980, 760, 980)), int(0)).r;
    const form = (level: THREE.Node<'float'>) => billow.mul(smoothstep(0, 0.26, level)).mul(smoothstep(1, 0.3, level)).sub(cover.oneMinus()).div(max(cover, 0.05));
    const height = p.y.sub(floor);
    if (!fine) return form(height.div(tall)).mul(1.6) as Float;
    // Billows grow on billows
    const puff = this.wisps(drift.add(this.wind.mul(0.3)).div(vec3(560, 480, 560)) as Vec3, 560, away);
    const wisp = this.wisps(drift.add(this.wind.mul(0.6)).div(210) as Vec3, 210, away);
    let bulge = puff.mul(PUFF).add(wisp.mul(1 - PUFF)).toVar() as unknown as Float;
    if (away && curls) {
      const curl = this.wisps(drift.add(this.wind.mul(1.1)).div(vec3(67, 58, 67)) as Vec3, 67, away);
      bulge = bulge.add(curl.sub(0.6).mul(smoothstep(3000, 200, away)).mul(0.2)) as Float;
    }
    // Neither floor nor top is level: they hang and heap by as much as the billows do
    const level = height.add(bulge.sub(0.6).mul(150)).div(tall);
    const base = form(level).toVar(), up = clamp(level.mul(3), 0, 1).toVar();
    // Rounded heads on top, torn threads underneath. A head ends sharply against the sky, and threads fade away
    const worn = mix(bulge, bulge.oneMinus().mul(1.35), up);
    // A closed sea of cloud is one body, and not a field of torn heaps
    const torn = mix(float(0.66), float(0.4), smoothstep(0.82, 0.96, cover));
    return base.sub(worn.mul(torn).mul(base.oneMinus())).mul(mix(float(2.4), float(6.5), up)) as Float;
  }

  /** The noise at a point, for the parts of the game that do not run on the graphics chip. channel: 0 billows, 1 wisps. */
  private read(x: number, y: number, z: number, channel: 0 | 1): number {
    const data = this.noise.image.data as unknown as Uint8Array, n = NOISE_SIZE;
    const [u, v, w] = [x, y, z].map((c) => (c - Math.floor(c)) * n - 0.5) as [number, number, number], [i, j, k] = [Math.floor(u), Math.floor(v), Math.floor(w)];
    let sum = 0;
    for (let c = 0; c < 8; c++) {
      const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2], share = (a ? u - i : 1 - u + i) * (b ? v - j : 1 - v + j) * (d ? w - k : 1 - w + k);
      sum += data[((((k + d + n) % n) * n + ((j + b + n) % n)) * n + ((i + a + n) % n)) * 2 + channel]! * share;
    }
    return sum / 255;
  }

  /** The same as thickness() of a heaped() bank, worked out for one place: is Vael in a cloud? Keep them alike. */
  thicknessAt({ x, y, z }: { x: number; y: number; z: number }): number {
    if (y < LOWEST - 60 || y > this.top.value + 100) return 0;
    const { smoothstep: step, lerp: blend, clamp: keep } = THREE.MathUtils, { x: wx, z: wz } = this.wind.value;
    const near = (zone: 'arches' | 'academy' | 'crown', inner: number, outer: number) => 1 - step(Math.hypot(x - ZONES[zone].centre[0], z - ZONES[zone].centre[1]), inner, outer);
    const arches = near('arches', 1350, 2100), academy = near('academy', 1000, 1700), crown = near('crown', 1300, 2300), beyond = step(Math.hypot(x, z + 800), 2700, 4600);
    const wide = this.read((x + wx) / 6800, (z + wz) / 6800, 0.37, 0), head = step(this.read((x + wx) / 2700, (z + wz) / 2700, 0.71, 0), 0.32, 0.86);
    const grown = blend(blend(0.5, 1.75, head), blend(0.75, 1.2, head), Math.max(arches, academy, crown));
    const floor = blend(blend(blend(470, 520, arches), 1050, academy), 1330, crown);
    let tall = blend(blend(blend(wide * 520 + 130, wide * 110 + 160, arches), wide * 200 + 290, academy), wide * 240 + 420, crown) * grown;
    let cover = keep(this.low.value * 0.62 + (wide - 0.5) * 0.75 + Math.max(arches * 0.62, academy * 0.56, crown * 0.56, beyond * 0.34), 0, 0.96);
    const storm = this.tempest.value;
    if (storm > 0.004) {
      const cell = (channel: 0 | 1) => this.read((x + wx) / CELLS, 0.19, (z + wz) / CELLS, channel), ragged = (cell(1) - 0.5) * 420, off = Math.hypot(x - MAELSTROM[0], z - MAELSTROM[1]);
      const open = this.tears.reduce((most, { value: t }) => Math.max(most, (1 - step(Math.hypot(x - t.x, z - t.y) + ragged, t.z * 0.72, t.z)) * t.w), 0);
      const lean = (this.read((x + wx) / 1500, y / 1250, (z + wz) / 1500, 1) - 0.5) * 0.24 + step(y, 2350, ANVIL) * 0.07 + step(off, 1300, 2100) * 0.12;
      const tower = step(cell(0) + lean, 0.44, 0.52) * (1 - step(off, 1650, 2300)) * storm * (1 - open);
      cover = blend(cover * (1 - open * 0.5), blend(0.3, 0.94, tower), step(y - floor - tall, -120, 160) * step(storm, 0, 0.2));
      tall = blend(tall, ANVIL - floor, step(tower, 0, 0.12));
    }
    const drift = (k: number, sx: number, sy: number, channel: 0 | 1) => this.read((x + wx * k) / sx, y / sy, (z + wz * k) / sx, channel);
    const billow = drift(1, 980, 760, 0), bulge = drift(1.3, 560, 480, 1) * PUFF + drift(1.6, 210, 210, 1) * (1 - PUFF);
    const level = (y - floor + (bulge - 0.6) * 150) / tall, up = keep(level * 3, 0, 1);
    const base = (billow * step(level, 0, 0.26) * (1 - step(level, 0.3, 1)) - (1 - cover)) / Math.max(cover, 0.05);
    const worn = blend(bulge, (1 - bulge) * 1.35, up), torn = blend(0.66, 0.4, step(cover, 0.82, 0.96));
    return keep((base - worn * torn * (1 - base)) * blend(2.4, 6.5, up), 0, 1);
  }

  /** The clouds between the end of the near ones and the horizon, a bank every few kilometres. */
  distant(p: Vec3, away: Float): Float {
    const drift = p.add(this.wind);
    const broad = this.sample(vec3(drift.x.div(21000), 0.13, drift.z.div(21000)) as Vec3).r;
    const head = this.sample(vec3(drift.x.div(3300), p.y.div(2600), drift.z.div(3300)) as Vec3).r, knob = this.wisps(drift.div(vec3(1500, 1100, 1500)) as Vec3, 1500, away);
    const tall = smoothstep(0.35, 0.9, broad).mul(900).add(150);
    const level = p.y.sub(480).div(tall);
    const profile = smoothstep(0, 0.12, level).mul(smoothstep(1, 0.35, level));
    const cover = clamp(this.low.mul(0.62).add(broad.mul(0.42)).add(0.02), 0, 0.9);
    return clamp(head.mul(0.68).add(knob.mul(0.32)).mul(profile).sub(cover.oneMinus()).mul(5.5), 0, 1) as Float;
  }

  /** The same for the high deck, which has no holes for anyone to fly through. In a storm it winds itself round the crown. away: with its small billows, as fine as can be seen from so many metres. */
  high(p: Vec3, away?: Float): Float {
    const level = p.y.sub(DECK).div(DECK_TALL);
    const off = p.xz.sub(vec2(...ZONES.crown.centre)), far = length(off).toVar();
    const fierce = smoothstep(0.45, 0.9, this.storm).toVar();
    // Air streams towards the beacon faster the closer it comes, and draws the cloud out into arms
    const turn = exp(far.div(-1700)).mul(3.4).add(exp(far.div(-6000)).mul(1)).mul(fierce).toVar();
    const wound = vec2(off.x.mul(turn.cos()).sub(off.y.mul(turn.sin())), off.x.mul(turn.sin()).add(off.y.mul(turn.cos())));
    const drift = vec3(wound.x, p.y, wound.y).add(this.wind.mul(1.6));
    const broad = this.sample(drift.div(vec3(9400, 5200, 9400)) as Vec3).r, billow = this.sample(drift.div(vec3(2900, 2400, 2900)).add(0.37) as Vec3).r;
    let form = broad.mul(0.6).add(billow.mul(0.4)) as Float;
    if (away) {
      // The small billows form where they are, and are not drawn out
      const fresh = p.add(this.wind.mul(1.6));
      const puff = this.wisps(fresh.div(vec3(1150, 900, 1150)).add(0.11) as Vec3, 1150, away), wisp = this.wisps(fresh.div(410) as Vec3, 410, away);
      form = form.sub(puff.oneMinus().mul(0.2)).sub(wisp.oneMinus().mul(0.13)).add(0.15) as Float;
    }
    // Flat below, heaped above
    const profile = smoothstep(0, 0.12, level).mul(smoothstep(1, 0.25, level));
    const edge = float(0.72).sub(this.cover.mul(0.42));
    // Where a beacon has torn the storm open, the sky shows through the deck as well
    const eye = mix(float(1), smoothstep(110, 520, far), fierce).mul(this.torn(p.xz as THREE.Node<'vec2'>, broad.sub(0.5).mul(500) as Float).oneMinus());
    return clamp(form.mul(profile.mul(0.45).add(0.55)).sub(edge).mul(4.2), 0, 1).mul(profile).mul(eye) as Float;
  }

  /** What the high deck leaves of the sun at a place: wide patches of light and shade that wander over the whole world, starkest in a storm. */
  patches(p: Vec3): Float {
    const up = p.add(SUN.direction.mul(float(DECK + 260).sub(p.y).div(max(SUN.direction.y, 0.08)))) as Vec3;
    const covered = smoothstep(0.05, 0.6, this.high(vec3(up.x, DECK + 260, up.z)));
    return mix(mix(mix(float(1.12), float(1.4), this.storm), mix(float(0.42), float(0.1), this.storm), covered), float(1), smoothstep(DECK - 400, DECK, p.y)) as Float;
  }

  /** Share of sunlight that reaches a point through the clouds above it. */
  sunlight(p: Vec3): Float {
    const rise = max(SUN.direction.y, 0.12);
    const at = (height: number) => this.thickness(p.add(SUN.direction.mul(max(float(height).sub(p.y), 0).div(rise))), false);
    return smoothstep(0.02, 0.5, at(560).add(at(700)).mul(0.7)).mul(smoothstep(760, 420, p.y)).mul(0.8).oneMinus().mul(this.patches(p));
  }
}

/**
 * Clouds with real volume. Each frame walks a ray per pixel through a field of noise at a fraction of the screen's size, then mixes the result
 * with the last frames', moved to where the camera has gone. A cloud pixel holds: sunlight scattered, sky light scattered, distance, clearness.
 */
export class Clouds {
  /** The finished cloud picture, at the smaller size. */
  readonly picture: THREE.TextureNode;
  private readonly u = {
    unproject: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()), eye: uniform(new THREE.Vector3()),
    lastView: uniform(new THREE.Matrix4()), lastProjection: uniform(new THREE.Matrix4()), lastEye: uniform(new THREE.Vector3()),
    frame: uniform(0), keep: uniform(0), steps: uniform(72, 'int'), high: uniform(14, 'int'), far: uniform(18, 'int'), stride: uniform(30), short: uniform(1), pixel: uniform(new THREE.Vector2()),
  };
  private readonly target = (): THREE.RenderTarget => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly fresh = this.target();
  /** How far each ray may go: to the furthest thing in its pixel, so that at the edge of a rock it is always the open side that is looked at. */
  private readonly rays = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  readonly ends = texture(this.rays.texture);
  private readonly measure = new THREE.QuadMesh(new THREE.NodeMaterial());
  private mixed = this.target();
  private past = this.target();
  private readonly pastPicture = texture(this.past.texture);
  private readonly march = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly blend = new THREE.QuadMesh(new THREE.NodeMaterial());
  private started = false;
  private shrink = 2;

  constructor(private readonly field: CloudField, depth: THREE.DepthTexture) {
    this.picture = CLOUDS;
    (this.measure.material as THREE.NodeMaterial).fragmentNode = this.endNode(texture(depth));
    (this.march.material as THREE.NodeMaterial).fragmentNode = this.marchNode();
    (this.blend.material as THREE.NodeMaterial).fragmentNode = this.blendNode();
  }

  get width(): number {
    return this.fresh.width;
  }

  get height(): number {
    return this.fresh.height;
  }

  setQuality(quality: Quality): void {
    this.u.steps.value = CLOUD_DETAIL[quality].steps;
    for (const k of ['high', 'far', 'stride', 'short'] as const) this.u[k].value = CLOUD_DETAIL[quality][k];
    this.shrink = CLOUD_DETAIL[quality].shrink;
  }

  /** Forget earlier frames, after the camera has jumped. */
  restart(): void {
    this.started = false;
  }

  render(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, width: number, height: number): void {
    const { u } = this;
    const w = Math.ceil(width / this.shrink), h = Math.ceil(height / this.shrink);
    if (this.fresh.width !== w || this.fresh.height !== h) {
      for (const target of [this.rays, this.fresh, this.mixed, this.past]) target.setSize(w, h);
      this.started = false;
    }
    u.pixel.value.set(1 / w, 1 / h);
    this.field.grain.value = 2 / (camera.projectionMatrix.elements[5]! * h);
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.toWorld.value.copy(camera.matrixWorld);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.frame.value = (u.frame.value + 1) % 64;
    u.keep.value = this.started ? 0.9 : 0;

    [this.mixed, this.past] = [this.past, this.mixed];
    this.pastPicture.value = this.past.texture;
    this.picture.value = this.mixed.texture;
    renderer.setRenderTarget(this.rays);
    this.measure.render(renderer);
    renderer.setRenderTarget(this.fresh);
    this.march.render(renderer);
    renderer.setRenderTarget(this.mixed);
    this.blend.render(renderer);
    renderer.setRenderTarget(null);

    u.lastView.value.copy(camera.matrixWorldInverse);
    u.lastProjection.value.copy(camera.projectionMatrix);
    u.lastEye.value.copy(u.eye.value);
    this.started = true;
  }

  private endNode(depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    return Fn(() => {
      const furthest = float(0).toVar();
      for (const [x, y] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) {
        const place = uv().add(u.pixel.mul(vec2(x, y)));
        furthest.assign(max(furthest, length(getViewPosition(place, depth.sample(place).r, u.unproject))));
      }
      return vec4(min(furthest, 60000), 0, 0, 1);
    })();
  }

  private marchNode(): THREE.Node {
    const { u } = this;
    const DENSITY = 0.034; // share of light lost per metre in the thickest cloud
    return Fn(() => {
      const way = normalize(u.toWorld.mul(vec4(getViewPosition(uv(), float(0.5), u.unproject), 0)).xyz).toVar();
      const stop = this.ends.sample(uv()).r.toVar(), reach = mix(float(REACH), float(REACH * 2.4), smoothstep(-0.035, -0.07, way.y)).toVar(), limit = min(stop, reach).toVar();
      const climb = mix(float(1e-4), way.y, abs(way.y).greaterThan(1e-4).select(1, 0));
      const a = float(LOWEST).sub(u.eye.y).div(climb), b = float(this.field.top).sub(u.eye.y).div(climb);
      const start = max(min(a, b), 0).toVar(), end = min(max(a, b), limit).toVar();

      const patch = float(1).toVar(), patchAt = float(-1e5).toVar();
      const clear = float(1).toVar(), sunlit = float(0).toVar(), skylit = float(0).toVar(), depthSum = float(0).toVar();
      const toSun = dot(way, SUN.direction);
      const lobe = (g: number) => float((1 - g * g) / 4).div(pow(float(1 + g * g).sub(toSun.mul(2 * g)), 1.5));
      // Light bounces again and again inside a cloud. Each time it is weaker, gets through more easily, and has forgotten more of where it came from
      const once = lobe(0.74).mul(0.6).add(lobe(-0.22).mul(0.5)).add(0.05).toVar(), twice = lobe(0.4).mul(0.5).add(lobe(-0.12).mul(0.35)).toVar(), often = float(0.25);

      const dither = evenNoise(u.frame);
      const t = start.add(dither.mul(start.mul(0.0165).add(16)).mul(u.short)).toVar();
      Loop(u.steps, () => {
        If(t.greaterThan(end).or(clear.lessThan(0.015)), () => { Break(); });
        const p = u.eye.add(way.mul(t)).toVar();
        const short = t.mul(0.011).add(11).mul(u.short).toVar();
        // Cloud thins out against a rock, as the air that flows round it carries it off, so the two never meet in a line. What is close by keeps some
        // cloud before it, or a wing would cut a clear hole into the white
        const place = this.field.heaped(p);
        const bank = { floor: place.floor.toVar(), tall: place.tall.toVar(), cover: place.cover.toVar() } as unknown as Bank;
        // Inside a thunderhead the nearest cloud is a thin veil, or there would be nothing to see but grey: its billows show some way off
        const veil = mix(float(1), smoothstep(-60, 420, t).pow(1.6), this.field.tempest.mul(smoothstep(1500, 2000, p.y)));
        const field = this.field.field(p, true, t, bank).toVar();
        const thick = clamp(field, 0, 1).mul(smoothstep(0, min(stop.mul(0.7), 90), stop.sub(t))).mul(veil).toVar();
        If(thick.greaterThan(0.004), () => {
          // The nearest billows shade each other, so they are read in full; further off the outline is enough
          const near = this.field.thickness(p.add(SUN.direction.mul(9)) as Vec3, true, t, bank).toVar();
          const shade = near.mul(18).toVar();
          for (const [far, span, fine] of [[32, 34, true], [85, 72, false], [190, 150, false]] as const) {
            shade.addAssign(this.field.thickness(p.add(SUN.direction.mul(far)) as Vec3, fine, t, bank, false).mul(span));
          }
          shade.mulAssign(DENSITY);
          const arrives = exp(shade.negate()).mul(once).add(exp(shade.mul(-0.32)).mul(twice).mul(0.5)).add(exp(shade.mul(-0.09)).mul(often).mul(0.24));
          // Sky light comes from above: the hollows between billows get little of it
          const over = this.field.thickness(p.add(vec3(0, 60, 0)) as Vec3, false, undefined, bank).toVar();
          const hollow = exp(over.mul(-1.5).sub(near.mul(0.55))).mul(1.3);
          // Seen with the sun behind the eye, thin edges have not gathered much light yet and look darker than the heart
          const powder = mix(exp(thick.mul(-3.6)).oneMinus().mul(0.65).add(0.35), float(1), smoothstep(-0.2, 0.9, toSun));
          const stopped = clear.mul(exp(thick.mul(-DENSITY).mul(short)).oneMinus()).toVar();
          // The high clouds' shadows are wide, so one look every few hundred metres will do
          If(t.sub(patchAt).greaterThan(260), () => {
            // Among thunderheads the light has been thrown about too often to fall in patches
            patch.assign(mix(this.field.patches(p as Vec3), float(0.4), this.field.tempest.mul(0.85)));
            patchAt.assign(t);
          });
          sunlit.addAssign(stopped.mul(arrives).mul(powder).mul(patch));
          skylit.addAssign(stopped.mul(smoothstep(LOWEST, 1000, p.y).mul(0.35).add(0.5)).mul(exp(thick.mul(-0.8))).mul(hollow));
          depthSum.addAssign(stopped.mul(t));
          clear.subAssign(stopped);
          t.addAssign(short);
        }).Else(() => {
          // Clear air over or under the bank can be crossed in one go, or rays from high up run out of steps before they meet the clouds far below
          const gap = max(p.y.sub(bank.floor).sub(bank.tall), bank.floor.sub(p.y)).sub(170).div(max(abs(way.y), 0.03)).mul(0.8);
          t.addAssign(max(short, min(max(gap, field.negate().mul(u.stride).add(8)), t.mul(0.12).add(320))));
        });
      });
      // Bank behind bank as far as the horizon, each paler with the air before it
      If(stop.greaterThan(9000).and(clear.greaterThan(0.02)).and(abs(way.y.add(0.03)).lessThan(0.16)), () => {
        const gone = float(1).toVar(), sun = float(0).toVar(), sky = float(0).toVar(), mean = float(0).toVar();
        Loop(u.far, ({ i }) => {
          If(gone.lessThan(0.02), () => { Break(); });
          const at = reach.mul(0.86).mul(pow(float(HORIZON).div(reach.mul(0.86)), float(i).add(dither).div(float(u.far)))).toVar();
          const p = u.eye.add(way.mul(at)).toVar();
          If(at.lessThan(stop.mul(1.6)).and(p.y.greaterThan(470)).and(p.y.lessThan(1900)), () => {
            const thick = this.field.distant(p as Vec3, at).toVar();
            If(thick.greaterThan(0.01), () => {
              const shade = this.field.distant(p.add(SUN.direction.mul(520)) as Vec3, at).mul(1.5).add(this.field.distant(p.add(SUN.direction.mul(1500)) as Vec3, at)).toVar();
              const arrives = exp(shade.mul(-2.2)).mul(once).add(exp(shade.mul(-0.7)).mul(twice).mul(0.5)).add(exp(shade.mul(-0.2)).mul(often).mul(0.24));
              const stopped = gone.mul(exp(thick.mul(float(-33.6).div(float(u.far)))).oneMinus()).toVar();
              sun.addAssign(stopped.mul(arrives));
              sky.addAssign(stopped.mul(smoothstep(450, 1300, p.y).mul(0.5).add(0.5)).mul(exp(thick.mul(-0.4))));
              mean.addAssign(stopped.mul(min(at, 60000)));
              gone.subAssign(stopped);
            });
          });
        });
        sunlit.addAssign(sun.mul(clear));
        skylit.addAssign(sky.mul(clear));
        depthSum.addAssign(mean.mul(clear));
        clear.mulAssign(gone);
      });
      // Then on to the high deck, where nothing solid is in the way
      const rise = smoothstep(0.004, 0.05, way.y).toVar();
      If(rise.greaterThan(0).and(clear.greaterThan(0.02)).and(stop.greaterThan(9000)), () => {
        const from = float(DECK).sub(u.eye.y).div(max(way.y, 0.004)).toVar(), stride = float(DECK_TALL).div(max(way.y, 0.05)).min(9000).div(float(u.high)).toVar();
        const dense = mix(float(0.0042), float(0.0075), this.field.storm).toVar(), gone = float(1).toVar(), at = from.add(stride.mul(dither)).toVar();
        const sun = float(0).toVar(), sky = float(0).toVar(), mean = float(0).toVar();
        Loop(u.high, () => {
          If(gone.lessThan(0.02), () => { Break(); });
          const p = u.eye.add(way.mul(at)).toVar(), thick = this.field.high(p as Vec3, at).toVar();
          If(thick.greaterThan(0.004), () => {
            // The sun stands low, so its light comes in from the side: each heap shades the next, and the flat undersides glow at the rim
            const shade = float(0).toVar();
            for (const [far, span] of [[140, 260], [480, 520], [1300, 1200]] as const) shade.addAssign(this.field.high(p.add(SUN.direction.mul(far)) as Vec3, far < 200 ? at : undefined).mul(span));
            shade.mulAssign(dense);
            const arrives = exp(shade.negate()).mul(once).add(exp(shade.mul(-0.32)).mul(twice).mul(0.5)).add(exp(shade.mul(-0.09)).mul(often).mul(0.2));
            const level = p.y.sub(DECK).div(DECK_TALL);
            const stopped = gone.mul(exp(thick.mul(dense).mul(stride).negate()).oneMinus()).toVar();
            sun.addAssign(stopped.mul(arrives));
            // From below the deck shows the little light that the sea and lower clouds send up, and what seeps through its thin places
            sky.addAssign(stopped.mul(level.mul(0.5).add(exp(thick.mul(-1.9)).mul(0.62)).add(0.16)).mul(mix(float(1), float(0.55), this.field.storm)));
            mean.addAssign(stopped.mul(at));
            gone.subAssign(stopped);
          });
          at.addAssign(stride);
        });
        const share = clear.mul(rise);
        sunlit.addAssign(sun.mul(share));
        skylit.addAssign(sky.mul(share));
        depthSum.addAssign(mean.mul(share));
        clear.subAssign(gone.oneMinus().mul(share));
      });
      const filled = clear.oneMinus();
      return vec4(sunlit, skylit, filled.greaterThan(0.004).select(min(depthSum.div(max(filled, 0.004)), 60000), REACH), clear);
    })();
  }

  /** Mix this frame's grainy clouds with the past, as long as the past still fits what is around the pixel now. */
  private blendNode(): THREE.Node {
    const { u } = this;
    const fresh = texture(this.fresh.texture);
    return Fn(() => {
      const here = uv();
      const now = fresh.sample(here).toVar();
      const low = now.toVar(), high = now.toVar(), sum = now.toVar(), count = float(1).toVar();
      const far = this.ends.sample(here).r.toVar();
      // Any nine neighbours hold nine evenly spread starting points of their rays, so together they are smooth
      for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const) {
        const place = here.add(u.pixel.mul(vec2(x, y))).toVar();
        const next = fresh.sample(place).toVar();
        // Rays that ended on a nearer rock saw less cloud: averaging them in would draw a bright line round it
        const alike = float(1).div(abs(this.ends.sample(place).r.sub(far)).div(far).mul(60).add(1)).toVar();
        low.assign(alike.greaterThan(0.25).select(min(low, next), low));
        high.assign(alike.greaterThan(0.25).select(max(high, next), high));
        sum.addAssign(next.mul(alike));
        count.addAssign(alike);
      }
      const way = normalize(u.toWorld.mul(vec4(getViewPosition(here, float(0.5), u.unproject), 0)).xyz);
      const point = u.eye.add(way.mul(now.z));
      const before = u.lastView.mul(vec4(point, 1)).toVar();
      const place = getScreenPosition(before.xyz, u.lastProjection).toVar();
      const inside = place.x.greaterThan(0).and(place.x.lessThan(1)).and(place.y.greaterThan(0)).and(place.y.lessThan(1)).and(before.z.lessThan(0));
      const old = clamp(this.pastPicture.sample(place), low, high);
      return mix(mix(now, sum.div(count), smoothstep(0.03, 0.4, now.w).mul(0.6).add(0.22)), old, inside.select(u.keep, 0));
    })();
  }
}
