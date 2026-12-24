/**
 * From written words to a moving mouth. There is no recorded voice yet, so the letters say which shape the mouth takes and for how long.
 * English spelling is far from its sound, but lips only show a few things: shut for m, b and p, round for o, u and w, wide for e and i,
 * the lower lip on the teeth for f and v. Getting those at the right moment is what makes a mouth look as if it spoke.
 */

/** Shares of the face's shapes; jaw in degrees. */
export type Mouth = Partial<Record<'jaw' | 'stretch' | 'round' | 'funnel' | 'press' | 'tuck' | 'lip_up' | 'lower_down', number>>;
interface Sound { mouth: Mouth; /** Seconds. */ long: number }

const V = 0.125, C = 0.065;
const REST: Mouth = {};
const SOUNDS: Record<string, Sound> = {
  a: { mouth: { jaw: 7.5, stretch: 0.15, lip_up: 0.15 }, long: V },
  e: { mouth: { jaw: 4.5, stretch: 0.32, lower_down: 0.15 }, long: V * 0.9 },
  i: { mouth: { jaw: 3.8, stretch: 0.36, lower_down: 0.15 }, long: V * 0.85 },
  o: { mouth: { jaw: 6, round: 0.42 }, long: V * 1.1 },
  u: { mouth: { jaw: 4.6, funnel: 0.25 }, long: V },
  ee: { mouth: { jaw: 2.6, stretch: 0.6, lower_down: 0.22 }, long: V * 1.15 },
  oo: { mouth: { jaw: 2.8, round: 0.8 }, long: V * 1.2 },
  ou: { mouth: { jaw: 6, round: 0.55 }, long: V * 1.2 },
  ai: { mouth: { jaw: 5, stretch: 0.42 }, long: V * 1.2 },
  m: { mouth: { press: 0.6 }, long: C * 1.35 },
  f: { mouth: { jaw: 1.6, tuck: 0.85, lip_up: 0.2 }, long: C * 1.25 },
  w: { mouth: { jaw: 1.6, round: 0.85 }, long: C * 1.2 },
  r: { mouth: { jaw: 2.4, funnel: 0.38 }, long: C * 1.1 },
  l: { mouth: { jaw: 3.2, stretch: 0.12, lip_up: 0.1 }, long: C },
  t: { mouth: { jaw: 1.7, stretch: 0.15, lower_down: 0.15 }, long: C * 0.9 },
  s: { mouth: { jaw: 0.9, stretch: 0.28, lower_down: 0.25 }, long: C * 1.25 },
  sh: { mouth: { jaw: 1.4, funnel: 0.75 }, long: C * 1.5 },
  th: { mouth: { jaw: 2.4, lower_down: 0.15 }, long: C * 1.1 },
  k: { mouth: { jaw: 3 }, long: C },
  // Breaths between words are short, those at a comma or a full stop are heard
  ' ': { mouth: { jaw: 1.6 }, long: 0.03 },
  ',': { mouth: { jaw: 0.6 }, long: 0.24 },
  '.': { mouth: REST, long: 0.42 },
};
/** Spelling, longest first. An empty sound is silent. */
const SPELLING: readonly (readonly [string, string])[] = [
  ['tch', 'sh'], ['igh', 'ai'], ['ough', 'ou'], ['augh', 'ou'], ['eau', 'ou'],
  ['th', 'th'], ['sh', 'sh'], ['ch', 'sh'], ['ph', 'f'], ['wh', 'w'], ['wr', 'r'], ['kn', 't'], ['gh', ''], ['ck', 'k'], ['ng', 'k'], ['qu', 'k+w'],
  ['ee', 'ee'], ['ea', 'ee'], ['ie', 'ee'], ['ey', 'ee'], ['oo', 'oo'], ['ou', 'ou'], ['ow', 'ou'], ['oa', 'ou'], ['ew', 'oo'], ['ai', 'ai'], ['ay', 'ai'], ['ei', 'ai'], ['oi', 'o+i'], ['oy', 'o+i'], ['au', 'ou'], ['aw', 'ou'],
  ['bb', 'm'], ['pp', 'm'], ['mm', 'm'], ['ll', 'l'], ['ss', 's'], ['tt', 't'], ['ff', 'f'], ['rr', 'r'], ['nn', 't'], ['dd', 't'], ['gg', 'k'],
  ['b', 'm'], ['p', 'm'], ['m', 'm'], ['v', 'f'], ['f', 'f'], ['w', 'w'], ['r', 'r'], ['l', 'l'], ['n', 't'], ['d', 't'], ['t', 't'], ['s', 's'], ['z', 's'], ['c', 'k'], ['x', 'k+s'], ['j', 'sh'], ['k', 'k'], ['g', 'k'], ['h', ''], ['q', 'k'],
  ['a', 'a'], ['e', 'e'], ['i', 'i'], ['o', 'o'], ['u', 'u'], ['y', 'i'],
];

