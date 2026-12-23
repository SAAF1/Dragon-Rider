import { describe, expect, it } from 'vitest';
import { lookup, resolve } from '../src/core/copy';
// @ts-expect-error plain JavaScript module
import { checkHtml, checkPlaceholders, checkSource } from '../pipeline/lint/check_copy.mjs';

const table = { a: { b: 'Hello', todo: '[GEMINI_COPY: x; max 5 chars]' } };

describe('copy loader', () => {
  it('resolves dot paths', () => expect(resolve(table, 'a.b')).toBe('Hello'));
  it('shows the key for missing or unwritten copy', () => {
    expect(resolve(table, 'a.nope')).toBe('[a.nope]');
    expect(resolve(table, 'a.todo')).toBe('[a.todo]');
  });
  it('ignores branches and inherited properties', () => {
    expect(lookup(table, 'a')).toBeUndefined();
    expect(lookup(table, 'a.toString')).toBeUndefined();
  });
});

describe('copy lint', () => {
  const check = (code: string): string[] => checkSource('x.ts', code, { 'a.b': 'Hello' });

  it.each([
    ['prose in a variable', 'const s = "Drive off the pack";'],
    ['single word shown to the player', 'node.textContent = "Start";'],
    ['template literal', 'node.innerHTML = `Altitude ${h}`;'],
    ['conditional text', 'node.textContent = ok ? "Yes" : t("a.b");'],
    ['aria label', 'node.setAttribute("aria-label", "Close");'],
    ['appended text', 'node.append("Close");'],
    ['canvas text', 'ctx.fillText("Stall", 0, 0);'],
    ['alert', 'alert("Oops");'],
    ['unknown key', 't("a.typo");'],
    ['unknown key in el()', 'el("p", "", "a.typo");'],
  ])('flags %s', (_, code) => expect(check(code)).not.toHaveLength(0));

  it.each([
    ['known key', 't("a.b"); el("p", "big title", "a.b");'],
    ['developer messages', 'throw new Error("Unknown shot id"); console.error("bad value here");'],
    ['imports and identifiers', 'import x from "./a b.js"; const id = "05_pandora_arches";'],
    ['CSS and queries', 'node.className = "big title"; matchMedia("(prefers-reduced-motion: reduce)");'],
    ['technical attributes', 'node.setAttribute("role", "status");'],
  ])('allows %s', (_, code) => expect(check(code)).toEqual([]));

  it('flags text in HTML but not the title token', () => {
    expect(checkHtml('i.html', '<title>%GAME_TITLE%</title>')).toEqual([]);
    expect(checkHtml('i.html', '<title>Game</title><img alt="A dragon">')).toHaveLength(2);
  });
  it('requires placeholders to be logged', () => {
    const keys = { 'a.todo': '[GEMINI_COPY: x; max 5 chars]' };
    expect(checkPlaceholders(keys, '| `a.todo` |')).toEqual([]);
    expect(checkPlaceholders(keys, '')).toHaveLength(1);
  });
});
