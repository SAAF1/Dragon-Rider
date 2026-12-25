/**
 * Plays a scene in exact steps of 1/60 s, as a fast computer does, and looks for things that shake: the test machine draws about one
 * picture a second and never sees what trembles at sixty.
 *
 *   node pipeline/capture/shake.mjs --scene a1_hatch [--jump 5] [--fps 60] [--seconds 8] [--keys KeyW] [--pictures 8 --on 4 --at 2] [--dist dist] [--out renders/shake] [--track file.json]
 *
 * Prints what turned back and forth between frames (Kael, the camera, Vael, and the heads of people and dragons: slow ones only, since a head that nods quickly also turns back). With pictures, writes that many consecutive frames, from second <at> of step <on>.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { towards } from '../../tests/story.play.mjs';
import { pretendMouse } from '../../tests/mouse.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: Object.fromEntries(Object.entries({ scene: 'a1_hatch', jump: '', fps: '60', seconds: '8', keys: '', pictures: '0', at: '2', on: '0', dist: 'dist', out: 'renders/shake', width: '640', look: 'pictures', feet: '', track: '', quality: 'performance' }).map(([k, d]) => [k, { type: 'string', default: d }])) });
const out = join(ROOT, args.out), fps = Number(args.fps), copy = JSON.parse(readFileSync(join(ROOT, 'content/copy.json'), 'utf8'));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const server = await preview({ root: ROOT, build: { outDir: args.dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const small = { width: 128, height: 72 }, page = await browser.newPage({ viewport: small });
await pretendMouse(page);
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
page.on('pageerror', (e) => console.error(e));
await page.addInitScript(([scene, quality]) => {
  localStorage.setItem('dragonsky.settings', JSON.stringify({ quality }));
  localStorage.setItem('dragonsky.story', JSON.stringify({ scene }));
}, [args.scene, args.quality]);
await page.goto(`${server.resolvedUrls.local[0]}?film&probe=0&renderer=webgl`);
await page.waitForSelector('main.title', { timeout: 150_000 });
/** Draw one picture and wait for it: the software renderer falls behind without a word and hoards what it still has to draw. */
const draw = (dt) => page.evaluate(async (d) => {
  await window.__STEP__(d);
  const gl = document.querySelector('canvas').getContext('webgl2');
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return window.__STORY__?.();
}, dt);
await draw(0.05);
await page.evaluate((text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text).click(), copy.ui.title_screen.cta_continue);
await page.waitForFunction(() => window.__STORY__?.(), null, { timeout: 240_000, polling: 200 });
await page.evaluate(() => window.__ADVANCE__(40));
if (args.jump) await page.evaluate((n) => window.__JUMP__(n), Number(args.jump));

