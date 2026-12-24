/**
 * Plays every scene of the story, free flight, a duel and the menus, and photographs them as a player sees them: 1280x720, quality
 * 'balanced'. The keys come from the legs of tests/story.play.mjs, so a scene added there is played here too; SHOTS below says when
 * to photograph it and from where. For the eye of an art director: it judges nothing itself.
 *
 *   npx vite build && node pipeline/critic/story_sheet.mjs [--only hatch,raid,menus] [--out renders/audit] [--jobs 1] [--names sneeze,split] [--sheets docs/audit]
 *
 * --tour needs no list of moments, so it also suits scenes that cut by themselves: a picture of every spoken line, of every stretch of 7 s without
 * one, and a strip of 8 pictures 0.1 s apart, at half size, where STRIPS says. At most --most pictures a scene, and --each without words in one step, and none before step --from.
 * --motion films short bursts of 10 pictures a second instead, and lays each out as a strip: motion_<scene>_<name>.jpg. In a strip marked
 * "still" the camera stands still, so a planted foot must stay in its place from one picture to the next.
 * --checks plays without pictures, which is quick, and fails if somebody speaks who is not on stage or two panels cover each other.
 * --jobs 0 only lays out the contact sheets again.
 *
 * Names end in "game" for the player's own camera and in "close" for one the tool has put there. Letters a, b, c, d are 0.1 s apart.
 * Without a GPU a scene takes 5 GB of memory, and more while it loads: with 16 GB, use --jobs 1 for long runs.
 * Writes index.json with the game time, step and place of each picture, and one contact sheet per scene.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { FROM, HAS, LEGS, towards } from '../../tests/story.play.mjs';
import { StageChecks } from './stage_checks.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({
  options: { from: { type: 'string', default: '0' }, each: { type: 'string', default: '99' }, only: { type: 'string' }, names: { type: 'string' }, out: { type: 'string', default: 'renders/audit' }, jobs: { type: 'string', default: '1' }, settle: { type: 'string', default: '3' }, dist: { type: 'string', default: 'dist' }, sheets: { type: 'string' }, quality: { type: 'string', default: 'balanced' }, checks: { type: 'boolean', default: false }, motion: { type: 'boolean', default: false }, tour: { type: 'boolean', default: false }, most: { type: 'string', default: '10' } },
});
const out = join(ROOT, args.out), sheets = args.sheets ? join(ROOT, args.sheets) : out;
for (const dir of [out, sheets]) mkdirSync(dir, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
const SIZE = { width: 1280, height: 720 };
const index = [], problems = [];

// ---- Cameras. Each takes the story's report and gives six numbers: where the camera is and where it looks, in metres right, up and
// ahead of whoever is played.
const KAEL = {
  face: () => [0.3, 1.62, 0.95, 0, 1.5, 0],
  kneeling: () => [0.5, 1.12, 1.25, 0, 1.02, 0.15],
  body: () => [1.5, 1.4, 2.5, 0, 0.9, 0],
  feet: () => [1.2, 0.5, 0.9, 0, 0.2, 0],
  side: () => [4.2, 1.7, 0.4, 0, 1, 0.4],
  back: () => [-0.9, 1.7, -1.7, 0, 1.2, 0.4],
};
const RIDE = {
  side: () => [15, 2, 3, 0, 0.5, 0],
  front: () => [5, 1.5, 13, 0, 0.5, 0],
  rider: () => [2.2, 2.4, 3.4, 0, 1.4, 0.6],
  above: () => [3, 13, -7, 0, 0, 0],
};
/** From one place in the world towards another. */
const world = (from, to) => (s) => {
  const facing = s.flight?.heading ?? s.heading, [sin, cos] = [Math.sin(facing), Math.cos(facing)];
  const near = (p) => { const [x, y, z] = [p[0] - s.at.x, p[1] - s.at.y, p[2] - s.at.z]; return [-cos * x + sin * z, y, sin * x + cos * z]; };
  return [...near(from), ...near(to)];
};
/** The way back: from metres beside the player to two places in the world. */
const outside = (s, [a, b, c, d, e, f]) => {
  const facing = s.flight?.heading ?? s.heading, [sin, cos] = [Math.sin(facing), Math.cos(facing)];
  const far = (x, y, z) => [s.at.x - cos * x + sin * z, s.at.y + y, s.at.z + sin * x + cos * z];
  return [far(a, b, c), far(d, e, f)];
};
/** Young Vael from Kael's side, turned a little. */
const chick = (turn = 0.6, far = 1, up = 0.6) => (s) => {
  if (!s.chick) return undefined;
  const size = Math.max(s.grown ?? 0.2, 0.12), way = Math.atan2(s.at.x - s.chick.x, s.at.z - s.chick.z) + turn, reach = (0.7 + size * 7) * far;
  return world([s.chick.x + Math.sin(way) * reach, s.chick.y + 0.15 + size * 2.4 * up, s.chick.z + Math.cos(way) * reach], [s.chick.x, s.chick.y + 0.08 + size * 1.2, s.chick.z])(s);
};
const at = (step, seconds, name, look, frames = 1) => ({ step, seconds, name, look, frames });

