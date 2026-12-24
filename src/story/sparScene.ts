import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { Dancer } from '../combat/dancer';
import type { Fighter } from '../combat/fight';
import { MOODS, type Mood } from '../light/moods';
import { TUNING, type FlightState, type Tuning } from '../physics/flightModel';
import { KEYS } from '../play/controls';
import type { Shot } from '../play/director';
import { along, Run, type Course } from '../play/trials';
import { HIGH_MOODS } from './aether';
import { beside, talk } from './film';
import type { Hint, Scene } from './runner';
import type { Stage } from './stage';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const spot = (s: FlightState) => v(s.position.x, s.position.y, s.position.z);

/** Gold afternoon with a dark edge in the north, and what comes out of it: an indigo squall. */
const EVENING: Mood = { ...HIGH_MOODS.above, height: 15, haze: 3.2, cover: 0.55, veil: 0.1, storm: 0.12, key: 0 };
const BREWING: Mood = { ...EVENING, height: 11, cover: 0.82, veil: 0.42, storm: 0.36, mist: 0.0002, key: -0.35 };
export const SQUALL: Mood = { ...MOODS.storm_crown, height: 17, haze: 1.3, cover: 0.98, low: 1.5, veil: 0.9, storm: 0.92, mist: 0.00035, key: -1.2 };
const SUN = -2.35;

const START = { x: 1150, y: 1765, z: -1120, heading: 2.5 };
/** An arc before the great rings, shoulder to shoulder. */
const RACE: Course = {
  id: 'rings', start: START, times: [30, 40, 999],
  gates: along([[1265, 1760, -1270], [1425, 1748, -1420], [1625, 1735, -1520], [1830, 1735, -1480], [1920, 1748, -1310], [1810, 1768, -1150]], START, 26),
};
/** Hits that win the bout, and how much of it must have been parrying. */
const BOUT = { mine: 4, parries: 2, hers: 6, long: 95 };
/** Cinder-Bloods are quick and strong, but Vael turns inside them. */
const BRONZE: Tuning = { ...TUNING, thrust: 15, thrustEnds: 70, bank: (68 * Math.PI) / 180, agile: 1.35, maxLoad: 3.8 };

const PARRY: Hint = { text: 'tutorial.gust', keys: KEYS.gust };

/** From beside one flyer at the rider on it, on a long lens. side: 1 looks from its right. */
export function rider(s: FlightState, face: () => THREE.Vector3, side: 1 | -1, fov = 32, far = 4.6): Shot {
  return { from: (t) => beside(spot(s), s.heading, side * (far - t * 0.08), 1.75, 3.6 - t * 0.25), at: () => face().add(v(0, -0.12, 0)), fov, hand: 1.3 };
}

/** Vael and Astrid on her Cinder-Blood, wing to wing. */
const pair = (w: Stage, at = START) => {
  w.clear('world');
  w.egg.visible = false;
  w.glow = undefined;
  const p = v(at.x, at.y, at.z);
  w.takeWing(p, at.heading, [], { vault: false });
  w.troupe.wings[0]!.launch(beside(p, at.heading, 15, 1.5, 3), at.heading, 27);
  audio.stage = 'grown';
};
const ahead = (s: FlightState, far: number, up = 0) => ({ x: s.position.x + Math.sin(s.heading) * far, y: s.position.y + up, z: s.position.z + Math.cos(s.heading) * far });

let hers = 0, dancer = new Dancer(Math.random), astrid: Fighter | undefined, over = 0;

const bout = (w: Stage) => {
  const { skirmish, troupe } = w, s = w.flying!, wing = troupe.wings[0]!;
  const at = wing.state ? spot(wing.state) : beside(spot(s), s.heading, 30, 8, 60), heading = wing.state?.heading ?? s.heading, speed = wing.state?.airspeed ?? 32;
  // The same dragon goes on from where it is, only somebody else holds the reins
  wing.flyer = undefined;
  troupe.courses[0] = undefined;
  skirmish.enter(w.ride!, w.solids);
  skirmish.fight!.friendly = true;
  dancer = new Dancer(Math.random);
  dancer.begin('lead');
  dancer.then = 'attack';
  astrid = skirmish.enlist(wing.dragon, wing.rider, at, heading, speed, dancer, BRONZE);
  over = 0;
};