const track = [], held = new Set();
const hold = async (keys) => {
  for (const k of [...held]) if (!keys.includes(k)) { held.delete(k); await page.keyboard.up(k); }
  for (const k of keys) if (!held.has(k)) { held.add(k); await page.keyboard.down(k); }
};
let before, asked = 0, since = 0, taken = 0;
const total = Math.round(Number(args.seconds) * fps), first = Math.round(Number(args.at) * fps), pictures = Number(args.pictures), on = Number(args.on);
for (let i = 0; i < total && !(pictures && taken >= pictures); i++) {
  const ready = pictures > 0 && before?.step === on, shown = ready && since >= first;
  if (shown && !taken && args.look === 'pictures') await page.setViewportSize({ width: Number(args.width), height: Math.round((Number(args.width) * 9) / 16) });
  // Drawing is slow and moves nothing, so only the frames that are kept, and some before them, are drawn
  const s = shown || (ready && since >= first - 6) ? await draw(1 / fps) : await page.evaluate((d) => window.__ADVANCE__(1, d), 1 / fps);
  if (!s) break;
  if (shown && args.look === 'numbers') taken++;
  else if (shown) await page.screenshot({ path: join(out, `${String(taken++).padStart(3, '0')}.png`), timeout: 120_000 });
  since++;
  if (s.scene !== before?.scene || s.step !== before?.step) { since = 0; console.log(`${(i / fps).toFixed(2)} s: ${s.scene} step ${s.step}`); }
  // Walk where the scene wants Kael, and do what it asks for a second after it asks. Not while the pictures are being taken
  asked = s.hint && !ready ? asked + 1 : 0;
  if (asked === fps) await page.keyboard.press(s.hint[0]);
  if (i % 6 === 0) await hold(args.keys ? args.keys.split(',') : s.goal && !s.still && s.mode === 'walk' && Math.hypot(s.goal.x - s.at.x, s.goal.z - s.at.z) > 2 ? towards(s, s.goal, false) : []);
  before = s;
  track.push({ drawn: shown, triangles: s.triangles, drawCalls: s.drawCalls, step: s.step, still: s.still, scene: s.scene, Kael: s.at, camera: s.camera, ...s.seen, Vael: s.chick && { x: s.chick.x, y: s.chick.y, z: s.chick.z } });
  if (args.feet && i % (fps * 2) === 0 && s.chick) console.log(`step ${s.step}: Vael ${((s.chick.y - s.chick.floor) * 100).toFixed(1)} cm above the ground, lowest toe ${((Math.min(...s.chick.paws) - s.chick.floor) * 100).toFixed(1)} cm, Kael ${((s.at.y - s.chick.floor) * 100).toFixed(1)} cm`);
}
await browser.close();
await server.close();

/** Turned round between one frame and the next: moved one way by over a fiftieth of a millimetre, then back the other way. */
let found = false;
for (const who of ['Kael', 'camera', 'Vael', 'KaelFace', 'Soren', 'Astrid', 'VaelHead', 'Cinder']) for (const axis of ['x', 'y', 'z']) {
  const turns = {};
  for (let i = 2; i < track.length; i++) {
    const [a, b, c] = [track[i - 2][who], track[i - 1][who], track[i][who]];
    if (!a || !b || !c) continue;
    const there = b[axis] - a[axis], back = c[axis] - b[axis];
    if (Math.abs(there) < 2e-5 || Math.abs(back) < 2e-5 || there * back > 0) continue;
    const key = `${track[i].scene} step ${track[i].step} ${track[i].still ?? 'free'}`;
    (turns[key] ??= { times: 0, most: 0 }).times++;
    turns[key].most = Math.max(turns[key].most, Math.min(Math.abs(there), Math.abs(back)));
  }
  for (const [key, { times, most }] of Object.entries(turns)) if (times > 5) { found = true; console.log(`SHAKES  ${who} ${axis}: ${times} times, up to ${(most * 1000).toFixed(2)} mm, in ${key}`); }
}
/** The camera moved by a stride while Kael hardly moved. A cut in a film scene does that on purpose, so only where the player walks freely. */
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
for (let i = 1; i < track.length; i++) {
  const a = track[i - 1], b = track[i];
  if (a.step !== b.step || a.still || b.still || !a.Kael || !b.Kael) continue;
  const far = apart(a.camera, b.camera);
  if (far > 0.4 && apart(a.Kael, b.Kael) < 0.3) { found = true; console.log(`LEAPS   camera: ${far.toFixed(2)} m in one frame at ${(i / fps).toFixed(2)} s, ${b.scene} step ${b.step}, Kael at ${['x', 'y', 'z'].map((k) => b.Kael[k].toFixed(2)).join(', ')}`); }
}
if (args.track) writeFileSync(args.track, JSON.stringify(track));
const costs = track.filter((t) => t.drawn).map((t) => `${Math.round(t.triangles / 1000)}k/${t.drawCalls}`);
if (costs.length) console.log(`drawn: ${costs.filter((c, i) => c !== costs[i - 1]).join(' ')}`);
console.log(found ? 'something shakes' : `steady over ${track.length} frames`);
process.exit(found ? 1 : 0);
