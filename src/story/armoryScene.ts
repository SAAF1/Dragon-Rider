import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import type { Mood } from '../light/moods';
import { PIECES, type Piece } from '../play/gear';
import { FOOT_KEYS } from '../play/controls';
import type { Shot } from '../play/director';
import { HERO_LAYER } from '../rendering/atmosphere';
import { loadAsset } from '../world/assets';
import { Mason, stone } from '../world/court';
import { attend, c, HIGH_MOODS, kaelFace, NORTH, onCourt, vaelFace } from './aether';
import { closeUp, talk } from './film';
import type { Scene } from './runner';
import type { Stage } from './stage';

/** Warm late light, long shadows. */
const LATE: Mood = { ...HIGH_MOODS.court, height: 21, haze: 3.4, key: 0.05 };
const FILES: Record<Piece, string> = { saddle: 'gear_saddle', fin: 'gear_tail_fin', winch: 'gear_winch' };
/** Three stands on the western side of the court, in a shallow bow. */
const STANDS: Record<Piece, { at: THREE.Vector3; long: number }> = {
  saddle: { at: c(-8.2, 0, 5.4), long: 1.25 }, fin: { at: c(-9.2, 0, 2.2), long: 1.6 }, winch: { at: c(-8.6, 0, -1.2), long: 1.15 },
};
const VAEL = c(0.4, 0, 3.2), FACING = -Math.PI / 2 - 0.12;
const TALL = 1.02;

/** Plinths with the gear on them. */
export class Rack {
  readonly object = new THREE.Group();
  private readonly pieces = new Map<Piece, THREE.Object3D>();

  static async load(): Promise<Rack> {
    const rack = new Rack(), material = await stone();
    const models = await Promise.all(PIECES.map(async (piece) => (await loadAsset(FILES[piece])).scene.clone()));
    PIECES.forEach((piece, i) => {
      const { at, long } = STANDS[piece], mason = new Mason(), TAU = Math.PI * 2;
      for (let k = 0; k < 6; k++) mason.wedge(0.02, 0.62, (k / 6) * TAU, ((k + 1) / 6) * TAU, 0.2, 0.2, 0.42 + (k % 3) * 0.08, 0, 0.008);
      for (let k = 0; k < 6; k++) mason.wedge(0.02, 0.46, ((k + 0.5) / 6) * TAU, ((k + 1.5) / 6) * TAU, TALL - 0.12, TALL - 0.32, 0.5 + (k % 2) * 0.08, 0, 0.006);
      mason.wedge(0.02, 0.58, 0, TAU, TALL, 0.12, 0.6, 0, 0.004);
      mason.wedge(0.5, 0.545, 0, TAU, TALL + 0.008, 0.02, 0.5, 1, 0);
      const plinth = new THREE.Mesh(mason.build(), material), model = models[i]!, holder = new THREE.Group();
      plinth.castShadow = plinth.receiveShadow = true;
      plinth.layers.enable(HERO_LAYER);
      model.traverse((node) => {
        if (/_LOD1$/.test(node.name)) node.visible = false;
        if (!(node instanceof THREE.Mesh)) return;
        node.castShadow = node.receiveShadow = true;
        node.layers.enable(HERO_LAYER);
      });
      // Whatever its own origin is, it stands in the middle of the plinth
      const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()), k = long / Math.max(size.x, size.y, size.z), middle = box.getCenter(new THREE.Vector3());
      model.position.set(-middle.x, -box.min.y, -middle.z);
      holder.add(model);
      holder.scale.setScalar(k);
      holder.position.copy(at).setY(at.y + TALL + 0.02);
      holder.rotation.y = Math.PI / 2 + (i - 1) * 0.22;
      plinth.position.copy(at);
      rack.pieces.set(piece, holder);
      rack.object.add(plinth, holder);
    });
    rack.object.visible = false;
    return rack;
  }

  /** Put out what is still for sale, or take everything away. */
  show(sold: readonly Piece[] | undefined): void {
    this.object.visible = !!sold;
    for (const [piece, model] of this.pieces) model.visible = !sold?.includes(piece);
  }
}

/** Where to look from when a piece is bolted on. */
const FITTING: Record<Piece, (t: number) => Shot> = {
  // Along the back between the half open wings, with Kael and the plinths beyond
  saddle: () => ({ from: (t) => c(2.9 - t * 0.14, 3.5 - t * 0.03, 3.45), at: c(-0.2, 2.05, 3.2), fov: 38, hand: 0.6 }),
  fin: () => ({ from: (t) => c(7.6 - t * 0.12, 1.7, 0.4), at: c(5.2, 0.95, 3.7), fov: 40, hand: 0.6 }),
  winch: () => ({ from: (t) => c(1.9 - t * 0.1, 2.3, 0.1), at: c(1.3, 1.7, 3.3), fov: 38, hand: 0.6 }),
};

let part: 'choose' | 'fit' | 'grow' = 'choose', since = 0, first = true;
const before = (w: Stage): Piece | undefined => PIECES.find((p) => Math.hypot(STANDS[p].at.x - w.hero.position.x, STANDS[p].at.z - w.hero.position.z) < 2.3);
const grown = (w: Stage) => (w.winnings.gear.length ? 2 : 1);

