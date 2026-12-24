/**
 * How the dragon flies. Pure numbers in metres and seconds: no rendering, no clock, no input devices.
 *
 * The pilot asks for a flight path (climb angle) and a bank. The wings then make whatever lift gets there, but never
 * more than the airspeed, air density and wing shape allow, so weight, stalls, dives and pull-outs all follow from
 * lift, drag, thrust and gravity. Forces are per kilogram, so they are accelerations.
 */
export interface Vec3 { x: number; y: number; z: number }

export interface Pilot {
  /** -1 dives, 1 climbs. */
  pitch: number;
  /** -1 banks left, 1 right. */
  roll: number;
  /** 0..1: beat the wings hard. */
  beat: number;
  /** 0..1: fold the wings and drop. */
  tuck: number;
  /** 0..1: spread everything against the air to slow down. */
  flare: number;
  /** Pressed: snap the wings and roll all the way round. */
  gust: number;
  /** How far a hand on the mouse has just turned the view, in radians to the left and up. Whoever holds the camera turns it into roll and pitch: see play/aim.ts. */
  look?: { x: number; y: number } | undefined;
}
export const idlePilot = (): Pilot => ({ pitch: 0, roll: 0, beat: 0, tuck: 0, flare: 0, gust: 0, look: undefined });

export interface FlightState {
  position: Vec3;
  /** Velocity through the air. The wind carries the dragon on top of this. */
  air: Vec3;
  /** The wind as the dragon feels it: it follows the real wind with a delay. */
  wind: Vec3;
  /** Radians. Direction of the nose about the vertical: 0 is +z, and right turns make it smaller. */
  heading: number;
  /** Radians. Nose above the horizon, and right wing down. */
  pitch: number;
  bank: number;
  bankRate: number;
  /** The bank that the dragon is rolling towards. */
  bankAim: number;
  /** Radians per second. The body has weight, so it takes a moment to start and to stop turning. */
  headingRate: number;
  pitchRate: number;
  /** A push that the dragon has taken and has not yet moved with, in m/s. */
  shove: Vec3;
  /** The same for rolling, in radians per second. */
  twist: number;
  /** 1 just after a hard blow, fading to 0. Until then the wings do less of what the pilot asks. */
  stagger: number;
  /** Radians rolled in a full roll about the length of the body, on top of the bank. See rollOver. */
  spin: number;
  /** The side it rolls to, 1 for right, or 0 when it does not; and 0..1 for how far along it is. */
  spinSide: number;
  spinShare: number;
  /** The climb angle that the pilot's hand asks for right now, in radians. */
  aim: number;
  /** Wingbeats since the start; the fraction is the place in the beat, as in dragon/flight.ts. */
  beat: number;
  /** 0 glides, 1 beats at full strength. */
  effort: number;
  /** Eased versions of what the pilot holds. */
  tuck: number;
  flare: number;
  /** 0 flying to 1 fully stalled. */
  stall: number;
  /** Lift in multiples of the dragon's weight. */
  load: number;
  airspeed: number;
}

export const STEP = 1 / 120;
const G = 9.81;
const DEG = Math.PI / 180;
/** Numbers that make one flyer differ from another. */
export interface Tuning {
  lift: number; maxLoad: number; drag: number; induced: number; thrust: number; thrustEnds: number; cruise: number;
  climb: number; dive: number; bank: number; ceiling: number;
  /** Climb angle with hands off, in radians. */
  trim: number;
  /** Push of the wind behind a canvas wing that is slower than its cruise, in m/s per second. None while it pulls up. */
  tailwind?: number;
  /** How much harder it turns than its bank alone would make it. */
  carve?: number;
  /** 1 for wings that beat, 0 for a frame that can only glide. */
  beats: number;
  /** How quickly it rolls into a turn, where 1 is a bare dragon, and what share of a blow it shrugs off. */
  agile?: number;
  steady?: number;
}
export const TUNING: Tuning = {
  /** Lift at full angle of attack is this times airspeed squared, so weight is carried from about 11 m/s. */
  lift: 0.081,
  maxLoad: 3.4,
  drag: 0.00088,
  /** Drag that comes with making lift. */
  induced: 3.4,
  /** Thrust of a full beat at rest, and the airspeed where the wings can no longer push. */
  thrust: 9.5,
  thrustEnds: 56,
  /** Airspeed that the dragon holds by itself with light beats. */
  cruise: 26,
  climb: 52 * DEG,
  dive: 62 * DEG,
  bank: 64 * DEG,
  /** Above this the air is too thin to climb further. */
  ceiling: 3300,
  trim: 0,
  beats: 1,
};
/** Vael with Kael on their back: quicker into a turn than any wild dragon, because a player feels every tenth of a second. */
export const RIDDEN: Tuning = { ...TUNING, agile: 2, carve: 1.25 };
/**
 * Kael's canvas glider: about 10 m forwards for each metre down, and nothing to climb with but rising air. The wind fills the canvas from behind
 * and has it at 27 m/s within a few seconds, so that nobody has to wait on the way.
 */
