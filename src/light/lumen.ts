import * as THREE from 'three/webgpu';
import { dot, exp, float, Fn, If, length, max, sin, smoothstep, vec3 } from 'three/tsl';
import { swatch } from '../rendering/looks';
import { AIR } from './worldField';
import { shared } from './shared';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** A place where Lumen-Moss grows thick, in the metres of its site: x, y, z, how far it spreads, and how much light it gives. */
export type Seat = readonly [x: number, y: number, z: number, reach: number, light: number];
/** One hollow full of it. matrix: from its own metres to the world. */
export interface Grove { matrix: THREE.Matrix4; seats: readonly Seat[]; /** How strongly all of it shines. */ power: number }

const MOST = 6;
/** The nearest grove shines when it is closer than this. */
const NEAR = 160;
/** Seconds for one breath. */
const BREATH = 7;
/** The swatch as a source of light. On a print light turns paler than the thing that gives it, so it starts out purer. */
const COLOUR = new THREE.Color(swatch('biolum_turquoise'));
COLOUR.r *= 0.3;

/**
 * Lumen-Moss: pale moss in the sun, turquoise light in the shade. The materials of rock and moss ask where it grows, and every lit thing nearby receives its light.
 * It breathes slowly, brightens where the player touches it, and grows stronger as the day darkens.
 */
class Lumen {
  /** World place and reach. */
  private readonly seats = Array.from({ length: MOST }, () => shared(new THREE.Vector4(0, -1e4, 0, 1)));
  private readonly lights = Array.from({ length: MOST }, () => shared(0));
  /** The eye opens by two stops from a clear day to a dark storm. The moss gives up less than that of its light, so it still gains on the day as it darkens. */
  private readonly strength = shared(1);
  /** Height of the ground that the grove stands on. */
  private readonly floor = shared(-1e4);
  /** Radiance that the eye, as open as it is now, brings to the middle of the print. Set by surroundings.ts. */
  middle: () => Float = () => float(1);
  /** Without a grove nearby the shaders skip it all. */
  private readonly on = shared(0);
  /** Where it was touched last. It follows a little behind, so that steps leave light. */
  private readonly touched = shared(new THREE.Vector3(0, -1e4, 0));
  private readonly time = shared(0);
  private groves: readonly Grove[] = [];
  private grove?: Grove | undefined;

  grow(groves: readonly Grove[]): void {
    this.groves = groves;
  }

  /** sun: brightness of the sunlight, about 3 on a clear day. */
  update(eye: THREE.Vector3, time: number, sun: number): void {
    const dt = THREE.MathUtils.clamp(time - this.time.value, 0, 0.25), at = AIR.dripping.value;
    this.time.value = time;
    this.strength.value = THREE.MathUtils.lerp(0.4, 1, THREE.MathUtils.smoothstep(sun, 0.2, 2.5)) * (this.grove?.power ?? 1);
    v.set(at.x, at.y, at.z);
    if (v.distanceTo(this.touched.value) > 6) this.touched.value.copy(v);
    else this.touched.value.lerp(v, 1 - Math.exp(-dt / 0.6));
    const far = (g: Grove) => v.setFromMatrixPosition(g.matrix).distanceTo(eye);
    const nearest = this.groves.filter((g) => far(g) < NEAR).sort((a, b) => far(a) - far(b))[0];
    this.on.value = nearest ? 1 : 0;
    if (!nearest || nearest === this.grove) return;
    this.grove = nearest;
    this.floor.value = v.setFromMatrixPosition(nearest.matrix).y;
    this.seats.forEach((u, i) => {
      const [x, y, z, reach, light] = nearest.seats[i] ?? [0, 0, 0, 1, 0];
      v.set(x, y, z).applyMatrix4(nearest.matrix);
      u.value.set(v.x, v.y, v.z, reach);
      this.lights[i]!.value = light;
    });
  }

  /** A wave of light that wanders through the moss, about 1. */
  private breath(p: Vec3): Float {
    const slow = this.time.mul((2 * Math.PI) / BREATH), here = p.x.mul(0.31).add(p.y.mul(0.43)).add(p.z.mul(0.27));
    return sin(slow.sub(here)).mul(0.2).add(sin(slow.mul(0.43).add(here.mul(2.3))).mul(0.12)).add(1) as Float;
  }

  /** How thick it grows and how strongly it glows at p, 0 to about 2, before cracks and shade have their say. */
  field(p: Vec3): Float {
    return Fn(() => {
      const out = float(0).toVar();
      If(this.on.greaterThan(0), () => {
        for (const [i, seat] of this.seats.entries()) {
          const off = p.sub(seat.xyz).div(seat.w);
          out.addAssign(exp(dot(off, off).negate()).mul(this.lights[i]!.min(1)));
        }
        const away = p.sub(this.touched);
        const touch = exp(dot(away, away).div(-1.7)).mul(1.6).add(1);
        out.assign(out.min(1.2).mul(this.breath(p)).mul(touch).mul(this.strength));
      });
      return out;
    })() as unknown as Float;
  }

  /** 1 at the foot of its walls, 0 from two metres up. */
  foot(p: Vec3): Float {
    return smoothstep(2, 0.1, p.y.sub(this.floor)) as Float;
  }

  /** The light that so much of it gives off, as the eye sees it: however much there is, it never burns out to white. */
  shown(much: Float): Vec3 {
    return Fn(() => {
      const most = this.middle().mul(3.2).toVar();
      return this.colour.mul(much.div(much.div(most).add(1)));
    })() as unknown as Vec3;
  }

  /** What arrives from it at a surface at p facing n. */
  light(p: Vec3, n: Vec3): Vec3 {
    return Fn(() => {
      const out = float(0).toVar();
      If(this.on.greaterThan(0), () => {
        for (const [i, seat] of this.seats.entries()) {
          // A seat is a patch of glowing wall and not a point, so its light wraps round things and never gets hot
          const way = seat.xyz.sub(p).toVar(), size = seat.w.mul(0.6), far = max(length(way), 0.01);
          out.addAssign(this.lights[i]!.mul(dot(n, way).div(far).mul(0.6).add(0.4).max(0)).div(way.dot(way).add(size.mul(size))));
        }
        out.mulAssign(this.breath(p).mul(this.strength));
      });
      return vec3(COLOUR.r, COLOUR.g, COLOUR.b).mul(out);
    })() as unknown as Vec3;
  }

  readonly colour = vec3(COLOUR.r, COLOUR.g, COLOUR.b) as unknown as Vec3;
}

const v = new THREE.Vector3();
export const LUMEN = new Lumen();
