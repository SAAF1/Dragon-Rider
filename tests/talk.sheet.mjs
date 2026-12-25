/**
 * Plays one talk and writes a contact sheet: a picture in the middle of every line and every silence, with who, how and how long.
 *
 *   npx vite build && npm run -s talk -- --scene a2_horn [--step 2] [--every 1.8] [--only 03,04] [--size 1280x720 --quality balanced --frames 4]
 *
 *   npx vite build && npm run -s talk -- --scene a2_tithe --only 03 --strip 2 [--after 0.5]
 *
 * --strip films each chosen line instead: so many seconds of it, one picture every 0.1 s of game time, cut to the face in the middle, laid
 * out in rows of five as renders/talk/<scene>_<line>_strip.jpg. For judging motion, which no single picture shows. --face halvard makes that
 * face fill the picture, from where the shot has its camera.
 *
 * The defaults are for a quick look: without a GPU a large picture takes most of a minute. --workers 2 shares the work between two browsers of 5 to 7 GB each.
 * Writes renders/talk/<scene>.jpg, <scene>.json with the timing, and the single pictures.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { preview } from 'vite';
import { follow } from './pilot.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { values: args } = parseArgs({ options: {
  scene: { type: 'string' }, step: { type: 'string' }, every: { type: 'string', default: '1.8' }, only: { type: 'string' }, size: { type: 'string', default: '640x360' }, quality: { type: 'string', default: 'performance' }, workers: { type: 'string', default: '1' },
  out: { type: 'string', default: 'renders/talk' }, dist: { type: 'string', default: 'dist' }, frames: { type: 'string', default: '2' }, longest: { type: 'string', default: '110' }, strip: { type: 'string' }, after: { type: 'string', default: '0' }, crop: { type: 'string', default: '1' }, offset: { type: 'string', default: '0' }, face: { type: 'string' },
} });
/** Where the talking begins, for scenes that open in the air. */
const BEGINS = { a2_horn: 2 };
const { scene } = args, step = Number(args.step ?? BEGINS[scene] ?? 0), every = Number(args.every), only = args.only?.split(',');
const out = join(ROOT, args.out), [width, height] = args.size.split('x').map(Number), copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
rmSync(join(out, scene), { recursive: true, force: true });
mkdirSync(join(out, scene), { recursive: true });
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const workers = Number(args.workers), shots = [];
let failed = false;

/** The sheet: three in a row, each with its facts underneath. Written anew after every picture. */
async function lay() {
shots.sort((a, b) => a.n - b.n);
const W = 640, H = Math.round((W * height) / width), FOOT = 44, COLUMNS = 3, rows = Math.ceil(shots.length / COLUMNS);
const escape = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const tiles = await Promise.all(shots.map(async (shot, i) => {
  const words = shot.who ? [`${shot.label} ${shot.who} to ${shot.to} | ${shot.shot} of ${shot.on} | ${shot.mood}, ${shot.voice}, ${shot.gesture}`, `at ${shot.at} s: ${shot.before} + ${shot.seconds} + ${shot.after} s${shot.answer ? ` | Vael: ${shot.answer}` : ''}`] : ['no words', `at ${shot.at} s`];
  const foot = Buffer.from(`<svg width="${W}" height="${FOOT}"><rect width="100%" height="100%" fill="#181b1f"/>${words.map((w, k) => `<text x="8" y="${17 + k * 18}" font-family="sans-serif" font-size="14" fill="#e8dcc4">${escape(w)}</text>`).join('')}</svg>`);
  const x = (i % COLUMNS) * W, y = Math.floor(i / COLUMNS) * (H + FOOT);
  return [{ input: await sharp(shot.file).resize(W, H).toBuffer(), left: x, top: y }, { input: foot, left: x, top: y + H }];
}));
if (shots.length) await sharp({ create: { width: W * COLUMNS, height: rows * (H + FOOT), channels: 3, background: '#0d0f11' } }).composite(tiles.flat()).jpeg({ quality: 86 }).toFile(join(out, `${scene}.jpg`));
writeFileSync(join(out, `${scene}.json`), JSON.stringify(shots.map(({ file, ...facts }) => (void file, facts)), null, 1));
}

