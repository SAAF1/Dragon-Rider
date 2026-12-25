/**
 * Plays the story with real keys, one leg per scene: deck to ledge from "new game"; ledge to egg; the lynx, lost once and then
 * won; the hatching; Halvard's warning; the first fish; four meals; the first flight; the raid; and Halvard's horn, up to the title screen. Each leg must hand over to the next scene. Act III has a leg for each scene and each trial. --leg takes several, with commas. Fails on any console error.
 *
 *   npx vite build && npm run story [-- --leg defend] [--out renders/story]
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { budgetFor } from '../pipeline/capture/budget.mjs';
import { follow } from './pilot.mjs';
import { missing } from './heard.mjs';
import { record } from './record.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: { out: { type: 'string', default: 'renders/story' }, leg: { type: 'string' }, dist: { type: 'string', default: 'dist' }, /** The player's graphics setting. Cinematic is the dearest. */ quality: { type: 'string', default: 'performance' }, /** No pictures and no counting of triangles: only whether the story goes on, and what is heard. */ quick: { type: 'boolean' }, /** A picture at every so many seconds of the game as well, to see all that a player sees. */ every: { type: 'string' }, /** A folder: play at the speed of the clock and record what is heard, for pipeline/audio/check_mix.py. */ record: { type: 'string' } }, strict: false });
const out = join(ROOT, args.out);
mkdirSync(out, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
const budgets = budgetFor(JSON.parse(readFileSync(join(ROOT, 'src/core/budgets.json'), 'utf8')), args.quality);
const SMALL = { width: 192, height: 108 }; // there is no GPU in the build machine
/** Out in the air past the gap in the railing. */
const OFF = { x: -1598.4, z: 537 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export { FROM, HAS, LEGS, towards };

/** Keys that walk or run towards a point, as seen by the camera. */
function towards(s, to, run = true) {
  const off = wrap(Math.atan2(to.x - s.at.x, to.z - s.at.z) - s.yaw);
  const keys = run ? ['ShiftLeft'] : [];
  if (Math.cos(off) > 0.38) keys.push('KeyW');
  if (Math.cos(off) < -0.38) keys.push('KeyS');
  if (Math.sin(off) > 0.38) keys.push('KeyA');
  if (Math.sin(off) < -0.38) keys.push('KeyD');
  return keys;
}

/** What the line that explains a key says now, or nothing while only its keys are shown. */
const advice = (page) => page.evaluate(() => { const p = document.querySelector('.story .prompt:not(.lesson):not(.skip)'); return p && p.style.opacity === '1' && !p.classList.contains('wordless') ? p.textContent : ''; });

const LEGS = {
  async hum({ page, hold, watch, check, picture }) {
    let s = await watch(20, (n) => n.step === 1, (n) => hold(...towards(n, n.goal)));
    check(s.step === 1, `reaches the rail at ${s.at.x.toFixed(0)}, ${s.at.z.toFixed(0)}`);
    await picture('hum_rail');
    s = await watch(6, (n) => !n.grounded && n.at.y < 282, (n) => hold(...towards(n, OFF)));
    await page.keyboard.press('Space');
    s = await watch(2, (n) => n.mode === 'glide');
    check(s.mode === 'glide', `opens the glider at ${s.at.y.toFixed(0)} m`);
    let lifted = 0, near = false;
    const told = new Set();
    s = await watch(100, (n) => n.scene !== 'a1_hum' || n.failures > 0, async (n) => {
      if (n.mode !== 'glide') return hold();
      lifted = Math.max(lifted, n.flight.lift);
      told.add(await advice(page));
      const d = flat(n.at, n.goal), off = wrap(Math.atan2(n.goal.x - n.at.x, n.goal.z - n.at.z) - n.flight.heading);
      const keys = off > 0.06 ? ['KeyA'] : off < -0.06 ? ['KeyD'] : [];
      if (n.at.y - n.goal.y > 6 + d * 0.2) keys.push('KeyS');
      if (d < 35 && n.at.y > n.goal.y + 2) keys.push('KeyE');
      if (process.env.TRACE) console.log(n.clock.toFixed(1), d.toFixed(0), n.at.y.toFixed(0), n.flight.speed.toFixed(0), n.flight.lift.toFixed(2), keys.join());
      await hold(...keys);
      if (d < 130 && !near) { near = true; await picture('hum_glide'); }
    });
    told.delete('');
    check([copy.tutorial.glider_steer, copy.hud.land_prompt].every((text) => [...told].some((line) => line.includes(text.split('{key}').sort((a, b) => b.length - a.length)[0].trim()))), `is told how to steer and how to land: ${[...told].join(' | ')}`);
    check(lifted > 0.35, `rides an updraft (${lifted.toFixed(2)})`);
    check(s.scene === 'a1_nest' && s.failures === 0, `lands on the ledge and goes on to ${s.scene}`);
  },
  async nest({ page, hold, watch, read, check, picture }) {
    // Walk straight off the edge first: the scene must put Kael back
    let s = await watch(25, (n) => n.failures > 0, (n) => hold(...towards(n, { x: n.at.x + Math.sin(n.siteTurn), z: n.at.z + Math.cos(n.siteTurn) })));
    check(s.failures === 1, 'falls off the ledge');
    await hold();
    s = await watch(4, (n) => n.phase === 'playing');
    check(s.site.x < -25 && s.grounded, 'and is back at the entrance');
    s = await watch(20, (n) => n.canHook, (n) => hold(...towards(n, n.goal, false)));
    check(s.canHook, `stands at the gap, ${s.site.x.toFixed(1)} m along`);
    await hold();
    await picture('nest_gap');
    await page.keyboard.press('KeyF');
    await watch(0.8);
    await picture('nest_hook');
    s = await watch(5, (n) => n.step === 1);
    check(s.site.x > 6.5, `swings across to ${s.site.x.toFixed(1)}`);
    s = await watch(20, (n) => flat(n.at, n.goal) < 1.9, (n) => hold(...towards(n, n.goal)));
    await hold();
    await page.keyboard.press('KeyE');
    s = await watch(3, (n) => n.step === 2);
    check(s.still === 'kneel', `kneels at the egg, at ${s.site.x.toFixed(1)}, ${s.site.z.toFixed(1)}`);
    await watch(2);
    await picture('nest_egg');
    await watch(20, (n) => n.left === 2);
    await watch(1.5);
    await picture('nest_face');
    await watch(20, (n) => n.left === 1);
    await watch(1.8);
    await picture('nest_behind');
    s = await watch(40, (n) => n.scene !== 'a1_nest');
    check(s.scene === 'a1_defend', `goes on to ${s.scene}`);
    void read;
  },
  async defend({ page, hold, watch, check, picture }) {
    let s = await watch(3, (n) => n.fight?.pack.every((l) => l.mood === 'watch'));
    check(s.filmed && s.fight, 'sees three lynx drop on to the rim');
    await picture('defend_rim');
    s = await watch(4, (n) => n.fight && n.step === 0 && n.camera.z > 5);
    await watch(0.8);
    await picture('defend_eyes');
    await watch(5, (n) => n.step === 1 && !n.filmed);
    await watch(1.2);
    await picture('defend_faces');
    const grab = async () => {
      await watch(12, (n) => flat(n.at, n.goal) < 1.6, (n) => hold(...towards(n, n.goal)));
      await hold();
      await page.keyboard.press('KeyE');
      return watch(3, (n) => n.step === 2);
    };
    s = await grab();
    check(s.step === 2 && s.fight.pack.filter((l) => l.mood === 'watch').length === 2, 'takes the torch, and one lynx comes while two look on');
    await watch(1);
    check(await advice(page), 'reads which key swings the torch');
    // Do nothing: the egg is jostled three times and the scene starts again
    let warned = false;
    s = await watch(90, (n) => n.failures > 0, async (n) => {
      if (warned || !n.fight?.pack.some((l) => l.mood === 'crouch' && l.time > 0.4)) return;
      warned = true;
      await picture('defend_warning');
    });
    check(warned, 'a lynx crouches before it jumps');
    check(s.failures === 1, 'the third jostle fails the scene');
    s = await watch(4, (n) => n.phase === 'playing');
    check(s.fight?.jostles === 0 && s.fight.repelled === 0 && s.fight.charge === 1 && s.step === 2, 'which starts again with a full torch');
    // Now fight: run at whoever threatens and swing
    let swung = 0, shown = false, joined = false;
    s = await watch(150, (n) => n.step === 4 || n.failures > 1, async (n) => {
      if (n.fight?.repelled === 1 && !joined) { joined = true; await picture('defend_pack'); }
      const pack = n.fight?.pack ?? [];
      const foe = pack.find((l) => l.mood === 'crouch' || l.mood === 'lunge') ?? pack.find((l) => l.mood === 'recover') ?? pack.find((l) => l.mood === 'circle');
      if (!foe || n.phase !== 'playing') return hold();
      const gap = Math.hypot(foe.x - n.site.x, foe.z - n.site.z);
      const [sin, cos] = [Math.sin(n.siteTurn), Math.cos(n.siteTurn)];
      const dx = foe.x - n.site.x, dz = foe.z - n.site.z;
      const there = { x: n.at.x + dx * cos + dz * sin, z: n.at.z - dx * sin + dz * cos };
      await hold(...(foe.mood !== 'circle' && gap > 1.8 ? towards(n, there) : []));
      if (gap < 2.8 && foe.mood !== 'circle' && n.clock - swung > 0.6) {
        swung = n.clock;
        await page.keyboard.press('KeyF');
        if (!shown) { shown = true; const at = await watch(0.15); if (process.env.TRACE) console.log(JSON.stringify([at.camera, at.site, at.cameraClear])); await picture('defend_swing'); }
      } else if (n.fight.repelled === 1 && n.fight.charge === 1 && gap < 6) await page.keyboard.press('KeyR');
    });
    check(s.step === 4 && s.failures === 1, `drives all three off with ${s.fight?.jostles} jostles`);
    s = await watch(30, (n) => n.scene !== 'a1_defend', async (n) => {
      if (n.goal && flat(n.at, n.goal) > 1.9) return hold(...towards(n, n.goal));
      await hold();
      await page.keyboard.press('KeyE');
    });
    check(s.scene === 'a1_hatch', `takes the egg and goes on to ${s.scene}`);
  },
  async hatch({ page, hold, watch, read, check, picture }) {
    let s = await watch(20, (n) => n.step === 1, (n) => (n.goal ? hold(...(flat(n.at, n.goal) > 2.6 ? towards(n, n.goal, false) : [])) : hold()));
    await hold();
    await watch(2.6);
    await picture('hatch_crack');
    s = await watch(12, (n) => n.step === 4);
    check(s.chick && s.still === 'kneel', 'Vael hatches and Kael kneels');
    await watch(1.6);
    await picture('hatch_look');
    await watch(14, (n) => n.chick.wants.peck > 0.9);
    await watch(0.1);
    await picture('hatch_sneeze');
    s = await watch(30, (n) => n.step === 8);
    await watch(5);
    s = await watch(3);
    check(s.step === 8 && s.hint?.includes('KeyE'), 'waits for the player to feed, and says so');
    await picture('hatch_offer');
    await page.keyboard.press('KeyE');
    s = await watch(2, (n) => n.step === 9);
    check(s.step === 9, 'lowers the hand with the fish');
    await watch(1.6);
    await picture('hatch_take');
    s = await watch(12, (n) => n.chick?.wants.curl > 0);
    await watch(2);
    await picture('hatch_curl');
    s = await watch(30, (n) => n.scene !== 'a1_hatch');
    check(s.scene === 'a2_tithe', `ends Act I and goes on to ${s.scene}`);
    const saved = await page.evaluate(() => localStorage.getItem('dragonsky.story'));
    check(saved === '{"scene":"a2_tithe"}', `saves ${saved}`);
    void read;
  },
  async tithe({ page, hold, watch, check, picture }) {
    await picture('tithe_evening');
    for (const name of ['villager', 'halvard']) { await watch(8, (n) => n.speaker === name); await watch(0.8); await picture(`tithe_${name}`); }
    let s = await watch(90, (n) => n.step === 2, () => page.keyboard.press('KeyE'));
    check(s.step === 2, `hears Halvard out, skipping through at ${s.clock.toFixed(0)} s`);
    s = await watch(30, (n) => n.scene !== 'a2_tithe', (n) => hold(...(n.goal && flat(n.at, n.goal) > 2.5 ? towards(n, n.goal, false) : [])));
    check(s.scene === 'a2_first_catch', `goes on to ${s.scene}`);
  },
  async catch({ page, hold, watch, check, picture }) {
    let s = await watch(20, (n) => flat(n.at, n.goal) < 5 || !n.grounded, (n) => hold(...towards(n, n.goal)));
    s = await watch(6, (n) => !n.grounded && n.at.y < 282, (n) => hold(...towards(n, OFF)));
    await page.keyboard.press('Space');
    s = await watch(2, (n) => n.mode === 'glide');
    check(s.mode === 'glide', 'jumps and glides');
    const fly = (n, to, height) => {
      const off = wrap(Math.atan2(to.x - n.at.x, to.z - n.at.z) - n.flight.heading), above = n.at.y - height;
      const keys = off > 0.06 ? ['KeyA'] : off < -0.06 ? ['KeyD'] : [];
      // Sink steadily and start to level out early: it takes a while
      if (above > 14 + n.flight.speed * 0.7 && n.flight.pitch > -0.42) keys.push('KeyS');
      if (above < 6) keys.push('KeyW');
      return keys;
    };
    let skimmed = false;
    s = await watch(120, (n) => n.caught > 0 || n.failures > 0, async (n) => {
      if (process.env.TRACE) console.log(n.clock.toFixed(1), n.mode, n.step, Object.values(n.at).map((v) => v.toFixed(0)).join(), n.flight?.speed.toFixed(0), n.flight?.pitch.toFixed(2), n.phase);
      if (n.mode !== 'glide') return hold();
      if (n.prey) await page.keyboard.press('KeyF');
      const d = flat(n.at, n.goal);
      await hold(...fly(n, n.goal, 11 + Math.max(0, d - 40) * 0.55));
      if (!skimmed && n.prey) { skimmed = true; await picture('catch_shoal'); }
    });
    check(s.caught === 1 && s.failures === 0, `hooks a leaping fish from ${s.height.toFixed(0)} m above the sea, after ${s.failures} dunkings`);
    let risen = false;
    s = await watch(120, (n) => n.scene !== 'a2_first_catch' || n.failures > 0, async (n) => {
      if (process.env.TRACE) console.log('home', n.clock.toFixed(1), n.mode, Object.values(n.at).map((v) => v.toFixed(0)).join(), n.flight?.speed.toFixed(0), n.flight?.lift.toFixed(2));
      if (n.mode !== 'glide' || !n.goal) return hold();
      // Into the warm air first, round and round, then to the door
      const column = { x: -1527, z: 642 }, d = flat(n.at, n.goal);
      if (n.at.y > n.goal.y + 14) risen = true;
      if (n.at.y < n.goal.y - 6) risen = false;
      if (risen) return hold(...fly(n, n.goal, n.goal.y + 2 + d * 0.15), ...(d < 45 ? ['KeyE'] : []));
      if (flat(n.at, column) > 24) return hold(...fly(n, column, n.at.y - 10));
      return hold('KeyA');
    });
    check(s.scene === 'a2_growing', `carries it home and goes on to ${s.scene}`);
  },
  async lanterns({ page, hold, watch, check, picture }) {
    let s = await watch(20, (n) => flat(n.at, n.goal) < 5 || !n.grounded, (n) => hold(...towards(n, n.goal)));
    s = await watch(6, (n) => !n.grounded && n.at.y < 282, (n) => hold(...towards(n, OFF)));
    await page.keyboard.press('Space');
    s = await watch(2, (n) => n.mode === 'glide');
    const fly = (n, to, height) => {
      const off = wrap(Math.atan2(to.x - n.at.x, to.z - n.at.z) - n.flight.heading), above = n.at.y - height;
      return [...(off > 0.06 ? ['KeyA'] : off < -0.06 ? ['KeyD'] : []), ...(above > 10 && n.flight.pitch > -0.35 ? ['KeyS'] : above < 2 ? ['KeyW'] : [])];
    };
    let shown = false;
    s = await watch(120, (n) => n.caught > 0 || n.failures > 0, async (n) => {
      if (n.mode !== 'glide') return hold();
      if (n.prey) await page.keyboard.press('KeyF');
      await hold(...fly(n, n.goal, 176 + Math.max(0, flat(n.at, n.goal) - 30) * 0.35));
      if (!shown && flat(n.at, n.goal) < 60) { shown = true; await picture('lanterns_rays'); }
    });
    check(s.caught === 1 && s.failures === 0, `hooks a Glimmer-Ray at ${s.clock.toFixed(0)} s`);
    let most = 0;
    const seen = new Set();
    s = await watch(150, (n) => n.scene !== 'a2_lanterns' || n.step > 2, async (n) => {
      if (n.mode !== 'glide' || !n.goal) return hold();
      most = Math.max(most, n.watch?.seen ?? 0);
      const d = flat(n.at, n.goal);
      if (process.env.TRACE) console.log(n.clock.toFixed(1), Object.values(n.at).map((v) => v.toFixed(0)).join(), d.toFixed(0), JSON.stringify(n.watch), n.failures);
      // In the light it dives out from under the beam; else straight home
      await hold(...(n.watch?.by >= 0 && n.at.y > 125 ? [...fly(n, n.goal, 0), 'KeyS'] : fly(n, n.goal, n.goal.y + 4 + d * 0.16)), ...(d < 45 ? ['KeyE'] : []));
      if (n.watch?.near && !seen.has('beam')) { seen.add('beam'); await picture('lanterns_beam'); }
      if (n.watch?.by >= 0 && n.watch.seen > 0.25 && !seen.has('lit')) { seen.add('lit'); await picture('lanterns_lit'); }
    });
    check(s.step === 3, `is home at ${s.clock.toFixed(0)} s, seen ${(most * 100).toFixed(0)}% and caught ${s.failures} times`);
    s = await watch(20, (n) => n.scene !== 'a2_lanterns', () => hold());
    check(s.scene === 'a2_first_flight', `goes on to ${s.scene}`);
  },
  // Holding the use key runs what can only be watched four times as fast, and nothing else
  async hurry({ page, hold, watch, read, check }) {
    const passes = async () => { // game seconds in a second of frames, or none if watching began or ended meanwhile
      const from = await read();
      let to = from;
      for (let i = 0; i < 10; i++) { to = await page.evaluate(() => window.__ADVANCE__(2)); if (to.watching !== from.watching) return undefined; }
      return to.clock - from.clock;
    };
    let s = await watch(5, (n) => n.phase === 'playing' && !n.watching);
    check(!s.watching, 'Kael may walk');
    const free = await passes();
    await hold('KeyE');
    await watch(0.5);
    const same = await passes();
    check(Math.abs(free - 1) < 0.06 && Math.abs(same - 1) < 0.06, `time runs as ever while there is something to do: ${free.toFixed(2)}, with the key held ${same?.toFixed(2)}`);
    await hold();
    await page.evaluate(() => window.__JUMP__(8));
    s = await watch(10, (n) => n.watching);
    const watched = await passes();
    await hold('KeyE');
    await watch(0.8);
    const fast = await passes();
    check(Math.abs(watched - 1) < 0.06 && Math.abs(fast - 4) < 0.15, `while Vael grows it runs at ${watched?.toFixed(2)}, with the key held at ${fast?.toFixed(2)}`);
    await hold();
    await watch(0.1);
    const after = await passes();
    check(after === undefined || Math.abs(after - 1) < 0.06, `and as ever once it is let go: ${after?.toFixed(2)}`);
  },
  async growing({ page, hold, watch, check, picture }) {
    let s, before = 0;
    for (let n = 0; n < 4; n++) {
      s = await watch(25, (m) => m.step === n * 2 + 1, async (m) => {
        if (m.goal && flat(m.at, m.goal) > 3 + 3 * (m.grown ?? 0)) return hold(...towards(m, m.goal, false));
        await hold();
        await page.keyboard.press('KeyE');
      });
      await hold();
      check(s.step === n * 2 + 1 && s.grown >= before, `throws meal ${n + 1} to Vael, now ${(s.grown * 7).toFixed(1)} m long`);
      before = s.grown;
      await watch(n ? 0.75 : 3.2);
      await picture(`growing_meal${n + 1}`);
      s = await watch(25, (m) => m.step === n * 2 + 2);
    }
    await watch(5);
    await picture('growing_scout');
    s = await watch(30, (n) => n.step === 9);
    s = await watch(9, (n) => n.still === 'touch');
    check(s.still === 'touch', 'and lays a hand on Vael');
    await watch(1.6);
    await picture('growing_touch');
    s = await watch(30, (n) => n.scene !== 'a2_growing');
    check(s.scene === 'a2_lanterns', `goes on to ${s.scene}`);
  },
  async flight({ page, hold, watch, read, check, picture }) {
    let s = await watch(20, (n) => n.step > 1, async (n) => {
      if (n.step < 1 || !n.goal) return hold();
      if (flat(n.at, n.goal) > 3.2) return hold(...towards(n, n.goal, false));
      await hold();
      await page.keyboard.press('KeyE');
    });
    await hold();
    s = await watch(5, (n) => n.mode === 'ride');
    for (const [name, wait] of [['crouch', 1], ['leap', 1.2], ['burst', 1.4]]) { await watch(wait); await picture(`flight_${name}`); }
    check(s.mode === 'ride', 'climbs on Vael and leaves through the fall');
    const fly = async (n) => {
      if (n.mode !== 'ride' || !n.goal) return;
      // Greets the rays that rise beside the way
      const to = n.escort?.next ?? n.goal, d = flat(n.at, to), off = wrap(Math.atan2(to.x - n.at.x, to.z - n.at.z) - n.flight.heading);
      const up = Math.atan2(to.y - n.at.y, d);
      const keys = n.step < 6 ? ['Space'] : [];
      if (off > 0.07) keys.push('KeyA');
      if (off < -0.07) keys.push('KeyD');
      if (up > n.flight.pitch - 0.1) keys.push('KeyW');
      if (up < n.flight.pitch - 0.35) keys.push('KeyS');
      if (process.env.TRACE) console.log(n.clock.toFixed(1), n.step, Object.values(n.at).map((v) => v.toFixed(0)).join(), n.flight.speed.toFixed(0), n.flight.pitch.toFixed(2), off.toFixed(2), n.escort?.met, n.escort?.next && Math.hypot(to.x - n.at.x, to.y - n.at.y, to.z - n.at.z).toFixed(0), keys.join());
      await hold(...keys);
    };
    for (const [step, name] of [[4, 'sea arch'], [5, 'great arch'], [6, 'high arch']]) {
      let shown = false, met = 0, coming = false;
      s = await watch(200, (n) => n.step >= step, async (n) => {
        await fly(n);
        if (step === 5 && n.escort) {
          const { next } = n.escort;
          if (next && !coming && n.escort.met === 0 && Math.hypot(next.x - n.at.x, next.y - n.at.y, next.z - n.at.z) < 150) { coming = true; await picture('flight_rays_ahead'); }
          if (n.escort.met > met) { met = n.escort.met; console.log(`     ${met} of 3 shoals of rays come along at ${n.clock.toFixed(0)} s`); await watch(met === 3 ? 4 : 1.5, undefined, fly); await picture(`flight_rays_${met}`); }
        }
        if (!shown && Math.hypot(n.at.x - n.goal.x, n.at.y - n.goal.y, n.at.z - n.goal.z) < 190) { shown = true; await picture(`flight_${step - 3}`); }
      });
      if (step === 5) check(met > 1, `${met} of 3 shoals of rays come along on the climb`);
      check(s.step === step, `flies through the ${name} at ${s.clock.toFixed(0)} s, ${s.at.y.toFixed(0)} m up`);
    }
    s = await watch(150, (n) => n.step === 7, async (n) => {
      if (n.height > 60) return hold('ShiftLeft', ...(Math.abs(wrap(Math.atan2(n.goal.x - n.at.x, n.goal.z - n.at.z) - n.flight.heading)) > 0.2 ? ['KeyA'] : []));
      return hold('KeyS');
    });
    check(s.step === 7, `dives and skims the sea at ${s.flight?.speed.toFixed(0)} m/s`);
    await hold();
    await watch(1);
    await picture('flight_skim');
    s = await watch(40, (n) => n.scene !== 'a2_first_flight', () => hold('KeyW'));
    check(s.scene === 'a2_raid', `sees the smoke and goes on to ${s.scene}`);
    void read;
  },
  async raid({ hold, watch, check, picture }) {
    // Chases whichever drake is easiest to turn to, breathes when one is ahead and rolls when fire comes
    const shown = new Set();
    const show = async (name) => { if (!shown.has(name)) { shown.add(name); await picture(`raid_${name}`); } };
    let most = 0, least = 1, downs = 0, down = 0;
    const fight = async (n) => {
      if (n.mode !== 'ride' || n.phase !== 'playing') return hold();
      if (!n.raid) return hold('Space', 'KeyW');
      const { raid } = n, turn = (r) => wrap(Math.atan2(r.x - n.at.x, r.z - n.at.z) - n.flight.heading), far = (r) => Math.hypot(r.x - n.at.x, r.y - n.at.y, r.z - n.at.z);
      most = Math.max(most, raid.burning); least = Math.min(least, raid.vigour);
      if (raid.down > 0 && down <= 0) downs++;
      down = raid.down;
      const foe = raid.rivals.filter((r) => r.vigour > 0).sort((a, b) => Math.abs(turn(a)) * 90 + far(a) - Math.abs(turn(b)) * 90 - far(b))[0];
      if (!foe) return hold();
      const off = turn(foe), up = Math.atan2(foe.y - n.at.y, flat(foe, n.at)), keys = [];
      if (off > 0.06) keys.push('KeyA');
      if (off < -0.06) keys.push('KeyD');
      if (up > n.flight.pitch - 0.1) keys.push('KeyW');
      if (up < n.flight.pitch - 0.3) keys.push('KeyS');
      if (n.flight.speed < 38) keys.push('Space');
      if (Math.abs(off) < 0.45 && far(foe) < 170 && (far(foe) < 55 || Math.floor(n.clock / 0.3) % 2)) keys.push('KeyR');
      // No ace: two warnings out of three go unanswered
      if (raid.incoming && Math.floor(n.clock / 1.3) % 3 === 0) keys.push('KeyQ');
      if (process.env.TRACE) console.log(n.clock.toFixed(1), Object.values(n.at).map((v) => v.toFixed(0)).join(), n.flight.speed.toFixed(0), raid.vigour.toFixed(2), raid.rivals.map((r) => `${r.plan} ${r.vigour.toFixed(2)} ${far(r).toFixed(0)} c${r.clear.toFixed(0)}`).join(' | '), keys.join());
      await hold(...keys);
      if (raid.incoming && far(foe) < 90) await show('wildfire');
      else if (Math.abs(off) < 0.4 && far(foe) < 55) await show('ember');
      if (raid.burning > 0 && n.at.y > 270) await show('burning');
    };
    let s = await watch(3, undefined, fight);
    await show('climb');
    s = await watch(240, (n) => n.scene !== 'a2_raid' || n.raid?.routed > 0, fight);
    check(s.raid?.routed > 0, `drives the first drake off at ${s.clock.toFixed(0)} s`);
    s = await watch(200, (n) => n.scene !== 'a2_raid' || n.raid?.routed > 1, fight);
    check(s.raid?.routed === 2, `and the second at ${s.clock.toFixed(0)} s: ${most} decks burnt, ${(100 * (s.raid?.village ?? 0)).toFixed(0)}% of the village left, least vigour ${least.toFixed(2)}, knocked down ${downs} times`);
    s = await watch(25, (n) => n.scene !== 'a2_raid', fight);
    check(s.scene === 'a2_horn', `goes on to ${s.scene}`);
  },
  async horn({ page, hold, watch, read, check, picture }) {
    let s = await watch(60, (n) => n.step > 0, async (n) => {
      const d = flat(n.at, n.goal), off = wrap(Math.atan2(n.goal.x - n.at.x, n.goal.z - n.at.z) - n.flight.heading), up = Math.atan2(n.goal.y + d * 0.1 - n.at.y, d);
      await hold(...(off > 0.06 ? ['KeyA'] : off < -0.06 ? ['KeyD'] : []), ...(up > n.flight.pitch ? ['KeyW'] : up < n.flight.pitch - 0.2 ? ['KeyS'] : []), ...(d < 70 ? ['KeyE'] : []));
    });
    check(s.step === 1, `comes in to the deck at ${s.clock.toFixed(0)} s`);
    await hold();
    await watch(1.6);
    await picture('horn_coming');
    await watch(1.6);
    await picture('horn_landing');
    await watch(6, (n) => n.step > 1);
    await watch(3);
    await picture('horn_deck');
    for (const name of ['halvard', 'kael']) { await watch(12, (n) => n.speaker === name); await watch(1); await picture(`horn_${name}`); }
    s = await watch(60, (n) => n.step > 2);
    check(s.step === 3, 'hears Halvard out');
    await hold();
    await watch(1.6);
    await picture('horn_blown');
    await watch(2.2);
    await picture('horn_roar');
    s = await watch(14, (n) => n.scene !== 'a2_horn');
    check(s.scene === 'a3_ascent', `ends Act II and goes on to ${s.scene}`);
    void read; void page;
  },
  async ascent({ hold, watch, check, picture }) {
    const go = (n) => hold(...follow(n));
    let s = await watch(45, (n) => n.step > 0, go);
    check(s.step === 1 && s.failures === 0, `climbs into the cloud, ${s.at.y.toFixed(0)} m up at ${s.clock.toFixed(0)} s`);
    s = await watch(12, (n) => n.step === 2, go);
    check(s.step === 2 && s.wings.filter(Boolean).length === 3, 'bursts out of it, and three cadets come');
    await watch(5, undefined, go);
    await picture('ascent_rings');
    s = await watch(70, (n) => n.scene !== 'a3_ascent', go);
    check(s.scene === 'a3_welcome', `lands on the court and goes on to ${s.scene}`);
  },
  async welcome({ hold, watch, check, picture }) {
    const go = (n) => hold(...follow(n));
    let s = await watch(25, (n) => n.step === 2, go);
    check(s.step === 2, 'walks up to Soren and Astrid');
    await watch(2, undefined, go);
    await picture('welcome_astrid');
    s = await watch(40, (n) => n.step === 4, go);
    check(s.step === 4, 'lays a hand on Vael');
    s = await watch(75, (n) => n.scene !== 'a3_welcome', go);
    check(s.scene === 'a3_trials', `hears them out and goes on to ${s.scene}`);
  },
  async trials_open({ hold, watch, check, picture }) {
    let s = await watch(20, (n) => n.step === 1);
    // Whoever is not ready is not hurried
    s = await watch(8, (n) => n.step === 2);
    check(s.step === 1, 'waits until the player is ready');
    await picture('trials_ready');
    s = await watch(20, (n) => n.step === 2, (n) => hold(...follow(n)));
    check(s.step === 2, 'springs off the court and goes on to the first course');
  },
  ...Object.fromEntries([['rings', 2, 95], ['dive', 3, 70], ['thermal', 4, 140], ['catch', 5, 60]].map(([id, step, seconds]) => [`trial_${id}`, async ({ page, hold, watch, check, picture }) => {
    await watch(3, (n) => n.phase === 'playing');
    await page.evaluate((n) => window.__JUMP__(n), step);
    let s = await watch(3, (n) => n.step === step), shown = false;
    // Twice, should the first go be a poor one: that is what the game allows
    for (let go = 0; go < 2 && s.part !== 'won'; go++) s = await watch(seconds, (n) => n.part === 'won' || (go === 0 && n.part === 'lost'), async (n) => {
      await hold(...follow(n));
      if (!shown && (id === 'catch' ? n.leap === 'fall' : n.run?.next === 2)) { shown = true; await picture(`trial_${id}`); }
    });
    const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('dragonsky.story')));
    check(s.part === 'won' && saved.medals?.[id] > 0, `${id}: medal ${saved.medals?.[id]} in ${saved.best?.[id]} s with ${s.run?.missed} gates missed`);
    await hold();
    s = await watch(16, (n) => n.step !== step || n.scene !== 'a3_trials');
    check(s.step !== step || s.scene !== 'a3_trials', 'and goes on');
  }])),
  async armory({ page, hold, watch, check, picture }) {
    const go = (n) => hold(...follow(n));
    let s = await watch(20, (n) => n.step === 1, go);
    s = await watch(14, (n) => n.filmed, go);
    await watch(1);
    await picture('armory_saddle');
    const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('dragonsky.story')));
    check(saved.gear?.join() === 'saddle', `buys ${saved.gear}`);
    s = await watch(60, (n) => n.scene !== 'a3_armory', go);
    check(s.scene === 'a3_spar', `mounts and goes on to ${s.scene}`);
  },
  async spar({ hold, watch, check, picture }) {
    const go = (n) => hold(...follow(n));
    let s = await watch(75, (n) => n.step === 2, go);
    check(s.step === 2, `races Astrid through six rings, by ${s.clock.toFixed(0)} s`);
    let warned = false, near = Infinity;
    s = await watch(130, (n) => n.step === 3, async (n) => {
      await go(n);
      const r = n.bout?.rivals[0];
      if (r) near = Math.min(near, Math.hypot(r.x - n.at.x, r.y - n.at.y, r.z - n.at.z));
      if (!warned && n.bout?.incoming) { warned = true; await picture('spar_warning'); }
    });
    check(s.step === 3 && warned, `fights a bout with her until the squall, by ${s.clock.toFixed(0)} s`);
    s = await watch(30, (n) => n.scene !== 'a3_spar', go);
    check(s.scene === 'a3_awakening', `goes on to ${s.scene}`);
  },
  async awakening({ page, hold, watch, read, check, picture }) {
    const go = (n) => hold(...follow(n));
    let s = await watch(30, (n) => n.step === 2, go);
    check(s.step === 2 && s.failures === 0, 'dives between Astrid and the bolt');
    // Do nothing: the chance passes and the scene goes back
    await hold();
    s = await watch(14, (n) => n.failures > 0);
    check(s.failures === 1, 'wings that stay closed miss it, and the dive begins again');
    s = await watch(40, (n) => n.step === 3, go);
    await watch(1.6, undefined, go);
    await picture('awakening_drinks');
    s = await read();
    check(s.veins > 1.5, `drinks the bolt: veins at ${s.veins.toFixed(1)}`);
    s = await watch(25, (n) => n.step === 5, go);
    check(s.step === 5 && s.failures === 1, 'breaks the ice with Tempest-Fire');
    await hold();
    s = await watch(50, (n) => n.scene !== 'a3_awakening');
    check(s.scene === 'a4_maelstrom', `Soren says the name, and the story goes on to ${s.scene}`);
    await watch(20, () => false);
    const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('dragonsky.story')));
    check(saved.scene === 'a4_maelstrom', `saves ${saved.scene}`);
  },
};
/** Flies a storm scene of Act IV as a fair player would: after whoever is nearest, or the goal; breathes when it lies ahead, drinks where there is cloud, rolls when fire comes. */
function stormy({ page, hold }) {
  let away = false;
  return async (n) => {
    const s = n.storm;
    if (process.env.TRACE && Math.floor(n.clock) !== Math.floor(n.clock - 0.1)) console.log(n.clock.toFixed(0), n.scene, n.step, n.mode, Object.values(n.at).map((v) => v.toFixed(0)).join(), s && `ice ${s.ice} charge ${s.charge?.toFixed(2)} vigour ${s.vigour?.toFixed(2)} downs ${s.downs} locks ${s.locks}`, s?.rivals?.map((r) => `${r.plan} ${r.vigour.toFixed(2)}`).join(' | '), s?.tyrant && `${s.tyrant.move} ${s.tyrant.vigour.toFixed(2)}`);
    if (!s || n.phase !== 'playing') return hold();
    if (s.clash !== null && s.clash !== undefined) return hold('KeyR');
    if (n.mode === 'walk' && s.locks !== null && s.landed) {
      if (!n.goal) return hold();
      const d = flat(n.at, n.goal);
      await hold(...(d > (s.locks ? 2.6 : 0.5) ? towards(n, n.goal) : []));
      if (s.locks && d < 3.4 && Math.floor(n.clock * 2) % 2 === 0) await page.keyboard.press('KeyF');
      if (!s.locks) await page.keyboard.press('KeyE');
      return;
    }
    if (n.mode !== 'ride' || !n.flight) return hold();
    if (s.incoming && Math.floor(n.clock * 4) % 3 === 0) return hold('KeyQ');
    const gap = (p) => Math.hypot(p.x - n.at.x, p.y - n.at.y, p.z - n.at.z), foe = s.rivals?.filter((r) => r.vigour > 0).sort((a, b) => gap(a) - gap(b))[0];
    let to = s.target ?? foe ?? n.goal;
    if (!to) return hold('Space', ...(s.here > 0.1 ? ['KeyG'] : []));
    // Close to the northern spire, once its pack has fled, only Kael can go on
    if (n.scene === 'a4_beacon_2' && n.step === 3 && gap(to) < 105) return hold(...(Math.floor(n.clock * 5) % 2 ? ['KeyV'] : []));
    const h = n.flight.heading, bearing = (p) => wrap(Math.atan2(p.x - n.at.x, p.z - n.at.z) - h);
    // At a tower: past it, out, round, and at it again
    if (!foe && s.lit < 3) {
      if (gap(to) < 42) away = true;
      if (gap(to) > 170) away = false;
      if (away) to = Math.abs(bearing(to)) < 1 ? { x: n.at.x + Math.cos(h) * 80 + Math.sin(h) * 30, y: to.y + 25, z: n.at.z - Math.sin(h) * 80 + Math.cos(h) * 30 } : { x: n.at.x + Math.sin(h) * 100, y: to.y + 25, z: n.at.z + Math.cos(h) * 100 };
    }
    const off = bearing(to), up = Math.atan2(to.y - n.at.y, flat(to, n.at)), keys = n.flight.speed < 42 ? ['Space'] : [];
    if (off > 0.08) keys.push('KeyA');
    if (off < -0.08) keys.push('KeyD');
    if (up > n.flight.pitch + 0.06) keys.push('KeyW');
    if (up < n.flight.pitch - 0.16) keys.push('KeyS');
    const fights = (foe && foe.plan !== 'lead') || (!foe && n.goal && !away && s.lit < 3 && n.scene !== 'a4_maelstrom');
    if (fights && gap(to) < 165 && Math.abs(off) < 0.5 && (s.tempest || s.charge > 0.3 || Math.floor(n.clock / 0.4) % 2 === 0)) keys.push('KeyR');
    else if (s.here > 0.1 || s.lit === 1 || (s.tyrant && s.charge < 0.9) || n.scene === 'a4_apex') keys.push('KeyG');
    await hold(...keys);
  };
}
/** One leg for each scene of Act IV: it must be won without a defeat too many, and hand over to the next. */
const storm = (scene, next, seconds, shots = {}) => async (kit) => {
  const { watch, check, picture, hold } = kit, fly = stormy(kit), taken = new Set();
  const s = await watch(seconds, (n) => n.scene !== scene || n.failures > 2, async (n) => {
    await fly(n);
    for (const [name, when] of Object.entries(shots)) if (!taken.has(name) && when(n)) { taken.add(name); await picture(`${scene}_${name}`); }
  });
  await hold();
  check(s.scene === next && s.failures <= 2, `reaches ${s.scene} at ${s.clock.toFixed(0)} s after ${s.failures} defeats, in step ${s.step}`);
};
Object.assign(LEGS, {
  maelstrom: storm('a4_maelstrom', 'a4_beacon_1', 140, { start: (n) => n.step === 1 && n.clock > 6 }),
  beacon1: storm('a4_beacon_1', 'a4_beacon_2', 420, { chase: (n) => n.step === 1 && n.clock > 10, fight: (n) => n.step === 2 && n.storm?.incoming, lit: (n) => n.storm?.lit === 1 }),
  beacon2: storm('a4_beacon_2', 'a4_beacon_3', 480, { road: (n) => n.step === 1 && n.clock > 6, spire: (n) => n.storm?.locks === 3 }),
  beacon3: storm('a4_beacon_3', 'a4_apex', 600, { siege: (n) => n.storm?.rivals?.some((r) => r.plan === 'breathe') }),
  apex: storm('a4_apex', 'a4_ignis', 150),
  ignis: storm('a4_ignis', 'a4_dawn', 900, { one: (n) => n.storm?.phase === 1 && n.storm?.tyrant?.move === 'plume', two: (n) => n.storm?.phase === 2 && n.storm?.tyrant?.spent, three: (n) => n.storm?.phase === 3 && n.storm.tempest, clash: (n) => n.storm?.clash > 0.45, rally: (n) => n.storm?.clash > 0.53 }),
  dawn: storm('a4_dawn', 'a4_open_sky', 260),
  async open_sky({ watch, check, hold }) {
    await watch(4, (n) => n.step === 1);
    await hold('Space');
    const s = await watch(20);
    check(s.scene === 'a4_open_sky' && s.mode === 'ride' && s.phase === 'playing', `flies on and on, at ${s.flight?.speed.toFixed(0)} m/s`);
    await hold();
  },
});
const STORM = { maelstrom: 1, beacon1: 1, beacon2: 1, beacon3: 1, apex: 1, ignis: 1, dawn: 1, open_sky: 1 };
/** What has been won before a leg begins. */
const WON = { medals: { rings: 3, dive: 3, thermal: 2 }, gear: ['saddle', 'fin'] };
const HAS = { armory: { medals: { rings: 2 } }, spar: WON, awakening: WON };
const FROM = { maelstrom: 'a4_maelstrom', beacon1: 'a4_beacon_1', beacon2: 'a4_beacon_2', beacon3: 'a4_beacon_3', apex: 'a4_apex', ignis: 'a4_ignis', dawn: 'a4_dawn', open_sky: 'a4_open_sky', hum: undefined, nest: 'a1_nest', defend: 'a1_defend', hatch: 'a1_hatch', tithe: 'a2_tithe', catch: 'a2_first_catch', growing: 'a2_growing', hurry: 'a2_growing', lanterns: 'a2_lanterns', flight: 'a2_first_flight', raid: 'a2_raid', horn: 'a2_horn', ascent: 'a3_ascent', welcome: 'a3_welcome', trials_open: 'a3_trials', trial_rings: 'a3_trials', trial_dive: 'a3_trials', trial_thermal: 'a3_trials', trial_catch: 'a3_trials', armory: 'a3_armory', spar: 'a3_spar', awakening: 'a3_awakening' };

