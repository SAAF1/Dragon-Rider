import * as THREE from 'three/webgpu';
import { FIRES } from '../light/fires';
import {
  cameraPosition, clamp, color, dot, float, length, max, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, smoothstep, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { beaconFire, Buildings, fireMaterial, loadKit, mergePieces, placed, Surveyor, windTime } from './architecture';
import type { WorldPart } from './index';
import { ZONES } from './zones';

const [ex, ez] = ZONES.crown.centre;
const BOWL = 187;
const PILLAR = 1100;

export interface CrownPart extends WorldPart {
  /** Dormant: dark and choked with storm-ice. Lit: a pillar of golden fire. The change takes a few seconds. */
  setLit(lit: boolean): void;
}

/** Pale blue ice: glossy, with light that seems to come through the thin tips. */
function iceMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, transparent: true, opacity: 0.86 });
  const cloudy = mx_noise_float(positionWorld.mul(0.7)).mul(0.5).add(0.5);
  material.colorNode = color(0x9fc3d8).mul(cloudy.mul(0.5).add(0.6));
  material.roughnessNode = cloudy.mul(0.35).add(0.08);
  material.emissiveNode = color(0x2c4a66).mul(normalWorldGeometry.y.negate().mul(0.3).add(0.35));
  return material;
}

const dial = (value: number) => uniform(value);

/** The round glow at the mouth of the pillar. A sprite, so it faces the camera from every side. */
function halo(strength: ReturnType<typeof dial>): THREE.Sprite {
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const d = length(uv().sub(vec2(0.5))).mul(2);
  // Glare thins out with distance squared and has no edge
  const glare = max(float(0.012).div(d.mul(d).add(0.012)).sub(0.0119), 0).mul(smoothstep(1, 0.5, d));
  material.colorNode = color(0xffd3a0).mul(glare).mul(0.4).mul(strength);
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(620);
  return sprite;
}

