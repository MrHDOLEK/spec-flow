import { type Component, Container, Editor, Input, type SelectItem, SelectList, Text, type TUI, truncateToWidth } from '@earendil-works/pi-tui';
import { answerLine, checkWords, type ChosenAnswer, type QuestionOption, type ShownQuestion, shownDescription, shownLabel, shownQuestionText, takesWordsOnly, type OpenPrompt } from '#engine/values';
import type { ViewPrompts } from '#engine/io';
import type { Redactor } from '#lib/secret-redaction';
import { FixedLine } from './fixed-line.ts';
import { dim, EDITOR_THEME, LIST_THEME } from './view-styles.ts';

const OTHER = 'other';
const DESCRIPTION_INDENT = '    ';
const WHITESPACE_RUN = /\s+/g;
const RECOMMENDED = ' (recommended)';
const ANSWERED = '→';
const IDLE_LINE_HINT = 'status, help or tell [<actor>] <words>';
const EDITOR_KEYS = 'Enter sends, Shift+Enter starts a new line';
const CONTROL_KEYS = 'Esc interrupts, Shift+Tab mode';
const ALL_ASKERS = 'all';
const GO_ON = 'go on';
const PERMISSION_ITEMS: SelectItem[] = [
  { value: 'allow', label: 'allow' },
  { value: 'deny', label: 'deny' },
];

type QuestionPrompt = Extract<OpenPrompt, { kind: 'question' }>;
type PermissionPrompt = Extract<OpenPrompt, { kind: 'permission' }>;
type WordsPrompt = Extract<OpenPrompt, { kind: 'words' }>;
type QuestionRound = { prompt: QuestionPrompt; index: number; answers: ChosenAnswer[] };

export type DialogPlace = {
  tui: TUI;
  prompts: ViewPrompts;
  redactor: Redactor;
  promptLine: boolean;
  record(text: string): void;
  now(): number;
};

const WORDS_ESCAPE_GRACE_MS = 400;

function recommendedFirst(question: ShownQuestion): QuestionOption[] {
  const recommended = question.options.filter((option) => option.key === question.recommended);
  return [...recommended, ...question.options.filter((option) => option.key !== question.recommended)];
}

export function questionItems(question: ShownQuestion): SelectItem[] {
  const items = recommendedFirst(question).map((option): SelectItem => {
    const label = `${option.key}: ${shownLabel(option)}${option.key === question.recommended ? RECOMMENDED : ''}`;
    const description = shownDescription(option);
    return description ? { value: option.key, label, description } : { value: option.key, label };
  });
  return [...items, { value: OTHER, label: `${OTHER}: type your words` }];
}

function askerOf(prompt: OpenPrompt): string {
  return prompt.agentKey ? `${prompt.agentKey} asks ` : '';
}

class OptionList implements Component {
  readonly #list: SelectList;
  readonly #descriptions: readonly (string | undefined)[];

  constructor(items: readonly SelectItem[], onSelect: (value: string) => void) {
    this.#list = new SelectList(
      items.map(({ value, label }) => ({ value, label })),
      items.length,
      LIST_THEME,
    );
    this.#list.onSelect = (item) => onSelect(item.value);
    this.#descriptions = items.map((item) => item.description?.replace(WHITESPACE_RUN, ' ').trim());
  }

  render(width: number): string[] {
    return this.#list.render(width).flatMap((line, index) => {
      const description = this.#descriptions[index];
      return description ? [line, truncateToWidth(LIST_THEME.description(`${DESCRIPTION_INDENT}${description}`), width)] : [line];
    });
  }

  handleInput(data: string): void {
    this.#list.handleInput(data);
  }

  invalidate(): void {
    this.#list.invalidate();
  }
}

export class RequestDialog implements Component {
  readonly #place: DialogPlace;
  readonly #box = new Container();
  readonly #editor: Editor;
  readonly #hint = new FixedLine(dim(`${IDLE_LINE_HINT} · ${EDITOR_KEYS} · ${CONTROL_KEYS}`));
  readonly #open: OpenPrompt[] = [];
  readonly #answerLines = new Map<string, string[]>();
  #shown: string | undefined;
  #words: WordsPrompt | undefined;
  #wordsShownAt = 0;
  #choosing = false;

  constructor(place: DialogPlace) {
    this.#place = place;
    this.#editor = new Editor(place.tui, EDITOR_THEME);
    this.#editor.onSubmit = (text) => this.#idleLine(text);
    this.#showIdle();
  }

  render(width: number): readonly string[] {
    return this.#box.render(width);
  }

  invalidate(): void {
    this.#box.invalidate();
  }

