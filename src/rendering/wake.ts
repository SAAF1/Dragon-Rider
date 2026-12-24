import * as THREE from 'three/webgpu';
import { clamp, dot, exp, float, Fn, If, int, length, Loop, max, min, mix, sin, smoothstep, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import { AIR } from '../light/worldField';

type Vec2 = THREE.Node<'vec2'>;
type Vec4 = THREE.Node<'vec4'>;

/** Places that the water remembers, metres between them, and seconds until it has forgotten one. */
const PLACES = 20, APART = 5;
export const LASTS = 9;

/** The track that a low flight leaves on the sea: churned foam where wings and claws went, and waves that run out from it to both sides. */
export class Wake {
  /** x, z, the time, and how hard the water was struck there. The newest comes first. */
  readonly places = Array.from({ length: PLACES }, () => new THREE.Vector4(0, 0, -1e3, 0));
  private readonly track = uniformArray(this.places, 'vec4');
  /** Middle and half size of the box round all of it. */
  private readonly box = uniform(new THREE.Vector4(0, 0, -1, -1));

  clear(): void {
    for (const p of this.places) p.set(0, 0, -1e3, 0);
    this.box.value.set(0, 0, -1, -1);
  }

  /** The water at a place is stirred, 0 to about 1.5. Call every frame, also with 0, so that a track ends where the dragon rose from it. */
  stir(x: number, z: number, strength: number, time: number): void {
    const { places } = this, head = places[0]!, next = places[1]!;
    if (time < head.z) this.clear();
    if (head.z < 0) for (const p of places) p.set(x, z, time, 0);
    // The newest place travels with the dragon until it is far enough from the one before
    if (Math.hypot(head.x - next.x, head.y - next.y) >= APART) places.unshift(places.pop()!);
    const front = places[0]!;
    front.set(x, z, time, Math.max(strength, front === head ? front.w * 0.9 : 0));
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of places) {
      if (time - p.z > LASTS || p.w < 0.01) continue;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y);
    }
    if (x1 < x0) this.box.value.set(0, 0, -1, -1);
    else this.box.value.set((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2 + 24, (z1 - z0) / 2 + 24);
  }

  /** Slope that it adds to the water in xy, foam in z. */
  readonly at = Fn(([p]: [Vec2]) => {
    const out = vec4(0).toVar(), off = p.sub(this.box.xy).abs();
    If(off.x.lessThan(this.box.z).and(off.y.lessThan(this.box.w)), () => {
      const nearest = float(1e6).toVar(), aside = vec2(1, 0).toVar(), age = float(1e3).toVar(), struck = float(0).toVar();
      Loop(PLACES - 1, ({ i }) => {
        const a = (this.track.element(i) as unknown as Vec4).toVar(), b = (this.track.element(int(i).add(1)) as unknown as Vec4).toVar();
        const run = b.xy.sub(a.xy).toVar(), t = clamp(dot(p.sub(a.xy), run).div(max(dot(run, run), 1e-3)), 0, 1).toVar();
        const to = p.sub(a.xy.add(run.mul(t))).toVar(), far = dot(to, to).toVar(), hard = mix(a.w, b.w, t).toVar();
        If(far.lessThan(nearest).and(hard.greaterThan(0.01)), () => {
          nearest.assign(far);
          aside.assign(to);
          age.assign(AIR.time.sub(mix(a.z, b.z, t)));
          struck.assign(hard);
        });
      });
      const far = max(length(aside), 0.05).toVar(), left = smoothstep(LASTS, LASTS * 0.25, age).toVar();
      const front = age.mul(2.1).add(1).toVar(), wide = age.mul(0.42).add(1.1);
      // Waves run out behind a front, the longest ones first
      const wave = sin(far.sub(front).mul(mix(float(3.6), float(1.5), smoothstep(0, 5, age)))).mul(smoothstep(front.add(1.6), front.sub(0.4), far)).mul(smoothstep(front.mul(0.15), front.mul(0.75), far));
      out.xy.assign(aside.div(far).mul(wave).mul(struck.min(1.2)).mul(left).mul(0.34).div(age.mul(0.35).add(1)));
      out.z.assign(struck.mul(exp(far.mul(far).div(wide.mul(wide)).negate())).mul(exp(age.div(-3.2))).mul(1.15).add(wave.max(0).mul(struck).mul(exp(age.mul(-1.3))).mul(0.5)));
    });
    return out;
  }) as unknown as (p: Vec2) => Vec4;

  /** Rings that wings press into the water from above: slopes that run outwards under the dragon, as hard as the air strikes. */
  pressed(p: Vec2): Vec2 {
    const hard = length(AIR.wash(vec3(p.x, 0, p.y))), off = p.sub((this.track.element(0) as unknown as Vec4).xy).toVar(), far = max(length(off), 0.1).toVar();
    return off.div(far).mul(sin(far.mul(2.6).sub(AIR.time.mul(11)))).mul(min(hard.mul(0.014), 0.2)) as Vec2;
  }
}

export const WAKE = new Wake();
