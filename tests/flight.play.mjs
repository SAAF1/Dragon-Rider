/**
 * Flies the real game with real keys, in legs, two at a time: climb, turn and pause; dive and skim the
 * sea; hit a cliff and fly on; take off in the other zones; fight the wild dragons of the crown. Fails on any console error, or if dragon or camera enter rock or water.
 *
 *   npx vite build && npm run fly [-- --leg cliff] [--out renders/flight]
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pretendMouse } from './mouse.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: { out: { type: 'string', default: 'renders/flight' }, leg: { type: 'string' }, dist: { type: 'string', default: 'dist' } } });
const out = join(ROOT, args.out);
mkdirSync(out, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
/** Back to the title screen from the pause. */
const leave = (page) => page.evaluate((text) => [...document.querySelectorAll('dialog button')].find((b) => b.textContent === text).click(), copy.ui.pause.quit);
const SMALL = { width: 192, height: 108 }; // there is no GPU in the build machine
const say = (s) => `height ${s.position.y.toFixed(0)}, speed ${s.airspeed.toFixed(0)}, pitch ${(s.pitch * 57.3).toFixed(0)}, bank ${(s.bank * 57.3).toFixed(0)}, heading ${(s.heading * 57.3).toFixed(0)}, load ${s.load.toFixed(1)}`;

const LEGS = {
  async basics({ page, start, hold, watch, read, check, picture }) {
    await hold('KeyW', 'Space');
    let s = await watch(4);
    check(s.position.y > start.position.y + 15, `climbs: ${say(s)}`);
    const before = s;
    await hold('KeyD', 'Space');
    s = await watch(3);
    check(s.heading < before.heading - 0.6 && s.bank > 0.7, `turns right: ${say(s)}`);
    await hold('KeyA');
    s = await watch(2.5);
    check(s.bank < -0.7, `banks left: ${say(s)}`);
    await picture('turn');
    await hold('KeyE');
    s = await watch(3);
    check(s.airspeed < 18, `flares: ${say(s)}`);
    await picture('flare');

    await hold();
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]');
    const paused = await read();
    await page.waitForTimeout(1000);
    check(paused.paused && (await read()).clock === paused.clock, 'pauses');
    await picture('pause');
    await page.keyboard.press('Escape');
    s = await watch(0.5);
    check(!s.paused && s.clock > paused.clock, 'flies on after the pause');
    await page.keyboard.press('KeyP');
    await page.waitForSelector('dialog[open]');
    await leave(page);
    await page.waitForSelector('main.title');
    check(!(await read()), 'returns to the title screen');
  },
  async sea({ hold, watch, check, picture }) {
    await hold('ShiftLeft', 'KeyS');
    let s = await watch(4);
    check(s.airspeed > 38 && s.pitch < -0.5, `dives: ${say(s)}`);
    await picture('dive');
    s = await watch(25, (n) => n.position.y < 7);
    check(s.position.y < 7, `reaches the sea: ${say(s)}`);
    await hold('KeyS');
    s = await watch(4);
    check(s.position.y < 9 && s.airspeed > 20, `skims the sea: ${say(s)}`);
    await picture('skim');
  },
  async cliff({ hold, watch, check, picture }) {
    const [x, z] = [-1680, 260]; // the middle of Skarhold's great spire
    let s = await watch(40, (n) => n.log.hits > 0, async (n) => {
      const off = Math.atan2(x - n.position.x, z - n.position.z) - n.heading;
      const turn = Math.atan2(Math.sin(off), Math.cos(off));
      await hold('Space', ...(turn > 0.08 ? ['KeyA'] : turn < -0.08 ? ['KeyD'] : []));
    });
    check(s.log.hits > 0, `hits a cliff at ${s.position.x.toFixed(0)}, ${s.position.z.toFixed(0)}: ${say(s)}`);
    await picture('cliff');
    const crash = s.position;
    await hold('Space');
    await watch(6);
    await hold('KeyW', 'Space');
    s = await watch(6);
    check(Math.hypot(s.position.x - crash.x, s.position.y - crash.y, s.position.z - crash.z) > 40 && s.airspeed > 10, `flies on after the crash: ${say(s)}`);
  },
  async fight({ hold, watch, check, picture }) {
    const chase = async (n) => {
      const goal = n.fight?.target ?? n.fight?.rivals.find((r) => r.vigour > 0);
      if (!goal) return hold();
      const [x, y, z] = [goal.x - n.position.x, goal.y - n.position.y, goal.z - n.position.z], away = Math.hypot(x, y, z);
      const off = Math.atan2(x, z) - n.heading, turn = Math.atan2(Math.sin(off), Math.cos(off)), climb = Math.atan2(y, Math.hypot(x, z)) - n.pitch;
      await hold(...(n.airspeed < 36 ? ['Space'] : []), ...(turn > 0.1 ? ['KeyA'] : turn < -0.1 ? ['KeyD'] : []), ...(climb > 0.12 ? ['KeyW'] : climb < -0.12 ? ['KeyS'] : []),
        ...(Math.abs(turn) < 0.5 && away < 200 && Math.floor(n.clock / 0.6) % 2 ? ['KeyR'] : []));
    };
    let s = await watch(60, (n) => n.fight?.rivals.some((r) => r.plan !== 'roam'), chase);
    check(s.fight?.rivals.length === 3 && s.fight.rivals.some((r) => r.plan !== 'roam'), `wild dragons come: ${JSON.stringify(s.fight?.rivals.map((r) => r.plan))}`);
    s = await watch(60, (n) => n.fight.rivals.some((r) => r.plan === 'warn' || r.plan === 'breathe'), chase);
    check(s.fight.rivals.some((r) => r.plan === 'warn' || r.plan === 'breathe'), 'one roars and breathes fire');
    await picture('fight');
    s = await watch(150, (n) => n.fight.rivals.some((r) => r.vigour <= 0), chase);
    check(s.fight.rivals.some((r) => r.vigour < 1), `Vael's fire strikes home: ${JSON.stringify(s.fight.rivals.map((r) => [r.plan, +r.vigour.toFixed(2)]))}, own strength ${s.fight.vigour.toFixed(2)}`);
    await picture('fight_later');
  },
  async zones({ page, press, hold, watch, check }) {
    for (const zone of ['altitude_academy', 'altitude_crown']) {
      await page.keyboard.press('KeyP');
      await leave(page);
      await page.waitForSelector('main.title');
      await press(copy.hud[zone]);
      await page.waitForTimeout(1000);
      await press(copy.ui.title_screen.cta_free_flight);
      await hold('Space');
      const s = await watch(4);
      check(s.airspeed > 25 && s.log.hits === 0, `takes off at ${zone}: ${say(s)}`);
      await hold();
    }
  },
};
const ZONE = { fight: 'altitude_crown', zones: 'altitude_arches', basics: 'altitude_cloudsea', sea: 'altitude_cloudsea', cliff: 'altitude_skarhold' };

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const problems = [];