  opened(prompt: OpenPrompt): void {
    this.#open.push(prompt);
    if (this.#shown === undefined) this.#showNext();
  }

  closed(id: string): void {
    for (const line of this.#answerLines.get(id) ?? []) this.#place.record(line);
    this.#answerLines.delete(id);
    const index = this.#open.findIndex((prompt) => prompt.id === id);
    if (index >= 0) this.#open.splice(index, 1);
    if (this.#shown === id) this.#showNext();
  }

  idle(): boolean {
    return this.#shown === undefined && !this.#choosing;
  }

  escape(): boolean {
    if (this.#choosing) {
      this.#showIdle();
      return true;
    }
    const words = this.#words;
    if (words === undefined || this.#shown !== words.id) return false;
    if (this.#place.now() - this.#wordsShownAt < WORDS_ESCAPE_GRACE_MS) return true;
    this.#answerWords(words, '');
    return true;
  }

  interrupt(askers: readonly string[]): void {
    const [only] = askers;
    if (only === undefined) return;
    if (askers.length === 1) {
      this.#place.prompts.interrupt?.(only);
      return;
    }
    const items: SelectItem[] = [...askers, ALL_ASKERS].map((asker) => ({ value: asker, label: asker }));
    const list = new SelectList(items, items.length, LIST_THEME);
    list.onSelect = (item) => {
      this.#showIdle();
      for (const asker of item.value === ALL_ASKERS ? askers : [item.value]) this.#place.prompts.interrupt?.(asker);
    };
    list.onCancel = () => this.#showIdle();
    this.#show([this.#shownText('Interrupt which actor? Esc closes this list.'), list], list);
    this.#choosing = true;
  }

  hide(): void {
    this.#box.clear();
    this.#place.tui.setFocus(null);
  }

  #shownText(text: string): Text {
    return new Text(this.#place.redactor.redact(text), 0, 0);
  }

  #idleLine(text: string): void {
    const words = text.trim();
    if (words === '') return;
    this.#editor.addToHistory(words);
    this.#place.record(`> ${words}`);
    this.#place.prompts.idleLine(words);
  }

  #showNext(): void {
    const next = this.#open[0];
    if (!next) {
      this.#showIdle();
      return;
    }
    this.#shown = next.id;
    this.#choosing = false;
    if (next.kind === 'question') this.#showQuestion({ prompt: next, index: 0, answers: [] });
    else if (next.kind === 'words') this.#showWords(next);
    else this.#showPermission(next);
  }

  #show(components: Component[], focus: Component | null): void {
    this.#box.clear();
    for (const component of components) this.#box.addChild(component);
    this.#place.tui.setFocus(focus);
    this.#place.tui.requestRender();
  }

  #showIdle(): void {
    this.#shown = undefined;
    this.#choosing = false;
    if (this.#place.promptLine) this.#show([this.#editor, this.#hint], this.#editor);
    else this.#show([], null);
  }

  #items(question: ShownQuestion): SelectItem[] {
    const { redactor } = this.#place;
    return questionItems(question).map((item) => ({
      ...item,
      label: redactor.redact(item.label),
      ...(item.description === undefined ? {} : { description: redactor.redact(item.description) }),
    }));
  }

  #showQuestion(round: QuestionRound): void {
    const question = round.prompt.questions[round.index];
    if (!question) {
      this.#answerLines.set(
        round.prompt.id,
        round.answers.map((answer) => answerLine(round.prompt.questions.find((asked) => asked.id === answer.id), answer)),
      );
      this.#place.prompts.answer(round.prompt.id, { kind: 'question', answers: round.answers });
      return;
    }
    if (takesWordsOnly(question)) {
      this.#askWords(round, question, OTHER);
      return;
    }
    const list = new OptionList(this.#items(question), (value) => this.#askWords(round, question, value));
    this.#show([this.#shownText(`${askerOf(round.prompt)}${question.id}: ${shownQuestionText(question)}`), list], list);
  }

  #askWords(round: QuestionRound, question: ShownQuestion, key: string, refusal = ''): void {
    const option = question.options.find((candidate) => candidate.key === key);
    const label = option ? this.#place.redactor.redact(shownLabel(option)) : '';
    const input = new Input({ prompt: option ? `Enter keeps "${label}", or add your words: ` : 'Your words: ' });
    input.onEscape = () => this.#showQuestion(round);
    input.onSubmit = (value) => {
      const checked = checkWords(option && value.trim() === '' ? option.label : value);
      if (checked.kind === 'refused') {
        this.#askWords(round, question, key, checked.message);
        return;
      }
      round.answers.push({ id: question.id, key: option ? option.key : OTHER, words: checked.line });
      this.#showQuestion({ ...round, index: round.index + 1 });
    };
    const lines = [`${askerOf(round.prompt)}${question.id}: ${shownQuestionText(question)}`, ...(refusal ? [refusal] : [])];
    this.#show([this.#shownText(lines.join('\n')), input], input);
  }

  #answerWords(prompt: WordsPrompt, text: string): void {
    const words = text.trim();
    this.#answerLines.set(prompt.id, [`${prompt.agentKey} ${ANSWERED} ${words === '' ? GO_ON : words}`]);
    this.#place.prompts.answer(prompt.id, { kind: 'words', words });
  }

  #showWords(prompt: WordsPrompt): void {
    this.#words = prompt;
    this.#wordsShownAt = this.#place.now();
    const editor = new Editor(this.#place.tui, EDITOR_THEME);
    editor.onSubmit = (text) => this.#answerWords(prompt, text);
    const hint = new FixedLine(dim(`${EDITOR_KEYS} · Enter alone or Esc lets it go on`));
    this.#show([this.#shownText(`You interrupted ${prompt.agentKey}. Your words for ${prompt.agentKey}:`), editor, hint], editor);
  }

  #showPermission(prompt: PermissionPrompt): void {
    const { permission } = prompt;
    const list = new SelectList(PERMISSION_ITEMS, PERMISSION_ITEMS.length, LIST_THEME);
    list.onSelect = (item) => {
      const answer = item.value === 'allow' ? 'allow' : 'deny';
      this.#answerLines.set(prompt.id, [`${permission.tool} ${ANSWERED} ${answer}`]);
      this.#place.prompts.answer(prompt.id, { kind: 'permission', answer });
    };
    const text = [
      `${askerOf(prompt)}${permission.title || `Permission for ${permission.tool}`}`,
      `${permission.tool}: ${permission.inputText} (input ${permission.inputHash})`,
      `allow or deny, within ${prompt.minutes} minutes`,
    ].join('\n');
    this.#show([this.#shownText(text), list], list);
  }
}
