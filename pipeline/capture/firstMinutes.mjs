/**
 * The first minutes of somebody who has never seen the game: an empty save, the production build, no test switches. Writes down when the first
 * picture comes, when the title takes orders, when the first scene can be played, whether the browser has handed over the mouse, every word and
 * key on screen, and what had to be downloaded by then.
 *
 *   npx vite build && node pipeline/capture/firstMinutes.mjs [--dist dist] [--seconds 40] [--size 320x180]
 *   ... --game 60     the first scene for 60 seconds of game time, whatever the machine: what a player who only waits gets to read, and when
 *
 * Without a GPU the times of drawing mean little: compare runs with each other, and look at the megabytes and at the order of things.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { dist: { type: 'string', default: 'dist' }, seconds: { type: 'string', default: '40' }, size: { type: 'string', default: '320x180' }, game: { type: 'string' } } });
const [width, height] = args.size.split('x').map(Number);
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width, height } });
page.on('pageerror', (e) => console.log(`ERROR ${e}`));
let bytes = 0, files = 0;
const cdp = await page.context().newCDPSession(page);
await cdp.send('Network.enable');
cdp.on('Network.loadingFinished', ({ encodedDataLength }) => { bytes += encodedDataLength; files++; });
const from = Date.now(), at = () => ((Date.now() - from) / 1000).toFixed(1).padStart(6);
const note = (what) => console.log(`${at()} s  ${(bytes / 1048576).toFixed(0).padStart(4)} MB ${String(files).padStart(4)} files  ${what}`);

await page.addInitScript(() => {
  window.asked = [];
  const ask = Element.prototype.requestPointerLock;
  Element.prototype.requestPointerLock = function (...a) {
    const one = { at: performance.now(), active: navigator.userActivation.isActive };
    window.asked.push(one);
    const given = ask.apply(this, a);
    Promise.resolve(given).then(() => { one.given = true; }, (e) => { one.given = String(e.name); });
    return given;
  };
  /** Words and keys that can be seen now. */
  window.onScreen = () => ['.veil p', '.card', '.mission', '.speech', '.prompt', '.notice', '.lesson'].flatMap((query) => [...document.querySelectorAll(query)].filter((n) => {
    for (let up = n; up; up = up.parentElement) { const s = getComputedStyle(up); if (Number(s.opacity) < 0.3 || s.visibility === 'hidden' || s.display === 'none') return false; }
    return n.textContent.trim();
  }).map((n) => `${query.split(' ')[0].slice(1)}: ${n.textContent.trim()}`)).join('  |  ');
});
await page.goto(`${server.resolvedUrls.local[0]}${args.game ? '?probe=1&renderer=webgl' : ''}`, { waitUntil: 'commit' });
await page.waitForFunction(() => window.onScreen(), null, { timeout: 60_000 });
note(`first picture: ${await page.evaluate(() => window.onScreen())}`);
await page.waitForSelector('main.title', { timeout: 200_000 });
await page.waitForFunction(() => !document.querySelector('.veil.closed'), null, { timeout: 200_000 });
note('the title takes orders');
await page.waitForTimeout(1500);
if (args.game) {
  await page.evaluate(() => { Object.assign(window.__PACE__, { steps: 0, turns: 1e9 }); document.querySelector('main.title .plate').click(); });
  await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 200_000, polling: 200 });
  // What is meant to be seen, without waiting for the fades, which run by the real clock
  const lines = await page.evaluate((seconds) => {
    const out = [];
    let last = '', from;
    for (let i = 0; i < seconds * 20; i++) {
      const s = window.__ADVANCE__(1);
      from ??= s.clock;
      const now = ['.card', '.mission', '.speech', '.prompt', '.lesson'].flatMap((query) => [...document.querySelectorAll(`.story ${query}`)].filter((n) => n.style.opacity === '1' && n.textContent.trim()).map((n) => `${query.slice(1)}${n.classList.contains('wordless') ? ' (keys only)' : ''}: ${n.innerText?.replace(/\s+/g, ' ').trim()}`)).join('  |  ');
      if (now !== last) out.push(`${(s.clock - from).toFixed(1).padStart(5)} s  ${now || '(nothing)'}`);
      last = now;
    }
    return out;
  }, Number(args.game));
  console.log(lines.join('\n'));
  await browser.close();
  await server.close();
  process.exit(0);
}
const box = await page.locator('main.title .plate').first().boundingBox();
note(`clicks "${await page.locator('main.title .plate').first().textContent()}"`);
await page.mouse.click(box.x + 5, box.y + box.height / 2);
await page.waitForSelector('.story', { state: 'attached', timeout: 300_000 });
note('the first scene has begun');
let last = '', walked = false;
const until = Date.now() + Number(args.seconds) * 1000;
while (Date.now() < until) {
  const [text, locked, asked] = await page.evaluate(() => [window.onScreen(), !!document.pointerLockElement, window.asked]);
  if (text !== last) note(`${locked ? 'mouse held' : 'NO MOUSE  '}  ${text || '(nothing)'}`);
  last = text;
  if (!walked && asked.length) { walked = true; console.log(`          asked for the mouse: ${JSON.stringify(asked)}`); }
  await page.waitForTimeout(150);
}
console.log(`          asked for the mouse: ${JSON.stringify(await page.evaluate(() => window.asked))}`);
await browser.close();
await server.close();
process.exit(0);
