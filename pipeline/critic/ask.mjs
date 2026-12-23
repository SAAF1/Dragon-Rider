import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/**
 * Ask a fresh Claude that has no builder context. It runs in an empty temporary folder that holds only the given
 * files, loads no settings, CLAUDE.md, MCP servers or skills, and its only tool is Read.
 *
 * files: { 'name in the folder': 'path to copy from' }
 */
export async function askFreshClaude(prompt, schema, files) {
  const room = mkdtempSync(join(tmpdir(), 'critic-'));
  try {
    for (const [name, from] of Object.entries(files)) copyFileSync(from, join(room, name));
    const run = promisify(execFile)('claude', [
      '-p', prompt, '--tools', 'Read', '--allowedTools', 'Read', '--setting-sources', '', '--strict-mcp-config',
      '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    ], { cwd: room, timeout: 300_000, maxBuffer: 1 << 26 });
    run.child.stdin.end();
    const reply = JSON.parse((await run).stdout);
    if (!reply.structured_output) throw new Error(`no structured output: ${String(reply.result).slice(0, 200)}`);
    return reply.structured_output;
  } finally {
    rmSync(room, { recursive: true, force: true });
  }
}
