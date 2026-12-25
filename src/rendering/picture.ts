import * as THREE from 'three/webgpu';
import {
  abs, clamp, dot, exp, float, Fn, floor, getScreenPosition, getViewPosition, length, Loop, max, min, mix, normalize, pow,
  smoothstep, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { Quality } from '../core/settings';
import { bySlices } from '../core/slices';
import type { Atmosphere } from './atmosphere';
import { fireHalo, fireOn } from '../light/fires';
import { evenNoise } from './blueNoise';
import { Clouds, type CloudField } from './clouds';
import { Develop } from './develop';
import { NearLight } from './nearLight';
import { setMirror } from './sea';
import { Steady, type Followed } from './steady';
import { SUN } from './sun';
import { FILM } from '../world/thrift';

type DrawOne = Parameters<THREE.WebGPURenderer['setRenderObjectFunction']>[0] & {};

/** Draws the finished picture: the scene, the clouds in front of and behind things, sunbeams, and then what a camera does: glare, contrast, film. */
export class Picture {
  private readonly scene = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly clouds: Clouds;
  private readonly near: NearLight;
  /** Solid things and clouds together, still in the full range of real light. */
  private readonly whole = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly beams = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly wholeQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly beamQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly film: Develop;
  private readonly steady: Steady;
  /** What the camera follows. Smoothing over time needs to know what moves along with the view. */
  hero?: Followed;
  private readonly size = new THREE.Vector2();
  private readonly u = { unproject: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()), project: uniform(new THREE.Matrix4()), small: uniform(new THREE.Vector2(1, 1)), half: uniform(new THREE.Vector2(1, 1)), eye: uniform(new THREE.Vector3()), sun: uniform(new THREE.Vector3()) };

  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly atmosphere: Atmosphere, field: CloudField) {
    const depth = this.scene.depthTexture = new THREE.DepthTexture(1, 1);
    this.clouds = new Clouds(field, depth);
    this.near = new NearLight(this.scene.texture, depth);
    (this.beamQuad.material as THREE.NodeMaterial).fragmentNode = this.beamNode(texture(depth));
    (this.wholeQuad.material as THREE.NodeMaterial).fragmentNode = this.compose(texture(this.scene.texture), texture(depth));
    this.film = new Develop(renderer, atmosphere.light);
    this.steady = new Steady(this.scene.texture, depth, this.clouds.picture, this.film.exposure);
    this.film.show(this.steady.picture);
  }

  setQuality(quality: Quality): void {
    this.clouds.setQuality(quality);
    this.near.setQuality(quality);
    setMirror(quality);
  }

  /** Call when the camera jumps. */
  restart(): void {
    FILM.cut = true;
    this.clouds.restart();
    this.near.restart();
    this.steady.restart();
    this.film.restart();
  }

  /** Build the shaders for everything that shows, before the first picture. */
  async compile(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<void> {
    const { renderer } = this;
    renderer.setRenderTarget(this.scene);
    const made = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    await made;
  }

  /**
   * Make new things ready to be drawn, a little per picture, while the game goes on: first their pictures, then their shaders. One of each kind will
   * do. three.js builds a shader for the very target that it draws into, so this must be the one that the scene is drawn into.
   */
  async prepare(things: THREE.Object3D, scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<void> {
    const { renderer } = this, kinds = new Map<string, THREE.Mesh>(), pictures = new Set<THREE.Texture>();
    things.traverse((node) => {
      const { geometry, material } = node as THREE.Mesh;
      if (!geometry) return;
      for (const m of Array.isArray(material) ? material : [material]) {
        const kind = [m.uuid, node.type, node.layers.mask, node.receiveShadow, ...Object.keys(geometry.attributes)].join();
        if (!kinds.has(kind)) kinds.set(kind, node as THREE.Mesh);
        for (const value of Object.values(m)) if ((value as THREE.Texture | undefined)?.isTexture) pictures.add(value as THREE.Texture);
      }
    });
    await bySlices((function* () { for (const picture of pictures) yield renderer.initTexture(picture); })());
    for (const node of kinds.values()) {
      const { visible, frustumCulled } = node, before = renderer.getRenderTarget();
      node.visible = true;
      node.frustumCulled = false;
      renderer.setRenderTarget(this.scene);
      // It takes note of what there is to do at once, and rests between shaders by itself
      const made = renderer.compileAsync(node, camera, scene);
      renderer.setRenderTarget(before);
      Object.assign(node, { visible, frustumCulled });
      await made;
    }
  }

  /** settle draws a frozen scene so many times over, so that still pictures are as clean as a running game. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number, settle = 1): void {
    const { renderer } = this;
    const { x, y } = renderer.getDrawingBufferSize(this.size);
    if (this.scene.width !== x || this.scene.height !== y) {
      this.scene.setSize(x, y);
      this.whole.setSize(x, y);
      this.beams.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
      this.film.setSize(x, y);
      this.steady.setSize(x, y);
    }
    const { render } = renderer.info;
    for (let i = 0; i < settle; i++) {
      const { drawCalls, triangles } = render;
      this.atmosphere.shadowsMove = i === 0;
      this.steady.aim(camera, x, y);
      this.light(scene, camera, x, y);
      this.steady.render(renderer, camera, settle > 1, this.hero);
      if (i) Object.assign(render, { drawCalls, triangles }); // repeats are not part of what a picture costs
    }
    this.atmosphere.shadowsMove = true;
    this.film.key.value = this.atmosphere.mood.key;
    this.film.render(dt);
  }

  /** Rock, sea and sky, near light, clouds and beams, laid together in the full range of real light, and last whatever hangs in the air. */
  private light(scene: THREE.Scene, camera: THREE.PerspectiveCamera, x: number, y: number): void {
    const { renderer, u } = this;
    renderer.setRenderTarget(this.scene);
    renderer.setRenderObjectFunction(this.solid);
    renderer.render(scene, camera);
    renderer.setRenderObjectFunction(null);
    renderer.setRenderTarget(null);
    this.clouds.render(renderer, camera, x, y);
    this.near.render(renderer, camera, x, y);
    u.half.value.copy(this.near.pixel);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.toWorld.value.copy(camera.matrixWorld);
    u.small.value.set(this.clouds.width, this.clouds.height);
    u.sun.value.copy(SUN.direction.value).transformDirection(camera.matrixWorldInverse);
    u.project.value.copy(camera.projectionMatrix);
    renderer.setRenderTarget(this.beams);
    this.beamQuad.render(renderer);
    renderer.setRenderTarget(this.whole);
    this.wholeQuad.render(renderer);
    // Back to where the depth of all solid things still is
    renderer.copyTextureToTexture(this.whole.texture, this.scene.texture);
    renderer.setRenderTarget(this.scene);
    renderer.setRenderObjectFunction(this.airborne);
    const { shadowsMove } = this.atmosphere;
    // Nothing has moved since the first pass
    this.atmosphere.shadowsMove = renderer.autoClear = renderer.opaque = scene.matrixWorldAutoUpdate = false;
    renderer.render(scene, camera);
    renderer.autoClear = renderer.opaque = scene.matrixWorldAutoUpdate = true;
    this.atmosphere.shadowsMove = shadowsMove;
    renderer.setRenderObjectFunction(null);
    renderer.setRenderTarget(null);
  }

  // Which things a pass draws. Fire, smoke, spray and rain (behind.ts) leave no depth, so the clouds could not know that they hang in front
  private readonly solid: DrawOne = (object, scene, camera, geometry, material, ...rest) => {
    if (!material.userData.air) this.renderer.renderObject(object, scene, camera, geometry, material, ...rest);
  };
  private readonly airborne: DrawOne = (object, scene, camera, geometry, material, ...rest) => {
    if (material.userData.air) this.renderer.renderObject(object, scene, camera, geometry, material, ...rest);
  };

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
      const start = evenNoise(float(0) as never);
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

  private compose(seen: THREE.TextureNode, depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const { light } = this.atmosphere;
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
        const end = this.clouds.ends.sample(place).r.toVar(), read = this.clouds.picture.sample(place).toVar();
        const weight = near.add(0.02).div(abs(end.sub(min(far, 60000))).div(far).mul(40).add(1)).toVar();
        // That ray went on past the edge of this rock or wing, so only a share of what it found hangs in front of it: in the middle of a cloud that
        // grows with every metre, while a cloud further off lies either before or behind. The far end of the sea is no rock
        const ahead = far.div(max(read.z, 1)), beyond = smoothstep(1.03, 1.2, end.div(far)).mul(far.lessThan(6500).select(1, 0));
        const before = mix(exp(pow(min(ahead, 4), 3).negate()).oneMinus(), smoothstep(0.88, 1.2, ahead), smoothstep(60, 400, read.z));
        const kept = mix(float(1), before, beyond).toVar();
        sum.addAssign(vec4(read.xy.mul(kept), mix(far, min(read.z, far), kept), read.w.oneMinus().mul(kept).oneMinus()).mul(weight));
        weights.addAssign(weight);
      }
      const cloud = sum.div(weights).toVar();
      const cloudAt = u.eye.add(way.mul(cloud.z)).toVar() as unknown as THREE.Node<'vec3'>;
      const white = SUN.colour.mul(cloud.x).add((light.cloudHollow as unknown as THREE.Node<'vec3'>).mul(cloud.y).mul(1.05)).toVar();
      // Far clouds fade into the haze like everything else
      const haze = light.mistShare(u.eye as unknown as THREE.Node<'vec3'>, cloudAt);
      // Whatever burns near a cloud lights it up from there
      white.addAssign(fireOn(cloudAt).mul(0.24).mul(cloud.y));
      const halo = fireHalo(u.eye as unknown as THREE.Node<'vec3'>, way as THREE.Node<'vec3'>, min(far, cloud.w.greaterThan(0.5).select(far, cloud.z)) as THREE.Node<'float'>).mul(light.mist.mul(5).add(0.0006)).mul(3.2);
      const lit = mix(white, light.haze(way as THREE.Node<'vec3'>).mul(cloud.w.oneMinus()), max(haze, exp(cloud.z.div(-34000)).oneMinus().mul(smoothstep(5000, 14000, cloud.z)).mul(smoothstep(0.14, 0.03, way.y))));
      const beams = float(0).toVar();
      for (const [x, y] of [[0, 0], [2, 1], [-1, 2], [-2, -1], [1, -2]] as const) {
        beams.addAssign(texture(this.beams.texture).sample(here.add(vec2(x, y).div(u.small))).x.mul(0.2));
      }
      const streaming = SUN.colour.mul(beams).mul(pow(max(dot(way, SUN.direction), 0), 4)).mul(0.085).mul(smoothstep(20, 1500, far));

      // What near things do to each other's light, taken from the half-size pixels that lie on the same surface
      const bounce = vec4(0).toVar(), contact = float(0).toVar(), total = float(1e-4).toVar();
      const halfCell = here.div(u.half).sub(0.5), halfCorner = floor(halfCell).toVar(), halfShare = halfCell.sub(halfCorner);
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const place = halfCorner.add(vec2(x + 0.5, y + 0.5)).mul(u.half).toVar();
        const part = (x ? halfShare.x : halfShare.x.oneMinus()).mul(y ? halfShare.y : halfShare.y.oneMinus());
        const weight = part.add(0.02).div(abs(reach(place).sub(far)).div(far).mul(120).add(1)).toVar();
        bounce.addAssign(this.near.bounce.sample(place).mul(weight));
        contact.addAssign(this.near.contact.sample(place).x.mul(weight));
        total.addAssign(weight);
      }
      bounce.divAssign(total);
      contact.divAssign(total);
      const LUMA = vec3(0.2126, 0.7152, 0.0722);
      const raw = seen.sample(here).toVar(), solid = far.lessThan(5000);
      const p = u.eye.add(way.mul(far)) as THREE.Node<'vec3'>;
      const misty = light.mistShare(u.eye as unknown as THREE.Node<'vec3'>, p).toVar(), mist = light.haze(way as THREE.Node<'vec3'>).mul(misty).toVar();
      const own = max(raw.rgb.sub(mist), 0).toVar(), level = max(dot(own, LUMA), 1e-4).toVar();
      const sunny = clamp(raw.a.div(level), 0, 1).toVar();
      const hue = min(own.div(level), 3).toVar();
      // Light that enters a crease bounces about in it and comes out coloured, so creases are never plain grey
      const open = pow(vec3(bounce.a), mix(vec3(1.35), hue.mul(0.5).add(0.35).oneMinus().mul(1.1).add(1), 0.6)).toVar();
      const relit = own.mul(mix(open, vec3(contact), sunny)).add(bounce.rgb.mul(hue).mul(0.16)).add(min(mist, raw.rgb));
      // The sea says by its alpha that creases and contact shadows belong to the ground below it
      const near = solid.and(raw.a.greaterThanEqual(0)).select(relit, raw.rgb);
      return vec4(max(near.mul(cloud.w).add(lit), 0).add(streaming).add(halo), 1);
    })();
  }
}