/** When to photograph each leg: step of the scene, seconds into it, name, camera (none: the player's own), and pictures 0.1 s apart. */
const SHOTS = {
  ascent: [
    at(0, 3, 'climb_game'), at(0, 9, 'higher_game'), at(1, 1, 'cloud_game'), at(1, 4, 'cloud_later_game'), at(2, 1.5, 'out_of_it_game'), at(2, 5, 'rings_game'), at(3, 1, 'riders_game'), at(3, 5, 'riders_later_game'), at(3, 5.2, 'rider_close', RIDE.rider), at(4, 1.5, 'landing_game'), at(4, 4, 'landed_game'),
  ],
  welcome: [
    at(0, 1.5, 'court_game'), at(1, 1, 'walk_game'), at(1, 1.6, 'walk_close', KAEL.side, 4), at(2, 1.5, 'astrid_game'), at(2, 7, 'answer_game'), at(3, 0.4, 'line05_start_game'), at(3, 1.5, 'line05_game'), at(3, 3.2, 'line05_end_game'), at(3, 6, 'soren_later_game'), at(3, 6.3, 'kael_close', KAEL.face), at(4, 0.6, 'line07_start_game'), at(4, 2.5, 'line07_game'), at(4, 4.6, 'line07_end_game'), at(4, 8, 'line08_game'), at(4, 13, 'line09_game'),
  ],
  trial_rings: [at(2, 2, 'brief_game'), at(2, 7.5, 'start_game'), at(2, 15, 'gates_game'), at(2, 15.4, 'gates_close', RIDE.front), at(2, 30, 'further_game'), at(2, 45, 'near_the_end_game'), at(2, 56, 'last_gates_game')],
  trial_dive: [at(3, 2, 'brief_game'), at(3, 9, 'fold_game'), at(3, 12, 'fold_close', RIDE.side), at(3, 15, 'cliffs_game'), at(3, 19, 'pull_out_game'), at(3, 22, 'canyon_game'), at(3, 33, 'medal_game')],
  trial_thermal: [at(4, 2, 'brief_game'), at(4, 10, 'warm_air_game'), at(4, 25, 'circling_game'), at(4, 25.4, 'circling_close', RIDE.above), at(4, 45, 'across_game'), at(4, 65, 'high_game')],
  trial_catch: [at(5, 2, 'brief_game'), at(5, 8, 'vault_game', undefined, 4), at(5, 10, 'fall_game'), at(5, 13, 'glide_game'), at(5, 18, 'whistle_game'), at(5, 20, 'called_game'), at(5, 24, 'after_game')],
  armory: [at(0, 2, 'stands_game'), at(0, 8, 'soren_game'), at(1, 1.2, 'card_game'), at(1, 4.2, 'saddle_game'), at(1, 8, 'soarer_game'), at(1, 9.5, 'wings_game'), at(1, 12, 'kael_game'), at(2, 1.5, 'last_words_game')],
  spar: [
    at(0, 2, 'astrid_game'), at(0, 7, 'kael_game'), at(1, 4, 'race_game'), at(1, 18, 'race_later_game'), at(2, 4, 'bout_game'), at(2, 12, 'bout_a_game'), at(2, 18, 'bout_b_game'), at(2, 18.3, 'bout_close', RIDE.side), at(3, 1.5, 'squall_game'), at(3, 7, 'break_off_game'),
  ],
  awakening: [
    at(0, 0.5, 'dark_game'), at(0, 1, 'strike_game', undefined, 4), at(1, 1.5, 'dive_game'), at(1, 4, 'dive_later_game'), at(2, 1.5, 'between_game'), at(3, 0.4, 'bolt_game', undefined, 4), at(3, 2, 'drinks_game'), at(3, 4, 'blaze_game'), at(4, 1.5, 'ice_game'), at(4, 3.4, 'tempest_game', undefined, 2),
    at(5, 0.5, 'burst_game'), at(5, 3.5, 'astrid_game'), at(5, 7, 'sun_game'), at(7, 2, 'court_game'), at(7, 5, 'soren_game'), at(7, 12, 'eye_game'),
  ],
  hum: [
    at(0, 0.3, 'title_game'), at(0, 0.5, 'run_game'), at(0, 0.6, 'face_close', KAEL.face), at(0, 0.7, 'run_close', KAEL.side, 4), at(1, 0.4, 'villager_close', world([-1603.3, 285, 521.9], [-1605.4, 284.6, 520.6])), at(1, 0.6, 'deck_wide_close', world([-1594, 287, 531], [-1602, 284, 522])),
    at(2, 0.2, 'launch_game', undefined, 2), at(2, 3, 'glide_game'), at(2, 3.4, 'glider_close', () => [4, 0.6, 5, 0, 0.2, 0]), at(2, 9, 'updraft_game'), at(2, 15, 'approach_game'),
  ],
  nest: [
    at(0, 0.5, 'start_game'), at(0, 3, 'walk_close', KAEL.side, 4), at(1, 0.3, 'across_game'), at(1, 1.6, 'nest_game'),
    at(2, 0.6, 'kneel_game'), at(2, 2.5, 'egg_game'), at(2, 3, 'kneel_face_close', KAEL.kneeling), at(2, 3.2, 'kneel_side_close', () => [2.6, 1, 0.8, 0, 0.6, 0.6]),
  ],
  defend: [
    at(0, 0.6, 'start_game'), at(1, 1.5, 'lynx_arrive_game', undefined, 3), at(1, 4, 'lynx_stalk_game'), at(1, 6, 'stand_close', KAEL.body), at(1, 9, 'jostle_game', undefined, 3), at(2, 1, 'fight_game'), at(2, 2, 'fight_wide_close', () => [5.5, 3.2, -4, 0, 0.5, 0.5]), at(3, 1, 'after_game'),
  ],
  hatch: [
    at(0, 0.4, 'start_game'), at(0, 2.4, 'cave_game'), at(0, 2.6, 'cave_wide_close', () => [3, 2.4, -3, 0, 1, 3]), at(1, 1.5, 'crack_game', undefined, 2), at(2, 0.1, 'split_game', undefined, 3),
    at(2, 2, 'tumble_game', undefined, 3), at(2, 3.4, 'chick_close', chick()), at(2, 4, 'kael_face_close', KAEL.kneeling), at(3, 1, 'tilt_game'), at(3, 3.7, 'sneeze_game', undefined, 3),
    at(4, 1, 'offer_game'), at(4, 1.4, 'hand_close', () => [0.9, 1.1, 1.1, 0.2, 0.8, 0.5]), at(5, 0.1, 'throw_game', undefined, 3), at(6, 3.5, 'curl_game'), at(6, 4, 'curl_close', chick(0.5, 0.8)),
  ],
  tithe: [
    at(0, 0.5, 'title_game'), at(0, 4, 'halvard_speaks_game'), at(0, 4.1, 'halvard_close', world([-1601.3, 285.1, 521.9], [-1600.6, 284.9, 523.5])), at(0, 4.2, 'villager_a_close', world([-1602.6, 285.2, 522.6], [-1605.4, 284.6, 520.6])), at(0, 4.4, 'villager_b_close', world([-1598.6, 285.1, 520.8], [-1596.6, 284.6, 522.6])),
    at(0, 4.6, 'where_is_halvard_close', world([-1601, 286.5, 520], [-1590, 300, 500])), at(1, 9, 'speech_game'), at(1, 9.2, 'kael_face_close', KAEL.face), at(3, 0.7, 'deck_wide_close', world([-1594, 288, 531], [-1602, 284, 521])),
  ],
  catch: [at(1, 1, 'down_game'), at(1, 6, 'glide_game'), at(1, 12, 'sea_game', undefined, 3), at(2, 0.1, 'hooked_game', undefined, 2), at(2, 0.8, 'fish_close', () => [3, 0.3, 3.5, 0, -0.2, 0]), at(2, 25, 'door_game')],
  growing: [
    at(0, 0.2, 'beg1_game'), at(0, 0.4, 'chick1_close', chick()), at(1, 0.4, 'leap1_game', undefined, 4), at(4, 0.8, 'beg3_game'), at(4, 0.9, 'chick3_close', chick()), at(5, 3.4, 'play3_game', undefined, 3), at(6, 0.8, 'beg4_game'),
    at(8, 1.9, 'before_growth_game'), at(8, 2.4, 'growth_game', undefined, 3), at(8, 5, 'roar_game'), at(8, 5.2, 'roar_close', chick(0.5, 0.75, 1)), at(9, 1.5, 'after_game'),
  ],
  flight: [
    at(0, 0.8, 'mount_game'), at(0, 1.2, 'mount_wide_close', () => [3.5, 2.2, -2.5, -0.5, 1.2, 3]), at(2, 0.6, 'out_game'), at(2, 3, 'flap_game'), at(2, 3.4, 'side_close', RIDE.side, 4), at(2, 5, 'rider_close', RIDE.rider),
    at(3, 8, 'upstream_game'), at(4, 1, 'arch2_game'), at(5, 8, 'dive_game'), at(6, 0.3, 'skim_game', undefined, 2), at(6, 0.7, 'skim_close', RIDE.side), at(6, 4, 'smoke_game'),
  ],
  raid: [
    at(0, 0.6, 'start_game'), at(0, 3, 'climb_game'), at(1, 1, 'first_game', undefined, 3), at(1, 5, 'fight_game', undefined, 3), at(1, 6, 'vael_close', RIDE.side), at(1, 6.6, 'fight2_game'),
    at(1, 6.8, 'deck_close', world([-1580, 289, 540], [-1600, 284, 521])), at(2, 1, 'one_down_game'), at(3, 1, 'won_game'),
  ],
  horn: [
    at(0, 1, 'approach_game'), at(0, 6, 'landing_game'), at(2, 1.2, 'deck_game'), at(2, 1.6, 'halvard_close', world([-1601.7, 285.1, 520.9], [-1603.2, 284.9, 520])), at(2, 2, 'kael_face_close', KAEL.face), at(2, 2.4, 'vael_close', chick(0.6, 0.9, 1)), at(2, 3, 'talk_game', undefined, 3),
    at(3, 1.5, 'horn_game'), at(3, 2, 'horn_side_close', world([-1602, 285.4, 516.8], [-1602.5, 284.6, 520.4])), at(4, 0.8, 'roar_game', undefined, 3),
  ],
};

