import type { AgentOperation } from '#engine/api';
import type { AgentRunner, RunnerAbilities, TurnHost, TurnRequest } from '#engine/io';
import { ScriptedRunner, type TurnScript } from '#engine/io/agent-runner.fixture.ts';
import type { AgentProfile, TurnEnd } from '#engine/values';
import { ACCEPTED_VERDICT, REPORT_WRITTEN, RESEARCH_RUNNERS, RESEARCH_TOOLS } from '../values/index.ts';
import type { ResearchRunners } from './research-entry.ts';

const STAND_IN_SESSION = 'stand-in-session';

const QUIET_ABILITIES: RunnerAbilities = { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: false, writesFiles: false, judgesCalls: false, loadsSkills: false };

function standInProfile(name: string): AgentProfile {
  return {
    name,
    runner: 'mastra-agent',
    account: 'stand-in',
    prompt: { brief: name, references: [] },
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

class ReportingRunner implements AgentRunner {
  readonly abilities: RunnerAbilities = QUIET_ABILITIES;
  readonly #operations: readonly AgentOperation[];
  readonly #report: string;
  readonly #prompts: string[];

  constructor(operations: readonly AgentOperation[], report: string, prompts: string[]) {
    this.#operations = operations;
    this.#report = report;
    this.#prompts = prompts;
  }

  async start(request: TurnRequest, host: TurnHost): Promise<TurnEnd> {
    this.#prompts.push(request.prompt);
    host.sessionStarted(STAND_IN_SESSION);
    await this.#served(RESEARCH_TOOLS.writeReport).call({ text: this.#report });
    await this.#served(RESEARCH_TOOLS.appendMark).call({ line: REPORT_WRITTEN });
    return { kind: 'ended', session: STAND_IN_SESSION, text: REPORT_WRITTEN };
  }

  #served(name: string): AgentOperation {
    const operation = this.#operations.find((served) => served.name === name);
    if (operation === undefined) throw new Error(`no served tool ${name}`);
    return operation;
  }
}

export type StandInResearchRunners = ResearchRunners & { readonly launched: string[]; readonly prompts: string[] };

function verdictScript(verdict: string | TurnScript | undefined): TurnScript {
  if (verdict === undefined) return { kind: 'answers', text: ACCEPTED_VERDICT };
  return typeof verdict === 'string' ? { kind: 'answers', text: verdict } : verdict;
}

export function standInResearchRunners(verdicts: readonly (string | TurnScript)[], report = 'a report with its sources'): StandInResearchRunners {
  const launched: string[] = [];
  const prompts: string[] = [];
  const answers = [...verdicts];
  return {
    launched,
    prompts,
    check: async () => ({ kind: 'ok' }),
    held: () => undefined,
    launch: (turn) => {
      launched.push(`${turn.step}: ${turn.runner}`);
      const profile = standInProfile(turn.runner);
      if (turn.runner === RESEARCH_RUNNERS.secondModel) return { runner: new ScriptedRunner(verdictScript(answers.shift())), profile };
      return { runner: new ReportingRunner(turn.operations, report, prompts), profile };
    },
  };
}
