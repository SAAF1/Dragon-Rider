/**
 * Draws a sheet of flight poses, to judge how the dragon moves: a whole wingbeat, a dive, a flare and a hard turn.
 *
 *   node pipeline/capture/poses.mjs [--out renders/poses.png] [--sheet beat|moves] [--name vael]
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
const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { columns, poses } = SHEETS[args.sheet];
const [width, height] = [480, 300];
const page = await browser.newPage({ viewport: { width: width * columns, height: height * Math.ceil(poses.length / columns) } });
let failed = false;
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
page.on('pageerror', (e) => { failed = true; console.error(e); });
await page.goto(`${server.resolvedUrls.local[0]}pipeline/capture/poses.html?name=${args.name}`);
await page.waitForFunction(() => window.drawSheet, null, { timeout: 60_000 });
await page.evaluate(([p, c, w, h]) => window.drawSheet(p, c, w, h), [poses, columns, width, height]);
const out = join(ROOT, args.out);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, await page.screenshot());
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
