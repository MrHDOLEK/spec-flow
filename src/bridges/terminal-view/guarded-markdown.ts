import { type Component, Markdown, type MarkdownTheme, stripTerminalSequences, Text } from '@earendil-works/pi-tui';
import type { Redactor } from '#lib/secret-redaction';
import { MARKDOWN_THEME } from './view-styles.ts';

const CHECK_WIDTH = 200;
const LINE_JOINS = ['', ' '];

function linesHoldSecret(lines: readonly string[], redactor: Redactor): boolean {
  const visible = lines.map((line) => stripTerminalSequences(line).trim());
  return LINE_JOINS.some((join) => {
    const text = visible.join(join);
    return redactor.redact(text) !== text;
  });
}

export function markdownHoldsSecret(source: string, redactor: Redactor): boolean {
  return linesHoldSecret(new Markdown(source, 0, 0, MARKDOWN_THEME).render(CHECK_WIDTH), redactor);
}

export class GuardedMarkdown implements Component {
  readonly #redactor: Redactor;
  readonly #markdown: Markdown;
  readonly #plain = new Text('', 0, 0);
  readonly #plainOnly: boolean;
  #checked: { lines: readonly string[]; holdsSecret: boolean } | undefined;

  constructor(redactor: Redactor, text = '', plainOnly = false, theme: MarkdownTheme = MARKDOWN_THEME) {
    this.#redactor = redactor;
    this.#plainOnly = plainOnly;
    this.#markdown = new Markdown('', 0, 0, theme);
    this.setText(text);
  }

  setText(text: string): void {
    const shown = this.#redactor.redact(text);
    this.#markdown.setText(shown);
    this.#plain.setText(shown);
  }

  render(width: number): readonly string[] {
    if (this.#plainOnly) return this.#plain.render(width);
    const lines = this.#markdown.render(width);
    if (this.#checked?.lines !== lines) this.#checked = { lines, holdsSecret: linesHoldSecret(lines, this.#redactor) };
    return this.#checked.holdsSecret ? this.#plain.render(width) : lines;
  }

  invalidate(): void {
    this.#markdown.invalidate();
    this.#plain.invalidate();
  }
}
