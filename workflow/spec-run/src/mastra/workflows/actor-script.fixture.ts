import type { ActorOutcome, ActorStep, LaunchRun } from '../../actor-launch/actor-launch.ts';
import type { AskedQuestion, AskOwnerResult } from '../../owner-prompts/ask-owner.ts';
import type { ChosenAnswer, OwnerTerminal, ShownQuestion } from '../../owner-prompts/prompt-queue.ts';
import type { Suspension } from '../../run-stops/named-stops.ts';
import type { FakeFlowRecord } from './flow-record.fixture.ts';

export class ScriptedTerminal implements OwnerTerminal {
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

  async allowOrDeny(): Promise<'allow'> {
    return 'allow';
  }

  close(): void {}
}

export type Act = {
  stop(suspension: Suspension): Promise<void>;
  record: FakeFlowRecord;
  step: ActorStep;
  log(line: string): Promise<void>;
  feedback(text: string): Promise<void>;
  ask(questions: AskedQuestion[]): Promise<AskOwnerResult>;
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

export function scriptedLaunch(record: FakeFlowRecord, launches: ActorStep[], script?: Script) {
  return async (run: LaunchRun, step: ActorStep): Promise<ActorOutcome> => {
    launches.push(step);
    sessionCounter += 1;
    const sessionId = step.resumeSession ?? `session-${step.owner}-${sessionCounter}`;
    run.sessionStarted(step.owner, sessionId);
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
      ask: (questions) => run.askOwner({ owner: step.owner, sessionId }, step.noteActor, questions),
    };
    const outcome = (await script?.(act)) ?? (await wellBehaved(act));
    const suspension = run.suspended();
    if (suspension && stopped && outcome.kind !== 'failed') return { kind: 'suspended', sessionId, suspension, text: outcome.text };
    return { ...outcome, sessionId };
  };
}