export const a3_spar: Scene<Stage> = {
  place: 'hud.altitude_academy', objective: 'story.objectives.a3_spar', next: 'a3_awakening',
  begin(w) {
    const back = beside(v(START.x, START.y, START.z), START.heading, 0, 10, -330);
    pair(w, { x: back.x, y: back.y, z: back.z, heading: START.heading });
    w.set(EVENING, SUN, 'calm_flight');
    audio.prepare('fight', 'thunder', 'tempest', 'vael_grown_roar', 'vael_grown_anger', 'vael_grown_worry');
  },
  update(w) {
    // They look across at each other while they fly
    const mine = w.parts.rider, hersToo = w.troupe.wings[0]!.rider;
    const near = !!mine && !!hersToo && w.director.showing;
    if (mine) mine.glance = near ? hersToo.face : undefined;
    if (hersToo) hersToo.glance = near ? mine!.face : undefined;
  },
  steps: [
    talk(['dialogue.a3_spar.01_astrid', 'dialogue.a3_spar.02_kael'], {
      '01': (w) => rider(w.troupe.wings[0]!.state!, () => w.troupe.wings[0]!.rider!.face, -1, 34, 4.4),
      '02': (w) => rider(w.flying!, () => w.parts.rider!.face, 1, 34, 4.4),
    }, {
      update(w) {
        const s = w.flying!, wing = w.troupe.wings[0]!;
        w.course = { to: ahead(s, 300, Math.sin(w.time * 0.6) * 10), pace: 27 };
        w.troupe.courses[0] = wing.beside(s, 13 + Math.sin(w.time * 0.7) * 1.5, 1 + Math.sin(w.time * 1.1), 2);
      },
    }),
    {
      // The race
      enter(w) {
        w.course = undefined;
        w.director.release(1.6);
        w.run = new Run(RACE);
        w.gates.show(RACE.gates);
        hers = 0;
        audio.vael('roar', w.hero.position);
      },
      update(w, dt) {
        const run = w.run!, s = w.flying!, wing = w.troupe.wings[0]!, h = wing.state!, g = RACE.gates[Math.min(hers, RACE.gates.length - 1)]!;
        if (hers < RACE.gates.length && Math.hypot(g.x - h.position.x, g.y - h.position.y, g.z - h.position.z) < 30) hers++;
        const next = RACE.gates[Math.min(hers, RACE.gates.length - 1)]!, side = Math.sin(w.time * 0.9) * 9;
        // Never far off: she waits for no one, but she likes company
        const gap = distance(s, run.next) - distance(h, hers);
        w.troupe.courses[0] = { to: hers < RACE.gates.length ? { x: next.x + side, y: next.y + 6, z: next.z } : ahead(h, 200, 10), pace: THREE.MathUtils.clamp(s.airspeed + 3 - gap * 0.14, 22, 58) };
        const news = run.step(s.position, 0, dt);
        if (news) {
          w.gates.pass(run.next, news !== 'missed');
          if (news !== 'missed') audio.play('wing_flare', w.hero.position, { speed: 1.4, gain: 0.8 });
        }
      },
      goal: (w) => w.run?.gate,
      hint: (w) => (w.run!.next < 2 ? { text: 'tutorial.flap', keys: KEYS.beat } : undefined),
      until: (w) => w.run!.next >= RACE.gates.length,
    },
    {
      // The bout
      from(w) {
        pair(w, { x: 1700, y: 1790, z: -1050, heading: -2.2 });
        w.set(BREWING, SUN, 'fight');
      },
      say: ['dialogue.a3_spar.03_astrid'],
      enter(w) {
        w.gates.show([]);
        w.run = undefined;
        bout(w);
        w.shift(BREWING, 26);
      },
      update(w, dt) {
        const { fight } = w.skirmish;
        if (!fight || !astrid) return;
        // Eyes on her: this is a duel
        if (!fight.locked) fight.lock();
        const taken = fight.vael.touched ?? 0, given = astrid.touched ?? 0;
        w.score = [{ name: 'names.astrid', left: Math.max(0, 1 - (given / BOUT.mine) * 0.6 - (Math.min(fight.parries, BOUT.parries) / BOUT.parries) * 0.4), foe: true }, { name: 'names.vael', left: Math.max(0, 1 - taken / BOUT.hers), foe: false }];
        // Beaten: no harm done, once more from the start
        if (taken >= BOUT.hers) over += dt;
        w.dim = over > 0 ? Math.min(1, over / 0.7) : Math.max(0, w.dim - dt / 0.5);
        if (over > 0.8) {
          over = 0;
          pair(w, { x: 1700, y: 1790, z: -1050, heading: -2.2 });
          bout(w);
          w.dim = 1;
        }
      },
      hint(w) {
        const { fight, notice } = w.skirmish;
        if (!fight) return undefined;
        return notice.incoming ? PARRY : fight.parries >= BOUT.parries || (astrid?.touched ?? 0) < 1 ? { text: 'tutorial.breath_charge', keys: KEYS.breath } : undefined;
      },
      until(w, t) {
        const { fight } = w.skirmish, given = astrid?.touched ?? 0;
        return !!fight && t > 24 && over === 0 && ((given >= BOUT.mine && fight.parries >= BOUT.parries) || given >= BOUT.mine * 2 + 2 || t > BOUT.long);
      },
    },
    {
      // The sky turns on them
      say: ['dialogue.a3_spar.04_soren', 'dialogue.a3_spar.05_astrid'],
      enter(w) {
        const wing = w.troupe.wings[0]!, s = astrid?.state;
        w.score = undefined;
        w.skirmish.leave();
        const me = w.flying!;
        wing.launch(s ? s.position : beside(spot(me), me.heading, 20, 5, 30), s?.heading ?? me.heading, s?.airspeed ?? 30);
        w.shift(SQUALL, 9);
        w.rain.strength = 0.75;
        const far = beside(spot(me), me.heading, -900, 0, 1500);
        audio.bolt(far.clone().setY(far.y + 900), far, 1.5);
      },
      update(w, dt, t) {
        const s = w.flying!, wing = w.troupe.wings[0]!;
        w.troupe.courses[0] = wing.beside(s, 19 + Math.sin(t * 1.7) * 5, 3 + Math.sin(t * 2.3) * 4, 16);
        // Shear: the air comes from everywhere, and the bronze wings feel it more
        const gust = Math.max(0, Math.sin(t * 1.9)) * dt;
        s.shove.x += Math.sin(t * 0.7) * 9 * gust; s.shove.z += Math.cos(t * 1.1) * 9 * gust; s.shove.y += Math.sin(t * 3.1) * 10 * gust;
        const h = wing.state!;
        h.shove.y -= 16 * gust; h.shove.x += Math.cos(t * 1.3) * 15 * gust; h.twist += Math.sin(t * 2.2) * 5 * gust;
        if (Math.floor(t / 3.1) !== Math.floor((t - dt) / 3.1)) {
          const p = spot(s), a = t * 2.4, foot = v(p.x + Math.sin(a) * 620, p.y - 220, p.z + Math.cos(a) * 620);
          w.lightning.strike(foot.clone().add(v(90, 900, -60)), foot);
          audio.bolt(foot.clone().add(v(90, 900, -60)), foot, 1.5);
        }
      },
      until: (w, t) => t > 9.5 && !w.hud.speaking,
    },
  ],
  end(w) {
    w.score = undefined;
    if (w.parts.rider) w.parts.rider.glance = undefined;
    const { rider: r } = w.troupe.wings[0]!;
    if (r) r.glance = undefined;
    w.director.drop();
  },
};

/** Metres left to the last gate, along the way. */
function distance({ position: p }: FlightState, next: number): number {
  const { gates } = RACE;
  if (next >= gates.length) return 0;
  let sum = Math.hypot(gates[next]!.x - p.x, gates[next]!.z - p.z);
  for (let i = next; i + 1 < gates.length; i++) sum += Math.hypot(gates[i + 1]!.x - gates[i]!.x, gates[i + 1]!.z - gates[i]!.z);
  return sum;
}
