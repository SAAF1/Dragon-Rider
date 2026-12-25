/**
 * Draws every screen of the interface with made-up numbers in front of still pictures of the game, in seconds instead of minutes.
 *
 *   node pipeline/capture/screens.mjs --bare --out renders/back --size 1600x900     # the backdrops, once
 *   node pipeline/capture/uiLab.mjs [--only title,fight] [--size 1280x720,1440x900,2560x1440] [--text 1.4] [--back sky] [--out renders/lab]
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { only: { type: 'string' }, size: { type: 'string', default: '1280x720' }, text: { type: 'string', default: '1' }, back: { type: 'string' }, out: { type: 'string', default: 'renders/lab' } } });
/** Every screen with the backdrop that is hardest on it. */
const STATES = {
  title: 'title', title_new: 'title', title_free: 'title', ask: 'title', settings: 'title', controls: 'title', controls_pad: 'title', credits: 'title', pause: 'sky',
  stable: 'roost', armory: 'fin', armory_locked: 'saddle', journal: 'roost', flight: 'sky', flight_warn: 'sky', flight_news: 'sky', fight: 'fire', fight_low: 'fire', fight_press: 'fire',
  story_goal: 'sky', story_edge: 'cave', story_shy: 'deck', story_speech: 'sky', story_talk: 'cave', story_pad: 'sky', story_lynx: 'lynx', story_raid: 'raid', story_card: 'deck', story_mist: 'deck', veil: 'sky', lesson_talk: 'deck', lesson_walk: 'deck', lesson_look: 'deck', hurry: 'cave', hurry_walk: 'cave', hurry_air: 'sky', hurry_trial: 'sky', hurry_fight: 'raid', hurry_lynx: 'lynx', boss: 'fire', mouse_sign: 'deck', watch_calm: 'deck', watch_near: 'deck', bout: 'sky', trial_brief: 'sky', trial_run: 'sky', trial_first: 'sky', trial_won: 'sky', trial_bronze: 'raid', trial_lost: 'sky', shop: 'deck', shop_poor: 'deck',
};
const out = join(ROOT, args.out);
mkdirSync(out, { recursive: true });
const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch();
let failed = false;
const jobs = (args.only ? args.only.split(',') : Object.keys(STATES)).flatMap((state) => args.size.split(',').map((size) => [state, size]));
await Promise.all([0, 1, 2].map(async () => {
  for (let job; (job = jobs.shift());) {
    const [state, size] = job, [width, height] = size.split('x').map(Number);
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
    page.on('console', (m) => m.type() === 'error' && (failed = true, console.error(state, m.text())));
    page.on('pageerror', (e) => { failed = true; console.error(state, String(e)); });
    const back = `/renders/back/${args.back ?? STATES[state]}_1600x900.png`;
    if (!existsSync(join(ROOT, back))) console.log(`no backdrop ${back}`);
    await page.goto(`${server.resolvedUrls.local[0]}pipeline/capture/uiLab.html?state=${state}&back=${back}&text=${args.text}`);
    await page.waitForFunction(() => window.ready, null, { timeout: 60_000 }).catch(() => { failed = true; console.error(`FAILED ${state}`); });
    await page.waitForTimeout(state.startsWith('title') ? 2700 : 900);
    await page.screenshot({ path: join(out, `${state}_${size}.png`) });
    await page.context().close();
  }
}));
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
