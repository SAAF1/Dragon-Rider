import * as THREE from 'three/webgpu';
import type { Collider, Contact } from '../physics/collider';
import { wrap, type Vec3 } from '../physics/flightModel';

/** The near plane is 0.25 m away on foot, so rock may come this close to the camera. */
export const FOOT_NEAR = 0.25;
const RADIUS = 0.42;
const DISTANCE = 4.3;
const HEIGHT = 1.55;
const FOV = 60;
/** Metres kept from rough rock, unless that would bring the camera closer than this to the walker. */
const BERTH = 1.6, CLOSE = 1.9;
/** Metres of open air wanted above the line of sight, and the tilt from which the camera looks where there is less. */
const ROOF = 1, STOOP = 0.06;
/** Open air that the camera needs round itself, and the thickness up to which a thing may stand between it and the walker: posts, ropes, beams. */
const ROOM = 0.32, THIN = 0.5;
/** How far to either side of a thin thing the view has to be clear. */
const PAST = 0.55;
/** Seconds without a hand on the camera until it drifts back behind the walker. */
const PATIENCE = 1.4;

const body = new THREE.Vector3(), pivot = new THREE.Vector3(), goal = new THREE.Vector3(), eye = new THREE.Vector3(), look = new THREE.Vector3(), way = new THREE.Vector3();
const aside = new THREE.Vector3();
const touch: Contact = { distance: 0, x: 0, y: 0, z: 0 };
const matrix = new THREE.Matrix4();
const facing = new THREE.Quaternion();

/** fov is the lens, in degrees. push: metres per second that the camera creeps towards what it looks at. */
export interface Shot { from: THREE.Vector3; at: THREE.Vector3; fov?: number; push?: number; cut?: boolean }

/** Looks over the shoulder of someone on foot. It pulls in before rock could come between. */
export class FootCamera {
  /** Where the camera looks, as a heading. */
  yaw = 0;
  private tilt = -0.16;
  private reach = DISTANCE;
  private untouched = PATIENCE;
  private lift = 0;
  private readonly from = new THREE.Vector3();
  private readonly fromFacing = new THREE.Quaternion();
  private fromFov = FOV;
  private age = Infinity;
  private blend = 0.8;
  private shotShare = 0;
  /** The next shot has nothing to glide over from. */
  private fresh = true;
  private readonly shotFrom = new THREE.Vector3();
  private readonly shotAt = new THREE.Vector3();
  /** A view for a quiet moment. The camera eases to it and back, or cuts to it like a film. */
  shot?: Shot | undefined;
  private shown?: Shot | undefined;
  private shotFov = FOV;

  /** Something worth watching, for example in a fight. The camera turns to it sooner, and stands where it sees both it and the walker. */
  attend?: number | undefined;
  private beside = 0;
  /** Among natural rock, which is drawn up to a metre and a half rougher than it is felt: keep well away from it. */
  wary = false;
  private back = 1;
  /** Seconds for which something has stood between the camera and the walker. */
  private hidden = 0;
  /** 0..1: how much of the walker's height there is room for. */
  private upright = 1;
  /** 0..1: how far the camera stoops under a low roof. */
  private stoop = 0;

