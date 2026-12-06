import { type Component, truncateToWidth } from '@earendil-works/pi-tui';

const NO_WIDTH = -1;

export class FixedLine implements Component {
  readonly #text: string;
  #width = NO_WIDTH;
  #lines: string[] = [];

  constructor(text: string) {
    this.#text = text;
  }

  render(width: number): string[] {
    if (width !== this.#width) {
      this.#width = width;
      this.#lines = [truncateToWidth(this.#text, width)];
    }
    return this.#lines;
  }

  invalidate(): void {
    this.#width = NO_WIDTH;
  }
}
