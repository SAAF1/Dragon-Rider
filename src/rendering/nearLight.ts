import * as THREE from 'three/webgpu';
import {
  abs, acos, clamp, cos, cross, dot, float, Fn, fract, getScreenPosition, getViewPosition, If, interleavedGradientNoise, length, Loop, max, min, mix, normalize, outputStruct,
  screenCoordinate, sin, smoothstep, struct, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { Quality } from '../core/settings';
import { SUN } from './sun';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

/** Both results of a pass. */
const Pair = struct({ bounce: 'vec4', contact: 'float' });
const bothOut = (pair: unknown): THREE.Node => {
  const { get } = pair as { get(name: string): THREE.Node<'vec4'> };
  const part = (name: string) => get.call(pair, name);
  return outputStruct(part('bounce'), vec4(part('contact') as unknown as THREE.Node<'float'>, 0, 0, 1)) as unknown as THREE.Node;
};

/** How far things reach each other, as a share of their distance from the eye: so a claw and a cliff both get their creases. */
const REACH = 0.13;
const SHADOW_REACH = 0.075;
/** Depth of the things that cast these shadows, on the same scale. */
const THICKNESS = 0.035;
export const NEAR_DETAIL: Record<Quality, { slices: number; steps: number }> = {
  performance: { slices: 1, steps: 5 }, balanced: { slices: 2, steps: 6 }, cinematic: { slices: 3, steps: 8 },
};

/**
 * The light that near things take from and give to each other: creases darken, shadows start where things touch, and a sunlit surface colours
 * its neighbour. Read from the picture itself at half its size, then steadied over several frames.
 */
export class NearLight {
  /** RGB: light thrown over from neighbours. A: share of the surroundings that is not hidden by them. */
  readonly bounce: THREE.TextureNode;
  /** Share of the sun that is not hidden by something close by. */
  readonly contact: THREE.TextureNode;
  private readonly u = {
    unproject: uniform(new THREE.Matrix4()), project: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()), eye: uniform(new THREE.Vector3()),
    lastView: uniform(new THREE.Matrix4()), lastProjection: uniform(new THREE.Matrix4()),
    sun: uniform(new THREE.Vector3()), pixel: uniform(new THREE.Vector2()), lens: uniform(new THREE.Vector2()), frame: uniform(0), keep: uniform(0), slices: uniform(2, 'int'), steps: uniform(6, 'int'),
  };
  private readonly target = () => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, count: 2 });
  private readonly fresh = this.target();
  private mixed = this.target();
  private past = this.target();
  private readonly pastBounce = texture(this.past.textures[0]!);
  private readonly pastContact = texture(this.past.textures[1]!);
  private readonly gather = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly steady = new THREE.QuadMesh(new THREE.NodeMaterial());
  private started = false;

  constructor(scene: THREE.Texture, depth: THREE.DepthTexture) {
    this.bounce = texture(this.mixed.textures[0]!);
    this.contact = texture(this.mixed.textures[1]!);
    (this.gather.material as THREE.NodeMaterial).fragmentNode = this.gatherNode(texture(scene), texture(depth));
    (this.steady.material as THREE.NodeMaterial).fragmentNode = this.steadyNode(texture(depth));
  }

  setQuality(quality: Quality): void {
    this.u.slices.value = NEAR_DETAIL[quality].slices;
    this.u.steps.value = NEAR_DETAIL[quality].steps;
  }

  restart(): void {
    this.started = false;
  }

  get pixel(): THREE.Vector2 {
    return this.u.pixel.value;
  }

  render(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, width: number, height: number): void {
    const { u } = this, w = Math.ceil(width / 2), h = Math.ceil(height / 2);
    if (this.fresh.width !== w || this.fresh.height !== h) {
      for (const target of [this.fresh, this.mixed, this.past]) target.setSize(w, h);
      this.started = false;
    }
    u.pixel.value.set(1 / w, 1 / h);
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.project.value.copy(camera.projectionMatrix);
    u.lens.value.set(camera.projectionMatrix.elements[0]!, camera.projectionMatrix.elements[5]!);
    u.toWorld.value.copy(camera.matrixWorld);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.sun.value.copy(SUN.direction.value).transformDirection(camera.matrixWorldInverse);
    u.frame.value = (u.frame.value + 1) % 64;
    u.keep.value = this.started ? 0.88 : 0;
    [this.mixed, this.past] = [this.past, this.mixed];
    this.pastBounce.value = this.past.textures[0]!;
    this.pastContact.value = this.past.textures[1]!;
    this.bounce.value = this.mixed.textures[0]!;
    this.contact.value = this.mixed.textures[1]!;
    renderer.setRenderTarget(this.fresh);
    this.gather.render(renderer);
    renderer.setRenderTarget(this.mixed);
    this.steady.render(renderer);
    renderer.setRenderTarget(null);
    u.lastView.value.copy(camera.matrixWorldInverse);
    u.lastProjection.value.copy(camera.projectionMatrix);
    this.started = true;
  }

  private gatherNode(scene: THREE.TextureNode, depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const at = (place: Vec2) => getViewPosition(place, depth.sample(place).r, u.unproject) as Vec3;
    return bothOut(Fn(() => {
      const here = uv();
      const p = at(here).toVar(), far = length(p).toVar();
      const light = vec3(0).toVar(), open = float(1).toVar(), contact = float(1).toVar();
      If(far.lessThan(5000), () => {
        // Which way the surface faces, from whichever neighbours lie on the same surface
        const pick = (step: Vec2) => {
          const a = at(here.add(step)).sub(p).toVar(), b = p.sub(at(here.sub(step))).toVar();
          return abs(a.z).lessThan(abs(b.z)).select(a, b);
        };
        const n = normalize(cross(pick(vec2(u.pixel.x, 0)), pick(vec2(0, u.pixel.y)))).toVar();
        n.assign(dot(n, p).greaterThan(0).select(n.negate(), n));
        p.addAssign(n.mul(far.mul(0.0006)));
        const eye = p.div(far).negate().toVar();
        const noise = fract(interleavedGradientNoise(screenCoordinate.xy).add(u.frame.mul(0.6180339))).toVar();
        const other = fract(interleavedGradientNoise(screenCoordinate.yx.add(31)).add(u.frame.mul(0.7548777))).toVar();

        const reach = far.mul(REACH).toVar();
        const wide = u.lens.mul(REACH * 0.5).mul(far).div(p.z.negate()).toVar(); // the same reach on the screen
        const seen = float(0).toVar();
        Loop(u.slices, ({ i }) => {
          const turn = float(i).add(noise).div(float(u.slices)).mul(Math.PI).toVar();
          const way = vec2(cos(turn), sin(turn)).toVar();
          // The surface's own horizon in this slice
          const along = vec3(way, 0);
          const flat = along.sub(eye.mul(dot(along, eye))).toVar();
          const axis = normalize(cross(flat, eye)).toVar();
          const inPlane = n.sub(axis.mul(dot(n, axis))).toVar(), size = max(length(inPlane), 1e-3).toVar();
          const lean = clamp(dot(inPlane, eye).div(size), -1, 1);
          const tilt = acos(lean).mul(dot(flat, inPlane).lessThan(0).select(-1, 1)).toVar();
          for (const side of [-1, 1] as const) {
            const limit = cos(tilt.add((side * Math.PI) / 2)).toVar(), horizon = limit.toVar();
            Loop(u.steps, ({ i: k }) => {
              const out = float(k).add(other).div(float(u.steps)).toVar();
              const place = here.add(way.mul(vec2(1, -1)).mul(side).mul(wide).mul(out.mul(out).add(0.012))).toVar();
              If(place.x.greaterThan(0).and(place.x.lessThan(1)).and(place.y.greaterThan(0)).and(place.y.lessThan(1)), () => {
                const to = at(place).sub(p).toVar(), gap = max(length(to), 1e-4).toVar();
                const up = dot(to, eye).div(gap), near = smoothstep(reach.mul(1.6), reach.mul(0.35), gap);
                const raised = mix(limit, up, near).toVar();
                If(raised.greaterThan(horizon), () => {
                  const facing = max(dot(to.div(gap), n), 0);
                  light.addAssign(min(scene.sample(place).rgb, vec3(6)).mul(facing).mul(raised.sub(horizon)).mul(size));
                  horizon.assign(raised);
                });
              });
            });
            // Share of this side that stays open, weighted as a matt surface feels it
            const h = acos(clamp(horizon, -1, 1)).mul(side).toVar();
            seen.addAssign(size.mul(0.25).mul(cos(tilt).add(h.mul(2).mul(sin(tilt))).sub(cos(h.mul(2).sub(tilt)))));
          }
        });
        open.assign(clamp(seen.div(float(u.slices)), 0, 1).mul(0.87).add(0.13));
        light.divAssign(float(u.slices));

        // Towards the sun: is something close by in the way?
        If(dot(n, u.sun).greaterThan(-0.05), () => {
          const STEPS = 10, whole = far.mul(SHADOW_REACH);
          Loop(STEPS, ({ i }) => {
            const share = float(i).add(noise).add(0.35).div(STEPS);
            const q = p.add(u.sun.mul(whole).mul(share.mul(share))).toVar();
            const place = getScreenPosition(q, u.project).toVar();
            If(place.x.greaterThan(0).and(place.x.lessThan(1)).and(place.y.greaterThan(0)).and(place.y.lessThan(1)).and(q.z.lessThan(-0.5)), () => {
              const before = at(place).z.sub(q.z).toVar();
              const hit = smoothstep(far.mul(0.0008), far.mul(0.0024), before).mul(smoothstep(far.mul(THICKNESS), far.mul(THICKNESS * 0.5), before));
              contact.assign(min(contact, float(1).sub(hit.mul(smoothstep(1, 0.55, share)))));
            });
          });
        });
      });
      return Pair(vec4(light, open), contact);
    })());
  }

  /** Mix with earlier frames as long as they still fit, which turns grain into smooth shade. */
  private steadyNode(depth: THREE.TextureNode): THREE.Node {
    const { u } = this;
    const bounce = texture(this.fresh.textures[0]!), contact = texture(this.fresh.textures[1]!);
    return bothOut(Fn(() => {
      const here = uv();
      const at = getViewPosition(here, depth.sample(here).r, u.unproject).toVar(), far = length(at).toVar();
      const reach = (place: Vec2) => length(getViewPosition(place, depth.sample(place).r, u.unproject));
      const a = bounce.sample(here).toVar(), b = contact.sample(here).x.toVar();
      const lowA = a.toVar(), highA = a.toVar(), sumA = a.toVar(), lowB = b.toVar(), highB = b.toVar(), sumB = b.toVar(), count = float(1).toVar();
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          if (!x && !y) continue;
          const place = here.add(u.pixel.mul(vec2(x, y))).toVar();
          const p = bounce.sample(place).toVar(), q = contact.sample(place).x.toVar();
          const alike = float(1).div(abs(reach(place).sub(far)).div(far).mul(90).add(1)).toVar();
          lowA.assign(min(lowA, p)); highA.assign(max(highA, p)); lowB.assign(min(lowB, q)); highB.assign(max(highB, q));
          sumA.addAssign(p.mul(alike)); sumB.addAssign(q.mul(alike)); count.addAssign(alike);
        }
      }
      const world = u.toWorld.mul(vec4(at, 1)).xyz;
      const before = u.lastView.mul(vec4(world, 1)).toVar();
      const place = getScreenPosition(before.xyz, u.lastProjection).toVar();
      const inside = place.x.greaterThan(0).and(place.x.lessThan(1)).and(place.y.greaterThan(0)).and(place.y.lessThan(1)).and(before.z.lessThan(0));
      const keep = inside.select(u.keep, 0).toVar();
      return Pair(
        mix(sumA.div(count), clamp(this.pastBounce.sample(place), lowA, highA), keep),
        mix(sumB.div(count), clamp(this.pastContact.sample(place).x, lowB, highB), keep),
      );
    })());
  }
}
