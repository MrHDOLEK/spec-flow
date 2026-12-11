import type { Component } from '@earendil-works/pi-tui';

const BAR_WIDTH = 2;

export class BarredBlock implements Component {
  readonly #inner: Component;
  readonly #bar: string;

  constructor(inner: Component, bar: string) {
    this.#inner = inner;
    this.#bar = bar;
  }

  render(width: number): string[] {
    if (width <= BAR_WIDTH) return [...this.#inner.render(width)];
    return this.#inner.render(width - BAR_WIDTH).map((row) => `${this.#bar} ${row}`);
  }

  invalidate(): void {
    this.#inner.invalidate();
  }
}
