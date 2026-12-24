/**
 * Starts the real game with sound on, muted, and blocked in three ways. Fails on any console error, if sound files load
 * before the first key or click, or if what should sound stays silent.
 *
 *   npx vite build && npm run hear [-- --leg on]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: { leg: { type: 'string' } } });
const copy = JSON.parse(readFileSync(new URL('../content/copy.json', import.meta.url), 'utf8'));
/** Back to the title screen from the pause. */
const leave = (page) => page.evaluate((text) => [...document.querySelectorAll('dialog button')].find((b) => b.textContent === text).click(), copy.ui.pause.quit);
const server = await preview({ root: ROOT, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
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
async function quiet({ page, check, hear }, state) {
  await page.mouse.click(5, 5);
  await fly(page);
  await page.waitForTimeout(3000);
  const s = await hear();
  check(s.state === state, `flies without sound: ${JSON.stringify(s)}`);
}
const SETUP = {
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
    for (const end = Date.now() + 25_000; Date.now() < end;) if (done(s = await hear())) break; else await page.waitForTimeout(100);
    return s;
  };
  try {
    await page.addInitScript(() => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })));
    await page.addInitScript(SETUP[leg]);
    if (leg === 'broken') await page.route('**/*.ogg', (r) => r.fulfill({ body: 'not a sound', contentType: 'audio/ogg' }));
    await page.goto(`${server.resolvedUrls.local[0]}?probe&renderer=webgl`);
    await page.waitForSelector('main.title', { timeout: 120_000 });
    await page.waitForTimeout(500);
    await LEGS[leg]({ page, check, until, hear, files });
  } catch (e) {
    problems.push(`${leg}: ${e}`);
  }
  await context.close();
}

await Promise.all((args.leg ? args.leg.split(',') : Object.keys(LEGS)).map(run));
await browser.close();
await server.close();
console.log(problems.length ? `\nsound test failed:\n${problems.join('\n')}` : '\nsound test passed');
process.exit(problems.length ? 1 : 0);
