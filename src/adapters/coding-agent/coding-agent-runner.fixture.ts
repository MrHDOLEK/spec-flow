import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import type { TurnRequest } from '../../core/process-engine/io/index.ts';
import type { ActorProfile } from '../../core/process-engine/values/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { ActorProcesses } from './actor-processes.ts';
import type { AuthorMarks } from './author-marks.ts';
import { CodingAgentRunner, type ContextWatches } from './coding-agent-runner.ts';
import { type StubBox, stubBox } from './stub-claude.fixture.ts';

const STALL_MINUTES = 15;

export const TURN_PROFILE: ActorProfile = {
  actor: 'coding-agent',
  runner: 'claude-code',
  account: 'default',
  prompt: { brief: 'coding agent', references: [] },
  tools: [],
  allow: [],
  deny: [],
  ask: [],
  sandbox: { kind: 'local', write: [], read: [], denyRead: [], denyWrite: [], domains: [] },
  browser: { hosts: [] },
  mcpServers: [],
  plugins: [],
  skills: [],
  environment: [],
  credentials: {},
};

export function workFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-turn-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

export function codingTurn(cwd: string, choices: Partial<TurnRequest> = {}): TurnRequest {
  return { step: 'answer', cwd, prompt: 'Say done.', profile: TURN_PROFILE, launch: 'judged', skills: [], start: 'first', ...choices };
}

export type StubChoices = {
  readonly stub?: Readonly<Record<string, string>>;
  readonly authorMarks?: AuthorMarks;
  readonly contextWatches?: ContextWatches;
};

export type StubbedRunner = { readonly runner: CodingAgentRunner; readonly box: StubBox; readonly processes: ActorProcesses };

export function stubbedRunner(choices: StubChoices = {}): StubbedRunner {
  const box = stubBox('protocol');
  const processes = new ActorProcesses();
  const runner = new CodingAgentRunner({
    claude: box.claude,
    processes,
    environment: { ...process.env, STUB_LOG: box.log, ...choices.stub },
    redactor: new SecretRedactor(),
    stallMinutes: STALL_MINUTES,
    authorMarks: choices.authorMarks,
    contextWatches: choices.contextWatches,
  });
  return { runner, box, processes };
}
