/**
 * Sheets of a person's face in the game's own renderer and light.
 *
 *   node pipeline/blender/characters/face.mjs kael moods            every mood, from ahead and from the side
 *   node pipeline/blender/characters/face.mjs kael speech           the shapes of the mouth, then moments of a spoken line
 *   node pipeline/blender/characters/face.mjs kael eyes             blinking and looking about
 *   node pipeline/blender/characters/face.mjs kael crowd            several people one after another, to see that none wears another's face
 *   node pipeline/blender/characters/face.mjs villager_a folk       as the crowd in the background draws them
 *   node pipeline/blender/characters/face.mjs kael far              the second level of detail, enlarged
 *   node pipeline/blender/characters/face.mjs kael light            rest in several lights, near and at the second level of detail
 *   node pipeline/blender/characters/face.mjs kael shapes a,b,c     single shapes
 *
 * Add --big for pictures twice as wide, --webgpu for the other backend.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const flags = process.argv.filter((a) => a.startsWith('--')), gpu = flags.includes('--webgpu');
const [name = 'kael', kind = 'moods', wanted] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
/** Height and depth of the eyes, metres. */
const EYES = { kael: [1.567, 0.085], halvard: [1.69, 0.09], soren: [1.68, 0.09], astrid: [1.59, 0.09], villager_c: [1.55, 0.09], villager_d: [1.68, 0.09], villager_a: [1.68, 0.09], villager_b: [1.55, 0.09] }[name];
const [y, z] = EYES;
/** degrees round to the figure's left, metres away, and how many centimetres below the eyes the middle of the picture lies */
const view = (turn, far = 1.5, below = 3.5, lens = 9.5, rise = 0) => {
  const a = (turn * Math.PI) / 180;
  return { from: [Math.sin(a) * far, y - below / 100 + rise, z - 0.05 + Math.cos(a) * far], at: [0, y - below / 100, z - 0.05], lens };
};
let size = flags.includes('--big') ? 640 : 330, columns = 5, views;
const MOODS = ['calm', 'warm', 'amused', 'awed', 'proud', 'afraid', 'angry', 'grieving', 'strained'];
if (kind === 'moods') {
  const list = wanted ? wanted.split(',') : MOODS;
  columns = Math.min(list.length, 9);
  views = [8, 42].flatMap((turn) => list.map((mood) => ({ ...view(turn, 1.5, 3.5, wanted ? 7 : 9.5), wants: { mood, strength: 1 } })));
  if (!wanted) size = Math.min(size, 330);
} else if (kind === 'speech') {
  const text = 'Look at those amber eyes. You survived the fall, little one!', whole = 4.2;
  columns = 7;
  const near = view(20, 1.5, 6.5, 6.5);
  views = [{ jaw: 9 }, { stretch: 0.6, jaw: 2.6, lower_down: 0.2 }, { round: 0.8, jaw: 2.8 }, { funnel: 0.75, jaw: 1.4 }, { press: 0.6 }, { tuck: 0.85, jaw: 1.6, lip_up: 0.2 }, { lip_up: 0.8 }].map((shapes) => ({ ...near, shapes }));
  views.push(...Array.from({ length: 14 }, (_, i) => ({ ...near, wants: { speaking: 0.8 }, line: [text, whole, Number((0.1 + i * 0.09).toFixed(2))] })));
} else if (kind === 'eyes') {
  columns = 5;
  const near = view(12, 1.5, 0.2, 5);
  const look = (x, up) => [x, y + up, z + 1.5];
  views = [{}, { shapes: { blink_L: 0.5, blink_R: 0.5, blink_mid_L: 1, blink_mid_R: 1 } }, { shapes: { blink_L: 1, blink_R: 1 } }, { shapes: { wide_L: 1, wide_R: 1 } }, { shapes: { squint_L: 1, squint_R: 1 } },
    { look: look(0.75, 0) }, { look: look(-0.75, 0) }, { look: look(0, 0.5) }, { look: look(0, -0.65) }, { look: [0.05, y, z + 0.35] }].map((v) => ({ ...near, ...v }));
} else if (kind === 'light') {
  columns = 4;
  views = [...['noon', 'gold', 'behind', 'storm'].map((light) => ({ ...view(25), light })), ...['noon', 'gold', 'behind', 'storm'].map((light) => ({ ...view(25), light, level: 1, wants: { mood: 'amused' } }))];
} else if (kind === 'shapes') {
  const list = wanted.split(',');
  columns = list.length;
  views = [8, 42].flatMap((turn) => list.map((s) => ({ ...view(turn), shapes: Object.fromEntries(s.split('+').map((k) => { const [shape, share = '1'] = k.split(':'); return [shape, Number(share)]; })) })));
} else if (kind === 'portrait') { // Kael from where the picture in the art bible was taken
  columns = 2;
  size = 800;
  views = [{ from: [0.3424, 1.5382, 0.821], at: [-0.0425, 1.4976, -0.1011], lens: 32.3, look: [0.1, 1.55, 3] }, { ...view(22, 0.8, 4, 15), look: [0.1, 1.55, 3] }];
} else if (kind === 'far') { // the second level of detail, enlarged
  columns = 4;
  views = [{ wants: { strength: 0 } }, { wants: { strength: 0 }, shapes: { smile_L: 1, smile_R: 1 } }, { shapes: { jaw: 8 } }, { wants: { mood: 'amused' } }].map((v) => ({ ...view(25), level: 1, ...v }));
} else if (kind === 'folk') { // villagers as the crowd in the background draws them
  columns = 4;
  views = [[25, 1.5], [90, 2.2], [25, 1.5, 1], [25, 5]].map(([turn, far, level]) => ({ ...view(turn, far, 3.5, (9.5 * 1.5) / far), level, name: `${name}_crowd` }));
} else if (kind === 'crowd') {
  columns = 4;
  const tall = { kael: 1.567, astrid: 1.613, halvard: 1.713, villager_a: 1.681 };
  views = [['kael', 'amused'], ['astrid', 'proud'], ['halvard', 'grieving'], ['villager_a', 'awed'], ['villager_a2', 'angry'], ['kael', 'awed', 1], ['kael', 'amused', 1], ['villager_a', 'afraid', 1]].map(([n, mood, level]) => {
    const v = view(25), up = tall[n.replace(/\d$/, '')] - y;
    return { ...v, from: [v.from[0], v.from[1] + up, v.from[2]], at: [0, v.at[1] + up, v.at[2]], name: n, wants: { mood }, level };
  });
}
if (!['crowd', 'folk'].includes(kind)) for (const v of views) v.name = name;
if (!readFileSync(`${ROOT}assets/processed/${name}.glb`)) process.exit(1);

const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(gpu ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'] : [])] });
const page = await browser.newPage({ viewport: { width: size * columns, height: size * Math.ceil(views.length / columns) } });
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !/ReadPixels/.test(m.text()) && console.error(m.text().slice(0, 600)));
page.on('pageerror', (e) => { process.exitCode = 1; console.error(String(e)); });
await page.goto(`${server.resolvedUrls.local[0]}pipeline/blender/characters/look.html${gpu ? '?renderer=webgpu' : ''}`);
await page.waitForFunction(() => window.drawRides, null, { timeout: 60_000 });
await page.evaluate((a) => window.drawFaces(...a), [views, columns, size, size]);
mkdirSync(`${ROOT}renders/faces`, { recursive: true });
const out = `${ROOT}renders/faces/${name}_${kind}${gpu ? '_webgpu' : ''}.jpg`;
writeFileSync(out, await page.screenshot({ type: 'jpeg', quality: 88 }));
console.log(out);
await browser.close();
await server.close();
