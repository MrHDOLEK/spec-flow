import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeHome } from './claude-home.fixture.ts';
import { installPath } from '#lib/install-root';
import { ACTORS, notePath } from '#processes/spec-flow/values';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { ACTOR_NAMES, actorProfile, loadConfiguration } from '#adapters/settings-files';
import { scriptedClaude } from './scripted-claude.fixture.ts';
import { COMMIT_IDENTITY } from '#lib/git-commands/commit-identity.fixture.ts';

const CLI = installPath('src', 'cli.ts');
const TICKET = 'Tickets/ZZ-1-print-the-date';
const HOOK = '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n- **Plans:** none. The spec file is the plan.\n- **Worktree:** no\n';
const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=spec-run test', '-c', 'user.email=spec-run@test.invalid'];
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type StandInPlace = { repo: string; notes: string; env: NodeJS.ProcessEnv };

function git(repo: string, args: string[]): void {
  const answer = spawnSync('git', ['-C', repo, ...QUIET_GIT, ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`git ${args.join(' ')}: ${answer.stderr}`);
}

function profilePlugins(home: string, repo: string): string[] {
  const { configuration } = loadConfiguration({ home, cwd: repo, env: {} });
  return [...new Set(ACTOR_NAMES.flatMap((actor) => actorProfile(configuration, actor).plugins))];
}

function standInPlace(): StandInPlace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-scripted-')));
  folders.push(root);
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  const notes = join(root, 'notes');
  for (const folder of [join(home, '.config', 'spec-run'), join(repo, 'docs', 'specs'), notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${notes}\n`);
  writeFileSync(join(repo, 'docs', 'specs', 'README.md'), HOOK);
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'docs: hook']);
  const plugins = claudeHome(profilePlugins(home, repo).map((name) => ({ name, enabled: true })));
  folders.push(plugins);
  const env = { HOME: home, PATH: process.env.PATH, SPEC_LOCK_DIR: join(root, 'locks'), SPEC_RUN_CLAUDE_HOME: plugins, SPEC_RUN_CLAUDE_PATH: scriptedClaude(join(root, 'bin')), ...COMMIT_IDENTITY };
  return { repo, notes, env };
}

function specRun(place: StandInPlace, args: string[]): number | null {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env: place.env, stdio: 'ignore', timeout: PROCESS_TEST_MS }).status;
}

describe('scripted claude', { timeout: PROCESS_TEST_MS }, () => {
  it('scripted runner writes the notes', () => {
    const place = standInPlace();
    specRun(place, ['board', 'init']);
    specRun(place, ['new', '--no-start', 'ZZ-1', 'Print', 'the', 'date']);

    const status = specRun(place, ['start', 'ZZ-1']);

    const notes = ACTORS.map((actor) => readFileSync(join(place.notes, notePath(TICKET, actor)), 'utf8'));
    expect(status).toBe(0);
    for (const [index, actor] of ACTORS.entries()) {
      expect(notes[index]).toContain(`## Work\n\n${actor} work\n`);
      expect(notes[index]).toContain(`## Feedback\n\n${actor} feedback\n`);
      expect(notes[index]).toMatch(/ — work written\n[\s\S]* — feedback written\n/);
    }
  });
});
