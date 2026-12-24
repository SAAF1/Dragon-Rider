import { idlePilot, type FlightState, type Pilot, type Vec3 } from '../physics/flightModel';
import { curve, type Rail } from '../play/rail';
import { Mind, steer, type Brain, type Plan, type Senses } from './mind';

/** The figures of a bout between friends. Each flows out of the one before, and none lasts long enough to become a circle. */
export type Figure = 'lead' | 'wingover' | 'cross' | 'under' | 'attack';
const LASTS: Record<Figure, number> = { lead: 6.5, wingover: 5.2, cross: 6, under: 4.6, attack: 11 };
/** What may follow what: an attack comes out of something seen, and after it she shows off. */
const NEXT: Record<Figure, readonly Figure[]> = {
  lead: ['wingover', 'under', 'cross'], wingover: ['attack'], cross: ['attack', 'under'], under: ['attack', 'lead'], attack: ['lead', 'cross', 'wingover'],
};
/** Seconds that the wingover before an attack takes. */
const ROUND = 3.3;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/**
 * Astrid's way of fighting: she leads the player a dance, cuts across the nose, climbs over the top and falls upon them from
 * the sun, dives beneath, and only then turns in to breathe. The breath itself, its warning and the break away are Mind's.
 */
export class Dancer implements Brain {
  readonly pilot: Pilot = idlePilot();
  figure: Figure = 'lead';
  /** What to do after this figure, for a scene that wants to teach something. */
  then?: Figure | undefined;
  /** Seconds in this figure. */
  t = 0;
  private readonly inner: Mind;
  private side: 1 | -1 = 1;
  private turned = false;
  /** A way to fly to the letter, for whoever holds the reins to take up once. */
  rail?: Rail | undefined;
  private readonly way: Vec3 = { x: 0, y: 0, z: 1 };

  constructor(private readonly random: () => number) {
    this.inner = new Mind(random, 44, true);
    this.inner.become('stalk');
  }

  get plan(): Plan { return this.inner.plan; }
  get since(): number { return this.inner.since; }
  become(plan: Plan): void { this.inner.become(plan); }

  /** Start with a figure of the scene's choice. */
  begin(figure: Figure): void {
    this.figure = figure;
    this.t = 0;
    this.turned = false;
    this.side = this.random() < 0.5 ? 1 : -1;
  }

  think(s: FlightState, senses: Senses, dt: number): Pilot {
    const { inner, way } = this, { quarry } = senses;
    this.t += dt;
    if (!quarry) return inner.think(s, senses, dt);
    // Once she draws breath, and until she has turned away again, she fights like any dragon
    if (inner.plan !== 'stalk') {
      const pilot = inner.think(s, { ...senses, turn: true }, dt), { x, y, z } = quarry.position;
      // Not so far that the dance breaks off
      if (inner.plan === 'peel' && Math.hypot(x - s.position.x, y - s.position.y, z - s.position.z) > 120) inner.become('stalk');
      if ((inner.plan as Plan) === 'stalk') this.begin(NEXT.attack[Math.floor(this.random() * NEXT.attack.length)]!);
      return pilot;
    }
    if (this.t > LASTS[this.figure]) {
      const next = NEXT[this.figure];
      this.begin(this.then ?? next[Math.floor(this.random() * next.length)]!);
      this.then = undefined;
    }
    if (this.figure === 'attack') {
      const q = quarry.position, w = quarry.velocity, p = s.position, far = Math.max(Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z), 1);
      if (!this.turned) {
        // Up, over on a wingtip and back: then they ride at each other like knights. Nobody who only turns ever gets round in time
        this.turned = true;
        const flat = Math.max(Math.hypot(w.x, w.z), 1), f = { x: w.x / flat, z: w.z / flat }, seconds = ROUND, ahead = 78, aside = 40 * this.side;
        const to = { x: q.x + w.x * seconds + f.x * ahead - f.z * aside, y: q.y + w.y * seconds * 0.5 + 9, z: q.z + w.z * seconds + f.z * ahead + f.x * aside };
        const on = { x: q.x + w.x * (seconds + 0.9) - to.x, y: q.y - to.y, z: q.z + w.z * (seconds + 0.9) - to.z }, long = Math.hypot(on.x, on.y, on.z), pace = 34;
        if (senses.open(p, to) >= 1) this.rail = curve(p, { x: s.air.x + s.wind.x, y: s.air.y + s.wind.y + 10, z: s.air.z + s.wind.z }, to, { x: (on.x / long) * pace, y: (on.y / long) * pace, z: (on.z / long) * pace }, seconds, { effort: (t) => (t < 1.2 ? 1 : 0.4) });
      }
      inner.since += dt;
      // The warning comes as she levels out, so there is a second to see it and answer
      if (this.t > ROUND - 0.55 && far < 150) inner.become('warn');
      return inner.think(s, { ...senses, turn: true }, dt);
    }
    inner.since += dt;

