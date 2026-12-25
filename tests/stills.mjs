/**
 * Pictures of a scene of the story while it plays by itself, to look at.
 *
 *   npx vite build && node tests/stills.mjs --scene a3_ascent [--step 1] --at 2,4,6.5 [--size 1280x720] [--quality balanced] [--out renders/stills] [--dist dist]
 *
 * --at: seconds of game time after the scene, or that step of it, began. --look "right,up,ahead,right,up,ahead" puts the camera beside whoever is played.
 * --cost lists what the triangles of each picture were spent on.
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { follow } from './pilot.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: {
  scene: { type: 'string' }, step: { type: 'string' }, at: { type: 'string' }, size: { type: 'string', default: '1280x720' }, quality: { type: 'string', default: 'balanced' },
  out: { type: 'string', default: 'renders/stills' }, dist: { type: 'string', default: 'dist' }, look: { type: 'string' }, renderer: { type: 'string', default: 'webgl' }, frames: { type: 'string', default: '5' }, hud: { type: 'boolean', default: true }, cost: { type: 'boolean', default: false }, progress: { type: 'string', default: '{}' },
} });
const out = join(ROOT, args.out), [width, height] = args.size.split('x').map(Number), copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const WEBGPU = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(args.renderer === 'webgpu' ? WEBGPU : [])] });
const page = await browser.newPage({ viewport: { width: 128, height: 72 } });
let failed = false;
page.on('console', (m) => { if (m.type() === 'error') { failed = true; console.error(m.text()); } });
page.on('pageerror', (e) => { failed = true; console.error(e); });
await page.addInitScript(([scene, quality, progress]) => {
  localStorage.setItem('dragonsky.settings', JSON.stringify({ quality }));
  localStorage.setItem('dragonsky.story', JSON.stringify({ ...JSON.parse(progress), scene }));
}, [args.scene, args.quality, args.progress]);
await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=${args.renderer}`);
await page.waitForSelector('main.title', { timeout: 150_000 });
const pace = (steps, turns) => page.evaluate(([s, t]) => Object.assign(window.__PACE__, { steps: s, turns: t }), [steps, turns]);
await page.waitForTimeout(600); // buildings are placed on the first drawn frame
await pace(0, 1e9);
await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_continue);
await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 120_000, polling: 200 });
/**
 * Draw some frames of the frozen world, and wait for each before the next is asked for: while the software renderer builds its shaders, frames that
 * nobody waits for pile up, and with them gigabytes.
 */
const draw = (n) => page.evaluate(async (count) => {
  const gl = document.querySelector('canvas').getContext('webgl2');
  for (let i = 0; i < count; i++) {
    window.__PACE__.turns = 1;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    window.__PACE__.turns = 1e9;
    if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
}, n);
if (args.look) await page.evaluate((look) => { window.__PACE__.look = look; }, args.look.split(',').map(Number));
let s = await page.evaluate(() => window.__ADVANCE__(1));
if (args.step) {
  while (s.phase !== 'playing') s = await page.evaluate(() => window.__ADVANCE__(1));
  await page.evaluate((n) => window.__JUMP__(n), Number(args.step));
  while (s.step !== Number(args.step)) s = await page.evaluate(() => window.__ADVANCE__(1));
}
const began = s.clock, held = new Set();
for (const moment of args.at.split(',').map(Number)) {
  while (s && s.clock - began < moment - 0.01) {
    const keys = follow(s);
    for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
    s = await page.evaluate(() => window.__ADVANCE__(1));
  }
  if (!s) break;
  await page.setViewportSize({ width, height });
  await pace(0, 1);
  await draw(Number(args.frames));
  await pace(0, 1e9);
  await page.screenshot({ path: join(out, `${args.scene}_${moment}.png`), timeout: 240_000 });
  await page.setViewportSize({ width: 128, height: 72 });
  const drawn = await page.evaluate(() => window.__STORY__());
  console.log(`${moment} s: ${s.scene} step ${s.step} ${s.phase}, at ${Object.values(s.at).map((v) => v.toFixed(0))}${s.flight ? `, ${s.flight.speed.toFixed(0)} m/s` : ''}${s.failures ? `, ${s.failures} failures` : ''}, ${drawn.triangles} triangles, ${drawn.drawCalls} draws`);
  if (args.cost) for (const { triangles, layers, name } of (await page.evaluate(() => window.__COST__())).slice(0, 32)) console.log(`  ${String(Math.round(triangles)).padStart(7)} ${['', 'seen', 'far shadow', 'seen, far shadow', 'near shadow', 'seen, near shadow'][layers] ?? layers} ${name}`);
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
