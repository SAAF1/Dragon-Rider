import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { ARC, SKY_BOLT } from '../combat/lightning';
import { callDown } from '../light/fires';
import type { Mood } from '../light/moods';
import { takeBlow } from '../physics/flightModel';
import { KEYS } from '../play/controls';
import { curve } from '../play/rail';
import { attend, c, kaelFace, NORTH, onCourt, SPOT, together, vaelFace } from './aether';
import { beside, closeUp } from './film';
import type { Scene } from './runner';
import { spot, SQUALL } from './sparScene';
import { inSaddle } from './saddle';
import type { Stage } from './stage';
import { lines } from './talk';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const AZURE = new THREE.Color(0.22, 0.52, 1), FLASH = new THREE.Color(0.62, 0.78, 1), WARM = new THREE.Color(1, 0.8, 0.58);
/** The squall at its height, and the hush after it. */
const DARK: Mood = { ...SQUALL, height: 40, haze: 0.6, low: 1, veil: 1, mist: 0.0002, key: -2.6, storm: 1 };
const HUSH: Mood = { height: 9, haze: 1.2, cover: 0.72, low: 1.2, veil: 0.12, storm: 0.3, mist: 0.0002, swell: 0.8, key: -0.8 };

/** Where the bolt strikes the ring, where Astrid's dragon loses the wind, and where Vael starts. */
const RING = v(1735, 2030, -1900), FALTERS = v(1716, 1800, -1690), START = v(1560, 1905, -1395);
const TOWARDS = Math.atan2(FALTERS.x - START.x, FALTERS.z - START.z);
/** Seconds to get there, to spread the wings, and to break the ice. */
const LIMIT = { dive: 19, spread: 4.2, ice: 9 };
/** Metres between Vael and Astrid that will do. */
const BETWEEN = 64;
/** Seconds of Tempest-Fire that storm-ice can bear. */
const BURN = 1.9;

let parted = 0, away = 0, since = 0, drunk = 0, lost = false, burnt = 0;

const hers = (w: Stage) => w.troupe.wings[0]!;
/** Every dragon but one falters: wings that find nothing to hold, a body that rolls and drops. */
const falter = (w: Stage, i: number, dt: number, t: number) => {
  const s = w.troupe.wings[i]!.state;
  if (!s) return;
  if (Math.floor(t / 0.9 + i * 0.4) !== Math.floor((t - dt) / 0.9 + i * 0.4)) {
    const a = t * 5 + i * 2;
    takeBlow(s, Math.sin(a) * 7, -2.5, Math.cos(a) * 7, 0.75);
    w.troupe.wings[i]!.dragon.hit(v(Math.sin(a), -0.4, Math.cos(a)).normalize(), 0.6);
  }
};
/** Close to her, or on the way down right over her: either way Vael is what the sky will strike. */
const between = (w: Stage) => {
  const h = hers(w).state!.position, p = w.flying!.position, over = p.y - h.y;
  return w.near(h, BETWEEN) || (over > 0 && over < 110 && Math.hypot(p.x - h.x, p.z - h.z) < BETWEEN);
};
/** She sinks in a slow, uneven spiral, always near the same place. */
const sinking = (w: Stage, t: number) => {
  const a = t * 0.75;
  w.troupe.courses[0] = { to: v(FALTERS.x + Math.sin(a) * 34, FALTERS.y - t * 2 + Math.sin(t * 2.1) * 5, FALTERS.z + Math.cos(a) * 34), pace: 17 };
};
const flash = (w: Stage, at: THREE.Vector3, strength: number, size: number) => { w.glow = { at, colour: FLASH, strength, size }; };
/** Violet light in the clouds behind whoever is filmed, so that wings and scales stand out dark before it. */
const sheet = (w: Stage, right: number, ahead: number) => {
  const s = w.flying!, low = beside(spot(s), s.heading, right, -160, ahead);
  callDown(low, low.clone().add(v(180, 420, 120)), true);
};
const mouth = (w: Stage) => w.parts.vael.socket('socket_breath_origin')!.getWorldPosition(v(0, 0, 0));

