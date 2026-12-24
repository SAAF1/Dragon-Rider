/**
 * Rules that a scene must keep however it looks, checked from the numbers of the running story and the page itself, without drawing:
 * whoever speaks is on stage, no two panels of the interface cover each other, and planted feet stay where they are.
 */

/** Parts of the interface that are read. Marks in the world are looked at too: one under a panel cannot be seen. */
const PANELS = ['.goal', '.tally', '.story .notice span', '.story .speech', '.story .key', '.story .gauges', '.card', '.fight .bars', '.alarm span', '.hud .gauges', '.hud .notice span', '.hint'];
const MARKS = ['.mark i', '.rival i'];
/** Pixels that two panels may share: borders and shadows. */
const SLACK = 3;

/** Pairs of what covers what, in the browser. The title across an act counts by its letters, not by the screen it is centred on. */
export const overlaps = (page) => page.evaluate(([panels, marks, slack]) => {
  const shown = (node) => {
    for (let n = node; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (n.hidden || s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.15) return false; }
    return true;
  };
  const box = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return (node.classList.contains('card') ? range : node).getBoundingClientRect();
  };
  const find = (names) => names.flatMap((name) => [...document.querySelectorAll(name)].filter(shown).map((node) => ({ name, node, r: box(node) }))).filter(({ r }) => r.width > 2 && r.height > 2);
  const curtain = document.querySelector('.curtain');
  if (curtain && Number(getComputedStyle(curtain).opacity) > 0.5) return [];
  const solid = find(panels), out = [];
  const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > slack && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > slack;
  solid.forEach((a, i) => { for (const b of solid.slice(i + 1)) if (!a.node.contains(b.node) && !b.node.contains(a.node) && meet(a.r, b.r)) out.push(`${a.name} and ${b.name}`); });
  for (const m of find(marks)) for (const a of solid) if (meet(m.r, a.r)) out.push(`a mark (${m.name}) under ${a.name}`);
  return [...new Set(out)];
}, [PANELS, MARKS, SLACK]);

/** Metres within which somebody who speaks is heard as being there. */
const EARSHOT = 45;
/** A sole this low and this close to its lowest height bears weight. */
const PLANTED = 0.02;

/** Seconds that a player may be made to watch, and may be left without a word, a mark or a key to press. */
const PATIENCE = 6, ADRIFT = 3;
/** Metres that a paw may be off the ground while its dragon stands. */
const OFF = 0.05;

/** Watches a leg step by step and sums up at the end. */
export class StageChecks {
  lines = new Map();
  covered = new Map();
  slid = { walk: [], run: [], other: [] };
  before;
  spells = [];
  spell = { kind: '', from: 0 };
  paws = new Map();
  low = new Map();

  constructor(page) { this.page = page; }

  /** Call after every step of 0.1 s with the story's report. */
  async see(s, count) {
    if (s) this.player(s);
    if (!s || s.phase !== 'playing') return void (this.before = undefined);
    this.stands(s);
    if (s.speaker) {
      const key = `${s.scene} step ${s.step} ${s.speaker}`, line = this.lines.get(key) ?? { on: 0, seen: 0, all: 0 };
      const who = s.cast.filter((c) => c.who === s.speaker || (s.speaker === 'villager' && c.who.startsWith('villager')));
      line.all++;
      if (who.some((c) => c.far < EARSHOT)) line.on++;
      if (who.some((c) => c.seen)) line.seen++;
      this.lines.set(key, line);
    }
    this.feet(s);
    if (count % 3 === 0) for (const pair of await overlaps(this.page)) {
      const at = this.covered.get(`${s.scene}: ${pair}`) ?? { times: 0, step: s.step };
      at.times++;
      this.covered.set(`${s.scene}: ${pair}`, at);
    }
  }

