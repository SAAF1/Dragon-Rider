import type { Collider, Contact } from './collider';
import type { Vec3 } from './flightModel';

/** Someone on foot, as a stack of three balls. Pure numbers in metres and seconds. */
export const WALK = {
  radius: 0.34,
  /** Middles of the balls above the feet. */
  balls: [0.34, 0.85, 1.36],
  walk: 2,
  run: 5.4,
  /** How fast speed is gained and lost on the ground, and steered in the air, in m/s per second. */
  grip: 34,
  airGrip: 9,
  gravity: 16,
  /** Apex a little over a metre. */
  jump: 5.9,
  /** Ledges up to this high are climbed without a jump. */
  step: 0.55,
  /** Ground no steeper than this can be stood on, as the upward part of its normal. */
  level: 0.64,
  terminal: 45,
  /** A jump still counts this many seconds after walking off an edge, or before touching down. */
  grace: 0.12,
} as const;

export interface Wish {
  /** Wanted direction over the ground, at most 1 long. */
  x: number; z: number;
  run: boolean;
  jump: boolean;
}

const contact: Contact = { distance: 0, x: 0, y: 0, z: 0 };
const ball = { x: 0, y: 0, z: 0 };
/** Longest move per step, so that nobody passes through a thin plank. */
const STRIDE = 1 / 90;
/** Metres of air left between a walker and whatever they touch. */
const SKIN = 1e-4;

export class Walker {
  /** Where the feet are. */
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  heading = 0;
  grounded = false;
  /** Seconds since the ground was last touched. */
  airborne = 0;
  /** Downward speed at the last landing. */
  landed = 0;
  private jumpWanted = Infinity;
  private jumped = false;

  constructor(private readonly solids: Collider) {}

  put(at: Vec3, heading = this.heading): void {
    Object.assign(this.position, at);
    this.velocity.x = this.velocity.y = this.velocity.z = 0;
    this.heading = heading;
    this.airborne = 0;
    this.jumpWanted = Infinity;
    this.settle(1.5);
  }

  /** A shove, for example from a pouncing lynx. */
  push(x: number, y: number, z: number): void {
    this.velocity.x = x; this.velocity.y = y; this.velocity.z = z;
    this.grounded = false;
    this.airborne = WALK.grace;
  }

  update(wish: Wish, dt: number): void {
    if (wish.jump) this.jumpWanted = 0;
    for (let left = dt; left > 1e-9; left -= STRIDE) this.step(wish, Math.min(left, STRIDE));
  }

  private step(wish: Wish, dt: number): void {
    const { position: p, velocity: v } = this;
    const pace = wish.run ? WALK.run : WALK.walk;
    const grip = (this.grounded ? WALK.grip : WALK.airGrip) * dt;
    const long = Math.max(Math.hypot(wish.x, wish.z), 1);
    const dx = (wish.x / long) * pace - v.x, dz = (wish.z / long) * pace - v.z;
    // In the air, letting go keeps the speed
    const idle = Math.hypot(wish.x, wish.z) < 0.05;
    const share = Math.min(1, grip / Math.max(Math.hypot(dx, dz), 1e-6)) * (idle && !this.grounded ? 0.1 : 1);
    v.x += dx * share; v.z += dz * share;
    if (!idle) {
      const off = Math.atan2(wish.x, wish.z) - this.heading;
      this.heading += Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-12 * dt));
    }

    this.jumpWanted += dt;
    if (this.jumpWanted < WALK.grace && this.airborne < WALK.grace && !this.jumped) {
      v.y = WALK.jump;
      this.grounded = false;
      this.jumped = true;
      this.airborne = WALK.grace;
      this.jumpWanted = Infinity;
    }
    if (!this.grounded) v.y = Math.max(v.y - WALK.gravity * dt, -WALK.terminal);

    const from = { x: p.x, y: p.y, z: p.z };
    const [gx, gz] = [v.x * dt, v.z * dt];
    p.x += gx; p.y += v.y * dt; p.z += gz;
    const falling = v.y;
    let floor = this.pushOut();
    const wanted = Math.hypot(gx, gz);
    if (wanted > 1e-4) {
      const made = ((p.x - from.x) * gx + (p.z - from.z) * gz) / wanted;
      if (made < wanted * 0.6 && this.climb(from, gx / wanted, gz / wanted, wanted)) floor = 1;
    }
    if (this.grounded && floor < WALK.level && !this.jumped) floor = this.settle(0.3) ? 1 : 0;

    const stands = floor >= WALK.level && v.y <= 0.01;
    if (stands) {
      if (!this.grounded) this.landed = -falling;
      v.y = 0;
      this.airborne = 0;
      this.jumped = false;
    } else this.airborne += dt;
    this.grounded = stands;
  }

  /** Move out of everything solid. Returns how level the best footing was. */
  private pushOut(): number {
    const { position: p, velocity: v } = this;
    let floor = 0;
    for (let pass = 0; pass < 5; pass++) {
      let clear = true;
      for (const up of WALK.balls) {
        ball.x = p.x; ball.y = p.y + up; ball.z = p.z;
        if (!this.solids.nearest(ball, WALK.radius, contact)) continue;
        clear = false;
        const out = WALK.radius - contact.distance + SKIN;
        const ground = up === WALK.balls[0] && contact.y >= WALK.level;
        // Level ground only lifts, or everyone would creep down gentle slopes
        if (ground) p.y += out / contact.y;
        else { p.x += contact.x * out; p.y += contact.y * out; p.z += contact.z * out; }
        const into = v.x * contact.x + v.y * contact.y + v.z * contact.z;
        if (into < 0 && !ground) { v.x -= contact.x * into; v.y -= contact.y * into; v.z -= contact.z * into; }
        if (up === WALK.balls[0]) floor = Math.max(floor, contact.y);
      }
      if (clear) break;
    }
    return floor;
  }

  /** Up onto a low ledge that stopped the last move, if there is room and level footing on top. */
  private climb(from: Vec3, x: number, z: number, wanted: number): boolean {
    if (this.velocity.y > 2) return false;
    const { position: p } = this;
    const stuck = { x: p.x, y: p.y, z: p.z };
    const reach = wanted + 0.12;
    Object.assign(p, { x: from.x + x * reach, y: from.y + WALK.step, z: from.z + z * reach });
    if (this.free() && this.settle(WALK.step + 0.05) && p.y > from.y + 0.02) return true;
    Object.assign(p, stuck);
    return false;
  }

  private free(): boolean {
    return WALK.balls.every((up) => {
      ball.x = this.position.x; ball.y = this.position.y + up; ball.z = this.position.z;
      return !this.solids.nearest(ball, WALK.radius, contact) || contact.distance > WALK.radius - 0.01;
    });
  }

  /** Down onto ground within reach. Leaves the walker where they were if there is none. */
  private settle(reach: number): boolean {
    const { position: p } = this;
    const low = WALK.balls[0];
    const a = { x: p.x, y: p.y + low + 0.02, z: p.z }, b = { x: p.x, y: p.y + low - reach, z: p.z };
    const share = this.solids.sweep(a, b, WALK.radius);
    if (share >= 1) return false;
    ball.x = p.x; ball.y = a.y + (b.y - a.y) * share; ball.z = p.z;
    if (!this.solids.nearest(ball, WALK.radius + 0.06, contact) || contact.y < WALK.level) return false;
    // The sweep ends a little early. Stand right on the ground, and as far from it as pushOut() leaves everyone, or the two would play ball with the walker
    p.y = ball.y - low - (contact.distance - WALK.radius - SKIN) / contact.y;
    this.grounded = true;
    return true;
  }
}
