import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import type { CopyKey } from '../core/copy';
import { written } from '../core/copy';
import type { Mood } from '../light/moods';
import { MOODS } from '../light/moods';
import { FOOT_KEYS, KEYS } from '../play/controls';
import type { Shot } from '../play/director';
import { curve } from '../play/rail';
import { COURSES, Run, type Course, type TrialId } from '../play/trials';
import { beside } from './film';
import { HIGH_MOODS } from './aether';
import type { Hint, Step } from './runner';
import type { Stage } from './stage';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** How each course looks: its light, where the sun stands, and where the camera waits while it is explained. */
const LOOKS: Record<TrialId, { mood: Mood; sun: number; from: THREE.Vector3; drift: THREE.Vector3; at: THREE.Vector3; fov: number }> = {
  rings: { mood: { ...HIGH_MOODS.court, height: 20 }, sun: -2.2, from: v(1290, 1815, -1290), drift: v(26, -5, -6), at: v(1520, 1700, -1880), fov: 56 },
  dive: { mood: { ...MOODS.golden_clouds, height: 15, veil: 0.05, mist: 0.00016 }, sun: 1.9, from: v(-62, 330, 2560), drift: v(5, -14, -16), at: v(10, 40, 1900), fov: 58 },
  thermal: { mood: { ...HIGH_MOODS.above, height: 14 }, sun: -2.4, from: v(1960, 1010, 20), drift: v(-8, 20, -10), at: v(1690, 1290, -620), fov: 58 },
  catch: { mood: { ...HIGH_MOODS.above, height: 22 }, sun: 0.75, from: v(1760, 2090, -1400), drift: v(-10, -16, -4), at: v(1645, 1920, -1650), fov: 56 },
};
/** Metres before the start where Vael comes from. */
const RUN_UP = 170, BRIEF = 5.4;

const hint = (text: CopyKey, keys: readonly string[]): Hint => ({ text, keys });
const HINTS: Record<TrialId, (w: Stage) => Hint | undefined> = {
  rings: (w) => (w.run!.next < 4 ? hint('tutorial.bank', [KEYS.left[0], KEYS.right[0]]) : undefined),
  dive: (w) => (w.run!.next < 2 ? hint('tutorial.dive', [KEYS.tuck[0]]) : w.run!.next > 5 ? hint('tutorial.climb', [KEYS.up[0]]) : undefined),
  thermal: (w) => (w.run!.next < 3 ? hint('tutorial.thermal', [KEYS.left[0], KEYS.right[0]]) : undefined),
  catch: (w) => {
    const { mode } = w.leap!;
    // Caught at full speed, with the nose still down
    if (mode === 'no') return w.run!.next < 1 ? hint('tutorial.vault', KEYS.vault) : hint('tutorial.climb', [KEYS.up[0]]);
    if (!w.run!.gate) return mode === 'called' ? undefined : hint('tutorial.whistle', FOOT_KEYS.use);
    return mode === 'fall' && w.run!.next === 1 ? hint(written('tutorial.glider_open') ? 'tutorial.glider_open' : 'hud.vault_prompt', KEYS.beat) : undefined;
  },
};

/** Vael and Kael, seen from ahead and to the side while they fly on. */
export function flank(w: Stage, side: 1 | -1, far = 15, fov = 38): Shot {
  const s = w.flying!;
  return {
    from: (t) => beside(v(s.position.x, s.position.y, s.position.z), s.heading, side * (far - t * 0.4), 2.2 + t * 0.25, 9 - t * 1.6),
    at: () => v(s.position.x, s.position.y + 0.7, s.position.z), fov, ease: 0, hand: 0.8, rocks: w.solids,
  };
}

type Part = 'brief' | 'run' | 'won' | 'lost';

