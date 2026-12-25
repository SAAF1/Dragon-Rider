import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { written } from '../core/copy';
import type { Mood } from '../light/moods';
import { PIECES, type Piece } from '../play/gear';
import { FOOT_KEYS } from '../play/controls';
import type { Shot } from '../play/director';
import { armoury, TACK } from '../world/academy';
import { attend, HIGH_MOODS, kaelFace, NORTH, onCourt, vaelFace } from './aether';
import { talk } from './film';
import type { Scene } from './runner';
import type { Stage } from './stage';
import { lines } from './talk';

/** Warm late light, long shadows. */
const LATE: Mood = { ...HIGH_MOODS.court, height: 21, haze: 3.4, key: 0.05 };
/** The stands by the forge, the fin in the middle. */
const { saddle, fin, winch } = armoury(), STANDS: Record<Piece, THREE.Vector3> = { saddle, fin, winch };
/** A place seen from the stand in the middle: metres out onto the court, up, and towards the saddle. Whoever faces 0 here looks at the saddle's side, -PI / 2 into the forge. */
const a = (out: number, up: number, side: number) => new THREE.Vector3(fin.x - side, fin.y + up, fin.z + out);
const turned = (heading: number) => heading - Math.PI / 2;
const VAEL = a(9.6, 0, 1), FACING = turned(-Math.PI / 2 - 0.12);

/** Where to look from when a piece is bolted on. */
const FITTING: Record<Piece, (t: number) => Shot> = {
  // Along the back between the half open wings, with Kael and the plinths beyond
  saddle: () => ({ from: (t) => a(12.1 - t * 0.14, 3.5 - t * 0.03, 1.25), at: a(9, 2.05, 1), fov: 38, hand: 0.6 }),
  fin: () => ({ from: (t) => a(16.8 - t * 0.12, 1.7, -1.8), at: a(14.4, 0.95, 1.5), fov: 40, hand: 0.6 }),
  winch: () => ({ from: (t) => a(11.1 - t * 0.1, 2.3, -2.1), at: a(10.5, 1.7, 1.1), fov: 38, hand: 0.6 }),
};

let part: 'choose' | 'fit' | 'tight' | 'grow' = 'choose', since = 0, first = true;
const before = (w: Stage): Piece | undefined => PIECES.find((p) => Math.hypot(STANDS[p].x - w.hero.position.x, STANDS[p].z - w.hero.position.z) < 2.3);
/** Whatever Vael wears is no longer on its stand. */
const show = (sold: readonly Piece[]) => { TACK.taken = sold; };
const grown = (w: Stage) => (w.winnings.gear.length ? 2 : 1);

const setUp = (w: Stage) => {
  onCourt(w);
  w.set(LATE, turned(1.95), 'grotto');
  show(w.winnings.gear);
  w.troupe.soren.put(a(3.8, 0, 4.6), turned(-2.2), 'listen');
  w.troupe.astrid.hide();
  w.troupe.mounts[0]!.hide();
  w.chick.put(VAEL, FACING, grown(w));
  w.hero.put(a(4.6, 0, 2), turned(-Math.PI / 2 + 0.2));
  part = 'choose';
};
/** Vael and Soren take an interest in whatever Kael does. */
const mind = (w: Stage) => {
  const { soren, kael } = w.troupe, piece = before(w);
  soren.gaze.at = kaelFace(w).face;
  kael.at = piece ? STANDS[piece].clone().setY(STANDS[piece].y + 1.4) : w.hud.line?.endsWith('_soren') ? soren.face : undefined;
  w.chick.watch = piece ? STANDS[piece].clone().setY(STANDS[piece].y + 1.3) : kaelFace(w).face;
  w.chick.wants.tilt = piece ? 0.45 : 0;
};

