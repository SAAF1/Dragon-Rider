import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import type { Figure } from '../characters/figure';
import type { Rider } from '../characters/rider';
import { Spring } from '../dragon/spring';
import type { Collider } from '../physics/collider';
import { GLIDER, idlePilot, startFlight, STEP, stepFlight, wrap, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { stillAir } from '../physics/wind';
import { loadGlider } from '../story/figures';
import { ChaseCamera } from './chaseCamera';
import { curve, type Rail } from './rail';

/** Falling with arms and legs spread, and head first with everything tucked in. */
export const FALL = { spread: 46, dive: 72, steer: 15, jump: 7.5, G: 9.81 };
/** Seconds that Vael takes to get there, at most, and how near the sea or rock Kael may come before Vael needs no whistle. */
const CATCH = { least: 1.35, most: 2.7, soon: 2.5 };
/** Where Kael is caught, above Vael's middle. */
const SEAT = 1.05;

/** One step of a fall through still air. want: -1..1 to the right and forwards. */
export function fallStep(p: Vec3, v: Vec3, heading: number, want: { right: number; ahead: number; dive: number }, dt: number): void {
  const most = FALL.spread + (FALL.dive - FALL.spread) * want.dive, drag = FALL.G / (most * most), speed = Math.hypot(v.x, v.y, v.z);
  const sin = Math.sin(heading), cos = Math.cos(heading), push = FALL.steer * (1 - 0.5 * want.dive);
  v.x += (sin * want.ahead - cos * want.right) * push * dt;
  v.z += (cos * want.ahead + sin * want.right) * push * dt;
  v.y -= FALL.G * dt;
  // Sideways the air holds a spread body harder
  const flat = 1 - Math.min((drag * speed + 0.32) * dt, 1), down = 1 - Math.min(drag * speed * dt, 1);
  v.x *= flat; v.z *= flat; v.y *= down;
  p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
}

export type Leaping = 'no' | 'fall' | 'glide' | 'called';

const hang = new THREE.Vector3();
const contact = { distance: 0, x: 0, y: 0, z: 0 };
const still = stillAir();

/**
 * Kael off Vael's back: jumps clear, falls or glides, whistles, and is caught at full speed. FlightSession owns one and
 * asks it what Kael and Vael do for as long as they are apart, so it works in any flight.
 */
export class Leap {
  mode: Leaping = 'no';
  /** Kael's own flight: under the glider, or a stand-in that falls. */
  readonly state: FlightState = startFlight({ x: 0, y: 0, z: 0 }, 0, 10);
  /** Seconds since the jump, and in the present mode. */
  seconds = 0;
  since = 0;
  /** Vael came unasked, because there was no more air to fall through. */
  saved = false;
  /** What came of the last leap, for whoever keeps score. */
  readonly last = { fall: 0, speed: 0, saved: false, count: 0 };
  private chase?: ChaseCamera;
  private left = 0;
  private falling = 0;
  private readonly drawn = new THREE.Vector3();
  private readonly to: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly arriving: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly lie = new Spring(6, 0.9);
  private readonly lean = new Spring(6, 0.8);
  private readonly companion = idlePilot();
  private readonly want = { right: 0, ahead: 0, dive: 0 };
  private around = 0;
  private readonly hand = { x: 0, y: 0 };

  constructor(
    private readonly camera: THREE.PerspectiveCamera, private readonly rocks: Collider, private readonly rider: Rider, private readonly glider: Figure,
    private readonly stage: THREE.Object3D, private readonly calm: boolean,
  ) {
    // Folded on the back until it is needed, like the one Kael wears on foot
    rider.object.getObjectByName('socket_back')!.add(glider.object);
    glider.play('folded', { fade: 0 });
    glider.object.visible = false;
  }

  static async load(camera: THREE.PerspectiveCamera, rocks: Collider, rider: Rider, stage: THREE.Object3D, calm: boolean): Promise<Leap> {
    return new Leap(camera, rocks, rider, await loadGlider(), stage, calm);
  }

  get away(): boolean {
    return this.mode !== 'no';
  }

  /** Speed over the ground, ahead and to the right of where Kael faces. */
  get drift(): { ahead: number; right: number } {
    const { air: v, heading: h } = this.state;
    return { ahead: v.x * Math.sin(h) + v.z * Math.cos(h), right: -v.x * Math.cos(h) + v.z * Math.sin(h) };
  }

  /** Metres per second that Kael falls. */
  get sinking(): number {
    return -this.state.air.y;
  }

  /** Off the saddle, up and to the side. */
  jump(dragon: FlightState): boolean {
    if (this.away || dragon.stagger > 0.6) return false;
    const { state: s, rider } = this, { heading: h } = dragon;
    rider.release(this.stage);
    rider.play('jump', 0.06, 1.7);
    const p = rider.object.position;
    Object.assign(s, startFlight({ x: p.x, y: p.y + 0.9, z: p.z }, h, 10));
    Object.assign(s.air, { x: dragon.air.x + dragon.wind.x - Math.cos(h) * 2.5, y: Math.max(dragon.air.y, -6) + FALL.jump, z: dragon.air.z + dragon.wind.z + Math.sin(h) * 2.5 });
    this.mode = 'fall';
    this.seconds = this.since = this.falling = this.left = this.hand.x = this.hand.y = 0;
    this.saved = false;
    this.around = h;
    this.lie.settle(0.2); this.lean.settle(0);
    this.drawn.set(s.position.x, s.position.y, s.position.z);
    this.chase = new ChaseCamera(this.camera, this.rocks, { ...s.position, heading: h, pitch: 0, bank: 0 }, this.calm, { distance: 5.4, height: 1.6, radius: 0.6, arrive: 0.7 });
    audio.play('wing_flare', p, { speed: 1.2, gain: 0.8 });
    return true;
  }

  /** Snap the glider open, or fold it again. */
  spread(): void {
    const { state: s } = this;
    if (this.mode === 'fall' && this.since > 0.35) {
      const flat = Math.hypot(s.air.x, s.air.z);
      // The canvas turns a fall into speed ahead
      const speed = Math.min(Math.hypot(flat, s.air.y) * 0.8, 34), dip = -0.35;
      if (flat > 2) s.heading = Math.atan2(s.air.x, s.air.z);
      Object.assign(s.air, { x: Math.sin(s.heading) * Math.cos(dip) * speed, y: Math.sin(dip) * speed, z: Math.cos(s.heading) * Math.cos(dip) * speed });
      s.pitch = s.aim = dip; s.bank = s.bankRate = s.effort = s.stall = 0;
      this.become('glide');
      this.rider.play('glide', 0.25);
      this.glider.play('open', { fade: 0 });
      audio.play('glider_open', s.position);
    } else if (this.mode === 'glide' && this.since > 0.4) this.fold();
  }

  private fold(): void {
    this.become('fall');
    this.rider.play('fall', 0.3);
    this.glider.play('open', { fade: 0, rate: -1 });
    audio.play('glider_close', this.state.position);
  }

  /** Call Vael. */
  whistle(): boolean {
    if (this.mode !== 'fall' && this.mode !== 'glide') return false;
    if (this.mode === 'glide') this.fold();
    else if (this.since < 0.3) return false;
    this.become('called');
    audio.play('whistle', this.state.position);
    return true;
  }

  private become(mode: Leaping): void {
    this.mode = mode;
    this.since = 0;
  }

  /** The way on which Vael comes, from the moment of the whistle. */
  rescue(dragon: FlightState): Rail {
    const p = dragon.position, k = this.state.position, far = Math.hypot(p.x - k.x, p.y - k.y, p.z - k.z);
    const seconds = THREE.MathUtils.clamp(far / 52 + 0.95, CATCH.least, CATCH.most);
    this.foresee(seconds);
    const { to, arriving } = this, going = { x: dragon.air.x + dragon.wind.x, y: dragon.air.y + dragon.wind.y, z: dragon.air.z + dragon.wind.z };
    audio.vael('roar', p);
    // Folded like a falcon, and at the last moment everything opens
    return curve(p, going, to, arriving, seconds, { tuck: (t) => (t < seconds - 0.55 ? 1 : 0), effort: () => 0.1, flare: (t) => (t > seconds - 0.3 ? 0.35 : 0) });
  }

  /** Where Kael will be, and how fast Vael should come up from below. */
  private foresee(seconds: number): void {
    const { position, air, heading } = this.state, p = { ...position }, v = { ...air }, idle = { right: 0, ahead: 0, dive: 0 };
    for (let t = 0; t < seconds; t += 1 / 30) fallStep(p, v, heading, idle, Math.min(1 / 30, seconds - t));
    Object.assign(this.to, { x: p.x, y: p.y - SEAT, z: p.z });
    const flat = Math.max(Math.hypot(v.x, v.z), 0.1), on = flat > 3 ? Math.atan2(v.x, v.z) : heading, pace = Math.max(flat, 24);
    Object.assign(this.arriving, { x: Math.sin(on) * pace, y: v.y * 0.62, z: Math.cos(on) * pace });
  }

  /** What Vael does alone: circles while Kael glides, keeps close above while Kael falls. */
  alone(dragon: FlightState, dt: number): Pilot {
    const { companion: c, state: s } = this, p = dragon.position, k = s.position;
    this.around += dt * 0.55;
    const gliding = this.mode === 'glide', wide = gliding ? 46 : 24;
    const to = { x: k.x + s.air.x * 0.8 + Math.sin(this.around) * wide, y: k.y + (gliding ? 20 : 30) + s.air.y * 0.7, z: k.z + s.air.z * 0.8 + Math.cos(this.around) * wide };
    const dx = to.x - p.x, dy = to.y - p.y, dz = to.z - p.z, off = wrap(Math.atan2(dx, dz) - dragon.heading), climb = Math.atan2(dy, Math.hypot(dx, dz));
    c.roll = THREE.MathUtils.clamp(-off * 2, -1, 1);
    c.pitch = THREE.MathUtils.clamp(climb, -1, 1);
    c.tuck = climb < -0.6 ? 1 : 0;
    c.beat = climb > 0 || Math.hypot(dx, dz) > 60 ? 1 : 0;
    c.flare = c.gust = 0;
    return c;
  }

  /**
   * One frame of Kael on their own. ground: height of the sea. left: seconds until Vael arrives, once called.
   * Returns true when Vael has them.
   */
  update(pilot: Pilot, sea: (x: number, z: number) => number, left: number | undefined, time: number, dt: number): 'on' | 'caught' | 'help' {
    const { state: s, rider, want, glider, drawn } = this;
    this.seconds += dt;
    this.since += dt;
    if (this.mode === 'called' && left === undefined) return this.land();
    const steady = this.mode === 'called' ? 0 : 1;
    // In a fall the mouse is a hand held into the wind, which comes back by itself
    const { hand } = this, { look } = pilot, push = (now: number, by: number) => THREE.MathUtils.clamp(now * Math.exp(-1.1 * dt) + by * 1.6, -1, 1);
    hand.x = push(hand.x, -(look?.x ?? 0)); hand.y = push(hand.y, look?.y ?? 0);
    want.right = THREE.MathUtils.clamp(pilot.roll + hand.x, -1, 1) * steady; want.ahead = THREE.MathUtils.clamp(pilot.pitch + hand.y, -1, 1) * -steady; want.dive += ((this.mode === 'fall' ? pilot.tuck : 0) - want.dive) * (1 - Math.exp(-4 * dt));
    if (this.mode === 'glide') {
      this.chase!.aim.steer(pilot, s, dt, GLIDER);
      this.left += dt;
      while (this.left >= STEP) {
        this.left -= STEP;
        stepFlight(s, pilot, still.wind, s.position.y - sea(s.position.x, s.position.z), GLIDER);
      }
    } else {
      this.falling += dt;
      fallStep(s.position, s.air, s.heading, want, dt);
      const flat = Math.hypot(s.air.x, s.air.z);
      s.airspeed = Math.hypot(flat, s.air.y);
      s.bank += (want.right * 0.5 - s.bank) * (1 - Math.exp(-4 * dt));
      s.pitch = Math.atan2(s.air.y, Math.max(flat, 9));
    }
    this.bounce();
    if (this.mode === 'called') this.foresee(Math.max(left ?? 0, 0));

    // How the body lies: upright off the saddle, then flat on the wind, head down in a dive
    const { object: body } = rider;
    drawn.set(s.position.x, s.position.y, s.position.z);
    if (this.mode === 'glide') {
      body.rotation.set(-s.pitch, s.heading, s.bank, 'YXZ');
      body.position.copy(drawn).add(hang.set(0, -0.98, -0.42).applyEuler(body.rotation));
      this.lie.settle(0.5);
    } else {
      if (this.seconds > 0.45 && !rider.playing('fall')) rider.play('fall', 0.35);
      const reach = this.mode === 'called' && (left ?? 9) < 0.4;
      const lie = this.lie.toward(reach ? 0.1 : Math.min(0.25 + this.sinking / 26, 1.15) + want.dive * 0.75, dt), lean = this.lean.toward(want.right * 0.6, dt);
      body.rotation.set(lie, s.heading, lean, 'YXZ');
      // Turned about the belly, not the feet
      body.position.copy(drawn).sub(hang.set(0, 0.95, 0).applyEuler(body.rotation));
    }
    glider.object.visible = true;
    if (glider.finished && glider.playing === 'open') glider.play(this.mode === 'glide' ? 'soar' : 'folded', { fade: this.mode === 'glide' ? 0.3 : 0 });
    body.updateMatrixWorld(true);
    rider.step(dt);
    glider.update(dt, this.camera);
    this.chase!.update({ x: drawn.x, y: drawn.y, z: drawn.z, heading: s.heading, pitch: this.mode === 'glide' ? s.pitch : Math.max(s.pitch, -0.95), bank: s.bank }, s, 0, sea, time, dt);

    const down = Math.max(-s.air.y, 1), over = s.position.y - sea(s.position.x, s.position.z);
    const low = over < down * CATCH.soon + 12 || this.rocks.sweep(s.position, { x: s.position.x + s.air.x * 1.6, y: s.position.y + s.air.y * CATCH.soon - 6, z: s.position.z + s.air.z * 1.6 }, 2) < 1;
    if (low && (this.mode === 'fall' || (this.mode === 'glide' && over < 24)) && this.seconds > 0.8) {
      this.saved = true;
      return 'help';
    }
    return 'on';
  }

  /** Keep Vael in the picture as it comes. */
  watch(at: Vec3 | undefined): void {
    if (this.chase) this.chase.interest = at;
  }

  /** Stone turns a fall aside and takes most of its speed. */
  private bounce(): void {
    const { position: p, air: v } = this.state;
    if (!this.rocks.nearest(p, 1.1, contact)) return;
    const out = 1.1 - contact.distance, into = v.x * contact.x + v.y * contact.y + v.z * contact.z;
    p.x += contact.x * out; p.y += contact.y * out; p.z += contact.z * out;
    if (into < 0) { v.x -= contact.x * into * 1.4; v.y -= contact.y * into * 1.4; v.z -= contact.z * into * 1.4; }
  }

  private land(): 'caught' {
    const { last, rider, state: s } = this;
    Object.assign(last, { fall: this.falling, speed: Math.hypot(s.air.x, s.air.y, s.air.z), saved: this.saved, count: last.count + 1 });
    this.mode = 'no';
    this.glider.object.visible = false;
    rider.regain();
    return 'caught';
  }

  /** Back in the saddle at once, for a new start. */
  end(): void {
    if (!this.away) return;
    this.mode = 'no';
    this.glider.object.visible = false;
    this.rider.regain(0);
  }

  /** Where Kael is, and the way there from a place a little behind, for the picture. */
  get at(): THREE.Vector3 {
    return this.drawn;
  }
}
