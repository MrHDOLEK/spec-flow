import { type AskedPermission, askPermission } from '../core/process-engine/operators/index.ts';
import { ownerPermissionHost } from '../processes/spec-flow/io/index.ts';
import type { HumanChannel, TurnHost } from '../core/process-engine/io/index.ts';
import type { AskedQuestion, AskHumanResult, ChosenAnswer, PermissionAnswer, ShownQuestion } from '../core/process-engine/values/index.ts';
import type { ActorOutcome, Suspension } from '../processes/spec-flow/values/index.ts';
import type { FakeFlowRecord } from './flow-record.fixture.ts';
import type { LaunchRun, LaunchStep } from '../command-line/start-up/index.ts';

export class ScriptedTerminal implements HumanChannel {
  readonly present: boolean;
  readonly shown: string[] = [];
  readonly answers: Omit<ChosenAnswer, 'id'>[];

  constructor(answers: Omit<ChosenAnswer, 'id'>[] = [], present = true) {
    this.answers = answers;
    this.present = present;
  }

  async choose(question: ShownQuestion): Promise<ChosenAnswer> {
    this.shown.push(question.text);
    const next = this.answers.shift();
    if (!next) throw new Error(`no scripted answer for ${question.text}`);
    return { id: question.id, ...next };
  }

  async allowOrDeny(): Promise<PermissionAnswer> {
    return 'allow';
  }

  close(): void {}
}

export type Act = {
  stop(suspension: Suspension): Promise<void>;
  record: FakeFlowRecord;
  step: LaunchStep;
  log(line: string): Promise<void>;
  feedback(text: string): Promise<void>;
  ask(questions: AskedQuestion[]): Promise<AskHumanResult>;
  permission(tool: string, input: Record<string, unknown>): Promise<AskedPermission>;
  stopNamed(name: string, line: string, entry?: string): Promise<string>;
};

export type Script = (act: Act) => Promise<ActorOutcome | undefined>;

let sessionCounter = 0;

export function ended(text = ''): ActorOutcome {
  return { kind: 'ended', sessionId: '', text };
}

async function wellBehaved(act: Act): Promise<ActorOutcome> {
  const { step } = act;
  if (step.role === 'critic') return ended('finding: none');
  if (step.role === 'close') return ended('closed');
  if (step.role === 'postmortem') return ended('entry');
  if (step.role === 'slice') return ended('slice built');
  if (step.step === 'control') return ended('');
  if (step.step === 'work') {
    await act.log('work started');
    await act.log('work written');
    return ended();
  }
  if (step.step === 'settle') await act.log('critique settled');
  await act.feedback(`${step.noteActor} feedback`);
  await act.log('feedback written');
  return ended();
}

export function scriptedLaunch(record: FakeFlowRecord, launches: LaunchStep[], script?: Script) {
  return async (run: LaunchRun, step: LaunchStep, host: TurnHost): Promise<ActorOutcome> => {
    launches.push(step);
    sessionCounter += 1;
    const sessionId = step.resumeSession ?? `session-${step.owner}-${sessionCounter}`;
    host.sessionStarted(sessionId);
    let stopped = false;
    const act: Act = {
      stop: async (suspension) => {
        stopped = true;
        await run.suspend(step.noteActor, suspension);
      },
      record,
      step,
      log: async (line) => {
        await run.writing(step.noteActor, (recorder) => record.noteLog(step.noteActor, line, recorder));
        run.wrote(step.noteActor, line);
      },
      feedback: async (text) => record.setSection(step.noteActor, 'Feedback', text),
      ask: (questions) => host.askHuman(questions),
      stopNamed: async (name, line, entry) => {
        stopped = true;
        return host.stopRequested(name, line, entry);
      },
      permission: (tool, input) => askPermission(ownerPermissionHost({ run, owner: step.owner, noteActor: step.noteActor, sessionId: () => sessionId }), { tool, input, title: tool }),
    };
    const outcome = (await script?.(act)) ?? (await wellBehaved(act));
    const suspension = run.suspended();
    if (suspension && stopped && outcome.kind !== 'failed') return { kind: 'suspended', sessionId, suspension, text: outcome.text };
    return { ...outcome, sessionId };
  };
}
