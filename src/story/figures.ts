import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, float, mix, mx_noise_float, mx_worley_noise_float, positionLocal, smoothstep, uniform, vec3 } from 'three/tsl';
import { HERO_LAYER } from '../rendering/atmosphere';
import { hasAsset, loadAsset } from '../world/assets';
import { human, humanPose, type Outfit, type Showing } from './puppet';

/** What the story moves about. Finished models and stand-ins look the same from outside. */
export interface Figure {
  object: THREE.Object3D;
  /** Where things are held. */
  hand: THREE.Object3D;
  show(what: Showing, dt: number): void;
}

/** Close things need the sharp shadow map as well. */
function heroShadows(object: THREE.Object3D): void {
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.castShadow = node.receiveShadow = true;
    node.frustumCulled = false;
    node.layers.enable(HERO_LAYER);
  });
}

/** assets/processed/<name>.glb if it exists, at its finest level only. */
async function finished(name: string): Promise<{ object: THREE.Object3D; clips: THREE.AnimationClip[] } | undefined> {
  if (!hasAsset(name)) return undefined;
  const { scene, animations } = await loadAsset(name);
  scene.traverse((node) => { if (/_LOD[1-9]$/.test(node.name)) node.visible = false; });
  heroShadows(scene);
  return { object: scene, clips: animations };
}

/**
 * A person. A finished model needs one clip for each act in puppet.ts, by that name, and an empty called socket_hand_R.
 * A missing clip falls back to idle. Clips for walk and run cover 1.5 m and 2.6 m in one round.
 */
export async function loadPerson(name: string, outfit: Outfit): Promise<Figure> {
  const model = await finished(name);
  if (!model) {
    const puppet = human(outfit);
    const hand = new THREE.Object3D();
    hand.position.set(0, -0.27, 0.02);
    puppet.bones.get('fore_R')!.add(hand);
    return { object: puppet, hand, show: (what, dt) => { const { bends, drop, rate } = humanPose(what); puppet.bend(bends, dt, rate, drop); } };
  }
  const { object, clips } = model;
  const mixer = new THREE.AnimationMixer(object);
  let playing: THREE.AnimationAction | undefined;
  return {
    object, hand: object.getObjectByName('socket_hand_R') ?? object,
    show: ({ act, progress }, dt) => {
      const clip = clips.find((c) => c.name === act) ?? clips.find((c) => c.name === 'idle');
      if (!clip) return;
      const action = mixer.clipAction(clip);
      if (action !== playing) {
        action.reset().play();
        if (playing) action.crossFadeFrom(playing, 0.18, false);
        playing = action;
      }
      const round = act === 'walk' ? progress / 1.5 : act === 'run' ? progress / 2.6 : act === 'swing' ? Math.min(progress, 0.999) : progress / clip.duration;
      action.time = (round - Math.floor(round)) * clip.duration;
      action.timeScale = 0;
      mixer.update(dt);
    },
  };
}

function paint(shape: THREE.BufferGeometry, colour: number): THREE.BufferGeometry {
  const plain = shape.index ? shape.toNonIndexed() : shape;
  const c = new THREE.Color(colour);
  plain.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: plain.attributes.position!.count }, () => [c.r, c.g, c.b]).flat(), 3));
  if (!plain.attributes.uv) plain.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(plain.attributes.position!.count * 2), 2));
  if (!plain.attributes.normal) plain.computeVertexNormals();
  return plain;
}

/** A thin rod between two points. */
function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, colour: number): THREE.BufferGeometry {
  const shape = new THREE.CylinderGeometry(radius * 0.7, radius, a.distanceTo(b), 6);
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return paint(shape.applyQuaternion(turn).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), colour);
}

export function solidMesh(pieces: THREE.BufferGeometry[], side: THREE.Side = THREE.FrontSide): THREE.Mesh {
  const mesh = new THREE.Mesh(mergeGeometries(pieces), new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, side }));
  heroShadows(mesh);
  return mesh;
}

