/**
 * Goes through the menus with the keyboard alone and with a pretend gamepad alone, in front of a still picture, so it takes seconds:
 * the focus is always somewhere and visible, back leads back, keys can be changed, prompts follow the device, and the screens of the
 * game never make the page lay itself out while nothing new is said.
 *
 *   npm run menus
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { ui } = JSON.parse(readFileSync(new URL('../content/copy.json', import.meta.url), 'utf8'));
const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch();
const problems = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok     ' : 'FAILED '} ${what}`);
  if (!ok) problems.push(what);
};

async function open(state, [width, height] = [1280, 720], text = 1) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(`${state}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${state}: ${e}`));
  await page.addInitScript(() => {
    const pad = { connected: true, mapping: 'standard', id: 'test', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.pad = pad;
    navigator.getGamepads = () => (window.plugged ? [pad] : []);
  });
  await page.goto(`${server.resolvedUrls.local[0]}pipeline/capture/uiLab.html?state=${state}&text=${text}`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60_000 });
  await page.waitForTimeout(300);
  return page;
}
const focus = (page) => page.evaluate(() => {
  const n = document.activeElement;
  return n === document.body ? '' : n.dataset.name ?? (n.getAttribute('aria-label') || n.closest('label')?.textContent || n.textContent);
});
/** A dialog says that it closed a moment after the key, so give it up to two seconds. */
const soon = async (ask) => { for (let i = 0; i < 40; i++) { if (await ask()) return true; await new Promise((done) => setTimeout(done, 50)); } return false; };
const heading = (page) => page.evaluate(() => [...document.querySelectorAll('dialog[open]')].at(-1)?.querySelector('h2').textContent ?? '');
const seen = (page) => page.evaluate(() => {
  const { left, top, right, bottom } = document.activeElement.getBoundingClientRect();
  return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && right > left;
});

