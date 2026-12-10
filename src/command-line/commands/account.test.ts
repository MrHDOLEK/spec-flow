import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT, main, type CliDeps } from '../../cli.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';

function scene() {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-accounts-'));
  const home = join(root, 'home');
  const claude = join(home, '.claude');
  mkdirSync(join(claude, 'plugins'), { recursive: true });
  mkdirSync(join(claude, 'skills'));
  writeFileSync(join(claude, 'settings.json'), '{}');
  writeFileSync(join(claude, 'CLAUDE.md'), '# rules');
  writeFileSync(join(claude, '.credentials.json'), '{"token":"secret-login"}');
  const out: string[] = [];
  const err: string[] = [];
  const unused = () => {
    throw new Error('not used');
  };
  const store = memoryRunStore();
  const deps: CliDeps = {
    store: () => store,
    claims: () => standInClaims(tmpdir()),
    flow: { record: unused, actorServer: unused, newSpec: unused, board: unused, specKnown: unused, projectHook: async () => undefined, boardInitMissing: async () => ({ lines: [], refusal: undefined }) },
    runSpec: unused,
    runProcess: unused,
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: unused,
    installMachine: unused,
    env: { HOME: home, SPEC_RUN_CLAUDE_HOME: claude },
    cwd: root,
    print: (line) => out.push(line),
    warn: (line) => err.push(line),
    redactor: new SecretRedactor(),
  };
  return { home, claude, out, err, deps, userFile: join(home, '.config', 'spec-run', 'config.yaml') };
}

describe('accounts', { timeout: PROCESS_TEST_MS }, () => {
  it('accounts: add builds a home of links outside ~/.claude, list names it, remove takes it away', async () => {
    const s = scene();
    const work = join(s.home, '.claude-account-work');
    expect(await main(['account', 'add', 'default'], s.deps)).toBe(EXIT.failed);
    expect(await main(['account', 'add', 'work'], s.deps)).toBe(EXIT.done);
    expect(lstatSync(join(work, 'settings.json')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(work, 'plugins'))).toBe(join(s.claude, 'plugins'));
    expect(readlinkSync(join(work, 'CLAUDE.md'))).toBe(join(s.claude, 'CLAUDE.md'));
    expect(existsSync(join(work, '.credentials.json'))).toBe(false);
    expect(readFileSync(s.userFile, 'utf8')).toContain(`accounts:\n  work:\n    home: ${work}`);
    expect(s.out.at(-1)).toBe(`account add: work at ${work}. Run CLAUDE_CONFIG_DIR=${work} claude, then /login once.`);
    expect(await main(['account', 'add', 'work'], s.deps)).toBe(EXIT.failed);
    s.out.length = 0;
    expect(await main(['account', 'list'], s.deps)).toBe(EXIT.done);
    expect(s.out).toEqual([`default ${s.claude}`, `work ${work}`]);
    expect(await main(['account', 'remove', 'work'], s.deps)).toBe(EXIT.done);
    expect(existsSync(work)).toBe(false);
    expect(readFileSync(s.userFile, 'utf8')).not.toContain('work');
    expect(existsSync(join(s.claude, 'settings.json'))).toBe(true);
    expect(await main(['account', 'remove', 'default'], s.deps)).toBe(EXIT.failed);
  });
});
