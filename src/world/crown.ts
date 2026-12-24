import * as THREE from 'three/webgpu';
import { clamp, color, float, length, mx_noise_float, normalWorldGeometry, positionWorld, uniform, uv, vec2, vec3 } from 'three/tsl';
import { beaconFire, Buildings, fireMaterial, loadKit, mergePieces, placed, showShadowCasters, Surveyor, windTime } from './architecture';
import type { WorldPart } from './index';
import { rootOf } from './skarhold';
import { ZONES } from './zones';

const [ex, ez] = ZONES.crown.centre;
const BOWL = 194;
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
  const soft = clamp(float(1).sub(d), 0, 1);
  material.colorNode = color(0xffc070).mul(soft.pow(2.6).mul(0.75).add(soft.pow(9).mul(1.6))).mul(strength);
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(330);
  return sprite;
}

/** The Storm Crown's Wind-Beacon (plate 04). It starts lit, as in the plate, until the story decides otherwise. */
export async function buildCrown(lit = true): Promise<CrownPart> {
  const kit = await loadKit('arch_stone');
  const object = new THREE.Group();
  const flare = dial(lit ? 1 : 0);
  let goal = lit ? 1 : 0;
  let last: number | undefined;
  let tower: Buildings | undefined;
  const ice = new THREE.Group();
  const fire = new THREE.Group();

  function raise(): Buildings {
    const base = new Surveyor(object.parent, object).ground(ex, ez, 2155, 80, 80);
    const at = new THREE.Vector3(ex, base, ez);
    const built = new Buildings(kit, [placed('beacon', at)], [260, 1100]);
    const frost = new THREE.Mesh(mergePieces(kit, [placed('beacon_ice', new THREE.Vector3())], 1, new THREE.Vector3()), iceMaterial());
    frost.position.copy(at);
    ice.add(frost);

    const mouth = at.clone().setY(base + BOWL);
    const column = (radius: number, turns: number, speed: number) => {
      const geometry = new THREE.CylinderGeometry(radius * 1.5, radius, PILLAR, 28, 24, true).translate(0, PILLAR / 2, 0);
      const material = fireMaterial({ low: 0xffe9b8, high: 0xffa640, blue: 0, speed, twist: 1, turns, tall: 14 });
      material.colorNode = vec3(material.colorNode as unknown as ReturnType<typeof vec3>).mul(flare);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(mouth);
      return mesh;
    };
    const glow = halo(flare);
    glow.position.copy(mouth).setY(mouth.y + 25);
    fire.add(column(11, 34, 1.5), column(5, 52, 2.4), glow);
    beaconFire.at.value.copy(mouth).setY(mouth.y + 12);
    object.add(built, ice, fire);
    showShadowCasters(rootOf(object));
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
      fire.visible = flare.value > 0.001;
      ice.visible = flare.value < 0.5;
      tower.update(camera);
    },
  };
}
