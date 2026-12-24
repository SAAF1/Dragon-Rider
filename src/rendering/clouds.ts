import * as THREE from 'three/webgpu';
import {
  abs, Break, clamp, dot, exp, float, Fn, getScreenPosition, getViewPosition, If, int, interleavedGradientNoise, length, Loop, max, min, mix, normalize,
  pow, screenCoordinate, smoothstep, texture, texture3D, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { AIR } from '../light/worldField';
import noiseUrl from '../../assets/processed/cloud_noise.bin?url';
import type { Quality } from '../core/settings';
import { ZONES } from '../world/zones';
import { SUN } from './sun';

const NOISE_SIZE = 64;
/** Clouds are drawn as far as this many metres away. */
const REACH = 11000;
/** No cloud reaches below or above these heights. */
const LOWEST = 440, HIGHEST = 1900;
/** How many steps each ray may take, and how many times fewer pixels than the screen has the clouds get along each side. */
export const CLOUD_DETAIL: Record<Quality, { steps: number; shrink: number }> = {
  performance: { steps: 52, shrink: 3 }, balanced: { steps: 72, shrink: 2 }, cinematic: { steps: 110, shrink: 2 },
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

/** Where the clouds are. Shared by the clouds themselves and the shadows they throw. */
export class CloudField {
  readonly cover = uniform(0.5);
  private readonly wind = uniform(new THREE.Vector3());

  constructor(private readonly noise: THREE.Data3DTexture) {}

  static async load(): Promise<CloudField> {
    return new CloudField(await loadNoise());
  }

  /** The noise itself, for clouds painted on the sky: R billows, G wisps. */
  sample(at: Vec3): THREE.Node<'vec4'> {
    return texture3D(this.noise, at, int(0)) as unknown as THREE.Node<'vec4'>;
  }

  update(): void {
    this.wind.value.set(AIR.aloft.value.x, 0, AIR.aloft.value.y);
  }

  /** The bank of cloud over or under a place: height of its floor, how tall it stands, and how much of the sky it fills. */
  private bank(at: THREE.Node<'vec2'>): { floor: Float; tall: Float; cover: Float } {
    const near = (zone: 'arches' | 'academy' | 'crown', inner: number, outer: number) =>
      smoothstep(outer, inner, length(at.sub(vec2(...ZONES[zone].centre))));
    const arches = near('arches', 1350, 2100), academy = near('academy', 1000, 1700), crown = near('crown', 1300, 2300);
    // Out past the last islands an endless sea of cloud hides the horizon
    const beyond = smoothstep(2700, 4600, length(at.sub(vec2(0, -800))));
    // Each region has one bank of cloud: cumulus above the sea, seas of cloud under the arches and the academy, a wall under the crown
    const wide = texture3D(this.noise, vec3(at.add(this.wind.xz).div(6800), 0.37), int(0)).r;
    return {
      floor: mix(mix(mix(float(470), float(520), arches), float(1050), academy), float(1330), crown) as Float,
      tall: mix(mix(mix(wide.mul(520).add(130), wide.mul(110).add(160), arches), wide.mul(200).add(290), academy), wide.mul(240).add(420), crown) as Float,
      cover: clamp(this.cover.mul(0.62).add(wide.sub(0.5).mul(0.75)).add(max(max(max(arches.mul(0.62), academy.mul(0.56)), crown.mul(0.56)), beyond.mul(0.34))), 0, 0.96) as Float,
    };
  }

  /** Share of the ground hidden by cloud below a point, 0..1: that cloud lights things from underneath. */
  below(p: Vec3): Float {
    const { floor, tall, cover } = this.bank(p.xz as THREE.Node<'vec2'>);
    return smoothstep(0.45, 0.85, cover).mul(smoothstep(0.1, 0.9, p.y.sub(floor).div(tall))) as Float;
  }

  /** How thick the cloud is at a point, from 0 to 1. fine adds the wisps at the edges, and away, in metres, finer ones still when it is near. */
  thickness(p: Vec3, fine: boolean, away?: Float): Float {
    const { floor, tall, cover } = this.bank(p.xz as THREE.Node<'vec2'>);
    const level = p.y.sub(floor).div(tall);
    const profile = smoothstep(0, 0.26, level).mul(smoothstep(1, 0.3, level));
    const drift = p.add(this.wind);
    const billow = texture3D(this.noise, drift.div(vec3(980, 760, 980)), int(0)).r;
    const base = billow.mul(profile).sub(cover.oneMinus()).div(max(cover, 0.05));
    if (!fine) return clamp(base.mul(1.6), 0, 1);
    // Billows grow on billows
    const puff = texture3D(this.noise, drift.add(this.wind.mul(0.3)).div(vec3(415, 350, 415)), int(0)).g;
    const wisp = texture3D(this.noise, drift.add(this.wind.mul(0.6)).div(170), int(0)).g.mul(0.55).add(puff.mul(0.45));
    let worn = mix(wisp, wisp.oneMinus(), clamp(level.mul(4), 0, 1));
    if (away) {
      const curl = texture3D(this.noise, drift.add(this.wind.mul(1.1)).div(vec3(61, 53, 61)), int(0)).g;
      worn = worn.add(curl.oneMinus().sub(0.42).mul(smoothstep(4200, 300, away)).mul(0.7));
    }
    return clamp(base.sub(worn.mul(0.52).mul(base.oneMinus())).mul(3), 0, 1);
  }

  /** Share of sunlight that reaches a point through the clouds above it. */
  sunlight(p: Vec3): Float {
    const rise = max(SUN.direction.y, 0.12);
    const at = (height: number) => this.thickness(p.add(SUN.direction.mul(max(float(height).sub(p.y), 0).div(rise))), false);
    return smoothstep(0.02, 0.5, at(560).add(at(700)).mul(0.7)).mul(smoothstep(760, 420, p.y)).mul(0.8).oneMinus();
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
    frame: uniform(0), keep: uniform(0), steps: uniform(72, 'int'), pixel: uniform(new THREE.Vector2()),
  };
  private readonly target = (): THREE.RenderTarget => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly fresh = this.target();
  private mixed = this.target();
  private past = this.target();
  private readonly pastPicture = texture(this.past.texture);
  private readonly march = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly blend = new THREE.QuadMesh(new THREE.NodeMaterial());
  private started = false;
  private shrink = 2;

  constructor(private readonly field: CloudField, depth: THREE.DepthTexture) {
    this.picture = texture(this.mixed.texture);
    (this.march.material as THREE.NodeMaterial).fragmentNode = this.marchNode(texture(depth));
    (this.blend.material as THREE.NodeMaterial).fragmentNode = this.blendNode(texture(depth));
  }

  get width(): number {
    return this.fresh.width;
  }

  get height(): number {
    return this.fresh.height;
  }

  setQuality(quality: Quality): void {
    this.u.steps.value = CLOUD_DETAIL[quality].steps;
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
      for (const target of [this.fresh, this.mixed, this.past]) target.setSize(w, h);
      this.started = false;
    }
    u.pixel.value.set(1 / w, 1 / h);
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.toWorld.value.copy(camera.matrixWorld);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.frame.value = (u.frame.value + 1) % 64;
    u.keep.value = this.started ? 0.9 : 0;

    [this.mixed, this.past] = [this.past, this.mixed];
    this.pastPicture.value = this.past.texture;
    this.picture.value = this.mixed.texture;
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

  private marchNode(depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const DENSITY = 0.034; // share of light lost per metre in the thickest cloud
    return Fn(() => {
      const seen = getViewPosition(uv(), depth.sample(uv()).r, u.unproject).toVar();
      const way = normalize(u.toWorld.mul(vec4(seen, 0)).xyz).toVar();
      const limit = min(length(seen), REACH);
      const climb = mix(float(1e-4), way.y, abs(way.y).greaterThan(1e-4).select(1, 0));
      const a = float(LOWEST).sub(u.eye.y).div(climb), b = float(HIGHEST).sub(u.eye.y).div(climb);
      const start = max(min(a, b), 0).toVar(), end = min(max(a, b), limit).toVar();

      const clear = float(1).toVar(), sunlit = float(0).toVar(), skylit = float(0).toVar(), depthSum = float(0).toVar();
      const toSun = dot(way, SUN.direction);
      const lobe = (g: number) => float((1 - g * g) / 4).div(pow(float(1 + g * g).sub(toSun.mul(2 * g)), 1.5));
      const phase = lobe(0.72).mul(0.55).add(lobe(-0.18).mul(0.65)).add(0.12);

      const dither = interleavedGradientNoise(screenCoordinate.xy.add(u.frame.mul(5.588238)));
      const t = start.add(dither.mul(start.mul(0.05).add(50))).toVar();
      const empty = int(9).toVar(); // steps since the last cloud: far from any, take long ones
      Loop(u.steps, () => {
        If(t.greaterThan(end).or(clear.lessThan(0.015)), () => { Break(); });
        const p = u.eye.add(way.mul(t)).toVar();
        const short = t.mul(0.011).add(11).toVar(), long = short.mul(4.5);
        // Cloud thins out against a rock, as the air that flows round it carries it off, so the two never meet in a line
        const thick = this.field.thickness(p, true, t).mul(smoothstep(0, 90, length(seen).sub(t))).toVar();
        If(thick.greaterThan(0.004), () => {
          If(empty.greaterThan(4), () => {
            t.subAssign(long.mul(0.8)); // walked into it in one long stride: go back and enter slowly
          }).Else(() => {
            const shade = float(0).toVar();
            for (const [far, span] of [[14, 28], [52, 50], [130, 105], [290, 220]] as const) {
              shade.addAssign(this.field.thickness(p.add(SUN.direction.mul(far)), far < 20).mul(span));
            }
            shade.mulAssign(DENSITY);
            // Light that bounces many times inside a cloud gets further than light that goes straight
            const arrives = exp(shade.negate()).mul(0.72).add(exp(shade.mul(-0.22)).mul(0.28));
            // Sky light comes from above: the hollows between billows get little of it
            const hollow = exp(this.field.thickness(p.add(vec3(0, 85, 0)) as Vec3, false).mul(-1.7)).mul(1.15);
            const powder = exp(thick.mul(-3.2)).oneMinus().mul(0.6).add(0.4);
            const stopped = clear.mul(exp(thick.mul(-DENSITY).mul(short)).oneMinus()).toVar();
            sunlit.addAssign(stopped.mul(arrives).mul(powder).mul(phase));
            skylit.addAssign(stopped.mul(smoothstep(LOWEST, 1000, p.y).mul(0.35).add(0.5)).mul(exp(thick.mul(-0.8))).mul(hollow));
            depthSum.addAssign(stopped.mul(t));
            clear.subAssign(stopped);
            t.addAssign(short);
          });
          empty.assign(0);
        }).Else(() => {
          empty.addAssign(1);
          t.addAssign(empty.greaterThan(4).select(long, short));
        });
      });
      const filled = clear.oneMinus();
      return vec4(sunlit, skylit, filled.greaterThan(0.004).select(depthSum.div(max(filled, 0.004)), REACH), clear);
    })();
  }

  /** Mix this frame's grainy clouds with the past, as long as the past still fits what is around the pixel now. */
  private blendNode(depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const fresh = texture(this.fresh.texture);
    return Fn(() => {
      const here = uv();
      const now = fresh.sample(here).toVar();
      const low = now.toVar(), high = now.toVar(), sum = now.toVar(), count = float(1).toVar();
      const reach = (place: THREE.Node<'vec2'>) => length(getViewPosition(place, depth.sample(place).r, u.unproject));
      const far = reach(here).toVar();
      for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const place = here.add(u.pixel.mul(vec2(x, y))).toVar();
        const next = fresh.sample(place).toVar();
        low.assign(min(low, next));
        high.assign(max(high, next));
        // Rays that ended on a nearer rock saw less cloud: averaging them in would draw a bright line round it
        const alike = float(1).div(abs(reach(place).sub(far)).div(far).mul(60).add(1)).toVar();
        sum.addAssign(next.mul(alike));
        count.addAssign(alike);
      }
      const way = normalize(u.toWorld.mul(vec4(getViewPosition(here, float(0.5), u.unproject), 0)).xyz);
      const point = u.eye.add(way.mul(now.z));
      const before = u.lastView.mul(vec4(point, 1)).toVar();
      const place = getScreenPosition(before.xyz, u.lastProjection).toVar();
      const inside = place.x.greaterThan(0).and(place.x.lessThan(1)).and(place.y.greaterThan(0)).and(place.y.lessThan(1)).and(before.z.lessThan(0));
      const old = clamp(this.pastPicture.sample(place), low, high);
      return mix(mix(now, sum.div(count), 0.6), old, inside.select(u.keep, 0));
    })();
  }
}