/** One course from its explanation to its medal. It can be flown again as often as one likes. */
export function trial(id: TrialId, say: { start?: readonly CopyKey[]; gate?: readonly [number, readonly CopyKey[]]; end?: readonly CopyKey[] } = {}): Step<Stage> {
  const course: Course = COURSES[id], look = LOOKS[id];
  let part: Part = 'brief', since = 0, leaving = false, again = false, setter = 0, catches = 0, landed = 0;
  const { start } = course, length = course.gates.reduce((sum, g, i) => sum + Math.hypot(g.x - (course.gates[i - 1] ?? start).x, g.y - (course.gates[i - 1] ?? start).y, g.z - (course.gates[i - 1] ?? start).z), 0);

  const line = (w: Stage) => {
    const from = beside(v(start.x, start.y, start.z), start.heading, 0, 14, -RUN_UP), going = { x: Math.sin(start.heading) * 30, y: -1.5, z: Math.cos(start.heading) * 30 };
    w.clear('world');
    w.egg.visible = false;
    w.glow = undefined;
    w.takeWing(from, start.heading, [], { vault: id === 'catch', ...(course.thermals && { thermals: course.thermals }) });
    w.ride!.follow(curve(from, going, start, going, BRIEF + 0.5, { effort: () => 0.5 }));
    w.gates.show(course.gates);
    // Cliffs on both sides, the sea and another dragon in front
    if (id === 'dive') w.crowded();
    w.run = new Run(course);
    w.set(look.mood, look.sun, 'calm_flight');
    // Astrid shows how it is done, just fast enough for silver
    setter = 0;
    if (id === 'rings' || id === 'dive') w.troupe.wings[0]!.launch(beside(from, start.heading, 13, 4, 48), start.heading, 30);
    w.stageOf = part = 'brief';
    since = 0;
    leaving = again = false;
    landed = 0;
    catches = w.leap?.last.count ?? 0;
    w.director.show({ from: (t) => look.from.clone().addScaledVector(look.drift, t / BRIEF), at: look.at, fov: look.fov, hand: 0.5 });
    w.trial.brief(id);
  };
  const pace = (w: Stage) => {
    const wing = w.troupe.wings[0]!, s = wing.state;
    if (!s) return;
    const { gates } = course, g = gates[Math.min(setter, gates.length - 1)]!, far = Math.hypot(g.x - s.position.x, g.y - s.position.y, g.z - s.position.z);
    if (setter < gates.length && far < 26) setter++;
    const to = setter < gates.length ? gates[setter]! : { x: g.x + Math.sin(g.heading) * 400, y: g.y + 60, z: g.z + Math.cos(g.heading) * 400 };
    w.troupe.courses[0] = { to, pace: part === 'brief' ? 30 : length / (course.times[1] * 0.95) };
  };
  /** The wind helps a little: it carries those who come nearly right towards the opening. */
  const help = (w: Stage, dt: number) => {
    const g = w.run!.gate, s = w.flying!, p = s.position;
    if (!g || w.leap!.away || id === 'thermal') return;
    const n = { x: Math.sin(g.heading) * Math.cos(g.pitch), y: Math.sin(g.pitch), z: Math.cos(g.heading) * Math.cos(g.pitch) }, dx = g.x - p.x, dy = g.y - p.y, dz = g.z - p.z, left = dx * n.x + dy * n.y + dz * n.z;
    if (left < 6 || left > 80) return;
    const off = { x: dx - n.x * left, y: dy - n.y * left, z: dz - n.z * left }, far = Math.hypot(off.x, off.y, off.z);
    if (far < g.radius * 0.4 || far > g.radius * 2) return;
    const push = (9 * dt) / far;
    s.shove.x += off.x * push; s.shove.y += off.y * push; s.shove.z += off.z * push;
  };
  const go = (w: Stage, next: Part) => { w.stageOf = part = next; since = 0; };

  return {
    ...(say.start && { say: say.start }),
    from: (w) => { w.dim = 0; },
    enter(w) {
      line(w);
      audio.prepare('whistle', 'wing_flare', 'glider_open', 'glider_close');
    },
    update(w, dt) {
      since += dt;
      const run = w.run!;
      pace(w);
      if (part === 'brief') {
        if ((since > BRIEF - 1.2 || w.pressed?.whistled) && w.director.showing) w.director.release(1.5);
        if (w.ride!.guided === undefined) {
          go(w, 'run');
          w.trial.begin(w.winnings.best(id));
        }
      } else if (part === 'run') {
        if (w.leap!.last.count > catches) {
          catches = w.leap!.last.count;
          // Vael came unasked: that is no catch
          if (!w.leap!.last.saved) run.caught();
        }
        help(w, dt);
        const news = run.step(w.hero.position, w.flying!.effort, dt);
        if (news) {
          w.gates.pass(run.next, news !== 'missed');
          if (news === 'missed') audio.vael('worry', w.hero.position);
          else {
            const s = w.flying!, k = news === 'clean' ? 7 : 2.5, speed = Math.max(s.airspeed, 1);
            // A gate flown through its middle throws a wind behind you
            if (!w.leap!.away) { s.shove.x += (s.air.x / speed) * k; s.shove.y += (s.air.y / speed) * k; s.shove.z += (s.air.z / speed) * k; }
            w.sparks.throw(news === 'clean' ? 60 : 26, w.hero.position, v(s.air.x, s.air.y, s.air.z).multiplyScalar(0.6), 14, new THREE.Color(3, 1.9, 0.7), 0.9, 0.09);
            audio.play('wing_flare', w.hero.position, { speed: news === 'clean' ? 1.5 : 1.2, gain: 0.8 });
          }
          if (say.gate && run.next === say.gate[0]) w.say(say.gate[1]);
        }
        w.trial.run(run);
        // A moment to enjoy it before the numbers come
        landed = run.done ? landed + dt : 0;
        if (landed > (id === 'catch' ? 2.4 : 0.7) && !run.lost) {
          const { medal, time } = run, won = w.winnings.win(id, medal, time);
          w.trial.result({ medal, time, marks: won.marks, record: won.best });
          go(w, 'won');
          audio.vael('joy', w.hero.position);
          // On the way that the last gate points, where nothing stands
          const s = w.flying!, { heading } = course.gates.at(-1)!;
          w.course = { to: { x: s.position.x + Math.sin(heading) * 900, y: Math.max(s.position.y, 60) + 130, z: s.position.z + Math.cos(heading) * 900 }, pace: 32 };
          w.director.show(flank(w, id === 'dive' ? -1 : 1));
          if (say.end) w.say(say.end);
        } else if (run.lost) {
          w.trial.result(undefined);
          go(w, 'lost');
          audio.vael('worry', w.hero.position);
        }
      } else {
        if (!leaving) {
          again = part === 'lost' ? since > 3.4 || !!w.pressed?.fire : since > 0.6 && !!w.pressed?.fire;
          leaving = again || (part === 'won' && ((since > 8.5 && !w.hud.speaking) || (since > 1.2 && !!w.pressed?.whistled)));
        }
        // A look at the two of them, and then the sky is the player's again while the numbers stand
        if (part === 'won' && since > 3.6 && w.course) {
          w.course = undefined;
          w.director.release(1.6);
        }
        if (leaving) w.dim = Math.min(1, w.dim + dt / 0.45);
        if (again && w.dim >= 1) return line(w);
      }
      if (!leaving) w.dim = Math.max(0, w.dim - dt / 0.6);
    },
    // Once Vael has been called, the thing to look for is Vael
    goal: (w) => (part !== 'run' ? undefined : w.run?.gate ?? (id === 'catch' && w.leap?.mode === 'called' ? w.ride!.state.position : undefined)),
    hint: (w) => (part === 'run' ? HINTS[id](w) : part === 'won' && since > 1 ? hint('combat.retry', KEYS.breath) : undefined),
    until: (w) => part === 'won' && leaving && !again && w.dim >= 1,
  };
}
