import * as THREE from 'three/webgpu';
import { abs, clamp, dot, exp, exp2, float, floor, Fn, fract, length, log2, max, min, mix, pow, screenCoordinate, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Surroundings } from '../light/surroundings';

type Vec3 = THREE.Node<'vec3'>;
const LUMA = vec3(0.2126, 0.7152, 0.0722);
/** The brightness that the eye brings the middle of a picture to, in stops: 2 ** -2.6 is a middle grey. */
const MIDDLE = -2.35;
/** White, to a camera that is set for lamplight. */
const LAMPLIT = vec3(1.14, 1, 0.87);
/** The local picture is this many times smaller than the screen. */
const SMALL = 4;

/**
 * What an eye and a film do with light. The eye settles on the brightness of the scene; then, as a photographer burns and dodges a print, wide dark
 * areas are lifted and wide bright ones held back while the fine contrast inside them stays. Last, film turns light into colour: shadows take
 * the sky's tint and highlights the sun's, whatever those are at the time.
 */
export class Develop {
  /** Stops brighter or darker than the eye would choose. */
  readonly key = uniform(0);
  private readonly target = (type: THREE.TextureDataType = THREE.HalfFloatType) => new THREE.RenderTarget(1, 1, { type, depthBuffer: false });
  private readonly logs = this.target();
  private readonly across = this.target();
  private readonly base = this.target();
  private eye = this.target(THREE.FloatType);
  private lastEye = this.target(THREE.FloatType);
  private readonly eyeSeen = texture(this.lastEye.texture);
  private readonly eyeNow = texture(this.eye.texture);
  private readonly u = { pixel: uniform(new THREE.Vector2()), settle: uniform(1), grain: uniform(0) };
  private passes: { quad: THREE.QuadMesh; into: () => THREE.RenderTarget }[] = [];
  private pipeline!: THREE.RenderPipeline;
  private started = false;

  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly light: Surroundings) {
    // Worked out once per corner of a mesh and not for every pixel
    light.middle = varying(exp2(float(MIDDLE).sub(this.stops()))) as unknown as THREE.Node<'float'>;
  }

  /** What the light of the scene is multiplied by to make a print of it, as the eye was one picture ago. */
  get exposure(): THREE.Node<'float'> {
    return exp2(this.stops()) as unknown as THREE.Node<'float'>;
  }

  /**
   * Partly by what is seen, and partly by the light that falls on it, so that cloud stays white and basalt black. It does not settle all the way either: dusk stays
   * darker than noon. Between what is in view and what the light itself is worth, so storms stay dark and noon stays bright. Where everything in view lies in shade,
   * more than a stop below that, the eye opens up further. Nor can anything be much brighter than white cloud unless it burns: before a great fire it closes further.
   */
  private stops(): THREE.Node<'float'> {
    const { light } = this;
    const apart = this.eyeNow.sample(vec2(0.5)).level(float(0)).x.sub(light.meter);
    const eye = light.meter.add(apart.mul(0.5)).sub(max(apart.add(1).negate(), 0).mul(0.42)).add(max(apart.sub(1.5), 0).mul(0.45));
    return float(MIDDLE).sub(eye.mul(0.86)).add(this.key) as unknown as THREE.Node<'float'>;
  }

  /** The picture to develop, in the full range of real light. */
  show(whole: THREE.TextureNode): void {
    const quad = (node: THREE.Node) => {
      const material = new THREE.NodeMaterial();
      material.fragmentNode = node;
      return new THREE.QuadMesh(material);
    };
    this.passes = [
      { quad: quad(this.shrink(whole)), into: () => this.logs },
      { quad: quad(this.look(texture(this.logs.texture))), into: () => this.eye },
      { quad: quad(this.spread(texture(this.logs.texture), vec2(1, 0))), into: () => this.across },
      { quad: quad(this.spread(texture(this.across.texture), vec2(0, 1))), into: () => this.base },
    ];
    this.pipeline = new THREE.RenderPipeline(this.renderer, this.print(whole));
  }

  setSize(width: number, height: number): void {
    const w = Math.ceil(width / SMALL), h = Math.ceil(height / SMALL);
    for (const target of [this.logs, this.across, this.base]) target.setSize(w, h);
    this.u.pixel.value.set(1 / w, 1 / h);
  }

  /** The view has jumped: let the eye settle at once. */
  restart(): void {
    this.started = false;
  }

  /** dt: seconds since the last picture. */
  render(dt: number): void {
    const { renderer } = this;
    this.u.settle.value = this.started ? 1 - Math.exp(-dt * 1.1) : 1;
    this.u.grain.value = (this.u.grain.value + 0.618) % 1;
    this.started = true;
    [this.eye, this.lastEye] = [this.lastEye, this.eye];
    this.eyeSeen.value = this.lastEye.texture;
    this.eyeNow.value = this.eye.texture;
    for (const { quad, into } of this.passes) {
      renderer.setRenderTarget(into());
      quad.render(renderer);
    }
    renderer.setRenderTarget(null);
    this.pipeline.render();
  }

  /** Brightness in stops, a quarter of the size, and how much redder and bluer than green it is. */
  private shrink(whole: THREE.TextureNode): THREE.Node {
    return Fn(() => {
      const sum = float(0).toVar(), all = vec3(0).toVar();
      for (const [x, y] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) {
        const light = whole.sample(uv().add(this.u.pixel.mul(vec2(x, y)))).rgb.toVar();
        sum.addAssign(log2(max(dot(light, LUMA), 1e-4)).mul(0.25));
        all.addAssign(light);
      }
      const hue = log2(max(all, 1e-4)).toVar();
      return vec4(sum, clamp(hue.x.sub(hue.y), -2, 2), clamp(hue.z.sub(hue.y), -2, 2), 1);
    })();
  }

  /** How bright and of what colour the scene is as a whole. The middle of the view counts most, and tiny very bright or dark spots hardly at all. */
  private look(logs: THREE.TextureNode): THREE.Node {
    return Fn(() => {
      const sum = vec3(0).toVar(), weights = float(0).toVar();
      for (let y = 0; y < 9; y++) {
        for (let x = 0; x < 16; x++) {
          const u = (x + 0.5) / 16, v = (y + 0.5) / 9, weight = Math.exp(-((u - 0.5) ** 2 * 3 + (v - 0.5) ** 2 * 4));
          const seen = logs.sample(vec2(u, v)).toVar();
          sum.addAssign(vec3(clamp(seen.x, -7, 3), seen.y, seen.z).mul(weight));
          weights.addAssign(weight);
        }
      }
      return vec4(mix(this.eyeSeen.sample(vec2(0.5)).rgb, sum.div(weights), this.u.settle), 1);
    })();
  }

  /** Blur over wide areas, stopping at strong edges so that no halo forms along them. */
  private spread(logs: THREE.TextureNode, way: THREE.Node<'vec2'>): THREE.Node {
    return Fn(() => {
      const here = logs.sample(uv()).x.toVar(), sum = here.toVar(), weights = float(1).toVar();
      for (let i = -7; i <= 7; i++) {
        if (!i) continue;
        const there = logs.sample(uv().add(way.mul(this.u.pixel).mul(i * 2.5))).x.toVar();
        const weight = exp(there.sub(here).div(1.5).pow2().negate()).mul(Math.exp(-((i / 5) ** 2))).toVar();
        sum.addAssign(there.mul(weight));
        weights.addAssign(weight);
      }
      return vec4(sum.div(weights), 0, 0, 1);
    })();
  }

  /** One layer's response: a gentle toe, a straight middle, and a long shoulder that never quite reaches white. */
  private curve(x: Vec3): Vec3 {
    const A = 0.22, B = 0.3, C = 0.1, D = 0.2, E = 0.02, F = 0.3, white = 6;
    const f = (v: Vec3) => v.mul(v.mul(A).add(C * B)).add(D * E).div(v.mul(v.mul(A).add(B)).add(D * F)).sub(E / F) as Vec3;
    const top = (white * (A * white + C * B) + D * E) / (white * (A * white + B) + D * F) - E / F;
    return f(x.mul(2.15) as Vec3).div(top) as Vec3;
  }

  /**
   * From light to print. As in AgX, the three layers first share a little of their light with each other, so a flame or a sunlit wing pales towards
   * white as it gets brighter, and no colour hits its limit and turns to neon. AgX's own curve is not used: it makes gold pink.
   */
  private film(light: Vec3): Vec3 {
    const shared = mix(light, vec3(dot(light, LUMA)), 0.1).toVar();
    const layers = this.curve(shared as Vec3).toVar();
    const grey = dot(shared, LUMA).toVar(), tone = this.curve(vec3(grey)).x.toVar();
    // Layers that answer one by one drift in hue, orange to yellow and blue to cyan, so part of the true hue is put back where there is room for it
    const pure = shared.div(max(grey, 1e-4)).mul(tone).toVar();
    const kept = mix(pure, vec3(tone), smoothstep(0.7, 1.5, max(max(pure.x, pure.y), pure.z)));
    const print = mix(layers, kept, 0.4).toVar(), shade = dot(print, LUMA).toVar();
    const rich = max(mix(vec3(shade), print, float(1.27).sub(smoothstep(0.45, 1, shade).mul(0.2))), 0).toVar();
    // Dark yellow looks like mustard on a screen. The dyes of a film lean it towards amber. Grass, which is as green as it is red, and skin, which is not
    // as yellow, stay as they are, and so does bright gold
    const most = max(rich.x, 1e-4), yellow = smoothstep(0.25, 0.5, min(rich.x, rich.y).sub(rich.z).div(most)).mul(smoothstep(0.12, 0.36, rich.x.sub(rich.y).div(most)));
    return rich.mul(mix(vec3(1), vec3(1.05, 0.78, 1), yellow.mul(smoothstep(0.55, 0.08, shade)))) as Vec3;
  }

  private print(whole: THREE.TextureNode): THREE.Node {
    const glare = bloom(whole, 1, 0.75, 0);
    const { light } = this;
    return Fn(() => {
      const here = uv();
      // A lens spreads a little of all light, far and wide, and takes it from where it was. Round the very brightest spots film itself glows red
      const spilt = glare.rgb.div(3).toVar();
      const seen = vec3(mix(whole.sample(here).rgb, spilt, 0.028)).toVar();
      seen.addAssign(max(spilt.sub(seen), 0).mul(vec3(0.05, 0.016, 0.004)));
      const exposure = this.stops().toVar();
      // After sunset a film camera is set for the lamps: skin beside them stays skin, and the sky behind goes deep blue
      const late = smoothstep(0.03, -0.06, light.hour.y).toVar();
      const neutral = mix(mix(vec3(1), light.tone, 0.52), LAMPLIT, late).toVar();
      // In blue shade the eye, and whoever sets a film camera, lean the other way. Gold and red are left as they are: that warmth is the point of them
      const cast = this.eyeNow.sample(vec2(0.5)).yz.sub(vec2(log2(neutral.x.div(neutral.y)), log2(neutral.z.div(neutral.y)))).toVar();
      const cold = clamp(cast.y.sub(cast.x), 0, 1.6).mul(0.62).mul(late.oneMinus()).toVar();
      neutral.mulAssign(vec3(exp2(cold.negate()), 1, exp2(cold)));
      seen.divAssign(neutral.div(dot(neutral, LUMA)));

      const level = log2(max(dot(seen, LUMA), 1e-4)).toVar();
      // The wide brightness here, trusting only the neighbours that are about as bright, so that edges stay sharp
      const logs = texture(this.logs.texture), base = texture(this.base.texture);
      const cell = here.div(this.u.pixel).sub(0.5), corner = floor(cell).toVar(), share = cell.sub(corner);
      const wide = float(0).toVar(), weights = float(1e-4).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const place = corner.add(vec2(x + 0.5, y + 0.5)).mul(this.u.pixel).toVar();
        const part = (x ? share.x : share.x.oneMinus()).mul(y ? share.y : share.y.oneMinus()).toVar();
        const weight = part.add(0.03).mul(exp(logs.sample(place).x.sub(level).div(1.2).pow2().negate())).toVar();
        wide.addAssign(base.sample(place).x.mul(weight));
        weights.addAssign(weight);
      }
      wide.assign(mix(level, wide.div(weights), smoothstep(0.001, 0.08, weights)));

      // Wide areas come closer together in brightness, and what is finer than they are is kept. Nothing is sharpened: that is the light's work
      const from = wide.add(exposure).sub(MIDDLE).toVar();
      const to = from.lessThan(0).select(from.mul(0.97), from.mul(0.9));
      const print = to.add(MIDDLE).add(level.sub(wide).mul(1.1));
      const shown = seen.mul(exp2(print.sub(level))).toVar();

      const colour = this.film(shown).toVar();
      const shade = dot(colour, LUMA).toVar();

      // Shadows lean to the light that fills them, and highlights to the sun
      const tint = (c: Vec3) => mix(vec3(1), c.div(max(dot(c, LUMA), 1e-4)), 0.16);
      const cool = tint(light.cloudShade as unknown as Vec3), warm = tint(light.sunlight as unknown as Vec3);
      colour.mulAssign(mix(cool, warm, smoothstep(0.08, 0.6, shade)));

      const off = length(here.sub(0.5).mul(vec2(1, 0.8)));
      colour.mulAssign(smoothstep(0.95, 0.3, off).mul(0.24).add(0.76));
      // Grain, strongest in the middle tones. It also hides the steps between neighbouring colours in the sky.
      const dust = fract(sin(dot(floor(screenCoordinate.xy), vec2(12.9898, 78.233)).add(this.u.grain.mul(97))).mul(43758.5453)).sub(0.5);
      colour.addAssign(dust.mul(0.011).mul(min(shade.mul(4), 1)).mul(abs(shade.sub(1)).add(0.25)));
      return vec4(pow(max(colour, 0), vec3(1)), 1);
    })();
  }
}
