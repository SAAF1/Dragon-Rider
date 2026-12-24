/**
 * Films single effects in the finished game, one load of the world for all of them.
 *
 *   npx vite build && node pipeline/capture/effects.mjs [--only torch,static] [--size 640x360] [--frames 8] [--renderer webgpu] [--out renders/effects] [--dist dist]
 *
 * Writes <out>/<name>.jpg, a strip of pictures 1/24 s apart, and <name>_still.jpg, the last of them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { preview } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({
  options: { only: { type: 'string' }, size: { type: 'string', default: '640x360' }, frames: { type: 'string' }, renderer: { type: 'string', default: 'webgl' }, out: { type: 'string', default: 'renders/effects' }, dist: { type: 'string', default: 'dist' }, settle: { type: 'string', default: '3' } },
});
const DUSK = { height: 4, haze: 4, cover: 0.85, low: 0.85, veil: 0.55, storm: 0.35, mist: 0.0012, swell: 0.85, key: -0.8 };
const DAY = { height: 16, haze: 3, cover: 0.66, low: 0.74, veil: 0.1, storm: 0.1, mist: 0.00012, swell: 0.75, key: 0.05 };
const RAID = { height: 2, haze: 5, cover: 0.72, low: 0.72, veil: 0.3, storm: 0.3, mist: 0.0004, swell: 0.9, key: -0.25 };

// ---- The effects. begin and step run inside the game: step(dt, t) once for every 1/60 s. lead: seconds before the first picture. every: pictures 1/24 s apart that are skipped
const DECK = [-1601, 283.4, 518.6];
const near = (x, y, z, X, Y, Z) => [DECK[0] + x, DECK[1] + y, DECK[2] + z, DECK[0] + X, DECK[1] + Y, DECK[2] + Z];
/** Stands so many metres out from the widest fall (or the next ones) and to its side, above the water that has gone `share` of its way, and looks at that water. arrives: a fall that reaches the sea. */
const beside = (share, out, side, up, arrives = true, which = 0) => `({ fallCourses }) => {
  const c = fallCourses().filter((f) => f.arrives === ${arrives}).sort((a, b) => b.half[0] - a.half[0])[${which}], i = Math.round(${share} * 47), p = c.points[i], far = ${out} + c.half[i];
  return [p.x + c.out.x * far - c.out.z * ${side}, p.y + ${up}, p.z + c.out.z * far + c.out.x * ${side}, p.x, p.y + ${up} * 0.6, p.z];
}`;
const SCENES = {
  torch: {
    eye: near(-0.55, 1.6, 1.05, -0.1, 1.72, 2), mood: DUSK, aside: 110, lead: 2.5, frames: 8,
    begin: ({ Torchlight }) => { window.fx = new Torchlight(); },
    step: (dt) => window.fx.burn({ x: -1601, y: 284.9, z: 520.6 }, dt, 1),
  },
  swing: {
    eye: near(0.4, 1.5, -0.6, -0.2, 1.3, 2), mood: DUSK, aside: 110, lead: 0.6, frames: 8,
    begin: ({ Torchlight }) => { window.fx = new Torchlight(); },
    step: (dt, t) => { const a = Math.min(Math.max((t - 0.62) / 0.24, 0), 1) * 2.6 - 1.3; window.fx.burn({ x: -1601 - Math.sin(a) * 1.1, y: 284.7 - Math.cos(a) * 0.25, z: 519.8 + Math.cos(a) * 1.1 }, dt, 1.5); },
  },
  landing: {
    eye: near(-1.5, 2.6, -3.4, 0.6, 0.6, 4.4), mood: DAY, aside: 100, lead: 0.06, frames: 8, every: 2,
    begin: ({ dustRing }) => dustRing({ x: -1600.2, y: 283.42, z: 522.6 }, 1), step: () => undefined,
  },
  // Beside a great fall: at its foot, half way down, and right under it
  foot: { look: beside(0.97, 26, 14, 7), eye: near(0, 2, -3, 0, 0, 4), mood: DAY, aside: 50, lead: 3, frames: 4, every: 3, begin: () => undefined, step: () => undefined },
  midfall: { look: beside(0.6, 9, 15, 2), eye: near(0, 2, -3, 0, 0, 4), mood: { ...DAY, height: 32 }, aside: 130, lead: 3, frames: 4, every: 3, begin: () => undefined, step: () => undefined },
  // With the sun behind the eye, which puts a bow into the spray
  bow: { look: beside(0.97, 34, 4, 9, true, 1), eye: near(0, 2, -3, 0, 0, 4), mood: { ...DAY, height: 36, cover: 0.2, low: 0.1 }, aside: 176, lead: 3, frames: 4, every: 3, begin: () => undefined, step: () => undefined },
  dangling: { look: beside(0.8, 20, 14, 4, false), eye: near(0, 2, -3, 0, 0, 4), mood: DAY, aside: 50, lead: 3, frames: 4, every: 3, begin: () => undefined, step: () => undefined },
  static: {
    eye: near(0.7, 1, 0.9, 0, 0.35, 2.2), mood: DUSK, aside: 110, lead: 0.1, frames: 8,
    begin: () => undefined,
    step: (dt, t, { EFFECTS }) => { if (Math.random() < dt * 14) EFFECTS.crackle({ x: -1601.2 + Math.random() * 0.2, y: 283.75, z: 520.8 }, { x: -1601 + Math.random() * 0.5, y: 283.45 + Math.random() * 0.5, z: 520.6 + Math.random() * 0.4 }, { floor: 283.42 }); },
  },
  sneeze: {
    eye: near(0.75, 0.6, 1.35, 0.1, 0.22, 2.2), mood: DUSK, aside: 110, lead: 0.03, frames: 12,
    begin: ({ EFFECTS }) => EFFECTS.sneeze(() => ({ x: -1601.2, y: 283.75, z: 520.8 }), { x: 1, y: -0.42, z: 0.1 }, 0.42),
    step: () => undefined,
  },
  blaze: {
    eye: [-1601, 285.1, 518.6, -1597, 285.6, 526], mood: RAID, aside: 60, lead: 11, frames: 6, every: 2,
    begin: ({ Blaze }) => { window.fx = new Blaze([0, 1, 2, 3, 4].map((i) => ({ x: -1598.2 + i * 0.8, y: 283.45, z: 525 + Math.sin(i * 2) * 0.5 })), 2.4); },
    step: (dt) => window.fx.burn(dt, 1), draw: () => window.fx.shine(),
  },
  blaze_far: {
    eye: [-1572, 297, 556, -1598, 290, 524], mood: RAID, aside: 60, lead: 12, frames: 4, every: 11,
    begin: ({ Blaze }) => { window.fx = new Blaze([0, 1, 2, 3, 4].map((i) => ({ x: -1598.2 + i * 0.8, y: 283.45, z: 525 + Math.sin(i * 2) * 0.5 })), 2.4); },
    step: (dt) => window.fx.burn(dt, 1), draw: () => window.fx.shine(),
  },
  pyre: {
    eye: [-1604, 287, 512, -1597, 286, 524], mood: RAID, aside: 60, lead: 12, frames: 6, every: 2,
    begin: ({ Blaze }) => { window.fx = new Blaze(Array.from({ length: 9 }, (_, i) => ({ x: -1596.5 + Math.sin(i * 2.4) * 0.95 * Math.sqrt(i), y: 283.45, z: 524.5 + Math.cos(i * 2.4) * 0.95 * Math.sqrt(i) })), 3.4); },
    step: (dt) => window.fx.burn(dt, 1), draw: () => window.fx.shine(),
  },
  smoke: {
    eye: [150, 16, 420, -1500, 330, 480], mood: { ...RAID, height: 3.5 }, aside: 50, lead: 2, frames: 2, every: 23,
    begin: ({ SmokeColumns, FIRES_AFAR, PALL }) => { window.fx = new SmokeColumns(FIRES_AFAR, PALL); }, step: () => undefined,
  },
  air: {
    eye: [-1601, 285, 530, -1200, 285, 562], mood: DAY, aside: 100, lead: 2, frames: 4, every: 11,
    begin: ({ RisingAir, UPDRAFTS }) => { window.fx = { air: new RisingAir(), out() { this.air.hide(); } }; window.fx.air.show(UPDRAFTS); }, step: () => undefined,
  },
  shaft: {
    eye: [0, 0, 0, 0, 0, 0], mood: { height: 9, haze: 4, cover: 0.6, low: 0.6, veil: 0.1, storm: 0.1, mist: 0.0007, swell: 0.6, key: -0.35 }, lead: 6, frames: 2, every: 23, glade: [3.3, 1.7, 5.9, -0.5, 1.2, 0],
    begin: ({ Shaft, GROTTO, EFFECTS }) => { const s = new Shaft(); EFFECTS.object.add(s.object); s.place(GROTTO.at(0.2, 0.15, 1.6)); window.fx = { s, out() { s.object.removeFromParent(); } }; }, step: () => undefined, draw: () => window.fx.s.update(1 / 24),
  },
  evening: { eye: [-1625, 396, 560, -1535, 374, 425], mood: { height: 1, haze: 1, cover: 0.5, low: 0.5, veil: 0.78, storm: 0.3, mist: 0.0009, swell: 0.6, key: -1.1 }, aside: 120, lead: 1, frames: 2, every: 23, begin: () => undefined, step: () => undefined },
  blaze_day: {
    eye: [-1601, 285.1, 518.6, -1597, 285.6, 526], mood: DAY, aside: 100, lead: 11, frames: 2, every: 6,
    begin: ({ Blaze }) => { window.fx = new Blaze([0, 1, 2, 3, 4].map((i) => ({ x: -1598.2 + i * 0.8, y: 283.45, z: 525 + Math.sin(i * 2) * 0.5 })), 2.4); },
    step: (dt) => window.fx.burn(dt, 1), draw: () => window.fx.shine(),
  },
};

