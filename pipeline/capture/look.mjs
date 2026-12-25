/**
 * Looks at places in the finished game from anywhere, many pictures for one load of the world.
 *
 *   npx vite build && node pipeline/capture/look.mjs --views deck,stairs [--light day,blue,storm] [--burst] [--renderer webgpu] [--out renders/look] [--dist dist]
 *   node pipeline/capture/look.mjs --size 960x540 --settle 3 --eye=-1601,285.1,518.6,-1590,284.6,525
 *
 * --aside turns the sun, in degrees from the middle of the view. --quality is the player's graphics setting. --cost lists what each picture is made of. --burst takes four pictures 0.1 s apart. Views are listed in places.json: the numbers are where the eye is and what it looks at.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { budgetFor, checkBudget } from './budget.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({
  options: {
    views: { type: 'string', default: '' }, eye: { type: 'string' }, light: { type: 'string', default: 'day' }, burst: { type: 'boolean', default: false }, renderer: { type: 'string', default: 'webgl' },
    out: { type: 'string', default: 'renders/look' }, dist: { type: 'string', default: 'dist' }, size: { type: 'string', default: '1280x720' }, settle: { type: 'string', default: '5' }, time: { type: 'string', default: '60' }, act: { type: 'string' }, after: { type: 'string', default: '0' }, workers: { type: 'string', default: '4' }, cost: { type: 'boolean', default: false }, aside: { type: 'string' }, quality: { type: 'string', default: 'balanced' },
  },
});
/** The story's own moods, as in src/light/moods.ts. aside: degrees from the middle of the view to the sun. */
const LIGHTS = {
  day: { aside: 70, mood: { height: 16, haze: 3, cover: 0.66, low: 0.74, veil: 0.1, storm: 0.1, mist: 0.00012, swell: 0.75, key: 0.05 } },
  crown: { aside: 60, mood: { height: -7, haze: 0.7, cover: 0.9, low: 1.2, veil: 0.08, storm: 0.9, mist: 0.00004, swell: 1.35, key: -1 } },
  gale: { aside: 60, mood: { height: 9, haze: 2.2, cover: 0.93, low: 0.8, veil: 0.5, storm: 0.9, mist: 0.00025, swell: 1.35, key: -1.1 } },
  nest: { aside: 50, mood: { height: 13, haze: 3, cover: 0.45, low: 0.85, veil: 0.2, storm: 0.1, mist: 0.0003, swell: 0.6, key: -0.15 } },
  hatching: { aside: 10, mood: { height: 9, haze: 2, cover: 0.95, low: 0.95, veil: 0.8, storm: 0.44, mist: 0.0007, swell: 0.9, key: -0.9 } },
  low: { aside: -20, mood: { height: 11 } },
  night: { aside: 70, mood: { height: -7, haze: 1.2, cover: 0.4, low: 0.6, veil: 0.16, storm: 0.1, mist: 0.0004, swell: 0.5, key: -0.8 } },
  blue: { aside: 120, mood: { height: 1, haze: 1, cover: 0.5, low: 0.5, veil: 0.78, storm: 0.3, mist: 0.0009, swell: 0.6, key: -1.1 } },
  gold: { aside: -60, mood: { height: 14, haze: 4, cover: 0.36, low: 1, veil: 0.1, storm: 0, mist: 0.00025, swell: 0.6, key: 0.1 } },
  storm: { aside: 90, mood: { height: 6, haze: 2.2, cover: 0.93, low: 1.1, veil: 0.7, storm: 0.9, mist: 0.0012, swell: 1.35, key: -0.8 } },
};
const views = JSON.parse(readFileSync(join(ROOT, 'pipeline/capture/places.json'), 'utf8'));
const chosen = args.eye ? args.eye.split(';').map((eye, i) => [`eye_${i + 1}`, eye.split(',').map(Number)])
  : Object.entries(views).filter(([name]) => !args.views || args.views.split(',').includes(name));
if (!chosen.length) throw new Error(`choose from ${Object.keys(views).join(', ')}`);

const out = join(ROOT, args.out), [width, height] = args.size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const WEBGPU = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'];
const budgets = budgetFor(JSON.parse(readFileSync(join(ROOT, 'src/core/budgets.json'), 'utf8')), args.quality);
const started = Date.now(), since = () => `${((Date.now() - started) / 1000).toFixed(0)} s`;
const queue = args.light.split(',').flatMap((light) => chosen.map(([id, eye]) => ({ light, id, eye })));
let failed = false;
/** Drawing without a GPU keeps one processor busy per browser, so several browsers share the list. */
async function work() {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(args.renderer === 'webgpu' ? WEBGPU : [])] });
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(600_000);
  await page.addInitScript((quality) => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality })), args.quality);
  let errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 600)));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${server.resolvedUrls.local[0]}?shot=eye&eye=${chosen[0][1]}&settle=0&renderer=${args.renderer}${args.cost ? '&probe=1' : ''}`);
  await page.waitForFunction(() => window.__LOOK__ || window.__DRAGONSKY__?.ready === false);
  if (!(await page.evaluate(() => !!window.__LOOK__))) throw new Error(`the game did not start:\n${errors.join('\n')}`);
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { id, eye, light } = next;
    for (let i = 0; i < (args.burst ? 4 : 1); i++) {
      const probe = await page.evaluate((view) => window.__LOOK__(view), { eye, ...LIGHTS[light], ...(args.aside && { aside: Number(args.aside) }), time: Number(args.time) + i * 0.1, settle: Number(args.settle), dt: i && 0.1, act: args.act, after: i ? 0 : Number(args.after) });
      await page.screenshot({ path: join(out, `${id}_${light}${args.burst ? `_${i}` : ''}.jpg`), type: 'jpeg', quality: 93 });
      if (args.cost) for (const c of (await page.evaluate(() => window.__COST__())).slice(0, 400)) console.log(`        ${String(c.triangles).padStart(8)}  layers ${c.layers}  ${c.name}`);
      const problems = checkBudget(probe, budgets, errors);
      failed ||= problems.length > 0;
      errors = [];
      console.log(`${since().padStart(6)}  ${id}_${light}  ${probe.backend} ${probe.triangles} tris, ${probe.drawCalls} draws, ${probe.textureMemoryMB.toFixed(0)} MB${problems.map((p) => `\n        ${p}`).join('')}`);
    }
  }
  await browser.close();
}
await Promise.all(Array.from({ length: Math.min(Number(args.workers), queue.length) }, work));
await server.close();
process.exit(failed ? 1 : 0);
