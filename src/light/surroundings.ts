import * as THREE from 'three/webgpu';
import {
  abs, asin, atan, cameraPosition, clamp, diffuseColor, dot, exp, float, Fn, length, max, mix, normalize, normalWorld, positionWorld, pow, reflect, smoothstep, sqrt, texture, texture3D, vec2, vec3,
} from 'three/tsl';
import { fireOn } from './fires';
import { KEY } from './key';
import { LUMEN } from './lumen';
import { shared } from './shared';
import { arriving, directions, noGlow, shine, type Glow } from './harmonics';
import type { Grid } from './openness';
import type { Answer, Question } from './openness.worker';
import type { Mood } from './moods';
import { SUN } from '../rendering/sun';
import { Sky, type Rgb } from './sky';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Size of the painted sky: across from the sun to the far side of the sky, and up from the horizon. */
const AROUND = 48, UP = 32;
/** Colours that light takes on when these throw it back. */
const ROCK: Rgb = [0.17, 0.152, 0.13], CLOUD = 0.82, WATER: Rgb = [0.006, 0.036, 0.041];
/** On a print, grey cloth on a hero's shaded side comes out this many stops below the middle, never darker. */
const BOARD = 2.1;
/** And the edge that a lamp behind and above draws round a hero in the shade comes out this many stops below it. */
const EDGE = 0.4;
const HAZES = [0.7, 1.5, 3, 6, 12];
const ROWS_PER_FRAME = 4;

/**
 * After sunset real daylight loses a stop with every degree. Films shoot that hour while there is light left and only make it look late, so here it loses a third
 * of that: lamps, fires and lightning then mean the same at any hour.
 */
const dusk = (height: number) => 2 ** (0.62 * Math.max(0, 0.5 - height));

/**
 * When the sun is well down, the moon takes over as the light that casts shadows. It stands high on the other side of the sky, so whatever is dark before the
 * last glow in the west has light on its back. Without it a night has no light with a direction, and everything looks cut out of paper.
 * power: how much more it gives a surface that faces it than the whole sky does. It is pale beside the deep blue of the sky.
 */
export const MOON = { rises: -2, full: -4, up: Math.sin((27 * Math.PI) / 180), aside: 2.3, power: 2.4, colour: [1.02, 1, 0.93] as Rgb } as const;
/** Share of its light at a height of the sun. */
const moonlit = (height: number) => Math.min(Math.max((MOON.rises - height) / (MOON.rises - MOON.full), 0), 1);

const luma = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const v3 = (n: unknown) => n as Vec3;

/** Nine colours in the shader that light a surface from every side. */
class GlowNode {
  readonly c = Array.from({ length: 9 }, () => shared(new THREE.Vector3()));
  set(glow: Glow): void {
    this.c.forEach((u, i) => u.value.fromArray(glow, i * 3));
  }
}
const basisNodes = (n: Vec3) => [float(1), n.y, n.z, n.x, n.x.mul(n.y), n.y.mul(n.z), n.z.mul(n.z).mul(3).sub(1), n.x.mul(n.z), n.x.mul(n.x).sub(n.y.mul(n.y))];
const sumGlow = (n: Vec3, colour: (i: number) => Vec3): Vec3 => max(basisNodes(n).map((b, i) => colour(i).mul(b)).reduce((a, b) => v3(a.add(b))), 0) as Vec3;

/**
 * All the light in the world except the direct sun: the sky, the sea and clouds below, and what sunlit rock throws back, seen from any place.
 * Works from the mood alone, so any hour and weather lights every material in a matching way.
 */
