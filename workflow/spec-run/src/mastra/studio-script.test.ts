import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const project = dirname(dirname(dirname(realpathSync(fileURLToPath(import.meta.url)))));

function studioScript(): string {
  const manifest: { scripts: Record<string, string> } = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
  const script = manifest.scripts.studio;
  if (!script) throw new Error('package.json has no studio script');
  return script;
}

describe('studio', () => {
  it('secrets: Studio starts mastra dev with no op run and no .env files, so no secret enters its environment', () => {
    const box = mkdtempSync(join(tmpdir(), 'spec-run-studio-'));
    try {
      const log = join(box, 'calls.log');
      for (const tool of ['op', 'mastra']) {
        writeFileSync(join(box, tool), `#!/bin/bash\necho "${tool} $* REPOSITORY=$SPEC_RUN_REPOSITORY KEY=\${SPEC_VAULT_KEY:-none} SKIP_DOTENV=\${MASTRA_SKIP_DOTENV:-unset}" >> ${log}\n`);
        chmodSync(join(box, tool), 0o755);
      }
      const env: NodeJS.ProcessEnv = { HOME: box, PATH: `${box}:/usr/bin:/bin` };
      execFileSync('/bin/sh', ['-c', studioScript()], { cwd: project, env, stdio: 'pipe', timeout: 30_000 });
      expect(readFileSync(log, 'utf8').trim()).toBe(`mastra dev REPOSITORY=${dirname(dirname(project))} KEY=none SKIP_DOTENV=1`);
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  });
});
