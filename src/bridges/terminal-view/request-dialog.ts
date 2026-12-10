import { type Component, Container, Editor, Input, type SelectItem, SelectList, sliceByColumn, Text, type TUI, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { answerLine, checkWords, type ChosenAnswer, type QuestionOption, type ShownQuestion, shownDescription, shownLabel, shownQuestionText, takesWordsOnly, type OpenPrompt } from '#engine/values';
import type { ViewPrompts } from '#engine/io';
import type { Redactor } from '#lib/secret-redaction';
import { CommandMenu, type MenuCommand } from './command-menu.ts';
import { HintLine } from './hint-line.ts';
import { bold, EDITOR_THEME, LIST_THEME, type ViewPaint } from './view-styles.ts';

const OTHER = 'other';
const DESCRIPTION_INDENT = '    ';
const WHITESPACE_RUN = /\s+/g;
const RECOMMENDED = ' (recommended)';
const ANSWERED = '→';
const IDLE_LINE_HINT = 'status, help or tell [<actor>] <words>';
const EDITOR_KEYS = 'Enter sends, Shift+Enter starts a new line';
const CONTROL_KEYS = 'Esc interrupts, Shift+Tab mode';
const TABLE_HINT = '/ commands · Esc interrupts · Shift+Tab mode';
const MENU_HINT = '↑ ↓ choose · Enter runs · Tab completes · Esc closes';
const CHOOSE_HINT = '↑ ↓ choose · Enter answers';
const WORDS_HINT = `${EDITOR_KEYS} · Enter alone or Esc lets it go on`;
const ASKING_SIGN = '?';
const TYPED_MARK = '›';
const QUESTION_INDENT = 2;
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
  commands?: readonly MenuCommand[];
  paint: ViewPaint;
  who(agentKey: string): string;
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

export class OptionList implements Component {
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
    const indent = width > DESCRIPTION_INDENT.length ? DESCRIPTION_INDENT : '';
    return this.#list.render(width).flatMap((listed, index) => {
      const line = visibleWidth(listed) > width ? sliceByColumn(listed, 0, width, true) : listed;
      const description = this.#descriptions[index];
      if (!description) return [line];
      return [line, ...wrapTextWithAnsi(description, width - indent.length).map((row) => LIST_THEME.description(`${indent}${row}`))];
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
  readonly #hint = new HintLine(() => this.#idleHint());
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
    if (place.commands) this.#editor.setAutocompleteProvider(new CommandMenu(place.commands));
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

  askers(): string[] {
    return [...new Set(this.#open.map((prompt) => prompt.agentKey).filter((agentKey) => agentKey !== ''))];
  }

  menuOpen(): boolean {
    return this.idle() && this.#editor.isShowingAutocomplete();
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
    const items: SelectItem[] = [...askers.map((asker) => ({ value: asker, label: this.#place.who(asker) })), { value: ALL_ASKERS, label: ALL_ASKERS }];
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

  #idleHint(): string {
    if (!this.#place.commands) return `${IDLE_LINE_HINT} · ${EDITOR_KEYS} · ${CONTROL_KEYS}`;
    return this.#editor.isShowingAutocomplete() ? MENU_HINT : TABLE_HINT;
  }

  #shownText(text: string, indent = 0): Text {
    return new Text(this.#place.redactor.redact(text), indent, 0);
  }

  #asked(prompt: OpenPrompt, question: ShownQuestion, refusal = ''): Component[] {
    const header = prompt.agentKey ? [new Text(this.#place.paint.asking(`${ASKING_SIGN} ${this.#place.who(prompt.agentKey)} asks`), 0, 0)] : [];
    const lines = [`${question.id}: ${shownQuestionText(question)}`, ...(refusal ? [refusal] : [])];
    return [...header, this.#shownText(lines.join('\n'), QUESTION_INDENT)];
  }

  #idleLine(text: string): void {
    const words = text.trim();
    if (words === '') return;
    this.#editor.addToHistory(words);
    this.#place.record(`${TYPED_MARK} ${words}`);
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
    this.#show([...this.#asked(round.prompt, question), list, new HintLine(() => CHOOSE_HINT)], list);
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
    this.#show([...this.#asked(round.prompt, question, refusal), input], input);
  }

  #answerWords(prompt: WordsPrompt, text: string): void {
    const words = text.trim();
    this.#answerLines.set(prompt.id, [`${this.#place.who(prompt.agentKey)} ${ANSWERED} ${words === '' ? GO_ON : words}`]);
    this.#place.prompts.answer(prompt.id, { kind: 'words', words });
  }

  #showWords(prompt: WordsPrompt): void {
    this.#words = prompt;
    this.#wordsShownAt = this.#place.now();
    const editor = new Editor(this.#place.tui, EDITOR_THEME);
    editor.onSubmit = (text) => this.#answerWords(prompt, text);
    const who = this.#place.who(prompt.agentKey);
    this.#show([this.#shownText(`You interrupted ${who}. Your words for ${who}:`), editor, new HintLine(() => WORDS_HINT)], editor);
  }

  #showPermission(prompt: PermissionPrompt): void {
    const { permission } = prompt;
    const list = new SelectList(PERMISSION_ITEMS, PERMISSION_ITEMS.length, LIST_THEME);
    list.onSelect = (item) => {
      const answer = item.value === 'allow' ? 'allow' : 'deny';
      this.#answerLines.set(prompt.id, [`${permission.tool} ${ANSWERED} ${answer}`]);
      this.#place.prompts.answer(prompt.id, { kind: 'permission', answer });
    };
    const { paint, redactor } = this.#place;
    const asker = prompt.agentKey ? `${this.#place.who(prompt.agentKey)} asks to use` : 'permission to use';
    const header = paint.asking(`${ASKING_SIGN} ${asker} ${permission.tool} · within ${prompt.minutes} minutes`);
    const input = `${redactor.redact(permission.tool)}: ${bold(redactor.redact(permission.inputText))} (input ${redactor.redact(permission.inputHash)})`;
    this.#show([new Text(header, 0, 0), new Text(input, 0, 0), list, new HintLine(() => CHOOSE_HINT)], list);
  }
}