export class Surroundings {
  /** Radiance that the eye, as open as it is now, brings to the middle of the print. Set by rendering/develop.ts. */
  middle: Float = float(1);
  /** Way to the sun itself, also when it has set: the colours of the sky lie round it. */
  readonly hour = shared(new THREE.Vector3(0, 1, 0));
  /** 1 when the moon has taken over. */
  readonly night = shared(0);
  /** Way to the light that casts the shadows, sun or moon, what it gives a surface facing it, and the light on open level ground. */
  readonly sun = SUN.direction;
  readonly sunlight = SUN.colour;
  readonly down = shared(new THREE.Vector3());
  /** What cloud looks like where the sky lights it, before the sun does. */
  readonly cloudShade = shared(new THREE.Vector3());
  /** The same deep in a real cloud, which sees more of the blue overhead: its hollows are cool where its sunlit heads are warm. */
  readonly cloudHollow = shared(new THREE.Vector3());
  readonly mist = shared(0.0001);
  /** Brightness, in stops, of a mid-grey thing standing in this light, as a light meter held up to the sky gives it. */
  readonly meter = shared(0);
  /** Colour of the light as a whole, with a brightness of 1. A camera corrects for part of it. */
  readonly tone = shared(new THREE.Vector3(1, 1, 1));

  private readonly above = new GlowNode();
  private readonly sea = new GlowNode();
  private readonly deck = new GlowNode();
  private readonly picture = new THREE.DataTexture(new Uint16Array(AROUND * UP * 4), AROUND, UP, THREE.RGBAFormat, THREE.HalfFloatType);
  private readonly fresh = new Float32Array(AROUND * UP * 3);
  private readonly skies = new Map<number, Sky>();
  private wanted?: Mood;
  /** The mood that the sky was last painted for, and the one and the heading that everything was last worked out for. */
  private painted?: Mood;
  private done?: { mood: Mood; heading: number };
  private turned = 0;
  private row = UP;
  private readonly heading = new THREE.Vector2(0, 1);
  /** Share of cloud below a place, 0..1. Set by whoever knows where the clouds are. */
  cloudBelow: (p: Vec3) => Float = () => float(0);
  /** What the high clouds leave of the sun at a place. */
  cloudAbove: (p: Vec3) => Float = () => float(1);

