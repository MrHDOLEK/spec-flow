export type StderrStream = { write(chunk: string | Uint8Array, ...rest: unknown[]): boolean };

export type RouteTarget = { readonly logged: (line: string) => void; readonly show: (line: string) => void };

export type RoutedView = { readonly opened: () => void; readonly closed: () => void };

export const VIEW_STAGE = 'view';

const LINE_END = /\r?\n$/;

function writtenText(chunk: string | Uint8Array): string {
  return typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
}

function writeDone(rest: readonly unknown[]): void {
  const done = rest.find((part) => typeof part === 'function');
  if (typeof done === 'function') queueMicrotask(() => done());
}

export class StderrRoute {
  readonly #stream: StderrStream;
  readonly #ownWrite: PropertyDescriptor | undefined;
  readonly #write: StderrStream['write'];
  readonly #fitted: (line: string) => string;
  #target: RouteTarget | undefined;

  constructor(stream: StderrStream, fitted: (line: string) => string = (line) => line) {
    this.#stream = stream;
    this.#fitted = fitted;
    this.#ownWrite = Object.getOwnPropertyDescriptor(stream, 'write');
    this.#write = stream.write.bind(stream);
  }

  open(target: RouteTarget): void {
    this.#target = target;
    this.#stream.write = (chunk, ...rest) => {
      const line = writtenText(chunk).replace(LINE_END, '');
      if (line.trim() !== '') target.logged(line);
      writeDone(rest);
      return true;
    };
  }

  close(): void {
    if (this.#target === undefined) return;
    this.#target = undefined;
    if (this.#ownWrite === undefined) Reflect.deleteProperty(this.#stream, 'write');
    else Object.defineProperty(this.#stream, 'write', this.#ownWrite);
  }

  own(line: string): void {
    if (this.#target === undefined) this.#write(`${this.#fitted(line)}\n`);
    else this.#target.show(line);
  }

  printed(line: string, write: (line: string) => void): void {
    if (this.#target === undefined) write(line);
    else this.#target.show(line);
  }

  routedView(target: RouteTarget): RoutedView {
    return { opened: () => this.open(target), closed: () => this.close() };
  }
}
