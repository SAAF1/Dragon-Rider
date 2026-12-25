/**
 * Plays the real game by a script and takes pictures on the way, for looking at a scene or a fight instead of only testing it.
 *
 *   node pipeline/capture/direct.mjs script.mjs [--dist dist] [--out renders/direct] [--size 960x540] [--quality balanced] [--renderer webgpu]
 *
 * A script exports `from` (a scene of the story, or { zone: 'altitude_crown' } for free flight) and a default function that gets:
 *   read()                      how things stand: story or flight, as in the play tests
 *   play(seconds, done, steer)  play on until done(state), steer(state) may call hold(...keys)
 *   hold(...keys), page
 *   shot(name, look)            one still. look: the camera and what it looks at, in metres right, up and ahead of the player
 *   burst(name, look, n = 4)    n pictures 0.1 s apart on one sheet
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pretendMouse } from '../../tests/mouse.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { dist: { type: 'string', default: 'dist' }, out: { type: 'string', default: 'renders/direct' }, size: { type: 'string', default: '960x540' }, quality: { type: 'string', default: 'balanced' }, renderer: { type: 'string', default: 'webgl' } } });
const script = await import(pathToFileURL(resolve(positionals[0])).href);
const out = join(ROOT, args.out), [width, height] = args.size.split('x').map(Number), SMALL = { width: 192, height: 108 };
mkdirSync(out, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const WEBGPU = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(args.renderer === 'webgpu' ? WEBGPU : [])] });
const page = await browser.newPage({ viewport: SMALL });
await pretendMouse(page);
let failed = false;
page.on('console', (m) => { if (m.text().startsWith('near')) console.log(m.text()); if (m.type() === 'error') { failed = true; console.error(m.text()); } });
page.on('pageerror', (e) => { failed = true; console.error(String(e)); });
await page.addInitScript(([quality, scene, webgl]) => {
  const later = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4);
  // Wait for the software renderer on every frame
  window.requestAnimationFrame = (call) => later((t) => {
    call(t);
    // Asking a canvas for one kind of context keeps every other kind from it for good
    const gl = webgl && window.__PACE__ ? document.querySelector('canvas')?.getContext('webgl2') : undefined;
    gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  });
  localStorage.setItem('dragonsky.settings', JSON.stringify({ quality }));
  if (scene) localStorage.setItem('dragonsky.story', JSON.stringify({ scene }));
}, [args.quality, typeof script.from === 'string' ? script.from : '', args.renderer !== 'webgpu']);
const pace = (steps, turns, look) => page.evaluate((p) => Object.assign(window.__PACE__, p), { steps, turns, look });
const frames = (n) => page.evaluate(async (count) => { for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame); }, n);
const read = () => page.evaluate(() => window.__STORY__?.() ?? window.__FLIGHT__?.());
const press = (label) => page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), label);
const held = new Set();
const hold = async (...keys) => {
  for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
  for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
};
const step = (n) => page.evaluate((count) => { window.__ADVANCE__(count); return window.__STORY__?.() ?? window.__FLIGHT__?.(); }, n);
const play = async (seconds, done = () => false, steer) => {
  let s = await read();
  const from = s.clock;
  while (s && s.clock - from < seconds && !done(s)) { await steer?.(s); s = await step(2); }
  return s;
};
const big = async (look, settle) => { await page.setViewportSize({ width, height });
  // The game's own step puts the marks where they belong on the larger page
  await page.evaluate(() => { window.__ADVANCE__?.(1); });
  await pace(0, 1, look); await frames(settle); await pace(0, 1e9, look);
};
const small = async () => { await page.setViewportSize(SMALL); await pace(0, 1e9, null); };
const shot = async (name, look, settle = 4) => {
  await big(look, settle);
  await page.screenshot({ path: join(out, `${name}.png`), timeout: 60_000 });
  await small();
};
const burst = async (name, look, n = 4, steer) => {
  await big(look, 3);
  const files = [];
  for (let i = 0; i < n; i++) {
    if (i) for (let k = 0; k < 2; k++) { await steer?.(await read()); await step(1); await pace(0, 1, look); await frames(1); await pace(0, 1e9, look); }
    files.push(join(out, `${name}_${i}.png`));
    await page.screenshot({ path: files[i], timeout: 60_000 });
  }
  await small();
  const cols = 2, lay = files.map((_, i) => `${(i % cols) * 900}_${Math.floor(i / cols) * Math.round((900 * height) / width)}`).join('|');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}:v]scale=900:${Math.round((900 * height) / width)}[v${i}];`).join('')}${files.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${n}:layout=${lay}:fill=black`, '-frames:v', '1', join(out, `${name}.jpg`)]);
};
try {
  await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=${args.renderer}`);
  await page.waitForSelector('main.title', { timeout: 150_000 });
  await pace(0, 1);
  if (typeof script.from !== 'string') { await press(copy.hud[script.from.zone]); await frames(3); }
  await press(typeof script.from === 'string' ? copy.ui.title_screen.cta_continue : copy.ui.title_screen.cta_free_flight);
  await page.waitForFunction(() => window.__STORY__?.() ?? window.__FLIGHT__?.(), null, { timeout: 120_000, polling: 100 });
  if (typeof script.from !== 'string') await page.waitForFunction(() => window.__FLIGHT__().fight, null, { timeout: 120_000, polling: 100 });
  await page.addStyleTag({ content: '.hint { display: none !important; }' });
  await frames(2);
  await pace(0, 1e9);
  await script.default({ page, read, play, hold, shot, burst, step, out });
} catch (e) {
  failed = true;
  console.error(String(e));
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
