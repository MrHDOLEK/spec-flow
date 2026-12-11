import { checkWords, type HumanChannel } from '#engine/api';
import {
  HOOK_ROUND_ID,
  HOOK_ROUND_OPTIONS,
  type HookAnswers,
  type HookQuestion,
  hookAsksText,
  hookLineChoice,
  hookLineText,
  hookRoundText,
  hookStoppedText,
  hookWordsUnusedText,
} from '#processes/spec-flow/api';
import type { ProjectHookRound } from '../start-up/index.ts';
import type { CliDeps } from './cli-command.ts';

type Answers = Map<string, string>;

type Picked = { readonly key: string; readonly words: string };

type Option = { readonly key: string; readonly label: string };

function foldedLine(words: string): string | undefined {
  const checked = checkWords(words);
  return checked.kind === 'line' ? checked.line : undefined;
}

function ownWords(picked: Picked, options: readonly Option[]): string {
  const label = options.find((option) => option.key === picked.key)?.label;
  const kept = label === undefined ? undefined : foldedLine(label);
  return picked.words.trim() === '' || (kept !== undefined && foldedLine(picked.words) === kept) ? '' : picked.words;
}

function unusedWords(channel: HumanChannel, words: string): void {
  if (words !== '') channel.print?.(hookWordsUnusedText(words));
}

async function typedLine(channel: HumanChannel, question: HookQuestion, signal: AbortSignal): Promise<string> {
  return (await channel.choose({ id: HOOK_ROUND_ID, text: hookLineText(question), options: [] }, signal)).words;
}

async function changedLine(channel: HumanChannel, round: ProjectHookRound, answers: Answers, signal: AbortSignal): Promise<void> {
  const options = round.questions.map((question, index) => ({ key: String(index + 1), label: hookLineChoice(question, answers.get(question.label)) }));
  const picked = await channel.choose({ id: HOOK_ROUND_ID, text: hookRoundText(round.path, round.questions, Object.fromEntries(answers)), options }, signal);
  const question = round.questions[Number(picked.key) - 1];
  const words = ownWords(picked, options);
  if (!question) {
    unusedWords(channel, words);
    return;
  }
  answers.set(question.label, words === '' ? await typedLine(channel, question, signal) : words);
}

async function missingLines(channel: HumanChannel, questions: readonly HookQuestion[], answers: Answers, signal: AbortSignal): Promise<void> {
  for (const question of questions) if (!answers.has(question.label)) answers.set(question.label, await typedLine(channel, question, signal));
}

export async function ownerHookAnswers(round: ProjectHookRound, channel: HumanChannel, signal: AbortSignal): Promise<HookAnswers | undefined> {
  const answers: Answers = new Map(round.questions.flatMap((question) => (question.proposal === undefined ? [] : [[question.label, question.proposal]])));
  const options = Object.values(HOOK_ROUND_OPTIONS);
  for (;;) {
    const picked = await channel.choose({ id: HOOK_ROUND_ID, text: hookRoundText(round.path, round.questions, Object.fromEntries(answers)), options, recommended: HOOK_ROUND_OPTIONS.accept.key }, signal);
    unusedWords(channel, ownWords(picked, options));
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
  const filled = await round.fill(answers);
  deps.print(filled.line);
  return filled.refusal;
}

export async function hookReady(deps: CliDeps, specId?: string): Promise<string | undefined> {
  const round = await deps.flow.projectHook(specId);
  if (round === undefined) return undefined;
  if (!(await deps.ownerTerminal()).present) return hookAsksText(round.path, round.questions.length);
  return hookFilled(deps, round);
}