/** From a place beside the player, given as in KAEL, that stays where it is while they move on. */
const still = (...v) => Object.assign(() => v, { still: true });
/** The camera moves in or out from picture to picture: this is where levels of detail take over from each other. */
const dolly = (to, from, until, up = 1.5, turn = [0.3, -0.95]) => Object.assign((s, share = 0) => { const far = from + (until - from) * share; return world([to[0] + turn[0] * far, to[1] + up, to[2] + turn[1] * far], [to[0], to[1] + 1, to[2]])(s); }, { dolly: true });
const film = (step, seconds, name, look, frames = 8, when) => ({ step, seconds, name, look, frames, when, film: true });
const prey = (mood) => (s) => s.fight?.pack.some((l) => l.mood === mood);
const LEANER = [-1592.9, 283.4, 521.6];
const MOTIONS = {
  nest: [film(1, 0.6, 'run_still', still(3.4, 0.8, 1.6, 0, 0.7, 1.6)), film(2, 0, 'kneel_game')],
  defend: [film(1, 0, 'lunge_game', undefined, 8, prey('lunge')), film(undefined, 0, 'swing_still', still(2.6, 1.2, 1.4, 0, 0.8, 0.4), 8, (s) => s.fight && s.fight.pack.some((l) => l.mood === 'stagger' || l.mood === 'flee'))],
  hatch: [film(2, 1.5, 'tumble_game', undefined, 12), film(5, 0, 'throw_game'), film(6, 0.2, 'walk_game')],
  tithe: [film(0, 3, 'halvard_talks', world([-1601.4, 285, 521.6], [-1600.6, 284.8, 523.5])), film(1, 1, 'folk_near', dolly(LEANER, 8.2, 2.2), 12), film(3, 0.8, 'walk_still', still(3, 0.7, 1, 0, 0.7, 1))],
  growing: [film(0, 0, 'come_still', still(2.2, 1.1, 0.8, -0.3, 0.4, 3)), film(1, 0.25, 'pounce_game'), film(undefined, 0, 'new_body', chick(), 8, (s) => s.grown > 0.27), film(8, 2.1, 'grow_game', undefined, 12)],
  flight: [film(2, 3, 'wingbeat', RIDE.side, 12)],
  raid: [film(1, 6, 'fight_game', undefined, 10)],
  horn: [film(4, 0.1, 'horn_game', undefined, 8), film(4, 2.1, 'roar_game', undefined, 8)],
};

