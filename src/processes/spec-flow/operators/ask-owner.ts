import type { ClarifyRecord } from '../io/index.ts';
import { type AskedQuestion, type AskHumanResult, checkWords, type ChosenAnswer, type Language, LANGUAGE_NAMES, type QuestionOption, type ShownQuestion, takesWordsOnly, type WaitingQuestion } from '#engine/values';
import type { LanguageSettings } from '../values/index.ts';
import {
  ASSUMED_WORDS,
  assumedAnswerLine,
  assumedDecision,
  CLARIFY_ANSWERED,
  clarifyAnswerLine,
  DISCOVERY_ANSWER_KEY,
  DISCOVERY_REFUSALS,
  discoveryMark,
  missingOwnerDescription,
  missingOwnerLabel,
  missingOwnerText,
  noOpenAnswer,
  openQuestion,
  OWNER_AWAY,
  type PromptOwner,
  QUESTION_WITHDRAWN,
  QUEUE_STOPS,
  type QuestionBlock,
  type Suspension,
  writeAnswers,
} from '../values/index.ts';
import type { PromptQueue } from './prompt-queue.ts';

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
  waits(question: WaitingQuestion): boolean;
  today: string;
  languages?: LanguageSettings | undefined;
};

type ShownOrRefused = { kind: 'shown'; question: ShownQuestion } | { kind: 'refused'; reply: string };

function blank(text: string | undefined): boolean {
  return (text ?? '').trim() === '';
}

function ownerLanguageRefusal(question: AskedQuestion, owner: Language): string | undefined {
  const name = LANGUAGE_NAMES[owner];
  if (blank(question.humanText)) return missingOwnerText(question.id, name);
  const unlabelled = question.options.find((option) => blank(option.humanLabel));
  if (unlabelled) return missingOwnerLabel(unlabelled.key, question.id, name);
  const undescribed = question.options.find((option) => !blank(option.description) && blank(option.humanDescription));
  if (undescribed) return missingOwnerDescription(undescribed.key, question.id, name);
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
  const base = { id: question.id, text: block.text, ...(question.recommended === undefined ? {} : { recommended: question.recommended }) };
  if (!languages || languages.owner === languages.record) {
    return { kind: 'shown', question: { ...base, options: recommendedFirst(question).map(recordOption) } };
  }
  const refusal = ownerLanguageRefusal(question, languages.owner);
  if (refusal) return { kind: 'refused', reply: refusal };
  return { kind: 'shown', question: { ...base, humanText: question.humanText, options: recommendedFirst(question) } };
}

function shown(clarify: string, question: AskedQuestion, languages: LanguageSettings | undefined): ShownOrRefused {
  const block = openQuestion(clarify, question.id);
  if (!block) return { kind: 'refused', reply: noOpenAnswer(question.id) };
  return shownQuestion(block, question, languages);
}

async function answerAlone(input: AskOwnerInput, clarify: string, questions: AskedQuestion[]): Promise<ChosenAnswer[]> {
  const assumed = questions.map((question) => ({ id: question.id, key: question.recommended ?? '' }));
  await input.record.setClarify(input.actor, writeAnswers(clarify, assumed.map(({ id, key }) => ({ id, line: assumedAnswerLine(key, input.today) }))));
  for (const { id, key } of assumed) {
    await input.record.addDecision(assumedDecision(input.actor, id, key, input.today));
  }
  return assumed.map(({ id, key }) => ({ id, key, words: ASSUMED_WORDS }));
}

function questionWords(clarify: string, question: AskedQuestion): string {
  return [openQuestion(clarify, question.id)?.text ?? '', ...question.options.map((option) => option.label)].join('\n');
}

function waiting(input: AskOwnerInput, clarify: string): AskedQuestion[] {
  return input.questions.filter((question) => input.waits({ kind: question.kind, text: questionWords(clarify, question) }));
}

function ownerAnswer(question: AskedQuestion | undefined, answer: ChosenAnswer): ChosenAnswer {
  return question && takesWordsOnly(question) ? { ...answer, key: DISCOVERY_ANSWER_KEY } : answer;
}

export async function askOwner(input: AskOwnerInput): Promise<AskHumanResult> {
  const clarify = await input.record.clarify(input.actor);
  const shownQuestions: ShownQuestion[] = [];
  for (const question of input.questions) {
    const view = shown(clarify, question, input.languages);
    if (view.kind === 'refused') return view;
    shownQuestions.push(view.question);
  }
  const asked = waiting(input, clarify);
  const handedOver = input.questions.filter((question) => takesWordsOnly(question) && !asked.includes(question));
  if (handedOver.length > 0) return { kind: 'refused', reply: DISCOVERY_REFUSALS.agentWouldAnswer(handedOver.map((question) => question.id)) };
  const assumedQuestions = input.questions.filter((question) => !asked.includes(question));
  const assumed = assumedQuestions.length > 0 ? await answerAlone(input, clarify, assumedQuestions) : [];
  if (asked.length === 0) {
    await input.record.noteLog(input.actor, CLARIFY_ANSWERED);
    return { kind: 'answered', answers: assumed };
  }
  const ids = asked.map((question) => question.id);
  const outcome = await input.queue.askQuestions(
    input.asker,
    shownQuestions.filter((question) => ids.includes(question.id)),
  );
  if (outcome.kind === 'away') {
    await input.suspender.suspend(input.actor, { stop: QUEUE_STOPS.question, detail: ids.join(', ') });
    return { kind: 'away', ids, reply: OWNER_AWAY };
  }
  if (outcome.kind === 'withdrawn') return { kind: 'withdrawn', ids, reply: QUESTION_WITHDRAWN };
  const answers = outcome.answers.map((answer) => ownerAnswer(input.questions.find((question) => question.id === answer.id), answer));
  const lines = answers.map((answer) => {
    const words = checkWords(answer.words);
    return { id: answer.id, line: clarifyAnswerLine(answer.key, words.kind === 'line' ? words.line : answer.key, input.today) };
  });
  const latest = await input.record.clarify(input.actor);
  await input.record.setClarify(input.actor, writeAnswers(latest, lines));
  for (const question of asked.filter(takesWordsOnly)) await input.record.noteLog(input.actor, discoveryMark(question.id));
  if (!input.questions.every(takesWordsOnly)) await input.record.noteLog(input.actor, CLARIFY_ANSWERED);
  return { kind: 'answered', answers: [...assumed, ...answers] };
}
