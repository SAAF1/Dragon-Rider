/**
 * Score captures with a fresh Claude that has no builder context.
 *
 *   npm run critic [-- --only 05_lumen_arches] [--captures renders/captures]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { askFreshClaude } from './ask.mjs';
import { DIMENSIONS, judge, PROMPT, schemaFor } from './rubric.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { only: { type: 'string' }, captures: { type: 'string', default: 'renders/captures' } } });
const { shots, extraViews, currentMilestone } = JSON.parse(readFileSync(join(ROOT, 'src/core/shots.json'), 'utf8'));
const captures = join(ROOT, args.captures);

async function review(shot) {
  try {
    const result = await askFreshClaude(PROMPT, schemaFor(DIMENSIONS), {
      'capture.png': join(captures, `${shot.id}.png`),
      'plate.jpg': join(ROOT, 'art_bible', `${shot.plate}.jpg`),
    });
    return { ...result, ...judge(result) };
  } catch (e) {
    return { error: String(e.message ?? e).slice(-400), pass: false, problems: ['critic did not return a verdict'] };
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