/** The one strip of a tour: step, seconds into it, or when something happens. */
const STRIPS = {
  hum: [1, 1], nest: [2, 0.1], defend: [1, 0, prey('lunge')], hatch: [5, 0], tithe: [3, 1], catch: [2, 0], growing: [1, 0.3], lanterns: [2, 1], flight: [2, 1.4], raid: [1, 5], horn: [1, 1.6],
  ascent: [1, 2.2], welcome: [1, 2.5], trial_rings: [2, 6], trial_dive: [3, 9], trial_thermal: [4, 8], trial_catch: [5, 0, (s) => s.leap === 'fall'], armory: [0, 2], spar: [2, 4], awakening: [3, 1],
};
/** Seconds of game without a picture after which one is taken. */
const QUIET = 7;

/** Legs whose own pictures are kept as well: they catch the middle of a fight, which has no fixed time. */
const ACTION = ['defend', 'raid'];

/** The test hurries through this one, skipping every line. Here the lines are heard out, so that dead time shows. */
const SLOW = {
  async tithe({ hold, watch }) {
    await watch(90, (n) => n.step === 3);
    await watch(40, (n) => n.scene !== 'a2_tithe', (n) => hold(...(n.goal && Math.hypot(n.at.x - n.goal.x, n.at.z - n.goal.z) > 2.5 ? towards(n, n.goal, false) : [])));
  },
};

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];