  /** What the player can do now: watch, act without being told what to do, or neither of these troubles. */
  player(s) {
    const kind = s.phase === 'over' ? '' : s.phase !== 'playing' || s.dim > 0.9 ? 'black' : s.filmed || (s.still && s.mode === 'walk' && !s.hint) ? 'watches' : !s.goal && !s.hint && !s.speaking && !s.fight && !s.raid && !s.bout ? 'adrift' : '';
    const { spell } = this;
    if (kind === spell.kind && s.scene === spell.scene) return void (spell.to = s.clock);
    const long = (spell.to ?? 0) - spell.from;
    if (long > ({ black: 1.6, watches: PATIENCE, adrift: ADRIFT })[spell.kind]) this.spells.push({ ...spell, long });
    this.spell = { kind, from: s.clock, to: s.clock, scene: s.scene, step: s.step };
  }

  /** Whether Vael stands on the ground: the lowest paw while nothing moves. */
  stands(s) {
    const { chick } = s, was = this.before?.chick;
    if (!chick?.paws?.length || !was || Math.hypot(chick.x - was.x, chick.y - was.y, chick.z - was.z) > 0.002) return;
    const off = Math.min(...chick.paws) - chick.floor, key = `${s.scene} step ${s.step}`, worst = this.paws.get(key);
    if (worst === undefined || Math.abs(off) > Math.abs(worst)) this.paws.set(key, off);
  }

  /** How far each sole moves over the ground while it is the one that bears weight, in m/s. */
  feet(s) {
    const { before } = this;
    this.before = s;
    if (!before || before.scene !== s.scene || before.failures !== s.failures || s.mode !== 'walk' || !s.grounded || !before.grounded || !s.feet?.length) return;
    const dt = s.clock - before.clock, pace = Math.hypot(s.at.x - before.at.x, s.at.z - before.at.z) / dt;
    if (dt <= 0 || pace < 0.4 || pace > 12) return;
    // Heights above the ground that Kael stands on; the toe joints lie a little higher than the sole
    const best = [0, 1, 2, 3].map((i) => ({ i, y: Math.max(s.feet[i][1] - s.at.y, before.feet[i][1] - before.at.y) })).sort((a, b) => a.y - b.y)[0];
    const floor = Math.min(this.low.get('y') ?? 9, best.y);
    this.low.set('y', floor);
    if (best.y > floor + PLANTED) return;
    const [a, b] = [before.feet[best.i], s.feet[best.i]];
    this.slid[pace > 2.9 ? 'run' : 'walk'].push({ share: Math.hypot(b[0] - a[0], b[2] - a[2]) / dt / pace, pace });
  }

  /** Lines for people, and problems that a test should fail on. */
  report() {
    const said = [], problems = [];
    const what = { black: 'the picture is black', watches: 'the player can only watch', adrift: 'nothing tells the player what to do' };
    for (const { kind, scene, step, long } of this.spells) said.push(`PLAYER ${scene} step ${step}: ${what[kind]} for ${long.toFixed(1)} s`);
    for (const [key, off] of this.paws) if (Math.abs(off) > OFF) said.push(`PAWS ${key}: lowest paw ${(off * 100).toFixed(0)} cm ${off > 0 ? 'above' : 'below'} the ground`);
    for (const [key, { on, seen, all }] of this.lines) {
      said.push(`${key}: on stage ${Math.round((on / all) * 100)} %, in the picture ${Math.round((seen / all) * 100)} % of ${(all / 10).toFixed(1)} s`);
      if (on < all) problems.push(`${key} speaks but is not on stage for ${((all - on) / 10).toFixed(1)} s`);
    }
    for (const [pair, { times, step }] of this.covered) problems.push(`${pair} cover each other for about ${(times * 0.3).toFixed(1)} s, first in step ${step}`);
    for (const [gait, all] of Object.entries(this.slid)) {
      if (all.length < 5) continue;
      const shares = all.map((x) => x.share).sort((a, b) => a - b), middle = shares[Math.floor(shares.length / 2)];
      said.push(`${gait}: the foot that bears weight moves at ${(middle * 100).toFixed(0)} % of Kael's own speed (${all.length} samples; 0 % is no sliding)`);
    }
    return { said, problems };
  }
}
