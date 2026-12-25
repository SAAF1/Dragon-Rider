/**
 * Pictures of a character in the game's own renderer, to judge its look and every clip.
 *
 *   node pipeline/blender/characters/look.mjs kael face            close-ups
 *   node pipeline/blender/characters/look.mjs kael light           midday, low sun and storm
 *   node pipeline/blender/characters/look.mjs ride fit|harness|moves|light Kael on Vael
 *   node pipeline/blender/characters/look.mjs shell noon           the egg as it breaks, and a fish
 *   node pipeline/blender/characters/look.mjs ignis_maw near|afar|root|wingtip|hide|beat|skin|sun|storm|acts|roar|slam|sweep  a dragon at 1280x720 (--only 0,2: some of them)
 *   node pipeline/blender/characters/look.mjs kael clips walk,run  strips of frames, one clip per row
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const gpu = process.argv.includes('--webgpu');
const [name = 'kael', kind = 'face', wanted, side = 'side'] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--only');
const beast = ['crimson_drake', 'cinder_blood', 'ignis_maw', 'vael'].includes(name);
const riding = name === 'ride' || beast;
const chick = name === 'chick';
const shell = name === 'shell';
const file = readFileSync(`${ROOT}assets/processed/${riding || chick || shell ? 'kael' : name}.glb`);
const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
const facts = JSON.parse(gltf.nodes.find((n) => n.name === `${riding ? 'kael' : name}_rig`)?.extras.clips ?? '{}');
const animal = name.startsWith('crag_');
/** People taller than Kael are seen from as much higher up and further away. */
const tall = { villager_a: 1.82, villager_b: 1.68, astrid: 1.72, halvard: 1.85, soren: 1.82 }[name] / 1.7 || 1;
const FROM = { side: [3.6, 1.1, 0.7], front: [0.9, 1.2, 3.6], other: [-3.0, 1.2, 2.0], back: [-1.5, 1.4, -3.4] };

