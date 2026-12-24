import * as THREE from 'three/webgpu';
import { abs, clamp, dot, exp, exp2, float, floor, Fn, fract, length, log2, max, min, mix, pow, screenCoordinate, sin, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Surroundings } from '../light/surroundings';

type Vec3 = THREE.Node<'vec3'>;
const LUMA = vec3(0.2126, 0.7152, 0.0722);
/** The brightness that the eye brings the middle of a picture to, in stops: 2 ** -2.6 is a middle grey. */
const MIDDLE = -2.35;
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
  private readonly passes: { quad: THREE.QuadMesh; into: () => THREE.RenderTarget }[];
  private readonly pipeline: THREE.RenderPipeline;
  private started = false;

  constructor(private readonly renderer: THREE.WebGPURenderer, whole: THREE.Texture, private readonly light: Surroundings) {
    const quad = (node: THREE.Node) => {
      const material = new THREE.NodeMaterial();
      material.fragmentNode = node;
      return new THREE.QuadMesh(material);
    };
    this.passes = [
      { quad: quad(this.shrink(texture(whole))), into: () => this.logs },
      { quad: quad(this.look(texture(this.logs.texture))), into: () => this.eye },
      { quad: quad(this.spread(texture(this.logs.texture), vec2(1, 0))), into: () => this.across },
      { quad: quad(this.spread(texture(this.across.texture), vec2(0, 1))), into: () => this.base },
    ];
    this.pipeline = new THREE.RenderPipeline(renderer, this.print(texture(whole)));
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

  /** Brightness in stops, a quarter of the size. */
  private shrink(whole: THREE.TextureNode): THREE.Node {
    return Fn(() => {
      const sum = float(0).toVar();
      for (const [x, y] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) {
        sum.addAssign(log2(max(dot(whole.sample(uv().add(this.u.pixel.mul(vec2(x, y)))).rgb, LUMA), 1e-4)).mul(0.25));
      }
      return vec4(sum, 0, 0, 1);
    })();
  }

  /** How bright the scene is as a whole. The middle of the view counts most, and tiny very bright or dark spots hardly at all. */
  private look(logs: THREE.TextureNode): THREE.Node {
    return Fn(() => {
      const sum = float(0).toVar(), weights = float(0).toVar();
      for (let y = 0; y < 9; y++) {
        for (let x = 0; x < 16; x++) {
          const u = (x + 0.5) / 16, v = (y + 0.5) / 9, weight = Math.exp(-((u - 0.5) ** 2 * 3 + (v - 0.5) ** 2 * 4));
          sum.addAssign(clamp(logs.sample(vec2(u, v)).x, -7, 3).mul(weight));
          weights.addAssign(weight);
        }
      }
      return vec4(mix(this.eyeSeen.sample(vec2(0.5)).x, sum.div(weights), this.u.settle), 0, 0, 1);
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

  /** A film's response: a gentle toe, a straight middle, and a long shoulder that never quite reaches white. */
  private curve(x: Vec3): Vec3 {
    const A = 0.22, B = 0.3, C = 0.1, D = 0.2, E = 0.02, F = 0.3, white = 6;
    const f = (v: Vec3) => v.mul(v.mul(A).add(C * B)).add(D * E).div(v.mul(v.mul(A).add(B)).add(D * F)).sub(E / F) as Vec3;
    const top = (white * (A * white + C * B) + D * E) / (white * (A * white + B) + D * F) - E / F;
    return f(x.mul(2.15) as Vec3).div(top) as Vec3;
  }

  private print(whole: THREE.TextureNode): THREE.Node {
    const glare = bloom(whole, 0.055, 0.75, 1.2);
    const { light } = this;
    return Fn(() => {
      const here = uv();
      const seen = vec3(whole.sample(here).rgb.add(glare.rgb)).toVar();
      // Partly by what is seen, and partly by the light that falls on it, so that cloud stays white and basalt black.
      // It does not settle all the way either: dusk stays darker than noon.
      // Between what is in view and what the light itself is worth, so storms stay dark and noon stays bright. Where everything in view
      // lies in shade, more than a stop below that, the eye opens up further
      const apart = this.eyeNow.sample(vec2(0.5)).x.sub(light.meter).toVar();
      const eye = light.meter.add(apart.mul(0.5)).sub(max(apart.add(1).negate(), 0).mul(0.42));
      const exposure = float(MIDDLE).sub(eye.mul(0.86)).add(this.key).toVar();
      seen.divAssign(mix(vec3(1), light.tone, 0.62));

      const level = log2(max(dot(seen, LUMA), 1e-4)).toVar();
      // The wide brightness here, trusting only the neighbours that are about as bright, so that edges stay sharp
      const logs = texture(this.logs.texture), base = texture(this.base.texture);
      const cell = here.div(this.u.pixel).sub(0.5), corner = floor(cell).toVar(), share = cell.sub(corner);
      const wide = float(0).toVar(), near = float(0).toVar(), weights = float(1e-4).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const place = corner.add(vec2(x + 0.5, y + 0.5)).mul(this.u.pixel).toVar();
        const part = (x ? share.x : share.x.oneMinus()).mul(y ? share.y : share.y.oneMinus()).toVar();
        near.addAssign(logs.sample(place).x.mul(part));
        const weight = part.add(0.03).mul(exp(logs.sample(place).x.sub(level).div(1.2).pow2().negate())).toVar();
        wide.addAssign(base.sample(place).x.mul(weight));
        weights.addAssign(weight);
      }
      wide.assign(mix(level, wide.div(weights), smoothstep(0.001, 0.08, weights)));

      // Wide areas come closer together in brightness; what is finer than they are is kept, and the finest strengthened
      const from = wide.add(exposure).sub(MIDDLE).toVar();
      const to = from.lessThan(0).select(from.mul(0.9), from.mul(0.92));
      const detail = level.sub(wide), fine = level.sub(near);
      const crisp = clamp(fine, -0.8, 0.8).mul(0.42);
      const print = to.add(MIDDLE).add(detail.mul(1.16)).add(crisp);
      const shown = seen.mul(exp2(print.sub(level))).toVar();

      // Colour film: each layer answers by itself, which bleaches bright light, but part of the true hue is kept
      const layers = this.curve(shown);
      const grey = dot(shown, LUMA).toVar(), tone = this.curve(vec3(grey)).x.toVar();
      const pure = shown.div(max(grey, 1e-4)).mul(tone);
      const over = max(max(pure.x, pure.y), pure.z);
      const kept = mix(pure, vec3(tone), smoothstep(0.75, 1.6, over));
      const colour = mix(layers, kept, 0.45).toVar();
      const shade = dot(colour, LUMA).toVar();
      colour.assign(max(mix(vec3(shade), colour, float(1.16).sub(smoothstep(0.5, 1, shade).mul(0.12))), 0));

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
