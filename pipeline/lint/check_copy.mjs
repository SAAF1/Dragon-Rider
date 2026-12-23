/**
 * Copy gate. Fails when:
 *   1. src/ or index.html contains hardcoded player-facing text
 *   2. a key passed to t(), el() or button() does not exist in content/copy.json
 *   3. a [GEMINI_COPY: ...] placeholder is not logged in content/COPY_TODO.md
 *
 *   npm run lint:copy
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Assigning a literal to these always shows it to the player, even if it is a single word.
const TEXT_PROPERTIES = new Set(['textContent', 'innerText', 'innerHTML', 'outerHTML', 'title', 'alt', 'placeholder', 'ariaLabel', 'label']);
const TEXT_ATTRIBUTES = new Set(['title', 'alt', 'placeholder', 'aria-label', 'aria-description']);
const TEXT_CALLS = new Set(['alert', 'confirm', 'prompt', 'fillText', 'strokeText', 'createTextNode', 'insertAdjacentHTML', 'insertAdjacentText', 'Text', 'Notification', 'SpeechSynthesisUtterance']);
// Developer-only text.
const DEV_CALLS = new Set(['log', 'warn', 'error', 'info', 'debug', 'assert']);
// Calls whose strings are CSS classes, selectors or queries.
const TECHNICAL_CALLS = new Set(['querySelector', 'querySelectorAll', 'matchMedia', 'closest', 'matches']);

const hasLetters = (s) => /\p{L}/u.test(s);
const looksLikeProse = (s) => /\p{L}[\p{L}'’]*[,.!?:;—-]*\s+[—-]?\s*\p{L}/u.test(s);

export function flatten(node, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(node)) {
    if (k === '_meta') continue;
    if (typeof v === 'string') out[prefix + k] = v;
    else flatten(v, `${prefix}${k}.`, out);
  }
  return out;
}

const callName = (node) => {
  const callee = node.expression;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : '';
};

export function checkSource(file, text, keys) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const problems = [];
  const report = (node, message) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`${file}:${line + 1}  ${message}`);
  };

  const literalText = (node) => {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
    return null;
  };

  /** Why a literal is shown to players, is developer-only, or is undecided (null). */
  const classify = (node) => {
    for (let child = node, up = node.parent; up; child = up, up = up.parent) {
      if (ts.isImportDeclaration(up) || ts.isTypeNode(up) || ts.isThrowStatement(up)) return 'dev';
      if (ts.isBinaryExpression(up) && up.right === child && ts.isPropertyAccessExpression(up.left)) {
        if (TEXT_PROPERTIES.has(up.left.name.text)) return 'shown';
        if (up.left.name.text === 'className') return 'dev';
      }
      if (ts.isCallExpression(up) || ts.isNewExpression(up)) {
        const name = callName(up);
        const args = up.arguments ?? [];
        if (TEXT_CALLS.has(name)) return 'shown';
        if (name === 'setAttribute' && args[1] === child && ts.isStringLiteralLike(args[0])) {
          return TEXT_ATTRIBUTES.has(args[0].text) ? 'shown' : 'dev';
        }
        if (name === 'append' || name === 'prepend' || name === 'replaceChildren') return args.includes(child) && child === node ? 'shown' : null;
        if (name === 'el' && args[1] === child) return 'dev';
        const receiver = ts.isPropertyAccessExpression(up.expression) ? up.expression.expression.getText(source) : '';
        if ((receiver === 'console' && DEV_CALLS.has(name)) || TECHNICAL_CALLS.has(name)) return 'dev';
      }
      if (ts.isFunctionLike(up) || ts.isBlock(up)) return null;
    }
    return null;
  };

  const visit = (node) => {
    if (ts.isJsxText(node) && hasLetters(node.text)) report(node, `hardcoded text "${node.text.trim()}"`);
    const text = literalText(node);
    if (text !== null && hasLetters(text)) {
      const kind = classify(node);
      if (kind === 'shown' || (kind === null && looksLikeProse(text))) report(node, `hardcoded text "${text.slice(0, 60)}": move it to content/copy.json`);
    }
    if (ts.isCallExpression(node)) {
      const position = { t: 0, button: 0, el: 2 }[callName(node)];
      const arg = position === undefined ? undefined : node.arguments[position];
      if (arg && ts.isStringLiteralLike(arg) && !(arg.text in keys)) report(arg, `unknown copy key "${arg.text}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}

export function checkHtml(file, html) {
  const visible = html.replace(/<!--[\s\S]*?-->|<(script|style)[\s\S]*?<\/\1>/g, '').replace(/%[A-Z_]+%/g, '');
  const text = [...visible.matchAll(/>([^<]+)</g)].map((m) => m[1].trim()).filter(hasLetters);
  const attributes = [...visible.matchAll(/\s(?:title|alt|placeholder|aria-label)="([^"]+)"/g)].map((m) => m[1]).filter(hasLetters);
  return [...text, ...attributes].map((s) => `${file}  hardcoded text "${s}"`);
}

export function checkPlaceholders(keys, todo) {
  return Object.entries(keys)
    .filter(([key, value]) => value.startsWith('[GEMINI_COPY:') && !todo.includes(`\`${key}\``))
    .map(([key]) => `content/copy.json  placeholder "${key}" is not logged in content/COPY_TODO.md`);
}

function run() {
  const read = (p) => readFileSync(join(ROOT, p), 'utf8');
  const keys = flatten(JSON.parse(read('content/copy.json')));
  const files = readdirSync(join(ROOT, 'src'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name))
    .map((f) => relative(ROOT, join(f.parentPath, f.name)));
  const problems = [
    ...files.flatMap((f) => checkSource(f, read(f), keys)),
    ...checkHtml('index.html', read('index.html')),
    ...checkPlaceholders(keys, read('content/COPY_TODO.md')),
  ];
  const waiting = Object.values(keys).filter((v) => v.startsWith('[GEMINI_COPY:')).length;
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(`\ncopy check failed: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`copy check passed: ${files.length} source files, ${Object.keys(keys).length} keys, ${waiting} waiting for @gemini`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
