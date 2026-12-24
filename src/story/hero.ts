import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';
import { Bumper } from '../physics/contact';
import { GLIDER, startFlight, STEP, stepFlight, wrap, type FlightState, type Pilot } from '../physics/flightModel';
import { stillAir, windAt, type Thermal } from '../physics/wind';
import { WALK, Walker } from '../physics/walker';
import { ChaseCamera } from '../play/chaseCamera';
import type { FootWish } from '../play/controls';
import { FootCamera } from '../play/footCamera';
import { swellHeight } from '../rendering/sea';
import type { Figure } from './figures';
import type { Act } from './puppet';

/** Size of the pilot under the glider, as a ball, and how far the feet hang below its middle. */
const PILOT = 0.8, HANG = 0.75;
/** Slowest the glider leaves a deck. */
const LAUNCH = 11;
const HOOK = { fly: 0.28, swing: 1.05, sag: 1.4 };
const SWING = 0.5;

export interface Hold { /** Where the hook bites. */ at: THREE.Vector3; /** Where Kael lands. */ to: THREE.Vector3; /** Metres from which it can be thrown. */ reach: number }

const wish = { x: 0, z: 0, run: false, jump: false };
const hand = new THREE.Vector3(), end = new THREE.Vector3();

/** Kael: on foot, under the glider or on the rope, with the camera that belongs to each. */
export class Hero {
  mode: 'walk' | 'glide' | 'hook' = 'walk';
  readonly walker: Walker;
  readonly camera: FootCamera;
  /** Where Kael's feet are drawn. */
  readonly position = new THREE.Vector3();
  heading = 0;
  flight?: { state: FlightState; bumper: Bumper; chase: ChaseCamera; left: number; before: THREE.Vector3 };
  /** Rising air of the running scene. */
  thermals: readonly Thermal[] = [];
  /** Inside an updraft, 0 to 1. */
  lift = 0;
  /** What the scene allows. */
  mayGlide = false;
  hold?: Hold;
  /** Scenes may stop Kael and choose a pose. */
  still?: Act;
  armed = false;
  /** Seconds that a knock still lasts. */
  stunned = 0;
  /** Runs while a torch swing does. */
  swinging = Infinity;
  /** Speed of the last touchdown, and how often there was one. */
  landings = 0;
  readonly on: { opened?(): void; landed?(): void; hooked?(): void } = {};
  private rope = 0;
  private readonly ropeFrom = new THREE.Vector3();
  private readonly air = stillAir();
  private readonly line: THREE.Mesh;
  private strode = 0;
  private act: Act = 'idle';
  private actFor = 0;