const inStorm = (w: Stage) => {
  w.clear('world');
  w.egg.visible = false;
  w.glow = undefined;
  w.takeWing(START, TOWARDS);
  w.set(DARK, -2.35, 'last_fight');
  w.rain.strength = 1;
  audio.stage = 'grown';
  hers(w).launch(v(FALTERS.x + 20, FALTERS.y + 14, FALTERS.z + 30), NORTH, 20);
  w.troupe.wings[1]!.launch(v(1330, 1830, -1620), 1.2, 26);
  w.troupe.wings[2]!.launch(v(1900, 1890, -1500), -1.4, 26);
  w.crowded();
  since = drunk = burnt = 0;
  lost = false;
};

export const a3_awakening: Scene<Stage> = {
  place: 'hud.altitude_academy', objective: 'story.objectives.a3_awakening', next: 'a4_maelstrom',
  begin(w) {
    inStorm(w);
    audio.prepare('thunder', 'thunder_far', 'storm_bolt', 'tempest', 'static', 'ice_groan', 'ice_shatter', 'vael_grown_roar', 'vael_grown_worry', 'last_fight', 'awakening');
  },
  failed: () => lost,
  update(w, dt) {
    since += dt;
    w.tempest.begin(w.time);
    const { vael } = w.parts, s = w.flying;
    // Static plays over skin that holds a storm
    if (vael.veins > 0.6 && s && Math.random() < dt * 26 * Math.min(vael.veins, 2)) {
      const [left, right] = vael.wingtips() as [THREE.Vector3, THREE.Vector3], tip = (Math.random() < 0.5 ? left : right).clone(), body = spot(s);
      const from = tip.clone().lerp(body, Math.random() * 0.6);
      w.lightning.strike(from, from.clone().lerp(body, 0.35 + Math.random() * 0.4).add(v((Math.random() - 0.5) * 2, Math.random() * 1.4, (Math.random() - 0.5) * 2)), ARC);
    }
  },
  steps: [
    {
      // The bolt strikes the outer ring
      enter(w) {
        w.director.show({ from: (t) => v(1545 - t * 3, 1846, -1455 - t * 2), at: (t) => v(1716, 1905 - t * 9, -1810), fov: 58, hand: 1.4 });
        since = 0;
      },
      update(w, dt, t) {
        w.course = { to: { x: FALTERS.x, y: START.y - 10, z: FALTERS.z }, pace: 30 };
        sinking(w, t);
        w.troupe.courses[1] = { to: v(1400, 1800, -1500), pace: 24 };
        w.troupe.courses[2] = { to: v(1790, 1860, -1400), pace: 24 };
        const past = (at: number) => t >= at && t - dt < at;
        if (past(0.9)) {
          w.lightning.strike(RING.clone().add(v(-120, 640, -40)), RING, { ...SKY_BOLT, width: 2.4, life: 1.1, arms: 10 });
          audio.bolt(RING.clone().add(v(-120, 640, -40)), RING, 2.4);
          audio.vael('worry', hers(w).state!.position);
          w.sparks.throw(150, RING, v(0, -14, 8), 34, new THREE.Color(4, 4.6, 6), 1.8, 0.75);
        }
        if (t > 0.9) flash(w, RING.clone().add(v(0, 0, 25)), 90000 * Math.exp(-(t - 0.9) * 3.2) * (0.7 + 0.3 * Math.sin(t * 50)), 60);
        // It runs down the stone from clasp to clasp
        if (t > 1.05 && t < 2.6 && Math.random() < dt * 14) {
          const a = Math.random() * 1.9 * (Math.random() < 0.5 ? 1 : -1), b = a + 0.22, at = (q: number) => RING.clone().add(v(Math.sin(q) * 300, (Math.cos(q) - 1) * 330, Math.sin(q) * 135 + 24));
          w.lightning.strike(at(a), at(b), { width: 0.8, life: 0.25, arms: 3, rough: 0.12, bright: 14 });
        }
        if (t > 1.1) for (const i of [0, 1, 2]) falter(w, i, dt, t);
      },
      until: (_, t) => t > 3.6,
    },
    {
      from: inStorm,
      say: lines('a3_awakening', 1, 1),
      enter(w) {
        w.glow = undefined;
        w.course = undefined;
        w.director.release(1.2);
        since = 0;
        w.ride!.watch(hers(w).state!.position);
      },
      update(w, dt, t) {
        sinking(w, t + 3.6);
        for (const i of [0, 1, 2]) falter(w, i, dt, t);
        w.ride!.watch(hers(w).state!.position);
        if (Math.floor(t / 2.6) !== Math.floor((t - dt) / 2.6)) {
          const a = t * 3.7, foot = v(FALTERS.x + Math.sin(a) * 420, 1500, FALTERS.z + Math.cos(a) * 420);
          w.lightning.strike(foot.clone().add(v(60, 1000, 40)), foot);
          audio.bolt(foot.clone().add(v(60, 1000, 40)), foot, 1.5);
        }
        lost = t > LIMIT.dive;
      },
      goal: (w) => hers(w).state?.position,
      hint: () => ({ text: 'tutorial.dive', keys: [KEYS.tuck[0]] }),
      until: (w, t) => t > 1.2 && between(w),
    },
    {
      // Between her and the sky. Time runs thick
      say: lines('a3_awakening', 2, 3),
      enter(w) {
        const s = w.flying!, h = hers(w).state!, over = v(h.position.x, h.position.y + 26, h.position.z), way = { x: Math.sin(s.heading) * 9, y: 3, z: Math.cos(s.heading) * 9 };
        w.ride!.watch(undefined);
        w.ride!.follow(curve(s.position, { x: s.air.x, y: s.air.y, z: s.air.z }, over, way, 2.2, { flare: (t) => (t > 1.1 ? 0.7 : 0), effort: (t) => (t > 1 ? 0.8 : 0.2) }));
        w.director.show({ from: (t) => beside(spot(s), s.heading, 9 - t * 0.5, -3.6, 11 - t * 0.5), at: () => spot(s).add(v(0, 1.2, 0)), fov: 50, hand: 1.6, ease: 0.7, lag: 24 });
        since = 0;
      },
      update(w, dt, t) {
        sinking(w, 9);
        const s = w.flying!, up = spot(s).add(v(0, 60, 0));
        w.tempo += ((t > 0.8 ? 0.55 : 1) - w.tempo) * (1 - Math.exp(-5 * dt));
        // Above them the cloud begins to glow
        flash(w, up, 700 * Math.min(t / 2, 1.4) * (0.6 + 0.4 * Math.sin(t * 23)), 26);
        if (Math.random() < dt * 9) {
          const a = Math.random() * 6.3, r = 30 + Math.random() * 60;
          audio.crackle(up, 2.5);
          w.lightning.strike(up.clone().add(v(Math.sin(a) * r, 40, Math.cos(a) * r)), up.clone().add(v(Math.sin(a + 1) * r * 0.5, 20, Math.cos(a + 1) * r * 0.5)), { width: 0.09, life: 0.3, arms: 3, rough: 0.16, bright: 12, loose: true });
        }
        if (Math.floor(t / 1.5) !== Math.floor((t - dt) / 1.5)) sheet(w, 260, -900);
        if (w.ride!.guided === undefined) w.ride!.follow(hover(w, 1.4));
        lost = t > LIMIT.spread + 4;
      },
      hint: (w) => (since > 1 ? { text: 'tutorial.siphon', keys: KEYS.flare } : (void w, undefined)),
      // Not before Astrid has been heard
      until: (w, t) => t > 2.4 && !!w.pressed?.spread,
    },
    {
      // Vael drinks the bolt
      enter(w) {
        const s = w.flying!;
        w.hud.hush();
        w.ride!.follow(hover(w, 6.5));
        const sky = spot(s).add(v(-70, 560, -40));
        w.lightning.strike(sky, spot(s).add(v(0, 1.2, 0)), { width: 0.17, life: 1.7, arms: 12, rough: 0.075, bright: 30 });
        audio.play('storm_bolt', s.position);
        audio.play('thunder', s.position, { gain: 1.6, speed: 0.85, delay: 0.12 });
        w.director.show({ from: (t) => beside(spot(s), s.heading, 8.5 - t * 1.5, -2.2 + t * 0.35, 12.5 - t * 0.9), at: () => spot(s).add(v(0, 0.9, 0)), fov: (t) => 50 - t * 1.6, hand: 2.2 });
        drunk = 0;
      },
      update(w, dt, t) {
        const s = w.flying!, { vael } = w.parts;
        sinking(w, 9);
        drunk += dt;
        w.tempo = t < 2.6 ? 0.32 : w.tempo + (1 - w.tempo) * (1 - Math.exp(-2.5 * dt));
        // From the spine outwards, until every vein burns
        vael.veins = THREE.MathUtils.smoothstep(t, 0.1, 1.7) * 2.6 * (0.86 + 0.14 * Math.sin(t * 31)) * (1 - 0.35 * THREE.MathUtils.smoothstep(t, 3.6, 5));
        if (t < 2.4 && Math.floor(t / 0.42) !== Math.floor((t - dt) / 0.42)) {
          const [l, r] = vael.wingtips() as [THREE.Vector3, THREE.Vector3];
          w.lightning.strike(spot(s).add(v(-60 + t * 20, 420, -30)), (Math.floor(t / 0.42) % 2 ? l : r).clone().lerp(spot(s), 0.45), { width: 0.085, life: 0.5, arms: 7, rough: 0.085, bright: 22 });
        }
        // From behind and above, as the camera sees it: the storm draws their outline
        w.glow = { at: beside(spot(s), s.heading, 4, 5, -6), colour: AZURE, strength: 420 * vael.veins * Math.exp(-t * 0.25), size: 5, haze: 0.4 };
        if (t > 2.6 && Math.floor(t / 1.5) !== Math.floor((t - dt) / 1.5)) sheet(w, -500, -800);
        if (t > 2.7 && t - dt <= 2.7) {
          audio.vael('roar', s.position);
          w.ride!.act('roar');
        }
      },
      until: (_, t) => t > 4.6,
    },
    {
      // Storm-ice breaks from the ring and falls on Astrid
      say: lines('a3_awakening', 4, 4),
      from(w) {
        inStorm(w);
        const s = w.flying!;
        Object.assign(s.position, { x: 1640, y: 1765, z: -1560 });
        w.parts.vael.veins = 1.7;
      },
      enter(w) {
        const s = w.flying!, h = hers(w).state!;
        const at = beside(spot(s), s.heading, 0, 46, 112);
        w.ice.drop(at, v(0, -4.2, 0));
        audio.play('ice_groan', at);
        // She hangs beneath it
        hers(w).launch(v(at.x + 12, at.y - 62, at.z + 6), h.heading, 18);
        w.ride!.follow(hover(w, 2.3));
        // Up from beneath her: what comes down, and on whom
        w.director.show({ from: (t) => beside(at, s.heading, -17 + t, -78, -30 + t), at: (t) => w.ice.at.clone().add(v(0, -16 + t * 2, 0)), fov: 56, hand: 1.6 });
        w.tempo = 1;
        since = burnt = 0;
      },
      update(w, dt, t) {
        const s = w.flying!, { ice, tempest, lightning } = w;
        w.parts.vael.veins = 1.7 + 0.35 * Math.sin(t * 9);
        w.troupe.courses[0] = { to: v(ice.at.x + Math.sin(t) * 16, ice.at.y - 62, ice.at.z + Math.cos(t) * 16), pace: 15 };
        falter(w, 0, dt, t);
        ice.at.addScaledVector(ice.going, dt);
        if (t > 2.1 && t - dt <= 2.1) w.director.release(0.9);
        w.ride!.watch(ice.at);
        // Hover a little: there is one thing to do here
        s.air.x *= 1 - 0.5 * dt; s.air.z *= 1 - 0.5 * dt;
        const m = mouth(w), to = ice.at.clone().sub(m), far = to.length();
        to.normalize();
        const nose = v(Math.sin(s.heading) * Math.cos(s.pitch), Math.sin(s.pitch), Math.cos(s.heading) * Math.cos(s.pitch));
        const firing = !!w.pressed?.fire && !w.director.showing;
        if (firing) {
          const aim = nose.dot(to) > 0.62 ? to : nose, end = m.clone().addScaledVector(aim, Math.min(far, 170));
          if (burnt === 0) audio.play('tempest', m);
          w.ride!.act('blow');
          tempest.jet(w, m, aim, { x: s.air.x, y: s.air.y, z: s.air.z }, dt);
          if (Math.random() < dt * 34) lightning.strike(m, end, { width: 0.1, life: 0.16, arms: 5, rough: 0.05, bright: 20 });
          if (aim === to) burnt += dt;
        } else burnt = Math.max(0, burnt - dt * 0.4);
        ice.heat.value = Math.min(burnt / BURN, 1);
        w.glow = firing ? undefined : { at: beside(spot(s), s.heading, 0, 3, 8), colour: AZURE, strength: 260, size: 5, haze: 0.3 };
        tempest.end(dt);
        lost = t > LIMIT.ice + 2.3 && burnt < 0.4;
      },
      goal: (w) => w.ice.at,
      hint: () => ({ text: 'tutorial.breath_charge', keys: KEYS.breath }),
      until: () => burnt > BURN,
    },
    {
      // It bursts, and there is silence
      say: lines('a3_awakening', 5, 5),
      enter(w) {
        const { ice } = w, s = w.flying!;
        ice.shatter();
        w.tempest.burst(ice.at, { x: 0, y: 0, z: 0 }, 2.4);
        flash(w, ice.at.clone(), 26000, 16);
        audio.play('ice_shatter', ice.at);
        w.tempo = 0.4;
        w.ride!.watch(undefined);
        away = s.heading;
        parted = 0;
        w.director.show({ from: (t) => beside(spot(s), s.heading, -7.5, 1.6 + t * 0.2, -9 + t * 0.8), at: ice.at.clone().lerp(spot(s), 0.5), fov: 58, hand: 2 });
      },
      update(w, dt, t) {
        w.tempest.end(dt);
        w.tempo += (1 - w.tempo) * (1 - Math.exp(-1.1 * dt));
        w.parts.vael.veins = Math.max(0.9, 2.2 * Math.exp(-t * 0.25));
        if (t > 0.4 && t < 2.2) w.glow = { at: w.ice.at.clone(), colour: FLASH, strength: 26000 * Math.exp(-t * 3), size: 16 };
        const wing = hers(w), s = w.flying!;
        w.course = { to: { x: s.position.x + Math.sin(away) * 300, y: s.position.y + 26, z: s.position.z + Math.cos(away) * 300 }, pace: 26 };
        // She finds the wind again and comes up to look
        w.troupe.courses[0] = wing.beside(s, 13, 0.5, 5);
        // What the sun throws back from the clouds ahead reaches her face
        if (t > 2.25 && !parted && wing.rider) w.glow = { at: beside(wing.rider.face, wing.state!.heading, -1.2, 1, 3), colour: WARM, strength: 9, size: 0.8, haze: 0 };
        else if (parted) w.glow = undefined;
        if (wing.rider && w.parts.rider) { wing.rider.glance = w.parts.vael.object.position.clone().setY(s.position.y + 0.5); w.parts.rider.glance = wing.rider.face; }
        if (t > 2.2 && t - dt <= 2.2) {
          const p = beside(spot(s), s.heading, 14, 1, 2);
          wing.launch(p, s.heading, s.airspeed);
          w.glow = undefined;
          w.director.show(inSaddle(() => spot(wing.state!), () => wing.state!.heading, () => wing.rider!.face, -1, 32));
          // The first sun finds a gap, from the side and a little behind: nobody has it in the face
          w.set({ ...HUSH, veil: 0.85, key: -1.7, storm: 0.6 }, s.heading - 1.9, 'title');
          w.shift(HUSH, 6);
          w.rain.strength = 0.25;
        }
        // Her face for as long as she speaks, and only then the two of them
        if (!parted && t > 5.4 && !w.hud.speaking) {
          parted = t;
          w.director.show({ from: (q) => beside(spot(s), s.heading, -11 + q * 0.6, 3.4, 12 - q), at: () => spot(s).add(v(0, 0.6, 0)), fov: 42, hand: 0.8 });
        }
      },
      until: (_, t) => !!parted && t > parted + 3,
    },
    { update: (w, dt) => { w.tempest.end(dt); w.dim = Math.min(1, w.dim + dt / 0.9); }, until: (w) => w.dim >= 1 },
    {
      // Soren says the forbidden name
      enter(w) {
        const { rider: r } = hers(w);
        if (r) r.glance = undefined;
        if (w.parts.rider) w.parts.rider.glance = undefined;
        onCourt(w);
        together(w);
        w.set(HUSH, -2.2, 'title');
        w.rain.strength = 0.18;
        w.dim = 1;
        w.chick.put(c(2.5, 0, 9.1), NORTH + 0.1, w.winnings.gear.length ? 2 : 1);
        w.hero.put(c(0.75, 0, 6.4), NORTH - 0.5);
        w.hero.still = 'idle';
        w.troupe.soren.put(c(2.35, 0, 4.55), 0.02, 'idle');
        w.troupe.astrid.put(SPOT.astrid, 0.5, 'idle');
        w.director.show({ from: (t) => c(7.2 - t * 0.25, 1.5, 4.4), at: (t) => c(2.2, 1.9 + t * 0.03, 6.6), fov: 40, hand: 0.5 });
      },
      update(w, dt, t) {
        w.tempest.end(dt);
        w.dim = Math.max(0, w.dim - dt / 1.1);
        attend(w);
        const { soren, astrid } = w.troupe, face = vaelFace(w);
        soren.gaze.at = astrid.gaze.at = face.face;
        w.chick.watch = kaelFace(w).face;
        w.chick.wants.flutter = 0.35;
        // The storm has not left
        w.parts.vael.veins = 0.75 + 0.45 * Math.sin(t * 1.9);
        w.glow = { at: face.face.clone().add(v(0.4, 0.6, 1.6)), colour: AZURE, strength: 2.6 + 1.2 * Math.sin(t * 1.9), size: 1.6 };
        soren.right.to = t > 2.2 ? face.face.clone().add(v(-0.05, -0.25, -0.7)) : undefined;
        if (t > 3.4 && t - dt <= 3.4) w.say(lines('a3_awakening', 6));
        if (t > 3.6 && t - dt <= 3.6) w.director.show(closeUp(soren, -0.75, 1.5));
        if (t > 10.4 && t - dt <= 10.4) {
          // The last picture of the act: an eye with a storm in it
          w.parts.vael.finest = 0;
          w.director.show({ from: (q) => beside(face.face, w.chick.heading, 1.55 - q * 0.05, 0.12, 1.25), at: face.face.clone().add(v(0, 0.02, 0)), fov: 30, hand: 0.5 });
          audio.vael('question', w.chick.at);
        }
      },
      until: (w, t) => t > 14.5 && !w.hud.speaking,
    },
  ],
  end(w) {
    w.tempo = 1;
    w.parts.vael.veins = 0;
    w.hero.still = undefined;
    w.director.drop();
  },
};

/** Hang in the air with wings spread, rising a little on the storm. */
const hover = (w: Stage, seconds: number) => {
  const s = w.flying!, p = { ...s.position }, on = { x: Math.sin(s.heading) * 3.2, z: Math.cos(s.heading) * 3.2 };
  // Room to brake in, or those who come in fast would shoot past the end and drift back
  const far = Math.max(3.2, Math.hypot(s.air.x, s.air.z) * 0.42) * seconds / 3.2;
  return curve(p, { x: s.air.x, y: s.air.y, z: s.air.z }, { x: p.x + on.x * far, y: p.y + 1.1 * seconds, z: p.z + on.z * far }, { x: on.x, y: 1.1, z: on.z }, seconds, { flare: () => 0.8, effort: () => 0.55, facing: s.heading });
};
