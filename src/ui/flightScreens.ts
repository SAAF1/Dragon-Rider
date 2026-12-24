import type { CopyKey } from '../core/copy';
import type { FlightState } from '../physics/flightModel';
import { KEYS } from '../play/controls';
import type { FlightNotice } from '../play/session';
import { ZONES, type ZoneId } from '../world/zones';
import { el } from './dom';
import { floor } from './floor';
import { Fade, Instruments, Notices } from './hudParts';
import { Prompt } from './prompts';

export interface FlightHud {
  /** Speed, height, at most one message, and what a new pilot has yet to learn. Cheap to call every frame. hunted: a fight has its own screen. */
  show(state: FlightState, notice: FlightNotice, dt?: number, hunted?: boolean): void;
  dispose(): void;
}

/** Most urgent first. */
const NOTICES: [keyof FlightNotice, CopyKey, 'news' | 'danger'][] = [
  ['stall', 'hud.stall_warning', 'danger'], ['edge', 'hud.world_edge', 'news'], ['crash', 'hud.crash_recover', 'news'], ['thermal', 'hud.thermal_detected', 'news'], ['jet', 'hud.jetstream_entered', 'news'],
];

/** What a new pilot learns, one thing at a time, and how to tell that it was done. */
const LESSONS: { id: string; text: CopyKey; keys: () => readonly string[]; done(s: FlightState): boolean }[] = [
  { id: 'bank', text: 'tutorial.bank', keys: () => [KEYS.left[0]!, KEYS.right[0]!], done: (s) => Math.abs(s.bank) > 0.55 },
  { id: 'flap', text: 'tutorial.flap', keys: () => KEYS.beat, done: (s) => s.effort > 0.85 && s.pitch > 0.12 },
  { id: 'dive', text: 'tutorial.dive', keys: () => [KEYS.tuck[0]!], done: (s) => s.tuck > 0.8 },
  { id: 'climb', text: 'tutorial.climb', keys: () => [KEYS.up[0]!], done: (s) => s.pitch > 0.4 },
  { id: 'brake', text: 'tutorial.brake', keys: () => KEYS.flare, done: (s) => s.flare > 0.8 },
];
const LEARNT = 'dragonsky.learnt';

/** The reach of the Veyr that a place belongs to, if it is well inside one. */
export function zoneAt({ x, y, z }: { x: number; y: number; z: number }): ZoneId | undefined {
  for (const [id, { centre, altitude }] of Object.entries(ZONES) as [ZoneId, (typeof ZONES)[ZoneId]][]) {
    if (Math.hypot(x - centre[0], z - centre[1]) < 800 && y > altitude[0] - 80 && y < altitude[1] + 120) return id;
  }
  return undefined;
}

export function flightHud(root: HTMLElement): FlightHud {
  const notices = new Notices(), instruments = new Instruments(), prompt = new Prompt();
  const place = el('h2', 'place'), placeFade = new Fade(place);
  const node = el('div', 'hud', undefined, notices.node, place, el('div', 'side', undefined, instruments.node), prompt.node);
  root.replaceChildren(node);
  let learnt: string[] = [];
  try {
    learnt = String(localStorage.getItem(LEARNT) ?? '').split(',');
  } catch {
    // Storage blocked: the lessons come again.
  }
  let lesson = LESSONS.find(({ id }) => !learnt.includes(id));
  let quiet = 4, look = 0, here: ZoneId | undefined, placeLeft = 0;
  return {
    show(state, notice, dt = 1 / 60, hunted = false) {
      instruments.show({ speed: state.airspeed, height: state.position.y }, dt);
      let told: (typeof NOTICES)[number] | undefined;
      if (!hunted) for (const one of NOTICES) if (notice[one[0]]) { told = one; break; }
      const danger = told?.[2] === 'danger', warned = floor.ask('warning', danger), news = floor.ask('news', !!told && !danger);
      notices.show(told && (danger || news) ? told[1] : undefined, told?.[2], danger ? warned : news);

      // The name of a reach, on the way in
      if ((look -= dt) <= 0) {
        look = 0.7;
        const next = zoneAt(state.position);
        if (next && next !== here) {
          here = next;
          place.replaceChildren(el('span', '', ZONES[next].label));
          placeLeft = 4.2;
        }
      }
      const named = floor.ask('place', placeLeft > 0 && !hunted);
      if (named) placeLeft -= dt;
      placeFade.set(named);

      quiet -= dt;
      if (lesson?.done(state)) {
        learnt.push(lesson.id);
        try {
          localStorage.setItem(LEARNT, learnt.filter(Boolean).join());
        } catch {
          // As above.
        }
        lesson = LESSONS.find(({ id }) => !learnt.includes(id));
        quiet = 3;
      }
      if (lesson && quiet <= 0 && !hunted) prompt.show(lesson.text, lesson.keys());
      else prompt.show();
      prompt.tick(dt, floor.ask('prompt', prompt.wanted));
      floor.settle(dt);
    },
    dispose() {
      floor.clear();
      prompt.dispose();
      node.remove();
    },
  };
}
