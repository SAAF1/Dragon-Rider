import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';
import { Bumper } from '../physics/contact';
import { GLIDER, idlePilot, setGroundVelocity, startFlight, STEP, stepFlight, wrap, type FlightState, type Pilot } from '../physics/flightModel';
import { stillAir, windAt, type Thermal } from '../physics/wind';
import { WALK, Walker } from '../physics/walker';
import { Spring } from '../dragon/spring';
import { ChaseCamera } from '../play/chaseCamera';
import type { FootWish } from '../play/controls';
import { FootCamera } from '../play/footCamera';
import type { Figure } from '../characters/figure';
import { swellHeight } from '../rendering/sea';
import { AIR } from '../light/worldField';
import { underFall } from '../world/terrainWater';
import type { Act, Person } from './person';

/** Size of the pilot under the glider, as a ball, and how far the feet hang below its middle. */
const PILOT = 0.8, HANG = 0.75;
/** Slowest the glider leaves a deck. */
const LAUNCH = 14;
/** Metres of open air needed below to open the glider. */
const ROOM = 3.5;
const HOOK = { fly: 0.28, swing: 1.05, rise: 1.3 };
const SWING = 0.5;
/** How quickly the body catches up with its feet, per second. */
const WEIGHT = 11;
const BOARDS = 0.008;
/** How a held flare brings the glider down onto a landing place: from how far, how high above it, and how firmly. */
const PERCH = { reach: 80, above: 38, grip: 2.4 };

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
  /** Where a flaring glider means to land. */
  perch?: THREE.Vector3;
  /** Scenes may stop Kael and choose a pose. */
  still?: Act;
  /** What Kael looks at. Without it the eyes wander. */
  gaze?: THREE.Vector3 | undefined;
  armed = false;
  /** Kael has a line, and how often they have nodded to one of somebody else's. */
  talking = false;
  nods = 0;
  /** Where the right hand goes, in the world. */
  reach?: THREE.Vector3 | undefined;
  /** Seconds that a knock still lasts. */
  stunned = 0;
  /** Runs while a torch swing does. */
  swinging = Infinity;
  /** Speed of the last touchdown, and how often there was one. */
  landings = 0;
  readonly on: { landed?(): void; hooked?(): void; caught?(): void; step?(): void } = {};
  private rope = 0;
  private fell = 0;
  private biting = false;
  private readonly ropeFrom = new THREE.Vector3();
  private readonly air = stillAir();
  private readonly line: THREE.Mesh;
  private strode = 0;
  private stepped = 0;
  private swings = 0;
  private resting = Infinity;
  /** What the body does with its weight, in degrees: forwards when it sets off, back when it stops, and into a turn. */
  private readonly pitch = new Spring(11, 0.55);
  private readonly roll = new Spring(9, 0.7);
  /** Radians per second. */
  private turning = 0;
  private faced = 0;
  /** Metres by which the body still lags behind a step that the feet have taken. */
  private lag = 0;
  private stood = 0;
  private readonly went = { x: 0, z: 0 };
  private readonly breeze = new THREE.Vector3();

  constructor(
    private readonly view: THREE.PerspectiveCamera, private readonly solids: Collider, readonly figure: Person,
    readonly glider: Figure, private readonly calm: boolean, rough?: Collider,
  ) {
    this.walker = new Walker(solids);
    this.camera = new FootCamera(view, solids, rough);
    this.line = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5), new THREE.MeshStandardNodeMaterial({ color: 0xa58a5b, roughness: 1 }));
    this.line.frustumCulled = false;
    this.object.add(figure.object, this.line);
    // Folded on the back until it is needed
    figure.socket('back').add(glider.object);
    glider.play('folded', { fade: 0 });
  }

  readonly object = new THREE.Group();
  /** Kael is elsewhere, such as on Vael's back, and moved by something else. */
  set away(yes: boolean) { this.object.visible = !yes; }
  /** Far end of the line when it is thrown from the glider. */
  tether?: THREE.Vector3;

  /** Middle of the body. */
  get middle(): THREE.Vector3 {
    return end.copy(this.position).setY(this.position.y + 0.9);
  }

  /** Stand somewhere, with the camera behind. */
  put(at: THREE.Vector3, heading: number): void {
    this.mode = 'walk';
    if (this.flight) this.glider.play('folded', { fade: 0 });
    this.flight = undefined;
    this.hold = this.still = this.perch = this.gaze = this.reach = undefined;
    this.armed = this.mayGlide = false;
    this.stunned = 0;
    this.lift = 0;
    this.swinging = Infinity;
    this.walker.put({ x: at.x, y: at.y + 0.4, z: at.z }, heading);
    this.heading = heading;
    this.position.set(this.walker.position.x, this.walker.position.y, this.walker.position.z);
    this.camera.cut(heading);
    this.camera.wary = false;
  }

  /** Begin in the air, under open wings. */
  launch(at: THREE.Vector3, heading: number, time: number): void {
    this.put(at, heading);
    this.mayGlide = true;
    this.walker.velocity.x = Math.sin(heading) * 14;
    this.walker.velocity.z = Math.cos(heading) * 14;
    this.open(time);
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
    this.draw(dt);
    AIR.drip(this.position, underFall(this.position), dt);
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
    wish.jump = free && feet.jump && !(this.mayGlide && walker.airborne > WALK.grace && this.clearBelow());
    const aim = walker.heading;
    walker.update(wish, dt);
    if (this.swinging < SWING || this.still) walker.heading = aim;
    if (free && feet.jump && this.mayGlide && !walker.grounded && walker.airborne > WALK.grace + 0.02 && this.clearBelow()) return this.open(time);
    if (free && feet.tool && this.canHook) return this.throwHook();
    const { velocity: v } = walker;
    const pace = Math.hypot(v.x, v.z);
    this.strode += pace * dt;
    this.resting += dt;
    // One footfall for each half round of the walking or running clip
    if (walker.grounded && this.strode - this.stepped > (pace > 3 ? 1.5 : 0.82)) {
      this.stepped = this.strode;
      this.on.step?.();
    }
    if (walker.grounded && this.fell > 0.35) {
      this.resting = 0;
      this.on.step?.();
    }
    this.fell = walker.grounded ? 0 : this.fell + dt;
    this.heading = walker.heading;
    this.position.set(walker.position.x, walker.grounded ? this.overBoards(walker.position.y, dt) : walker.position.y, walker.position.z);
    camera.update(this.position, this.heading, Math.min(pace / WALK.run, 1), feet.turn, feet.tilt, dt);
  }

  /** The body does not follow the feet into every gap between two planks: what is smaller than BOARDS is smoothed over. */
  private overBoards(y: number, dt: number): number {
    const last = this.position.y;
    if (Math.abs(last - y) > 0.25) return y;
    return THREE.MathUtils.clamp(last + (y - last) * (1 - Math.exp(-5 * dt)), y - BOARDS, y + BOARDS);
  }

  /** Enough air under the feet for the wings to catch. A hop on the deck is not. */
  private clearBelow(): boolean {
    const { x, y, z } = this.walker.position;
    return this.solids.sweep({ x, y: y + 0.4, z }, { x, y: y - ROOM, z }, 0.3) >= 1;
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
    this.glider.play('open', { fade: 0 });
    this.glide(0, time, undefined);
  }

  private glide(dt: number, time: number, pilot: Pilot | undefined): void {
    const { flight, air } = this;
    if (!flight) return;
    const { state: s, bumper, chase, before } = flight;
    let impact = 0;
    if (pilot) chase.aim.steer(pilot, s, dt, GLIDER);
    flight.left += Math.min(dt, 0.1);
    while (flight.left >= STEP) {
      flight.left -= STEP;
      before.set(s.position.x, s.position.y, s.position.z);
      windAt(s.position, air, this.thermals, []);
      const water = swellHeight(s.position.x, s.position.z, time);
      stepFlight(s, pilot ?? idlePilot(), air.wind, s.position.y - water, GLIDER);
      if (pilot && pilot.flare > 0.5) this.settle(s);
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

  /** A held flare near the landing place lets the glider down onto it, instead of floating over and past. */
  private settle(s: FlightState): void {
    const { perch } = this;
    if (!perch) return;
    const dx = perch.x - s.position.x, dz = perch.z - s.position.z, above = s.position.y - perch.y, far = Math.hypot(dx, dz);
    if (far > PERCH.reach || above < -1 || above > PERCH.above) return;
    const share = 1 - Math.exp(-PERCH.grip * STEP), pace = THREE.MathUtils.clamp(far * 0.55, 3, 21), left = Math.max(far / pace, 1);
    const to = (now: number, goal: number) => now + (goal - now) * share;
    setGroundVelocity(s, to(s.air.x + s.wind.x, (dx / Math.max(far, 1)) * pace), to(s.air.y + s.wind.y, -Math.max(above, 0) / left - 1.2), to(s.air.z + s.wind.z, (dz / Math.max(far, 1)) * pace));
  }

  private touchDown(speed: number): void {
    const { position: p, heading } = this.flight!.state;
    this.mode = 'walk';
    this.flight = undefined;
    this.glider.play('open', { fade: 0, rate: -1 });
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
    this.biting = false;
    this.ropeFrom.copy(this.position);
    const { at } = this.hold!;
    this.walker.heading = this.heading = Math.atan2(at.x - this.position.x, at.z - this.position.z);
    this.on.hooked?.();
  }

  private swingAcross(dt: number, feet: FootWish): void {
    const { to } = this.hold!;
    this.rope += dt;
    if (this.rope > HOOK.fly && !this.biting) {
      this.biting = true;
      this.on.caught?.();
    }
    const t = Math.min(Math.max(this.rope - HOOK.fly, 0) / HOOK.swing, 1);
    const along = t * t * (3 - 2 * t);
    this.position.lerpVectors(this.ropeFrom, to, along);
    this.position.y += Math.sin(along * Math.PI) * HOOK.rise;
    this.camera.update(this.position, this.heading, 0.6, feet.turn, feet.tilt, dt);
    if (t < 1) return;
    this.mode = 'walk';
    this.walker.put({ x: to.x, y: to.y + 0.1, z: to.z }, this.heading);
  }

  /** How the body leans, from what the feet did since the last picture. */
  private weigh(dt: number): void {
    const { walker, went } = this, { velocity: v } = walker;
    if (dt <= 0) return;
    const sin = Math.sin(this.heading), cos = Math.cos(this.heading), walks = this.mode === 'walk' && walker.grounded;
    const gain = walks ? ((v.x - went.x) * sin + (v.z - went.z) * cos) * WEIGHT : 0;
    const turn = wrap(this.heading - this.faced) / dt;
    // Whoever was put somewhere else did not turn
    this.turning += ((Math.abs(turn) < 25 ? turn : 0) - this.turning) * (1 - Math.exp(-12 * dt));
    this.pitch.toward(THREE.MathUtils.clamp(gain * 0.6, -13, 15), dt);
    this.roll.toward(walks ? THREE.MathUtils.clamp(-this.turning * Math.hypot(v.x, v.z) * 0.95, -13, 13) : 0, dt);
    const { y } = this.position, step = y - this.stood;
    this.lag = walks && this.stepping && Math.abs(step) < 0.6 ? this.lag - (Math.abs(step) > 0.03 ? step : 0) : 0;
    this.lag = THREE.MathUtils.clamp(this.lag * Math.exp(-11 * dt), -0.3, 0.3);
    this.stepping = walks;
    this.stood = y;
    this.faced = this.heading;
    // Not the last speed but a slower copy of it: at a wall the speed flickers from step to step
    const share = 1 - Math.exp(-WEIGHT * dt);
    went.x += (v.x - went.x) * share;
    went.z += (v.z - went.z) * share;
  }
  private stepping = false;

  private draw(dt: number): void {
    this.weigh(dt);
    const { figure, glider, walker, line } = this;
    const pace = Math.hypot(walker.velocity.x, walker.velocity.z);
    const act: Act = this.mode === 'glide' ? 'glide' : this.mode === 'hook' ? (this.rope < HOOK.fly + 0.25 ? 'hook' : 'fall') : this.still ? this.still
      : this.stunned > 0 ? 'stagger' : this.swinging < SWING ? 'swing' : walker.airborne > 0.16 ? (walker.velocity.y > 0.5 ? 'rise' : 'fall')
        : pace > 2.9 ? 'run' : pace > 0.25 ? 'walk' : this.resting < 0.45 ? 'land' : 'idle';
    figure.show({ act, pace, armed: this.armed, swings: this.swings, gaze: this.gaze, talking: this.talking, nods: this.nods, reach: this.reach, turning: this.turning }, dt);

    const { object: body } = figure;
    // It is on the back only when Kael means to fly
    glider.object.visible = this.mayGlide || !!this.flight;
    if (glider.finished && glider.playing === 'open') glider.play(this.flight ? 'soar' : 'folded', { fade: this.flight ? 0.3 : 0 });
    glider.update(dt, this.view);
    if (this.flight) {
      const { state: s } = this.flight;
      body.rotation.set(-s.pitch, s.heading, s.bank, 'YXZ');
      body.position.copy(this.position).add(hand.set(0, -0.98, -0.42).applyEuler(body.rotation));
    } else {
      body.rotation.set(THREE.MathUtils.degToRad(this.pitch.value), this.heading, THREE.MathUtils.degToRad(this.roll.value), 'YXZ');
      body.position.copy(this.position).setY(this.position.y + this.lag);
    }
    // Down among houses and rock there is less wind than aloft
    const { wind } = AIR;
    if (this.flight) this.breeze.set(-this.flight.state.air.x, -this.flight.state.air.y, -this.flight.state.air.z);
    else this.breeze.set(wind.value.x * 0.4 - walker.velocity.x, -walker.velocity.y, wind.value.y * 0.4 - walker.velocity.z);
    if (body.parent?.visible) figure.settle(act, this.breeze, dt);
    // Backed into a corner, the camera would look at the inside of Kael's jacket
    body.visible = this.mode === 'glide' || this.view.position.distanceTo(end.copy(this.position).setY(this.position.y + 1.4)) > 0.95;
    const far = this.mode === 'hook' ? this.hold!.at : this.tether;
    line.visible = !!far;
    if (far) {
      body.updateMatrixWorld(true);
      figure.socket('hand_R').getWorldPosition(hand);
      end.copy(hand).lerp(far, this.mode === 'hook' ? Math.min(this.rope / HOOK.fly, 1) : 1);
      line.position.copy(hand);
      line.lookAt(end);
      line.scale.set(1, 1, Math.max(hand.distanceTo(end), 0.01));
    }
  }

  /** Swing the torch. */
  swing(): void {
    this.swinging = 0;
    this.swings++;
  }

  /** Turn on the spot, for example towards a lynx. */
  face(heading: number, share = 1): void {
    this.walker.heading += wrap(heading - this.walker.heading) * share;
    this.heading = this.walker.heading;
  }
}