let views, columns, width, height;
if (kind === 'thing') { // something without a face: five sides and a low sun. wanted: its height and how far away to stand, in metres
  const [high, far] = (wanted ?? '1,3').split(',').map(Number);
  columns = 3;
  [width, height] = [640, 640];
  views = [[25, 'noon'], [90, 'noon'], [160, 'noon'], [250, 'noon'], [40, 'behind'], [60, 'storm']].map(([a, light]) => ({ from: [Math.sin((a * Math.PI) / 180) * far, high * 0.75, Math.cos((a * Math.PI) / 180) * far], at: [0, high / 2, 0], lens: 28, light }));
} else if (kind === 'reach') { // the side of the body under a lifted arm, near and at the second level
  columns = 4; [width, height] = [480, 480];
  const shots = [['kneel_throw', 0.62], ['throw', 0.93], ['hook_throw', 0.6], ['touch', 1]].filter(([c]) => facts[c]);
  views = ['glade', 'noon'].flatMap((light) => shots.map(([clip, time], i) => ({ clip, time, from: [-2.6, 1.3, 0.5], at: [0, clip.startsWith('kneel') ? 0.85 : 1.25, 0], lens: 20, light, level: i % 2 ? 1 : undefined })));
} else if (kind === 'boots') {
  columns = 3; [width, height] = [560, 560];
  views = [['noon', undefined], ['overcast', undefined], ['noon', 1]].map(([light, level]) => ({ from: [0.6, 0.5, -1.7], at: [0, 0.32, 0], lens: 26, light, level }));
} else if (kind === 'pack') { // the folded glider on the back, by day
  columns = 3;
  [width, height] = [640, 640];
  const worn = (clip, time, from, at = [0, 1.15, 0], lens = 30, light = 'noon') => ({ clip, time, wear: ['kael_glider', 'folded', 0], from, at, lens, light });
  views = [worn('idle', 0, [1.2, 1.7, -3.2]), worn('idle', 0, [0, 1.6, -3.4]), worn('idle', 0, [3.4, 1.4, -0.4]), worn('idle', 0, [0.7, 1.5, -1.6], [0, 1.25, -0.1], 34), worn('walk', 0.3, [-1.6, 1.8, -3.0]), worn('run', 0.2, [1.4, 1.7, -3.2], [0, 1.1, 0], 30, 'gold')];
} else if (kind === 'glider') {
  columns = 3;
  [width, height] = [640, 480];
  const on = (clip, time, pack, from, at = [0, 0.95, 0], lens = 34) => ({ clip, time, wear: pack, from, at, lens });
  views = [
    on('glide', 0, ['kael_glider', 'soar', 0], [3.2, 1.6, 3.2]), on('glide', 0.9, ['kael_glider', 'soar', 0.6], [4.4, 1.1, 0.2]), on('glide', 0, ['kael_glider', 'soar', 0], [0.6, 1.0, 1.9], [0, 0.95, 0.4], 40),
    on('glide', 1.8, ['kael_glider', 'soar', 1.2], [-2.2, 2.4, -3.6]), on('idle', 0, ['kael_glider', 'folded', 0], [2.2, 1.6, -3.4], [0, 1.0, 0]), on('walk', 0.3, ['kael_glider', 'folded', 0], [3.4, 1.4, 1.6], [0, 1.0, 0]),
    ...[0.12, 0.25, 0.38].map((t) => on('jump', 0.3 + t, ['kael_glider', 'open', t], [2.2, 1.8, -4.0], [0, 1.1, 0], 40)),
  ];
} else if (shell) {
  columns = 3;
  [width, height] = [640, 520];
  const far = [[0.9, 0.85, 1.9], [0, 0.1, 0]];
  views = [[0, ...far], [0.2, ...far], [0.45, ...far], [3, ...far], [3, [0.5, 0.55, 1.0], [0.05, 0.12, 0]], [3, [-0.5, 0.75, 1.3], [-0.45, 0.05, 0.55], 24]].map(([after, from, at, lens]) => ({ after, from, at, lens, light: kind }));
} else if (chick) {
  columns = 3;
  [width, height] = [640, 520];
  const face = [[0.42, 0.42, 1.25], [0, 0.32, 0.36]], whole = [[1.5, 0.75, 1.7], [0, 0.2, 0.02]];
  const view = ([from, at], more, lens = 24) => ({ from, at, lens, watch: [0.3, 0.45, 1.6], ...more });
  const SETS = {
    look: [view(face, {}), view([[0, 0.36, 1.35], [0, 0.32, 0.36]], {}), view(face, { light: 'gold' }), view(whole, {}), view([[2.3, 0.4, 0.1], [0, 0.22, 0]], {}), view([[-1.3, 0.9, -1.8], [0, 0.2, 0]], {})],
    hide: ['hard', 'glade'].flatMap((light) => [view(face, { light }), view(whole, { light })]),
    pleats: ['glade_30', 'glade_130'].map((light) => view([[-4.6, 1.7, 1.4], [-0.8, 1.2, -1.5]], { age: 1, wants: {}, watch: undefined, light }, 16)),
    // The folded wing of the grown one with the low sun all round it, from where Kael is seen to touch its snout
    round: ['glade_30', 'glade_70', 'glade_130', 'glade_160', 'glade_left', 'glade_far'].map((light) => view([[-4.6, 1.7, 1.4], [0, 1.3, -0.4]], { age: 1, wants: {}, watch: undefined, light }, 40)),
    ground: [[5.2, 2.2, 1.2], [3.4, 2.4, 4.6], [-3.2, 3.2, -4.6], [0.2, 7, -1.5]].flatMap((from, i) => (i < 2 ? [1, 2] : [1]).map((age) => view([from, [0, 1.3, -0.4]], { age, wants: {}, watch: undefined, light: 'glade' }, 46))),
    // Its wings at every stage between folded and open, near enough to touch, and folded from behind and in sleep
    fold: [[{ flutter: 0 }, 3], [{ flutter: 0.35 }, 2.03], [{ flutter: 0.7 }, 2.03], [{ flutter: 1 }, 2.03], [{ flutter: 0 }, 3, [-0.9, 0.75, -1.0]], [{ curl: 1 }, 4]].map(([wants, after, from = [1.25, 0.6, 0.15]]) => view([from, [0, 0.26, -0.05]], { wants, after, watch: undefined, light: 'glade', level: process.argv.includes('--far') ? 1 : 0 })),
    feel: [view(face, { wants: { gape: 1 } }), view(face, { blink: 1 }), view(face, { wants: { tilt: 1 } }), view(whole, { wants: { flutter: 1 }, after: 2.03 }), view(whole, { wants: { crouch: 1 } }), view(whole, { wants: { curl: 1 }, watch: undefined, after: 4 })],
    walk: [1.00, 1.08, 1.16, 1.24, 1.32, 1.40].map((after) => view([[2.2, 0.35, 0.05], [0, 0.2, 0]], { walk: true, after, watch: undefined })),
  };
  // Film strips of the grown one from the side, the camera standing still: walking, turning towards something behind it, lying down and getting up
  const strip = (from, step, more) => Array.from({ length: 12 }, (_, i) => view([[8.5, 1.5, 0.2], [0, 0.85, 0.2]], { age: 1, watch: undefined, still: true, light: 'hard', after: from + i * step, ...more }, 38));
  Object.assign(SETS, { gait: strip(1.1, 0.13, { walk: true }), about: strip(0.1, 0.25, { watch: [-3, 1.5, -6] }), lie: strip(0.05, 0.16, { wants: { curl: 1 } }) });
  if (['gait', 'about', 'lie'].includes(kind)) { columns = 4; [width, height] = [480, 270]; }
  views = SETS[kind];
} else if (riding) {
  columns = 3;
  [width, height] = [640, 480];
  const SEAT = [0, 0.55, 0.36];
  const SETS = {
    fit: [
      { from: [2.6, 1.0, 1.9], at: SEAT }, { from: [0.4, 1.3, 3.2], at: SEAT }, { from: [-2.4, 1.6, -1.6], at: SEAT },
      { from: [0.01, 3.6, 0.3], at: SEAT, lens: 34 }, { from: [1.6, 0.2, 2.0], at: [0.2, 0.1, 0.5], lens: 34 }, { from: [2.2, 1.1, -3.4], at: [0, -0.4, -2.6], lens: 48 },
    ],
    shoulder: [
      { from: [2.2, 1.9, 2.6], at: [0.7, 0.2, 0.1], lens: 34 }, { from: [2.4, -1.0, 1.8], at: [0.5, 0.0, 0.1], lens: 34 }, { from: [1.6, 1.5, -2.6], at: [0.6, 0.2, -0.3], lens: 34 },
      { from: [1.3, 0.75, 3.2], at: [0, 0.35, 1.7], lens: 30 }, { from: [0, 0.9, 3.6], at: [0, 0.35, 1.7], lens: 30 }, { from: [2.4, -1.6, -1.0], at: [0.4, -0.2, -0.2], lens: 34 },
    ],
    moves: [
      { from: [-4, 3, -9], at: [0, 0.4, 0.5], lens: 40 },
      { from: [-1.5, 3, -9.5], lens: 40, still: true, at: [0, 0.6, 0.5], motion: { bank: 45, turnRate: 40, wishRoll: 0.8, load: 1.6, effort: 0.3, beat: 0.2 } },
      { from: [1.5, 3, -9.5], lens: 40, still: true, at: [0, 0.6, 0.5], motion: { bank: -50, turnRate: -45, wishRoll: -0.8, load: 1.8 } },
      { from: [7, 1.2, 2], lens: 34, pitch: -40, motion: { tuck: 1, speed: 52, load: 0.4 } },
      { from: [7, 1.2, 2], lens: 34, pitch: 25, motion: { flare: 1, speed: 10, load: 1.6, beat: 0.1, effort: 0.6 } },
      { from: [5, 1.6, 5], lens: 34, motion: { effort: 1, beat: 0.02, speed: 24 } },
    ],
    wings: [
      { from: [3.4, 3.2, 1.6], at: [2.6, 0.3, -0.6], lens: 46, motion: { speed: 24 } }, { from: [3.2, -3.4, 1], at: [2.6, 0.2, -0.4], lens: 46, motion: { speed: 24 } }, { from: [3.2, -3.4, 1], at: [2.6, 0.2, -0.4], lens: 46, light: 'behind', motion: { speed: 24 } },
      { from: [4, 3, 1], at: [1.4, 0.3, -1.4], lens: 46, motion: { speed: 48, tuck: 1 } }, { from: [4.4, 2.6, 1], at: [1.8, 0.3, -1.2], lens: 46, motion: { speed: 40, tuck: 0.55 } }, { from: [2.6, 1.4, 2.6], at: [1.7, 0.4, 0.2], lens: 40, motion: { speed: 24 } },
    ],
    legs: [
      ...[{ speed: 14, load: 1 }, { speed: 45, load: 1 }, { speed: 9, flare: 1, load: 1.5 }].map((motion) => ({ from: [4.4, -0.5, 0.8], at: [0, -0.2, -0.2], lens: 46, motion })),
      ...[{ speed: 14, load: 1 }, { speed: 45, load: 1 }, { speed: 9, flare: 1, load: 1.5 }].map((motion) => ({ from: [2.6, -2.2, 5], at: [0, -0.2, 0], lens: 42, motion })),
      { from: [-3, -3.4, -4], at: [0, -0.1, -0.4], lens: 46, motion: { speed: 45 } }, { from: [0, -6, 0.1], at: [0, 0, -0.3], lens: 40, motion: { speed: 45 } }, { from: [4.4, -0.5, 0.8], at: [0, -0.2, -0.2], lens: 46, motion: { speed: 50, tuck: 1 } },
    ],
    dragon: [
      { from: [5, 1.5, 9], at: [0, 0.2, 0], lens: 42 }, { from: [9, 0.6, 0], at: [0, 0, -0.5], lens: 48, motion: { effort: 1, beat: 0.25 } }, { from: [1.6, 0.9, 5.4], at: [0, 0.6, 2.2], lens: 30 },
      { from: [-4, 4, -9], at: [0, 0, 0], lens: 48 }, { from: [2, -6, 6], at: [0, 0, 0], lens: 52, light: 'behind' }, { from: [0.5, 12, -0.5], at: [0, 0, -0.6], lens: 50 },
      { from: [7, 1.2, 4], at: [0, 0, 0], lens: 50, pitch: -40, motion: { tuck: 1, speed: 52, load: 0.4 } }, { from: [7, 1.2, 4], at: [0, 0, 0], lens: 50, pitch: 25, motion: { flare: 1, speed: 10, load: 1.6, beat: 0.1, effort: 0.6 } }, { from: [5, 1.5, 9], at: [0, 0.2, 0], lens: 42, light: 'storm' },
    ],
    speed: [
      ...[14, 26, 42].map((speed) => ({ from: [2.7, 1.0, 1.6], at: [0, 0.75, 0.5], lens: 34, motion: { speed } })),
      { from: [1.0, 1.5, -1.6], at: [0, 1.0, 0.5], lens: 34, motion: { speed: 26 } }, { from: [0.6, 1.2, 3.2], at: [0, 0.9, 0.5], lens: 26, motion: { speed: 26 } },
      { from: [0.3, 1.6, -3.4], at: [0, 0.8, 0.5], lens: 34, motion: { speed: 26, wishRoll: 1 }, after: 0.35 },
{ from: [1.3, 1.15, 0.1], at: [0, 0.98, 0.45], lens: 34, motion: { speed: 24 } }, { from: [1.2, 1.3, -0.4], at: [0, 1.0, 0.45], lens: 34, motion: { speed: 24 }, after: 3.15 }, { from: [-0.9, 1.5, -0.7], at: [0, 1.0, 0.4], lens: 34, motion: { speed: 24 } },
    ],
    light: ['noon', 'gold', 'storm'].flatMap((light) => [{ from: [3.4, 1.5, 3.4], at: [0, 0.5, 0.4], lens: 34, light, motion: { effort: 0.8, beat: 0.1 } }]),
  };
  // A dragon as it is met in the game, at full size. at and from count in the dragon's own metres, metres in the world's
  const HEAD = [0, 0.55, 2.1], big = name === 'ignis_maw' ? 3.6 : 1;
  const burst = (act, start, from, more = {}) => Array.from({ length: 4 }, (_, i) => ({ act, since: start + i * 0.1, from, at: [0, 0.3, 0.6], lens: 45, still: false, motion: { effort: 0.7, beat: 0.1 }, ...more }));
  const met = (light) => [
    { from: [2.4, 1.2, 4.2], at: HEAD, metres: 3 * big ** 0.6, lens: 45, light }, { from: [5, 1.6, 6], at: [0, 0.4, 0.3], metres: 15 * big ** 0.6, lens: 42, light, motion: { effort: 0.8, beat: 0.12 } },
    { from: [6, 1.5, 5], at: [0, 0.2, 0], metres: 60, lens: 40, light, motion: { effort: 0.9, beat: 0.5 } }, { from: [-5, 3, -7], at: [0, 0.2, 0], metres: 15 * big ** 0.6, lens: 45, light },
  ];
  const FULL = {
    eyes: [{ lids: 0 }, { lids: 0.5 }, { lids: 1 }, { pupil: 0.9, light: 'storm' }].map((v) => ({ from: [2.4, 0.9, 3.2], at: [0.1, 0.62, 1.7], metres: 1.5 * big, lens: 30, ...v })),
    // The skin of the wings with light behind it: from the saddle's side, from above and from below
    skin: [['raid', [0.01, 3.2, -9]], ['raid', [3, -5, -6]], ['noon', [2, 6, -6]], ['behind', [3, -4, -7]], ['raid', [5, 1.5, -8], 'tier_3_storm_apex'], ['noon', [2, 6, -6], 'tier_1_scout']].map(([light, from, stage = 'tier_2_soarer']) => ({ light, from, stage, at: [0, 0.3, -0.4], metres: 9 * big ** 0.6, lens: 42 })),
    // Across a fight in the storm: at rest, about to breathe, spent with its flank open, calmed
    afar: [{ heat: 0.4 }, { heat: 1, act: 'sweep_left', since: 0.8 }, { heat: 0.75, tired: 1, from: [7, -0.5, 1.5] }, { heat: 0.03, calm: 1 }].map((v) => ({ light: 'storm', from: [1.5, -1, 7], at: [0, 0.3, 0], metres: 70, lens: 40, motion: { effort: 0.5, beat: 0.12 }, ...v })),
    root: [[1.5, 1.6, 3.4], [2.2, 0.2, 2.6], [-0.4, 3, -1.6], [1.2, -1.6, 2.4]].map((from) => ({ from, at: [0.25, 0.25, 0.9], metres: 4 * big, lens: 38, light: 'hard' })),
    wingtip: [[3.2, 0.6, 3.4], [2.6, 2.4, 0.6]].map((from) => ({ from, at: [2.3, 0.4, 0.2], metres: 4.6 * big, lens: 46, light: 'hard' })),
    // Hard strokes seen as the player sees them: here the two skins of a thin wing could cross
    beat: [['raid', 0.05], ['skim', 0.3], ['skim', 0.8], ['skim_front', 0.8]].map(([light, beat]) => ({ light, stage: 'tier_2_soarer', from: [2.5, 2.4, -9], at: [0, 0.4, 0], metres: 11 * big ** 0.6, lens: 50, motion: { effort: 1, beat, load: 1.8, speed: 17, climbRate: 25 }, after: 0.5 })),
    hide: ['hard', 'glade'].flatMap((light) => [{ from: [2.4, 1.0, 3.6], at: HEAD, metres: 2.4 * big, lens: 42, light }, { from: [4, 1.4, 1.5], at: [0, 0.3, -0.2], metres: 6 * big, lens: 45, light }]),
    sun: met('noon'), storm: met('storm').map((v) => ({ ...v, heat: 0.45 })),
    near: [
      { from: [2.4, 0.5, 3.6], at: HEAD, metres: 1.9 * big, lens: 40 }, { from: [2.6, 0.2, 3.2], at: HEAD, metres: 1.9 * big, lens: 40, act: 'bellow', since: 1.7, heat: 1 },
      { from: [0.3, 0.3, 4], at: HEAD, metres: 1.9 * big, lens: 40, act: 'bellow', since: 1.7, heat: 1, light: 'storm' }, { from: [2.4, 1.0, 3.3], at: [0.24, 0.98, 1.75], metres: 0.7 * big, lens: 38 },
    ],
    acts: [
      { act: 'bellow', since: 1.7, heat: 1 }, { act: 'sweep_left', since: 1.1, heat: 1 }, { act: 'slam', since: 1.05, heat: 0.8 }, { act: 'slam', since: 1.6, heat: 0.8 }, { tired: 1, heat: 0.12, lids: 0.35, motion: { effort: 0.3, beat: 0.2 } }, { calm: 1, heat: 0.05, lids: 0.45, motion: { effort: 0.25, beat: 0.3 } },
    ].map((v) => ({ from: [6, 1, 7], at: [0, 0.3, 0.3], lens: 44, motion: { effort: 0.6, beat: 0.1 }, ...v })),
    roar: burst('bellow', 1.0, [5, 0.8, 7], { heat: 1 }), slam: burst('slam', 1.15, [6, 1, 7]), sweep: burst('sweep_left', 1.3, [4, 1.5, 9], { heat: 1 }),
  };
  views = kind === 'harness' ? SETS.fit.map((view) => ({ ...view, harness: true })) : SETS[kind];
  if (FULL[kind]) {
    const only = process.argv.indexOf('--only'), some = only > 0 ? process.argv[only + 1].split(',').map(Number) : FULL[kind].map((_, i) => i);
    views = FULL[kind].filter((_, i) => some.includes(i));
    columns = views.length > 1 ? 2 : 1;
    [width, height] = [1280, 720];
  }
} else if (kind === 'clips') {
  const names = wanted ? wanted.split(',') : Object.keys(facts);
  columns = 9;
  [width, height] = animal ? [260, 200] : [210, 270];
  views = names.flatMap((clip) => Array.from({ length: columns }, (_, i) => {
    const seat = clip.startsWith('ride');
    const middle = animal ? [0, 0.55, 0] : [0, seat ? 0.15 : 0.85, 0];
    const from = FROM[side].map((v, k) => v * (animal ? 1.25 : 1) + (k === 1 && seat ? -0.7 : 0));
    return { clip, time: (facts[clip].seconds * i) / (columns - 1) * 0.9999, from, at: middle, lens: animal ? 28 : 31 };
  }));
} else if (kind === 'face') {
  columns = 3;
  [width, height] = [640, 640];
  const eye = [0, 1.55, 0.03];
  views = animal
    ? [[1.4, 0.95, 2.3], [2.6, 1.0, 1.4], [0, 1.0, 2.6]].map((from) => ({ from, at: [0, 0.95, 0.45], lens: 24 }))
    : [[0.72, 1.58, 1.6], [0, 1.57, 1.75], [-1.35, 1.57, 1.0]].map((from) => ({ from, at: eye, lens: 14 }));
  views.push(...(animal
    ? [{ from: [3.8, 1.3, 1.2], at: [0, 0.6, 0], lens: 30 }, { from: [-2.4, 1.5, -3], at: [0, 0.6, 0], lens: 30 }, { from: [2.6, 1.0, 1.8], at: [0, 0.8, 0.3], lens: 28, light: 'behind' }]
    : [{ from: [1.5, 1.35, 3.5], at: [0, 0.86, 0], lens: 28 }, { from: [-1.6, 1.4, -3.4], at: [0, 0.86, 0], lens: 28 }, { from: [0.72, 1.58, 1.6], at: eye, lens: 16, light: 'behind' }]));
} else if (kind === 'portrait') { // from where the reference picture was taken, to lay beside it, and closer
  columns = 2;
  [width, height] = [1000, 1000];
  views = [{ from: [0.3424, 1.5382, 0.821], at: [-0.0425, 1.4976, -0.1011], lens: 32.3 }, { from: [0.32, 1.565, 0.72], at: [0.0, 1.53, 0.07], lens: 14.5 }];
} else if (kind === 'light') { // the same view in every light of the game
  columns = 3;
  [width, height] = [640, 640];
  const near = animal ? [[2.2, 1.1, 2.6], [0, 0.95, 0.35], 26] : [[0.62, 1.6, 1.5], [0, 1.53, 0.03], 17], whole = animal ? [[3.8, 1.3, 2.2], [0, 0.6, 0], 30] : [[1.5, 1.35, 3.5], [0, 0.86, 0], 28];
  views = [near, whole].flatMap(([from, at, lens]) => ['noon', 'gold', 'storm'].map((light) => ({ from, at, lens, light })));
} else if (kind === 'levels') {
  columns = 3;
  [width, height] = [500, 640];
  views = [0, 1, 2].map((level) => ({ from: [1.5, 1.35, 3.5], at: [0, animal ? 0.6 : 0.86, 0], lens: 28, level }));
}
if (tall !== 1) for (const v of views) { v.from = v.from.map((x) => x * tall); v.at = v.at.map((x) => x * tall); }
const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(gpu ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--disable-vulkan-surface'] : [])] });
const page = await browser.newPage({ viewport: { width: width * columns, height: height * Math.ceil(views.length / columns) } });
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.error(m.text().slice(0, 400)));
page.on('pageerror', (e) => { process.exitCode = 1; console.error(String(e)); });
await page.goto(`${server.resolvedUrls.local[0]}pipeline/blender/characters/look.html?${gpu ? 'renderer=webgpu' : ''}${['bald', 'ultra'].filter((o) => process.argv.includes(`--${o}`)).map((o) => `&${o}`).join('')}`);
await page.waitForFunction(() => window.drawRides, null, { timeout: gpu ? 400_000 : 60_000 });
if (shell) await page.evaluate((a) => window.drawEgg(...a), [views, columns, width, height]);
else if (chick) await page.evaluate((a) => window.drawChick(...a), [views, columns, width, height]);
else if (riding) await page.evaluate((a) => window.drawRides(...a), [views, columns, width, height, beast ? name : undefined]);
else await page.evaluate((a) => window.drawViews(...a), [name, views, columns, width, height]);
mkdirSync(`${ROOT}renders/characters`, { recursive: true });
const only_ = process.argv.indexOf('--only');
const out = `${ROOT}renders/characters/${name}_${kind}${wanted ? `_${wanted.replaceAll(',', '_')}` : ''}${side === 'side' ? '' : `_${side}`}${only_ > 0 ? `_${process.argv[only_ + 1].replaceAll(',', '')}` : ''}${gpu ? '_webgpu' : ''}.jpg`;
// Not a screenshot: with WebGPU in software the browser takes too long over one
const sheet = await page.evaluate(() => document.querySelector('body > canvas').toDataURL('image/jpeg', 0.9));
writeFileSync(out, Buffer.from(sheet.split(',')[1], 'base64'));
console.log(out);
await browser.close();
await server.close();
