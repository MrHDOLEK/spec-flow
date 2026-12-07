export type LinesView = { readonly lines: readonly string[]; readonly exitCode: number };

export interface Command<Input, View> {
  readonly name: string;
  parse(args: readonly string[]): Input;
  execute(input: Input): Promise<View>;
}

export interface StreamingCommand<Input, Line, View> {
  readonly name: string;
  parse(args: readonly string[]): Input;
  execute(input: Input): AsyncGenerator<Line, View>;
}

type Print = (line: string) => void;

type Executed = Promise<LinesView> | AsyncGenerator<string, LinesView>;

function streams(executed: Executed): executed is AsyncGenerator<string, LinesView> {
  return Symbol.asyncIterator in executed;
}

async function streamed(lines: AsyncGenerator<string, LinesView>, print: Print): Promise<LinesView> {
  for (;;) {
    const next = await lines.next();
    if (next.done === true) return next.value;
    print(next.value);
  }
}

export async function dispatch<Input>(
  command: Command<Input, LinesView> | StreamingCommand<Input, string, LinesView>,
  args: readonly string[],
  print: Print,
): Promise<number> {
  const executed: Executed = command.execute(command.parse(args));
  const view = streams(executed) ? await streamed(executed, print) : await executed;
  for (const line of view.lines) print(line);
  return view.exitCode;
}
