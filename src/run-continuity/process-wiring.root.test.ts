import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { standInMachineText, standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import { configureFilePath } from '#adapters/secret-store';
import { VAULT_KEY_NAME } from '#processes/spec-flow/values';
import { STAND_IN_KEY, type PluginStandIn, startPluginStandIn } from '#adapters/notes-vault-plugin/plugin-stand-in.fixture.ts';
import { processFlowParts, processWiring, runTerminal } from '#command-line/start-up';
import { standInObjects } from './run-claims.fixture.ts';
import { LineChannel, ViewChannel } from '#bridges/terminal-view';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { xdgFolders } from '#lib/xdg-folders';

const folders: string[] = [];
const standIns: PluginStandIn[] = [];

afterEach(async () => {
  for (const standIn of standIns.splice(0)) {
    standIn.server.closeAllConnections();
    await new Promise((resolve) => standIn.server.close(resolve));
  }
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Place = { root: string; home: string; cwd: string; vault: string; bin: string; opLog: string };

function place(): Place {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-wiring-')));
  folders.push(root);
  const made = { root, home: join(root, 'home'), cwd: join(root, 'repo'), vault: join(root, 'vault'), bin: join(root, 'bin'), opLog: join(root, 'op.log') };
  for (const folder of [made.home, made.cwd, join(made.vault, 'Boards'), made.bin]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(made.vault, 'Boards', 'Pipeline.md'), '## Backlog\n');
  writeFileSync(join(made.bin, 'op'), `#!/bin/sh\necho "$@" >> '${made.opLog}'\nexit 1\n`);
  chmodSync(join(made.bin, 'op'), 0o755);
  return made;
}

function userFile(home: string, text: string): void {
  for (const folder of [join(home, '.config', 'spec-run'), join(home, 'notes')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `${text}${standInPlacesText(home, join(home, 'notes'))}`);
}

describe('run wiring', { timeout: PROCESS_TEST_MS }, () => {
  it('secrets: the run reads the vault key from the secret source the configuration names, not from its environment', async () => {
    const p = place();
    userFile(p.home, 'secrets:\n  source: file\n');
    writeFileSync(configureFilePath(xdgFolders({}, p.home).configuration), `${VAULT_KEY_NAME}=${STAND_IN_KEY}\n`, { mode: 0o600 });
    const standIn = await startPluginStandIn(p.vault);
    standIns.push(standIn);
    const env = { HOME: p.home, PATH: `${p.bin}:/usr/bin:/bin`, [VAULT_KEY_NAME]: 'a-key-from-the-environment' };
    const flow = await processFlowParts(env, { cwd: p.cwd, pluginUrl: standIn.url, redactor: new SecretRedactor() });
    expect(await flow.board('show')).toContain('## Backlog');
    expect(standIn.calls.length).toBeGreaterThan(0);
  });

  it("run wiring: the launch policy comes from the configuration, with each step's places from git", async () => {
    const p = place();
    mkdirSync(join(p.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(p.home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(p.root, 'notes')}\nlimits:\n  permissionMinutes: 4\n${standInMachineText(p.home)}`);
    execFileSync('git', ['init', '-q', '-b', 'main', p.cwd]);
    execFileSync('git', ['-C', p.cwd, 'commit', '-q', '--allow-empty', '-m', 'chore: start'], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    const worktree = join(p.root, 'repo-ZZ-1');
    execFileSync('git', ['-C', p.cwd, 'worktree', 'add', '-q', '-b', 'ZZ-1', worktree]);
    const wiring = await processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: p.home, env: { HOME: p.home, SPEC_RUN_CLAUDE_HOME: join(p.home, '.claude-mastra') }, cwd: p.cwd });
    try {
      const policy = wiring.policy;
      expect(policy.profile({ actor: 'developer', slice: 'S1' })).toMatchObject({ name: 'developer', lane: 'S1' });
      expect(() => policy.profile({ actor: 'nobody' })).toThrow('no profile for nobody');
      expect(policy.permissionMinutes).toBe(4);
      expect(policy.commits.script).toContain('#!');
      expect(policy.claudeHome).toBe(join(p.home, '.claude-mastra'));
      expect(policy.skillsFolder).toBe(join(p.home, '.local', 'share', 'spec-run', 'apm'));
      expect(policy.languages).toEqual(wiring.languages);
      const places = policy.places({ specId: 'ZZ-1', owner: 'S1', noteActor: 'developer', role: 'slice', cwd: worktree });
      expect(places).toMatchObject({
        '{worktree}': realpathSync(worktree),
        '{git}': join(realpathSync(p.cwd), '.git'),
        '{repository}': realpathSync(p.cwd),
        '{notes}': join(p.root, 'notes'),
      });
      expect(existsSync(places['{tmp}'])).toBe(true);
      policy.removeTmp('ZZ-1');
      expect(existsSync(places['{tmp}'])).toBe(false);
    } finally {
      wiring.stores.close();
    }
  });

  it("secrets: an actor's SSH key comes from the secret source the configuration names", async () => {
    const p = place();
    userFile(p.home, 'secrets:\n  source: file\n');
    mkdirSync(join(p.home, '.ssh'), { recursive: true });
    writeFileSync(join(p.home, '.ssh', 'actor_key'), 'stand-in key text\n', { mode: 0o600 });
    writeFileSync(configureFilePath(xdgFolders({}, p.home).configuration), 'ACTOR_SSH_KEY=~/.ssh/actor_key\n', { mode: 0o600 });
    const wiring = await processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: p.home, env: { HOME: p.home, PATH: `${p.bin}:/usr/bin:/bin` }, cwd: p.cwd });
    try {
      expect(await wiring.sshKey('ACTOR_SSH_KEY')).toBe('stand-in key text\n');
      expect(existsSync(p.opLog)).toBe(false);
    } finally {
      wiring.stores.close();
    }
  });

  it('run wiring: the limits and the languages come from the configuration, and the environment overrides a limit', async () => {
    const p = place();
    userFile(p.home, 'limits:\n  stallMinutes: 9\n  taskMinutes: 70\n  permissionMinutes: 4\nlanguage:\n  owner: en\n');
    const wiring = await processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: p.home, env: { HOME: p.home, SPEC_RUN_TASK_MINUTES: '3' }, cwd: p.cwd });
    try {
      expect({ stall: wiring.stallMinutes, task: wiring.taskMinutes, permission: wiring.permissionMinutes }).toEqual({ stall: 9, task: 3, permission: 4 });
      expect(wiring.languages).toEqual({ owner: 'en', record: 'en', knowledge: 'en' });
    } finally {
      wiring.stores.close();
    }
  });

  it('terminal: with a terminal input and a piped output, the run asks its questions and permissions in lines', async () => {
    const input = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const output = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    const terminalOf = (stdin: boolean, stdout: boolean) => {
      Object.defineProperty(process.stdin, 'isTTY', { value: stdin, configurable: true });
      Object.defineProperty(process.stdout, 'isTTY', { value: stdout, configurable: true });
      return runTerminal(new SecretRedactor());
    };
    try {
      const piped = await terminalOf(true, false);
      expect([piped instanceof LineChannel, piped.present]).toEqual([true, true]);
      expect(await terminalOf(true, true)).toBeInstanceOf(ViewChannel);
      expect((await terminalOf(false, false)).present).toBe(false);
    } finally {
      for (const [stream, descriptor] of [[process.stdin, input], [process.stdout, output]] as const) {
        if (descriptor) Object.defineProperty(stream, 'isTTY', descriptor);
        else Reflect.deleteProperty(stream, 'isTTY');
      }
    }
  });

  it("rows: a given print, as serve's, still feeds the rows that the owner's status reads", async () => {
    const p = place();
    userFile(p.home, '');
    const printed: string[] = [];
    const wiring = await processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: p.home, env: { HOME: p.home }, cwd: p.cwd, print: (line) => printed.push(line) });
    try {
      wiring.progress('ZZ-1').event({ at: new Date(2026, 11, 6, 9, 0, 0), subject: 'ZZ-1', stage: 'analyst', step: 'work', what: 'started: session s-1' });
      expect(printed).toHaveLength(1);
      expect(wiring.rows?.rows().map((row) => `${row.stage} ${row.step}`)).toEqual(['analyst work']);
    } finally {
      wiring.stores.close();
    }
  });
});
