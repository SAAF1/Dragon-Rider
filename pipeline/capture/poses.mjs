/**
 * Draws a sheet of pictures to judge how the dragon moves: poses (beat, moves), or one move flowing into the next (turns, fight).
 *
 *   node pipeline/capture/poses.mjs [--out renders/poses.png] [--sheet beat|moves|turns|fight] [--name vael]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { out: { type: 'string', default: 'renders/poses.png' }, sheet: { type: 'string', default: 'moves' }, name: { type: 'string', default: 'vael' } } });
const SIDE = [15, 2, 1], FRONT = [3, 3, 17], BEHIND = [0, 5, -15], ABOVE = [0.1, 18, -1], BELOW = [7, -9, 9];
const SHEETS = {
  beat: { columns: 4, poses: [SIDE, FRONT].flatMap((from) => [0, 0.14, 0.28, 0.42, 0.55, 0.66, 0.78, 0.9].map((beat) => ({ from, beat, effort: 1 }))) },
  moves: {
    columns: 4,
    poses: [
      { effort: 0 }, { tuck: 0.5, speed: 45 }, { tuck: 1, speed: 60 }, { flare: 1, beat: 0.1, effort: 0.6 },
    ].flatMap((pose) => [SIDE, BEHIND, ABOVE, BELOW].map((from) => ({ ...pose, from }))),
  },
};
const FLOWS = {
  turns: { from: [2, 5, -14], every: 0.15, moves: [['glide', 0.3], ['bank right', 1.2], ['dive', 1.05], ['pull up', 0.9], ['bank left', 1.05], ['flare', 0.9]] },
  fight: { from: [11, 3, 7], every: 0.1, moves: [['glide', 0.2], ['hit from left', 1.2], ['strike', 1.0], ['gust roll', 1.2], ['breath', 0.4], ['hit from right', 0.8]] },
};
const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const flow = FLOWS[args.sheet];
const { columns, poses } = flow ? { columns: 6, poses: Array(Math.round(flow.moves.reduce((sum, [, t]) => sum + Math.floor(t / flow.every + 1e-6), 0))) } : SHEETS[args.sheet];
const [width, height] = flow ? [320, 200] : [480, 300];
const page = await browser.newPage({ viewport: { width: width * columns, height: height * Math.ceil(poses.length / columns) } });
let failed = false;
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
page.on('pageerror', (e) => { failed = true; console.error(e); });
await page.goto(`${server.resolvedUrls.local[0]}pipeline/capture/poses.html?name=${args.name}`);
await page.waitForFunction(() => window.drawSheet, null, { timeout: 60_000 });
if (flow) await page.evaluate(([f, c, w, h]) => window.drawFlow(f.moves, f.every, f.from, c, w, h), [flow, columns, width, height]);
else await page.evaluate(([p, c, w, h]) => window.drawSheet(p, c, w, h), [poses, columns, width, height]);
const out = join(ROOT, args.out);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, await page.screenshot());
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