  private readonly open = new THREE.Data3DTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, 1);
  private readonly sunlit = new THREE.Data3DTexture(new Uint8Array([255]), 1, 1, 1);
  private readonly gridLow = shared(new THREE.Vector3());
  private readonly gridSpan = shared(new THREE.Vector3(1, 1, 1));
  private readonly gridCell = shared(1);
  private readonly known = shared(0);
  private worker?: Worker;
  private askedSun = new THREE.Vector3();
  private asking = false;
  /** Resolves when the map of open sky has been measured. */
  private ready: Promise<void> = Promise.resolve();
  private answered = () => {};

  /** Wait until the maps of open sky and of sunlight belong to the sun as it stands now. */
  async settled(): Promise<void> {
    await this.ready;
    this.update();
    while (this.asking) await new Promise<void>((resolve) => { this.answered = resolve; });
  }

  constructor() {
    this.picture.wrapS = this.picture.wrapT = THREE.ClampToEdgeWrapping;
    this.picture.magFilter = THREE.LinearFilter;
    this.picture.minFilter = THREE.LinearMipmapLinearFilter;
    this.picture.generateMipmaps = true;
    for (const map of [this.open, this.sunlit]) {
      map.minFilter = map.magFilter = THREE.LinearFilter;
      map.unpackAlignment = 1;
      map.needsUpdate = true;
    }
    this.open.format = THREE.RGBAFormat;
    this.sunlit.format = THREE.RedFormat;
  }

  /** Point the sun: heading in radians from +z towards +x. */
  aim(heading: number): void {
    this.turned = heading;
    this.heading.set(Math.sin(heading), Math.cos(heading));
    if (this.wanted) this.become(this.wanted, true);
  }

  /** Take on a mood. at once: do all the work now, else over the next few frames. */
  become(mood: Mood, atOnce = false): void {
    this.wanted = mood;
    if (atOnce) {
      this.row = 0;
      while (this.row < UP) this.paint();
    } else if (this.row >= UP) {
      // The sky's own colours only follow the hour and the haze. The rest is quick, and still only worth doing when it can be seen
      const { painted, done } = this;
      if (!painted || Math.abs(painted.height - mood.height) > 0.12 || Math.abs(painted.haze - mood.haze) > 0.06) this.row = 0;
      else if (!done || Math.abs(done.heading - this.turned) > 0.006 || (['cover', 'veil', 'storm', 'swell'] as const).some((k) => Math.abs(done.mood[k] - mood[k]) > 0.008)) this.finish(mood);
    }
    this.mist.value = mood.mist;
  }

  /** Move the sun itself, every frame if need be. The sky follows through become. */
  face(heading: number, height: number): void {
    this.turned = heading;
    this.heading.set(Math.sin(heading), Math.cos(heading));
    this.point(height);
  }

  private point(height: number): THREE.Vector3 {
    const up = Math.sin((height * Math.PI) / 180), flat = Math.sqrt(1 - up * up), { value } = this.sun;
    this.hour.value.set(this.heading.x * flat, up, this.heading.y * flat);
    this.night.value = moonlit(height);
    // They change places while neither gives any light
    if (height > MOON.rises) return value.copy(this.hour.value);
    const wide = Math.sqrt(1 - MOON.up ** 2), at = this.turned + MOON.aside;
    return value.set(Math.sin(at) * wide, MOON.up, Math.cos(at) * wide);
  }

  /** Call every frame. */
  update(): void {
    if (this.row < UP) this.paint();
    const { value } = this.sun;
    if (this.worker && !this.asking && this.known.value && value.dot(this.askedSun) < 0.9998) {
      this.asking = true;
      this.askedSun.copy(value);
      this.worker.postMessage({ sun: [value.x, Math.max(value.y, 0.02), value.z] } satisfies Question);
    }
  }

  private sky(haze: number): Sky {
    const known = this.skies.get(haze) ?? new Sky(haze);
    this.skies.set(haze, known);
    return known;
  }

  private paint(): void {
    if (this.row === 0) this.painted = { ...this.wanted! };
    const mood = this.painted!, sunUp = Math.sin((mood.height * Math.PI) / 180), flat = Math.sqrt(1 - sunUp * sunUp);
    const { thin, thick, share } = this.between(mood.haze);
    const a: Rgb = [0, 0, 0], b: Rgb = [0, 0, 0], late = dusk(mood.height);
    for (let n = 0; n < ROWS_PER_FRAME && this.row < UP; n++, this.row++) {
      const up = Math.sin(((this.row / (UP - 1)) ** 2 * Math.PI) / 2), level = Math.sqrt(1 - up * up);
      for (let x = 0; x < AROUND; x++) {
        const toSun = up * sunUp + level * flat * Math.cos((x / (AROUND - 1)) ** 2 * Math.PI);
        thin.radiance(sunUp, up, toSun, a);
        if (share > 0) thick.radiance(sunUp, up, toSun, b);
        for (let k = 0; k < 3; k++) this.fresh[(this.row * AROUND + x) * 3 + k] = (a[k]! + (share > 0 ? (b[k]! - a[k]!) * share : 0)) * late;
      }
    }
    if (this.row >= UP) this.finish(mood);
  }

  /** The two known skies on either side of a haze, and how far it lies towards the thicker one. */
  private between(haze: number): { thin: Sky; thick: Sky; share: number } {
    const i = Math.max(0, HAZES.findIndex((h, k) => haze <= (HAZES[k + 1] ?? Infinity) && h <= Math.max(haze, HAZES[0]!)));
    const share = HAZES[i + 1] ? Math.min(Math.max((haze - HAZES[i]!) / (HAZES[i + 1]! - HAZES[i]!), 0), 1) : 0;
    return { thin: this.sky(HAZES[i]!), thick: this.sky(HAZES[i + 1] ?? HAZES[i]!), share };
  }

  /** The sky is painted: work out what it and the sun do to sea and cloud, and hand it all to the shaders. */
  private finish(mood: Mood): void {
    const { fresh, heading } = this, sunUp = Math.sin((mood.height * Math.PI) / 180), flat = Math.sqrt(1 - sunUp * sunUp);
    this.done = { mood: { ...mood }, heading: this.turned };
    const { thin, thick, share } = this.between(mood.haze), a: Rgb = [0, 0, 0], b: Rgb = [0, 0, 0];
    thin.sunlight(sunUp, a);
    thick.sunlight(sunUp, b);
    const sun = [0, 1, 2].map((k) => (a[k]! + (b[k]! - a[k]!) * share) * (1 - mood.veil)) as Rgb;
    const way = this.point(mood.height);
    const read = (y: number, toSunAround: number): Rgb => {
      const r = Math.min(Math.round(Math.sqrt((Math.asin(Math.min(Math.max(y, 0), 1)) * 2) / Math.PI) * (UP - 1)), UP - 1);
      const c = Math.min(Math.round(Math.sqrt(Math.acos(Math.min(Math.max(toSunAround, -1), 1)) / Math.PI) * (AROUND - 1)), AROUND - 1), at = (r * AROUND + c) * 3;
      return [fresh[at]!, fresh[at + 1]!, fresh[at + 2]!];
    };
    const COUNT = 512, angle = (4 * Math.PI) / COUNT, ways = directions(COUNT);
    const clear = noGlow();
    const around = (x: number, z: number) => (x * heading.x + z * heading.y) / Math.max(Math.hypot(x, z), 1e-4);
    for (const [x, y, z] of ways) if (y > 0) shine(clear, x, y, z, read(y, around(x, z)), angle);
    const skyDown = arriving(clear, 0, 1, 0);
    // Heavy cloud hides the moon
    const moon = moonlit(mood.height) * MOON.power * luma(skyDown) * (1 - mood.veil) * (1 - 0.95 * mood.storm), high = way.y;
    MOON.colour.forEach((c, k) => { sun[k]! += c * moon; });
    // The high clouds: lit by the sun from the side and by the sky all round, and darker the stormier
    const white = (1 - 0.78 * mood.storm) * CLOUD / Math.PI;
    // Up there the sun has crossed little air yet, so its light is nearly white
    const sunHigh = sun.map((v) => v * 0.4 + luma(sun) * 0.6);
    const cloud = [0, 1, 2].map((k) => white * (sunHigh[k]! * (0.22 + 0.5 * high) + skyDown[k]! * 0.9 + (mood.veil * sunHigh[k]! * high) / (1 - mood.veil + 1e-3) * 0.5)) as Rgb;
    const hidden = Math.min(0.92, mood.cover * 0.62 + mood.veil * 0.5);

    const half = this.picture.image.data as unknown as Uint16Array;
    for (let r = 0; r < UP; r++) {
      const up = Math.sin(((r / (UP - 1)) ** 2 * Math.PI) / 2), veil = mood.veil * 0.85;
      for (let c = 0; c < AROUND; c++) {
        const at = r * AROUND + c, near = Math.max(0, up * sunUp + Math.sqrt(1 - up * up) * flat * Math.cos((c / (AROUND - 1)) ** 2 * Math.PI)) ** 8;
        for (let k = 0; k < 3; k++) {
          const v = fresh[at * 3 + k]! * (1 - 0.35 * mood.storm);
          half[at * 4 + k] = THREE.DataUtils.toHalfFloat(v + (cloud[k]! * (1 + near * 1.5) - v) * veil);
        }
        half[at * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
      }
    }
    this.picture.needsUpdate = true;

    const above = noGlow(), sea = noGlow(), deck = noGlow();
    for (const [x, y, z] of ways) {
      if (y <= 0) continue;
      const s = read(y, around(x, z)), part = hidden * Math.min(1, 0.35 + y * 1.3);
      shine(above, x, y, z, [0, 1, 2].map((k) => (s[k]! * (1 - 0.35 * mood.storm)) * (1 - part) + cloud[k]! * part) as Rgb, angle);
    }
    const ground = arriving(above, 0, 1, 0).map((v, k) => Math.max(v, 0) + sun[k]! * high) as Rgb;
    for (const [x, y, z] of ways) {
      if (y >= 0) continue;
      // Looking down at the sea: its own colour, the sky it mirrors, and the glitter under the sun
      const facing = -y, mirror = 0.02 + 0.98 * Math.pow(1 - facing, 5) / (1 + 6 * mood.swell * (1 - facing));
      const s = read(-y, around(x, z)), toGlitter = Math.max(0, x * way.x - y * way.y + z * way.z);
      const glitter = (mirror * Math.pow(toGlitter, 14) * 15) / (2 * Math.PI);
      shine(sea, x, y, z, [0, 1, 2].map((k) => WATER[k]! * ground[k]! + mirror * (s[k]! * (1 - hidden) + cloud[k]! * hidden) + glitter * sun[k]! * Math.max(high, 0.12)) as Rgb, angle);
      // Looking down at cloud: white, brighter towards the sun because cloud passes light on forwards
      const forward = 0.75 + 0.5 * Math.max(0, x * way.x + z * way.z);
      shine(deck, x, y, z, ground.map((v, k) => (CLOUD / Math.PI) * (v * forward + sun[k]! * 0.12)) as Rgb, angle);
    }
    this.above.set(above);
    this.sea.set(sea);
    this.deck.set(deck);
    this.down.value.fromArray(ground);
    this.cloudShade.value.fromArray(arriving(above, 0, 1, 0).map((v, k) => (CLOUD / Math.PI) * (Math.max(v, 0) * 0.8 + ground[k]! * 0.12)));
    const shade = this.cloudShade.value.toArray() as Rgb, blue = 0.75 * (1 - 0.45 * mood.veil), bright = luma(shade) / Math.max(luma(skyDown), 1e-6), deep = 1 + 1.3 * mood.storm;
    this.cloudHollow.value.fromArray(shade.map((v, k) => (v + (skyDown[k]! * bright - v) * blue) * deep));
    this.sunlight.value.setRGB(sun[0], sun[1], sun[2]);
    // Things stand as well as lie, so a low sun counts for more than it gives the ground. Under a storm most of the world lies in the shade of the high clouds
    const seen = 1 - 0.72 * mood.storm, all = ground.map((v, k) => v + sun[k]! * (0.3 * seen - high * (1 - seen))) as Rgb;
    this.meter.value = Math.log2(Math.max((luma(all) * 0.18) / Math.PI, 1e-5));
    this.tone.value.fromArray(all).divideScalar(Math.max(luma(all), 1e-5));
  }

  /** Measure, in the background, how much sky every place can see past these triangles. */
  measure(triangles: Float32Array, low: [number, number, number], high: [number, number, number], cell = 60): void {
    const size = low.map((v, k) => Math.ceil((high[k]! - v) / cell)) as Grid['size'];
    const grid: Grid = { low, cell, size }, fine: Grid = { low, cell: cell / 2, size: size.map((n) => n * 2) as Grid['size'] };
    const worker = this.worker = new Worker(new URL('./openness.worker.ts', import.meta.url), { type: 'module' });
    const fill = (map: THREE.Data3DTexture, data: Uint8Array) => {
      // Only a new size needs a new texture. WebGPU drops every frame that still uses the one thrown away
      const { width, height, depth } = map.image as unknown as { width: number; height: number; depth: number };
      const grown = width !== size[0] || height !== size[1] || depth !== size[2];
      map.image = { data: data as unknown as Uint8ClampedArray<ArrayBuffer>, width: size[0], height: size[1], depth: size[2] } as unknown as typeof map.image;
      if (grown) map.dispose();
      map.needsUpdate = true;
    };
    this.ready = new Promise((resolve) => {
      worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        if ('openness' in data) {
          fill(this.open, data.openness);
          this.gridLow.value.fromArray(low);
          this.gridSpan.value.fromArray(size).multiplyScalar(cell);
          this.gridCell.value = cell;
          this.known.value = 1;
          this.update();
        } else {
          fill(this.sunlit, data.sunlit);
          this.asking = false;
          resolve();
          this.answered();
        }
      };
    });
    worker.postMessage({ triangles, fine, grid } satisfies Question, [triangles.buffer]);
  }

  /** The sky's own brightness towards a direction. blur 0 is sharp, 1 as a rough surface mirrors it. Below the horizon it stays at the horizon. */
  skyAt(way: Vec3, blur: Float = float(0)): Vec3 {
    const { across, up } = this.place(way);
    return texture(this.picture, vec2(across, up)).level(blur.mul(4)).rgb as Vec3;
  }

  /** Where in the sky's picture a direction lies. */
  private place(way: Vec3): { across: Float; up: Float } {
    const up = clamp(way.y, 0, 1), flat = max(length(way.xz), 1e-4);
    const toSun = clamp(dot(way.xz.div(flat), normalize(this.hour.xz)), -1, 1);
    // acos(x), without its steep ends
    const turn = atan(sqrt(max(float(1).sub(toSun.mul(toSun)), 0)), toSun);
    const across = sqrt(max(turn, 0).div(Math.PI)), high = sqrt(asin(up).mul(2 / Math.PI));
    return { across: across.mul(AROUND - 1).add(0.5).div(AROUND).toVar() as Float, up: high.mul(UP - 1).add(0.5).div(UP).toVar() as Float };
  }

  /** The sky without the corners that its small picture would show: four readings a little apart. */
  smoothSky(way: Vec3, spread: number, blur: Float = float(0)): Vec3 {
    const { up, across } = this.place(way), step = vec2(spread / AROUND, spread / UP);
    let sum: Vec3 = vec3(0);
    for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
      const at = vec2(abs(across.add(step.x.mul(x))), abs(up.add(step.y.mul(y))));
      sum = sum.add(texture(this.picture, at).level(blur.mul(4)).rgb) as Vec3;
    }
    return sum.mul(0.25) as Vec3;
  }

  /** Colour of distant mist in a direction. */
  haze(way: Vec3): Vec3 {
    return this.smoothSky(normalize(vec3(way.x, max(way.y, 0).add(0.035), way.z)) as Vec3, 2.2, float(0.12));
  }

  private inGrid(p: Vec3): Vec3 {
    return p.sub(this.gridLow).div(this.gridSpan) as Vec3;
  }

  /** Share of the sun that reaches a place past the rocks and the high clouds, softly. For things too far or too thin for the shadow maps. */
  sunShare(p: Vec3): Float {
    return mix(float(1), texture3D(this.sunlit, clamp(this.inGrid(p), 0, 1), float(0)).r, this.known).mul(this.cloudAbove(p)) as Float;
  }

  /** RGB: where the open world lies, A: the open share. */
  private openness(p: Vec3): THREE.Node<'vec4'> {
    return texture3D(this.open, clamp(this.inGrid(p), 0, 1), float(0)) as unknown as THREE.Node<'vec4'>;
  }

  /** Everything that arrives at a matt surface at p, facing n, except the direct sun. */
  fill(p: Vec3, n: Vec3): Vec3 {
    return Fn(() => {
      // The map is coarse, and a ledge may lie in the same cell as the cliff behind it: step out to where that cell opens before reading
      const inner = this.openness(p.add(n.mul(this.gridCell).mul(0.3)) as Vec3).rgb.mul(255).sub(128).div(127);
      const place = p.add(n.mul(this.gridCell).mul(0.35)).add(inner.div(max(length(inner), 0.25)).mul(this.gridCell).mul(0.55)).toVar();
      const map = this.openness(place).toVar();
      const lean = v3(map.rgb.mul(255).sub(128).div(127)).toVar();
      const open = clamp(map.a.add(dot(lean, n).mul(2 / 3)), 0.06, 1).toVar();
      // Where little is open, the light comes from there and nowhere else
      const from = normalize(n.add(lean.mul(open.oneMinus()).mul(1.3))).toVar();
      const deck = this.cloudBelow(place).toVar();
      const free = sumGlow(from, (i) => v3(this.above.c[i]!.add(mix(this.sea.c[i]!, this.deck.c[i]!, deck))));
      // What comes in low has been through haze and cloud on its way and lost some of its blue. From overhead it has not
      const paler = mix(v3(vec3(dot(free, vec3(0.2126, 0.7152, 0.0722)))), free, smoothstep(-0.1, 0.8, n.y).mul(0.34).add(0.58));
      return paler.mul(open).add(this.stone(place, n, map.a).mul(open.oneMinus()));
    })() as unknown as Vec3;
  }

  /** What the rocks round a place throw back towards a surface facing n: warm where the sun strikes the far wall. */
  private stone(p: Vec3, n: Vec3, openShare: Float): Vec3 {
    const wall = max(dot(n, this.sun).negate().mul(0.65).add(0.35), 0.04);
    const sunny = v3(this.sunlight).mul(wall).mul(this.sunShare(p)).mul(0.75);
    return sunny.add(this.down.mul(0.22).mul(openShare)).mul(vec3(...ROCK)).mul(1.35) as Vec3;
  }

  /**
   * What a film crew's white board would add to a face or a flank that lies in shade: enough to read it by, never more, in the colour of the light that is there.
   * Only from the side of the eye, so the far edge still falls off into the dark. present: what already arrives. own: how light the thing itself is.
   */
  board(p: Vec3, n: Vec3, present: Vec3, own: Float): Vec3 {
    const here = max(dot(present, vec3(0.2126, 0.7152, 0.0722)), 1e-4).toVar();
    // Held a little above the eye, so that it models the face
    const facing = dot(n, normalize(normalize(cameraPosition.sub(p)).add(vec3(0, 0.55, 0)))).mul(0.6).add(0.4).max(0);
    // Black leather and charcoal hide take up to twice the light of cloth to read as well. They stay darker than it even so
    const more = clamp(sqrt(float(0.16).div(max(own, 0.01))), 1, 2.1);
    const enough = this.middle.mul(2 ** -BOARD * (Math.PI / 0.18)).mul(more).mul(facing.mul(facing)).mul(this.openness(p).a.mul(0.6).add(0.4));
    const hue = mix(present.div(here), vec3(1), 0.35);
    return hue.mul(max(enough.sub(here), 0).mul(0.8)) as Vec3;
  }

  /**
   * The light behind a hero: a thin bright edge that parts a dark shape from a dark ground. It comes from the piece of sky that the edge looks at past the
   * figure: gold on the side of the sun, blue on the other, and strongest where the rocks leave a gap. Fades where there is light enough.
   */
  edge(p: Vec3, n: Vec3, present: Vec3): Vec3 {
    const LUMA = vec3(0.2126, 0.7152, 0.0722);
    const here = max(dot(present, LUMA), 1e-4).toVar(), toEye = normalize(cameraPosition.sub(p)).toVar(), past = reflect(toEye.negate(), n).toVar();
    const map = this.openness(p).toVar(), gap = smoothstep(0.1, 0.75, map.a.add(dot(v3(map.rgb.mul(255).sub(128).div(127)), past).mul(0.9)));
    const sky = this.skyAt(normalize(vec3(past.x, max(past.y, 0.06), past.z)) as Vec3, float(0.5)).toVar(), bright = max(dot(sky, LUMA), 1e-6).toVar();
    // How much brighter that piece is than the sky on the whole. Only a bright one draws an edge down the sides as well
    const ahead = clamp(bright.mul(Math.PI).div(max(dot(this.down, LUMA), 1e-6)), 0.5, 2.6).toVar();
    const shape = max(smoothstep(0, 0.75, dot(n, normalize(vec3(0, 1.1, 0).sub(toEye)))), smoothstep(1.1, 2.4, ahead).mul(gap));
    const enough = this.middle.mul(2 ** -EDGE).mul(map.a.mul(0.7).add(0.3)).mul(mix(float(0.7), ahead, gap));
    return mix(present.div(here), sky.div(bright), 0.75).mul(max(enough.sub(here.mul(0.045)), 0)).mul(pow(max(dot(n, toEye), 0).oneMinus(), 3)).mul(shape) as Vec3;
  }

  /** 1 if one can look from p along a way into the open, 0 if a cliff stands there. It need not be close: a mirror only asks what is right beside it. */
  clear(p: Vec3, way: Vec3): Float {
    // On the near side of a wall, and inside one that is not thick, the open world lies back where one came from
    const at = (cells: number) => {
      const map = this.openness(p.add(way.mul(this.gridCell).mul(cells)) as Vec3);
      return smoothstep(0.1, 0.65, map.a.add(dot(map.rgb.mul(255).sub(128).div(127), way).mul(0.9)));
    };
    return mix(float(1), at(1.3).mul(at(2.4)).mul(at(4.5)), this.known) as Float;
  }

  /** What a glossy surface at p mirrors from a direction. */
  mirror(p: Vec3, way: Vec3, roughness: Float): Vec3 {
    return Fn(() => {
      const map = this.openness(p.add(way.mul(this.gridCell).mul(0.6)) as Vec3).toVar();
      const lean = v3(map.rgb.mul(255).sub(128).div(127));
      const open = smoothstep(0.1, 0.75, map.a.add(dot(lean, way).mul(0.9))).toVar();
      const deck = this.cloudBelow(p);
      const matt = sumGlow(way, (i) => v3(this.above.c[i]!.add(mix(this.sea.c[i]!, this.deck.c[i]!, deck)))).div(Math.PI).toVar();
      const sharp = mix(matt, this.skyAt(way, roughness), smoothstep(-0.12, 0.12, way.y));
      return mix(sharp, matt, smoothstep(0.35, 0.95, roughness)).mul(open).add(this.stone(p, way.negate() as Vec3, map.a).div(Math.PI).mul(open.oneMinus()));
    })() as unknown as Vec3;
  }

  /** Colour of anything white that hangs in the air at p: spray, steam, the foam of a fall. way: from the eye to it. */
  white(p: Vec3, way: Vec3): Vec3 {
    const ahead = max(dot(way, this.sun), 0);
    return v3(this.sunlight).mul(this.sunShare(p)).mul(pow(ahead, 6).mul(0.42).add(0.13)).add(this.cloudShade) as Vec3;
  }

  /** Mist between the eye and a point: how much of the point it hides. Thickest over the sea. */
  mistShare(eye: Vec3, p: Vec3, layer = 230): Float {
    const low = exp(eye.y.div(-layer)), high = exp(max(p.y, 0).div(-layer)), fall = p.y.sub(eye.y).div(layer);
    const thick = abs(fall).greaterThan(0.02).select(low.sub(high).div(fall), low);
    const depth = length(p.sub(eye)).mul(this.mist).mul(thick.mul(2.4).add(0.55));
    return float(1).sub(exp(pow(depth, 1.6).negate())) as Float;
  }
}

