import copy from '../../content/copy.json';

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every valid dot path in content/copy.json, so a mistyped key fails to compile. */
export type CopyKey = Leaves<Omit<typeof copy, '_meta'>>;

export const PLACEHOLDER = /^\[GEMINI_COPY:/;

export function lookup(table: unknown, key: string): string | undefined {
  let node: unknown = table;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Player-facing text for a key. Unwritten or missing copy shows as [key], never as made-up prose. */
export function resolve(table: unknown, key: string): string {
  const text = lookup(table, key);
  return text === undefined || PLACEHOLDER.test(text) ? `[${key}]` : text;
}

/** False while the text is still being written. Then it is better to show nothing. */
export const written = (key: CopyKey): boolean => !PLACEHOLDER.test(lookup(copy, key) ?? '[GEMINI_COPY:');

export const t = (key: CopyKey): string => resolve(copy, key);
