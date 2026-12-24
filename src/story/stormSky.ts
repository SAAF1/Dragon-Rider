import * as THREE from 'three/webgpu';
import {
  abs, atan, cameraPosition, clamp, cross, float, floor, fract, hash, instanceIndex, length, max, mix, mx_noise_float, normalize, positionGeometry, positionWorld, pow, sin, smoothstep, uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import { MAELSTROM } from '../rendering/clouds';
import type { Jet } from '../physics/wind';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;
/** Adds its light and marks the pixel as shining, as the flames do: see picture.ts. */
const SHINES = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: false } as const;

const ROADS = 3, STREAKS = 280;

/** Jetstreams that lit beacons have opened: rivers of golden light that race from one tower to the next, for wings to ride. */
export class JetRoads {
  readonly object: THREE.InstancedMesh;
  private readonly clock = uniform(0);
  private readonly roads = Array.from({ length: ROADS }, () => ({ from: uniform(new THREE.Vector3()), to: uniform(new THREE.Vector3()), open: uniform(0), goal: 0 }));

  constructor() {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    Object.assign(material, SHINES);
    const own = float(instanceIndex), which = floor(own.div(STREAKS));
    const pick = <T extends 'vec3' | 'float'>(of: (r: (typeof this.roads)[number]) => unknown) => this.roads.map(of).reduce((sum, v, i) => (sum as Vec3).add((v as Vec3).mul(max(float(1).sub(abs(which.sub(i))), 0))) as unknown, vec3(0).mul(0)) as THREE.Node<T>;
    const from = varying(pick<'vec3'>((r) => r.from)), to = varying(pick<'vec3'>((r) => r.to));
    const open = this.roads.map((r, i) => r.open.mul(max(float(1).sub(abs(which.sub(i))), 0))).reduce((a, b) => a.add(b) as never) as unknown as Float;
    const seed = hash(instanceIndex), second = hash(instanceIndex.add(911)), third = hash(instanceIndex.add(5077));
    const long = length(to.sub(from)).toVar(), way = normalize(to.sub(from)).toVar();
    const share = fract(seed.add(this.clock.mul(second.mul(60).add(95)).div(max(long, 1))));
    // They wind round the middle of the road, near it more of them
    const wide = pow(third, 0.7).mul(46).add(3), angle = second.mul(40).add(share.mul(long).div(210)).add(this.clock.mul(0.25));
    const side = normalize(cross(way, vec3(0, 1, 0))), up = cross(side, way);
    const middle = from.add(way.mul(share.mul(long))).add(side.mul(angle.cos().mul(wide))).add(up.mul(angle.sin().mul(wide)));
    const across = normalize(cross(way, middle.sub(cameraPosition)).add(vec3(0, 1e-4, 0)));
    const away = length(middle.sub(cameraPosition)), tail = seed.mul(26).add(22);
    material.positionNode = middle.add(way.mul(positionGeometry.x.mul(tail))).add(across.mul(positionGeometry.y.mul(max(second.mul(0.42).add(0.12), away.mul(0.0022)))));
    // It opens from its beginning, at the speed of the fire that feeds it
    const there = varying(smoothstep(open.sub(0.02), open.sub(0.12), share).mul(smoothstep(0, 0.03, share)).mul(smoothstep(1, 0.94, share)).mul(smoothstep(4, 26, away)).mul(mix(float(1), float(0.45), smoothstep(8, 46, wide))));
    const place = uv(), thread = pow(max(place.y.sub(0.5).abs().mul(2).oneMinus(), 0), 1.6).mul(smoothstep(0, 0.75, place.x)).mul(smoothstep(1, 0.93, place.x));
    material.colorNode = mix(vec3(1, 0.5, 0.14), vec3(1, 0.86, 0.55), thread).mul(thread).mul(there).mul(3);
    material.opacityNode = thread.mul(there).mul(0.7);
    this.object = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, ROADS * STREAKS);
    const still = new THREE.Matrix4();
    for (let i = 0; i < ROADS * STREAKS; i++) this.object.setMatrixAt(i, still);
    this.object.frustumCulled = false;
    this.object.renderOrder = 5;
    this.object.visible = false;
  }

  /** The roads that are open. fresh: the last of them opens only now, before the player's eyes. */
  show(jets: readonly Jet[], fresh = false): void {
    this.roads.forEach((road, i) => {
      const jet = jets[i];
      road.goal = jet ? 1.15 : 0;
      if (jet) { road.from.value.fromArray(jet.from); road.to.value.fromArray(jet.to); }
      road.open.value = jet && !(fresh && i === jets.length - 1) ? 1.15 : 0;
    });
    this.object.visible = jets.length > 0;
  }

  update(time: number, dt: number): void {
    this.clock.value = time;
    for (const road of this.roads) road.open.value = Math.min(road.goal, road.open.value + dt * 0.3);
  }
}

