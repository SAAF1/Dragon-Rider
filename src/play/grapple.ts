import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import type { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import type { FlightState, Vec3 } from '../physics/flightModel';

/** Metres that the line reaches, how short it can be wound, and how fast the winch winds, in m/s. */
export const LINE = { reach: 105, least: 22, winds: 5 };
/** Directions in which it looks for stone: radians to the side of the nose, and up. */
const LOOKS = [[0.75, 0.05], [1.05, 0.05], [0.5, 0.1], [1.35, 0], [0.75, 0.4], [1.05, 0.45]] as const;

/** Keep a flyer on a line: where it would fly out of reach, it swings round instead and loses no speed. */
export function swing(s: FlightState, at: Vec3, length: number): boolean {
  const { position: p, air: v } = s, x = p.x - at.x, y = p.y - at.y, z = p.z - at.z, far = Math.hypot(x, y, z);
  if (far <= length || far < 1e-3) return false;
  const n = { x: x / far, y: y / far, z: z / far }, out = v.x * n.x + v.y * n.y + v.z * n.z;
  p.x = at.x + n.x * length; p.y = at.y + n.y * length; p.z = at.z + n.z * length;
  if (out <= 0) return true;
  const before = Math.hypot(v.x, v.y, v.z);
  v.x -= n.x * out; v.y -= n.y * out; v.z -= n.z * out;
  const k = before / Math.max(Math.hypot(v.x, v.y, v.z), 1e-3);
  // Hardly any speed is lost, but nobody is thrown backwards by a line that snaps tight
  if (k < 1.6) { v.x *= k; v.y *= k; v.z *= k; }
  return true;
}

/** The grappling line on Vael's winch. Hold the key: it bites into stone beside the way and Vael swings round it. Let go to fly on. */
export class Grapple {
  readonly object = new THREE.Group();
  /** The player holds the key. */
  wanted = false;
  /** Where the hook sits, for scenes that care. */
  hook?: Vec3 | undefined;
  /** 1 when the stone is on the right, -1 on the left. */
  side: 1 | -1 = 1;
  /** Hold on to these before any rock: a beacon, a wreck. */
  posts: readonly Vec3[] = [];
  private length = 0;
  private flown = 0;
  private was = false;
  private readonly rope: THREE.Mesh;
  private readonly claw: THREE.Mesh;
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor(private readonly dragon: Dragon, private readonly rocks: Collider) {
    this.rope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5), new THREE.MeshStandardNodeMaterial({ color: 0xa58a5b, roughness: 0.9 }));
    this.claw = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.7, 4), new THREE.MeshStandardNodeMaterial({ color: 0x4a4038, roughness: 0.45, metalness: 0.8 }));
    for (const mesh of [this.rope, this.claw]) mesh.frustumCulled = false;
    this.object.add(this.rope, this.claw);
    this.object.visible = false;
  }

  /** The line holds. */
  get held(): boolean {
    return !!this.hook && this.flown >= 1;
  }

  private find(s: FlightState): { at: Vec3; side: 1 | -1 } | undefined {
    const { position: p } = s;
    let best: { at: Vec3; side: 1 | -1 } | undefined, least = Infinity;
    const offer = (at: Vec3, worth: number) => {
      if (worth >= least) return;
      least = worth;
      best = { at, side: -Math.cos(s.heading) * (at.x - p.x) + Math.sin(s.heading) * (at.z - p.z) > 0 ? 1 : -1 };
    };
    for (const at of this.posts) {
      const far = Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z), ahead = Math.sin(s.heading) * (at.x - p.x) + Math.cos(s.heading) * (at.z - p.z);
      if (far < LINE.reach * 1.2 && ahead > -10) offer(at, far * 0.3);
    }
    for (const side of [1, -1] as const) for (const [turn, up] of LOOKS) {
      const a = s.heading - side * turn, end = { x: p.x + Math.sin(a) * LINE.reach, y: p.y + up * LINE.reach, z: p.z + Math.cos(a) * LINE.reach }, share = this.rocks.sweep(p, end, 0.4);
      // Leaning to one side says which stone is meant
      if (share < 0.98) offer({ x: p.x + (end.x - p.x) * share, y: p.y + (end.y - p.y) * share, z: p.z + (end.z - p.z) * share }, share * LINE.reach + (s.bank * side < -0.1 ? 60 : 0));
    }
    return best;
  }

  aim(s: FlightState, free: boolean, dt: number): void {
    const { wanted } = this;
    if (wanted && !this.was && free && !this.hook) {
      const found = this.find(s);
      if (found) {
        this.hook = found.at;
        this.side = found.side;
        this.flown = 0;
        audio.play('hook_throw', s.position);
      }
    }
    this.was = wanted;
    if (!this.hook) return;
    const before = this.flown, far = Math.hypot(this.hook.x - s.position.x, this.hook.y - s.position.y, this.hook.z - s.position.z);
    this.flown = Math.min(1, this.flown + (dt * 190) / Math.max(far, 1));
    if (before < 1 && this.flown >= 1) {
      this.length = far;
      audio.play('hook_catch', this.hook);
    }
    if (this.flown >= 1) this.length = Math.max(LINE.least, Math.min(this.length, far) - LINE.winds * dt);
    if (!wanted || !free || far > LINE.reach * 1.5) this.release();
  }

  release(): void {
    this.hook = undefined;
    this.object.visible = false;
  }

  pull(s: FlightState): void {
    if (this.held) swing(s, this.hook!, this.length);
  }

  draw(): void {
    const { hook, rope, claw, from, to, object } = this;
    object.visible = !!hook;
    if (!hook) return;
    (this.dragon.socket('socket_winch') ?? this.dragon.object).getWorldPosition(from);
    to.set(hook.x, hook.y, hook.z).sub(from).multiplyScalar(this.flown).add(from);
    rope.position.copy(from);
    rope.lookAt(to);
    rope.scale.set(1, 1, Math.max(from.distanceTo(to), 0.1));
    claw.position.copy(to);
    claw.quaternion.copy(rope.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
  }
}