export const a3_armory: Scene<Stage> = {
  place: 'ui.roost.academy_armory_title', objective: 'story.objectives.a3_armory', next: 'a3_spar',
  begin(w) {
    setUp(w);
    audio.prepare('hook_catch', 'vael_grown_roar', 'vael_grown_joy');
  },
  steps: [
    talk(lines('a3_armory', 1, 1), {
      '01': () => ({ from: (t: number) => a(5.8 - t * 0.12, 1.75, -4.8 + t * 0.16), at: a(0.8, 1.25, 1.9), fov: 46, hand: 0.5 }),
    }, { enter: (w) => { w.hero.still = 'idle'; }, update: mind }),
    {
      // Soren goes on while Kael already looks round
      say: lines('a3_armory', 2, 2),
      enter(w) {
        w.hero.still = undefined;
        w.director.release(1.4);
        part = 'choose';
        since = 0;
      },
      update(w, dt) {
        since += dt;
        const { chick, winnings } = w;
        if (part === 'choose') {
          mind(w);
          const piece = before(w);
          w.shop.show(winnings, piece);
          if (!piece || !w.feet.use || !winnings.buy(piece)) return;
          first = winnings.gear.length === 1;
          part = 'fit';
          since = 0;
          w.shop.clear();
          show(winnings.gear);
          w.hero.still = 'idle';
          chick.watch = undefined;
          w.director.show(FITTING[piece](0));
          return;
        }
        const past = (t: number) => since >= t && since - dt < t;
        if (part === 'fit') {
          // The piece sits, and the player pulls the straps tight
          if (past(0.9)) {
            w.dress();
            audio.play('hook_catch', chick.at, { speed: 0.8 });
          }
          if (since > 1.2 && w.feet.use) {
            part = 'tight';
            since = 0;
            audio.play('hook_catch', chick.at, { speed: 1.25 });
          }
          chick.wants.flutter = !winnings.has('fin') && !winnings.has('winch') ? 0.95 : 0;
          return;
        }
        if (part === 'tight') {
          // Is it on? A shake from nose to tail
          chick.wants.shake = since > 0.3 && since < 1.2 ? 0.55 : 0;
          chick.wants.flutter = since < 1.4 && !winnings.has('fin') && !winnings.has('winch') ? 0.95 : 0;
          if (past(1.2)) audio.vael('chirp', chick.at);
          if (since > 2) {
            part = first ? 'grow' : 'choose';
            since = 0;
            if (!first) { w.director.release(1.2); w.hero.still = undefined; }
            else w.director.show({ from: (t) => a(2.6 - t * 0.12, 1.1, -2.6 - t * 0.1), at: (t) => a(9.6, 1.9 + Math.min(t, 4) * 0.25, 1), fov: 50, hand: 0.6 });
          }
          return;
        }
        // Thermal Soarer: it gathers, and then it opens
        chick.watch = since < 1.4 ? undefined : a(2.2, 4.5, -0.2);
        chick.wants.crouch = since < 1.5 ? 0.8 : 0;
        chick.wants.shake = since > 0.8 && since < 1.8 ? 0.6 : 0;
        if (past(1.4)) chick.age = 2;
        chick.wants.flutter = since > 2.2 && since < 6 ? 1 : 0;
        chick.wants.gape = since > 3 && since < 4.6 ? 1 : 0;
        if (past(3)) {
          audio.stage = 'grown';
          audio.vael('roar', chick.at);
          w.hud.tell('ui.roost.evolution_tier_2');
        }
        // Kael says so while walking round them
        if (since > 5.2) {
          w.say(lines('a3_armory', 3, 3));
          chick.wants.flutter = chick.wants.gape = 0;
          part = 'choose';
          since = 0;
          w.hero.put(w.hero.position.clone(), Math.atan2(chick.at.x - w.hero.position.x, chick.at.z - w.hero.position.z));
          w.director.release(1.4);
        }
      },
      goal: (w) => (part !== 'choose' ? undefined : w.winnings.gear.length ? w.chick.at.clone().setY(w.chick.at.y + 2.7) : STANDS.saddle.clone().setY(STANDS.saddle.y + 2.2)),
      hint(w) {
        if (part === 'fit' && since > 1.2) return { text: written('tutorial.strap') ? 'tutorial.strap' : 'ui.roost.fit', keys: FOOT_KEYS.use };
        if (part !== 'choose') return undefined;
        const piece = before(w);
        if (piece) return w.winnings.affords(piece) ? { text: 'ui.roost.fit', keys: FOOT_KEYS.use } : undefined;
        return w.winnings.gear.length && !w.hud.speaking && w.near(w.chick.at, 4) ? { text: 'hud.mount_prompt', keys: FOOT_KEYS.use } : undefined;
      },
      until: (w, t) => t > 1 && part === 'choose' && !before(w) && w.winnings.gear.length > 0 && !w.hud.speaking && w.near(w.chick.at, 4) && w.feet.use,
    },
    talk(lines('a3_armory', 4), { '04': (w) => {
      const v = vaelFace(w).face;
      return { from: (t: number) => a(1.8 - t * 0.1, 1.5, 3), at: v.clone().lerp(w.troupe.soren.face, 0.3).setY(v.y - 0.35), fov: 44, hand: 0.6 };
    } }, {
      enter(w) {
        w.shop.clear();
        w.hero.put(a(7.6, 0, 3.2), turned(NORTH + 1.2));
        w.hero.still = 'idle';
        w.troupe.soren.goal = { to: a(5.8, 0, 4.2), facing: turned(2.4) };
      },
      update: (w) => { attend(w); w.chick.wants.crouch = 0.5; },
    }),
  ],
  end(w) {
    show([]);
    w.shop.clear();
    w.hero.still = undefined;
    w.director.drop();
  },
};
