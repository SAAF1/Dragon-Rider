import * as THREE from 'three/webgpu';
import { FIRES, fireOn } from '../light/fires';
import {
  cameraPosition, clamp, color, dot, exp, float, floor, fract, hash, length, max, min, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, smoothstep, step, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SUN } from '../rendering/sun';
import { shines } from '../rendering/behind';
import { beaconFire, Buildings, fireMaterial, type Kit, loadKit, mergePieces, placed, Surveyor, windTime } from './architecture';
import type { WorldPart } from './index';
import { rng } from './noise';
import { ZONES } from './zones';

const [ex, ez] = ZONES.crown.centre;
const PILLAR = 1100;
/** The three Wind-Beacons of the Storm Crown, in the order that the story lights them. size: times the great one. */
const PLACES = [
  { name: 'west', at: [ex - 620, 2120, ez - 420], size: 0.72, turn: 2.6 },
  { name: 'north', at: [ex + 680, 2110, ez - 700], size: 0.78, turn: 4.3 },
  { name: 'summit', at: [ex, 2155, ez], size: 1, turn: 0 },
] as const;
/** Heights in the tower above its foot: the floor of the lantern storey, and the mouth of the hearth in the middle of it. */
const FLOOR = 181.4, BOWL = 187;

export interface CrownPart extends WorldPart {
  readonly beacons: readonly Beacon[];
  /** 0..1: the heart of the storm stands open, and white-gold light comes up from below through the clouds under its eye. */
  core: number;
}

const dial = (value: number) => uniform(value);

/** Pale blue ice: glossy, with light that seems to come through the thin tips. It goes in patches as `left` falls from 1 to 0, the edges glowing. */
export function iceMaterial(left: ReturnType<typeof dial> = dial(1)): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, transparent: true, opacity: 0.94, clearcoat: 0.5, clearcoatRoughness: 0.12 });
  const p = positionWorld, view = normalize(cameraPosition.sub(p)), cloudy = mx_noise_float(p.mul(0.7)).mul(0.5).add(0.5).toVar();
  const lasts = mx_noise_float(p.mul(0.31)).mul(0.34).add(cloudy.mul(0.3)).add(0.36), over = left.mul(1.3).sub(lasts).toVar();
  // Seen into: cracks and trapped air lie at some depth under the face, so they slide as one walks past
  const into = p.sub(view.mul(0.55)), deep = p.sub(view.mul(1.5));
  const crack = smoothstep(0.022, 0, mx_noise_float(into.mul(vec3(2.6, 0.5, 2.6))).abs()).mul(smoothstep(-0.1, 0.4, mx_noise_float(into.mul(0.9).add(3)))).toVar();
  const veils = mx_noise_float(deep.mul(vec3(1.3, 0.28, 1.3))).mul(0.5).add(0.5).toVar(), grain = mx_noise_float(p.mul(11)).mul(0.5).add(0.5);
  const frost = clamp(normalWorldGeometry.y.mul(0.55).add(veils.mul(0.5)).add(grain.mul(0.25)).sub(0.25), 0, 1).toVar();
  const rimLight = float(1).sub(clamp(dot(normalWorldGeometry, view).abs(), 0, 1)).pow(2.2);
  // Strings of bubbles that froze on their way up, and rime that has settled on every edge that looks at the sky
  const cell = into.mul(vec3(3.1, 1.15, 3.1)), inCell = fract(cell).sub(0.5), lot = hash(dot(floor(cell), vec3(157, 311, 71)).add(5000));
  const bubble = smoothstep(0.2, 0.05, length(inCell.mul(vec3(1, 2.7, 1)).sub(vec3(lot.sub(0.5).mul(0.5), 0, lot.mul(7).fract().sub(0.5).mul(0.5))))).mul(step(0.72, lot)).mul(smoothstep(14, 5, length(cameraPosition.sub(p)))).toVar();
  const body = mix(color(0x0a1a22), color(0x6d8c96), veils.mul(veils).mul(0.75).add(rimLight.mul(0.35)));
  material.colorNode = mix(mix(body, color(0xd3dde0), max(crack.mul(0.5), bubble.mul(0.6))), color(0xdfe6e8), frost.mul(0.7));
  material.roughnessNode = mix(mix(float(0.07), float(0.34), veils), float(0.75), frost);
  const rim = smoothstep(0.1, 0, over).mul(smoothstep(0.99, 0.9, left));
  material.emissiveNode = color(0x183848).mul(rimLight.mul(0.28).add(crack.mul(0.1)).add(veils.mul(0.03)))
    // What burns behind it shines through, and most through the thin edges
    .add(min(fireOn(p.add(view.mul(-1.2)) as unknown as THREE.Node<'vec3'>), vec3(0.8)).mul(vec3(0.34, 0.5, 0.56)).mul(rimLight.mul(0.4).add(veils.mul(0.22)))).add(vec3(2.4, 1.1, 0.3).mul(rim));
  material.opacityNode = step(0, over).mul(0.94);
  material.alphaTest = 0.4;
  return material;
}