/** Loading takes twice the memory of playing, so scenes load one after another. ready() lets the next one begin. */
let gate = Promise.resolve();
const turn = async () => { let ready; const before = gate; gate = new Promise((go) => { ready = go; }); await before; return ready; };

/** A fresh browser on the title screen, and the tools to play and photograph. Each job has its own, so that one crash spoils one scene. */
async function open(leg, scene) {
  const ready = await turn();
  const free = setTimeout(ready, 240_000);
  const loaded = () => { clearTimeout(free); ready(); };
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: SIZE, ...(args.checks && { deviceScaleFactor: 0.25 }) })).newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(`${leg}: ${m.text()}`));
  // The software renderer falls behind without a word and hoards what it still has to draw, up to 9 GB: let it finish after every turn of the loop
  await page.addInitScript(() => {
    const later = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4);
    window.requestAnimationFrame = (turn) => later((time) => {
      turn(time);
      const gl = window.__STORY__ && document.querySelector('canvas')?.getContext('webgl2');
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    });
  });
  page.on('pageerror', (e) => problems.push(`${leg}: ${e}`));
  page.on('crash', () => problems.push(`${leg}: the page crashed, most likely for lack of memory`));
  await page.addInitScript(([quality, saved, won]) => {
    localStorage.setItem('dragonsky.settings', JSON.stringify({ quality }));
    if (saved) localStorage.setItem('dragonsky.story', JSON.stringify({ ...won, scene: saved }));
  }, [args.quality, scene, HAS[leg] ?? {}]);
  const pace = (turns, look) => page.evaluate(([t, l]) => { Object.assign(window.__PACE__, { steps: 0, turns: t }); window.__PACE__.look = l ?? undefined; }, [turns, look ?? null]);
  /** Draw some pictures and wait for each: the software renderer falls behind without a word. */
  const settle = (n) => page.evaluate(async (count) => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    for (let i = 0; i < count; i++) {
      await new Promise(requestAnimationFrame);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
  }, n);
  let count = 0;
  /** again gives the camera anew for each picture of a burst: (share of the burst, 0..1) => six numbers. */
  const shoot = async (name, { look, frames = 1, facts = {}, again, film } = {}) => {
    const number = String(++count).padStart(2, '0');
    if (film) await page.evaluate(() => { document.getElementById('ui').style.visibility = 'hidden'; });
    for (let i = 0; i < frames; i++) {
      if (i) {
        await pace(1e9);
        await page.evaluate(() => window.__ADVANCE__(2));
        if (again) look = await again(i / (frames - 1));
        await pace(1, look);
        await settle(1);
      } else {
        await pace(1, look);
        await settle(Number(args.settle));
      }
      await pace(1e9);
      const file = `${leg}_${number}_${name}${frames > 1 ? '_' + 'abcdefghijkl'[i] : ''}.png`;
      await page.screenshot({ path: join(out, file), timeout: 120_000 });
      index.push({ file, leg, ...facts });
      console.log(file);
    }
    if (film) await page.evaluate(() => { document.getElementById('ui').style.visibility = ''; });
  };
  await page.goto(`${base}?probe=1&renderer=webgl`);
  await page.waitForSelector('main.title', { timeout: 300_000 });
  await page.waitForTimeout(1500);
  const press = (text) => page.evaluate((t) => { const b = [...document.querySelectorAll('button')].find((n) => n.textContent.trim() === t); if (!b) throw new Error(`No button "${t}"`); b.click(); }, text);
  const held = new Set();
  const hold = async (...keys) => {
    for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
  };
  return { browser, page, pace, settle, shoot, press, hold, loaded };
}

