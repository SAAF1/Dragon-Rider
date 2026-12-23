import { describe, expect, it } from 'vitest';
import budgets from '../src/core/budgets.json';
// @ts-expect-error plain JavaScript module
import { checkBudget } from '../pipeline/capture/budget.mjs';
// @ts-expect-error plain JavaScript module
import { judge } from '../pipeline/critic/rubric.mjs';

const good = { triangles: 1000, drawCalls: 10, textureMemoryMB: 5, finite: true };

describe('budget gate', () => {
  it('passes a healthy frame', () => expect(checkBudget(good, budgets, [])).toEqual([]));
  it.each([
    ['too many triangles', { ...good, triangles: 650001 }, []],
    ['too many draw calls', { ...good, drawCalls: 151 }, []],
    ['a blank frame', { ...good, triangles: 0, drawCalls: 0 }, []],
    ['NaN in the scene', { ...good, finite: false }, []],
    ['a console error', good, ['boom']],
    ['no telemetry', null, []],
  ])('fails on %s', (_, probe, errors) => expect(checkBudget(probe, budgets, errors)).not.toEqual([]));
});

describe('critic verdict', () => {
  const scores = { photorealism: 9, anatomy: null, motion: null, world: 8.5, combat: null, hygiene: 9 };
  const result = { scores, fatal_flaws: [], actionable_fixes: [] };
  it('passes at the bar', () => expect(judge(result).pass).toBe(true));
  it.each([
    ['one low score', { ...result, scores: { ...scores, world: 8.4 } }],
    ['a fatal flaw', { ...result, fatal_flaws: ['no dragon'] }],
    ['nothing scored', { ...result, scores: { photorealism: null, anatomy: null, motion: null, world: null, combat: null, hygiene: null } }],
    ['an out-of-range score', { ...result, scores: { ...scores, world: 95 } }],
    ['a missing result', undefined],
    ['a claimed pass with low scores', { ...result, pass: true, scores: { ...scores, world: 2 } }],
  ])('fails on %s', (_, r) => expect(judge(r).pass).toBe(false));
});
