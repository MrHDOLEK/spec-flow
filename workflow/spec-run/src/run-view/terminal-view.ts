import {
  type Component,
  Container,
  Input,
  matchesKey,
  ProcessTerminal,
  ScrollView,
  type SelectItem,
  SelectList,
  type Terminal,
  Text,
  TuiAltScreen,
  truncateToWidth,
  VStack,
} from '@earendil-works/pi-tui';
import type { ChosenAnswer, ShownQuestion } from '../flow-contracts/owner-questions.ts';
import type { OpenPrompt, RunView, RunViewFactory, ViewEvent, ViewPrompts, ViewRow } from '../flow-contracts/run-view.ts';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { checkWords } from '../owner-prompts/owner-words.ts';
import { rowText } from './progress-rows.ts';

export type TerminalViewOptions = {
  terminal?: Terminal;
  promptLine: boolean;
  now?: () => Date;
  interrupt?: () => void;
  redactor: Redactor;
};

const OTHER = 'other';
const TICK_MS = 1000;
const LIST_ROWS = 10;
const OWNER_LINE_HINT = 'status, help or tell [<actor>] <words>';
const PERMISSION_ITEMS: SelectItem[] = [
  { value: 'allow', label: 'allow' },
  { value: 'deny', label: 'deny' },
];
const PLAIN = (text: string): string => text;
const LIST_THEME = { selectedPrefix: PLAIN, selectedText: PLAIN, description: PLAIN, scrollInfo: PLAIN, noMatch: PLAIN };

export const VIEW_LINES = 2000;

export class ViewLines implements Component {
  readonly #lines: string[] = [];

  add(line: string): void {
    this.#lines.push(line);
    if (this.#lines.length > VIEW_LINES) this.#lines.splice(0, this.#lines.length - VIEW_LINES);
  }

  render(width: number): string[] {
    return this.#lines.map((line) => truncateToWidth(line, width));
  }

  invalidate(): void {}
}

class ShownText extends Text {
  constructor(redactor: Redactor, text: string) {
    super(redactor.redact(text), 0, 0);
  }
}

type QuestionRound = { prompt: Extract<OpenPrompt, { kind: 'question' }>; index: number; answers: ChosenAnswer[] };

function questionItems(question: ShownQuestion): SelectItem[] {
  const items = question.options.map((option) => ({
    value: option.key,
    label: `${option.key}: ${option.label}${option.key === question.recommended ? ' (recommended)' : ''}`,
  }));
  return [...items, { value: OTHER, label: `${OTHER}: type your words` }];
}

class TerminalView implements RunView {
  readonly #prompts: ViewPrompts;
  readonly #options: TerminalViewOptions;
  readonly #tui: TuiAltScreen;
  readonly #redactor: Redactor;
  readonly #rows = new Map<string, ViewRow>();
  readonly #rowLines = new Text('', 0, 0);
  readonly #lines = new ViewLines();
  readonly #promptBox = new Container();
  readonly #ownerInput = new Input({ prompt: '> ', placeholder: OWNER_LINE_HINT });
  readonly #open: OpenPrompt[] = [];
  readonly #tick: NodeJS.Timeout;
  #shown: string | undefined;
  #closed = false;

