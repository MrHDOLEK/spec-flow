import { afterEach, describe, expect, it } from 'vitest';
import type { AgentOperation } from '#engine/api';
import type { AgentRunner, TurnHost, TurnRequest } from '#engine/io';
import { ScriptedRunner } from '#engine/io/agent-runner.fixture.ts';
import type { AgentProfile, TurnEnd } from '#engine/values';
import { type DeskParts, openRun } from '#processes/spec-flow/api';
import { DESK_KEY, OWNER_TOLD } from '#processes/spec-flow/values';
import { type LocalWiring, localRunWiring, processObjects, processWiring } from '#command-line/start-up';
import { SecretRedactor } from '#lib/secret-redaction';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { allNotes, cleanScenes, count, opened, scene, TICKET } from './join-scene.fixture.ts';
import type { ToolScript } from './tool-launch.fixture.ts';

afterEach(cleanScenes);

const WAIT_MS = 5000;
const DESK_SESSION = 'desk-session';
const PLAIN_LINE = 'how far is the run?';
const DESK_ANSWER = 'the analyst writes its Work section';
const FORWARD_LINE = 'analyst: also read ADR_0003';
const FORWARD_TARGET = 'analyst';
const SAVE_FAILED = 'the store refused the save';

class DeskTerminal extends ScriptedTerminal {
  readonly printed: string[] = [];
  readonly sideTurns: boolean[] = [];
  idle: ((line: string) => void) | undefined;

  listen(idle: (line: string) => void): void {
    this.idle = idle;
  }

  print(line: string): void {
    this.printed.push(line);
  }

  showSideTurn(busy: boolean): void {
    this.sideTurns.push(busy);
  }
}

class ForwardingRunner implements AgentRunner {
  readonly abilities = new ScriptedRunner({ kind: 'works' }).abilities;
  readonly #operations: readonly AgentOperation[];

  constructor(operations: readonly AgentOperation[]) {
    this.#operations = operations;
  }

  async start(_request: TurnRequest, host: TurnHost): Promise<TurnEnd> {
    host.sessionStarted(DESK_SESSION);
    const input = { target: FORWARD_TARGET };
    const verdict = await host.decideCall({ kind: 'agent-tool', name: 'mcp__spec-run__forward', moment: 'before-call', input });
    const forward = this.#operations.find((operation) => operation.name === 'forward');
    if (verdict.kind !== 'pass' || forward === undefined) return { kind: 'failed', session: DESK_SESSION, reason: 'forward not passed' };
    await forward.call(input);
    return { kind: 'ended', session: DESK_SESSION, text: '' };
  }
}

function deskProfile(): AgentProfile {
  return {
    name: DESK_KEY,
    runner: 'claude-code',
    account: 'default',
    prompt: { brief: DESK_KEY, references: [] },
    tools: [],
    allow: [],
    deny: [],
    ask: [],
    sandbox: { kind: 'local', kindFrom: 'machine', machineKind: 'local', write: [], read: [], denyRead: [], denyWrite: [], domains: [] },
    browser: { hosts: [] },
    toolServers: [],
    plugins: [],
    skills: [],
    environment: [],
    credentials: {},
  };
}

function wiredDesk(cwd: string, runner: (operations: readonly AgentOperation[]) => AgentRunner): LocalWiring['desk'] {
  return (_control, operations) => {
    const parts: DeskParts = {
      open: async () => ({ runner: runner(operations), profile: deskProfile(), cwd, launch: 'ask-each', stallMinutes: 3, turnsPerRun: 50, release: async () => undefined }),
    };
    return parts;
  };
}

function failingSave<Store extends object>(store: Store): Store {
  return new Proxy(store, {
    get: (target, key) => {
      if (key === 'save') return () => Promise.reject(new Error(SAVE_FAILED));
      const member: unknown = Reflect.get(target, key);
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), `waited ${WAIT_MS} ms`).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function typedDuringAnalystWork(terminal: DeskTerminal, line: string, answered: () => boolean): ToolScript {
  let typed = false;
  return async (act) => {
    if (typed || act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
    typed = true;
    await act.call('set_section', { section: 'Work', body: 'analyst work' });
    terminal.idle?.(line);
    await until(answered);
    await act.call('note_log', { line: 'work written' });
    return { kind: 'ended', sessionId: '', text: '' };
  };
}

describe('whole run with a desk', { timeout: PROCESS_TEST_MS }, () => {
  it('whole run with a desk: a plain line gets the desk reply under the desk key, and no note gets a line', async () => {
    const s = scene();
    await opened(s);
    const terminal = new DeskTerminal();
    const reply = `◆ ${DESK_KEY}: ${DESK_ANSWER}`;
    s.script = typedDuringAnalystWork(terminal, PLAIN_LINE, () => terminal.printed.includes(reply));

    await s.cli(['start', 'ZZ-1'], { terminal, desk: wiredDesk(s.repo, () => new ScriptedRunner({ kind: 'answers', text: DESK_ANSWER })) });

    expect(terminal.printed.filter((line) => line === reply)).toHaveLength(1);
    expect(allNotes(s)).not.toContain(PLAIN_LINE);
    expect(allNotes(s)).not.toContain(DESK_ANSWER);
  });

  it("whole run with a desk: a forward puts the owner's whole line once into the target's note", async () => {
    const s = scene();
    await opened(s);
    const terminal = new DeskTerminal();
    s.script = typedDuringAnalystWork(terminal, FORWARD_LINE, () => s.note(TICKET, FORWARD_TARGET).includes(FORWARD_LINE));

    await s.cli(['start', 'ZZ-1'], { terminal, desk: wiredDesk(s.repo, (operations) => new ForwardingRunner(operations)) });

    expect(count(s.note(TICKET, FORWARD_TARGET), `${OWNER_TOLD}${FORWARD_LINE}`)).toBe(1);
    expect(count(allNotes(s), FORWARD_LINE)).toBe(1);
    expect(terminal.sideTurns).toEqual([true, false]);
  });
});

describe('desk opening', { timeout: PROCESS_TEST_MS }, () => {
  it('desk opening: a save that fails after the desk is seated releases the desk and the claim', async () => {
    const s = scene();
    await opened(s);
    const released: string[] = [];
    const wiring = await processWiring({ objects: processObjects(), redactor: new SecretRedactor(), parts: s.parts(), terminal: new DeskTerminal(), home: s.home, env: s.env, cwd: s.repo, print: () => {} });
    const parts: DeskParts = {
      open: async () => ({ runner: new ScriptedRunner({ kind: 'works' }), profile: deskProfile(), cwd: s.repo, launch: 'ask-each', stallMinutes: 3, turnsPerRun: 50, release: async () => void released.push(DESK_KEY) }),
    };
    const failing = { ...wiring, store: failingSave(wiring.store), desk: () => parts };

    const first = await openRun(localRunWiring(failing), { specId: 'ZZ-1', kind: 'start' }).catch((error: Error) => error.message);
    const again = await openRun(localRunWiring(failing), { specId: 'ZZ-1', kind: 'start' }).catch((error: Error) => error.message);
    wiring.stores.close();

    expect({ first, again, released }).toEqual({ first: SAVE_FAILED, again: SAVE_FAILED, released: [DESK_KEY, DESK_KEY] });
  });
});
