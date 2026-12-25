import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { float, mix, mx_noise_float, smoothstep, uv, vec3 } from 'three/tsl';
import { shines } from '../rendering/behind';
import { swatch } from '../rendering/looks';
import { AIR } from '../light/worldField';
import { rng } from '../world/noise';
import { solidMesh } from './figures';

/** A corner of the world with its own level axes. x and z are flat, y is up. */
export class Site {
  private readonly x: THREE.Vector3;
  private readonly z: THREE.Vector3;
  readonly matrix = new THREE.Matrix4();

  /** turn is the direction of the site's z axis, as a heading: 0 is the world's +z. */
  constructor(readonly origin: THREE.Vector3, readonly turn: number) {
    this.z = new THREE.Vector3(Math.sin(turn), 0, Math.cos(turn));
    this.x = new THREE.Vector3(Math.cos(turn), 0, -Math.sin(turn));
    this.matrix.makeRotationY(turn).setPosition(origin);
  }

  at(x: number, y: number, z: number): THREE.Vector3 {
    return this.origin.clone().addScaledVector(this.x, x).addScaledVector(this.z, z).setY(this.origin.y + y);
  }

  /** The other way round. */
  local(p: { x: number; y: number; z: number }, out = new THREE.Vector3()): THREE.Vector3 {
    const dx = p.x - this.origin.x, dz = p.z - this.origin.z;
    return out.set(dx * this.x.x + dz * this.x.z, p.y - this.origin.y, dx * this.z.x + dz * this.z.z);
  }
}

/** Driftwood and old shell in a ring. */
function nestRing(radius: number, seed: number): THREE.Mesh {
  const random = rng(seed);
  const pieces: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 84; i++) {
    const a = random() * Math.PI * 2, long = 0.35 + random() ** 2 * 0.75, lean = (random() - 0.5) * 1.1, thick = 0.008 + random() ** 2 * 0.02;
    // Crooked sticks, laid round the ring and woven through each other
    const points = [-0.5, -0.17, 0.17, 0.5].map((t, k) => new THREE.Vector3((random() - 0.5) * 0.09, t * long * lean * 0.5 + (random() - 0.5) * 0.05 + (k === 1 ? 0.03 : 0), t * long));
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 5, thick, 5).toNonIndexed();
    g.rotateY(-a + (random() - 0.5) * 1.1);
    const out = radius * (0.84 + random() * 0.3);
    g.translate(Math.cos(a) * out, 0.03 + random() * 0.2, Math.sin(a) * out);
    const c = new THREE.Color(random() < 0.2 ? 0x7d7365 : 0x3a2c20).multiplyScalar(0.45 + random() * 0.6);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position!.count }, () => [c.r, c.g, c.b]).flat(), 3));
    pieces.push(g);
  }
  return solidMesh(pieces);
}

export interface Set { object: THREE.Group; site: Site }

/**
 * The nest ledge under the sea arch beside Skarhold, part of the world: see ledge() in shapes.py. x runs along the cliff, from the landing (-37)
 * over a path and an 8 m gap to the nest (NEST); z points out into the open air.
 */
export const NEST = { x: 26, z: 4 };
export const GAP = { from: -1.5, to: 6.5 };
export const LANDING = { x: -37, z: 5 };
/** On the face of the overhang above the gap, for the hook. It can be seen from the whole way across, and lies a little inside the rock, so that the rope ends in it. */
export const HORN = { x: 6.2, y: 11.2, z: 7.6 };

/** Sticks and old shell round the egg. The places themselves are rock, and part of the world. */
export function buildNest(site: Site, at: { x: number; z: number }, radius: number, seed: number): Set {
  const object = new THREE.Group();
  object.applyMatrix4(site.matrix);
  const nest = nestRing(radius, seed);
  nest.position.set(at.x, 0, at.z);
  object.add(nest);
  return { object, site };
}

/** A ring of light to fly through, 1 m in radius until it is stretched, facing +z. */
export function gateRing(): THREE.Mesh {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const u = uv(), run = mx_noise_float(vec3(u.x.mul(24).sub(AIR.time.mul(0.7)), u.y.mul(3), AIR.time.mul(0.3))).mul(0.5).add(0.55);
  shines(material, mix(vec3(0.15, 1, 0.85), vec3(1, 0.85, 0.5), run).mul(smoothstep(0, 0.5, u.y)).mul(smoothstep(0, 0.5, float(1).sub(u.y))).mul(run).mul(0.7));
  // Thin bands, seen from the front and from the side
  const flat = new THREE.RingGeometry(1 - BAND, 1 + BAND, 96, 2), side = new THREE.CylinderGeometry(1, 1, 2.6, 96, 1, true).rotateX(Math.PI / 2);
  // A ring's own uv lies flat across it; this one runs round
  const p = flat.attributes.position!, map = flat.attributes.uv!;
  for (let i = 0; i < p.count; i++) map.setXY(i, Math.atan2(p.getY(i), p.getX(i)) / (Math.PI * 2) + 0.5, (Math.hypot(p.getX(i), p.getY(i)) - 1) / (2 * BAND) + 0.5);
  const mesh = new THREE.Mesh(mergeGeometries([flat, side]), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

/** Half the width of the ring's band, as a share of its radius. */
const BAND = 0.03;

export const TURQUOISE = swatch('biolum_turquoise');