export const GLIDER: Tuning = {
  lift: 0.13, maxLoad: 3.2, drag: 0.0014, induced: 1, thrust: 0, thrustEnds: 56, cruise: 28, tailwind: 7, carve: 1.8,
  climb: 28 * DEG, dive: 40 * DEG, bank: 60 * DEG, ceiling: 3300, trim: -6 * DEG, beats: 0, agile: 1.5,
};

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** Share of the way to a target covered in one step at a rate per second. */
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export function startFlight(position: Vec3, heading: number, airspeed: number): FlightState {
  return {
    position: { ...position }, air: { x: Math.sin(heading) * airspeed, y: 0, z: Math.cos(heading) * airspeed }, wind: { x: 0, y: 0, z: 0 },
    heading, pitch: 0, bank: 0, bankRate: 0, bankAim: 0, headingRate: 0, pitchRate: 0, shove: { x: 0, y: 0, z: 0 }, twist: 0, stagger: 0, spin: 0, spinSide: 0, spinShare: 0,
    aim: 0, beat: 0, effort: 1, tuck: 0, flare: 0, stall: 0, load: 1, airspeed,
  };
}

/** 1 at sea level, thinner with height. */
export const airDensity = (altitude: number) => Math.exp(-Math.max(altitude, 0) / 14000);

/** The steepest dive, as a negative angle, that can still be pulled out of above a surface. */
export function steepestDive(height: number, airspeed: number): number {
  const radius = (airspeed * airspeed) / (G * 1.5);
  return -Math.acos(clamp(1 - Math.max(height, 0) / Math.max(radius, 1), -1, 1));
}

