/**
 * Score an asset's turntable renders against its plate with a fresh Claude that has no builder context.
 *
 *   npm run critic:asset -- --name vael --plate 14_vael_ortho_turnaround [--notes "body only, no saddle"]
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { askFreshClaude } from './ask.mjs';
import { ASSET_DIMENSIONS, assetPrompt, judge, schemaFor } from './rubric.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { values: args } = parseArgs({ options: { name: { type: 'string' }, plate: { type: 'string' }, notes: { type: 'string' } } });
if (!args.name || !args.plate) throw new Error('--name and --plate are required');

const folder = join(ROOT, 'renders/assets', args.name);
const views = readdirSync(folder).filter((f) => f.endsWith('.png')).sort();
if (!views.length) throw new Error(`No renders in ${folder}`);
const result = await askFreshClaude(assetPrompt(views, args.notes), schemaFor(ASSET_DIMENSIONS), {
  'plate.jpg': join(ROOT, 'art_bible', `${args.plate}.jpg`),
  ...Object.fromEntries(views.map((v) => [v, join(folder, v)])),
});
const verdict = { ...result, ...judge(result, ASSET_DIMENSIONS) };
writeFileSync(join(folder, 'critic.json'), JSON.stringify(verdict, null, 2) + '\n');
console.log(`${verdict.pass ? 'pass' : 'below bar'}  ${args.name}: ${Object.entries(result.scores).map(([d, s]) => `${d} ${s}`).join(', ')}`);
for (const f of result.fatal_flaws) console.log(`  fatal: ${f}`);
for (const f of result.actionable_fixes) console.log(`  fix ${f.target_file}: ${f.issue} -> ${f.fix}`);
process.exit(verdict.pass ? 0 : 1);
