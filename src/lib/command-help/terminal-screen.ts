const DEFAULT_WIDTH = 100;
const NARROWEST_WIDTH = 40;
const FORCE_COLOUR_OFF: ReadonlySet<string> = new Set(['0', 'false']);
const ESCAPE = '\u001b[';

export type Screen = { width: number; colour: boolean };

type ScreenStream = { isTTY?: boolean | undefined; columns?: number | undefined };

function colourWanted(tty: boolean, env: Readonly<Record<string, string | undefined>>): boolean {
  const forced = env.FORCE_COLOR;
  if (forced !== undefined) return !FORCE_COLOUR_OFF.has(forced);
  if (env.NO_COLOR) return false;
  return tty;
}

export function screenOf(stream: ScreenStream, env: Readonly<Record<string, string | undefined>>): Screen {
  const columns = stream.columns && stream.columns > 0 ? stream.columns : DEFAULT_WIDTH;
  return { width: Math.max(NARROWEST_WIDTH, columns), colour: colourWanted(stream.isTTY === true, env) };
}

export type Painter = (text: string) => string;

function painter(on: boolean, start: number, end: number): Painter {
  return on ? (text) => `${ESCAPE}${start}m${text}${ESCAPE}${end}m` : (text) => text;
}

export class Paint {
  readonly bold: Painter;
  readonly dim: Painter;
  readonly cyan: Painter;
  readonly red: Painter;

  constructor(on: boolean) {
    this.bold = painter(on, 1, 22);
    this.dim = painter(on, 2, 22);
    this.cyan = painter(on, 36, 39);
    this.red = painter(on, 31, 39);
  }

  readonly name: Painter = (text) => this.bold(this.cyan(text));
}