/** Bat-like canvas wings on brass spars, 6 m across, with the bar that Kael holds. Origin at the harness, nose towards +z. */
export async function loadGlider(): Promise<THREE.Object3D> {
  const model = await finished('kael_glider');
  if (model) return model.object;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const pieces: THREE.BufferGeometry[] = [];
  const BRASS = 0x8a6a34;
  for (const s of [1, -1]) {
    const root = v(s * 0.12, 0, 0.1), wrist = v(s * 1.15, 0.3, 0.55);
    const tips = [v(s * 3.05, 0.42, 0.25), v(s * 2.85, 0.3, -0.55), v(s * 2.2, 0.18, -1.15), v(s * 1.25, 0.06, -1.45), v(s * 0.1, -0.02, -1.25)];
    pieces.push(rod(root, wrist, 0.035, BRASS), ...tips.slice(0, 4).map((t) => rod(wrist, t, 0.022, BRASS)));
    const cloth: number[] = [];
    const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => cloth.push(...a.toArray(), ...b.toArray(), ...c.toArray());
    for (let i = 0; i + 1 < tips.length; i++) {
      // Canvas hangs in a shallow curve between two spars
      const edge = tips[i]!.clone().lerp(tips[i + 1]!, 0.5).lerp(wrist, 0.16);
      edge.y += 0.06;
      tri(wrist, tips[i]!, edge); tri(wrist, edge, tips[i + 1]!);
    }
    tri(wrist, tips[4]!, root);
    const sheet = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(cloth, 3));
    pieces.push(paint(sheet, 0xb79a6b));
    pieces.push(rod(v(s * 0.55, 0.12, 0.35), v(s * 0.28, -0.62, 0.62), 0.008, 0x3a2f22));
  }
  pieces.push(rod(v(-0.36, -0.62, 0.62), v(0.36, -0.62, 0.62), 0.02, 0x5a3a22), rod(v(0, 0, 0.35), v(0, 0, -1.25), 0.03, 0x5a3a22));
  return solidMesh(pieces, THREE.DoubleSide);
}

/** The obsidian egg with its glowing veins. glow is how bright they are, crack how far it has opened. */
export class Egg extends THREE.Group {
  readonly glow = uniform(0.4);
  readonly heat = uniform(0);
  private readonly whole = new THREE.Group();
  private readonly broken = new THREE.Group();
  private readonly shards: { mesh: THREE.Object3D; way: THREE.Vector3 }[] = [];
  private jolt = 0;
  private open = 0;

  static async load(): Promise<Egg> {
    return new Egg((await finished('storm_egg'))?.object);
  }

  private constructor(model?: THREE.Object3D) {
    super();
    const { glow, heat } = this;
    const blue = vec3(0.16, 0.52, 1);
    const shell = new THREE.MeshStandardNodeMaterial({ roughness: 0.32, metalness: 0.1, side: THREE.DoubleSide });
    // Veins run along the borders between plates
    const cells = mx_worley_noise_float(positionLocal.mul(6.5));
    const plates = smoothstep(0.66, 0.9, cells.add(mx_noise_float(positionLocal.mul(17)).mul(0.12)));
    shell.colorNode = mix(vec3(0.05, 0.052, 0.062), vec3(0.022, 0.024, 0.03), plates);
    shell.emissiveNode = blue.mul(plates.mul(glow).mul(2.2).add(float(0.02))).add(blue.mul(plates.mul(0.8).add(0.12)).mul(heat));
    const shape = (from: number, size: number) => {
      const g = new THREE.SphereGeometry(0.34, 40, 28, 0, Math.PI * 2, from, size);
      const p = g.attributes.position!;
      // Narrower towards the top, like any egg
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i), k = 1 - 0.28 * Math.max(0, y / 0.34) ** 1.5;
        p.setXYZ(i, p.getX(i) * k, y * 1.34 + 0.42, p.getZ(i) * k);
      }
      g.computeVertexNormals();
      return g;
    };
    if (model) {
      this.whole.add(model);
      model.traverse((node) => {
        const m = (node as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m?.emissiveMap) m.onBeforeRender = () => { m.emissiveIntensity = glow.value * 3 + heat.value; };
      });
    } else this.whole.add(new THREE.Mesh(shape(0, Math.PI), shell));
    // The lower half stays in the nest. Four pieces of the upper half fly off.
    const bowl = shape(Math.PI * 0.5, Math.PI * 0.5), rim = bowl.attributes.position!;
    for (let i = 0; i <= 40; i++) rim.setY(i, rim.getY(i) + (i % 5 < 3 ? 0.07 : -0.04) * (1 + Math.sin(i * 2.3) * 0.5));
    this.broken.add(new THREE.Mesh(bowl, shell));
    for (let i = 0; i < 4; i++) {
      const g = new THREE.SphereGeometry(0.33, 7, 6, (i * Math.PI) / 2, Math.PI / 2.1, 0.12, Math.PI * 0.36).scale(0.9, 1.2, 0.9);
      const mesh = new THREE.Mesh(g, shell);
      this.shards.push({ mesh, way: new THREE.Vector3(Math.cos(i * 1.57 + 0.8), 0, -Math.sin(i * 1.57 + 0.8)) });
      this.broken.add(mesh);
    }
    heroShadows(this.whole);
    heroShadows(this.broken);
    this.add(this.whole, this.broken);
    this.reset();
  }

  reset(): void {
    this.open = this.jolt = 0;
    this.heat.value = 0;
    this.whole.visible = true;
    this.broken.visible = false;
    this.whole.rotation.set(0, 0, 0);
  }

  /** Rock it, 0 to 1. */
  shake(strength: number): void {
    this.jolt = Math.max(this.jolt, strength);
  }

  split(): void {
    this.whole.visible = false;
    this.broken.visible = true;
    this.open = 1e-3;
  }

  /** beat: how fast the veins pulse, in beats per second at this moment. */
  update(dt: number, beatPhase: number, brightness: number, time: number): void {
    const pulse = Math.max(0, Math.sin(beatPhase * Math.PI * 2)) ** 3;
    this.glow.value = brightness * (0.25 + pulse);
    this.jolt *= Math.exp(-1.8 * dt);
    this.whole.rotation.set(Math.sin(time * 19) * 0.22 * this.jolt, 0, Math.sin(time * 23 + 1) * 0.26 * this.jolt);
    if (!this.open) return;
    this.open += dt;
    const t = Math.min(this.open, 0.75);
    this.shards.forEach(({ mesh, way }, i) => {
      mesh.position.copy(way).multiplyScalar(t * (0.75 + i * 0.12)).setY(Math.max(0.42 + t * 1.9 - t * t * 4.1, -0.16));
      mesh.rotation.set(t * (2 + i), t * 3, t * (3 - i));
    });
  }
}