  constructor(prompts: ViewPrompts, options: TerminalViewOptions) {
    this.#prompts = prompts;
    this.#options = options;
    this.#redactor = options.redactor;
    this.#tui = new TuiAltScreen(options.terminal ?? new ProcessTerminal(), undefined, undefined, { mouse: false });
    this.#ownerInput.onSubmit = (value) => this.#ownerLine(value);
    this.#tui.setLayoutRoot(
      new VStack([
        { component: this.#rowLines, basis: 'auto' },
        { component: new ScrollView(this.#lines, { follow: 'end', primary: true }), basis: 0, grow: 1, minSize: 1 },
        { component: this.#promptBox, basis: 'auto' },
      ]),
    );
    this.#tui.addInputListener((data) => {
      if (!matchesKey(data, 'ctrl+c')) return undefined;
      (this.#options.interrupt ?? (() => process.kill(process.pid, 'SIGINT')))();
      return { consume: true };
    });
    this.#showIdle();
    this.#tui.start();
    this.#tick = setInterval(() => this.#drawRows(), TICK_MS);
    this.#tick.unref();
  }

  show(event: ViewEvent): void {
    if (this.#closed) return;
    if (event.kind === 'line') this.#lines.add(this.#redactor.redact(event.line));
    if (event.kind === 'row') this.#rows.set(event.row.owner, event.row);
    if (event.kind === 'row-ended') this.#rows.delete(event.owner);
    if (event.kind === 'prompt') this.#open.push(event.prompt);
    if (event.kind === 'prompt-closed') this.#closePrompt(event.id);
    if (event.kind === 'row' || event.kind === 'row-ended') this.#drawRows();
    if (event.kind === 'prompt' && this.#shown === undefined) this.#showNext();
    this.#tui.requestRender();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#tick);
    this.#tui.stop();
  }

  #now(): Date {
    return this.#options.now?.() ?? new Date();
  }

  #drawRows(): void {
    const now = this.#now();
    this.#rowLines.setText(this.#redactor.redact([...this.#rows.values()].map((row) => rowText(row, now)).join('\n')));
    this.#tui.requestRender();
  }

  #ownerLine(value: string): void {
    this.#ownerInput.setValue('');
    if (value.trim() !== '') this.#prompts.ownerLine(value.trim());
  }

  #closePrompt(id: string): void {
    const index = this.#open.findIndex((prompt) => prompt.id === id);
    if (index >= 0) this.#open.splice(index, 1);
    if (this.#shown === id) this.#showNext();
  }

  #showNext(): void {
    const next = this.#open[0];
    if (!next) {
      this.#showIdle();
      return;
    }
    this.#shown = next.id;
    if (next.kind === 'question') this.#showQuestion({ prompt: next, index: 0, answers: [] });
    else this.#showPermission(next);
  }

  #place(components: Component[], focus: Component | null): void {
    this.#promptBox.clear();
    for (const component of components) this.#promptBox.addChild(component);
    this.#tui.setFocus(focus);
    this.#tui.requestRender();
  }

  #showIdle(): void {
    this.#shown = undefined;
    if (this.#options.promptLine) this.#place([this.#ownerInput], this.#ownerInput);
    else this.#place([], null);
  }

  #asker(prompt: OpenPrompt): string {
    return prompt.owner ? `${prompt.owner} asks ` : '';
  }

  #showQuestion(round: QuestionRound): void {
    const question = round.prompt.questions[round.index];
    if (!question) {
      this.#prompts.answer(round.prompt.id, { kind: 'question', answers: round.answers });
      return;
    }
    const items = questionItems(question).map((item) => ({ ...item, label: this.#redactor.redact(item.label) }));
    const list = new SelectList(items, LIST_ROWS, LIST_THEME);
    const recommended = question.options.findIndex((option) => option.key === question.recommended);
    if (recommended >= 0) list.setSelectedIndex(recommended);
    list.onSelect = (item) => this.#askWords(round, question, item.value);
    this.#place([new ShownText(this.#redactor, `${this.#asker(round.prompt)}${question.id}: ${question.text}`), list], list);
  }

  #askWords(round: QuestionRound, question: ShownQuestion, key: string, refusal = ''): void {
    const option = question.options.find((candidate) => candidate.key === key);
    const label = option ? this.#redactor.redact(option.label) : '';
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
    const lines = [`${this.#asker(round.prompt)}${question.id}: ${question.text}`, ...(refusal ? [refusal] : [])];
    this.#place([new ShownText(this.#redactor, lines.join('\n')), input], input);
  }

  #showPermission(prompt: Extract<OpenPrompt, { kind: 'permission' }>): void {
    const { permission } = prompt;
    const list = new SelectList(PERMISSION_ITEMS, PERMISSION_ITEMS.length, LIST_THEME);
    list.onSelect = (item) => this.#prompts.answer(prompt.id, { kind: 'permission', answer: item.value === 'allow' ? 'allow' : 'deny' });
    const text = [
      `${this.#asker(prompt)}${permission.title || `Permission for ${permission.tool}`}`,
      `${permission.tool}: ${permission.inputText} (input ${permission.inputHash})`,
      `allow or deny, within ${prompt.minutes} minutes`,
    ].join('\n');
    this.#place([new ShownText(this.#redactor, text), list], list);
  }
}

export function terminalView(options: TerminalViewOptions): RunViewFactory {
  return (prompts) => new TerminalView(prompts, options);
}
