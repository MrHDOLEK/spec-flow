import type { AgentRunner, RunnerAbilities, RunnerCheck, RunnerVerdict, TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import type { TurnEnd } from '../../core/process-engine/values/index.ts';
import type { CodingTurnLaunch } from './coding-agent-run.ts';
import { checkInstalledCli, sdkExpectedCliVersion } from './cli-version.ts';
import { launchedCodingTurn } from './coding-agent-launch.ts';

const CODING_AGENT_ABILITIES: RunnerAbilities = {
  holdsEndUntilRecorded: false,
  rewritesToolInput: false,
  resumesSessions: true,
  writesFiles: true,
  judgesCalls: true,
  loadsSkills: true,
};

export class CodingAgentRunner implements AgentRunner {
  readonly abilities: RunnerAbilities = CODING_AGENT_ABILITIES;
  readonly #launch: CodingTurnLaunch;

  constructor(launch: CodingTurnLaunch) {
    this.#launch = launch;
  }

  start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
    return launchedCodingTurn(this.#launch, request, host, signal);
  }
}

export class CodingAgentCheck implements RunnerCheck {
  readonly #claude: string;
  readonly #expected: string;

  constructor(claude: string, expected: string = sdkExpectedCliVersion()) {
    this.#claude = claude;
    this.#expected = expected;
  }

  check(): Promise<RunnerVerdict> {
    return checkInstalledCli(this.#claude, this.#expected);
  }
}
