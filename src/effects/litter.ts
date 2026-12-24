import * as THREE from 'three/webgpu';
import {
  cameraPosition, cameraWorldMatrix, clamp, cos, exp, float, Fn, fract, instancedBufferAttribute, length, max, mix, mod, normalize, positionGeometry, positionWorld, select, sin, smoothstep, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { shared } from '../light/shared';
import { LIGHT } from '../light/surroundings';
import type { Thermal } from '../physics/wind';
import { rng } from '../world/noise';

type Float = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;
/** One leaf: where, how large, how far it has tumbled, and its colour. */
export interface Leaf { spot: V3; size: Float; spin: Float; colour: V3; alive: THREE.Node<'bool'> }

/** Leaves, straw and down are solid: they leave their depth, so that the clouds behind them are not laid over them. Its shape is a plane of one by one that stands on its lower edge. */
export function leafMaterial(leaf: () => Leaf): THREE.Material {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
  const light = varyingProperty('vec3', 'leafLight') as unknown as V3, veil = varyingProperty('float', 'leafVeil') as unknown as Float, at = varyingProperty('vec2', 'leafAt') as unknown as V2;
  material.positionNode = Fn(() => {
    const { spot, size, spin, colour, alive } = leaf(), across = positionGeometry.x, up = positionGeometry.y;
    const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz, over = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    const out = spot.add(right.mul(across.mul(cos(spin)).mul(0.62)).add(over.mul(up.sub(0.5)).mul(sin(spin.mul(0.7)).mul(0.35).add(0.75))).add(right.mul(up.sub(0.5)).mul(sin(spin.mul(0.6)))).mul(size));
    const clear = LIGHT.mistShare(cameraPosition as unknown as V3, spot).oneMinus().toVar();
    const sun = (LIGHT.sunlight as unknown as V3).mul(LIGHT.sunShare(spot)).mul(sin(spin).abs().mul(0.7).add(0.3));
    light.assign(colour.div(Math.PI).mul(clear).mul((LIGHT.fill(spot, vec3(0, 1, 0) as unknown as V3) as V3).add(sun)) as unknown as V3);
    veil.assign(clear);
    at.assign(vec2(across.mul(2), up) as unknown as V2);
    return select(alive, out, vec3(0, -1e5, 0));
  })() as unknown as V3;
  // Pointed at both ends, and folded along its middle
  const along = at.y.mul(2).sub(1), sight = normalize(positionWorld.sub(cameraPosition)) as unknown as V3;
  material.maskNode = along.mul(along).oneMinus().mul(0.85).greaterThan(at.x.abs());
  material.colorNode = light.mul(at.x.abs().mul(0.5).add(0.7)).add((LIGHT.haze(sight) as V3).mul(veil.oneMinus()));
  return material;
}

/** Leaves and dry grass that the wind has picked up, and feathers and seeds, which show before rock where dark leaves do not. */
const COLOURS = [0x8a6a2a, 0x6d7a35, 0xa5823a, 0x5c4a28, 0xf2eee2, 0xe6dcc4].map((c) => new THREE.Color(c));
/** Pieces in each column: round about the height of the eye, and all the way up. */
const ROUND = 1200, ALL = 800, MOST = 4;
/** Metres of height round the eye that the first of them fill. Winding streams that they keep to, and metres of height for one turn. */
const BAND = 170, STREAMS = 3, PITCH = 230;

/** How many pieces, where 1 is as made. */
export const LITTER = { share: 1 };

/** What warm air carries up. Every piece is placed by the graphics chip: hundreds are always near the eye, wherever in the column it is. */
export class Litter {
  readonly object: THREE.Mesh;
  private readonly time = shared(0);
  private readonly shape = new THREE.InstancedBufferGeometry();
  private readonly groups: THREE.InstancedBufferAttribute[];

  constructor() {
    const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), { shape } = this, room = (ROUND + ALL) * MOST * 2;
    shape.index = plane.index;
    shape.setAttribute('position', plane.attributes.position!);
    shape.instanceCount = 0;
    this.groups = [0, 1, 2, 3].map(() => new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4));
    // column: x, z, radius, lift. reach: foot, top, whether it stays round the eye, size. lot: height, angle, distance, seed. tint: colour
    const [column, reach, lot, tint] = this.groups.map((g) => instancedBufferAttribute(g, 'vec4')) as unknown as [V4, V4, V4, V4];
    this.object = new THREE.Mesh(shape, leafMaterial(() => {
      const tall = reach.y.sub(reach.x), near = reach.z.greaterThan(0.5), eye = clamp(cameraPosition.y, reach.x, reach.y);
      const goes = lot.x.mul(mix(tall, float(BAND), reach.z)).add(this.time.mul(column.w).mul(lot.w.mul(0.3).add(0.85))), low = select(near, eye.sub(BAND / 2), reach.x);
      const up = mod(goes.sub(low), mix(tall, float(BAND), reach.z)).toVar(), high = low.add(up).toVar();
      const turn = lot.y.add(high.mul((Math.PI * 2) / PITCH)), sway = sin(this.time.mul(lot.w.add(0.7)).add(lot.w.mul(40)));
      const wide = column.z.mul(lot.z).add(sway.mul(2.5));
      const spot = vec3(column.x.add(cos(turn).mul(wide)), high.add(sway.mul(1.2)), column.y.add(sin(turn).mul(wide))).toVar() as unknown as V3;
      const away = length(spot.sub(cameraPosition)).toVar(), share = select(near, up.div(BAND), high.sub(reach.x).div(tall));
      // Held up to two or three pixels far away, where the real ones, in their thousands, would show as a shade in the air. They grow and shrink instead of fading
      const ends = smoothstep(0, 0.12, share).mul(smoothstep(1, 0.88, share)).mul(smoothstep(reach.x, reach.x.add(20), high)).mul(smoothstep(reach.y, reach.y.sub(30), high));
      const size = max(reach.w, away.mul(0.0075).min(1.9)).mul(ends).mul(smoothstep(0.6, 2, away)).mul(select(near, exp(away.div(150).pow(2).negate()), float(1)));
      return { spot, size: size as Float, spin: this.time.mul(fract(lot.w.mul(7.7)).mul(2.6).add(1.2)).add(lot.w.mul(60)) as Float, colour: tint.xyz as unknown as V3, alive: size.greaterThan(0.01) };
    }));
    this.object.name = 'litter';
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  show(columns: readonly Thermal[]): void {
    const random = rng(29), [column, reach, lot, tint] = this.groups as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
    const share = Math.min(LITTER.share, 2);
    let n = 0;
    for (const { x, z, radius, low, high, lift } of columns.slice(0, MOST)) for (let i = 0; i < Math.round((ROUND + ALL) * share); i++, n++) {
      const near = i < ROUND * share, down = random() < 0.45, colour = COLOURS[down ? 4 + Math.floor(random() * 2) : Math.floor(random() * 4)]!;
      // Most keep to a stream, and so draw a spiral into the air. Some have been lost by theirs
      const lost = random() < 0.28, off = (random() + random() - 1) * 0.55;
      column.setXYZW(n, x, z, radius, lift * 0.8);
      reach.setXYZW(n, Math.max(low, 2), high, near ? 1 : 0, (down ? 0.3 : 0.42) + random() ** 2 * 0.6);
      lot.setXYZW(n, random(), lost ? random() * 6.28 : (Math.floor(random() * STREAMS) / STREAMS) * 6.28 + off, lost ? 0.1 + random() * 0.65 : 0.44 + (random() + random() - 1) * 0.14, random());
      tint.setXYZW(n, colour.r, colour.g, colour.b, 0);
    }
    for (const g of this.groups) g.needsUpdate = true;
    this.shape.instanceCount = n;
    this.object.visible = n > 0;
  }

  update(time: number): void {
    this.time.value = time;
  }
}
