import * as THREE from 'three/webgpu';
import { cameraFar, cameraNear, cameraPosition, cameraWorldMatrix, float, Fn, instancedBufferAttribute, length, mx_noise_float, perspectiveDepthToViewZ, positionGeometry, positionView, positionWorld, screenUV, smoothstep, uv, varying, vec2, vec3, vec4, viewportDepthTexture, viewportTexture } from 'three/tsl';
import { AIR } from '../light/worldField';
import { aloft } from '../rendering/behind';

type V4 = THREE.Node<'vec4'>;
type V2 = THREE.Node<'vec2'>;
const MOST = 10;

/** Air over a fire, whose warm and cold streaks bend the light that passes. It is drawn last, from a copy of the picture so far, and costs nothing where nothing burns. */
export class Shimmer {
  readonly object: THREE.Mesh;
  private readonly places = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly shapes = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly shape = new THREE.InstancedBufferGeometry();
  private wanted: { x: number; y: number; z: number; wide: number; high: number; strength: number; coarse: number }[] = [];

  constructor() {
    const plane = new THREE.PlaneGeometry(2, 2), { shape } = this;
    shape.index = plane.index;
    shape.setAttribute('position', plane.attributes.position!);
    shape.setAttribute('uv', plane.attributes.uv!);
    shape.instanceCount = 0;
    const material = aloft(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
    // Leaves alone what the picture's alpha says about sun and cover
    Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    const place = instancedBufferAttribute(this.places, 'vec4') as unknown as V4, form = instancedBufferAttribute(this.shapes, 'vec4') as unknown as V4;
    const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz, over = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    material.positionNode = place.xyz.add(right.mul(positionGeometry.x).mul(form.x)).add(over.mul(positionGeometry.y).mul(form.y));
    const strength = varying(form.z), coarse = varying(form.w), away = varying(length(place.xyz.sub(cameraPosition)));
    const seen = viewportTexture(), solid = viewportDepthTexture();
    const at = uv().sub(0.5).mul(2), mask = smoothstep(1, 0.35, length(at)).mul(strength);
    material.colorNode = Fn(() => {
      // Streaks stand on end and climb about as fast as the flames
      const p = positionWorld.div(coarse).mul(vec3(2.6, 1.1, 2.6)).sub(vec3(0, AIR.time.mul(2.6), 0)).toVar();
      const bend = vec2(mx_noise_float(p), mx_noise_float(p.add(17)).mul(0.6)).add(vec2(mx_noise_float(p.mul(2.7)), mx_noise_float(p.mul(2.7).add(31))).mul(0.4));
      const there = screenUV.add(bend.mul(mask).mul(float(0.045).div(away.div(coarse).add(4)))).clamp(0.001, 0.999).toVar() as unknown as V2;
      // Nothing that stands in front of the hot air is bent
      const behind = perspectiveDepthToViewZ(solid.sample(there).r, cameraNear, cameraFar).lessThan(positionView.z.add(0.3));
      return behind.select(seen.sample(there).rgb, seen.sample(screenUV as unknown as V2).rgb);
    })();
    material.opacityNode = smoothstep(0, 0.12, mask);
    this.object = new THREE.Mesh(shape, material);
    this.object.name = 'shimmer';
    this.object.frustumCulled = false;
    this.object.renderOrder = 7;
    this.object.visible = false;
  }

  /** Hot air round a place in the next picture. wide, high: metres from its middle to its edge. coarse: how many times as big as over a camp fire its streaks are. */
  over(at: { x: number; y: number; z: number }, wide: number, high: number, strength = 1, coarse = 1): void {
    // Asked for in every step of the game, but wanted once per picture
    const known = this.wanted.find((o) => Math.abs(o.x - at.x) + Math.abs(o.y - at.y) + Math.abs(o.z - at.z) < wide * 0.5);
    if (known) Object.assign(known, { x: at.x, y: at.y, z: at.z, strength: Math.max(strength, known.strength) });
    else this.wanted.push({ x: at.x, y: at.y, z: at.z, wide, high, strength, coarse });
  }

  update(): void {
    const { wanted, places, shapes, shape } = this;
    this.wanted = [];
    const count = shape.instanceCount = Math.min(wanted.length, MOST);
    this.object.visible = count > 0;
    if (!count) return;
    for (let i = 0; i < count; i++) {
      const { x, y, z, wide, high, strength, coarse } = wanted[i]!;
      places.setXYZW(i, x, y, z, 0);
      shapes.setXYZW(i, wide, high, Math.min(strength, 1), coarse);
    }
    places.needsUpdate = shapes.needsUpdate = true;
  }
}
