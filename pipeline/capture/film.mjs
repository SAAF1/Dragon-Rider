/**
 * Films the real game flying, one picture per step of game time, so motion can be judged on a machine without a GPU.
 *
 *   npx vite build && node pipeline/capture/film.mjs [--shot skim|fast|carve|turn|climb] [--seconds 3] [--fps 24] [--out renders/film] [--dist a copy of dist, to go on building meanwhile]
 *
 * Writes <out>/<shot>.mp4 and <shot>_strip.jpg, twelve pictures spread over the clip.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({
  options: {
    shot: { type: 'string', default: 'climb' }, seconds: { type: 'string', default: '3' }, fps: { type: 'string', default: '24' },
    out: { type: 'string', default: 'renders/film' }, width: { type: 'string', default: '768' }, quality: { type: 'string', default: 'performance' }, dist: { type: 'string', default: 'dist' },
  },
});
/** Keys held before filming, for a number of seconds or until the dragon is where the shot starts, then while filming. */
const SHOTS = {
  climb: { before: [[[], 1]], during: ['KeyW', 'Space'] },
  turn: { before: [[['KeyD'], 0.6]], during: ['KeyD', 'Space'] },
  carve: { before: [[['ShiftLeft', 'KeyS'], 30, 7], [['KeyS'], 1.5], [['KeyD'], 1.4]], during: ['KeyD'] },
  fast: { before: [[['ShiftLeft', 'KeyS'], 30, 9], [['ShiftLeft', 'KeyS'], 0.4], [['KeyS'], 0.9]], during: ['ShiftLeft'] },
  skim: { before: [[['ShiftLeft', 'KeyS'], 30, 7], [['KeyS'], 2.5]], during: ['KeyS', 'Space'] },
};
const shot = SHOTS[args.shot];
if (!shot) throw new Error(`no shot called ${args.shot}: choose ${Object.keys(SHOTS).join(', ')}`);
const width = Number(args.width), height = Math.round((width * 9) / 32) * 2, fps = Number(args.fps);
const out = join(ROOT, args.out), frames = join(out, `${args.shot}_frames`);
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const small = { width: 128, height: 72 };
const page = await browser.newPage({ viewport: small });
let failed = false;
page.on('console', (m) => { if (m.type() === 'error') { failed = true; console.error(m.text()); } });
page.on('pageerror', (e) => { failed = true; console.error(e); });
await page.addInitScript((quality) => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality })), args.quality);
await page.goto(`${server.resolvedUrls.local[0]}?film&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 120_000 });
await page.addStyleTag({ content: '.hint, .hud { display: none !important; }' });
const step = (dt, times = 1) => page.evaluate(async ([d, n]) => { for (let i = 0; i < n; i++) await window.__STEP__(d); return window.__FLIGHT__?.(); }, [dt, times]);
await step(0.05, 2);
await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_free_flight);
const hold = async (from, to) => {
  for (const key of from) if (!to.includes(key)) await page.keyboard.up(key);
  for (const key of to) if (!from.includes(key)) await page.keyboard.down(key);
};
let held = [], state = await step(0.05, 4);
for (let i = 0; !state && i < 200; i++) { await page.waitForTimeout(500); state = await step(0.05, 1); } // the dragon may still be loading
for (const [keys, seconds, below] of shot.before) {
  await hold(held, held = keys);
  for (let t = 0; t < seconds && !(below && state.position.y < below); t += 0.2) state = await step(0.05, 4);
}
await hold(held, shot.during);
await page.setViewportSize({ width, height });
await step(1 / fps, 6); // the clouds and shadows settle at the new size
const count = Math.round(Number(args.seconds) * fps);
for (let i = 0; i < count; i++) {
  state = await step(1 / fps);
  await page.screenshot({ path: join(frames, `${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92, timeout: 180_000 });
}
await browser.close();
await server.close();
const ffmpeg = (...rest) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', `${fps}`, '-i', join(frames, '%04d.jpg'), ...rest]);
ffmpeg('-pix_fmt', 'yuv420p', '-crf', '18', join(out, `${args.shot}.mp4`));
ffmpeg('-vf', `select='not(mod(n,${Math.max(1, Math.floor(count / 12))}))',scale=640:-2,tile=3x4`, '-frames:v', '1', '-fps_mode', 'passthrough', join(out, `${args.shot}_strip.jpg`));
console.log(`${args.shot}: ${count} pictures, ended at height ${state.position.y.toFixed(0)}, ${state.airspeed.toFixed(0)} m/s`);
process.exit(failed ? 1 : 0);