/** Thrown once the last picture is taken: how the scene ends is the play test's business. */
const SEEN = new Error('all pictures taken');

async function story(leg) {
  const { browser, page, pace, settle, shoot, press, hold, loaded } = await open(leg, FROM[leg]);
  const checks = new StageChecks(page);
  try {
    await pace(1e9);
    await press(copy.ui.title_screen[FROM[leg] ? 'cta_continue' : 'cta_start']);
    await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 300_000, polling: 300 });
    if (!args.checks) { await pace(1); await settle(1); await pace(1e9); }
    loaded();
    const read = () => page.evaluate(() => window.__STORY__?.());
    const shots = (args.checks || args.tour ? [] : args.motion ? MOTIONS[leg] ?? [] : SHOTS[leg] ?? [0, 4, 8, 12, 20, 30].map((t) => at(undefined, t, `after_${t}s_game`))).filter((s) => !args.names || args.names.split(',').some((n) => s.name.includes(n))).map((s) => ({ ...s }));
    const first = await read(), scene = first.scene, begun = first.clock;
    let step = -1, since = 0, looks = 0;
    let line = '', heard = 0, last = -9, taken = 0, strip = !STRIPS[leg];
    const quiet = new Map();
    /** A tour's pictures, see --tour. */
    const tour = async (s) => {
      if (!s || s.phase !== 'playing' || s.scene !== scene) return;
      if (s.step !== step) { step = s.step; since = s.clock; }
      if ((s.line ?? '') !== line) { line = s.line ?? ''; heard = s.clock; }
      const facts = () => ({ scene, step: s.step, clock: +(s.clock - begun).toFixed(1), line, at: s.at, mode: s.mode });
      const [at, seconds, when] = STRIPS[leg] ?? [];
      if (!strip && s.step === at && s.clock - since >= seconds && (!when || when(s))) {
        strip = true;
        await page.setViewportSize({ width: SIZE.width / 2, height: SIZE.height / 2 });
        await shoot('strip', { frames: 8, film: true, facts: facts() });
        await page.setViewportSize(SIZE);
      }
      const spoken = line && line !== tour.said && s.clock - heard >= 1.5;
      const still = quiet.get(step) ?? 0, fresh = !still && step > 0;
      if (taken < Number(args.most) && s.step >= Number(args.from) && s.dim < 0.3 && s.clock - last > 2 && (spoken || (fresh && s.clock - since > 1) || (s.clock - last > QUIET && still < Number(args.each)))) {
        if (spoken) tour.said = line; else quiet.set(step, still + 1);
        last = s.clock;
        taken++;
        await shoot(spoken ? line.slice(line.lastIndexOf('.') + 1) : `quiet_step${s.step}`, { facts: facts() });
      }
      if (taken >= Number(args.most) && strip) throw SEEN;
    };
    /** Take every picture that is due. */
    const look = async (s) => {
      if (!s || s.scene !== scene || s.phase !== 'playing') return;
      if (s.step !== step) { step = s.step; since = s.clock; }
      for (const shot of shots) {
        if (shot.taken || (shot.step ?? step) !== step || s.clock - (shot.step === undefined ? begun : since) < shot.seconds || (shot.when && !shot.when(s))) continue;
        shot.taken = true;
        const now = await read();
        if (!now) continue;
        const from = shot.look?.(now, 0);
        // A camera that stands still has to be told where that is as the player moves on
        const fixed = shot.look?.still && world(...outside(now, from));
        const again = fixed ? async () => fixed(await read()) : shot.look && shot.frames > 1 ? async (share) => shot.look(await read(), share) : undefined;
        await shoot(shot.name, { look: from, again, film: shot.film, frames: shot.frames, facts: { scene, step, clock: +(now.clock - begun).toFixed(1), at: now.at, mode: now.mode } });
      }
      if (!args.checks && shots.every((shot) => shot.taken)) throw SEEN;
    };
    const watch = async (seconds, done = () => false, steer) => {
      let s = await read();
      const from = s.clock;
      while (s.clock - from < seconds && !done(s)) {
        await steer?.(s);
        const next = await page.evaluate(() => window.__ADVANCE__(2));
        if (!next) break;
        s = next;
        await (args.tour ? tour(s) : look(s));
        await checks.see(next, ++looks);
        s = await read() ?? s;
      }
      return s;
    };
    const picture = async (name) => { if (args.tour) { if (((await read())?.step ?? 0) >= Number(args.from) && last < (await read())?.clock - 2 && taken < Number(args.most)) { const s = await read(); last = s.clock; taken++; await shoot(name, { facts: { scene, step: s.step, clock: +(s.clock - begun).toFixed(1) } }); } return; }
      if (args.checks || args.motion || (!ACTION.includes(leg) && SHOTS[leg])) return; const s = await read(); await shoot(`${name}_test_game`, { facts: { scene: s?.scene, step: s?.step, clock: s && +(s.clock - begun).toFixed(1) } }); };
    const check = (ok, what) => { if (!ok) problems.push(`${leg}: ${what}`); console.log(`${ok ? 'ok     ' : 'FAILED '} ${leg}: ${what}`); };
    await watch(1);
    await (SLOW[leg] ?? LEGS[leg])({ page, hold, watch, read, check, picture });
    for (const s of shots) if (!s.taken) problems.push(`${leg}: never came to picture ${s.name}`);
  } catch (e) {
    loaded();
    if (e !== SEEN) problems.push(`${leg}: ${String(e).split('\n')[0]}`);
  }
  if (args.checks) {
    const { said, problems: broken } = checks.report();
    for (const line of said) console.log(`        ${leg}: ${line}`);
    problems.push(...broken.map((b) => `${leg}: ${b}`));
  }
  await browser.close();
}

