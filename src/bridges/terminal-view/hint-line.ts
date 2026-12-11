import { type Component, truncateToWidth } from '@earendil-works/pi-tui';
import { dim } from './view-styles.ts';

export class HintLine implements Component {
  readonly #text: () => string;

  constructor(text: () => string) {
    this.#text = text;
  }

  render(width: number): string[] {
    return [truncateToWidth(dim(this.#text()), width)];
  }

  invalidate(): void {}
}
