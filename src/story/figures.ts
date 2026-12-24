import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { Figure, type PlayOptions } from '../characters/figure';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HERO_LAYER } from '../rendering/atmosphere';
import { loadAsset, pickLod } from '../world/assets';

/** Close things need the sharp shadow map as well. */
function heroShadows(object: THREE.Object3D): void {
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.castShadow = node.receiveShadow = true;
    node.frustumCulled = false;
    node.layers.enable(HERO_LAYER);
  });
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

/** Kael's canvas glider: snaps open, then soars. Folded, it is a pack on the back: two furled wings, strapped side by side. */
export class Glider extends Figure {
  private readonly wings: THREE.Object3D;
  private spread = 0.5;
  private closing = false;

  constructor(model: GLTF, private readonly pack: THREE.Object3D) {
    super('kael_glider', model);
    this.wings = this.object.children[0]!;
    this.detail = 1.8; // spread wide above Kael, it is what the picture shows
    heroShadows(pack);
    this.object.add(pack);
  }

  override play(name: string, options: PlayOptions = {}): void {
    this.closing = (options.rate ?? 1) < 0;
    super.play(name, options);
  }

  override update(dt: number, camera: THREE.Camera): void {
    const folded = this.playing === 'folded', { wings, pack } = this;
    // The wings come out of the pack small, and grow to their span as they open
    this.spread = folded ? 0.5 : this.spread + ((this.closing ? 0.5 : 1) - this.spread) * (1 - Math.exp(-9 * dt));
    wings.scale.setScalar(this.spread);
    wings.position.y = (this.spread - 1) * 0.62;
    wings.visible = !folded;
    pack.visible = folded;
    super.update(dt, camera);
    if (!folded) return;
    const level = pickLod(pack.getWorldPosition(spot).distanceTo(camera.position), PACK_AT);
    pack.traverse((node) => { const l = /_LOD(\d)$/.exec(node.name); if (l) node.visible = +l[1]! === level; });
  }
}
const PACK_AT = [3.4, 14] as const, spot = new THREE.Vector3();

export async function loadGlider(): Promise<Glider> {
  const [wings, pack] = await Promise.all([loadAsset('kael_glider'), loadAsset('glider_pack')]);
  return new Glider(wings, pack.scene);
}

const turn = new THREE.Quaternion();

/** Where a piece of the shell flies to, and how it lies there. */
interface Shard { piece: THREE.Group; from: THREE.Vector3; to: THREE.Vector3; lies: THREE.Quaternion; spin: THREE.Vector3; flight: number }

/** The obsidian egg with its glowing veins. glow is how bright they are, heat how close it is to breaking. */
export class Egg extends THREE.Group {
  readonly glow = { value: 0.4 };
  readonly heat = { value: 0 };
  /** How much room it takes up, in its own metres. */
  readonly shell = new THREE.Box3();
  private whole = new THREE.Group();
  private readonly broken = new THREE.Group();
  private readonly veins = new Set<THREE.MeshStandardMaterial>();
  private readonly shards: Shard[] = [];
  private jolt = 0;
  private open = 0;

  static async load(): Promise<Egg> {
    const egg = new Egg();
    await egg.fetch();
    return egg;
  }

  /** There is nothing to see before its models have come. */
  async fetch(): Promise<void> {
    const [{ scene: whole }, { scene: shell }] = await Promise.all([loadAsset('storm_egg'), loadAsset('storm_egg_shell')]);
    this.whole = whole;
    for (const model of [whole, shell]) {
      model.traverse((node) => {
        if (/_LOD[1-9]$/.test(node.name)) node.visible = false;
        const m = (node as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m?.emissiveMap) this.veins.add(m);
      });
      heroShadows(model);
      // The outside of each piece throws the shadow for its inside as well
      model.traverse((node) => {
        if (((node as THREE.Mesh).material as THREE.Material | undefined)?.name !== 'storm_egg_inner') return;
        node.castShadow = false;
        node.layers.disable(HERO_LAYER);
      });
    }
    this.shell.setFromObject(whole);
    this.broken.add(shell);
    shell.updateMatrixWorld(true);
    const parts = shell.children.flatMap((node) => (node.name.startsWith('storm_egg_piece') ? [node] : []));
    const up = new THREE.Vector3(0, 1, 0), box = new THREE.Box3();
    parts.forEach((part, i) => {
      part.traverse((node) => { node.castShadow = false; }); // they lie flat on the ground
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

/** The flare-torch: a pitch-soaked head. Its flame is drawn by effects/. */
export class Torch extends THREE.Group {
  constructor() {
    super();
    const v = (y: number) => new THREE.Vector3(0, y, 0);
    this.add(solidMesh([rod(v(-0.12), v(0.5), 0.022, 0x4a3220), paint(new THREE.CapsuleGeometry(0.05, 0.1, 4, 10).translate(0, 0.55, 0), 0x1c1410)]));
  }

  /** The top of the pitch-soaked head in the world, where the flame sits. */
  tip(out: THREE.Vector3): THREE.Vector3 {
    this.updateWorldMatrix(true, false);
    return out.set(0, 0.56, 0).applyMatrix4(this.matrixWorld);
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