/** Storm-ice that has grown over the hearth: a crown of crystals that lean outwards. Measures in the tower's own metres, from the middle of the lantern's floor. */
export function crystals(count = 74, seed = 41): THREE.BufferGeometry {
  const chance = rng(seed), parts: THREE.BufferGeometry[] = [], up = new THREE.Vector3(0, 1, 0), way = new THREE.Vector3(), place = new THREE.Matrix4(), turn = new THREE.Quaternion();
  for (let i = 0; i < count; i++) {
    const angle = chance() * Math.PI * 2, out = Math.sqrt(chance()) * 9.5, long = (5 + 13 * chance() ** 2) * (1.15 - out / 16), thick = 0.5 + 0.12 * long * (0.6 + chance());
    const shape = new THREE.CylinderGeometry(thick * 0.16, thick, long, 6, 1).toNonIndexed().translate(0, long / 2 - 1, 0);
    way.set(Math.cos(angle) * (0.15 + out * 0.09), 1, Math.sin(angle) * (0.15 + out * 0.09)).normalize();
    shape.applyMatrix4(place.compose(new THREE.Vector3(Math.cos(angle) * out, out < 7 ? 3 : 0, Math.sin(angle) * out), turn.setFromUnitVectors(up, way), new THREE.Vector3(1, 1, 1)));
    shape.computeVertexNormals();
    parts.push(shape);
  }
  return mergeGeometries(parts);
}


/** How far away this bit of a pillar is. */
const away = () => length(positionWorld.sub(cameraPosition));
/** Daylight drowns a far fire: under a high sun a pillar is seen from close by only. In the storm and at dusk it stands out for many kilometres. */
const outshone = () => mix(float(1), exp(away().div(-1300)), smoothstep(0.04, 0.16, SUN.direction.y));

/** The round glow at the mouth of the pillar. A sprite, so it faces the camera from every side. */
function halo(strength: ReturnType<typeof dial>): THREE.Sprite {
  const material = new THREE.SpriteNodeMaterial();
  const d = length(uv().sub(vec2(0.5))).mul(2);
  // Glare thins out with distance squared and has no edge. Seen from inside it would be nothing but a bright wall
  const glare = max(float(0.012).div(d.mul(d).add(0.012)).sub(0.0119), 0).mul(smoothstep(1, 0.5, d));
  shines(material, color(0xffd3a0).mul(glare).mul(0.4).mul(strength).mul(outshone()).mul(mix(float(0.05), float(1), smoothstep(60, 420, away()))) as unknown as THREE.Node<'vec3'>, false);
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
  const material = new THREE.MeshBasicNodeMaterial();
  const view = normalize(cameraPosition.sub(positionWorld));
  const core = clamp(dot(normalWorldGeometry, view), 0, 1);
  const pulse = mx_noise_float(vec3(uv().x.floor().mul(7.3), uv().y.mul(26).sub(windTime.mul(1.7)), 0)).mul(0.6).add(0.75);
  // From far off single ropes would be threads that wobble: only the glow round them is left
  const single = smoothstep(4200, 1800, away());
  const ends = smoothstep(0, 0.01, uv().y).mul(smoothstep(1, 0.45, uv().y));
  shines(material, mix(color(0xff9a35), color(0xfff0cc), core.pow(3)).mul(core.pow(1.5)).mul(pulse).mul(ends).mul(strength).mul(1.5).mul(outshone()).mul(single) as unknown as THREE.Node<'vec3'>, false);
  return material;
}

