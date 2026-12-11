import { type ProgramStatus, stripTerminalSequences, type Terminal } from '@earendil-works/pi-tui';
import { expect } from 'vitest';

const WAIT_MS = 2000;
const POLL_MS = 5;

export const DOWN = '\u001b[B';
export const ENTER = '\r';
export const ESCAPE = '\u001b';
export const SHIFT_ENTER = '\u001b\r';
export const SHIFT_TAB = '\u001b[Z';
export const TAB = '\t';

export class ScreenStandIn implements Terminal {
  written = '';
  readonly statuses: ProgramStatus[] = [];
  readonly titles: string[] = [];
  #input: (data: string) => void = () => {};
  readonly columns: number;
  readonly rows = 30;
  readonly kittyProtocolActive = false;

  constructor(columns = 120) {
    this.columns = columns;
  }

  start(onInput: (data: string) => void): void {
    this.#input = onInput;
  }
  stop(): void {}
  drainInput(): Promise<void> {
    return Promise.resolve();
  }
  write(data: string): void {
    this.written += data;
  }
  moveBy(): void {}
  hideCursor(): void {}
  showCursor(): void {}
  clearLine(): void {}
  clearFromCursor(): void {}
  clearScreen(): void {}
  setTitle(title: string): void {
    this.titles.push(title);
  }
  setProgress(): void {}
  setProgramStatus(status: ProgramStatus): void {
    this.statuses.push(status);
  }

  type(data: string): void {
    for (const key of data.length > 1 && !data.startsWith('\u001b') ? [...data] : [data]) this.#input(key);
  }

  mark(): number {
    return this.written.length;
  }

  text(from = 0): string {
    return stripTerminalSequences(this.written.slice(from));
  }
}

export async function shows(screen: ScreenStandIn, text: string, from = 0): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!screen.text(from).includes(text)) {
    if (Date.now() > deadline) expect(screen.text(from).slice(-2000)).toContain(text);
    await new Promise((next) => setTimeout(next, POLL_MS));
  }
}

export async function settled(ms = 60): Promise<void> {
  await new Promise((next) => setTimeout(next, ms));
}
