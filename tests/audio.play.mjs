/**
 * Starts the real game with sound on, muted, and blocked in three ways, and opens every scene of the first three acts, one leg per act.
 * Fails on any console error, if sound files load before the first key or click, or if what should sound stays silent.
 * What is heard while a scene is played through is checked by `npm run story`; see heard.mjs.
 *
 *   npx vite build && npm run hear [-- --leg on]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pretendMouse } from './mouse.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: { leg: { type: 'string' } } });
const copy = JSON.parse(readFileSync(new URL('../content/copy.json', import.meta.url), 'utf8'));
/** Back to the title screen from the pause. */
const leave = (page) => page.evaluate((text) => [...document.querySelectorAll('dialog button')].find((b) => b.textContent === text).click(), copy.ui.pause.quit);
const server = await preview({ root: ROOT, build: { outDir: process.env.DIST ?? 'dist' }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const problems = [];

const LEGS = {
  async on({ page, check, until, hear, files }) {
    check((await hear()).state === 'none' && files.length === 0, 'nothing is loaded before the first click');
    await page.mouse.click(5, 5);
    let s = await until((r) => r.music === 'title' && r.level > 0.004);
    check(s.music === 'title' && s.level > 0.004, `title music: ${JSON.stringify(s)}`);
    await fly(page);
    s = await until((r) => r.music === 'calm_flight' && r.wind > 0.03);
    check(s.music === 'calm_flight' && s.wind > 0.03, `flight: ${JSON.stringify(s)}`);
    await page.keyboard.down('Space');
    s = await until((r) => r.voices > 0);
    check(s.voices > 0, `wingbeats: ${JSON.stringify(s)}`);
    await page.keyboard.up('Space');
    await page.keyboard.press('KeyP');
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(1500);
    s = await hear();
    check(s.voices === 0 && s.music === 'calm_flight', `pause: ${JSON.stringify(s)}`);
    await leave(page);
    await page.waitForSelector('main.title');
    s = await until((r) => r.music === 'title');
    check(s.music === 'title', `back to the title: ${JSON.stringify(s)}`);
  },
  async act1(leg) { await scenes(leg, { a1_hum: ['calm_flight', 'open|cliffs', 'murmur'], a1_nest: ['grotto', 'arch'], a1_defend: ['tension', 'arch', 'torch_burn', 'lynx_growl'], a1_hatch: ['grotto', 'grotto', 'glade'] }); },
  async act2(leg) {
    await scenes(leg, { a2_tithe: ['village_night', 'cliffs', 'murmur'], a2_first_catch: ['calm_flight', 'cliffs'], a2_growing: ['grotto', 'grotto', 'glade'], a2_lanterns: ['tension', 'cliffs'],
      a2_first_flight: ['grotto', 'grotto', 'glade'], a2_raid: ['fight', 'open|cliffs', 'wing_beat'], a2_horn: ['village_night', 'open', 'wing_beat'] });
  },
  async act3(leg) {
    await scenes(leg, { a3_ascent: ['calm_flight', 'open', 'wing_beat'], a3_welcome: ['academy', 'court', 'murmur'], a3_trials: ['academy', 'court', 'murmur'], a3_armory: ['academy', 'court', 'murmur'], a3_spar: ['academy', 'open'], a3_awakening: ['last_fight', 'open', 'rain', 'thunder|thunder_far'] });
  },
  async muted({ page, check, hear, files }) {
    await page.mouse.click(5, 5);
    await fly(page);
    await page.waitForTimeout(4000);
    const s = await hear();
    check(s.state === 'running' && s.level < 1e-5 && !files.some((f) => /calm_flight|title/.test(f)), `silent, and no music fetched: ${JSON.stringify(s)}`);
  },
  async missing(leg) { await quiet(leg, 'none'); },
  async refused(leg) { await quiet(leg, 'none'); },
  async broken({ page, check, hear }) {
    await page.mouse.click(5, 5);
    await fly(page);
    await page.waitForTimeout(3000);
    const s = await hear();
    check(s.state === 'running' && s.loaded === 0, `files that will not decode: ${JSON.stringify(s)}`);
  },
};
/** Opens scenes one after another and listens for a few seconds. What each must bring: its music, the space it is in, and sounds. */
async function scenes({ page, check, hear }, wanted) {
  await page.mouse.click(5, 5);
  for (const [scene, [music, space, ...sounds]] of Object.entries(wanted)) {
    const before = await page.evaluate(() => window.__AUDIO__().heard);
    await page.evaluate((id) => window.__TELL__(id), scene);
    // Play on without drawing: the software renderer freezes the page for minutes otherwise, and hoards gigabytes. A few pictures come first, as everything is placed on them
    await page.evaluate(async () => {
      Object.assign(window.__PACE__, { steps: 0, turns: 1 });
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      window.__PACE__.turns = 1e9;
    });
    const heard = (r, name) => name.split('|').some((n) => (r.heard[n] ?? 0) > (before[n] ?? 0));
    const good = (r) => r.music === music && space.split('|').includes(r.space) && r.level > 0.0015 && r.held < 250 && sounds.every((n) => heard(r, n));
    // At the speed of the clock, for so many seconds of the game
    let r;
    for (let i = 0; i < 300 && !good(r = await hear()); i++) {
      await page.evaluate(() => void window.__ADVANCE__(2));
      await page.waitForTimeout(90);
    }
    check(good(r), `${scene}: ${r.music} in ${r.space}, level ${r.level.toFixed(4)}, ${r.held} MB, ${good(r) ? sounds.join(' ') : `not heard: ${sounds.filter((n) => !heard(r, n)).join(' ') || 'nothing else missing'}`}`);
  }
}
async function quiet({ page, check, hear }, state) {
  await page.mouse.click(5, 5);
  await fly(page);
  await page.waitForTimeout(3000);
  const s = await hear();
  check(s.state === state, `flies without sound: ${JSON.stringify(s)}`);
}
const SETUP = {
  act1: () => {}, act2: () => {}, act3: () => {},
  on: () => {},
  muted: () => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance', volumes: { music: 0, effects: 0, ambience: 0 } })),
  missing: () => { delete window.AudioContext; },
  refused: () => { window.AudioContext = class { constructor() { throw new DOMException('no device', 'NotSupportedError'); } }; },
  broken: () => {},
};
const fly = async (page) => {
  await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_free_flight);
  await page.waitForFunction(() => window.__FLIGHT__?.(), null, { timeout: 60_000 });
};

async function run(leg) {
  const context = await browser.newContext({ viewport: { width: 192, height: 108 } });
  const page = await context.newPage();
  await pretendMouse(page);
  const files = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(`${leg}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${leg}: ${e}`));
  page.on('request', (r) => r.url().includes('.ogg') && files.push(r.url()));
  const check = (ok, what) => {
    console.log(`${ok ? 'ok     ' : 'FAILED '} ${leg}: ${what}`);
    if (!ok) problems.push(`${leg}: ${what}`);
  };
  const hear = () => page.evaluate(() => window.__AUDIO__());
  const until = async (done) => {
    let s;
    for (const end = Date.now() + 60_000; Date.now() < end;) if (done(s = await hear())) break; else await page.waitForTimeout(100);
    return s;
  };
  try {
    await page.addInitScript(() => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })));
    await page.addInitScript(SETUP[leg]);
    // The software renderer falls behind without a word and hoards what it still has to draw, gigabytes of it. Wait for it on every frame
    await page.addInitScript(() => {
      const later = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4);
      window.requestAnimationFrame = (call) => later((t) => {
        call(t);
        const gl = window.__STORY__ && document.querySelector('canvas')?.getContext('webgl2');
        gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      });
    });
    if (leg === 'broken') await page.route('**/*.ogg', (r) => r.fulfill({ body: 'not a sound', contentType: 'audio/ogg' }));
    page.setDefaultTimeout(150_000);
    await page.goto(`${server.resolvedUrls.local[0]}?probe&renderer=webgl`);
    await page.waitForSelector('main.title', { timeout: 120_000 });
    await page.waitForTimeout(500);
    await LEGS[leg]({ page, check, until, hear, files });
  } catch (e) {
    // Loading a scene can take 8 GB without a graphics card, with sound or without: look for "out of memory" in dmesg
    problems.push(`${leg}: ${/crashed/.test(e) ? 'the page crashed, which here has meant that the machine ran out of memory. ' : ''}${e}`);
  }
  await context.close();
}

// One at a time: a page with the whole world in it takes 3 to 6 GB without a graphics card, and this machine has room for one
const waiting = args.leg ? args.leg.split(',') : Object.keys(LEGS);
await Promise.all([0].map(async () => { for (let leg; (leg = waiting.shift());) await run(leg); }));
await browser.close();
await server.close();
console.log(problems.length ? `\nsound test failed:\n${problems.join('\n')}` : '\nsound test passed');
process.exit(problems.length ? 1 : 0);