/** The light of the world, shared by every shader that needs more than its material gives it. */
export const LIGHT = new Surroundings();

/** The surroundings as a light in the scene: every lit material picks it up by itself. */
export class SkyLight extends THREE.Light {
  constructor(readonly surroundings: Surroundings) {
    super();
  }
}

type Builder = THREE.NodeBuilder & {
  material: THREE.Material;
  context: { reflectedLight: { directDiffuse: Vec3; directSpecular: Vec3; indirectSpecular: Vec3 & { addAssign(n: unknown): void } }; irradiance: Vec3 & { addAssign(n: unknown): void }; lightingModel: { indirectRadiance?(at: (way: Vec3, roughness: Float) => Vec3, b: unknown): void } };
};

class SkyLightNode extends THREE.AnalyticLightNode<SkyLight> {
  static get type(): string {
    return 'SkyLightNode';
  }

  setup(builder: THREE.NodeBuilder): undefined {
    const { surroundings } = this.light as unknown as SkyLight, { context, material } = builder as unknown as Builder;
    context.irradiance.addAssign(surroundings.fill(positionWorld, normalWorld));
    context.irradiance.addAssign(fireOn(positionWorld, normalWorld, mix(float(1), KEY.shade, KEY.on.mul(KEY.fire)) as Float));
    context.irradiance.addAssign(LUMEN.light(positionWorld as Vec3, normalWorld as Vec3));
    if (material.userData.hero) {
      const present = vec3(context.irradiance).toVar();
      context.irradiance.addAssign(surroundings.board(positionWorld, normalWorld, present, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) as Float));
      context.reflectedLight.indirectSpecular.addAssign(surroundings.edge(positionWorld, normalWorld, present).mul((material.userData.edge as number | undefined) ?? 1));
    }
    // The sun has been counted by now. Alpha has no use on solid things, so it carries the sun's share of the picture to nearLight.ts.
    // Except on leaves and blades: their edges are cut with it, and they count as sunlit all over.
    if (!material.transparent && !material.userData.cut) {
      const { directDiffuse, directSpecular } = context.reflectedLight;
      diffuseColor.a.assign(dot(directDiffuse.add(directSpecular), vec3(0.2126, 0.7152, 0.0722)).mul(surroundings.mistShare(cameraPosition, positionWorld).oneMinus()));
    }
    if (!material.userData.ownMirror) context.lightingModel.indirectRadiance?.((way, roughness) => surroundings.mirror(positionWorld, way, roughness), builder);
  }
}
(THREE.Light as unknown as { registerNode: (this: unknown, node: unknown) => void }).registerNode.call(SkyLight, SkyLightNode);
