import * as THREE from 'three/webgpu';
import {
  abs, dot, float, Fn, exp, floor, getScreenPosition, getViewPosition, interleavedGradientNoise, length, Loop, max, min, mix, normalize, pow,
  screenCoordinate, smoothstep, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Quality } from '../core/settings';
import type { Atmosphere } from './atmosphere';
import { Clouds, type CloudField } from './clouds';
import { SUN } from './sun';

/** Draws the finished picture: the scene, the clouds in front of and behind things, sunbeams, and then what a camera does: glare, contrast, film. */
export class Picture {
  private readonly scene = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private readonly clouds: Clouds;
  /** Scene and clouds together, still in the full range of real light. */
  private readonly whole = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly beams = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly wholeQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly beamQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly pipeline: THREE.RenderPipeline;
  private readonly size = new THREE.Vector2();
  private readonly u = { unproject: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()), project: uniform(new THREE.Matrix4()), small: uniform(new THREE.Vector2(1, 1)), sun: uniform(new THREE.Vector3()) };

  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly atmosphere: Atmosphere, field: CloudField) {
    const depth = this.scene.depthTexture = new THREE.DepthTexture(1, 1);
    this.clouds = new Clouds(field, depth);
    (this.beamQuad.material as THREE.NodeMaterial).fragmentNode = this.beamNode(texture(depth));
    (this.wholeQuad.material as THREE.NodeMaterial).fragmentNode = this.compose(texture(this.scene.texture), texture(depth));
    this.pipeline = new THREE.RenderPipeline(renderer, this.develop(texture(this.whole.texture)));
  }

  setQuality(quality: Quality): void {
    this.clouds.setQuality(quality);
  }

  /** Call when the camera jumps. */
  restart(): void {
    this.clouds.restart();
  }

  /** settle repeats the clouds on a frozen scene, so that still pictures are as clean as a running game. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, settle = 1): void {
    const { renderer, u } = this;
    const { x, y } = renderer.getDrawingBufferSize(this.size);
    if (this.scene.width !== x || this.scene.height !== y) {
      this.scene.setSize(x, y);
      this.whole.setSize(x, y);
      this.beams.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
    }
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    for (let i = 0; i < settle; i++) this.clouds.render(renderer, camera, x, y);
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.toWorld.value.copy(camera.matrixWorld);
    u.small.value.set(this.clouds.width, this.clouds.height);
    u.sun.value.copy(SUN.direction.value).transformDirection(camera.matrixWorldInverse);
    u.project.value.copy(camera.projectionMatrix);
    renderer.setRenderTarget(this.beams);
    this.beamQuad.render(renderer);
    renderer.setRenderTarget(this.whole);
    this.wholeQuad.render(renderer);
    renderer.setRenderTarget(null);
    this.pipeline.render();
  }

  /** Light streaming past clouds and cliffs: how much open sky lies between each pixel and the sun. */
  private beamNode(depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const STEPS = 26;
    return Fn(() => {
      const here = uv();
      const facing = smoothstep(0.05, 0.45, u.sun.z.negate());
      const sun = getScreenPosition(u.sun.mul(100), u.project);
      const reach = sun.sub(here).toVar();
      reach.mulAssign(min(float(0.75).div(max(length(reach), 1e-3)), 1));
      const start = interleavedGradientNoise(screenCoordinate.xy);
      const light = float(0).toVar();
      Loop(STEPS, ({ i }) => {
        const share = float(i).add(start).div(STEPS);
        const place = here.add(reach.mul(share));
        const open = smoothstep(9000, 12000, length(getViewPosition(place, depth.sample(place).r, u.unproject)));
        light.addAssign(open.mul(this.clouds.picture.sample(place).w).mul(share.oneMinus()));
      });
      return vec4(light.mul(2 / STEPS).mul(facing), 0, 0, 1);
    })();
  }

  /** What a film camera makes of the light. */
  private develop(whole: THREE.TextureNode): THREE.Node {
    const glare = bloom(whole, 0.09, 0.7, 1.4);
    const light = vec3(whole.rgb.add(glare.rgb));
    const grey = dot(light, vec3(0.2126, 0.7152, 0.0722));
    // Deeper shadows and a little more colour, with cool darks and warm brights, as on the plates
    const firm = light.mul(float(pow(max(grey, 1e-4).div(0.18), 0.2))).mul(0.8);
    const rich = max(mix(vec3(1, 1, 1).mul(dot(firm, vec3(0.2126, 0.7152, 0.0722))), firm, 1.1), 0);
    const tint = mix(vec3(0.94, 1.0, 1.08), vec3(1.03, 1.0, 0.95), smoothstep(0.02, 0.5, grey) as THREE.Node<'float'>);
    const corner = length(uv().sub(0.5).mul(vec2(1, 0.8)));
    return vec4(rich.mul(tint).mul(smoothstep(0.95, 0.3, corner).mul(0.28).add(0.72)), 1);
  }

  private compose(seen: THREE.TextureNode, depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const colours = this.atmosphere.colours;
    return Fn(() => {
      const here = uv();
      const reach = (place: THREE.Node<'vec2'>) => length(getViewPosition(place, depth.sample(place).r, u.unproject));
      const view = getViewPosition(here, depth.sample(here).r, u.unproject).toVar();
      const far = length(view).toVar();
      const way = normalize(u.toWorld.mul(vec4(view, 0)).xyz);

      // Of the four nearest cloud pixels, trust those that ended at the same distance as this one, so edges of rock stay clean
      const cell = here.mul(u.small).sub(0.5);
      const corner = floor(cell).toVar(), share = cell.sub(corner);
      const sum = vec4(0).toVar(), weights = float(0).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const place = corner.add(vec2(x + 0.5, y + 0.5)).div(u.small).toVar();
        const near = (x ? share.x : share.x.oneMinus()).mul(y ? share.y : share.y.oneMinus());
        const weight = near.add(0.02).div(abs(reach(place).sub(far)).div(far).mul(40).add(1)).toVar();
        sum.addAssign(this.clouds.picture.sample(place).mul(weight));
        weights.addAssign(weight);
      }
      const cloud = sum.div(weights).toVar();
      const shade = vec3(0.38, 0.45, 0.56).mul(colours.zenith as unknown as THREE.Node<'vec3'>);
      const white = SUN.colour.mul(cloud.x).mul(1.0).add(shade.mul(cloud.y));
      // Far clouds fade into the haze like everything else
      const haze = exp(cloud.z.mul(colours.fogDensity).negate()).oneMinus();
      const lit = mix(white, colours.haze(way).mul(cloud.w.oneMinus()), max(haze, smoothstep(8000, 11000, cloud.z)));
      const beams = float(0).toVar();
      for (const [x, y] of [[0, 0], [2, 1], [-1, 2], [-2, -1], [1, -2]] as const) {
        beams.addAssign(texture(this.beams.texture).sample(here.add(vec2(x, y).div(u.small))).x.mul(0.2));
      }
      const streaming = SUN.colour.mul(beams).mul(pow(max(dot(way, SUN.direction), 0), 4)).mul(0.085).mul(smoothstep(20, 1500, far));
      return vec4(seen.sample(here).rgb.mul(cloud.w).add(lit).add(streaming), 1);
    })();
  }
}
