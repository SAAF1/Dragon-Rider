/**
 * Films the real game flying, one picture per step of game time, so motion can be judged on a machine without a GPU.
 *
 *   npx vite build && node pipeline/capture/film.mjs [--shot skim|fast|carve|turn|climb] [--seconds 3] [--fps 24] [--out renders/film] [--dist a copy of dist, to go on building meanwhile]
 *
 * Writes <out>/<shot>.mp4 and <shot>_strip.jpg, twelve pictures spread over the clip.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pretendMouse } from '../../tests/mouse.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({
  options: {
    shot: { type: 'string', default: 'climb' }, seconds: { type: 'string', default: '3' }, fps: { type: 'string', default: '24' },
    out: { type: 'string', default: 'renders/film' }, width: { type: 'string', default: '768' }, quality: { type: 'string', default: 'performance' }, dist: { type: 'string', default: 'dist' },
  },
});
/** Keys held before filming, for a number of seconds or until the dragon is where the shot starts, then while filming. */
const SHOTS = {
  climb: { before: [[[], 1]], during: ['KeyW', 'Space'] },
  turn: { before: [[['KeyD'], 0.6]], during: ['KeyD', 'Space'] },
  carve: { before: [[['ShiftLeft', 'KeyS'], 30, 7], [['KeyS'], 1.5], [['KeyD'], 1.4]], during: ['KeyD'] },
  fast: { before: [[['ShiftLeft', 'KeyS'], 30, 9], [['ShiftLeft', 'KeyS'], 0.4], [['KeyS'], 0.9]], during: ['ShiftLeft'] },
  // A steep turn with the nose held up, and a dive that is pulled out of
  haul: { put: () => ({ x: -200, y: 330, z: 700, heading: 0.4, pace: 46 }), before: [[['Space'], 0.6], [['KeyD', 'KeyW'], 0.4]], during: ['KeyD', 'KeyW'] },
  pullout: { put: () => ({ x: -200, y: 400, z: 700, heading: 0.4, pace: 40 }), before: [[['ShiftLeft', 'KeyS'], 2.4]], during: ['KeyW'] },
  // Up through the top of the nearest cloud
  punch: {
    before: [[['KeyW', 'Space'], 0.6]], during: ['KeyW', 'Space'],
    put: ({ EFFECTS }, { x, z }) => {
      // Somewhere to fly in thick cloud for a while and then come out for good, whichever way that is
      for (let r = 200; r < 3400; r += 70) for (let a = 0; a < 6.28; a += 0.35) for (let h = 560; h < 900; h += 25) for (const heading of [0, 1.6, 3.1, 4.7]) {
        const at = (far) => EFFECTS.cloudAt({ x: x + Math.sin(a) * r + Math.sin(heading) * far * 0.8, y: h + far * 0.6, z: z + Math.cos(a) * r + Math.cos(heading) * far * 0.8 });
        if ([0, 15, 30, 45].every((far) => at(far) > 0.75) && [62, 72, 85, 100, 120, 145, 170].every((far) => at(far) < 0.02)) return { x: x + Math.sin(a) * r, y: h, z: z + Math.cos(a) * r, heading, pitch: 0.64, pace: 55 };
      }
      return {};
    },
  },
  // Past the foot of a great fall, thirty metres before it
  fall: {
    before: [[[], 0.4]], during: [],
    put: ({ fallCourses }) => {
      const c = fallCourses().filter((f) => f.arrives).sort((a, b) => b.half[0] - a.half[0])[1], p = c.points[47], far = 30, back = 75;
      return { x: p.x + c.out.x * far - c.out.z * back, y: 24, z: p.z + c.out.z * far + c.out.x * back, heading: Math.atan2(c.out.z, -c.out.x) + 0.12, pace: 24 };
    },
  },
  // Towards a column of warm air of the free sky, and round in it
  soar: { before: [[[], 0.3]], during: ['KeyD'], put: () => ({ x: 480 + 27, y: 760, z: 220 - 8, heading: 0, pace: 24 }) },
  // Low over the top of the nearest island
  hover: {
    before: [[['Space', 'KeyE'], 0.4]], during: ['Space', 'KeyE'],
    put: ({ flight }, { x, z }) => {
      const { rocks } = flight();
      for (let r = 0; r < 2500; r += 30) for (let a = 0; a < 6.28; a += 0.5) {
        const top = (ox, oz) => { const p = { x: x + Math.sin(a) * r + ox, z: z + Math.cos(a) * r + oz }, s = rocks.sweep({ ...p, y: 1500 }, { ...p, y: 60 }, 0.1); return s < 1 ? 1500 - 1440 * s : -1e3; };
        const h = top(0, 0);
        if (h > 100 && [[0, 14], [14, 0], [-14, 0], [0, -14], [0, 30]].every(([i, j]) => Math.abs(top(i, j) - h) < 2.5)) return { x: x + Math.sin(a) * r, y: h + 5, z: z + Math.cos(a) * r, heading: 0, pace: 9 };
      }
      return {};
    },
  },
  skim: { before: [[['ShiftLeft', 'KeyS'], 30, 7], [['KeyS'], 2.5]], during: ['KeyS', 'Space'] },
};
const shot = SHOTS[args.shot];
if (!shot) throw new Error(`no shot called ${args.shot}: choose ${Object.keys(SHOTS).join(', ')}`);
const width = Number(args.width), height = Math.round((width * 9) / 32) * 2, fps = Number(args.fps);
const out = join(ROOT, args.out), frames = join(out, `${args.shot}_frames`);
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames, { recursive: true });
const copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const small = { width: 128, height: 72 };
const page = await browser.newPage({ viewport: small });
await pretendMouse(page);
let failed = false;
page.on('console', (m) => { if (m.type() === 'error') { failed = true; console.error(m.text()); } });
page.on('pageerror', (e) => { failed = true; console.error(e); });
await page.addInitScript((quality) => localStorage.setItem('dragonsky.settings', JSON.stringify({ quality })), args.quality);
await page.goto(`${server.resolvedUrls.local[0]}?film&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 120_000 });
await page.addStyleTag({ content: '.hint, .hud { display: none !important; }' });
const step = (dt, times = 1) => page.evaluate(async ([d, n]) => { for (let i = 0; i < n; i++) await window.__STEP__(d); return window.__FLIGHT__?.(); }, [dt, times]);
await step(0.05, 2);
await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_free_flight);
const hold = async (from, to) => {
  for (const key of from) if (!to.includes(key)) await page.keyboard.up(key);
  for (const key of to) if (!from.includes(key)) await page.keyboard.down(key);
};
let held = [], state = await step(0.05, 4);
for (let i = 0; !state && i < 200; i++) { await page.waitForTimeout(500); state = await step(0.05, 1); } // the dragon may still be loading
if (shot.put) state = await page.evaluate((put) => {
  const fx = window.__EFFECTS__, s = fx.flight().state, to = (0, eval)(`(${put})`)(fx, s.position), { heading = s.heading, pitch = 0, pace } = to;
  for (const k of ['x', 'y', 'z']) if (to[k] !== undefined) s.position[k] = to[k];
  Object.assign(s, { heading, pitch, bank: 0 });
  if (pace) Object.assign(s.air, { x: Math.sin(heading) * Math.cos(pitch) * pace, y: Math.sin(pitch) * pace, z: Math.cos(heading) * Math.cos(pitch) * pace });
  return window.__FLIGHT__();
}, String(shot.put));
console.log(`starts at ${Object.values(state.position).map(Math.round)}`);
for (const [keys, seconds, below] of shot.before) {
  await hold(held, held = keys);
  for (let t = 0; t < seconds && !(below && state.position.y < below); t += 0.2) state = await step(0.05, 4);
}
await hold(held, shot.during);
await page.setViewportSize({ width, height });
await step(1 / fps, 6); // the clouds and shadows settle at the new size
const count = Math.round(Number(args.seconds) * fps);
for (let i = 0; i < count; i++) {
  state = await step(1 / fps);
  if (i % 6 === 0) { const f = await page.evaluate((s) => { return `${s.load.toFixed(2)} g  ${s.airspeed.toFixed(0)} m/s  y ${s.position.y.toFixed(0)}  cloud ${window.__EFFECTS__.EFFECTS.cloudAt(s.position).toFixed(2)}  ${s.drawCalls} draws`; }, state); console.log(f); }
  await page.screenshot({ path: join(frames, `${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92, timeout: 180_000 });
}
await browser.close();
await server.close();
const ffmpeg = (...rest) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', `${fps}`, '-i', join(frames, '%04d.jpg'), ...rest]);
ffmpeg('-pix_fmt', 'yuv420p', '-crf', '18', join(out, `${args.shot}.mp4`));
ffmpeg('-vf', `select='not(mod(n,${Math.max(1, Math.floor(count / 12))}))',scale=640:-2,tile=3x4`, '-frames:v', '1', '-fps_mode', 'passthrough', join(out, `${args.shot}_strip.jpg`));
console.log(`${args.shot}: ${count} pictures, ended at height ${state.position.y.toFixed(0)}, ${state.airspeed.toFixed(0)} m/s`);
process.exit(failed ? 1 : 0);
