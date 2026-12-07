import type { ClarifyRecord } from '../flow-contracts/flow-record.ts';
import { LANGUAGE_NAMES, type Language, type LanguageSettings } from '../flow-contracts/owner-language.ts';
import type { AskedQuestion, AskOwnerResult, ChosenAnswer, QuestionOption } from '../flow-contracts/owner-questions.ts';
import type { Suspension } from '../run-stops/named-stops.ts';
import { waitsForOwner } from '../run-stops/owner-waits.ts';
import { answerLine, assumedAnswerLine, checkWords, openQuestion, type QuestionBlock, writeAnswers } from './owner-words.ts';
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
export const QUESTION_WITHDRAWN = 'The owner interrupted you. The question stays open in your ## Clarify.';

type ShownOrRefused = { kind: 'shown'; question: ShownQuestion } | { kind: 'refused'; reply: string };

function blank(text: string | undefined): boolean {
  return (text ?? '').trim() === '';
}

function ownerLanguageRefusal(question: AskedQuestion, owner: Language): string | undefined {
  const name = LANGUAGE_NAMES[owner];
  if (blank(question.ownerText)) {
    return `refused: ${question.id} has no ownerText. Give the question in ${name} as ownerText. The note keeps the record language only.`;
  }
  const unlabelled = question.options.find((option) => blank(option.ownerLabel));
  if (unlabelled) return `refused: option ${unlabelled.key} of ${question.id} has no ownerLabel. Give its label in ${name} as ownerLabel.`;
  const undescribed = question.options.find((option) => !blank(option.description) && blank(option.ownerDescription));
  if (undescribed) {
    return `refused: option ${undescribed.key} of ${question.id} has no ownerDescription. Give its description in ${name} as ownerDescription.`;
  }
  return undefined;
}

function recordOption(option: QuestionOption): QuestionOption {
  const { key, label, description } = option;
  return description === undefined ? { key, label } : { key, label, description };
}

function recommendedFirst(question: AskedQuestion): QuestionOption[] {
  const recommended = question.options.filter((option) => option.key === question.recommended);
  const others = question.options.filter((option) => option.key !== question.recommended);
  return [...recommended, ...others];
}

function shownQuestion(block: QuestionBlock, question: AskedQuestion, languages: LanguageSettings | undefined): ShownOrRefused {
  const base = { id: question.id, text: block.text, recommended: question.recommended };
  if (!languages || languages.owner === languages.record) {
    return { kind: 'shown', question: { ...base, options: recommendedFirst(question).map(recordOption) } };
  }
  const refusal = ownerLanguageRefusal(question, languages.owner);
  if (refusal) return { kind: 'refused', reply: refusal };
  return { kind: 'shown', question: { ...base, ownerText: question.ownerText, options: recommendedFirst(question) } };
}

function shown(clarify: string, question: AskedQuestion, languages: LanguageSettings | undefined): ShownOrRefused {
  const block = openQuestion(clarify, question.id);
  if (!block) {
    return {
      kind: 'refused',
      reply: `refused: ${question.id} has no open **Answer:** — in your ## Clarify. Write the question there first.`,
    };
  }
  return shownQuestion(block, question, languages);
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
  if (outcome.kind === 'withdrawn') return { kind: 'withdrawn', ids, reply: QUESTION_WITHDRAWN };
  const lines = outcome.answers.map((answer) => {
    const words = checkWords(answer.words);
    return { id: answer.id, line: answerLine(answer.key, words.kind === 'line' ? words.line : answer.key, input.today) };
  });
  const latest = await input.record.clarify(input.actor);
  await input.record.setClarify(input.actor, writeAnswers(latest, lines));
  await input.record.noteLog(input.actor, 'clarify answered');
  return { kind: 'answered', answers: [...assumed, ...outcome.answers] };
}
