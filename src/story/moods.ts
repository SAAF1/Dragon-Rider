import type { Mood } from '../characters/expression';

/**
 * How somebody feels while saying a line, read from the words, for lines that nobody has directed. A note in content/direction.json
 * always wins. Fear, anger and grief are left to words that leave no doubt: they change the picture too, and a face that is
 * always at its limit has nothing left for the moment that needs it.
 */

/** What words weigh for a mood. The heaviest mood wins. */
const WORDS: readonly (readonly [RegExp, Mood, number])[] = [
  // Wonder: looking at something larger than oneself
  [/\b(glow\w*|golden|amber eyes|whoa|flared|sunrise|sun\b|stars|wingspan|unreal|sundering|pulsing|blazing|thrumming)\b/i, 'awed', 1],
  [/\b(look at (the|that|those|your)|by the old winds|an egg\b|what in the skies|made it to|opened up|on sight|crackle)/i, 'awed', 1.2],
  [/\b(we're flying|breaking through|tearing apart|drink it all|has returned|three (hundred|centuries))\b/i, 'awed', 1.4],
  // Tenderness
  [/\b(little (spark|shell)|you're safe|welcome, \w+|easy,|here you go|come on,|thought you|always keep|a roost|for you both|behind a waterfall|to us\b)/i, 'warm', 1.6],
  [/\b(well flown|rider's bond|knows your wings|keep skarhold safe|calm that dragon|true bond|partner|i've got you)\b/i, 'warm', 1.5],
  [/\bis gone!/i, 'warm', 3.2],
  // A twinkle, or scorn
  [/\b(sneeze|singed|appetite|loves? a race|never ask|race back|rematch|eat sparks|sees dinner|catch!|keep pace|let's see|how fast|where to next|hungry already|shoal|swoop)\b/i, 'amused', 1.5],
  [/\b(charcoal stray|lost his nerve|luck and smoke|fishing nets|nice new|not bad|village stray|scraps)\b/i, 'amused', 1.6],
  // Standing tall
  [/\b(shoulders|stands whole|still standing|routed|fleeing|shattered|beacon lit|both drakes|all four|passed|saved real|got one|has nerve|true thermal|raised|show (them|the))\b/i, 'proud', 1.3],
  [/\b(we'll (fly|light)|earn (your|then)|the creed|discipline|up we go|let the wind judge|broke the tithe|one back(ing)? off|two knots|drove two|no more hiding|wings like those|siphon)\b/i, 'proud', 1.3],
  // Under strain: work, warning, danger to others
  [/\b(careful|hold|keep (between|tucked|the|your)|watch\w*|sweep\w*|wait\b|tuck|dive\w*|parry|push|brace|break off|stalling|shear|squall|flank\w*|storm\w*|maelstrom)\b/i, 'strained', 0.8],
  [/\b(raid|raiders|wildfire|hungry\.|crimson|dim\b|dark\b|burning|torch the|smoke over|shields|stone halls|freezes|frayed|terrified|can't let|hidden|banish|down from|sighted|guarded|scraping|too far|losing lift|tearing through|breaking out|plunging|after it)\b/i, 'strained', 1.3],
  // No doubt left
  [/\b([Tt]hey smelled|behind me|NO\b|straight through both|ring the bell)/, 'afraid', 2.6],
  [/\b(stay back|go on — back)/i, 'angry', 2.6],
  [/\b(longhouses burned)\b/i, 'grieving', 2.4],
];
/** What each brings along when the words say little. */
const NATURE: Readonly<Record<string, readonly [Mood, number]>> = { halvard: ['strained', 0.4], soren: ['proud', 0.35], astrid: ['amused', 0.4], kael: ['calm', 0.6], villager: ['strained', 0.4], cadet: ['proud', 0.4] };

export function moodOf(text: string, who: string): { mood: Mood; strength: number } {
  const [usual, little] = NATURE[who] ?? ['calm', 0.6];
  if (!text) return { mood: usual, strength: little };
  const weights = new Map<Mood, number>([[usual, 0.35]]);
  for (const [words, mood, weight] of WORDS) {
    const found = text.match(new RegExp(words, words.flags + 'g'))?.length ?? 0;
    // The same word twice says little more than once
    if (found) weights.set(mood, (weights.get(mood) ?? 0) + weight * (1 + 0.25 * (found - 1)));
  }
  const [mood, weight] = [...weights].reduce((a, b) => (b[1] > a[1] ? b : a));
  if (weight <= 0.4) return { mood: usual, strength: little };
  // Loud words are felt more than quiet ones, and nobody shows all they feel
  const loud = Math.min(text.match(/!|\b[A-Z]{2,}\b/g)?.length ?? 0, 2), hushed = /\.\.\./.test(text) && !loud;
  return { mood, strength: Math.min(0.45 + 0.12 * weight + 0.13 * loud - (hushed ? 0.05 : 0), 0.95) };
}

/** The face of whoever listens, by the mood of the words. */
export const HEARS: Readonly<Record<Mood, readonly [Mood, number]>> = {
  calm: ['calm', 0.5], warm: ['warm', 0.6], amused: ['amused', 0.5], awed: ['awed', 0.4], proud: ['warm', 0.4], afraid: ['strained', 0.5], angry: ['strained', 0.65], grieving: ['grieving', 0.45], strained: ['strained', 0.35],
};