async function fly(leg) {
  // Pages in one window hide each other, and a hidden page pauses the game
  const context = await browser.newContext({ viewport: SMALL });
  const page = await context.newPage();
  await pretendMouse(page);
  page.on('console', (m) => m.type() === 'error' && problems.push(`${leg}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${leg}: ${e}`));
  const worst = { body: 5, camera: 5, sea: 99, triangles: 0, drawCalls: 0, frames: 0 };
  const read = () => page.evaluate(() => window.__FLIGHT__?.());
  const check = (ok, what) => {
    console.log(`${ok ? 'ok     ' : 'FAILED '} ${leg}: ${what}`);
    if (!ok) problems.push(`${leg}: ${what}`);
  };
  const held = new Set();
  const hold = async (...keys) => {
    for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
  };
  /** Watch the flight until done says so, or for a number of seconds of game time. steer may change the keys. */
  const watch = async (seconds, done = () => false, steer) => {
    let s = await read();
    const from = s.clock;
    while (s.clock - from < seconds && !done(s)) {
      await steer?.(s);
      await page.waitForTimeout(30);
      s = await read();
      worst.body = Math.min(worst.body, s.clear);
      worst.camera = Math.min(worst.camera, s.camera.clear);
      worst.sea = Math.min(worst.sea, s.camera.sea);
      worst.triangles = Math.max(worst.triangles, s.triangles);
      worst.drawCalls = Math.max(worst.drawCalls, s.drawCalls);
    }
    return s;
  };
  const picture = async (name) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(out, `${name}.png`), timeout: 300_000 });
    await page.setViewportSize(SMALL);
  };
  const press = (label) => page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), label);
  try {
    await page.addInitScript(() => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })));
    await page.goto(`${server.resolvedUrls.local[0]}?probe=6&renderer=webgl`);
    await page.waitForSelector('main.title', { timeout: 120_000 });
    await press(copy.hud[ZONE[leg]]);
    await page.waitForTimeout(1000); // buildings are placed on the first drawn frame
    // The controls hint fades by the real clock, which runs far ahead of the game here
    const hint = await page.addStyleTag({ content: '.hint { animation: none; }' });
    await press(copy.ui.title_screen.cta_free_flight);
    await page.waitForFunction(() => window.__FLIGHT__?.(), null, { timeout: 60_000 });
    const start = await watch(1);
    check(start.airspeed > 15, `takes off: ${say(start)}`);
    if (leg === 'sea') {
      await picture('start');
      await hint.evaluate((node) => node.remove());
    }
    await LEGS[leg]({ page, start, hold, watch, read, check, picture, press });
    check(worst.body > 0, `dragon stays out of rock (closest ${worst.body.toFixed(2)} m from its middle)`);
    check(worst.camera > 1.5 && worst.sea > 1.5, `camera stays out of rock (closest ${worst.camera.toFixed(2)} m) and sea (${worst.sea.toFixed(2)} m)`);
    console.log(`        ${leg}: most drawn at once ${worst.triangles} triangles, ${worst.drawCalls} draw calls`);
  } catch (e) {
    problems.push(`${leg}: ${e}`);
  }
  await context.close();
}

// Two at a time: more of them starve each other without a GPU, and none gets to the title screen
const waiting = args.leg ? [args.leg] : Object.keys(LEGS);
await Promise.all([0, 1].map(async () => { for (let leg; (leg = waiting.shift());) await fly(leg); }));
await browser.close();
await server.close();
console.log(problems.length ? `\nflight test failed:\n${problems.join('\n')}` : '\nflight test passed');
process.exit(problems.length ? 1 : 0);
