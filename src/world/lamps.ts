import * as THREE from 'three/webgpu';
import { shared } from '../light/shared';
import { cameraPosition, cameraViewMatrix, clamp, dot, float, If, instancedBufferAttribute, int, length, Loop, max, mix, normalize, normalWorld, positionWorld, sin, smoothstep, sqrt, uniformArray, uv, vec3, vec4 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { KEY, type Candle } from '../light/key';

type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type Float = THREE.Node<'float'>;

/** Lamps near the player that light everything round them, wet boards included. */
const NEAR = 8;
/** Metres that a lamp's light reaches, and how far off the player's own lamps may be. */
const REACH = 15, FURTHEST = 75;
/** Burning fish oil behind horn. */
const FLAME = new THREE.Color(1, 0.49, 0.165);

export interface Lamp {
  at: THREE.Vector3;
  /** What arrives one metre away. */
  strength: number;
}

/** A flame in a draught, 0.75..1.15. seed tells the lamps apart. */
const flicker = (t: number, seed: number) => 1 - 0.1 * Math.max(0, Math.sin(t * 2.3 + seed * 5.1) * Math.sin(t * 3.7 + seed * 3.3)) + 0.05 * Math.sin(t * 11 + seed * 7) + 0.035 * Math.sin(t * 23.7 + seed * 13);
const flickering = (t: Float, seed: Float) => max(0, sin(t.mul(2.3).add(seed.mul(5.1))).mul(sin(t.mul(3.7).add(seed.mul(3.3))))).mul(-0.1).add(1)
  .add(sin(t.mul(11).add(seed.mul(7))).mul(0.05)).add(sin(t.mul(23.7).add(seed.mul(13))).mul(0.035)) as Float;
const seedOf = (at: THREE.Vector3) => Math.abs(at.x * 0.37 + at.z * 0.61) % 10;

/** Share of a lamp's strength that arrives at a distance. */
const arrives = (far2: Float): Float => {
  const edge = clamp(float(1).sub(far2.mul(far2).div(REACH ** 4)), 0, 1);
  return edge.mul(edge).div(far2.add(0.12)) as Float;
};

/** Every lantern of the world. The nearest few are real lights; the rest only colour the boards they stand on, and all of them glow in the mist. */
class Lamps {
  private readonly all: Lamp[] = [];
  private readonly places = Array.from({ length: NEAR }, () => new THREE.Vector4());
  private readonly near = uniformArray(this.places);
  private readonly count = shared(0);
  /** How far from the eye the real lights end. Up to there the painted pools fade out. */
  private readonly edge = shared(FURTHEST);
  private readonly tint = shared(FLAME.clone());

  add(lamps: readonly Lamp[]): void {
    this.all.push(...lamps);
  }

  /** The lamp nearest to a place, if its light gets there, for painted(). */
  closest(p: THREE.Vector3, reach: number): THREE.Vector4 {
    let best: Lamp | undefined, far = reach;
    for (const lamp of this.all) {
      const d = lamp.at.distanceTo(p);
      if (d < far) [best, far] = [lamp, d];
    }
    return best ? new THREE.Vector4(...best.at.toArray(), best.strength) : new THREE.Vector4(0, -1e4, 0, 0);
  }

  /** The lamps that may throw shadows round a place. */
  candles(p: THREE.Vector3, reach: number): Candle[] {
    return this.all.filter((l) => l.at.distanceTo(p) < reach).map((l) => ({ id: l, at: l.at, arrives: l.strength / (l.at.distanceToSquared(p) + 0.4) }));
  }

  update(eye: THREE.Vector3, time: number): void {
    // By day the wicks are turned down. Light meter: about -3 in the sun and -7.5 in the blue hour
    this.tint.value.copy(FLAME).multiplyScalar(0.16 + 0.84 * THREE.MathUtils.smoothstep(-LIGHT.meter.value, 3.4, 6.6));
    const ranked = this.all.map((lamp) => ({ lamp, far: lamp.at.distanceTo(eye) })).filter((l) => l.far < FURTHEST).sort((a, b) => a.far - b.far);
    // A lamp has faded out by the time that another takes its place
    const edge = this.edge.value = ranked[NEAR]?.far ?? FURTHEST;
    this.count.value = Math.min(ranked.length, NEAR);
    this.places.forEach((place, i) => {
      const l = ranked[i];
      if (l) place.set(l.lamp.at.x, l.lamp.at.y, l.lamp.at.z, l.lamp.strength * flicker(time, seedOf(l.lamp.at)) * (1 - THREE.MathUtils.smoothstep(l.far, edge * 0.72, edge * 0.98)));
      else place.w = 0;
    });
  }

  /** The pool of light round one far lamp, on a surface at p facing n. */
  painted(lamp: Vec4, p: Vec3, n: Vec3): Vec3 {
    const way = lamp.xyz.sub(p).toVar(), far2 = dot(way, way);
    const eye = length(lamp.xyz.sub(cameraPosition));
    const facing = max(dot(n, way).div(sqrt(far2.add(0.01))).mul(0.8).add(0.2), 0);
    return vec3(this.tint as unknown as Vec3).mul(arrives(far2 as Float)).mul(facing).mul(lamp.w).mul(smoothstep(this.edge.mul(0.72), this.edge.mul(0.98), eye)) as Vec3;
  }

  /** What the near lamps give a surface: the strongest with its direction, and the sum of all others. Both in W per m2 on a matt face. */
  gather(p: Vec3, n: Vec3): { main: Vec4; rest: Float } {
    const main = vec4(0, 1, 0, 0).toVar(), rest = float(0).toVar();
    const shade = mix(float(1), KEY.shade, KEY.on.mul(KEY.fire.oneMinus())).toVar();
    If(this.count.greaterThan(0), () => {
      Loop({ start: int(0), end: int(this.count), type: 'int', condition: '<' }, ({ i }) => {
        const lamp = this.near.element(i) as unknown as Vec4;
        const way = lamp.xyz.sub(p).toVar(), far2 = dot(way, way).toVar();
        const keyed = smoothstep(0.3, 0.1, length(lamp.xyz.sub(KEY.at)));
        const strength = arrives(far2 as Float).mul(lamp.w).mul(mix(float(1), shade, keyed)).toVar(), to = way.div(sqrt(far2.add(1e-4))).toVar();
        const wrapped = max(dot(n, to).mul(0.8).add(0.2), 0);
        If(strength.greaterThan(main.w), () => {
          rest.addAssign(main.w.mul(max(dot(n, main.xyz).mul(0.8).add(0.2), 0)));
          main.assign(vec4(to, strength));
        }).Else(() => { rest.addAssign(strength.mul(wrapped)); });
      });
    });
    return { main: main as unknown as Vec4, rest: rest as unknown as Float };
  }

  get colour(): Vec3 {
    return this.tint as unknown as Vec3;
  }

  /** Soft light round every lamp in the mist, one draw call for all. */
  halos(): THREE.Sprite {
    const data = new Float32Array(this.all.length * 4);
    this.all.forEach(({ at, strength }, i) => data.set([at.x, at.y, at.z, strength], i * 4));
    const lamp = instancedBufferAttribute(new THREE.InstancedBufferAttribute(data, 4)) as unknown as Vec4;
    const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const eye = length(lamp.xyz.sub(cameraPosition)) as Float;
    const thick = smoothstep(0, 0.0016, LIGHT.mist as unknown as Float).toVar();
    material.positionNode = lamp.xyz;
    material.scaleNode = thick.mul(3.6).add(1).add(eye.mul(0.014));
    const off = length(uv().sub(0.5)).mul(2);
    // Brightest at the flame and gone at the rim: light thins out with distance from it, and so does what the mist sends on
    const soft = float(1).div(off.mul(off).mul(60).add(1)).mul(float(1).sub(off).max(0).pow(1.5));
    const seed = lamp.x.mul(0.37).add(lamp.z.mul(0.61)).abs().mod(10) as Float;
    const p = lamp.xyz as Vec3;
    material.colorNode = vec4((this.tint as unknown as Vec3).mul(soft).mul(thick.mul(0.075).add(0.02)).mul(lamp.w).mul(flickering(AIR.time as unknown as Float, seed)).mul(LIGHT.mistShare(cameraPosition as unknown as Vec3, p).oneMinus()).mul(smoothstep(0.6, 2.2, eye)), 1);
    const sprite = new THREE.Sprite(material);
    sprite.count = this.all.length;
    sprite.frustumCulled = false;
    return sprite;
  }
}

export const LAMPS = new Lamps();

/** The near lamps as one light in the scene, which every lit material picks up by itself. */
export class LampLight extends THREE.Light {}

type Builder = THREE.NodeBuilder & {
  context: {
    irradiance: { addAssign(n: unknown): void };
    reflectedLight: { indirectDiffuse: { addAssign(n: unknown): void }; indirectSpecular: { addAssign(n: unknown): void } };
    lightingModel: { direct?(input: object, builder: unknown): void };
  };
};

class LampLightNode extends THREE.AnalyticLightNode<LampLight> {
  static get type(): string {
    return 'LampLightNode';
  }

  setup(builder: THREE.NodeBuilder): undefined {
    const { context } = builder as unknown as Builder;
    const { main, rest } = LAMPS.gather(positionWorld, normalWorld);
    context.irradiance.addAssign(LAMPS.colour.mul(rest));
    // Kept apart from the sun, whose share of the picture nearLight.ts wants to know
    const reflectedLight = { directDiffuse: vec3(0).toVar(), directSpecular: vec3(0).toVar() };
    const lightDirection = normalize(cameraViewMatrix.mul(vec4(main.xyz, 0)).xyz).toVar();
    context.lightingModel.direct?.({ lightDirection, lightColor: LAMPS.colour.mul(main.w).toVar(), reflectedLight, lightNode: this }, builder);
    context.reflectedLight.indirectDiffuse.addAssign(reflectedLight.directDiffuse);
    context.reflectedLight.indirectSpecular.addAssign(reflectedLight.directSpecular);
  }
}
(THREE.Light as unknown as { registerNode: (this: unknown, node: unknown) => void }).registerNode.call(LampLight, LampLightNode);
