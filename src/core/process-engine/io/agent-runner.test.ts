import type { AgentProfile } from '../values/index.ts';
import { agentRunnerContract, type CheckSituation, turnRequest } from './agent-runner.contract.ts';
import { FixedRunnerCheck, ScriptedRunner } from './agent-runner.fixture.ts';
import type { RunnerVerdict } from './index.ts';

const PROFILE: AgentProfile = {
  name: 'stand-in',
  runner: 'claude-code',
  account: 'default',
  prompt: { brief: 'stand-in', references: [] },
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

const CHECK_VERDICTS: Readonly<Record<CheckSituation, RunnerVerdict>> = {
  ready: { kind: 'ok' },
  outdated: { kind: 'warning', message: 'the stand-in runner is older than its expected version' },
  missing: { kind: 'refused', message: 'the stand-in runner is missing' },
};

agentRunnerContract(
  'ScriptedRunner',
  {
    build: (script, situation) => ({ runner: new ScriptedRunner(script), check: new FixedRunnerCheck(CHECK_VERDICTS[situation]) }),
    verdicts: { ready: 'ok', outdated: 'warning', missing: 'refused' },
  },
  () => turnRequest('/stand-in', PROFILE),
);
