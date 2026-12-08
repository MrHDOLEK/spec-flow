import type { AgentRunner, RunnerAbilities, TurnHost, TurnRequest } from '../core/process-engine/io/index.ts';
import type { TurnEnd } from '../core/process-engine/values/index.ts';
import type { ActorOutcome, ActorStep, LaunchRun } from './actor-launch.ts';
import { turnEndOf } from './outcome-turn-ends.ts';

export type StepLaunch = (run: LaunchRun, step: ActorStep) => Promise<ActorOutcome>;

const LAUNCHED_ABILITIES: RunnerAbilities = {
  holdsEndUntilRecorded: false,
  rewritesToolInput: false,
  resumesSessions: true,
  writesFiles: true,
  judgesCalls: true,
  loadsSkills: true,
};

type HostedMembers = Pick<LaunchRun, 'sessionStarted' | 'askOwner' | 'stopRequested'>;

function hostedMembers(host: TurnHost): HostedMembers {
  return {
    sessionStarted: (_owner, session) => host.sessionStarted(session),
    askOwner: (_asker, _noteActor, questions) => host.askHuman(questions),
    stopRequested: (_noteActor, stop, line, entry) => host.stopRequested(stop, line, entry),
  };
}

function isHosted(key: string | symbol, members: HostedMembers): key is keyof HostedMembers {
  return typeof key === 'string' && Object.hasOwn(members, key);
}

function hostedRun(run: LaunchRun, host: TurnHost): LaunchRun {
  const members = hostedMembers(host);
  return new Proxy(run, {
    get: (target, key) => {
      if (isHosted(key, members)) return members[key];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  });
}

export class LaunchedRunner implements AgentRunner {
  readonly abilities: RunnerAbilities = LAUNCHED_ABILITIES;
  readonly #launch: StepLaunch;
  readonly #run: LaunchRun;
  readonly #step: ActorStep;
  #outcome: ActorOutcome | undefined;

  constructor(launch: StepLaunch, run: LaunchRun, step: ActorStep) {
    this.#launch = launch;
    this.#run = run;
    this.#step = step;
  }

  async start(request: TurnRequest, host: TurnHost): Promise<TurnEnd> {
    this.#outcome = await this.#launch(hostedRun(this.#run, host), { ...this.#step, cwd: request.cwd, prompt: request.prompt });
    return turnEndOf(this.#outcome);
  }

  outcome(): ActorOutcome {
    if (this.#outcome === undefined) throw new Error(`the turn of ${this.#step.owner} has not ended`);
    return this.#outcome;
  }
}