/** One Wind-Beacon. Dormant it is dark and choked with storm-ice; lit, a pillar of golden fire stands on it. */
export class Beacon {
  /** The mouth of the hearth, where the pillar rises, and the floor round it. */
  readonly mouth = new THREE.Vector3();
  readonly floor = new THREE.Vector3();
  /** Heading from the hearth to the side where the walls have fallen. */
  open = 0;
  /** 1 while all the ice is there, 0 when the hearth is free. */
  readonly ice = uniform(1);
  /** How strongly the fire burns, 0..1, and more for a moment when it has just been lit. */
  readonly flare = uniform(0);
  /** How far up the pillar has shot, 0..1. */
  private readonly rise = uniform(0);
  private goal = 0;
  private burst = 0;
  private readonly frost = new THREE.Group();
  private readonly fire = new THREE.Group();
  private ropes?: THREE.Object3D;

  constructor(readonly name: string, readonly size: number) {}

  get lit(): boolean {
    return this.goal > 0;
  }

  /** Straight to a state, as if it had been so for long. */
  put(lit: boolean, ice = lit ? 0 : 1): void {
    this.goal = this.flare.value = this.rise.value = lit ? 1 : 0;
    this.ice.value = ice;
    this.burst = 0;
  }

  /** The hearth catches: a flash, and then the pillar goes up through the clouds. */
  ignite(): void {
    this.goal = 1;
    this.ice.value = 0;
    this.burst = 1;
    this.rise.value = 0;
  }

  build(kit: Kit, at: THREE.Vector3, turn: number): THREE.Object3D {
    const { size } = this, object = new THREE.Group();
    this.open = turn - 2.356;
    this.floor.copy(at).setY(at.y + FLOOR * size);
    this.mouth.copy(at).setY(at.y + BOWL * size);
    const material = iceMaterial(this.ice), curtain = new THREE.Mesh(mergePieces(kit, [placed('beacon_ice', new THREE.Vector3())], 1, new THREE.Vector3()), material), crust = new THREE.Mesh(crystals(), material);
    curtain.position.copy(at);
    curtain.scale.setScalar(size);
    curtain.rotation.y = crust.rotation.y = turn;
    crust.position.copy(this.floor);
    crust.scale.setScalar(size);
    this.frost.add(curtain, crust);

    // A faint sheath of heat round the braid.
    const sheath = new THREE.Mesh(
      new THREE.CylinderGeometry(24, 9, PILLAR, 24, 1, true).translate(0, PILLAR / 2, 0),
      fireMaterial({ low: 0xffd08a, high: 0xff8a2a, blue: 0, speed: 1.5, twist: 1, turns: 30, tall: 14 }),
    );
    const shot = smoothstep(this.rise, this.rise.sub(0.06), uv().y);
    sheath.material.colorNode = vec3(sheath.material.colorNode as unknown as ReturnType<typeof vec3>).mul(this.flare).mul(shot).mul(mix(float(0.3), float(0.5), smoothstep(1800, 4200, away()))).mul(outshone());
    const rope = braidMaterial(this.flare);
    rope.colorNode = vec3(rope.colorNode as unknown as ReturnType<typeof vec3>).mul(shot);
    const ropes = this.ropes = new THREE.Mesh(braid(PILLAR), rope);
    for (const part of [sheath, ropes]) {
      part.position.copy(this.mouth);
      part.scale.set(size, 1, size);
      part.frustumCulled = false;
    }
    const glow = halo(this.flare);
    glow.position.copy(this.mouth).setY(this.mouth.y + 25 * size);
    glow.scale.multiplyScalar(size);
    this.fire.add(sheath, ropes, glow);
    object.add(this.frost, this.fire);
    return object;
  }

  update(time: number, dt: number): void {
    const { flare, rise } = this;
    this.burst *= Math.exp(-dt * 0.9);
    const wanted = this.goal * (1 + 1.6 * this.burst);
    flare.value += (wanted - flare.value) * (1 - Math.exp(-dt * (wanted > flare.value ? 6 : 1.4)));
    rise.value = this.goal ? Math.min(1.1, rise.value + dt * 0.75) : flare.value < 0.01 ? 0 : rise.value;
    this.fire.visible = flare.value > 0.004;
    this.frost.visible = this.ice.value > 0.02;
    if (this.ropes) this.ropes.rotation.y = -time * 0.5;
  }
}