/** Four ropes of fire that wind round each other and spread as they climb. */
function braid(height: number): THREE.BufferGeometry {
  const STRANDS = 4, STEPS = 150, SIDES = 6;
  const position: number[] = [], normal: number[] = [], map: number[] = [], index: number[] = [];
  const centre = (s: number, t: number) => {
    const reach = (3 + 15 * Math.pow(t, 0.7)) * (0.65 + 0.35 * Math.sin(t * (17 + s * 5) + s * 2.4));
    const angle = (s % 2 ? -1 : 1) * t * (15 + s * 2.3) + (s / STRANDS) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(angle) * reach, t * height, Math.sin(angle) * reach);
  };
  const side = new THREE.Vector3(), up = new THREE.Vector3(), n = new THREE.Vector3();
  for (let s = 0; s < STRANDS; s++) {
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS, p = centre(s, t);
      const along = centre(s, Math.min(1, t + 0.004)).sub(centre(s, Math.max(0, t - 0.004))).normalize();
      side.crossVectors(along, new THREE.Vector3(0, 0, 1)).normalize();
      up.crossVectors(side, along);
      const thick = (2.4 + 2.2 * t) * (0.75 + 0.45 * Math.sin(t * 41 + s * 1.9));
      for (let k = 0; k <= SIDES; k++) {
        const a = (k / SIDES) * Math.PI * 2;
        n.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
        position.push(p.x + n.x * thick, p.y + n.y * thick, p.z + n.z * thick);
        normal.push(n.x, n.y, n.z);
        map.push(k / SIDES + s, t);
        const at = (s * (STEPS + 1) + i) * (SIDES + 1) + k;
        if (i < STEPS && k < SIDES) index.push(at, at + SIDES + 1, at + 1, at + 1, at + SIDES + 1, at + SIDES + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(map, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Soft at the edges, brightest in the core, with pulses that run upwards. */
function braidMaterial(strength: ReturnType<typeof dial>): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const view = normalize(cameraPosition.sub(positionWorld));
  const core = clamp(dot(normalWorldGeometry, view), 0, 1);
  const pulse = mx_noise_float(vec3(uv().x.floor().mul(7.3), uv().y.mul(26).sub(windTime.mul(1.7)), 0)).mul(0.6).add(0.75);
  const ends = smoothstep(0, 0.01, uv().y).mul(smoothstep(1, 0.45, uv().y));
  material.colorNode = mix(color(0xff9a35), color(0xfff0cc), core.pow(3)).mul(core.pow(1.5)).mul(pulse).mul(ends).mul(strength).mul(1.5);
  return material;
}

/** The Storm Crown's Wind-Beacon (plate 04). It starts lit, as in the plate, until the story decides otherwise. */
export async function buildCrown(lit = true): Promise<CrownPart> {
  const kit = await loadKit('arch_stone');
  const object = new THREE.Group();
  const flare = dial(lit ? 1 : 0);
  let goal = lit ? 1 : 0;
  let last: number | undefined;
  let tower: Buildings | undefined;
  let spin: THREE.Object3D | undefined;
  const ice = new THREE.Group();
  const fire = new THREE.Group();

  function raise(): Buildings {
    const base = new Surveyor(object.parent).ground(ex, ez, 2155, 80, 80);
    const at = new THREE.Vector3(ex, base, ez);
    const built = new Buildings(kit, [placed('beacon', at)], [260, 1100]);
    const frost = new THREE.Mesh(mergePieces(kit, [placed('beacon_ice', new THREE.Vector3())], 1, new THREE.Vector3()), iceMaterial());
    frost.position.copy(at);
    ice.add(frost);

    const mouth = at.clone().setY(base + BOWL);
    // A faint sheath of heat round the braid.
    const sheath = new THREE.Mesh(
      new THREE.CylinderGeometry(24, 9, PILLAR, 24, 1, true).translate(0, PILLAR / 2, 0),
      fireMaterial({ low: 0xffd08a, high: 0xff8a2a, blue: 0, speed: 1.5, twist: 1, turns: 30, tall: 14 }),
    );
    sheath.material.colorNode = vec3(sheath.material.colorNode as unknown as ReturnType<typeof vec3>).mul(flare).mul(0.3);
    const ropes = new THREE.Mesh(braid(PILLAR), braidMaterial(flare));
    for (const part of [sheath, ropes]) part.position.copy(mouth);
    spin = ropes;
    const glow = halo(flare);
    glow.position.copy(mouth).setY(mouth.y + 25);
    fire.add(sheath, ropes, glow);
    beaconFire.at.value.copy(mouth).setY(mouth.y + 12);
    FIRES.beacon.set(mouth.clone().setY(mouth.y + 60), mouth.clone().setY(mouth.y + PILLAR), 30);
    FIRES.beacon.haze.value = 0.45; // it lights its own surroundings, and leaves the rest of the sky to the storm
    object.add(built, ice, fire);
    return built;
  }

  return {
    object,
    setLit(next) {
      goal = next ? 1 : 0;
    },
    update(camera, time) {
      windTime.value = time;
      tower ??= raise();
      const passed = last === undefined ? 0 : Math.max(0, time - last);
      last = time;
      flare.value = THREE.MathUtils.clamp(flare.value + Math.sign(goal - flare.value) * Math.min(passed / 3, Math.abs(goal - flare.value)), 0, 1);
      beaconFire.strength.value = flare.value * 5;
      // Fire is never still
      FIRES.beacon.glow.value.setRGB(1, 0.62, 0.3).multiplyScalar(0.13 * flare.value * (0.9 + 0.1 * Math.sin(time * 7.3) + 0.08 * Math.sin(time * 11.9 + 1)));
      fire.visible = flare.value > 0.001;
      ice.visible = flare.value < 0.5;
      if (spin) spin.rotation.y = -time * 0.5;
      tower.update(camera);
    },
  };
}
