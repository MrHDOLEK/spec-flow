import { randomUUID } from 'node:crypto';
import type { AgentRunner, RunnerAbilities, TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import type { HandOffGuard } from '../../core/process-engine/operators/index.ts';
import { handOffMarkOf, type RunnerEvent, type TurnEnd, WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import { type SandboxRules, hostApproval } from './agent-approval.ts';
import { handOffTool } from './mastra-hand-off.ts';
import { type MastraAgentLaunch, preparedTurn, type StreamedTurn, type TurnWiring } from './mastra-agent-runner.ts';

export type ModelTurnLaunch = MastraAgentLaunch & {
  owner: string;
  noteActor: string;
  events?: ((event: RunnerEvent) => void) | undefined;
};

const MODEL_RUNNER_ABILITIES: RunnerAbilities = {
  holdsEndUntilRecorded: false,
  rewritesToolInput: false,
  resumesSessions: false,
  writesFiles: true,
  judgesCalls: false,
  loadsSkills: false,
};

function turnEndOf(turn: StreamedTurn, session: string, guard: HandOffGuard | undefined): TurnEnd {
  const ending = guard?.ending();
  if (ending?.kind === 'restart') return { kind: 'context-limit', session, handOff: handOffMarkOf(ending) };
  if (turn.kind === 'stopped') return turn.stop.kind === 'interrupt' ? { kind: 'interrupted', session } : { kind: 'aborted', session, by: turn.stop.by };
  if (ending?.kind === 'hand-off') return { kind: 'context-limit', session, handOff: handOffMarkOf(ending) };
  return turn.kind === 'failed' ? { kind: 'failed', session, reason: turn.reason } : { kind: 'ended', session, text: turn.text };
}

function turnWiring(launch: ModelTurnLaunch, request: TurnRequest, host: TurnHost, session: string): TurnWiring {
  const places = { worktree: launch.places['{worktree}'], home: launch.home };
  return {
    session,
    approval: (rules: SandboxRules) =>
      hostApproval({
        ...rules,
        run: launch.run,
        noteActor: launch.noteActor,
        tools: request.profile.tools,
        places,
        redactor: launch.run.redactor,
        decide: (call) => host.decideCall(call),
        askHuman: (questions) => host.askHuman(questions),
      }),
    tools: launch.handOff ? { [WRITE_HAND_OFF]: handOffTool(host, launch.handOff) } : {},
    event: (event) => launch.events?.(event),
  };
}

export function mastraTurnRunner(launch: ModelTurnLaunch): AgentRunner {
  return {
    abilities: MODEL_RUNNER_ABILITIES,
    start: async (request, host, signal) => {
      const session = (request.start === 'fresh' ? undefined : request.session) ?? randomUUID();
      host.sessionStarted(session);
      const step = { owner: launch.owner, noteActor: launch.noteActor, step: request.step, prompt: request.prompt, profile: request.profile };
      const turn = await preparedTurn(launch, step, turnWiring(launch, request, host, session), signal);
      return turnEndOf(turn, session, launch.handOff);
    },
  };
}
