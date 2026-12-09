export type QuestionOption = { key: string; label: string; description?: string; humanLabel?: string; humanDescription?: string };

export type ChosenAnswer = { id: string; key: string; words: string };

export type AskedQuestion = { id: string; options: QuestionOption[]; recommended?: string; kind?: string; humanText?: string };

export type AskHumanResult =
  | { kind: 'answered'; answers: ChosenAnswer[] }
  | { kind: 'away'; ids: string[]; reply: string }
  | { kind: 'withdrawn'; ids: string[]; reply: string }
  | { kind: 'refused'; reply: string };

export type ShownQuestion = { id: string; text: string; options: QuestionOption[]; recommended?: string; humanText?: string };

export type ShownPermission = { tool: string; inputText: string; inputHash: string; title: string };

export type PermissionAnswer = 'allow' | 'deny';

export function takesWordsOnly(question: { readonly options: readonly QuestionOption[] }): boolean {
  return question.options.length === 0;
}

export function shownQuestionText(question: ShownQuestion): string {
  return question.humanText ?? question.text;
}

export function shownLabel(option: QuestionOption): string {
  return option.humanLabel ?? option.label;
}

export function shownDescription(option: QuestionOption): string | undefined {
  return option.humanDescription ?? option.description;
}

const ANSWERED = '→';

export function answerLine(question: ShownQuestion | undefined, answer: ChosenAnswer): string {
  const option = question?.options.find((candidate) => candidate.key === answer.key);
  const words = option && answer.words === option.label ? shownLabel(option) : answer.words;
  return `${answer.id} ${ANSWERED} ${answer.key}: ${words}`;
}