  constructor(
    private readonly view: THREE.PerspectiveCamera, private readonly solids: Collider, readonly figure: Figure,
    private readonly glider: THREE.Object3D, private readonly calm: boolean,
  ) {
    this.walker = new Walker(solids);
    this.camera = new FootCamera(view, solids);
    this.line = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5), new THREE.MeshStandardNodeMaterial({ color: 0xa58a5b, roughness: 1 }));
    this.line.frustumCulled = false;
    this.object.add(figure.object, glider, this.line);
  }

  readonly object = new THREE.Group();

  /** Middle of the body. */
  get middle(): THREE.Vector3 {
    return end.copy(this.position).setY(this.position.y + 0.9);
  }

  /** Stand somewhere, with the camera behind. */
  put(at: THREE.Vector3, heading: number): void {
    this.mode = 'walk';
    this.flight = undefined;
    this.hold = this.still = undefined;
    this.armed = this.mayGlide = false;
    this.stunned = 0;
    this.lift = 0;
    this.swinging = Infinity;
    this.walker.put({ x: at.x, y: at.y + 0.4, z: at.z }, heading);
    this.heading = heading;
    this.position.set(this.walker.position.x, this.walker.position.y, this.walker.position.z);
    this.camera.cut(heading);
  }

  knock(from: { x: number; z: number }): void {
    const { x, z } = this.position;
    const away = Math.hypot(x - from.x, z - from.z) || 1;
    this.walker.push(((x - from.x) / away) * 4.2, 2.4, ((z - from.z) / away) * 4.2);
    this.stunned = 0.75;
    this.swinging = Infinity;
  }

  /** True when the hook can be thrown now. */
  get canHook(): boolean {
    return this.mode === 'walk' && !!this.hold && this.walker.grounded && this.position.distanceTo(this.hold.at) < this.hold.reach;
  }

  update(dt: number, time: number, feet: FootWish, pilot: Pilot | undefined): void {
    this.swinging += dt;
    this.stunned -= dt;
    if (this.mode === 'walk') this.walk(dt, time, feet);
    else if (this.mode === 'hook') this.swingAcross(dt, feet);
    if (this.mode === 'glide') this.glide(dt, time, pilot);
    this.draw(dt, time);
  }

  private walk(dt: number, time: number, feet: FootWish): void {
    const { walker, camera } = this;
    const free = !this.still && this.stunned <= 0;
    const slow = this.swinging < SWING ? 0.35 : 1;
    const [sin, cos] = [Math.sin(camera.yaw), Math.cos(camera.yaw)];
    // The camera looks along yaw; its right-hand side is (-cos, sin)
    wish.x = free ? (sin * feet.y - cos * feet.x) * slow : 0;
    wish.z = free ? (cos * feet.y + sin * feet.x) * slow : 0;
    wish.run = feet.run;
    wish.jump = free && feet.jump && !(this.mayGlide && walker.airborne > WALK.grace);
    const aim = walker.heading;
    walker.update(wish, dt);
    if (this.swinging < SWING || this.still) walker.heading = aim;
    if (free && feet.jump && this.mayGlide && !walker.grounded && walker.airborne > WALK.grace + 0.02) return this.open(time);
    if (free && feet.tool && this.canHook) return this.throwHook();
    const { velocity: v } = walker;
    const pace = Math.hypot(v.x, v.z);
    this.strode += pace * dt;
    this.heading = walker.heading;
    this.position.set(walker.position.x, walker.position.y, walker.position.z);
    camera.update(this.position, this.heading, Math.min(pace / WALK.run, 1), feet.turn, feet.tilt, dt);
  }

  /** Snap the glider open in mid-air. */
  private open(time: number): void {
    const { position: p, velocity: v } = this.walker;
    const start = { x: p.x, y: p.y + HANG, z: p.z };
    const heading = Math.hypot(v.x, v.z) > 1 ? Math.atan2(v.x, v.z) : this.walker.heading;
    const state = startFlight(start, heading, Math.max(LAUNCH, Math.hypot(v.x, v.z)));
    state.air.y = Math.max(v.y, -5);
    state.effort = 0;
    const chase = new ChaseCamera(this.view, this.solids, { ...start, heading, pitch: 0, bank: 0 }, this.calm, { distance: 7.5, height: 1.9, radius: 0.6, arrive: 0.9 });
    this.flight = { state, bumper: new Bumper(this.solids, start, PILOT), chase, left: 0, before: new THREE.Vector3(start.x, start.y, start.z) };
    this.mode = 'glide';
    this.glide(0, time, undefined);
    this.on.opened?.();
  }

  private glide(dt: number, time: number, pilot: Pilot | undefined): void {
    const { flight, air } = this;
    if (!flight) return;
    const { state: s, bumper, chase, before } = flight;
    let impact = 0;
    flight.left += Math.min(dt, 0.1);
    while (flight.left >= STEP) {
      flight.left -= STEP;
      before.set(s.position.x, s.position.y, s.position.z);
      windAt(s.position, air, this.thermals, []);
      const water = swellHeight(s.position.x, s.position.z, time);
      stepFlight(s, pilot ?? { pitch: 0, roll: 0, beat: 0, tuck: 0, flare: 0 }, air.wind, s.position.y - water, GLIDER);
      const speed = Math.hypot(s.air.x + s.wind.x, s.air.z + s.wind.z);
      bumper.resolve(s, water);
      impact = Math.max(impact, bumper.impact);
      if (bumper.floor > WALK.level) return this.touchDown(speed);
    }
    this.lift = air.thermal;
    const k = flight.left / STEP;
    this.heading = s.heading;
    this.position.set(before.x + (s.position.x - before.x) * k, before.y + (s.position.y - before.y) * k, before.z + (s.position.z - before.z) * k);
    chase.update({ x: this.position.x, y: this.position.y, z: this.position.z, heading: s.heading, pitch: s.pitch, bank: s.bank }, s, impact, (x, z) => swellHeight(x, z, time), time, dt);
  }

  private touchDown(speed: number): void {
    const { position: p, heading } = this.flight!.state;
    this.mode = 'walk';
    this.flight = undefined;
    this.lift = 0;
    this.landings++;
    const { walker } = this;
    walker.put({ x: p.x, y: p.y - PILOT + 0.05, z: p.z }, heading);
    const run = Math.min(speed, 7) * 0.8;
    walker.velocity.x = Math.sin(heading) * run;
    walker.velocity.z = Math.cos(heading) * run;
    this.camera.arrive(heading);
    this.on.landed?.();
  }

  private throwHook(): void {
    this.mode = 'hook';
    this.rope = 0;
    this.ropeFrom.copy(this.position);
    const { at } = this.hold!;
    this.walker.heading = this.heading = Math.atan2(at.x - this.position.x, at.z - this.position.z);
    this.on.hooked?.();
  }

  private swingAcross(dt: number, feet: FootWish): void {
    const { to } = this.hold!;
    this.rope += dt;
    const t = Math.min(Math.max(this.rope - HOOK.fly, 0) / HOOK.swing, 1);
    const along = t * t * (3 - 2 * t);
    // A dip and a rise, as on a swing
    this.position.lerpVectors(this.ropeFrom, to, along);
    this.position.y += Math.sin(along * Math.PI) * -HOOK.sag * (1 - along) + Math.sin(along * Math.PI) * 0.9 * along;
    this.camera.update(this.position, this.heading, 0.6, feet.turn, feet.tilt, dt);
    if (t < 1) return;
    this.mode = 'walk';
    this.walker.put({ x: to.x, y: to.y + 0.1, z: to.z }, this.heading);
  }

  private draw(dt: number, time: number): void {
    const { figure, glider, walker, line } = this;
    const pace = Math.hypot(walker.velocity.x, walker.velocity.z);
    const act: Act = this.mode === 'glide' ? 'glide' : this.mode === 'hook' ? 'hook' : this.still ? this.still
      : this.stunned > 0 ? 'stagger' : this.swinging < SWING ? 'swing' : walker.airborne > 0.16 ? 'air' : pace > 3.4 ? 'run' : pace > 0.25 ? 'walk' : 'idle';
    this.actFor = act === this.act ? this.actFor + dt : 0;
    this.act = act;
    figure.show({ act, progress: act === 'walk' || act === 'run' ? this.strode : act === 'swing' ? this.swinging / SWING : this.actFor, time, armed: this.armed }, dt);

    const { object: body } = figure;
    glider.visible = !!this.flight;
    if (this.flight) {
      const { state: s } = this.flight;
      body.rotation.set(-s.pitch, s.heading, s.bank, 'YXZ');
      glider.rotation.copy(body.rotation);
      // Kael hangs below the harness, hips level with the bar's ropes
      glider.position.copy(this.position).add(hand.set(0, 0.25, 0));
      body.position.copy(this.position).add(hand.set(0, -0.98, -0.42).applyEuler(body.rotation));
    } else {
      body.rotation.set(0, this.heading, 0, 'YXZ');
      body.position.copy(this.position);
    }
    // Backed into a corner, the camera would look at the inside of Kael's jacket
    body.visible = this.mode === 'glide' || this.view.position.distanceTo(end.copy(this.position).setY(this.position.y + 1.4)) > 0.95;
    line.visible = this.mode === 'hook';
    if (line.visible) {
      body.updateMatrixWorld(true);
      figure.hand.getWorldPosition(hand);
      end.copy(hand).lerp(this.hold!.at, Math.min(this.rope / HOOK.fly, 1));
      line.position.copy(hand);
      line.lookAt(end);
      line.scale.set(1, 1, Math.max(hand.distanceTo(end), 0.01));
    }
  }

  /** Turn on the spot, for example towards a lynx. */
  face(heading: number, share = 1): void {
    this.walker.heading += wrap(heading - this.walker.heading) * share;
    this.heading = this.walker.heading;
  }
}