const others = {
  async menus() {
    const { browser, page, shoot, press, loaded } = await open('menus');
    loaded();
    try {
      await shoot('title');
      for (const key of ['altitude_skarhold', 'altitude_academy', 'altitude_crown', 'altitude_cloudsea']) if (copy.hud[key]) await press(copy.hud[key]).then(() => shoot(`title_${key.slice(9)}`), () => problems.push(`menus: no ${key}`));
      await press(copy.ui.title_screen.cta_settings);
      await shoot('settings');
      await page.keyboard.press('Escape');
      await press(copy.ui.title_screen.cta_free_flight);
      await page.waitForFunction(() => window.__FLIGHT__?.(), null, { timeout: 60_000 });
      await page.evaluate(() => window.__ADVANCE__(30));
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog[open]');
      await shoot('pause_flight');
    } catch (e) { problems.push(`menus: ${String(e).split('\n')[0]}`); }
    await browser.close();
  },
  async free() {
    const { browser, page, shoot, press, hold, loaded } = await open('free');
    loaded();
    try {
      const go = (steps) => page.evaluate((n) => { window.__ADVANCE__(n); }, steps);
      await press(copy.ui.title_screen.cta_free_flight);
      await page.waitForFunction(() => window.__FLIGHT__?.(), null, { timeout: 60_000 });
      await go(20); await shoot('start_game');
      await hold('KeyW', 'Space'); await go(60); await shoot('climb_game', { frames: 4 });
      await hold('KeyD', 'Space'); await go(50); await shoot('bank_game', { frames: 3 });
      await hold('KeyE'); await go(40); await shoot('flare_game', { frames: 3 });
      await hold('ShiftLeft', 'KeyS'); await go(70); await shoot('dive_game');
      await hold(); await go(200); await shoot('later_game');
    } catch (e) { problems.push(`free: ${String(e).split('\n')[0]}`); }
    await browser.close();
  },
  /** Flights that nobody has planned: from each part of the world, steering at random for a while, then a strip. */
  async wander() {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const { browser, page, shoot, press, hold, loaded } = await open('wander');
    loaded();
    try {
      for (const zone of ['cloudsea', 'skarhold', 'arches', 'academy', 'crown']) {
        await page.evaluate(() => { window.__PACE__.turns = 1; });
        await press(copy.hud[`altitude_${zone}`]);
        await page.waitForTimeout(3000);
        await press(copy.ui.title_screen.cta_free_flight);
        await page.waitForFunction(() => window.__FLIGHT__?.(), null, { timeout: 60_000 });
        await page.evaluate(() => { window.__PACE__.turns = 1e9; window.__PACE__.steps = 0; });
        for (let i = 0; i < 7; i++) {
          const pick = random();
          await hold(...(pick < 0.25 ? ['KeyA', 'Space'] : pick < 0.5 ? ['KeyD', 'Space'] : pick < 0.65 ? ['KeyW', 'Space'] : pick < 0.8 ? ['ShiftLeft', 'KeyS'] : ['Space']));
          await page.evaluate((n) => { window.__ADVANCE__(n); }, 20 + Math.floor(random() * 60));
        }
        await shoot(`${zone}_still`);
        await page.setViewportSize({ width: SIZE.width / 2, height: SIZE.height / 2 });
        await shoot(`${zone}_strip`, { frames: 8, film: true });
        await page.setViewportSize(SIZE);
        await hold();
        await page.reload();
        await page.waitForSelector('main.title', { timeout: 300_000 });
        await page.waitForTimeout(1500);
      }
    } catch (e) { problems.push(`wander: ${String(e).split('\n')[0]}`); }
    await browser.close();
  },
  async duel() {
    const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    for (const [n, duel] of ['vael,1', 'rival,1', 'vael,2', 'rival,2,-1'].entries()) {
      const page = await browser.newPage({ viewport: SIZE });
      page.on('pageerror', (e) => problems.push(`duel: ${e}`));
      try {
        await page.goto(`${base}?shot=11_storm_crown&renderer=webgl&settle=8&duel=${duel}`);
        await page.waitForFunction(() => window.__DRAGONSKY__, null, { timeout: 600_000 });
        const file = `duel_0${n + 1}_${duel.replace(/\W/g, '')}.png`;
        await page.screenshot({ path: join(out, file), timeout: 120_000 });
        index.push({ file, leg: 'duel' });
        console.log(file);
      } catch (e) { problems.push(`duel: ${String(e).split('\n')[0]}`); }
      await page.close();
    }
    await browser.close();
  },
};

