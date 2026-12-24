import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, float, mix, mx_noise_float, positionLocal, uniform, vec3 } from 'three/tsl';
import { HERO_LAYER } from '../rendering/atmosphere';
import { hasAsset, loadAsset } from '../world/assets';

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

const turn = new THREE.Quaternion();

/** Where a piece of the shell flies to, and how it lies there. */
interface Shard { piece: THREE.Group; from: THREE.Vector3; to: THREE.Vector3; lies: THREE.Quaternion; spin: THREE.Vector3; flight: number }

/** The obsidian egg with its glowing veins. glow is how bright they are, heat how close it is to breaking. */
export class Egg extends THREE.Group {
  readonly glow = { value: 0.4 };
  readonly heat = { value: 0 };
  private readonly broken = new THREE.Group();
  private readonly veins = new Set<THREE.MeshStandardMaterial>();
  private readonly shards: Shard[] = [];
  private jolt = 0;
  private open = 0;

  static async load(): Promise<Egg> {
    const [whole, shell] = await Promise.all([loadAsset('storm_egg'), loadAsset('storm_egg_shell')]);
    return new Egg(whole.scene, shell.scene);
  }

  private constructor(private readonly whole: THREE.Group, shell: THREE.Group) {
    super();
    for (const model of [whole, shell]) {
      model.traverse((node) => {
        if (/_LOD[1-9]$/.test(node.name)) node.visible = false;
        const m = (node as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m?.emissiveMap) this.veins.add(m);
      });
      heroShadows(model);
    }
    this.broken.add(shell);
    shell.updateMatrixWorld(true);
    const parts = shell.children.flatMap((node) => (node.name.startsWith('storm_egg_piece') ? [node] : []));
    const up = new THREE.Vector3(0, 1, 0), box = new THREE.Box3();
    parts.forEach((part, i) => {
      const piece = new THREE.Group();
      const from = box.setFromObject(part, true).getCenter(new THREE.Vector3());
      piece.position.copy(from);
      this.broken.add(piece);
      piece.updateMatrixWorld(true);
      piece.attach(part);
      const outwards = from.clone().setY(from.y - 0.21).normalize();
      // Spread all round by its place in the row; every third one lands on its back and shows the dark inside
      const angle = (i / parts.length) * Math.PI * 2 + Math.sin(i * 7.3) * 0.35, far = 0.42 + 0.3 * Math.abs(Math.sin(i * 4.1 + 1));
      const lies = new THREE.Quaternion().setFromAxisAngle(up, i * 2.4).multiply(new THREE.Quaternion().setFromUnitVectors(outwards, i % 3 === 1 ? up.clone().negate() : up));
      piece.quaternion.copy(lies);
      piece.updateMatrixWorld(true);
      const lift = from.y - box.setFromObject(piece, true).min.y;
      const to = new THREE.Vector3(Math.cos(angle) * far, lift - 0.008, Math.sin(angle) * far);
      this.shards.push({ piece, from, to, lies, spin: new THREE.Vector3(Math.sin(i * 3.1), Math.cos(i * 1.7), Math.sin(i * 5.3 + 1)).normalize(), flight: 0.5 + 0.06 * (i % 3) });
    });
    this.add(whole, this.broken);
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
    // With nobody inside, only a faint light stays in the seams
    this.glow.value = brightness * (0.25 + pulse) * (this.open ? 0.12 + 0.88 * Math.exp(-this.open / 1.5) : 1);
    for (const vein of this.veins) vein.emissiveIntensity = this.glow.value * 3 + this.heat.value;
    this.jolt *= Math.exp(-1.8 * dt);
    this.whole.rotation.set(Math.sin(time * 19) * 0.22 * this.jolt, 0, Math.sin(time * 23 + 1) * 0.26 * this.jolt);
    if (!this.open) return;
    this.open += dt;
    for (const { piece, from, to, lies, spin, flight } of this.shards) {
      const t = Math.min(this.open / flight, 1);
      // One low hop after the landing
      const after = THREE.MathUtils.clamp((this.open - flight) / 0.16, 0, 1);
      piece.position.lerpVectors(from, to, t);
      piece.position.y += 4 * t * (1 - t) * 0.3 + 4 * after * (1 - after) * 0.025;
      piece.quaternion.identity().slerp(lies, t).premultiply(turn.setFromAxisAngle(spin, (1 - t) * t * 7));
    }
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

/** A silverfin small enough to hand over: 32 cm, nose towards +z. */
export async function loadFish(): Promise<THREE.Object3D> {
  const { scene } = await loadAsset('silverfin');
  const body = scene.getObjectByName('silverfin_LOD0')!;
  body.removeFromParent();
  const size = new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3());
  const fish = new THREE.Group();
  fish.add(body);
  fish.scale.setScalar(0.32 / Math.max(size.x, size.y, size.z));
  heroShadows(fish);
  return fish;
}

/** Kael's rigging pack: a bundle with a coil of rope. */
export function riggingPack(): THREE.Mesh {
  return solidMesh([
    paint(new THREE.CapsuleGeometry(0.17, 0.26, 4, 12).rotateZ(Math.PI / 2).translate(0, 0.17, 0), 0x6b4a2d),
    paint(new THREE.TorusGeometry(0.15, 0.035, 6, 18).rotateX(Math.PI / 2).translate(0.02, 0.36, 0), 0xa58a5b),
    paint(new THREE.TorusGeometry(0.13, 0.03, 6, 18).rotateX(Math.PI / 2).translate(0.03, 0.41, 0.01), 0x9a7f52),
  ]);
}