/** The night above the eye of the storm: deep blue, full of stars, with curtains of northern light. Only rents in the clouds show it. */
export class NightWindow {
  readonly object: THREE.Mesh;
  /** 0 hidden, 1 the whole of it. */
  readonly open = uniform(0);
  private readonly clock = uniform(0);

  constructor() {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.BackSide, fog: false });
    const way = normalize(positionWorld.sub(cameraPosition)).toVar(), up = way.y;
    // Laid flat, as on a map of the sky seen from below
    const flat = way.xz.div(max(up, 0.05)).toVar(), turn = atan(flat.y, flat.x), far = length(flat);
    const cell = floor(flat.mul(34)), luck = hash(cell.x.mul(157).add(cell.y.mul(311)).add(40000)), spot = fract(flat.mul(34)).sub(0.5).add(vec2(hash(cell.x.mul(71).add(cell.y.mul(13)).add(9000)), hash(cell.x.mul(29).add(cell.y.mul(83)).add(700))).sub(0.5).mul(0.6));
    const star = smoothstep(0.1, 0, length(spot)).mul(smoothstep(0.8, 1, luck)).mul(sin(this.clock.mul(luck.mul(5).add(1)).add(luck.mul(90))).mul(0.25).add(0.75));
    const curtain = (k: number, seed: number) => {
      const bend = mx_noise_float(vec3(turn.mul(1.2), this.clock.mul(0.05), seed)).mul(0.5).add(mx_noise_float(vec3(turn.mul(4.3), this.clock.mul(0.11), seed + 4)).mul(0.12));
      const from = far.sub(bend.add(k)), rays = mx_noise_float(vec3(turn.mul(30), this.clock.mul(0.35), seed)).mul(0.4).add(0.7);
      return smoothstep(-0.05, 0.02, from).mul(smoothstep(0.62, 0.02, from)).mul(rays);
    };
    const first = curtain(0.75, 3), later = curtain(1.35, 11);
    const light = vec3(0.1, 0.95, 0.55).mul(first).add(vec3(0.5, 0.18, 0.85).mul(first.mul(smoothstep(0.5, 1.2, far)))).add(vec3(0.12, 0.7, 0.75).mul(later.mul(0.7)));
    const deep = mix(vec3(0.012, 0.02, 0.062), vec3(0.05, 0.06, 0.15), smoothstep(0.2, 2.2, far));
    // The eye has got used to the dark of a storm at night, so all of it is faint
    material.colorNode = deep.add(light.mul(0.17)).add(vec3(0.85, 0.92, 1).mul(star).mul(1.1)).mul(0.2);
    material.opacityNode = clamp(smoothstep(0.1, 0.42, up).mul(this.open), 0, 1);
    this.object = new THREE.Mesh(new THREE.SphereGeometry(13000, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), material);
    this.object.frustumCulled = false;
    this.object.renderOrder = -0.5;
    this.object.visible = false;
  }

  update(eye: THREE.Vector3, time: number): void {
    this.clock.value = time;
    this.object.position.copy(eye);
    this.object.visible = this.open.value > 0.004;
  }
}

/** Middle of the storm at the height of the fight. */
export const EYE = new THREE.Vector3(MAELSTROM[0], 2400, MAELSTROM[1]);
