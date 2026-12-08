import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { ProgramStart, SpawnedPrograms, StartedProgram } from '../spawned-programs/index.ts';
import { programGroups } from '../spawned-programs/index.ts';
import { gitCommandsContract, INSIDE_WORK_TREE, MISSING_OBJECT, TOP_FOLDER } from './git-commands.contract.ts';
import { ScriptedGit } from './git-commands.fixture.ts';
import { type GitChild, SpawnedGit } from './index.ts';

const STANDING_REPOSITORY = '/repositories/standing';
const DEFAULT_ENVIRONMENT: NodeJS.ProcessEnv = { HOME: '/home/default' };
const CALL_ENVIRONMENT: NodeJS.ProcessEnv = { HOME: '/home/call' };
const CHECK_MARK = Buffer.from('✓\n');

function environmentWithoutGitSteering(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([variable]) => !variable.startsWith('GIT_')));
}

function freshRepository(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'git-commands-')));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q'], { cwd: folder, env: environmentWithoutGitSteering() });
  return folder;
}

gitCommandsContract('SpawnedGit', () => {
  const programs = programGroups();
  onTestFinished(async () => {
    await programs.endAll(0);
  });
  return { git: new SpawnedGit(programs, environmentWithoutGitSteering()), repository: freshRepository() };
});

gitCommandsContract('ScriptedGit', () => ({
  git: new ScriptedGit([
    { args: INSIDE_WORK_TREE, cwd: STANDING_REPOSITORY, reply: { code: 0, stdout: 'true\n', stderr: '' } },
    { args: MISSING_OBJECT, cwd: STANDING_REPOSITORY, reply: { code: 128, stdout: '', stderr: 'fatal: Not a valid object name no-such-object\n' } },
    { args: TOP_FOLDER, cwd: STANDING_REPOSITORY, reply: { code: 0, stdout: `${STANDING_REPOSITORY}\n`, stderr: '' } },
  ]),
  repository: STANDING_REPOSITORY,
}));

class FakeGitChild extends EventEmitter {
  readonly pid = 7;
  readonly stdin = null;
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
}

class RecordingPrograms implements SpawnedPrograms<GitChild> {
  readonly starts: ProgramStart[] = [];
  readonly child = new FakeGitChild();

  start(program: ProgramStart): StartedProgram<GitChild> {
    this.starts.push(program);
    return { pid: this.child.pid, args: [...program.args], child: this.child };
  }

  started(): StartedProgram<GitChild>[] {
    return [];
  }

  refuseStarts(): void {}

  async endAll(): Promise<number[]> {
    return [];
  }
}

describe('git-commands isolation', () => {
  it('SpawnedGit starts git with the args in the named folder and the default environment', async () => {
    const programs = new RecordingPrograms();
    const git = new SpawnedGit(programs, DEFAULT_ENVIRONMENT);

    const reply = git.run(['status', '--short'], { cwd: STANDING_REPOSITORY });
    programs.child.emit('close', 0);
    await reply;

    expect(programs.starts).toEqual([{ command: 'git', args: ['status', '--short'], cwd: STANDING_REPOSITORY, env: DEFAULT_ENVIRONMENT }]);
  });

  it('an environment named by the call wins over the default', async () => {
    const programs = new RecordingPrograms();
    const git = new SpawnedGit(programs, DEFAULT_ENVIRONMENT);

    const reply = git.run(['status'], { env: CALL_ENVIRONMENT });
    programs.child.emit('close', 0);
    await reply;

    expect(programs.starts[0]?.env).toBe(CALL_ENVIRONMENT);
  });

  it('output split inside one character reads back whole', async () => {
    const programs = new RecordingPrograms();
    const git = new SpawnedGit(programs, DEFAULT_ENVIRONMENT);

    const reply = git.run(['log', '-1']);
    programs.child.stdout.emit('data', CHECK_MARK.subarray(0, 1));
    programs.child.stdout.emit('data', CHECK_MARK.subarray(1));
    programs.child.emit('close', 0);

    expect((await reply).stdout).toBe('✓\n');
  });

  it('a program that cannot start replies with code 1 and the error text', async () => {
    const programs = new RecordingPrograms();
    const git = new SpawnedGit(programs, DEFAULT_ENVIRONMENT);

    const reply = git.run(['status']);
    programs.child.emit('error', new Error('spawn git ENOENT'));
    programs.child.emit('close', -2);

    expect(await reply).toEqual({ code: 1, stdout: '', stderr: 'spawn git ENOENT' });
  });
});