/** The flare-torch: a pitch-soaked head whose flame flickers by itself. */
export class Torch extends THREE.Group {
  /** Grows for a moment with a swing or a burst. */
  readonly flare = uniform(0);
  private readonly time = uniform(0);

  constructor() {
    super();
    const v = (y: number) => new THREE.Vector3(0, y, 0);
    const wood = solidMesh([rod(v(-0.12), v(0.5), 0.022, 0x4a3220), paint(new THREE.CapsuleGeometry(0.05, 0.1, 4, 10).translate(0, 0.55, 0), 0x1c1410)]);
    const fire = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const up = attribute<'float'>('up', 'float');
    const lick = mx_noise_float(positionLocal.mul(vec3(7, 4, 7)).sub(vec3(0, this.time.mul(3.4), 0)));
    fire.positionNode = positionLocal.mul(vec3(1, float(1).add(this.flare.mul(0.7)).add(lick.mul(up).mul(0.7)), 1)).add(vec3(lick.mul(up).mul(0.09), 0, lick.mul(up).mul(-0.07)));
    fire.colorNode = mix(vec3(2.6, 1.5, 0.45), vec3(1.7, 0.32, 0.04), up).mul(float(1).add(this.flare));
    fire.opacityNode = float(1).sub(up).mul(0.85);
    const flames = [0.085, 0.05].map((r, i) => {
      const g = new THREE.ConeGeometry(r, 0.42 - i * 0.12, 12, 6, true).translate(0, 0.21 - i * 0.06, 0);
      const p = g.attributes.position!;
      const height = 0.42 - i * 0.12;
      g.setAttribute('up', new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, k) => p.getY(k) / height), 1));
      return g;
    });
    const flame = new THREE.Mesh(mergeGeometries(flames), fire);
    flame.position.y = 0.53;
    flame.frustumCulled = false;
    flame.name = 'flame';
    this.add(wood, flame);
  }

  update(dt: number, time: number): void {
    this.time.value = time;
    this.flare.value *= Math.exp(-5 * dt);
  }
}

/** A small silver fish. */
export function driedFish(): THREE.Mesh {
  const body = paint(new THREE.SphereGeometry(0.1, 14, 8).scale(0.32, 0.55, 1.35), 0x9fb0bd);
  const tail = paint(new THREE.ConeGeometry(0.06, 0.1, 4).rotateX(Math.PI / 2).scale(0.25, 1.2, 1).translate(0, 0, -0.16), 0x71828f);
  return solidMesh([body, tail]);
}

/** Kael's rigging pack: a bundle with a coil of rope. */
export function riggingPack(): THREE.Mesh {
  return solidMesh([
    paint(new THREE.CapsuleGeometry(0.17, 0.26, 4, 12).rotateZ(Math.PI / 2).translate(0, 0.17, 0), 0x6b4a2d),
    paint(new THREE.TorusGeometry(0.15, 0.035, 6, 18).rotateX(Math.PI / 2).translate(0.02, 0.36, 0), 0xa58a5b),
    paint(new THREE.TorusGeometry(0.13, 0.03, 6, 18).rotateX(Math.PI / 2).translate(0.03, 0.41, 0.01), 0x9a7f52),
  ]);
}
