/**
 * Score captures with a fresh Claude that has no builder context.
 *
 * Isolation: each shot is judged by a new process, in an empty temporary folder that holds only the capture and its
 * plate. It loads no settings, CLAUDE.md, MCP servers or skills, and its only tool is Read.
 *
 *   npm run critic [-- --only 05_pandora_arches] [--captures renders/captures]
 */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { judge, PROMPT, SCHEMA } from './rubric.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { only: { type: 'string' }, captures: { type: 'string', default: 'renders/captures' } } });
const { shots, extraViews, currentMilestone } = JSON.parse(readFileSync(join(ROOT, 'src/core/shots.json'), 'utf8'));
const captures = join(ROOT, args.captures);

async function review(shot) {
  const room = mkdtempSync(join(tmpdir(), 'critic-'));
  try {
    copyFileSync(join(captures, `${shot.id}.png`), join(room, 'capture.png'));
    copyFileSync(join(ROOT, 'art_bible', `${shot.plate}.jpg`), join(room, 'plate.jpg'));
    const run = promisify(execFile)('claude', [
      '-p', PROMPT, '--tools', 'Read', '--allowedTools', 'Read', '--setting-sources', '', '--strict-mcp-config',
      '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
    ], { cwd: room, timeout: 300_000, maxBuffer: 1 << 26 });
    run.child.stdin.end();
    const reply = JSON.parse((await run).stdout);
    const result = reply.structured_output;
    if (!result) throw new Error(`no structured output: ${String(reply.result).slice(0, 200)}`);
    return { ...result, ...judge(result) };
  } catch (e) {
    return { error: String(e.message ?? e).slice(0, 400), pass: false, problems: ['critic did not return a verdict'] };
  } finally {
    rmSync(room, { recursive: true, force: true });
  }
}

const due = [...shots, ...extraViews].filter((s) => s.availableFrom <= currentMilestone && (!args.only || s.id === args.only));
if (!due.length) throw new Error('No captured shots to review');
const missing = due.filter((s) => !existsSync(join(captures, `${s.id}.png`)));
if (missing.length) throw new Error(`Not captured: ${missing.map((s) => s.id).join(', ')}`);

const reviews = await Promise.all(due.map(async (shot) => ({ id: shot.id, plate: shot.plate, blocking: shot.gatesFrom <= currentMilestone, ...(await review(shot)) })));
writeFileSync(join(captures, 'critic.json'), JSON.stringify({ milestone: currentMilestone, reviews }, null, 2) + '\n');

for (const r of reviews) {
  const scores = r.scores ? Object.entries(r.scores).filter(([, s]) => s !== null).map(([d, s]) => `${d} ${s}`).join(', ') : r.error;
  console.log(`${r.pass ? 'pass' : r.blocking ? 'FAIL' : 'below bar (advisory)'}  ${r.id}: ${scores}`);
}
// A critic that did not run is always a failure. A low score only blocks once the shot's milestone is due.
process.exit(reviews.some((r) => r.error || (r.blocking && !r.pass)) ? 1 : 0);
