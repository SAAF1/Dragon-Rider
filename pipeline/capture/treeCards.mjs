/**
 * Photographs the game's own trees (treeShape in src/world/terrainSprigs.ts) for the cards that stand for them far away.
 *
 *   node pipeline/capture/treeCards.mjs && .venv/bin/python pipeline/blender/build_terrain.py --only sprigs
 *
 * Run both again whenever the trees change. Writes assets/raw/tree_cards.png.
 */
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 4096, height: 1024 } });
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
page.on('pageerror', (e) => console.error(e));
await page.goto(`${server.resolvedUrls.local[0]}pipeline/capture/treeCards.html`);
await page.waitForFunction(() => window.treesDrawn, null, { timeout: 60_000 });
await sharp(await page.screenshot({ omitBackground: true })).resize(1024, 256).png().toFile(`${ROOT}assets/raw/tree_cards.png`);
await browser.close();
await server.close();
