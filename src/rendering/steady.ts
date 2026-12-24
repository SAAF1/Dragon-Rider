import * as THREE from 'three/webgpu';
import {
  abs, clamp, dot, exp, float, floor, Fn, fract, getScreenPosition, getViewPosition, length, max, min, mix, screenCoordinate, smoothstep, sqrt, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** How many different places inside a pixel the camera looks through, one after the other. */
const PLACES = 16;
/** Part of each new picture in the finished one, while the game runs. */
const FRESH = 0.09;
/** Whoever the camera follows: everything within reach, in metres, of a point height metres above its origin is taken to move along with it. */
export interface Followed { object: THREE.Object3D; reach: number; height: number }

/** Counts pictures. Materials that thin their edges with noise change the noise with it, and Steady averages it away. */
export const PICTURE = uniform(0);

/** Even noise over the screen, 0 to 1, different in every picture. */
export function flicker(): Float {
  const place = screenCoordinate.xy.add(PICTURE.mul(5.588238));
  return fract(fract(dot(place, vec2(0.06711056, 0.00583715))).mul(52.9829189)) as unknown as Float;
}

/** The i-th number of the Halton sequence: spread evenly however many are used. */
function halton(i: number, base: number): number {
  let sum = 0;
  for (let part = 1 / base; i > 0; i = Math.floor(i / base), part /= base) sum += (i % base) * part;
  return sum;
}

/**
 * Smooths edges, leaves and glints. The camera looks through a different place in the pixel for every picture, and the pictures are
 * laid over each other, each moved to where things are now. What no longer matches its surroundings is let go, so nothing leaves a trail.
 */
export class Steady {
  /** The smoothed picture. The node keeps pointing at the newest one. */
  readonly picture: THREE.TextureNode;
  private readonly target = () => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private now = this.target();
  private past = this.target();
  private readonly before: THREE.TextureNode;
  private readonly quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly u = {
    pixel: uniform(new THREE.Vector2()), nudge: uniform(new THREE.Vector2()), fresh: uniform(1), still: uniform(0), eye: uniform(new THREE.Vector3()),
    unproject: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()), lastView: uniform(new THREE.Matrix4()), lastProjection: uniform(new THREE.Matrix4()),
    hero: uniform(new THREE.Vector3(0, -1e6, 0)), heroBack: uniform(new THREE.Matrix4()), heroReach: uniform(0),
  };
  private readonly heroWas = new THREE.Matrix4();
  private count = 0;
  private turn = 0;
  private hadHero?: THREE.Object3D;

  /**
   * whole: the picture in real light. cloud: distance of the cloud in z and how much passes it in w. exposure: what turns that light into the brightness of a print,
   * because a pixel half filled by the sun must come out half as bright, not as bright as the sun.
   */
  constructor(whole: THREE.Texture, depth: THREE.DepthTexture, cloud: THREE.TextureNode, exposure: Float) {
    this.picture = texture(this.now.texture);
    this.before = texture(this.past.texture);
    this.before.setSampler(true);
    (this.quad.material as THREE.NodeMaterial).fragmentNode = this.node(texture(whole), texture(depth), cloud, exposure);
  }

  setSize(width: number, height: number): void {
    this.now.setSize(width, height);
    this.past.setSize(width, height);
    this.u.pixel.value.set(1 / width, 1 / height);
    this.count = 0;
  }

  /** The view has jumped: earlier pictures say nothing about it. */
  restart(): void {
    this.count = 0;
  }

  /** Shift the camera within the pixel. Undo it with camera.clearViewOffset() after the picture has been drawn. */
  aim(camera: THREE.PerspectiveCamera, width: number, height: number): void {
    this.turn = (this.turn + 1) % PLACES;
    PICTURE.value = (PICTURE.value + 1) % 64;
    this.u.nudge.value.set(halton(this.turn + 1, 2) - 0.5, halton(this.turn + 1, 3) - 0.5);
    camera.setViewOffset(width, height, this.u.nudge.value.x, this.u.nudge.value.y, width, height);
  }

  /** still: nothing moves, so every picture counts the same. hero: the thing the camera follows. */
  render(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, still: boolean, hero?: Followed): void {
    const { u } = this;
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.toWorld.value.copy(camera.matrixWorld);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.fresh.value = this.count === 0 ? 1 : still ? 1 / (this.count + 1) : Math.max(FRESH, 1 / (this.count + 1));
    u.still.value = still ? 1 : 0;
    if (hero) {
      const { matrixWorld } = hero.object;
      u.hero.value.setFromMatrixPosition(matrixWorld).y += hero.height;
      u.heroReach.value = hero.reach;
      if (this.hadHero === hero.object) u.heroBack.value.copy(matrixWorld).invert().premultiply(this.heroWas);
      else u.heroBack.value.identity();
      this.heroWas.copy(matrixWorld);
      this.hadHero = hero.object;
    }
    [this.now, this.past] = [this.past, this.now];
    this.before.value = this.past.texture;
    this.picture.value = this.now.texture;
    renderer.setRenderTarget(this.now);
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
    this.count++;
    // The next picture looks for its past through a camera that was not shifted
    camera.clearViewOffset();
    u.lastView.value.copy(camera.matrixWorldInverse);
    u.lastProjection.value.copy(camera.projectionMatrix);
  }

  private node(whole: THREE.TextureNode, depth: THREE.TextureNode, cloud: THREE.TextureNode, exposure: Float): THREE.Node {
    const { u } = this;
    const LUMA = vec3(0.2126, 0.7152, 0.0722);
    return Fn(() => {
      const light = exposure.toVar();
      /** To the brightness of a print and back, so that one glaring pixel does not outweigh all others. */
      const pack = (c: Vec3) => { const v = min(c, 6e4).mul(light).toVar(); return v.div(dot(v, LUMA).add(1)) as unknown as Vec3; };
      const unpack = (c: Vec3) => c.div(max(dot(c, LUMA).oneMinus(), 1e-3)).div(light) as unknown as Vec3;
      /** Brightness and two differences of colour: along these a colour is let go without changing its hue. */
      const split = (c: Vec3) => vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
      const join = (c: Vec3) => vec3(c.x.add(c.y).sub(c.z), c.x.add(c.z), c.x.sub(c.y).sub(c.z));

      const here = uv();
      const sum = vec3(0).toVar(), weights = float(0).toVar(), mean = vec3(0).toVar(), square = vec3(0).toVar();
      const low = vec3(1e3).toVar(), high = vec3(-1e3).toVar();
      const nearest = float(1).toVar(), at = vec2(0).toVar();
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const place = here.add(vec2(x, y).mul(u.pixel)).toVar();
          const c = split(pack(max(whole.sample(place).rgb, 0) as unknown as Vec3) as unknown as Vec3).toVar();
          // Each sample counts by how close it was really taken to the middle of this pixel
          const off = vec2(x, y).add(u.nudge), weight = exp(dot(off, off).mul(-2.6)).toVar();
          sum.addAssign(c.mul(weight));
          weights.addAssign(weight);
          mean.addAssign(c.div(9));
          square.addAssign(c.mul(c).div(9));
          low.assign(min(low, c));
          high.assign(max(high, c));
          const d = depth.sample(place).r.toVar(), closer = d.lessThan(nearest);
          at.assign(closer.select(vec2(x, y), at));
          nearest.assign(min(nearest, d));
        }
      }
      const now = sum.div(weights).toVar();

      // Where was the thing in this pixel one picture ago? At edges the nearer thing decides, so its smooth edge travels with it
      const from = here.add(at.mul(u.pixel)).toVar();
      const view = getViewPosition(from, nearest, u.unproject).toVar(), far = length(view).toVar();
      const veil = cloud.sample(from).toVar();
      const seen = veil.w.lessThan(0.5).and(veil.z.lessThan(far)).select(view.mul(veil.z.div(far)), view);
      const world = u.toWorld.mul(vec4(seen, 1)).xyz.toVar() as unknown as Vec3;
      const mine = length(world.sub(u.hero)).lessThan(u.heroReach);
      const then = mine.select(u.heroBack.mul(vec4(world, 1)).xyz, world);
      const viewThen = u.lastView.mul(vec4(then, 1)).xyz.toVar();
      const moved = getScreenPosition(viewThen as unknown as Vec3, u.lastProjection).sub(from.add(u.nudge.mul(u.pixel))).toVar();
      const old = here.add(moved).toVar() as unknown as Vec2;
      const inside = old.x.greaterThan(0).and(old.x.lessThan(1)).and(old.y.greaterThan(0)).and(old.y.lessThan(1)).and(viewThen.z.lessThan(0));

      // Sharp reading between pixels (Catmull-Rom in five looks), or the picture would grow softer every time it is moved
      const grid = old.div(u.pixel).toVar(), middle = floor(grid.sub(0.5)).add(0.5).toVar(), f = grid.sub(middle).toVar();
      const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)), w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1), w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)), w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
      const w12 = w1.add(w2).toVar(), p0 = middle.sub(1).mul(u.pixel).toVar(), p3 = middle.add(2).mul(u.pixel).toVar(), p12 = middle.add(w2.div(w12)).mul(u.pixel).toVar();
      const a = w0.toVar(), b = w3.toVar();
      const look = (x: Float, y: Float, w: Float) => vec4(this.before.sample(vec2(x, y)).rgb, 1).mul(w);
      const read = look(p12.x, p12.y, w12.x.mul(w12.y) as Float).add(look(p12.x, p0.y, w12.x.mul(a.y) as Float)).add(look(p12.x, p3.y, w12.x.mul(b.y) as Float))
        .add(look(p0.x, p12.y, a.x.mul(w12.y) as Float)).add(look(p3.x, p12.y, b.x.mul(w12.y) as Float)).toVar();
      const past = split(pack(max(read.rgb.div(read.w), 0) as unknown as Vec3) as unknown as Vec3).toVar();

      // Let go of what the pixels around no longer show
      const spread = sqrt(max(square.sub(mean.mul(mean)), 0)).mul(1.15).add(0.0015);
      const floor3 = max(mean.sub(spread), low), top3 = min(mean.add(spread), high);
      const centre = floor3.add(top3).mul(0.5).toVar(), half = top3.sub(floor3).mul(0.5).add(1e-4);
      const out = past.sub(centre).toVar(), over = abs(out.div(half)).toVar(), most = max(max(over.x, over.y), over.z).toVar();
      const held = centre.add(out.div(max(most, 1)));
      const kept = mix(held, past, u.still);
      // Fast things blur while they cross the picture, so more of the new picture is right for them
      const speed = length(moved.div(u.pixel));
      const fresh = clamp(u.fresh.add(smoothstep(4, 40, speed).mul(0.12).mul(u.still.oneMinus())), 0, 1);
      const share = inside.select(fresh, float(1));
      return vec4(max(unpack(join(mix(kept, now, share) as unknown as Vec3) as unknown as Vec3), 0), 1);
    })();
  }
}
