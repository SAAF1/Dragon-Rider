import * as THREE from 'three/webgpu';
import { cameraPosition, float, fract, instancedBufferAttribute, length, positionGeometry, smoothstep, uv, varying, vec3 } from 'three/tsl';
import { shared } from '../light/shared';
import { LIGHT } from '../light/surroundings';
import { aloft } from '../rendering/behind';

const DROPS = 2600, BOX = 34;

/** Rain round the eye: long streaks that slant with the wind and with one's own speed. One draw. */
export class Rain {
  readonly object: THREE.Mesh;
  /** 0 dry, 1 a cloudburst. */
  strength = 0;
  private readonly power = shared(0);
  private readonly fallen = shared(new THREE.Vector3());
  private readonly way = shared(new THREE.Vector3(0, -1, 0));
  private readonly was = new THREE.Vector3();
  private readonly rush = new THREE.Vector3();

  constructor() {
    const geometry = new THREE.InstancedBufferGeometry(), plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), at = new Float32Array(DROPS * 4);
    geometry.index = plane.index;
    for (const name of ['position', 'uv', 'normal']) geometry.setAttribute(name, plane.attributes[name]!);
    for (let i = 0; i < DROPS * 4; i++) at[i] = Math.random();
    geometry.instanceCount = DROPS;
    const seed = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(at, 4), 'vec4');
    const material = aloft(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    // Every drop falls through a box that moves with the eye, and comes in again on the far side
    const place = fract(seed.xyz.add(this.fallen.div(BOX)).sub(cameraPosition.div(BOX))).sub(0.5).mul(BOX), long = seed.w.mul(0.9).add(0.7);
    const toEye = place.negate().normalize(), side = this.way.cross(toEye).normalize();
    material.positionNode = cameraPosition.add(place).add(this.way.mul(positionGeometry.y.mul(long))).add(side.mul(positionGeometry.x.mul(0.013).mul(length(place).mul(0.09).add(0.6))));
    const near = varying(smoothstep(0.8, 3.5, length(place)).mul(smoothstep(BOX * 0.5, BOX * 0.3, length(place)))), kept = varying(smoothstep(seed.w, seed.w.add(0.02), this.power));
    material.colorNode = LIGHT.white(cameraPosition as unknown as THREE.Node<'vec3'>, vec3(0, 1, 0)).mul(1.5).add(vec3(0.02, 0.03, 0.05));
    material.opacityNode = float(1).sub(uv().x.sub(0.5).abs().mul(2)).mul(uv().y.mul(uv().y.oneMinus()).mul(4)).mul(near).mul(kept).mul(0.34);
    this.object = new THREE.Mesh(geometry, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 7;
    this.object.visible = false;
  }

  /** speed: how the drops move over the ground, in m/s. */
  draw(camera: THREE.Camera, dt: number, wind = { x: 14, y: -34, z: 6 }): void {
    this.power.value += (this.strength - this.power.value) * (1 - Math.exp(-1.2 * dt));
    this.object.visible = this.power.value > 0.01;
    const eye = camera.position;
    if (dt > 0) this.rush.lerp(new THREE.Vector3((eye.x - this.was.x) / dt, (eye.y - this.was.y) / dt, (eye.z - this.was.z) / dt).clampLength(0, 60), 0.2);
    this.was.copy(eye);
    this.fallen.value.x = (this.fallen.value.x + wind.x * dt) % BOX; this.fallen.value.y = (this.fallen.value.y + wind.y * dt) % BOX; this.fallen.value.z = (this.fallen.value.z + wind.z * dt) % BOX;
    // What one sees is how they pass the eye
    this.way.value.set(wind.x, wind.y, wind.z).sub(this.rush).normalize();
  }
}
