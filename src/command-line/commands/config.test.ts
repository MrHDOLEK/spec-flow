import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT, main, type CliDeps } from '../../cli.ts';
import { BOUNDARY_AS_ROOT } from '#processes/spec-flow/values';
import { actorProfile, loadConfiguration, SCHEMA_FILE, schemaText } from '#adapters/settings-files';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import type { RunStore } from '#processes/spec-flow/storage';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';

type Scene = { home: string; repo: string; userFile: string; repoFile: string; out: string[]; err: string[]; store: RunStore; deps: CliDeps };

function scene(env: Record<string, string> = {}): Scene {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-config-'));
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(join(repo, 'src'));
  mkdirSync(home);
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
    env: { HOME: home, ...env },
    cwd: join(repo, 'src'),
    print: (line) => out.push(line),
    warn: (line) => err.push(line),
    redactor: new SecretRedactor(),
  };
  return { home, repo, userFile: join(home, '.config', 'spec-run', 'config.yaml'), repoFile: join(repo, '.spec-run.yaml'), out, err, store, deps };
}

function writeUser(s: Scene, text: string): void {
  mkdirSync(join(s.home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(s.userFile, text);
}

function placedText(s: Scene, backend = 'folder'): string {
  mkdirSync(join(s.home, 'notes'), { recursive: true });
  return `notes:\n  backend: ${backend}\n  folder: ~/notes\n  vault: notes\n${standInMachineText(s.home)}`;
}

function places(s: Scene) {
  return { home: s.home, cwd: s.deps.cwd, env: s.deps.env };
}

describe('config', { timeout: PROCESS_TEST_MS }, () => {
  it('config: the defaults pass the schema and carry the managed rules into every actor', async () => {
    const s = scene();
    writeUser(s, placedText(s));
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.done);
    const { configuration } = loadConfiguration(places(s));
    const developer = actorProfile(configuration, 'developer');
    expect(developer.deny).toContain('Bash(git push --force *)');
    expect(developer.ask).toEqual(['Bash(gh pr merge *)']);
    expect(developer.sandbox.denyRead).toContain('~/.ssh');
    expect(developer.sandbox.denyWrite).toEqual(['{git}/config', '{git}/hooks']);
    expect(configuration.language).toEqual({ owner: 'pl', record: 'en', knowledge: 'en' });
  });

  it('config: the defaults hold the accounts, runners, wait list, telemetry, context and serve keys', () => {
    const s = scene();
    const { configuration } = loadConfiguration(places(s));
    expect(configuration.accounts).toEqual({ default: {} });
    expect(configuration.auto.waitFor).toEqual(['scope', 'security', 'cost', 'irreversible']);
    expect(configuration.secrets.checkModelInput).toBe(false);
    expect(configuration.telemetry).toEqual({ heartbeatSeconds: 30 });
    expect(configuration.context).toEqual({ limitTokens: 500_000, windowTokens: 200_000, handOffGraceCalls: 3 });
    expect(configuration.serve).toEqual({ host: '127.0.0.1', port: 4112, answerWaitMinutes: 30 });
    expect(configuration.docker).toEqual({});
    const analyst = actorProfile(configuration, 'analyst');
    expect([analyst.runner, analyst.account, analyst.sandbox.kind, analyst.model, analyst.effort, analyst.browser.hosts]).toEqual(['claude-code', 'default', undefined, undefined, undefined, []]);
    expect(configuration.sandbox).toEqual({ kind: 'local' });
    const developer = actorProfile(configuration, 'developer');
    expect([developer.model, developer.effort]).toEqual(['opus', 'high']);
  });

  it('config: a repository file that widens fails with its line', async () => {
    const s = scene();
    writeUser(s, placedText(s));
    writeFileSync(s.repoFile, '# narrow only\nactors:\n  developer:\n    allow:\n      - Bash(curl *)\n');
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.failed);
    expect(s.err).toEqual([`${s.repoFile}:4 actors.developer.allow: repository files may only narrow`]);

    writeFileSync(s.repoFile, '# narrow only\nactors:\n  developer:\n    deny:\n      - Bash(curl *)\n');
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.done);
    const developer = actorProfile(loadConfiguration(places(s)).configuration, 'developer');
    expect(developer.deny).toContain('Bash(curl *)');
    expect(developer.deny).toContain('Bash(git push --force *)');
  });

  it('config: a repository file may lower a number and turn a commit rule off, never the reverse', async () => {
    const s = scene();
    writeUser(s, 'commits:\n  body: true\n');
    writeFileSync(s.repoFile, 'limits:\n  rounds: 3\ncommits:\n  body: false\nlanguage:\n  record: pl\n');
    const { configuration } = loadConfiguration(places(s));
    expect(configuration.limits.rounds).toBe(3);
    expect(configuration.commits.body).toBe(false);
    expect(configuration.language.record).toBe('pl');

    const refused: [string, string][] = [
      ['limits:\n  rounds: 9\n', 'limits.rounds'],
      ['commits:\n  trailers: true\n', 'commits.trailers'],
      ['commits:\n  check: /bin/true\n', 'commits.check'],
      ['language:\n  owner: en\n', 'language.owner'],
      ['actors:\n  developer:\n    sandbox:\n      write: ["/"]\n', 'actors.developer.sandbox.write'],
    ];
    for (const [text, path] of refused) {
      writeFileSync(s.repoFile, text);
      expect(() => loadConfiguration(places(s))).toThrow(`${path}: repository files may only narrow`);
    }
  });

  it('config: permission modes start at ask up to auto, boundary comes only from the user or the environment and never starts as root, and a repository only lowers them', () => {
    const s = scene();
    expect(loadConfiguration(places(s)).configuration.permissions).toEqual({ start: 'ask', highest: 'auto' });

    writeUser(s, 'permissions:\n  start: auto\n  highest: boundary\n');
    expect(loadConfiguration(places(s)).configuration.permissions).toEqual({ start: 'auto', highest: 'boundary' });
    writeFileSync(s.repoFile, 'permissions:\n  highest: auto\n');
    expect(loadConfiguration(places(s)).configuration.permissions).toEqual({ start: 'auto', highest: 'auto' });
    for (const text of ['permissions:\n  highest: boundary\n', 'permissions:\n  start: boundary\n']) {
      writeFileSync(s.repoFile, text);
      expect(() => loadConfiguration(places(s))).toThrow('repository files may only narrow');
    }
    writeFileSync(s.repoFile, '# none\n');

    writeUser(s, 'permissions:\n  start: boundary\n');
    expect(() => loadConfiguration(places(s))).toThrow(`${s.userFile}:2 permissions.start: the start mode is above the highest mode`);

    writeUser(s, '# none\n');
    const env = { ...s.deps.env, SPEC_RUN_PERMISSIONS_START: 'boundary', SPEC_RUN_PERMISSIONS_HIGHEST: 'boundary' };
    expect(loadConfiguration({ ...places(s), env }).configuration.permissions).toEqual({ start: 'boundary', highest: 'boundary' });
    expect(() => loadConfiguration({ ...places(s), env }, { uid: 0 })).toThrow(`SPEC_RUN_PERMISSIONS_START permissions.start: ${BOUNDARY_AS_ROOT}`);
    writeUser(s, 'permissions:\n  start: boundary\n  highest: boundary\n');
    expect(() => loadConfiguration(places(s), { uid: 0 })).toThrow(`${s.userFile}:2 permissions.start: ${BOUNDARY_AS_ROOT}`);
    expect(loadConfiguration(places(s), { uid: 501 }).configuration.permissions.start).toBe('boundary');
    writeUser(s, 'permissions:\n  start: auto\n  highest: boundary\n');
    expect(loadConfiguration(places(s), { uid: 0 }).configuration.permissions).toEqual({ start: 'auto', highest: 'boundary' });
    writeUser(s, '# none\n');
    expect(() => loadConfiguration({ ...places(s), env: { ...env, SPEC_RUN_PERMISSIONS_START: 'all' } })).toThrow('SPEC_RUN_PERMISSIONS_START=all: one of ask, auto, boundary');
  });

  it('config: the user file replaces a field and joins the deny rules', () => {
    const s = scene();
    writeUser(s, 'rules:\n  deny:\n    - Bash(rm -rf *)\nactors:\n  developer:\n    tools: [Read]\n');
    const { configuration } = loadConfiguration(places(s));
    expect(configuration.actors.developer.tools).toEqual(['Read']);
    expect(configuration.rules.deny).toContain('Bash(rm -rf *)');
    expect(configuration.rules.deny).toContain('Bash(git push --force *)');
  });

  it('config: check refuses anchors, aliases, merge keys, custom tags and unknown keys', async () => {
    const cases: [string, string][] = [
      ['notes:\n  vault: &v Manager\n', ':2 anchors are not allowed'],
      ['notes:\n  vault: *v\n', 'alias'],
      ['limits:\n  <<: {rounds: 4}\n', ':2 merge keys are not allowed'],
      ['notes:\n  vault: !secret x\n', ':2 the tag !secret is not allowed'],
      ['limits:\n  round: 4\n', ':2 limits.round: '],
    ];
    for (const [text, message] of cases) {
      const s = scene();
      writeUser(s, text);
      expect(await main(['config', 'check'], s.deps)).toBe(EXIT.failed);
      expect(s.err.join('\n')).toContain(message);
    }
  });

  it("config: commits.check resolves against the tool's own folder", () => {
    const s = scene();
    const { check } = loadConfiguration(places(s)).configuration.commits;
    expect(isAbsolute(check)).toBe(true);
    expect(existsSync(check)).toBe(true);
    writeUser(s, 'commits:\n  check: ~/checks/commit-msg\n');
    expect(loadConfiguration(places(s)).configuration.commits.check).toBe(join(s.home, 'checks', 'commit-msg'));
  });

  it('config: a file that is not a map of keys is refused', async () => {
    for (const text of ['- one\n', 'just words\n']) {
      const s = scene();
      writeUser(s, text);
      expect(await main(['config', 'check'], s.deps)).toBe(EXIT.failed);
      expect(s.err).toEqual([`${s.userFile}:1 the file must hold a map of keys`]);
    }
  });

  it('config: a path token that is not known fails with its line', async () => {
    const s = scene();
    writeUser(s, 'actors:\n  developer:\n    sandbox:\n      denyWrite:\n        - "{gti}/hooks"\n');
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.failed);
    expect(s.err).toEqual([
      `${s.userFile}:4 actors.developer.sandbox.denyWrite: unknown path token {gti}; known: {tmp}, {worktree}, {git}, {repository}, {notes}`,
    ]);
  });

  it('config: show --origin names the layer of each value', async () => {
    const s = scene({ SPEC_RUN_STALL_MINUTES: '1' });
    writeUser(s, '# mine\nactors:\n  developer:\n    allow:\n      - Bash(npm test *)\n');
    writeFileSync(s.repoFile, 'actors:\n  developer:\n    deny:\n      - Bash(curl *)\n');
    expect(await main(['config', 'show', 'developer', '--origin'], s.deps)).toBe(EXIT.done);
    expect(s.out).toContain(`actors.developer.allow: ["Bash(npm test *)"]  # user ${s.userFile}:4`);
    expect(s.out.find((line) => line.startsWith('actors.developer.deny: '))).toMatch(/# defaults .*defaults\.yaml:\d+, repository .*\.spec-run\.yaml:3$/);
    expect(s.out).toContain('limits.stallMinutes: 1  # environment SPEC_RUN_STALL_MINUTES');
    expect(s.out.some((line) => line.startsWith('actors.analyst.'))).toBe(false);
  });

  it('config: an environment value that is not a whole number fails', async () => {
    const s = scene({ SPEC_RUN_PERMISSION_MINUTES: 'soon' });
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.failed);
    expect(s.err).toEqual(['SPEC_RUN_PERMISSION_MINUTES=soon: a whole number of minutes above 0']);
  });

  it('config: set keeps a comment', async () => {
    const s = scene();
    writeUser(s, '# mine\nlimits:\n  rounds: 4 # four\n');
    expect(await main(['config', 'set', 'limits.critics', '3'], s.deps)).toBe(EXIT.done);
    expect(readFileSync(s.userFile, 'utf8')).toBe('# mine\nlimits:\n  rounds: 4 # four\n  critics: 3\n');

    expect(await main(['config', 'set', 'limits.critics', 'many'], s.deps)).toBe(EXIT.failed);
    expect(s.err.join('\n')).toContain('limits.critics');
    expect(readFileSync(s.userFile, 'utf8')).toBe('# mine\nlimits:\n  rounds: 4 # four\n  critics: 3\n');
  });

  it('config: set writes a new user file', async () => {
    const s = scene();
    expect(await main(['config', 'set', 'notes.backend', 'folder'], s.deps)).toBe(EXIT.done);
    expect(readFileSync(s.userFile, 'utf8')).toBe('notes:\n  backend: folder\n');
  });

  it('config: edit checks the edited copy before it replaces the user file', async () => {
    const s = scene();
    writeUser(s, 'limits:\n  rounds: 4\n');
    const editor = join(s.home, 'editor.sh');
    writeFileSync(editor, '#!/bin/sh\nprintf "limits:\\n  rounds: $ROUNDS\\n" > "$1"\n');
    chmodSync(editor, 0o755);
    s.deps.env.EDITOR = editor;
    s.deps.env.ROUNDS = 'none';
    expect(await main(['config', 'edit'], s.deps)).toBe(EXIT.failed);
    expect(readFileSync(s.userFile, 'utf8')).toBe('limits:\n  rounds: 4\n');
    s.deps.env.ROUNDS = '6';
    expect(await main(['config', 'edit'], s.deps)).toBe(EXIT.done);
    expect(readFileSync(s.userFile, 'utf8')).toBe('limits:\n  rounds: 6\n');
  });

  it('config: set and edit of the notes refuse while a run on them is open or suspended, and check names a run whose backend changed', async () => {
    const s = scene();
    const folderFile = placedText(s);
    writeUser(s, folderFile);
    await s.store.save({ ...freshSnapshot('ZZ-6', false), status: 'suspended', stop: 'clarify', notesBackend: 'folder' });
    expect(await main(['config', 'set', 'notes.backend', 'obsidian'], s.deps)).toBe(EXIT.failed);
    const editor = join(s.home, 'editor.sh');
    writeFileSync(editor, '#!/bin/sh\nprintf "notes:\\n  backend: obsidian\\n" > "$1"\n');
    chmodSync(editor, 0o755);
    s.deps.env.EDITOR = editor;
    expect(await main(['config', 'edit'], s.deps)).toBe(EXIT.failed);
    expect(readFileSync(s.userFile, 'utf8')).toBe(folderFile);
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.done);
    writeUser(s, placedText(s, 'obsidian'));
    expect(await main(['config', 'check'], s.deps)).toBe(EXIT.failed);
    expect(s.err).toEqual([
      'config set notes.backend: refused, the notes backend is in use by an open or suspended run: ZZ-6',
      'config edit: refused, the notes backend is in use by an open or suspended run: ZZ-6',
      'config check: notes.backend is obsidian, and the open or suspended run ZZ-6 uses folder',
    ]);
  });

  it('config: refused inside an actor', async () => {
    const s = scene({ SPEC_RUN_ACTOR: 'developer', EDITOR: '/usr/bin/true' });
    writeUser(s, 'limits:\n  rounds: 4\n');
    expect(await main(['config', 'set', 'limits.rounds', '9'], s.deps)).toBe(EXIT.failed);
    expect(await main(['config', 'edit'], s.deps)).toBe(EXIT.failed);
    expect(s.err).toEqual([
      'config set: refused inside an actor (SPEC_RUN_ACTOR=developer)',
      'config edit: refused inside an actor (SPEC_RUN_ACTOR=developer)',
    ]);
    expect(readFileSync(s.userFile, 'utf8')).toBe('limits:\n  rounds: 4\n');
  });

  it('config: schema.json is current', () => {
    expect(existsSync(SCHEMA_FILE), 'run: npm run config-schema').toBe(true);
    expect(readFileSync(SCHEMA_FILE, 'utf8'), 'run: npm run config-schema').toBe(schemaText());
  });
});
