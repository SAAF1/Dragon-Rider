import { describe, expect, it } from 'vitest';
import copy from '../content/copy.json';
import { moodOf } from '../src/story/moods';
import { stage } from '../src/story/talk';

const { barks: _barks, ...scenes } = copy.dialogue;
const all = Object.entries(scenes).flatMap(([scene, lines]) => Object.entries(lines as Record<string, string>).map(([id, text]) => ({ scene, id, text, ...moodOf(text, id.split('_')[1]!) })));

describe('moods read from the words', () => {
  it.each([
    ['Easy, little spark... you are safe now.', 'kael', 'warm'], ['Look at those amber eyes.', 'kael', 'awed'], ['Not bad for a village stray... alright, fine.', 'astrid', 'amused'],
    ['Stay back!', 'kael', 'angry'], ['Three longhouses burned that winter.', 'villager', 'grieving'], ['Both drakes routed!', 'kael', 'proud'], ['Get the villagers inside the stone halls!', 'halvard', 'strained'],
    ['The Maelstrom is gone!', 'villager', 'warm'], ['Understood, Elder.', 'kael', 'calm'],
  ])('%s', (text, who, mood) => expect(moodOf(text, who).mood).toBe(mood));
  it('is sparing with fear, anger and grief, and never leaves a face at its limit', () => {
    for (const mood of ['afraid', 'angry', 'grieving']) expect(all.filter((l) => l.mood === mood).length, mood).toBeLessThanOrEqual(all.length * 0.05);
    for (const { text, strength } of all) { expect(strength, text).toBeGreaterThan(0.2); expect(strength, text).toBeLessThanOrEqual(0.95); }
  });
  it('gives the story more than one face', () => {
    expect(new Set(all.map((l) => l.mood)).size).toBeGreaterThanOrEqual(8);
    expect(all.filter((l) => l.mood === 'calm').length).toBeLessThan(all.length * 0.25);
  });
  it('gives way to a direction', () => {
    const table = { test: { '01_kael': 'Stay back!' } };
    expect(stage(['dialogue.test.01_kael'], undefined, table, { test: { '01_kael': { mood: 'warm' } } })[0]).toMatchObject({ mood: 'warm' });
    // A lowered voice holds back
    const [low, loud] = (['whisper', 'shout'] as const).map((voice) => stage(['dialogue.test.01_kael'], undefined, table, { test: { '01_kael': { mood: 'warm', voice } } })[0]!.strength);
    expect(low).toBeLessThan(loud!);
    expect(stage(['dialogue.test.01_kael'], undefined, table, {})[0]!.mood).toBe('angry');
  });
});
