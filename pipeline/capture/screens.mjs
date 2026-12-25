/**
 * Pictures of the interface in the running game, for judging it next to plates 23 to 25.
 *
 *   npx vite build && node pipeline/capture/screens.mjs [--only title,pause] [--size 1280x720,2560x1440] [--dist dist] [--out renders/screens] [--bare]
 *
 * --bare leaves the interface out: backdrops for pipeline/capture/uiLab.mjs. Without a GPU a picture takes some seconds at 1280x720 and up
 * to a minute at 2560x1440.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pretendMouse } from '../../tests/mouse.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { only: { type: 'string' }, size: { type: 'string', default: '1280x720' }, dist: { type: 'string', default: 'dist' }, out: { type: 'string', default: 'renders/screens' }, bare: { type: 'boolean', default: false } } });
const out = join(ROOT, args.out);
mkdirSync(out, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8')), { title_screen: words } = copy.ui;
const press = (page, text) => page.evaluate((label) => [...document.querySelectorAll('button')].find((b) => b.textContent === label).click(), text);
const roost = (what) => async (page) => page.evaluate((view) => { const r = window.__ROOST__; if (['saddle', 'fin', 'winch'].includes(view)) r.wear({ [view]: true }); r.look(view, true); window.__ADVANCE__(1); }, what);
const story = (seconds) => async (page) => {
  await press(page, words.cta_continue);
  await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 120_000, polling: 200 });
  await page.evaluate((n) => window.__ADVANCE__(n), Math.round(seconds * 20));
};
const fly = (seconds, zone) => async (page) => {
  if (zone) await press(page, copy.hud[zone]);
  await press(page, words.cta_free_flight);
  await page.waitForFunction(() => window.__FLIGHT__?.(), null, { timeout: 60_000 });
  await page.evaluate((n) => window.__ADVANCE__(n), Math.round(seconds * 20));
};
/** save: the scene in the save file. go: what to do on the title screen before the picture. */
const SCREENS = {
  title: {}, title_going: { save: 'a2_first_flight' }, roost: { save: 'a2_raid', go: roost('roost') }, saddle: { go: roost('saddle') }, fin: { go: roost('fin') }, winch: { go: roost('winch') },
  settings: { go: (page) => press(page, words.cta_settings) }, credits: { go: (page) => press(page, copy.ui.credits.title) },
  stable: { save: 'a2_raid', go: async (page) => { await press(page, copy.ui.roost.sanctuary_title); await page.evaluate(() => window.__ADVANCE__(60)); } },
  sky: { go: fly(4, 'altitude_cloudsea') }, arches: { go: fly(3) }, crown: { go: fly(5, 'altitude_crown') },
  pause: { go: async (page) => { await fly(4, 'altitude_cloudsea')(page); await page.keyboard.press('KeyP'); await page.waitForSelector('dialog[open]'); } },
  deck: { save: 'a1_hum', go: story(7) }, cave: { save: 'a1_hatch', go: story(9) }, lynx: { save: 'a1_defend', go: story(8) }, raid: { save: 'a2_raid', go: story(14) }, dusk: { save: 'a2_first_flight', go: story(9) },
};

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;
const waiting = args.only ? args.only.split(',') : Object.keys(SCREENS);
await Promise.all([0, 1].map(async () => {
  for (let name; (name = waiting.shift());) {
    const { save, go } = SCREENS[name], page = await (await browser.newContext({ viewport: { width: 192, height: 108 } })).newPage();
    await pretendMouse(page);
    page.on('console', (m) => m.type() === 'error' && (failed = true, console.error(name, m.text())));
    page.on('pageerror', (e) => { failed = true; console.error(name, String(e)); });
    try {
      await page.addInitScript((scene) => {
        localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' }));
        if (scene) localStorage.setItem('dragonsky.story', JSON.stringify({ scene }));
      }, save);
      await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=webgl`);
      await page.waitForSelector('main.title', { timeout: 200_000 });
      await page.waitForFunction(() => !document.querySelector('.veil.closed'), null, { timeout: 200_000 });
      const pace = (steps, turns) => page.evaluate((p) => Object.assign(window.__PACE__, p), { steps, turns });
      await pace(0, 1e9);
      await go?.(page);
      if (args.bare) await page.addStyleTag({ content: '#ui, .veil { display: none !important; }' });
      for (const size of args.size.split(',')) {
        const [width, height] = size.split('x').map(Number);
        await page.setViewportSize({ width, height });
        if (go) await page.evaluate(() => window.__ADVANCE__(1)); // places the marks for the new size
        await pace(0, 1);
        await page.evaluate(async () => {
          const gl = document.querySelector('canvas').getContext('webgl2');
          for (let i = 0; i < 5; i++) { await new Promise(requestAnimationFrame); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
        });
        await pace(0, 1e9);
        await page.waitForTimeout(700); // fades run by the real clock
        await page.screenshot({ path: join(out, `${name}_${size}.png`), timeout: 120_000 });
        console.log(`ok       ${name} ${size}`);
      }
    } catch (e) {
      failed = true;
      console.error(`FAILED   ${name}: ${String(e).split('\n')[0]}`);
    }
    await page.context().close();
  }
}));
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