async function work(mine) {
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 128, height: 72 } });
page.on('console', (m) => { if (m.type() === 'error') { failed = true; console.error(m.text()); } });
page.on('pageerror', (e) => { failed = true; console.error(e); });
// The software renderer falls behind without a word and hoards what it still has to draw. Wait for it on every frame
await page.addInitScript(() => {
  const later = window.requestAnimationFrame.bind(window), pixel = new Uint8Array(4);
  window.requestAnimationFrame = (call) => later((t) => {
    call(t);
    const gl = window.__STORY__ && document.querySelector('canvas')?.getContext('webgl2');
    gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  });
});
await page.addInitScript(([scene, quality]) => {
  localStorage.setItem('dragonsky.settings', JSON.stringify({ quality }));
  localStorage.setItem('dragonsky.story', JSON.stringify({ scene }));
}, [scene, args.quality]);
await page.goto(`${server.resolvedUrls.local[0]}?probe=1&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 150_000 });
const pace = (steps, turns) => page.evaluate(([s, t]) => Object.assign(window.__PACE__, { steps: s, turns: t }), [steps, turns]);
await page.waitForTimeout(600); // buildings are placed on the first drawn frame
await pace(0, 1e9);
await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_continue);
await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 120_000, polling: 200 });
const draw = (n) => page.evaluate(async (count) => {
  const gl = document.querySelector('canvas').getContext('webgl2');
  for (let i = 0; i < count; i++) { await new Promise(requestAnimationFrame); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
}, n);
const advance = (n = 1) => page.evaluate((k) => window.__ADVANCE__(k), n);
let s = await advance();
if (step) {
  while (s.phase !== 'playing') s = await advance();
  // Act IV fetches its cast in a step of its own, which cannot be left out
  if (scene.startsWith('a4_')) while (s.step < 1) s = await advance();
  await page.evaluate((n) => window.__JUMP__(n), step);
  while (s.step !== step) s = await advance();
}
// Once: every change of size makes the software renderer hoard memory
await page.setViewportSize({ width, height });
console.log(`begins after ${Math.round(performance.now() / 1000)} s`);
const began = s.clock, held = new Set();
/** Moments so far. Each worker takes every so manyth. */
let count = 0, still = 0, blocked = -9;
/** The last picture: which cue, and when. */
let taken = -1, last = -9;
const picture = async (label, facts) => {
  const n = count++;
  if (n % workers !== mine) return;
  await pace(0, 1);
  // Faces only move while they are drawn, so show them one picture and let them live for half a second
  await draw(1);
  await advance(8);
  await draw(Number(args.frames));
  await pace(0, 1e9);
  const png = await page.screenshot({ timeout: 60_000 });
  const { triangles, drawCalls } = await page.evaluate(() => window.__STORY__());
  // COST=600000 lists what is drawn in every picture with more triangles than that, or with more than 150 draws, by the group it belongs to
  if (process.env.COST && (triangles > Number(process.env.COST) || drawCalls > 150)) console.log(await page.evaluate(() => {
    const groups = {};
    for (const c of window.__COST__()) { const g = groups[c.name.split('<').slice(-2).join('<')] ??= { n: 0, triangles: 0, layers: {} }; g.n++; g.triangles += Math.round(c.triangles); g.layers[c.layers] = (g.layers[c.layers] ?? 0) + 1; }
    return Object.entries(groups).sort((a, b) => b[1].n - a[1].n).slice(0, 26).map(([k, g]) => `${g.n} ${k} ${g.triangles} ${JSON.stringify(g.layers)}`).join('\n');
  }));
  const file = join(out, scene, `${String(n).padStart(2, '0')}_${label}.jpg`);
  await sharp(png).jpeg({ quality: 88 }).toFile(file);
  const shot = { n, file, label, triangles, drawCalls, ...facts };
  shots.push(shot);
  await lay();
  console.log(Math.round(performance.now() / 1000), JSON.stringify({ ...shot, file: undefined }));
};
/** One picture every tenth of a second, from the beginning of the words. crop: how much of the picture's height each shows, offset: how far to the right, in its widths. */
const strip = async (label) => {
  const frames = Math.round(Number(args.strip) * 10) + 1, tile = 384, tall = Math.round(height * Number(args.crop)), tiles = [];
  // The loop may only run while a picture is wanted: whatever else it draws piles up in memory
  const show = async (n) => { await pace(0, 1); await draw(n); await pace(0, 1e9); };
  if (args.face) await page.addStyleTag({ content: 'body *:not(canvas):not(:has(canvas)) { visibility: hidden !important }' }); // no words over the mouth
  await page.evaluate((who) => { window.__PACE__.face = who; }, args.face);
  await show(1);
  for (let i = 0; i < Number(args.after) * 20; i++) { await advance(1); if (i % 4 === 0) await show(1); }
  await show(1);
  for (let i = 0; i < frames; i++) {
    if (i) { await advance(2); await show(1); }
    if (process.env.TRACE) console.log(Math.round(performance.now() / 1000), `picture ${i}`);
    const png = await page.screenshot({ timeout: 60_000 });
    const left = Math.max(0, Math.min(width - tall, Math.round((width - tall) / 2 + Number(args.offset) * width)));
    const now = await page.evaluate(() => window.__STORY__());
    const text = Buffer.from(`<svg width="${tile}" height="22"><rect width="100%" height="100%" fill="#181b1f"/><text x="6" y="16" font-family="sans-serif" font-size="13" fill="#e8dcc4">${(now.cue?.t ?? 0).toFixed(2)} s ${now.cue?.part ?? ''} ${now.cue?.mood ?? ''}</text></svg>`);
    const x = (i % 5) * tile, y = Math.floor(i / 5) * (tile + 22);
    tiles.push({ input: await sharp(png).extract({ left, top: Math.max(0, Math.round((height - tall) * 0.3)), width: tall, height: tall }).resize(tile, tile).toBuffer(), left: x, top: y }, { input: text, left: x, top: y + tile });
    if (i % 5 === 4 || i === frames - 1) {
      const file = join(out, `${scene}_${label}_strip.jpg`);
      await sharp({ create: { width: tile * 5, height: (Math.floor(i / 5) + 1) * (tile + 22), channels: 3, background: '#0d0f11' } }).composite(tiles).jpeg({ quality: 86 }).toFile(file);
      console.log(Math.round(performance.now() / 1000), `${i + 1} of ${frames}: ${file}`);
    }
  }
  await page.evaluate(() => { delete window.__PACE__.face; });
  await pace(0, 1e9);
};
const filmed = new Set();
while (s && s.scene === scene && s.phase !== 'over' && s.clock - began < Number(args.longest)) {
  const { cue } = s, at = +(s.clock - began).toFixed(2);
  // Say so when the camera stands in rock or timber: once for each picture
  if (s.cameraClear < 0.15 && s.phase === 'playing' && at - blocked > 1) { blocked = at; console.log(`camera inside something at ${at} s, step ${s.step}, cue ${cue?.id ?? '-'}: ${s.cameraClear.toFixed(2)} m, at ${Object.values(s.eye).map((v) => v.toFixed(1))}`); }
  if (s.phase === 'playing' || s.phase === 'opening') {
    if (args.strip && cue?.text && cue.part === 'line' && (!only || only.includes(cue.id)) && !filmed.has(cue.id)) {
      filmed.add(cue.id);
      console.log(Math.round(performance.now() / 1000), `films ${cue.id}`);
      await strip(cue.id);
      if (only && filmed.size === only.length) break;
    } else if (!args.strip && cue && cue.count !== taken) {
      const now = cue.text ? cue.part === 'line' && cue.t > cue.seconds * 0.45 : cue.part === 'after' && cue.t > cue.after * 0.5;
      if (now) {
        taken = cue.count; last = s.clock;
        const { id, who, to, on, shot, mood, voice, gesture, before, seconds, after, answer, overlap } = cue;
        if (!only || only.includes(id)) await picture(id, { at, step: s.step, who, to, on, shot, mood, voice, gesture, before: +before.toFixed(2), seconds: +seconds.toFixed(2), after: +after.toFixed(2), ...(answer && { answer }), ...(overlap && { overlap }) });
      }
    } else if (!args.strip && s.filmed && s.clock - last > every && (!cue || (cue.part === 'after' && cue.t > 0.5))) {
      last = s.clock;
      if (!only || only.includes('beat')) await picture('beat', { at, step: s.step });
    }
  }
  // Where the film waits for a key, the player takes a moment to look first
  still = s.filmed && s.hint && !s.speaking ? still + 1 : 0;
  const keys = still > 50 && still % 8 < 4 ? [s.hint[0]] : follow(s);
  for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
  for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
  s = await advance();
}
await browser.close();
}
await Promise.all(Array.from({ length: workers }, (_, i) => work(i)));
await server.close();

console.log(`${shots.length} pictures in ${args.out}/${scene}.jpg`);
process.exit(failed ? 1 : 0);
