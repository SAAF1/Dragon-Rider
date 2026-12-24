/**
 * How long does the view wait for the mouse? Flies freely, turns the mouse once, and prints how far the view and the dragon have turned after each picture.
 *
 *   node pipeline/capture/mouse.mjs [--dist dist]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { dist: { type: 'string', default: 'dist' } } });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 160, height: 90 } });
page.on('pageerror', (e) => console.error(e));
await page.addInitScript(() => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })));
await page.goto(`${server.resolvedUrls.local[0]}?film&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 150_000 });
const step = (dt, n = 1) => page.evaluate(async ([d, times]) => { for (let i = 0; i < times; i++) await window.__STEP__(d); return window.__FLIGHT__?.(); }, [dt, n]);
await step(0.05, 2);
await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_free_flight);
await step(0.05, 4);
await page.mouse.click(80, 45);
await step(0.05, 40);
console.log('pointer locked:', await page.evaluate(() => !!document.pointerLockElement));
/** The way from the camera to the dragon is the way the view looks. */
const view = (s) => Math.atan2(s.position.x - s.camera.x, s.position.z - s.camera.z), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), deg = (a) => (wrap(a) * 57.3).toFixed(1);
const start = await step(1 / 60);
await page.evaluate(() => document.querySelector('canvas').dispatchEvent(new MouseEvent('mousemove', { movementX: 200, movementY: 0, bubbles: true })));
for (let i = 1; i <= 150; i++) {
  const s = await step(1 / 60);
  if ([1, 2, 3, 6, 12, 30, 60, 90, 120, 150].includes(i)) console.log(`${String(Math.round(i * 16.7)).padStart(5)} ms: the view has turned ${deg(view(start) - view(s))} degrees, the dragon ${deg(start.heading - s.heading)}`);
}
await browser.close();
await server.close();
