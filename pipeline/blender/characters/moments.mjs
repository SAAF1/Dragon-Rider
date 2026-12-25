/**
 * Kael in the middle of play, as the player sees it: goes to a step of a scene, holds keys, and keeps a few pictures in a row.
 *
 *   node pipeline/blender/characters/moments.mjs a1_hum:0:KeyW:1.2,1.5,1.8 a1_hum:0:KeyW+ShiftLeft:1,1.2,1.4/KeyS:0.1,0.2 [--dist dist] [--out name] [--zoom 2]
 *
 * A moment is scene:step:keys:seconds after them. More keys may follow after a slash, with seconds from there. "-" holds nothing.
 * Moments of one scene share one start of the game. --zoom: cut out the middle and enlarge it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pretendMouse } from '../../../tests/mouse.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const flag = (name, plain) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? plain : process.argv.splice(i, 2)[1]; };
const dist = flag('dist', 'dist'), name = flag('out', 'moments'), zoom = Number(flag('zoom', '1')), FPS = 60, SIZE = { width: 800, height: 450 };
const moments = process.argv.slice(2).map((text) => {
  const [scene, step, ...rest] = text.split(':');
  return { text, scene, step: Number(step), parts: rest.join(':').split('/').map((p) => { const [keys, times] = p.split(':'); return { keys: keys === '-' ? [] : keys.split('+'), times: times.split(',').map(Number) }; }) };
});
const start = JSON.parse(readFileSync(`${ROOT}content/copy.json`, 'utf8')).ui.title_screen.cta_continue;
const server = await preview({ root: ROOT, build: { outDir: dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
let count = 0;
mkdirSync(`${ROOT}renders/moments`, { recursive: true });
for (const scene of new Set(moments.map((m) => m.scene))) {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 128, height: 72 } });
  await pretendMouse(page);
  page.on('pageerror', (e) => console.error(String(e)));
  await page.addInitScript((s) => { localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })); localStorage.setItem('dragonsky.story', JSON.stringify({ scene: s })); }, scene);
  await page.goto(`${server.resolvedUrls.local[0]}?film&probe=0&renderer=webgl`);
  await page.waitForSelector('main.title', { timeout: 150_000 });
  /** Draw one picture and wait for it. */
  const draw = (dt) => page.evaluate(async (d) => {
    await window.__STEP__(d);
    const gl = document.querySelector('canvas').getContext('webgl2');
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }, dt);
  await draw(0.05);
  await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), start);
  await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 240_000, polling: 200 });
  await page.evaluate(() => window.__ADVANCE__(40));
  for (const { step, parts, text } of moments.filter((m) => m.scene === scene)) {
    await page.evaluate((n) => window.__JUMP__(n), step);
    await page.evaluate(() => window.__ADVANCE__(10));
    for (const { keys, times } of parts) {
      for (const k of keys) await page.keyboard.down(k);
      let clock = 0;
      for (const to of times) {
        for (; clock < to - 1e-6; clock += 1 / FPS) await page.evaluate((d) => window.__ADVANCE__(1, d), 1 / FPS);
        await page.setViewportSize(SIZE);
        for (let i = 0; i < 3; i++) await draw(1e-4);
        const w = SIZE.width / zoom, h = SIZE.height / zoom;
        const shot = await page.screenshot({ timeout: 120_000, type: 'jpeg', quality: 92, clip: { x: (SIZE.width - w) / 2, y: (SIZE.height - h) / 2, width: w, height: h } });
        writeFileSync(`${ROOT}renders/moments/${name}_${String(count++).padStart(2, '0')}.jpg`, shot);
        await page.setViewportSize({ width: 128, height: 72 });
      }
      for (const k of keys) await page.keyboard.up(k);
    }
    console.log(text, JSON.stringify(await page.evaluate(() => { const s = window.__STORY__(); return { step: s.step, mode: s.mode, still: s.still, at: s.at }; })));
  }
  await browser.close();
}
await server.close();
process.exit(0);