const all = args.checks || args.motion ? Object.keys(LEGS).filter((leg) => args.checks || MOTIONS[leg]) : [...Object.keys(LEGS), ...Object.keys(others)], waiting = args.only ? args.only.split(',') : all;
for (const leg of waiting) if (!all.includes(leg)) throw new Error(`No leg "${leg}": ${all.join(', ')}`);
const asked = [...waiting];
await Promise.all(Array.from({ length: Number(args.jobs) }, async () => { for (let leg; (leg = waiting.shift());) await (others[leg] ?? (() => story(leg)))(); }));
await server.close();

// ---- One contact sheet for each leg, laid out by the browser itself
const known = existsSync(join(out, 'index.json')) ? JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) : [];
const taken = new Set(index.map((k) => k.leg)), list = [...known.filter((k) => !taken.has(k.leg)), ...index].sort((a, b) => a.file.localeCompare(b.file));
writeFileSync(join(out, 'index.json'), JSON.stringify(list, null, 1) + '\n');
const browser = await chromium.launch();
/** Cells side by side: whole pictures, or for a strip only the middle of each, where whoever moves is. */
const lay = async (cells, columns, to, crop) => {
  const page = await browser.newPage({ viewport: { width: 1640, height: 400 } });
  await page.setContent(`<style>body{margin:0;background:#111;color:#ddd;font:11px sans-serif;display:grid;grid-template-columns:repeat(${columns},1fr);gap:4px;padding:4px}figure{margin:0}img{width:100%;display:block${crop ? ';aspect-ratio:1;object-fit:cover' : ''}}</style>${cells.join('')}`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  await page.screenshot({ path: to, type: 'jpeg', quality: crop ? 70 : 62, fullPage: true });
  await page.close();
};
const cell = (file, text) => `<figure><img src="data:image/png;base64,${readFileSync(join(out, file)).toString('base64')}"><figcaption>${text}</figcaption></figure>`;
if (args.motion) for (const leg of asked) for (const { name } of MOTIONS[leg] ?? []) {
  const files = readdirSync(out).filter((f) => f.startsWith(`${leg}_`) && f.includes(`_${name}_`)).sort();
  if (files.length) await lay(files.map((f, i) => cell(f, `${leg} ${name} ${(i / 10).toFixed(1)} s`)), 4, join(sheets, `motion_${leg}_${name}.jpg`), true);
}
if (args.tour || asked.includes('wander')) for (const leg of asked) {
  const strips = new Map();
  for (const f of readdirSync(out).filter((n) => n.startsWith(`${leg}_`) && /strip_[a-h]\.png$/.test(n)).sort()) strips.set(f.slice(0, -6), [...(strips.get(f.slice(0, -6)) ?? []), f]);
  for (const [name, files] of strips) await lay(files.map((f, i) => cell(f, `${name} ${(i / 10).toFixed(1)} s`)), 4, join(sheets, `strip_${name}.jpg`));
}
if (!args.checks && !args.motion) for (const leg of asked) {
  const files = readdirSync(out).filter((f) => f.startsWith(`${leg}_`) && f.endsWith('.png') && !/strip_[a-h]/.test(f)).map((file) => list.find((k) => k.file === file) ?? { file });
  if (!files.length) continue;
  await lay(files.map(({ file, step, clock }) => cell(file, `${file.slice(0, -4)}${step === undefined ? '' : ` · step ${step} · ${clock} s`}`)), 5, join(sheets, `${leg}.jpg`));
}
await browser.close();
console.log(problems.length ? `\n${problems.length} problems:\n${problems.join('\n')}` : '\nno problems');
process.exit(args.checks && problems.length ? 1 : 0);