const setUp = (w: Stage) => {
  onCourt(w);
  w.set(LATE, 1.95, 'grotto');
  w.rack.show(w.winnings.gear);
  w.troupe.soren.put(c(-5.4, 0, 6.8), -2.2, 'listen');
  w.troupe.astrid.hide();
  w.troupe.mounts[0]!.hide();
  w.chick.put(VAEL, FACING, grown(w));
  w.hero.put(c(-4.6, 0, 4.2), -Math.PI / 2 + 0.2);
  part = 'choose';
};
/** Vael and Soren take an interest in whatever Kael does. */
const mind = (w: Stage) => {
  const { soren, kael } = w.troupe, piece = before(w);
  soren.gaze.at = kaelFace(w).face;
  kael.at = piece ? STANDS[piece].at.clone().setY(STANDS[piece].at.y + 1.4) : w.hud.line?.endsWith('_soren') ? soren.face : undefined;
  w.chick.watch = piece ? STANDS[piece].at.clone().setY(STANDS[piece].at.y + 1.3) : kaelFace(w).face;
  w.chick.wants.tilt = piece ? 0.45 : 0;
};

export const a3_armory: Scene<Stage> = {
  place: 'ui.roost.academy_armory_title', objective: 'story.objectives.a3_armory', next: 'a3_spar',
  begin(w) {
    setUp(w);
    audio.prepare('hook_catch', 'vael_grown_roar', 'vael_grown_joy');
  },
  steps: [
    talk(['dialogue.a3_armory.01_soren', 'dialogue.a3_armory.02_soren'], {
      '01': () => ({ from: (t: number) => c(-3.4 - t * 0.12, 1.75, -2.6 + t * 0.16), at: c(-8.6, 1.25, 3), fov: 44, hand: 0.5 }),
      '02': (w) => closeUp(w.troupe.soren, -0.5, 1.7),
    }, { enter: (w) => { w.hero.still = 'idle'; }, update: mind }),
    {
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
          w.rack.show(winnings.gear);
          w.hero.still = 'idle';
          chick.watch = undefined;
          w.director.show(FITTING[piece](0));
          return;
        }
        const past = (t: number) => since >= t && since - dt < t;
        if (part === 'fit') {
          if (past(0.9)) {
            w.dress();
            audio.play('hook_catch', chick.at, { speed: 0.8 });
          }
          if (past(1.5)) audio.play('hook_catch', chick.at, { speed: 1.25 });
          // Is it on? A shake from nose to tail
          chick.wants.shake = since > 1.9 && since < 2.8 ? 0.55 : 0;
          chick.wants.flutter = since < 3.2 && !w.winnings.has('fin') && !w.winnings.has('winch') ? 0.95 : 0;
          if (past(3)) audio.vael('chirp', chick.at);
          if (since > 4.2) {
            part = first ? 'grow' : 'choose';
            since = 0;
            if (!first) { w.director.release(1.2); w.hero.still = undefined; }
            else w.director.show({ from: (t) => c(-6.6 - t * 0.12, 1.1, -0.4 - t * 0.1), at: (t) => c(0.4, 1.9 + Math.min(t, 4) * 0.25, 3.2), fov: 50, hand: 0.6 });
          }
          return;
        }
        // Thermal Soarer: it gathers, and then it opens
        chick.watch = since < 1.4 ? undefined : c(-7, 4.5, 2);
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
        if (past(4.8)) w.say(['dialogue.a3_armory.03_kael']);
        if (past(5)) w.director.show(closeUp(kaelFace(w), 0.5, 1.7));
        if (since > 9.4 && !w.hud.speaking) {
          part = 'choose';
          since = 0;
          w.hero.still = undefined;
          w.director.release(1.4);
        }
      },
      goal: (w) => (part !== 'choose' ? undefined : w.winnings.gear.length ? w.chick.at.clone().setY(w.chick.at.y + 2.7) : STANDS.saddle.at.clone().setY(STANDS.saddle.at.y + 2.2)),
      hint(w) {
        if (part !== 'choose') return undefined;
        const piece = before(w);
        if (piece) return w.winnings.affords(piece) ? { text: 'ui.roost.fit', keys: FOOT_KEYS.use } : undefined;
        return w.winnings.gear.length && w.near(w.chick.at, 4) ? { text: 'hud.mount_prompt', keys: FOOT_KEYS.use } : undefined;
      },
      until: (w, t) => t > 1 && part === 'choose' && !before(w) && w.winnings.gear.length > 0 && w.near(w.chick.at, 4) && w.feet.use,
    },
    talk(['dialogue.a3_armory.04_soren'], { '04': (w) => {
      const v = vaelFace(w).face;
      return { from: (t: number) => c(-7.4 - t * 0.1, 1.5, 5.2), at: v.clone().lerp(w.troupe.soren.face, 0.3).setY(v.y - 0.35), fov: 44, hand: 0.6 };
    } }, {
      enter(w) {
        w.shop.clear();
        w.hero.put(c(-1.6, 0, 5.4), NORTH + 1.2);
        w.hero.still = 'idle';
        w.troupe.soren.goal = { to: c(-3.4, 0, 6.4), facing: 2.4 };
      },
      update: (w) => { attend(w); w.chick.wants.crouch = 0.5; },
    }),
  ],
  end(w) {
    w.rack.show(undefined);
    w.shop.clear();
    w.hero.still = undefined;
    w.director.drop();
  },
};