const chosen = Object.entries(SCENES).filter(([name]) => !args.only || args.only.split(',').includes(name));
const out = join(ROOT, args.out), [width, height] = args.size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const WEBGPU = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(args.renderer === 'webgpu' ? WEBGPU : [])] });
const page = await browser.newPage({ viewport: { width, height } });
page.setDefaultTimeout(600_000);
let failed = false;
page.on('console', (m) => { if (m.type() === 'error') { failed = true; console.error(m.text().slice(0, 900)); } });
page.on('pageerror', (e) => { failed = true; console.error(e); });
await page.goto(`${server.resolvedUrls.local[0]}?shot=eye&eye=${chosen[0][1].eye}&settle=0&renderer=${args.renderer}`);
await page.waitForFunction(() => window.__EFFECTS__ || window.__DRAGONSKY__?.ready === false);
// A worker is still measuring where the sun reaches while the first pictures are taken, so they do not count
for (let i = 0; i < 2; i++) { await page.evaluate((eye) => window.__LOOK__({ eye, time: 99, settle: 1 }), chosen[0][1].eye); await page.waitForTimeout(1500); }
let clock = 100;
for (const [name, { eye: placed, look, glade, mood, aside: turned, lead, begin, step, draw, every = 0, ...rest }] of chosen) {
  const frames = Number(args.frames ?? rest.frames), pictures = [], from = clock;
  await page.evaluate(([b, t]) => { window.fx?.out?.(); window.fx = undefined; const { EFFECTS } = window.__EFFECTS__; EFFECTS.pool.clear(); EFFECTS.tick(t); (0, eval)(`(${b})`)(window.__EFFECTS__); }, [String(begin), clock]);
  // Places in the glade are given in its own metres, and the sun stands in the cleft
  const [eye, aside] = glade ? await page.evaluate((g) => { const { GROTTO, CLEFT } = window.__EFFECTS__, a = GROTTO.at(g[0], g[1], g[2]), b = GROTTO.at(g[3], g[4], g[5]); return [[...a, ...b], ((CLEFT - Math.atan2(b.x - a.x, b.z - a.z)) * 180) / Math.PI]; }, glade) : [look ? await page.evaluate((l) => (0, eval)(`(${l})`)(window.__EFFECTS__), look) : placed, turned];
  let probe;
  for (let i = 0; i < frames; i++) {
    const until = from + lead + (i * (1 + every)) / 24;
    probe = await page.evaluate(async ([s, d, now, end, start, view, first, settle]) => {
      const run = (0, eval)(`(${s})`), paint = d && (0, eval)(`(${d})`), { EFFECTS } = window.__EFFECTS__, dt = 1 / 60;
      for (let t = now; t < end; t += dt) { EFFECTS.tick(t); run(dt, t - start, window.__EFFECTS__); }
      paint?.();
      return window.__LOOK__({ ...view, time: end, settle, ...(first ? {} : { dt: 0.04 }) });
    }, [String(step), draw && String(draw), clock, until, from, { eye, mood, aside }, i === 0, Number(args.settle)]);
    clock = until;
    pictures.push(await page.screenshot({ type: 'png' }));
  }
  clock += 20;
  const wide = Math.min(frames, 4), w = Math.round(width / (frames > 4 ? 1.6 : 1.2)), h = Math.round((w * height) / width);
  const tiles = await Promise.all(pictures.map((p) => sharp(p).resize(w, h).toBuffer()));
  await sharp({ create: { width: w * wide, height: h * Math.ceil(frames / wide), channels: 3, background: '#000' } }).composite(tiles.map((input, i) => ({ input, left: (i % wide) * w, top: Math.floor(i / wide) * h }))).jpeg({ quality: 90 }).toFile(join(out, `${name}.jpg`));
  writeFileSync(join(out, `${name}_still.jpg`), await sharp(pictures.at(-1)).jpeg({ quality: 94 }).toBuffer());
  console.log(`${name}: ${probe.backend}, ${probe.triangles} triangles, ${probe.drawCalls} draws`);
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
