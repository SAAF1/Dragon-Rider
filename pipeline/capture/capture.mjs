/**
 * Capture every available critic view at 1080p from the production build and check budgets.
 *
 *   npm run build && npm run capture [-- --only 05_lumen_arches] [--renderer webgpu] [--out renders/captures]
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { checkBudget } from './budget.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({
  options: { only: { type: 'string' }, out: { type: 'string', default: 'renders/captures' }, renderer: { type: 'string', default: 'webgl' }, mood: { type: 'string', default: '' }, stray: { type: 'string' }, eye: { type: 'string' }, vael: { type: 'string' }, dragon: { type: 'string' }, size: { type: 'string', default: '1920x1080' }, settle: { type: 'string', default: '10' }, dist: { type: 'string', default: 'dist' }, tear: { type: 'string', default: '' }, duel: { type: 'string', default: '' } },
});
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const { shots, extraViews, currentMilestone } = json('src/core/shots.json');
const budgets = json('src/core/budgets.json');
// --stray 1,2,3: views from random places, hours and weathers, one per number
// --eye "x,y,z,x,y,z;...": from one place towards another, for looking closely at a thing. --vael "ahead,right,up,heading,pitch,bank,beat" puts the dragon before it, and --dragon ignis_maw another one than Vael. --size makes any of these smaller and quicker, and so does
// --settle, which says how many pictures are laid over each other to smooth edges and clouds
const [width, height] = args.size.split('x').map(Number);
const all = args.eye ? args.eye.split(';').map((eye, i) => ({ id: `eye_${i + 1}`, eye, availableFrom: 0 })) : args.stray ? args.stray.split(',').map((n) => ({ id: `stray_${n}`, stray: n, availableFrom: 0 })) : [...shots, ...extraViews].filter((s) => !args.only || args.only.split(',').includes(s.id));
if (!all.length) throw new Error(`No shot called ${args.only}`);

const out = join(ROOT, args.out);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const base = server.resolvedUrls.local[0];
// Without the two Vulkan switches, the graphics process crashes when a WebGPU canvas is shown, and captures come out blank.
const WEBGPU = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'];
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(args.renderer === 'webgpu' ? WEBGPU : [])],
});

const report = { milestone: currentMilestone, budgets, shots: [] };
async function capture(shot) {
  if (shot.availableFrom > currentMilestone) {
    console.log(`pending  ${shot.id} (subject arrives in milestone ${shot.availableFrom})`);
    return { id: shot.id, status: 'pending', availableFrom: shot.availableFrom };
  }
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  let probe = null;
  try {
    await page.goto(`${base}?shot=${shot.id}&renderer=${args.renderer}&settle=${args.settle}&mood=${encodeURIComponent(args.mood)}${shot.stray ? `&stray=${shot.stray}` : ''}${shot.eye ? `&eye=${shot.eye}` : ''}${args.vael ? `&vael=${args.vael}` : ''}${args.dragon ? `&dragon=${args.dragon}` : ''}${args.tear ? `&tear=${args.tear}` : ''}${args.duel ? `&duel=${args.duel}` : ''}`, { timeout: 180_000 });
    await page.waitForFunction(() => window.__DRAGONSKY__, null, { timeout: 400_000 });
    probe = await page.evaluate(() => window.__DRAGONSKY__ ?? null);
    await page.screenshot({ path: join(out, `${shot.id}.png`), timeout: 120_000 });
  } catch (e) {
    errors.push(String(e).split('\n')[0]);
  }
  await page.close();
  const problems = checkBudget(probe, budgets, errors);
  console.log(`${problems.length ? 'FAILED ' : 'ok     '}  ${shot.id}  ${probe ? `${probe.backend}, ${probe.triangles} tris, ${probe.drawCalls} draws, ${probe.textureMemoryMB.toFixed(0)} MB textures` : 'no telemetry'}`);
  problems.forEach((p) => console.log(`         ${p}`));
  return { id: shot.id, status: problems.length ? 'failed' : 'ok', telemetry: probe, problems };
}

// Software rendering is CPU-bound, so only a few pages run at once.
const queue = [...all.entries()];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) report.shots[next[0]] = await capture(next[1]);
}));
await browser.close();
await server.close();
writeFileSync(join(out, 'telemetry.json'), JSON.stringify(report, null, 2) + '\n');
process.exit(report.shots.some((s) => s.status === 'failed') ? 1 : 0);
