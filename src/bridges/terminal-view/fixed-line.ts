import { type Component, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';

const NO_WIDTH = -1;
const NARROWEST_TEXT = 10;

export class FixedLine implements Component {
  readonly #text: string;
  readonly #head: string;
  #width = NO_WIDTH;
  #lines: string[] = [];

  constructor(text: string, head = '') {
    this.#text = text;
    this.#head = head;
  }

  render(width: number): string[] {
    if (width !== this.#width) {
      this.#width = width;
      this.#lines = this.#wrapped(width);
    }
    return this.#lines;
  }

  invalidate(): void {
    this.#width = NO_WIDTH;
  }

  #wrapped(width: number): string[] {
    const headWidth = visibleWidth(this.#head);
    if (width - headWidth < NARROWEST_TEXT) return wrapTextWithAnsi(`${this.#head}${this.#text}`, width);
    const under = ' '.repeat(headWidth);
    return wrapTextWithAnsi(this.#text, width - headWidth).map((row, index) => `${index === 0 ? this.#head : under}${row}`);
  }
}