    const p = s.position, q = quarry.position, v = quarry.velocity, quick = Math.max(Math.hypot(v.x, v.y, v.z), 14), flat = Math.max(Math.hypot(v.x, v.z), 1);
    const f = { x: v.x / flat, z: v.z / flat }, r = { x: -f.z, z: f.x }, { t, side } = this;
    let ahead = 0, right = 0, up = 0, rush = 0;
    if (this.figure === 'lead') {
      // Just out of reach before the nose, rolling from one side to the other
      ahead = 54; right = Math.sin(t * 1.5) * 40 * side; up = 6 + Math.sin(t * 0.9 + 1) * 16;
    } else if (this.figure === 'cross') {
      // Scissors: close across the nose, again and again
      const swing = Math.sin(t * 1.9);
      ahead = 38; right = swing * 50 * side; up = Math.cos(t * 1.9) * 14 + 4;
    } else if (this.figure === 'wingover') {
      // Up and over, and down out of the light
      const over = clamp(t / 2.3, 0, 1);
      ahead = 60 - 110 * over; right = side * 40 * Math.sin(over * Math.PI); up = 85 * Math.sin(Math.min(t / 2.3, 1.55) * 1.1);
      rush = 10;
    } else {
      // Down before the nose, beneath the belly, and up on the other side
      const k = clamp(t / 3.4, 0, 1);
      ahead = 40 - 30 * k; right = side * (50 - 100 * k); up = -46 * Math.sin(k * Math.PI) + 6;
      rush = 8;
    }
    // Slower when she has run ahead of her own figure, quicker when she is late for it
    const gap = (q.x + f.x * ahead - p.x) * f.x + (q.z + f.z * ahead - p.z) * f.z, pace = quick + rush + clamp(gap * 0.6, -15, 24);
    way.x = q.x + f.x * ahead + r.x * right + v.x * 0.9 - p.x;
    way.y = q.y + up + v.y * 0.6 - p.y;
    way.z = q.z + f.z * ahead + r.z * right + v.z * 0.9 - p.z;
    // Never into them
    const far = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    if (far < 26) {
      const push = ((26 - far) / 26) * 90, k = Math.max(far, 1);
      way.x -= ((q.x - p.x) / k) * push; way.y += (q.y > p.y ? -0.8 : 0.8) * push; way.z -= ((q.z - p.z) / k) * push;
    }
    const long = Math.max(Math.hypot(way.x, way.y, way.z), 1);
    const reach = Math.max(s.airspeed * 2, 50), end = { x: p.x + (way.x / long) * reach, y: p.y + (way.y / long) * reach, z: p.z + (way.z / long) * reach };
    if (senses.open(p, end) < 1) { way.y += long * 1.1; way.x += r.x * side * long * 0.6; way.z += r.z * side * long * 0.6; }
    steer(s, way, pace, this.pilot, 1, false);
    return this.pilot;
  }
}