{
  const page = await open('title'), press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
  check(await focus(page) === ui.title_screen.cta_continue, 'the title starts at Continue');
  const passed = [await focus(page)];
  for (let i = 0; i < 6; i++) { await press('ArrowDown'); passed.push(await focus(page)); }
  check(new Set(passed).size === 7 && passed.at(-1) === ui.credits.title, `down goes through all lines: ${passed.join(', ')}`);
  await press('ArrowUp', 'Enter');
  check(await heading(page) === ui.title_screen.cta_settings, 'Enter opens the settings');
  check((await focus(page)).startsWith('Balanced'), `which start at the chosen quality: ${await focus(page)}`);
  await press('ArrowRight');
  check(await focus(page) === ui.settings.quality_cinematic, 'right chooses the next quality');
  await press('ArrowDown');
  const volume = () => page.evaluate(() => document.activeElement.value), before = await volume();
  await press('ArrowLeft', 'ArrowLeft');
  check(Math.abs(before - (await volume()) - 0.1) < 1e-6, `left turns the music down: ${before} to ${await volume()}`);
  const rows = [];
  const last = await page.evaluate(() => document.querySelectorAll('.settings :is(.row, section > div > .choices)').length - 1);
  for (const way of ['ArrowDown', 'ArrowUp']) for (let i = 0; i < last - 1; i++) { await press(way); rows.push(await page.evaluate(() => document.activeElement.closest('.settings :is(.row, .choices)') ? [...document.querySelectorAll('.settings :is(.row, section > div > .choices)')].indexOf(document.activeElement.closest('.settings :is(.row, section > div > .choices)')) : -1)); }
  const down = Array.from({ length: last - 1 }, (_, i) => i + 2);
  check(rows.join() === [...down, ...down.map((i) => i - 1).reverse()].join(), `up and down leave no row out: ${rows}`);
  for (let i = 0; i < last && await focus(page) !== ui.controls.title; i++) await press('ArrowDown');
  await press('Enter');
  check(await heading(page) === ui.controls.title, 'and on to the controls');
  await page.focus('[data-name="air.beat"]');
  await press('Enter', 'KeyX');
  const cap = () => page.evaluate(() => document.querySelector('[data-name="air.beat"] kbd').textContent);
  check(await cap() === 'X' && await focus(page) === 'air.beat', 'a key can be changed, and the focus stays');
  await press('Enter', 'Escape');
  check(await soon(async () => await cap() === 'X' && await heading(page) === ui.controls.title), 'Escape only gives up the change');
  await press('Escape');
  check(await soon(async () => await heading(page) === ui.title_screen.cta_settings && await focus(page) === ui.controls.title), 'Escape goes back one step, to where one was');
  await press('Escape');
  check(await soon(async () => await heading(page) === '' && await focus(page) === ui.title_screen.cta_settings), 'and back to the title');
  await page.context().close();
}
{
  const page = await open('pause');
  await page.evaluate(() => { window.plugged = true; });
  const push = async (i) => {
    await page.evaluate((b) => { window.pad.buttons[b].pressed = true; }, i);
    await page.waitForTimeout(80);
    await page.evaluate((b) => { window.pad.buttons[b].pressed = false; }, i);
    await page.waitForTimeout(80);
  };
  await push(13); await push(13); await push(13);
  check(await focus(page) === ui.pause.controls, `the gamepad moves down: ${await focus(page)}`);
  await push(0);
  check(await heading(page) === ui.controls.title, 'its lower face button opens');
  check(await page.evaluate((name) => [...document.querySelectorAll('.tabs button')].find((b) => b.textContent === name).getAttribute('aria-pressed'), ui.controls.gamepad) === 'true', 'the controls show the gamepad first');
  await push(1);
  check(await soon(async () => await heading(page) === ui.pause.title && await seen(page)), 'its right face button goes back');
  await push(1);
  check(await soon(async () => await heading(page) === ''), 'and out of the pause');
  await page.context().close();
}
for (const state of ['settings', 'controls', 'credits', 'armory', 'journal']) {
  const page = await open(state), first = await focus(page);
  let lost = 0, last = first, steps = 0;
  for (; steps < 60; steps++) {
    await page.keyboard.press('ArrowDown');
    if (!(await focus(page)) || !(await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(), d = document.activeElement.closest('dialog')?.getBoundingClientRect(); return !!d && r.top < d.bottom && r.bottom > d.top; }))) lost++;
    const now = await focus(page);
    if (now === last) break;
    last = now;
  }
  check(first && !lost, `${state}: the focus stays in sight, from ${first} to ${last} in ${steps} steps`);
  await page.context().close();
}
{
  // A control without a name is worse than none
  const nameless = [];
  let counted = 0;
  for (const state of ['title', 'title_new', 'title_free', 'ask', 'settings', 'controls', 'controls_pad', 'credits', 'pause', 'stable', 'armory', 'armory_locked', 'journal']) {
    const page = await open(state);
    const found = await page.evaluate(() => {
      const shown = (n) => n.checkVisibility({ visibilityProperty: true }), text = (n) => (n?.innerText ?? '').trim(), wrong = [];
      const all = [...document.querySelectorAll('.row, button, input, [role="radiogroup"], h2, h3')].filter(shown);
      for (const n of all) {
        // Rows and headings have to be read. A button may be a picture if it says its name to those who cannot see it
        const name = n.matches('.row') ? text(n.querySelector('.what') ?? n) : n.matches('h2, h3') ? text(n) : n.matches('button') ? text(n) || (n.querySelector('svg, img') && n.getAttribute('aria-label')) : n.getAttribute('aria-label') || text(n.closest('label'));
        if (!name || /GEMINI_COPY|undefined|^\[/.test(name)) wrong.push(`${n.tagName.toLowerCase()}.${n.className} "${name ?? ''}"`);
      }
      return { wrong, count: all.length };
    });
    counted += found.count;
    nameless.push(...found.wrong.map((w) => `${state}: ${w}`));
    await page.context().close();
  }
  check(counted > 100 && !nameless.length, `${counted} rows, buttons and headings of the menus all have a name${nameless.map((n) => `\n        ${n}`).join('')}`);
}
{
  const page = await open('steady'), session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const count = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])).LayoutCount;
  const from = await count();
  const frames = await page.evaluate(() => window.play(240));
  const spent = await count() - from;
  check(spent <= 10, `${frames} frames of flight, fight and story lay the page out ${spent} times`);
  await page.context().close();
}
// Nothing lies over anything else, nothing leaves the picture, and there is one line to read
const GAME = ['flight', 'flight_warn', 'flight_news', 'fight', 'fight_press', 'fight_low', 'story_goal', 'story_edge', 'story_speech', 'story_talk', 'story_pad', 'story_lynx', 'story_raid', 'story_card', 'hurry', 'hurry_walk', 'hurry_air', 'hurry_trial', 'hurry_fight', 'hurry_lynx', 'boss', 'lesson_talk', 'lesson_walk', 'watch_calm', 'watch_near', 'bout', 'trial_brief', 'trial_run', 'trial_first', 'trial_won', 'trial_lost', 'shop', 'shop_poor'];
const looks = GAME.flatMap((state) => [[1280, 720], [1440, 900], [2560, 1440]].flatMap((size) => [1, 1.2, 1.4].map((text) => [state, size, text]))), bad = [];
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let look; (look = looks.shift());) {
    const page = await open(...look);
    await page.waitForTimeout(500);
    const found = await page.evaluate(() => {
      const READ = '.mission, .speech, .prompt:not(.wordless, .skip), .notice span, .place span, .card, .brief', PANELS = `${READ}, .instruments, .vitals, .tally, .eye, .bout, .board, .outcome, .purse, .tag, .great, .skip, .prompt.wordless`;
      const seen = (n) => { for (let up = n; up; up = up.parentElement) if (Number(getComputedStyle(up).opacity) < 0.1) return false; return !!n.textContent || !!n.children.length; };
      const boxes = [...document.querySelectorAll(PANELS)].filter(seen).map((n) => {
        // The words themselves, and not the empty width of their block
        const range = document.createRange(), key = n.matches('.wordless') && n.querySelector('kbd');
        range.selectNodeContents(n);
        if (key) range.setEndAfter([...n.querySelectorAll('kbd')].at(-1));
        const { left, top, right, bottom } = n.matches(`${READ}, .wordless`) ? range.getBoundingClientRect() : n.getBoundingClientRect();
        return { name: n.className || n.parentElement.className, read: n.matches(READ), left, top, right, bottom };
      }).filter((b) => b.right - b.left > 1);
      const wrong = [];
      boxes.forEach((a, i) => {
        if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight) wrong.push(`${a.name} leaves the picture`);
        for (const b of boxes.slice(i + 1)) if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) wrong.push(`${a.name} lies over ${b.name}`);
      });
      const lines = boxes.filter((b) => b.read);
      if (lines.length > 1) wrong.push(`${lines.length} lines to read: ${lines.map((b) => b.name).join(' and ')}`);
      return { wrong, count: boxes.length };
    });
    if (found.wrong.length || !found.count) bad.push(`${look[0]} at ${look[1].join('x')}, text ${look[2]}: ${found.wrong.join('; ') || 'nothing to see'}`);
    await page.context().close();
  }
}));
check(!bad.length, bad.length ? `panels:\n        ${bad.join('\n        ')}` : `in ${GAME.length} moments of the game, at three sizes and three text sizes, no panel covers another and there is one line to read`);

await browser.close();
await server.close();
console.log(problems.length ? `\nmenu test failed:\n${problems.join('\n')}` : '\nmenu test passed');
process.exit(problems.length ? 1 : 0);
