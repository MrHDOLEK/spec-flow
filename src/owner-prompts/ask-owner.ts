import type { ClarifyRecord } from '../flow-contracts/flow-record.ts';
import { type LanguageSettings, ownerLineMarker } from '../flow-contracts/owner-language.ts';
import type { AskedQuestion, AskOwnerResult, ChosenAnswer } from '../flow-contracts/owner-questions.ts';
import type { Suspension } from '../run-stops/named-stops.ts';
import { waitsForOwner } from '../run-stops/owner-waits.ts';
import {
  answerLine,
  assumedAnswerLine,
  checkWords,
  openQuestion,
  ownerLanguageLine,
  type QuestionBlock,
  writeAnswers,
} from './owner-words.ts';
import type { PromptOwner, PromptQueue, ShownQuestion } from './prompt-queue.ts';

export type { ClarifyRecord } from '../flow-contracts/flow-record.ts';
export type { AskedQuestion, AskOwnerResult } from '../flow-contracts/owner-questions.ts';

export interface RunSuspender {
  suspend(actor: string, suspension: Suspension): Promise<void>;
}

export type AskOwnerInput = {
  record: ClarifyRecord;
  queue: PromptQueue;
  suspender: RunSuspender;
  asker: PromptOwner;
  actor: string;
  questions: AskedQuestion[];
  auto: boolean;
  waitFor?: readonly string[] | undefined;
  today: string;
  languages?: LanguageSettings | undefined;
};

export const OWNER_AWAY = 'The owner is away. End your step.';

type ShownOrRefused = { kind: 'shown'; question: ShownQuestion } | { kind: 'refused'; reply: string };

function shownText(block: QuestionBlock, languages: LanguageSettings | undefined): string | ShownOrRefused {
  if (!languages || languages.owner === languages.record) return block.text;
  const line = ownerLanguageLine(block, languages.owner);
  if (line) return `${block.id} (${line.language}): ${line.text}`;
  const mark = ownerLineMarker(languages.owner);
  return {
    kind: 'refused',
    reply: `refused: ${block.id} has no ${mark} line under it in your ## Clarify. Write the question in the owner’s language there first.`,
  };
}

function shown(clarify: string, question: AskedQuestion, languages: LanguageSettings | undefined): ShownOrRefused {
  const block = openQuestion(clarify, question.id);
  if (!block) {
    return {
      kind: 'refused',
      reply: `refused: ${question.id} has no open **Answer:** — in your ## Clarify. Write the question there first.`,
    };
  }
  const text = shownText(block, languages);
  if (typeof text !== 'string') return text;
  const recommended = question.options.filter((option) => option.key === question.recommended);
  const others = question.options.filter((option) => option.key !== question.recommended);
  return {
    kind: 'shown',
    question: { id: question.id, text, options: [...recommended, ...others], recommended: question.recommended },
  };
}

async function answerAlone(input: AskOwnerInput, clarify: string, questions: AskedQuestion[]): Promise<ChosenAnswer[]> {
  const lines = questions.map((question) => ({ id: question.id, line: assumedAnswerLine(question.recommended, input.today) }));
  await input.record.setClarify(input.actor, writeAnswers(clarify, lines));
  for (const question of questions) {
    await input.record.addDecision(`${input.actor} ${question.id}: ${question.recommended}, assumed — auto, ${input.today}`);
  }
  return questions.map((question) => ({ id: question.id, key: question.recommended, words: 'assumed — auto' }));
}

function questionWords(clarify: string, question: AskedQuestion): string {
  return [openQuestion(clarify, question.id)?.text ?? '', ...question.options.map((option) => option.label)].join('\n');
}

function waiting(input: AskOwnerInput, clarify: string): AskedQuestion[] {
  if (!input.auto) return input.questions;
  return input.questions.filter((question) => waitsForOwner({ kind: question.kind, text: questionWords(clarify, question) }, input.waitFor));
}

export async function askOwner(input: AskOwnerInput): Promise<AskOwnerResult> {
  const clarify = await input.record.clarify(input.actor);
  const shownQuestions: ShownQuestion[] = [];
  for (const question of input.questions) {
    const view = shown(clarify, question, input.languages);
    if (view.kind === 'refused') return view;
    shownQuestions.push(view.question);
  }
  const asked = waiting(input, clarify);
  const assumedQuestions = input.questions.filter((question) => !asked.includes(question));
  const assumed = assumedQuestions.length > 0 ? await answerAlone(input, clarify, assumedQuestions) : [];
  if (asked.length === 0) {
    await input.record.noteLog(input.actor, 'clarify answered');
    return { kind: 'answered', answers: assumed };
  }
  const ids = asked.map((question) => question.id);
  const outcome = await input.queue.askQuestions(
    input.asker,
    shownQuestions.filter((question) => ids.includes(question.id)),
  );
  if (outcome.kind === 'away') {
    await input.suspender.suspend(input.actor, { stop: 'clarify', detail: ids.join(', ') });
    return { kind: 'away', ids, reply: OWNER_AWAY };
  }
  const lines = outcome.answers.map((answer) => {
    const words = checkWords(answer.words);
    return { id: answer.id, line: answerLine(answer.key, words.kind === 'line' ? words.line : answer.key, input.today) };
  });
  const latest = await input.record.clarify(input.actor);
  await input.record.setClarify(input.actor, writeAnswers(latest, lines));
  await input.record.noteLog(input.actor, 'clarify answered');
  return { kind: 'answered', answers: [...assumed, ...outcome.answers] };
}
