/**
 * Plays the story for the eye of a game critic: how long each scene lasts, how much of it the player acts, only travels or only waits, and what
 * becomes of somebody who plays badly on purpose. Nothing is drawn, so a scene takes a minute or less.
 *
 *   npx vite build && node pipeline/critic/play_probe.mjs [--only raid,spar] [--how fair,idle,mash,nododge] [--limit 240] [--out renders/play.json]
 *
 * --only spar@2 begins at step 2 of the scene, for all but the fair pilot. fair: the pilot of tests/story.play.mjs. nododge: the same, but it never rolls. idle: touches nothing. roll: only taps the roll. mash: beats the wings and holds the fire without steering, or
 * runs forward and swings. A tenth of a second counts as "act" when something must be answered or done here and now (see acts), as "wait" when the
 * picture is black, filmed or Kael is held still, and otherwise as "travel": steering or walking towards a mark. Attempts that failed are left out.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { FROM, HAS, LEGS, towards } from '../../tests/story.play.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { only: { type: 'string' }, how: { type: 'string', default: 'fair' }, limit: { type: 'string', default: '240' }, out: { type: 'string' }, trace: { type: 'boolean' } } });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
const legs = args.only ? args.only.split(',') : Object.keys(LEGS).filter((l) => l !== 'hurry');
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Something to answer or to do here and now, more than going to a mark. */
function acts(n) {
  if (n.fight) return n.fight.pack.some((l) => !['watch', 'wait', 'gone', 'flee'].includes(l.mood)) && 'lynxes';
  if (n.raid?.rivals.some((r) => r.vigour > 0)) return 'raid';
  if (n.bout?.rivals.length) return 'bout';
  if (n.storm) {
    const { rivals = [], tyrant, locks, landed, clash } = n.storm;
    if (clash !== null && clash !== undefined) return 'clash';
    if (rivals.some((r) => r.vigour > 0 && !['lead', 'flee', 'roam'].includes(r.plan))) return tyrant ? 'tyrant' : 'drakes';
    if (locks && landed) return 'ice on foot';
  }
  if (n.run && n.gate && n.part !== 'brief') return 'gates';
  if (n.leap && n.leap !== 'no') return 'leap';
  if (n.prey) return 'prey';
  if (n.watch?.near || n.watch?.by >= 0) return 'lantern';
  if (n.canHook) return 'hook';
  // Asked for a deed, and not only to steer, beat or land
  if (n.hint?.some((k) => ['KeyF', 'KeyR', 'KeyG', 'KeyV', 'KeyQ'].includes(k))) return `asked ${n.hint.join('+')}`;
  if (n.mode === 'walk' && n.hint?.includes('KeyE')) return 'asked KeyE';
  return false;
}
const waits = (n) => n.watching || n.phase !== 'playing' || n.dim > 0.6 || !!n.storm?.filming || n.filmed || (n.part === 'brief' || n.part === 'won');
const kind = (n) => (waits(n) ? 'wait' : acts(n) ? 'act' : 'travel');