/** The Storm Crown's Wind-Beacons (plates 04 and 27). They start lit, as in the plate, until the story decides otherwise. */
export async function buildCrown(lit = true): Promise<CrownPart> {
  const kit = await loadKit('arch_stone');
  const object = new THREE.Group();
  const beacons = PLACES.map(({ name, size }) => new Beacon(name, size));
  for (const b of beacons) b.put(lit);
  let last: number | undefined;
  let towers: Buildings | undefined;
  /** The one light that all three share goes to whichever matters most to the eye. */
  const shine = new THREE.Vector3();
  let bright = 0;

  function raise(): Buildings {
    const survey = new Surveyor(object.parent);
    const feet = PLACES.map(({ at: [x, y, z], size }, i) => (i === 2 ? new THREE.Vector3(x, survey.ground(x, z, y, 80, 80), z) : survey.site(x, z, 40 * size, [], 70) ?? new THREE.Vector3(x, survey.ground(x, z, y, 200, 200), z)));
    const built = new Buildings(kit, feet.map((at, i) => placed('beacon', at, PLACES[i]!.turn, PLACES[i]!.size)), [260, 1100]);
    beacons.forEach((b, i) => object.add(b.build(kit, feet[i]!, PLACES[i]!.turn)));
    object.add(built);
    shine.copy(beacons[2]!.mouth);
    return built;
  }

  const crown: CrownPart = {
    object, beacons, core: 0,
    update(camera, time) {
      windTime.value = time;
      towers ??= raise();
      const first = last === undefined, passed = first ? 0 : THREE.MathUtils.clamp(time - last!, 0, 0.25);
      last = time;
      let chosen: Pick<Beacon, 'mouth' | 'flare' | 'size'> | undefined, most = 0;
      depth.flare.value += (crown.core - depth.flare.value) * (1 - Math.exp(-passed * 0.6));
      for (const b of beacons) b.update(time, passed);
      for (const b of [...beacons, depth]) {
        const worth = (b.flare.value * (b === depth ? 2.4 : 1)) / (200 + b.mouth.distanceTo(camera.position));
        if (worth > most) [chosen, most] = [b, worth];
      }
      // It dims, moves over, and comes up again
      const moves = !!chosen && chosen.mouth.distanceToSquared(shine) > 100, goal = chosen && !moves ? chosen.flare.value : 0;
      bright += (goal - bright) * (1 - Math.exp(-passed * (moves ? 9 : 5)));
      if (first || !chosen) bright = goal;
      if (moves && bright < 0.05) shine.copy(chosen!.mouth);
      const size = beacons.find((b) => b.mouth.distanceToSquared(shine) < 100)?.size ?? 1, below = shine.distanceToSquared(depth.mouth) < 100;
      beaconFire.at.value.copy(shine).setY(shine.y + 12 * size);
      beaconFire.strength.value = below ? 0 : bright * 5 * size;
      if (below) FIRES.beacon.set(glowFrom.copy(shine), glowTo.copy(shine).setY(shine.y + 260), 150);
      else FIRES.beacon.set(glowFrom.copy(shine).setY(shine.y + 60 * size), glowTo.copy(shine).setY(shine.y + PILLAR), 30);
      // It lights its own surroundings, and leaves the rest of the sky to the storm. Whoever stands right before it looks at the fire, not into a bright fog
      FIRES.beacon.haze.value = 0.45 * THREE.MathUtils.lerp(0.08, 1, THREE.MathUtils.smoothstep(camera.position.distanceTo(shine), 60, 420));
      // Fire is never still
      FIRES.beacon.glow.value.setRGB(1, 0.62, 0.3).multiplyScalar((below ? 0.16 : 0.13) * bright * (0.9 + 0.1 * Math.sin(time * 7.3) + 0.08 * Math.sin(time * 11.9 + 1)));
      towers.update(camera);
    },
  };
  return crown;
}
/** The heart of the storm, deep under the eye (see MAELSTROM in clouds.ts). */
const depth = { mouth: new THREE.Vector3(-980, 1620, -2670), flare: dial(0), size: 1 };
const glowFrom = new THREE.Vector3(), glowTo = new THREE.Vector3();
