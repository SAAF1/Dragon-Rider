import { describe, expect, it } from 'vitest';
import { Speech } from '../src/characters/speech';

/** The moment at which a value over the line is highest, in seconds. */
const peak = (speech: Speech, of: 'jaw' | 'press' | 'round' | 'tuck'): [number, number] => {
  let best: [number, number] = [0, 0];
  for (let t = 0; t < speech.seconds; t += 0.005) { const v = speech.at(t)[of] ?? 0; if (v > best[1]) best = [t, v]; }
  return best;
};

describe('speech from letters', () => {
  it('shuts the lips for m, b and p, and opens the jaw for the vowel between them', () => {
    const word = new Speech('map', 5);
    const [open, jaw] = peak(word, 'jaw');
    expect(jaw).toBeGreaterThan(3);
    for (const t of [0.04, word.seconds - 0.09]) {
      expect(word.at(t).press).toBeGreaterThan(0.4);
      expect(word.at(t).jaw ?? 0).toBeLessThan(jaw * 0.4);
    }
    expect(open).toBeGreaterThan(0.05);
  });
  it('rounds the lips for oo and w, and bites the lower one for f and v', () => {
    expect(peak(new Speech('moon', 5), 'round')[1]).toBeGreaterThan(0.4);
    expect(peak(new Speech('window', 5), 'round')[1]).toBeGreaterThan(0.4);
    expect(peak(new Speech('five', 5), 'tuck')[1]).toBeGreaterThan(0.4);
    expect(peak(new Speech('seen', 5), 'round')[1]).toBe(0);
  });
  it('fits into the time of the subtitle, and does not drawl when there is too much of it', () => {
    const line = 'Look at those amber eyes. You survived the fall, little one!';
    expect(new Speech(line, 3).seconds).toBeLessThanOrEqual(3);
    expect(new Speech(line, 60).seconds).toBeLessThan(9);
    expect(new Speech(line, 60).seconds).toBeGreaterThan(2.5);
  });
  it('is still before, after and in the pause between two sentences', () => {
    const talk = new Speech('Oh no. Oh no.', 5);
    expect(talk.at(-1)).toEqual({});
    expect(Object.values(talk.at(talk.seconds + 1)).every((v) => v === 0)).toBe(true);
    const stop = Array.from({ length: 400 }, (_, i) => (i / 400) * talk.seconds).filter((t) => (talk.at(t).jaw ?? 0) < 0.3);
    expect(stop.length).toBeGreaterThan(20);
    expect(talk.ends(0, talk.seconds * 0.7)).toBe(1);
    expect(talk.ends(0, 0.05)).toBe(0);
    expect(new Speech('Oh, no', 5).ends(0.05, 0.25)).toBe(0.4);
  });
  it('does not read stage directions aloud, and survives odd text', () => {
    expect(new Speech('(whispers)', 2).seconds).toBe(0);
    for (const text of ['', '…', '123', 'Ægir!', 'Hm']) for (const v of Object.values(new Speech(text, 2).at(0.1))) expect(Number.isFinite(v)).toBe(true);
  });
  it('never opens or purses the mouth further than the shapes allow', () => {
    const line = new Speech('Whoa, whatever you do, never move above the bubbling volcano; my mum would be so very proud of you two!', 8);
    for (let t = 0; t < line.seconds; t += 0.01) for (const [k, v] of Object.entries(line.at(t))) { expect(v, k).toBeGreaterThanOrEqual(0); expect(v, k).toBeLessThan(k === 'jaw' ? 10 : 1.05); }
  });
});