// pipeline/critic/story_sheet.mjs plays the same legs, with cameras of its own
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
const server = await preview({ root: ROOT, build: { outDir: process.env.DIST ?? args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const problems = [];

async function play(leg) {
  const context = await browser.newContext({ viewport: SMALL });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(`${leg}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${leg}: ${e}`));
  const worst = { camera: 9, triangles: 0, drawCalls: 0, looks: 0, inside: 0 };
  const read = () => page.evaluate(() => window.__STORY__?.());
  const check = (ok, what) => {
    console.log(`${ok ? 'ok     ' : 'FAILED '} ${leg}: ${what}`);
    if (!ok) problems.push(`${leg}: ${what}`);
  };
  const held = new Set();
  const hold = async (...keys) => {
    for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
  };
  let looks = 0, tape, due = 0;
  const waits = [], wait = { at: '', for: 0 };
  /**
   * Play on until done says so, or for a number of seconds of game time. steer may press keys. The game moves only when told to, two
   * steps of 1/20 s at a time, so every run goes the same way however slow the machine is.
   */
  const watch = async (seconds, done = () => false, steer) => {
    let s = await read();
    const from = s.clock;
    while (s.clock - from < seconds && !done(s)) {
      if (args.record) await tape.keepTime(s.clock);
      await steer?.(s);
      const next = await page.evaluate(() => window.__ADVANCE__(2));
      if (!next) break; // back on the title screen
      s = next;
      if (args.every && s.clock >= due) {
        due = s.clock + Number(args.every);
        await picture(`every_${leg}_${String(Math.round(s.clock)).padStart(3, '0')}_${s.step}`);
      }
      // Every stretch in which the player can only watch
      if (s.watching) wait.for += 0.1;
      if (!s.watching || wait.at !== `${s.scene} ${s.step}`) {
        if (wait.for > 6) waits.push(`${wait.at}: ${wait.for.toFixed(1)} s`);
        if (!s.watching) wait.for = 0;
        wait.at = `${s.scene} ${s.step}`;
      }
      if (s.phase === 'playing') {
        worst.looks++;
        if (s.cameraClear < 0.15) worst.inside++;
        if (s.cameraClear < worst.camera) Object.assign(worst, { camera: s.cameraClear, when: `step ${s.step} ${s.mode}, camera ${Object.values(s.camera).map((v) => v.toFixed(1))}, Kael ${Object.values(s.site).map((v) => v.toFixed(1))}` });
      }
      // Draw now and then, to count what is drawn
      if (!args.quick && ++looks % 60 === 0) {
        await pace(0, 1);
        // The world trims itself after the first picture that is too dear: see src/world/thrift.ts
        await settle(3);
        await pace(0, 1e9);
        const { triangles, drawCalls } = await read();
        if (process.env.TRACE) console.log(`#tri ${triangles} ${drawCalls}`);
        // Over the limit, the report says what the dearest picture was made of
        if ((triangles > budgets.triangles && triangles > worst.triangles) || (drawCalls > budgets.drawCalls && drawCalls > worst.drawCalls)) worst.cost = await page.evaluate(() => window.__COST__?.().slice(0, 160));
        worst.triangles = Math.max(worst.triangles, triangles);
        worst.drawCalls = Math.max(worst.drawCalls, drawCalls);
      }
    }
    return s;
  };
  /** steps of game time per turn of the drawing loop, and turns per picture. */
  const pace = (steps, turns) => page.evaluate(([steps, turns]) => Object.assign(window.__PACE__, { steps, turns }), [steps, turns]);
  /** Draw some frames and wait for each. */
  const settle = (n) => page.evaluate(async (count) => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    for (let i = 0; i < count; i++) {
      await new Promise(requestAnimationFrame);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
  }, n);
  /** Show or hide the interface. */
  const seen = (on) => page.evaluate((hide) => document.body.classList.toggle('unseen', hide), !on);
  const picture = async (name) => {
    if (args.quick) return;
    await pace(0, 1);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => window.__ADVANCE__(1)); // marks on screen are placed for the size of the last step
    await settle(3);
    await pace(0, 1e9);
    await seen(true);
    await page.screenshot({ path: join(out, `${name}.png`), timeout: 60_000 });
    await seen(false);
    await page.setViewportSize(SMALL);
    await pace(0, 1e9);
  };
  try {
    // The software renderer falls behind without a word and hoards what it still has to draw. Wait for it on every frame
    await page.addInitScript(() => {
      const later = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4);
      window.requestAnimationFrame = (call) => later((t) => {
        call(t);
        const gl = window.__STORY__ && document.querySelector('canvas')?.getContext('webgl2');
        gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      });
    });
    await page.addInitScript(([scene, won, quality]) => {
      localStorage.setItem('dragonsky.settings', JSON.stringify({ quality }));
      if (scene) localStorage.setItem('dragonsky.story', JSON.stringify({ scene, ...won }));
      else localStorage.removeItem('dragonsky.story');
    }, [FROM[leg], HAS[leg] ?? {}, args.quality]);
    await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=webgl`);
    // While a picture takes seconds to draw in software, Chrome piles up a frame for every change of the interface, until all memory is
    // full. So it stays hidden but for the pictures, and nothing in it moves by itself
    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important } .unseen #ui { display: none !important }' });
    await page.waitForSelector('main.title', { timeout: 150_000 });
    await page.waitForTimeout(1000); // buildings are placed on the first drawn frame
    await page.mouse.click(2, 2); // sound may begin
    await pace(0, 1e9);
    const start = copy.ui.title_screen[FROM[leg] ? 'cta_continue' : 'cta_start'];
    await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), start);
    await seen(false);
    await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 120_000, polling: 200 });
    // The software renderer builds every shader on the first few frames
    await pace(0, 1);
    await settle(4);
    await pace(0, 1e9);
    if (args.record) tape = await record(page, join(ROOT, args.record), leg);
    const s = await watch(1.5);
    check(s.scene === (FROM[leg] ?? 'a1_hum') && (s.grounded || s.mode === 'ride' || leg in STORM), `starts in ${s.scene}`);
    await LEGS[leg]({ page, hold, watch, read, check, picture });
    await tape?.stop();
    const silent = missing(leg, await page.evaluate(() => window.__AUDIO__().heard));
    check(!silent.length, silent.length ? `was not heard: ${silent.join(', ')}` : 'everything is heard that should be');
    // The crane and other thin timber are open shells whose insides cannot be told from their outsides, so a rare miss is let go
    check(worst.inside <= worst.looks * 0.01, `camera stays out of rock and timber but for ${worst.inside} of ${worst.looks} looks (closest ${worst.camera.toFixed(2)} m in ${worst.when})`);
    for (const w of waits) console.log(`wait    ${leg}: ${w}`);
    const overfull = await page.evaluate(() => window.__OVERFULL__());
    check(!overfull.length, overfull.length ? `has too many vertex buffers for WebGPU, which would draw nothing: ${overfull.join('; ')}` : 'keeps to the vertex buffers that WebGPU allows');
    check(worst.triangles < budgets.triangles && worst.drawCalls < budgets.drawCalls, `within budget: ${worst.triangles} triangles, ${worst.drawCalls} draw calls`);
    for (const { name, layers, triangles } of worst.cost ?? []) console.log(`        ${Math.round(triangles).toString().padStart(7)} layers ${layers} ${name}`);
  } catch (e) {
    console.log(`FAILED  ${leg}: ${e}`);
    problems.push(`${leg}: ${e}`);
  }
  await context.close();
}

// Two at a time
const waiting = args.leg ? args.leg.split(',') : Object.keys(LEGS);
await Promise.all([0, 1].map(async () => { for (let leg; (leg = waiting.shift());) await play(leg); }));
await browser.close();
await server.close();
console.log(problems.length ? `\nstory test failed:\n${problems.join('\n')}` : '\nstory test passed');
process.exit(problems.length ? 1 : 0);
}