/** Advance by exactly one STEP. wind is the wind here, and clearance the height over water. Changes state in place. */
export function stepFlight(s: FlightState, pilot: Pilot, wind: Vec3, clearance: number, T: Tuning = TUNING): void {
  const dt = STEP;
  const air = s.air;
  const speed = Math.max(Math.hypot(air.x, air.y, air.z), 0.5);
  const density = airDensity(s.position.y);
  s.tuck += (pilot.tuck * (1 - pilot.flare) - s.tuck) * ease(5, dt);
  s.flare += (pilot.flare - s.flare) * ease(6, dt);

  // Directions: along the path, to its right, and up across it.
  const fx = air.x / speed, fy = air.y / speed, fz = air.z / speed;
  const flat = Math.hypot(fx, fz);
  const course = flat > 0.2 ? Math.atan2(fx, fz) : s.heading;
  const rx = -Math.cos(course), rz = Math.sin(course);
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const path = Math.asin(clamp(fy, -1, 1));

  // How much the wings can lift now
  const grip = T.lift * density * speed * speed * (1 - 0.6 * s.tuck) * (1 + 0.25 * s.flare);
  // Slow beats push air down and hold up part of the weight, so a stalled dragon sinks instead of dropping like a stone.
  const pawing = s.effort * density * G * 0.85 * clamp(1 - speed / 20, 0, 1);
  const most = Math.min(grip + pawing, T.maxLoad * G);

  // A blow moves the body over a moment, not at once, and takes the wings some time to get over
  const taken = ease(16, dt);
  air.x += s.shove.x * taken; air.y += s.shove.y * taken; air.z += s.shove.z * taken;
  s.shove.x *= 1 - taken; s.shove.y *= 1 - taken; s.shove.z *= 1 - taken;
  s.bankRate += s.twist * taken;
  s.twist *= 1 - taken;
  s.stagger *= 1 - ease(1.9, dt);
  const hold = 1 - 0.55 * s.stagger * (1 - (T.steady ?? 0));
  if (s.spinSide) {
    s.spinShare += dt / ROLL_TIME;
    if (s.spinShare >= 1) s.spinSide = s.spinShare = 0;
    const p = s.spinShare;
    s.spin = s.spinSide * Math.PI * 2 * p * p * p * (p * (p * 6 - 15) + 10);
  }

  // Bank, never steeper than the wings can carry unless they are folded
  const carry = Math.acos(clamp(G / Math.max(most * 0.92, G), 0, 1));
  const bankGoal = clamp(pilot.roll, -1, 1) * Math.min(T.bank, Math.max(carry, 14 * DEG))
    // Canvas cannot turn hard and pull out of a dive at once: the pull-out comes first
    * (1 - (1 - T.beats) * 0.7 * clamp((s.aim - path) * 2.5, 0, 1));
  s.bankAim += (bankGoal - s.bankAim) * ease(10, dt);
  const spring = 19 * hold * hold * (T.agile ?? 1);
  s.bankRate += ((s.bankAim - s.bank) * spring - s.bankRate * 2 * Math.sqrt(spring) * 0.95) * dt;
  s.bank += s.bankRate * dt;

  // The climb angle asked for. Folding the wings alone tips into a dive; a stall drops the nose.
  const stick = clamp(pilot.pitch, -1, 1);
  // A slow dragon noses over a little instead of hanging from its wings
  let goal = T.trim + (stick > 0 ? stick * (T.climb - T.trim) * clamp((speed - 9) / 10, 0.35, 1) : stick * (T.dive + T.trim));
  // Without beats to help, a slow frame drops its nose and gathers speed by itself
  goal -= (1 - T.beats) * clamp((14 - speed) / 4, 0, 1) * 9 * DEG;
  goal += Math.min(-48 * DEG - Math.min(goal, 0), 0) * s.tuck * (1 - Math.max(stick, 0));
  goal = Math.min(goal, T.climb * clamp((T.ceiling - s.position.y) / 250, -0.15, 1));
  goal = Math.max(goal, -T.dive - 8 * DEG, steepestDive(clearance - 3 - (1 - T.beats) * clamp((speed - 26) / 8, 0, 3) + Math.min(air.y, 0) * 0.6, speed)); // canvas answers late
  goal += (-32 * DEG - goal) * s.stall * clamp(clearance / 30, 0, 1);
  s.aim += clamp((goal - s.aim) * 5, -1.7, 1.7) * dt;

  // Lift that carries the weight and bends the path towards the aim
  const cosBank = Math.cos(s.bank);
  const wanted = (G * Math.cos(path) + speed * 2.4 * (s.aim - path)) / Math.max(cosBank, 0.35);
  const lift = clamp(wanted, -0.8 * G * Math.min(1, most / G), most);
  s.load = lift / G;
  // Stalled when the wings cannot carry the weight, flying again once there is speed to spare
  const short = most < G * 0.97 && speed < 16 ? 1 : 0;
  const saved = grip > G * 1.45 ? 1 : 0;
  s.stall += short ? ease(1.6, dt) * (1 - s.stall) : saved ? -s.stall * ease(4, dt) : -s.stall * ease(0.5, dt);

  // Beating: as asked, or just enough to hold cruising speed when not gliding down, or to keep out of a stall
  const holding = Math.max(s.aim > -5 * DEG ? clamp((T.cruise - speed) / 5, 0, 1) * 0.6 : 0, clamp((16 - speed) / 4, 0, 1) * 0.6);
  const backing = s.flare * clamp((15 - speed) / 5, 0, 1) * 0.8;
  // Hard beats to catch itself after a blow
  const saving = clamp(s.stagger * 2.4, 0, 1) * clamp((0.85 - s.stagger) * 6, 0, 1);
  const effort = Math.max(clamp(pilot.beat, 0, 1), holding * (1 - s.flare), backing, saving) * (1 - 0.9 * s.tuck) * T.beats;
  s.effort += (effort - s.effort) * ease(effort > s.effort ? 5 : 2.2, dt);
  s.beat += (0.5 + 0.55 * s.effort + 0.25 * clamp((18 - speed) / 12, 0, 1) * s.effort) * dt;
  const phase = s.beat - Math.floor(s.beat);
  // The downstroke, 55% of the beat, does the pushing. Averages 1 over a beat.
  const push = phase < 0.55 ? 0.35 + (0.65 / 0.275) * Math.sin((phase / 0.55) * Math.PI) ** 2 : 0.35;
  const thrust = T.thrust * density * s.effort * push * clamp(1 - speed / T.thrustEnds, 0, 1) * (1 - 0.8 * s.flare)
    + (T.tailwind ?? 0) * clamp((T.cruise - speed) / 8, 0, 1) * clamp(1 - stick * 2.5, 0, 1) * (1 - s.flare);

  const fast = speed / 72;
  const drag = T.drag * density * speed * speed * (1 - 0.45 * s.tuck) * (1 + fast ** 4)
    + (T.induced * lift * lift) / Math.max(speed * speed, 60)
    + s.flare * 0.0075 * density * speed * speed + s.stall * 0.9;

  const aside = Math.sin(s.bank) * (T.carve ?? 1), lx = ux * cosBank + rx * aside, ly = uy * cosBank, lz = uz * cosBank + rz * aside;
  air.x += (fx * (thrust - drag) + lx * lift) * dt;
  air.y += (fy * (thrust - drag) + ly * lift - G) * dt;
  air.z += (fz * (thrust - drag) + lz * lift) * dt;

  const breeze = ease(0.7, dt);
  s.wind.x += (wind.x - s.wind.x) * breeze;
  s.wind.y += (wind.y - s.wind.y) * breeze;
  s.wind.z += (wind.z - s.wind.z) * breeze;
  s.position.x += (air.x + s.wind.x) * dt;
  s.position.y += (air.y + s.wind.y) * dt;
  s.position.z += (air.z + s.wind.z) * dt;
  s.airspeed = Math.hypot(air.x, air.y, air.z);

  // The body follows the path, with the nose above it by the angle of attack
  const attack = clamp(lift / Math.max(grip, G * 0.5), -0.5, 1) * 13 * DEG * (1 - 0.7 * s.tuck) + s.flare * 24 * DEG;
  s.pitchRate += (clamp((path + attack - s.pitch) * 6, -2.6, 2.6) - s.pitchRate) * ease(16, dt);
  s.pitch += s.pitchRate * dt;
  const turn = flat > 0.2 ? clamp(wrap(Math.atan2(air.x, air.z) - s.heading) * 9, -3.4, 3.4) : 0;
  s.headingRate += (turn - s.headingRate) * ease(20, dt);
  s.heading += s.headingRate * dt;
}

