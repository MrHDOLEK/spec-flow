import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROCESS_TEST_MS } from '../src/process-test-timeout.fixture.ts';

const project = dirname(dirname(realpathSync(fileURLToPath(import.meta.url))));
const launcher = join(project, 'bin', 'spec-run');

function executable(path: string, text: string): void {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
}

function scratch() {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-bin-'));
  const stubs = join(root, 'stubs');
  const nvm = join(root, 'nvm');
  const links = join(root, 'links');
  const log = join(root, 'calls.log');
  for (const folder of [stubs, nvm, links]) mkdirSync(folder);
  const node = join(stubs, 'node');
  executable(
    node,
    `#!/bin/bash\necho "node $*" >> ${log}\necho "node CLAUDE_HOME=\${SPEC_RUN_CLAUDE_HOME:-unset}" >> ${log}\necho "node REPOSITORY=\${SPEC_RUN_REPOSITORY:-unset}" >> ${log}\n`,
  );
  executable(
    join(stubs, 'op'),
    `#!/bin/bash\necho "op $*" >> ${log}\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`,
  );
  writeFileSync(
    join(nvm, 'nvm.sh'),
    `nvm() { echo "nvm $*" >> ${log}; [ "$1" = which ] && echo ${node}; }\n`,
  );
  const link = join(links, 'spec-run');
  symlinkSync(launcher, link);
  return { root, stubs, nvm, link, log, node };
}

function run(args: string[], env: Record<string, string> = {}) {
  const box = scratch();
  execFileSync(box.link, args, {
    env: { HOME: box.root, NVM_DIR: box.nvm, PATH: `${box.stubs}:/usr/bin:/bin`, ...env },
  });
  return { ...box, calls: readFileSync(box.log, 'utf8').trimEnd().split('\n') };
}

describe('bin', { timeout: PROCESS_TEST_MS }, () => {
  it('bin: takes node from nvm which with the version in .nvmrc', () => {
    const { calls } = run(['status', 'ZZ-1']);
    expect(calls).toContain(`nvm which ${readFileSync(join(project, '.nvmrc'), 'utf8').trim()}`);
  });

  it('bin: execs node on the CLI with no op run, found from its real path through a link', () => {
    const { calls } = run(['start', 'ZZ-1', '--auto']);
    expect(calls.filter((line) => line.startsWith('op '))).toEqual([]);
    expect(calls).toContain(`node ${project}/src/cli.ts start ZZ-1 --auto`);
  });

  it('bin: passes SPEC_RUN_CLAUDE_HOME to the run', () => {
    const { calls } = run(['status', 'ZZ-1'], { SPEC_RUN_CLAUDE_HOME: '/Users/someone/.claude-mastra' });
    expect(calls).toContain('node CLAUDE_HOME=/Users/someone/.claude-mastra');
  });

  it('bin: sets SPEC_RUN_REPOSITORY to the repository that holds it', () => {
    const { calls } = run(['status', 'ZZ-1']);
    expect(calls).toContain(`node REPOSITORY=${dirname(dirname(project))}`);
  });

  it('bin: spec-run mcp starts node without op run', () => {
    const { calls } = run(['mcp']);
    expect(calls.filter((line) => line.startsWith('op '))).toEqual([]);
    expect(calls).toContain(`node ${project}/src/cli.ts mcp`);
  });

  it('bin: the key file holds one op reference each for SPEC_VAULT_KEY, SPEC_RUN_STUDIO_TOKEN and SPEC_RUN_SERVE_TOKEN', () => {
    const file = join(project, 'vault-key.env');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toMatch(/^SPEC_VAULT_KEY=op:\/\/[^\s]+\nSPEC_RUN_STUDIO_TOKEN=op:\/\/[^\s]+\nSPEC_RUN_SERVE_TOKEN=op:\/\/[^\s]+\n$/);
  });
});
