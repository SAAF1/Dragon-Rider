import type { Act } from '../../src/dragon/acts';
import { steadyMotion } from '../../src/dragon/flight';
import { idlePilot, rollOver, startFlight, STEP, stepFlight, takeBlow, wrap, type Pilot, type Vec3 } from '../../src/physics/flightModel';

/** What happens at one moment of a rehearsed flight. A blow comes from the dragon's left or right, or from behind. */
export interface Cue { wish?: Partial<Pilot>; act?: Act; blow?: 'left' | 'right' | 'behind' }
/** Every kind of move in the game, by name. */
export const MOVES: Record<string, Cue> = {
  glide: {}, climb: { wish: { beat: 1, pitch: 0.7 } }, 'bank left': { wish: { roll: -1 } }, 'bank right': { wish: { roll: 1 } },
  dive: { wish: { tuck: 1, pitch: -1 } }, 'pull up': { wish: { pitch: 1 } }, flare: { wish: { flare: 1 } },
  strike: { act: 'strike' }, breath: { act: 'breath' }, 'gust roll': { wish: { gust: 1 }, act: 'gust' },
  'hit from left': { blow: 'left' }, 'hit from right': { blow: 'right' }, 'hit from behind': { blow: 'behind' },
};

export interface Body { act(act: Act): void; hit(x: number, y: number, z: number, strength: number): void }

/** The real flight model in empty air at 60 pictures a second, to judge how the dragon moves without the world around it. */
export class Rehearsal {
  readonly state = startFlight({ x: 0, y: 900, z: 0 }, 0, 26);
  readonly motion = steadyMotion();
  private readonly wish = idlePilot();
  private readonly still: Vec3 = { x: 0, y: 0, z: 0 };

  cue({ wish, act, blow }: Cue, body: Body): void {
    Object.assign(this.wish, idlePilot(), wish);
    const { state: s } = this;
    if (this.wish.gust && !rollOver(s, 1)) return;
    if (act) body.act(act);
    if (!blow) return;
    const strength = 0.8;
    const [x, z] = blow === 'behind' ? [0, 1] : [blow === 'right' ? 1 : -1, 0];
    const [c, n] = [Math.cos(s.heading), Math.sin(s.heading)];
    takeBlow(s, (x * c + z * n) * 12, 0, (z * c - x * n) * 12, strength);
    body.hit(x, 0, z, strength);
  }

  /** One picture's worth of flight. */
  step(): void {
    const { state: s, motion: m } = this, dt = 1 / 60, degrees = 180 / Math.PI;
    const [heading, pitch, spin] = [s.heading, s.pitch, s.spin];
    for (let i = 0; i < Math.round(dt / STEP); i++) stepFlight(s, this.wish, this.still, 900);
    Object.assign(m, {
      beat: s.beat, effort: s.effort, time: m.time + dt, tuck: s.tuck, flare: s.flare, load: s.load, speed: s.airspeed, bank: s.bank * degrees,
      roll: (s.bankRate + wrap(s.spin - spin) / dt) * degrees, warp: Math.max(-1, Math.min(1, (s.bankAim - s.bank) / 0.7)),
      turnRate: (-wrap(s.heading - heading) / dt) * degrees, climbRate: ((s.pitch - pitch) / dt) * degrees, wishRoll: this.wish.roll, wishPitch: this.wish.pitch,
    });
  }
}