const server = await preview({ root: ROOT, build: { outDir: 'dist' }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const all = [];

let browser, page, errors = [], uses = 0;
/** The game on a scene. One browser plays several, as loading takes longer than playing, and is changed now and then before it fills the memory. */
async function open(scene, won) {
  errors = [];
  if (!page || ++uses > 8) {
    await browser?.close().catch(() => undefined);
    uses = 0;
    browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    page = await (await browser.newContext({ viewport: { width: 192, height: 108 } })).newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('crash', () => { errors.push('the page crashed'); page = undefined; });
    await page.addInitScript(() => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })));
    await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=webgl`);
    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important }' });
    await page.waitForSelector('main.title', { timeout: 200_000 });
    await page.waitForTimeout(800);
    await page.evaluate(() => Object.assign(window.__PACE__, { steps: 0, turns: 1e9 }));
  }
  await page.evaluate(async ([scene, won]) => {
    localStorage.setItem('dragonsky.story', JSON.stringify({ scene, ...won }));
    await window.__TELL__(scene);
  }, [scene, won]);
  await page.waitForFunction((scene) => window.__STORY__?.()?.scene === scene, scene, { timeout: 200_000, polling: 200 });
}

const DONE = new Error('done');
async function play(name, how) {
  // spar@2 starts at step 2 of its scene
  const [leg, at] = name.split('@'), scene = FROM[leg] ?? 'a1_hum', trail = [], notes = [];
  await open(scene, HAS[leg] ?? {});
  const read = () => page.evaluate(() => window.__STORY__?.()), held = new Set();
  const hold = async (...keys) => {
    if (how === 'nododge') keys = keys.filter((k) => k !== 'KeyQ');
    for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
  };
  let begun, failed = 0, downs = 0, was = 0, hurt = 1, left;
  const see = (n) => {
    begun ??= n.clock;
    if (n.scene !== scene) { left ??= n; return; }
    if (n.failures > failed) {
      // What was played since the checkpoint does not count
      failed = n.failures;
      notes.push(`fails in step ${n.step} at ${(n.clock - begun).toFixed(0)} s`);
      trail.failedAt = n.clock;
    }
    if (trail.failedAt !== undefined && n.phase === 'playing') {
      while (trail.length && trail.at(-1).step >= n.step) trail.pop();
      trail.failedAt = undefined;
    }
    const down = n.raid?.down ?? 0, stormDowns = n.storm?.downs ?? 0;
    if (down > 0 && was <= 0) downs++;
    was = down;
    trail.stormDowns = Math.max(trail.stormDowns ?? 0, stormDowns);
    hurt = Math.min(hurt, n.raid?.vigour ?? n.storm?.vigour ?? 1);
    trail.push({ t: n.clock, step: n.step, kind: kind(n), what: acts(n) || '', part: n.part, taken: n.bout?.mine });
  };
  const watch = async (seconds, done = () => false, steer) => {
    let s = await read();
    const from = s.clock;
    while (s && s.clock - from < seconds && !done(s)) {
      await steer?.(s);
      s = await page.evaluate(() => window.__ADVANCE__(2));
      if (!s) break;
      see(s);
      if (args.trace && Math.floor(s.clock) % 5 === 0 && s.clock % 1 < 0.1) console.log(s.clock.toFixed(0), s.scene, s.step, s.mode, kind(s), acts(s), Object.values(s.at).map((v) => v.toFixed(0)).join());
      if (s.scene !== scene && how !== 'fair') throw DONE;
    }
    return s ?? { phase: 'over', at: { x: 0, y: 0, z: 0 } };
  };
  const failures = [];
  const kit = { page, hold, watch, read, picture: async () => undefined, check: (ok, what) => { if (!ok) failures.push(what); } };
  try {
    await watch(0.5);
    if (how === 'fair' || how === 'nododge') {
      // The test skips through this one. A player hears it out
      if (leg === 'tithe') await watch(120, (n) => n.scene !== scene, (n) => hold(...(n.step === 2 && n.goal && flat(n.at, n.goal) > 2.5 ? towards(n, n.goal, false) : [])));
      else await LEGS[leg](kit);
    } else {
      if (at) await page.evaluate((n) => window.__JUMP__(n), Number(at));
      else if (/^trial_/.test(leg)) await page.evaluate((n) => window.__JUMP__(n), { trial_rings: 2, trial_dive: 3, trial_thermal: 4, trial_catch: 5 }[leg]);
      await watch(Number(args.limit), (n) => n.scene !== scene, async (n) => {
        if (how === 'idle') return hold();
        // roll: only ever rolls, and never aims or flies anywhere
        if (how === 'roll' && n.mode === 'ride') return hold(...(Math.floor(n.clock * 5) % 2 ? ['KeyQ'] : []));
        // mash: no steering, no thought
        if (n.mode === 'walk') { await page.keyboard.press(Math.floor(n.clock * 2) % 2 ? 'KeyF' : 'KeyE'); return hold('KeyW'); }
        return hold('Space', ...(Math.floor(n.clock * 2.5) % 2 ? ['KeyR'] : []));
      });
    }
  } catch (e) { if (e !== DONE) failures.push(String(e).split('\n')[0]); }
  const last = left ?? await read().catch(() => undefined);
  await page?.keyboard && Promise.all([...held].map((k) => page.keyboard.up(k))).catch(() => undefined);
  // The trials share a scene: only the course itself
  const step = { trial_rings: 2, trial_dive: 3, trial_thermal: 4, trial_catch: 5 }[leg], used = step ? trail.filter((x) => x.step === step) : trail;
  const sum = { act: 0, travel: 0, wait: 0 }, idle = [];
  let from, prev, mix;
  for (const x of used) {
    const dt = prev && x.t - prev.t < 1 ? Math.max(0, x.t - prev.t) : 0.1;
    sum[x.kind] += dt;
    if (x.kind === 'act') { if (from && prev.t - from.t > 12) idle.push({ steps: `${from.step}-${prev.step}`, seconds: prev.t - from.t, ...mix }); from = undefined; }
    else { if (!from) { from = x; mix = { travel: 0, wait: 0 }; } mix[x.kind] += dt; }
    prev = x;
  }
  if (from && prev.t - from.t > 12) idle.push({ steps: `${from.step}-${prev.step}`, seconds: prev.t - from.t, ...mix });
  const deeds = {};
  for (const x of used) if (x.what && x.kind === 'act') deeds[x.what] = (deeds[x.what] ?? 0) + 0.1;
  const out = { leg: name, how, won: !!left || last?.phase === 'over' || (step ? last?.part === 'won' || last?.step > step : false), at: last && { scene: last.scene, step: last.step, part: last.part }, played: last && begun !== undefined ? last.clock - begun : 0, sum, idle, deeds, failed, downs: downs + (trail.stormDowns ?? 0), hurt, notes: notes.slice(0, 6), failures, errors };
  all.push(out);
  const f = (v) => v.toFixed(0);
  console.log(`${name.padEnd(14)} ${how.padEnd(8)} ${out.won ? 'gets through' : 'STUCK       '} played ${f(out.played)} s | act ${f(sum.act)} travel ${f(sum.travel)} wait ${f(sum.wait)} | failed ${failed}, down ${out.downs}, least health ${hurt.toFixed(2)} | at ${out.at?.scene} ${out.at?.step} ${out.at?.part ?? ''}`);
  for (const i of idle) console.log(`               nothing to decide for ${f(i.seconds)} s in steps ${i.steps} (travel ${f(i.travel)}, wait ${f(i.wait)})`);
  if (Object.keys(deeds).length) console.log(`               acts: ${Object.entries(deeds).map(([k, v]) => `${k} ${f(v)}`).join(', ')}`);
  for (const n of [...out.notes, ...failures.map((x) => `NOT OK ${x}`), ...errors.map((x) => `ERROR ${x}`)]) console.log(`               ${n}`);
}
for (const how of args.how.split(',')) for (const leg of legs) await play(leg, how).catch((e) => console.log(`${leg} ${how} broke: ${String(e).split('\n')[0]}`));
if (args.out) mkdirSync(join(ROOT, args.out, '..'), { recursive: true });
if (args.out) writeFileSync(join(ROOT, args.out), JSON.stringify(all, null, 1));
await browser?.close();
await server.close();
