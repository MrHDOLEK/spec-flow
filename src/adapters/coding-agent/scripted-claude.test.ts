import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { claudeHome } from './claude-home.fixture.ts';
import { installPath } from '#lib/install-root';
import { ACTORS, deskSystemPrompt, notePath } from '#processes/spec-flow/values';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { ACTOR_NAMES, actorProfile, loadConfiguration } from '#adapters/settings-files';
import { DESK_REPLY, type DeskStandIn, SIGNS_COMMAND, SIGNS_QUESTION, scriptedClaude } from './scripted-claude.fixture.ts';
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
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${notes}\n${standInMachineText(home)}`);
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

type PlayedCall = { kind: 'tool'; name: string; questions: string[] } | { kind: 'bash'; command: string };

function playedStep(program: string, actor: string): Promise<PlayedCall[]> {
  const child = spawn(process.execPath, [program], { stdio: ['pipe', 'pipe', 'ignore'] });
  const played: PlayedCall[] = [];
  const send = (entry: unknown) => child.stdin.write(`${JSON.stringify(entry)}\n`);
  const reply = (id: string, response: unknown) => send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
  send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: { PreToolUse: [{ hookCallbackIds: ['hook_0'] }] } } });
  send({ type: 'user', message: { role: 'user', content: "Run your step from your note's log." } });
  return new Promise((done) => {
    createInterface({ input: child.stdout }).on('line', (line) => {
      const entry = JSON.parse(line);
      if (entry.type === 'result') {
        child.stdin.end();
        done(played);
        return;
      }
      if (entry.type !== 'control_request') return;
      const request = entry.request;
      if (request.subtype === 'hook_callback') {
        played.push({ kind: 'bash', command: request.input.tool_input.command });
        reply(entry.request_id, { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } });
        return;
      }
      const params = request.message?.params ?? {};
      if (params.name !== 'spec_context') played.push({ kind: 'tool', name: params.name, questions: (params.arguments?.questions ?? []).map((question: { id: string }) => question.id) });
      const text = params.name === 'spec_context' ? `actor: ${actor}` : 'ok';
      reply(entry.request_id, { mcp_response: { result: { content: [{ type: 'text', text }] } } });
    });
  });
}

type DeskCall = { name: string; arguments: unknown };

const DESK_PROMPT = deskSystemPrompt({ owner: 'en', record: 'en', knowledge: 'en' });

function deskTurn(program: string, systemPrompt: string, line: string): Promise<DeskCall[]> {
  const child = spawn(process.execPath, [program], { stdio: ['pipe', 'pipe', 'ignore'] });
  const calls: DeskCall[] = [];
  const send = (entry: unknown) => child.stdin.write(`${JSON.stringify(entry)}\n`);
  send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: {}, systemPrompt } });
  send({ type: 'user', message: { role: 'user', content: line } });
  return new Promise((done) => {
    child.once('exit', () => done(calls));
    createInterface({ input: child.stdout }).on('line', (text) => {
      const entry = JSON.parse(text);
      if (entry.type === 'result') child.stdin.end();
      if (entry.type !== 'control_request' || entry.request.subtype !== 'mcp_message') return;
      const params = entry.request.message.params;
      calls.push({ name: params.name, arguments: params.arguments });
      const content = [{ type: 'text', text: params.name === 'spec_context' ? 'actor: analyst' : 'ok' }];
      send({ type: 'control_response', response: { subtype: 'success', request_id: entry.request_id, response: { mcp_response: { result: { content } } } } });
    });
  });
}

function deskStandIn(root: string, realDesk?: string): DeskStandIn {
  return { hold: join(root, 'hold'), log: join(root, 'desk.log'), ...(realDesk === undefined ? {} : { realDesk }) };
}

function recordingCli(root: string): { path: string; seen: string } {
  const path = join(root, 'real-claude');
  const seen = join(root, 'real.seen');
  writeFileSync(path, `#!/bin/sh\nhead -n 1 >> "${seen}"\n`);
  chmodSync(path, 0o755);
  return { path, seen };
}

describe('desk stand-in', { timeout: PROCESS_TEST_MS }, () => {
  it('desk stand-in: on the launch of the desk it replies to a plain line and forwards a line that starts with a role', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spec-run-desk-stand-in-'));
    folders.push(root);
    const program = scriptedClaude(join(root, 'bin'), { desk: deskStandIn(root) });

    const [plain, told] = await Promise.all([deskTurn(program, DESK_PROMPT, 'how far is the run?'), deskTurn(program, DESK_PROMPT, 'researcher: also read ADR_0003')]);

    expect(plain).toEqual([{ name: 'reply', arguments: { text: DESK_REPLY } }]);
    expect(told).toEqual([{ name: 'forward', arguments: { target: 'researcher' } }]);
    expect(readFileSync(join(root, 'desk.log'), 'utf8').trim().split('\n')).toHaveLength(2);
  });

  it('desk stand-in: with realDesk it hands the launch of the desk to that CLI and plays every other launch itself', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spec-run-desk-stand-in-'));
    folders.push(root);
    const real = recordingCli(root);
    const program = scriptedClaude(join(root, 'bin'), { desk: deskStandIn(root, real.path) });

    const [desk, actor] = await Promise.all([deskTurn(program, DESK_PROMPT, 'how far is the run?'), deskTurn(program, 'You are the analyst.', 'Write the entry.')]);

    const handed = existsSync(real.seen) ? readFileSync(real.seen, 'utf8').trim().split('\n') : [];
    expect(desk).toEqual([]);
    expect(actor).toEqual([]);
    expect(handed.map((line) => JSON.parse(line).request.systemPrompt)).toEqual([DESK_PROMPT]);
    expect(existsSync(join(root, 'desk.log'))).toBe(false);
  });
});

describe('scripted claude', { timeout: PROCESS_TEST_MS }, () => {
  it('scripted claude: the signs option asks one question and one Bash call', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spec-run-signs-'));
    folders.push(root);
    const signs = scriptedClaude(join(root, 'signs'), { signs: true });
    const plain = scriptedClaude(join(root, 'plain'));

    const played = await Promise.all([signs, plain].flatMap((program) => ['analyst', 'researcher'].map((actor) => playedStep(program, actor))));

    const asks = played.map((calls) => calls.filter((call) => call.kind === 'tool' && call.name === 'ask_owner'));
    const bashes = played.map((calls) => calls.filter((call) => call.kind === 'bash'));
    expect(asks).toEqual([[{ kind: 'tool', name: 'ask_owner', questions: [SIGNS_QUESTION] }], [], [], []]);
    expect(bashes).toEqual([[], [{ kind: 'bash', command: SIGNS_COMMAND }], [], []]);
  });

  it('scripted claude: the hold option holds each turn for its seconds', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spec-run-hold-'));
    folders.push(root);
    const held = scriptedClaude(join(root, 'held'), { holdSeconds: 1 });
    const startedAt = Date.now();

    await playedStep(held, 'analyst');

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1000);
  });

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
