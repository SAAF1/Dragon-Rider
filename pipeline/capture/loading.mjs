/**
 * How the game arrives: megabytes before the title and before the first scene, and how long the page stands still while the rest comes in behind
 * the title.
 *
 *   npx vite build && node pipeline/capture/loading.mjs [--dist dist] [--wait]
 *
 * Without --wait the player clicks at once, and has to wait for the first scene. With it, everything arrives behind the title. Megabytes are those of
 * the server. The times are those of this machine, and most of the long ones are its processor building shaders, which on a graphics card
 * happens outside the page.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { dist: { type: 'string', default: 'dist' }, wait: { type: 'boolean' } } });
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 192, height: 108 } });
page.on('pageerror', (e) => console.log(`ERROR ${e}`));
page.on('console', (m) => m.type() === 'error' && console.log(`ERROR ${m.text().slice(0, 300)}`));
await page.addInitScript(() => {
  performance.setResourceTimingBufferSize(2000);
  window.still = [];
  new PerformanceObserver((list) => { for (const { startTime, duration } of list.getEntries()) window.still.push([startTime, duration]); }).observe({ type: 'longtask', buffered: true });
  const look = new MutationObserver(() => { if (document.querySelector('main.title')) { window.titleAt ??= performance.now(); look.disconnect(); } });
  look.observe(document, { childList: true, subtree: true });
});
/** Megabytes that had arrived at a moment of the page's own clock. */
const megabytes = (at) => page.evaluate((t) => performance.getEntriesByType('resource').filter((r) => r.responseEnd <= t).reduce((sum, r) => sum + r.encodedBodySize, 0) / 1048576, at);
const now = () => page.evaluate(() => performance.now());
await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 200_000 });
await page.waitForFunction(() => !document.querySelector('.veil.closed'), null, { timeout: 200_000 });
await page.evaluate(() => { Object.assign(window.__PACE__, { steps: 0, turns: 1e9 }); }); // drawing takes most of a second here
const titleAt = await page.evaluate(() => window.titleAt);
console.log(`title      ${(titleAt / 1000).toFixed(1).padStart(5)} s ${(await megabytes(titleAt)).toFixed(1).padStart(6)} MB`);
if (args.wait) {
  let from = await now();
  for (const name of ['rock', 'village', 'cast', 'egg', 'lynx', 'hatchling', 'halvard', 'rider', 'wildlife', 'court']) {
    await page.waitForFunction((n) => window.__GAME__().supply.has([n]), name, { timeout: 200_000, polling: 50 });
    const at = await now();
    const still = await page.evaluate(([a, b]) => window.still.filter(([t]) => t >= a && t < b).map(([, d]) => Math.round(d)).sort((x, y) => y - x), [from, at]);
    console.log(`${name.padEnd(10)} ${(at / 1000).toFixed(1).padStart(5)} s ${(await megabytes(at)).toFixed(1).padStart(6)} MB, held up ${String(still.length).padStart(2)} times for more than 50 ms, at most ${still[0] ?? 0} ms`);
    from = at;
  }
}
await page.evaluate(() => document.querySelector('main.title .plate').click());
await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 200_000, polling: 100 });
const begun = await now();
console.log(`a1_hum     ${(begun / 1000).toFixed(1).padStart(5)} s ${(await megabytes(begun)).toFixed(1).padStart(6)} MB`);
await browser.close();
await server.close();
process.exit(0);