/** Seconds for one full roll. */
const ROLL_TIME = 0.95;

/** Roll once all the way round to one side, 1 for right, sliding that way as it goes. False if it is rolling already. */
export function rollOver(s: FlightState, side: 1 | -1): boolean {
  if (s.spinSide || s.stagger > 0.5) return false;
  s.spinSide = side;
  s.spinShare = 0;
  s.shove.x += -Math.cos(s.heading) * side * 11;
  s.shove.z += Math.sin(s.heading) * side * 11;
  s.shove.y += 1.5;
  return true;
}

/** Take a blow that pushes the dragon by x, y, z in m/s over the ground. strength, 0..1, is how much it shakes it. */
export function takeBlow(s: FlightState, x: number, y: number, z: number, strength: number): void {
  s.shove.x += x; s.shove.y += y; s.shove.z += z;
  const size = Math.max(Math.hypot(x, y, z), 1e-6);
  // The struck side goes up, so a push to the right rolls it to the right
  s.twist += ((-Math.cos(s.heading) * x + Math.sin(s.heading) * z) / size) * strength * 2.6;
  s.stagger = Math.max(s.stagger, Math.min(strength, 1));
}

/** An angle brought into -pi..pi. */
export const wrap = (angle: number) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));

/** Give the dragon a new velocity over the ground, for example after touching something. */
export function setGroundVelocity(s: FlightState, x: number, y: number, z: number): void {
  s.air.x = x - s.wind.x;
  s.air.y = y - s.wind.y;
  s.air.z = z - s.wind.z;
}