  /** rough: natural rock, for scenes that are wary of it. */
  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly solids: Collider, private readonly rough = solids) {}

  /** How often it has cut, for whoever smooths the picture over time. */
  cuts = 0;

  /** Cut to a place behind someone who looks along yaw. */
  cut(yaw: number, tilt = -0.16): void {
    this.cuts++;
    this.yaw = yaw;
    this.tilt = tilt;
    this.reach = DISTANCE;
    this.lift = this.shotShare = this.stoop = 0;
    // Nothing to glide in from
    this.hidden = 1;
    this.shot = undefined;
    this.fresh = true;
    this.age = Infinity;
  }

  /** Travel there from wherever the camera is now. */
  arrive(yaw: number, seconds = 0.8): void {
    this.cut(yaw);
    this.cuts--;
    this.glide(seconds);
  }

  private glide(seconds: number): void {
    this.from.copy(this.camera.position);
    this.fromFacing.copy(this.camera.quaternion);
    this.fromFov = this.camera.fov;
    this.age = 0;
    this.blend = seconds;
  }

  /** How far to one side of the line to a foe the camera should stand: never square behind the walker, and where rock leaves the most room. */
  private clearest(feet: Vec3): number {
    let best = -Infinity, choice = this.beside;
    for (const side of [0.42, -0.42, 0.8, -0.8, 1.25, -1.25]) {
      const yaw = this.attend! + side, far = DISTANCE * 1.12;
      body.set(feet.x, feet.y + HEIGHT, feet.z);
      goal.set(feet.x - Math.sin(yaw) * far, feet.y + HEIGHT + 0.7, feet.z - Math.cos(yaw) * far);
      const worth = this.rough.sweep(body, goal, BERTH) * 2 - Math.abs(side) * 0.5 + (side === this.beside ? 0.45 : 0);
      if (worth > best) [best, choice] = [worth, side];
    }
    return this.beside = choice;
  }

  /** Metres of open air round a place, up to RADIUS. */
  private room(p: THREE.Vector3): number {
    return this.solids.nearest(p, RADIUS, touch) ? touch.distance : RADIUS;
  }

  /** False if only a post, a rope or a beam stands between the camera, so far out, and the walker: thin, and with a clear view past it on both sides. */
  private blocked(out: number, distance: number, free: number, ball: number): boolean {
    eye.copy(pivot).lerp(goal, out / distance);
    const inwards = this.room(eye) < ball ? 0 : this.solids.sweep(eye, pivot, ball) * out;
    if (out - inwards - free > THIN + ball * 2) return true;
    const past = (x: number, y: number, z: number) => this.solids.sweep(body.set(pivot.x + x, pivot.y + y, pivot.z + z), way.set(eye.x + x, eye.y + y, eye.z + z), 0.05) === 1;
    const x = Math.cos(this.yaw) * PAST, z = -Math.sin(this.yaw) * PAST;
    return !(past(x, 0, z) && past(-x, 0, -z)) && !(past(0, PAST, 0) && past(0, -PAST, 0));
  }

  /** Room beside a post or a corner that the camera would touch so far out: the step there is left in aside. */
  private slide(at: number, distance: number): boolean {
    const near = this.room(eye.copy(pivot).lerp(goal, at / distance));
    aside.set(0, 0, 0);
    if (near >= ROOM) return true;
    if (near < 0.02) return false;
    aside.set(touch.x, touch.y, touch.z).multiplyScalar(ROOM - near);
    if (this.room(eye.add(aside)) > ROOM - 0.02) return true;
    aside.set(0, 0, 0);
    return false;
  }

  /** The furthest place, no further out than from and no nearer than to, where the camera is not inside or against something. */
  private clear(from: number, to: number, distance: number): number {
    if (this.slide(from, distance)) return from;
    const room = (at: number) => this.room(eye.copy(pivot).lerp(goal, at / distance));
    let at = from, tight = from;
    for (let i = 0; i < 40 && at > to; i++) {
      const here = room(at);
      if (here >= ROOM) {
        // Back out to the very edge, or the camera would tremble against what it leans on
        for (let k = 0; k < 7 && tight > at; k++) {
          const middle = (at + tight) / 2;
          if (room(middle) >= ROOM) at = middle; else tight = middle;
        }
        return at;
      }
      tight = at;
      at -= Math.max(0.03, ROOM - here);
    }
    return Math.max(at, to);
  }

  /** feet is the walker, heading where they face, and moving how much of a run they are in. turn and tilt come from the player. */
  update(feet: Vec3, heading: number, moving: number, turn: number, tilt: number, dt: number): void {
    const { camera } = this;
    const follow = (rate: number) => 1 - Math.exp(-rate * dt);
    this.yaw = wrap(this.yaw + turn);
    this.tilt = Math.max(-1.1, Math.min(0.6, this.tilt + tilt));
    this.untouched = turn || tilt ? 0 : this.untouched + dt;
    if (this.attend !== undefined && this.untouched > 0.6) this.yaw = wrap(this.yaw + wrap(this.attend + this.clearest(feet) - this.yaw) * follow(3));
    this.back += ((this.attend === undefined ? 1 : 1.12) - this.back) * follow(2);
    const distance = DISTANCE * this.back;
    const off = wrap(heading - this.yaw);
    // Walking towards the camera is no reason to swing it round
    if (this.attend === undefined && this.untouched > PATIENCE && moving > 0.1 && Math.abs(off) < 2.3) {
      this.yaw += off * follow(1.7 * moving);
      this.tilt += (-0.16 - this.tilt) * follow(0.8 * moving);
    }
    // Steps and small hops should not shake the view
    this.lift += (feet.y - this.lift) * follow(11);
    const height = this.lift = Math.abs(this.lift - feet.y) > 6 ? feet.y : feet.y + Math.max(-0.4, Math.min(0.4, this.lift - feet.y));
    body.set(feet.x, height + 0.85, feet.z);
    pivot.set(feet.x, height + HEIGHT, feet.z);
    const upright = this.solids.sweep(body, pivot, 0.2);
    this.upright = dt ? this.upright + (upright - this.upright) * follow(7) : upright;
    pivot.lerpVectors(body, pivot, this.upright);
    const aim = (tilt: number) => goal.set(-Math.sin(this.yaw) * Math.cos(tilt), -Math.sin(tilt), -Math.cos(this.yaw) * Math.cos(tilt)).multiplyScalar(distance).add(pivot);
    // Rock is drawn rougher than it is felt, so a roof just above the line of sight can hang into the picture. Look from lower down
    aim(this.tilt).y += ROOF;
    const low = this.solids.sweep(body.copy(pivot).setY(pivot.y + ROOF), goal, RADIUS) < 1;
    this.stoop += ((low ? 1 : 0) - this.stoop) * follow(low ? 5 : 1.5);
    aim(this.tilt + Math.max(STOOP - this.tilt, 0) * this.stoop);
    // A post beside the walker's head must not count as a wall before the camera
    const ball = Math.min(RADIUS, Math.max(0.08, this.room(pivot) * 0.9));
    let free = Math.max(0.25, this.solids.sweep(pivot, goal, ball) * distance);
    const out = Math.min(this.reach, distance);
    if (free < out && !this.blocked(out, distance, free, ball)) free = distance;
    if (this.wary) free = Math.min(free, Math.max(CLOSE, this.rough.sweep(pivot, goal, BERTH) * distance));
    // What only covers the view for an instant is let pass. What stays brings the camera in, gently at first
    this.hidden = free < this.reach - 0.02 ? this.hidden + dt : 0;
    this.reach += (free - this.reach) * follow(free < this.reach ? 14 * THREE.MathUtils.clamp((this.hidden - 0.06) / 0.25, 0, 1) : 3);
    const wanted = this.reach;
    this.reach = this.clear(wanted, 0.25, distance);
    // Something solid came in between, such as the deck when Kael drops off its edge: a quick glide past it and no cut
    if (wanted - this.reach > 0.45 && this.age >= this.blend && this.shotShare < 0.02 && dt) this.glide(0.28);
    eye.copy(pivot).lerp(goal, this.reach / distance).add(aside);
    look.copy(pivot).lerp(goal, -1);

    this.shotShare += ((this.shot ? 1 : 0) - this.shotShare) * follow(2.2);
    this.fresh ||= !this.shot && this.shotShare < 0.02;
    const { shot } = this;
    if (shot) {
      const anew = shot !== this.shown;
      if (anew && shot.cut) { this.shotShare = 1; this.cuts++; }
      if (this.fresh || (anew && shot.cut)) { this.shotFrom.copy(shot.from); this.shotAt.copy(shot.at); this.shotFov = shot.fov ?? FOV; this.fresh = false; }
      if (shot.push) shot.from.addScaledVector(way.copy(shot.at).sub(shot.from).normalize(), shot.push * dt);
      this.shotFrom.lerp(shot.from, follow(2)); this.shotAt.lerp(shot.at, follow(2.5));
      this.shotFov += ((shot.fov ?? FOV) - this.shotFov) * follow(2);
    }
    this.shown = shot;
    let lens = FOV;
    if (this.shotShare > 0.001) {
      const share = THREE.MathUtils.smoothstep(this.shotShare, 0, 1);
      eye.lerp(this.shotFrom, share);
      look.lerp(this.shotAt, share);
      lens = FOV + (this.shotFov - FOV) * share;
    }

    facing.setFromRotationMatrix(matrix.lookAt(eye, look, THREE.Object3D.DEFAULT_UP));
    let fov = lens;
    this.age += dt;
    if (this.age < this.blend) {
      const share = THREE.MathUtils.smootherstep(this.age / this.blend, 0, 1);
      eye.lerpVectors(this.from, eye, share);
      facing.slerpQuaternions(this.fromFacing, facing, share);
      fov = THREE.MathUtils.lerp(this.fromFov, lens, share);
    }
    camera.position.copy(eye);
    camera.quaternion.copy(facing);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }
}
