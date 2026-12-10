import type { HumanChannel } from '#engine/api';
import { HOOK_ROUND_ID, HOOK_ROUND_OPTIONS, type HookAnswers, type HookQuestion, hookAsksText, hookLineChoice, hookLineText, hookRoundText, hookStoppedText } from '#processes/spec-flow/api';
import type { ProjectHookRound } from '../start-up/index.ts';
import type { CliDeps } from './cli-command.ts';

type Answers = Map<string, string>;

async function typedLine(channel: HumanChannel, question: HookQuestion, signal: AbortSignal): Promise<string> {
  return (await channel.choose({ id: HOOK_ROUND_ID, text: hookLineText(question), options: [] }, signal)).words;
}

async function changedLine(channel: HumanChannel, round: ProjectHookRound, answers: Answers, signal: AbortSignal): Promise<void> {
  const options = round.questions.map((question, index) => ({ key: String(index + 1), label: hookLineChoice(question, answers.get(question.label)) }));
  const picked = await channel.choose({ id: HOOK_ROUND_ID, text: hookRoundText(round.path, round.questions, Object.fromEntries(answers)), options }, signal);
  const question = round.questions[Number(picked.key) - 1];
  if (question) answers.set(question.label, await typedLine(channel, question, signal));
}

async function missingLines(channel: HumanChannel, questions: readonly HookQuestion[], answers: Answers, signal: AbortSignal): Promise<void> {
  for (const question of questions) if (!answers.has(question.label)) answers.set(question.label, await typedLine(channel, question, signal));
}

export async function ownerHookAnswers(round: ProjectHookRound, channel: HumanChannel, signal: AbortSignal): Promise<HookAnswers | undefined> {
  const answers: Answers = new Map(round.questions.flatMap((question) => (question.proposal === undefined ? [] : [[question.label, question.proposal]])));
  const options = Object.values(HOOK_ROUND_OPTIONS);
  for (;;) {
    const picked = await channel.choose({ id: HOOK_ROUND_ID, text: hookRoundText(round.path, round.questions, Object.fromEntries(answers)), options, recommended: HOOK_ROUND_OPTIONS.accept.key }, signal);
    if (picked.key === HOOK_ROUND_OPTIONS.stop.key) return undefined;
    if (picked.key === HOOK_ROUND_OPTIONS.change.key) await changedLine(channel, round, answers, signal);
    if (picked.key === HOOK_ROUND_OPTIONS.own.key) {
      answers.clear();
      await missingLines(channel, round.questions, answers, signal);
    }
    if (picked.key === HOOK_ROUND_OPTIONS.accept.key) {
      await missingLines(channel, round.questions, answers, signal);
      return Object.fromEntries(answers);
    }
  }
}

export async function hookFilled(deps: CliDeps, round: ProjectHookRound): Promise<string | undefined> {
  const answers = await ownerHookAnswers(round, await deps.ownerTerminal(), new AbortController().signal);
  if (answers === undefined) return hookStoppedText(round.path);
  deps.print(await round.fill(answers));
  return undefined;
}

export async function hookReady(deps: CliDeps, specId?: string): Promise<string | undefined> {
  const round = await deps.flow.projectHook(specId);
  if (round === undefined) return undefined;
  if (!(await deps.ownerTerminal()).present) return hookAsksText(round.path, round.questions.length);
  return hookFilled(deps, round);
}
