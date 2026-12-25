/**
 * Plays from scene to scene and back, and fails when the page or the graphics card keeps more each time round. What a scene needs may stay once it has been
 * fetched, so the first round only fills the house; from then on nothing may grow.
 *
 *   npx vite build && node tests/memory.play.mjs [--scenes a1_defend,a2_raid] [--rounds 3] [--who]
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { memoryOf } from './memory.mjs';
import { pretendMouse } from './mouse.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: {
  dist: { type: 'string', default: 'dist' }, scenes: { type: 'string', default: 'a1_defend,a2_raid,a3_spar,a4_beacon_1' }, rounds: { type: 'string', default: '3' },
  /** Seconds of the game in each scene, drawn at ten pictures each. */
  seconds: { type: 'string', default: '2' },
  /** Say who made what is new. Needs a build with --minify false. */
  who: { type: 'boolean' } } });
const scenes = args.scenes.split(','), rounds = Number(args.rounds);
/** What may come in one round after the first: rock that is reached for the first time, a sound, a spare mesh. */
const MAY_GROW = { Buffer: 24, Texture: 3, Program: 3, VertexArray: 8, Framebuffer: 4, heapMB: 4, arraysMB: 12, verticesMB: 4, texturesMB: 6 };
/** Megabytes sent to the card for one picture, as long as nothing new comes into view. */
const MOST_SENT = 2.5;

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 192, height: 108 } })).newPage(), problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
page.on('pageerror', (e) => problems.push(`${e}`));
await pretendMouse(page);
const memory = await memoryOf(browser, page, { traced: args.who ? 9 : 0 });
// The software renderer falls behind without a word and hoards what it still has to draw. Wait for it on every frame
await page.addInitScript(() => {
  const later = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4);
  window.requestAnimationFrame = (call) => later((t) => {
    call(t);
    const gl = window.__STORY__ && document.querySelector('canvas')?.getContext('webgl2');
    gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  });
});
await page.addInitScript(() => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality: 'performance' })));
await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 150_000 });
await page.waitForTimeout(1000); // buildings are placed on the first drawn frame
await page.mouse.click(2, 2);

/** Steps of 1/20 s per turn of the drawing loop, and turns per picture. */
const pace = (steps, turns) => page.evaluate(([steps, turns]) => Object.assign(window.__PACE__, { steps, turns }), [steps, turns]);
/** Draw so many pictures, each a tenth of a second after the last. */
const play = async (pictures) => {
  await pace(2, 1);
  await page.evaluate(async (n) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); }, pictures);
  await pace(0, 1e9);
};
await pace(0, 1e9);
const holders = () => page.evaluate(() => Object.fromEntries(['Buffer', 'Texture', 'Program'].map((k) => [k, window.__HOLDERS__(k, 'n', 1e6)])));

const ends = [], who = [];
try {
  for (let round = 0; round < rounds; round++) {
    for (const scene of scenes) {
      await page.evaluate((s) => void window.__TELL__(s), scene);
      await page.waitForFunction((s) => window.__STORY__?.()?.scene === s, scene, { timeout: 120_000, polling: 100 });
      await play(Number(args.seconds) * 10 - 5);
      await page.evaluate(() => { window.__BEFORE__ = window.__CARD__().sent.buffers; });
      await play(5);
      const sent = await page.evaluate(() => (window.__CARD__().sent.buffers - window.__BEFORE__) / 5 / 1048576);
      if (round && sent > MOST_SENT) problems.push(`${scene} sends ${sent.toFixed(1)} MB to the card in each picture`);
      if (round || scene === scenes.at(-1)) console.log(`round ${round + 1} ${scene.padEnd(14)} sends ${sent.toFixed(2)} MB a picture`);
    }
    const { heap, arrays, card, rss, three } = await memory.take('', true);
    ends.push({ Buffer: card.Buffer, Texture: card.Texture, Program: card.Program, VertexArray: card.VertexArray, Framebuffer: card.Framebuffer, heapMB: heap, arraysMB: arrays, verticesMB: card.vertices, texturesMB: card.textures });
    who.push(args.who && await holders());
    console.log(`round ${round + 1}:`, JSON.stringify(ends.at(-1)), `three: ${three.geometries} shapes, page ${rss.renderer.own} MB`);
  }
  // Each round against the one before; the first only fetches what is needed
  for (let i = 2; i < ends.length; i++) for (const [what, may] of Object.entries(MAY_GROW)) {
    const more = ends[i][what] - ends[i - 1][what];
    if (more > may) problems.push(`round ${i + 1} left ${more.toFixed(1)} more ${what} than round ${i}, and may leave ${may}`);
  }
  if (args.who) for (const kind of ['Buffer', 'Texture', 'Program']) {
    const before = new Map(who.at(-2)[kind].map((g) => [g.key, g.n]));
    for (const g of who.at(-1)[kind]) if (g.n > (before.get(g.key) ?? 0)) console.log(`  +${g.n - (before.get(g.key) ?? 0)} ${kind} ${g.key.slice(0, 400)}`);
  }
} catch (e) {
  problems.push(`${e}`);
}
await browser.close();
await server.close();
console.log(problems.length ? `\nmemory test failed:\n${problems.join('\n')}` : '\nmemory test passed');
process.exit(problems.length ? 1 : 0);