interface Beat { mouth: Mouth; from: number; to: number; loud: number }

/** One line of text as mouth shapes in time. */
export class Speech {
  private readonly beats: Beat[] = [];
  /** Seconds of the line during which the mouth moves. */
  readonly seconds: number;
  private readonly pace: number;

  /** seconds: how long the subtitle stands. Speech fills it, but nobody drawls: a short line in a long time ends early. */
  constructor(readonly text: string, seconds: number) {
    let t = 0;
    const add = (name: string, loud: number) => {
      const sound = SOUNDS[name];
      if (!sound) return;
      this.beats.push({ mouth: sound.mouth, from: t, to: (t += sound.long), loud });
    };
    // Stage directions in brackets are not spoken
    for (const part of text.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]|\*[^*]*\*/g, ' ').match(/[a-z'’]+|[.!?…]+|[,;:—–-]+/g) ?? []) {
      if (!/[a-z]/.test(part)) { add(/[.!?…]/.test(part) ? '.' : ',', 0); continue; }
      const word = part.replace(/['’]/g, ''), short = word.length <= 3;
      let first = true;
      for (let i = 0; i < word.length;) {
        const [letters, sounds] = SPELLING.find(([s]) => word.startsWith(s, i)) ?? [word[i]!, ''];
        const last = i + letters.length >= word.length;
        i += letters.length;
        if (last && letters === 'e' && word.length > 2) continue; // silent
        for (const name of last && letters === 'y' && word.length > 2 ? ['ee'] : sounds.split('+')) {
          const vowel = /^[aeiou]/.test(name);
          // The first vowel of a longer word carries the stress; little words are swallowed
          add(name, vowel ? (short ? 0.7 : first ? 1.12 : 0.78) : 0.95);
          if (vowel) first = false;
        }
      }
      add(' ', 0.5);
    }
    const pace = t > 0 ? Math.min(Math.max(seconds * 0.96 / t, 0.62), 1.25) : 1;
    for (const b of this.beats) { b.from *= pace; b.to *= pace; }
    this.seconds = t * pace;
    this.pace = pace;
  }

  /** The mouth at a moment. Lips are slow: each shape starts before its sound and lingers after it, except that m, b and p really shut. */
  at(t: number, out: Mouth = {}): Mouth {
    for (const k in out) out[k as keyof Mouth] = 0;
    if (t < -0.1 || t > this.seconds + 0.2) return out;
    let total = 0, shut = 0;
    const reach = 0.055;
    for (const b of this.beats) {
      if (b.to < t - reach * 2.5) continue;
      if (b.from > t + reach * 2.5) break;
      const share = edge((t - b.from) / reach) * edge((b.to - t) / reach);
      if (b.mouth.press) shut = Math.max(shut, edge((t - b.from + 0.012) / 0.028) * edge((b.to + 0.012 - t) / 0.028));
      total += share;
      for (const k in b.mouth) out[k as keyof Mouth] = (out[k as keyof Mouth] ?? 0) + share * b.loud * b.mouth[k as keyof Mouth]!;
    }
    for (const k in out) out[k as keyof Mouth] = out[k as keyof Mouth]! / Math.max(total, 1);
    // Mixing neighbours levels everything out. Give vowels back their opening, narrow sounds their narrowness, and lips their full shape
    for (const k in out) out[k as keyof Mouth] = k === 'jaw' ? Math.min(Math.max(LEVEL + (out.jaw! - LEVEL) * 1.9, 0), 9.5) : Math.min(out[k as keyof Mouth]! * 1.25, 1);
    if (shut > 0) for (const k in out) out[k as keyof Mouth] = out[k as keyof Mouth]! * (1 - shut * (k === 'press' ? 0 : k === 'round' || k === 'funnel' ? 0.4 : 0.97));
    if (shut > 0) out.press = Math.max(out.press ?? 0, 0.6 * shut);
    return out;
  }

  /** Does a phrase end between two moments? 1 at the end of a sentence, 0.4 at a comma, 0 if none does. That is where people blink. */
  ends(from: number, to: number): number {
    let most = to >= this.seconds && from < this.seconds ? 1 : 0;
    for (const b of this.beats) if (b.loud === 0 && b.from >= from && b.from < to) most = Math.max(most, b.to - b.from > 0.3 * this.pace ? 1 : 0.4);
    return most;
  }
}

/** Degrees that the jaw is open on average while somebody speaks. */
const LEVEL = 3;

/** 0 well outside, 1 well inside. */
const edge = (x: number) => { const s = Math.min(Math.max(x * 0.5 + 0.5, 0), 1); return s * s * (3 - 2 * s); };
