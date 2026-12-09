import {
  type ArgumentShape,
  argumentsOf,
  type CommandShape,
  type Example,
  type GroupedCommandShape,
  HELP_OPTION,
  type OptionShape,
  optionsOf,
  subcommandsOf,
  VERSION_OPTION,
} from './command-shape.ts';
import { type Cell, panel, panelInnerWidth, type Row, tableLines, wrapCell } from './text-panel.ts';
import { Paint, type Screen } from './terminal-screen.ts';

export type ToolShape = { name: string; headline: string; groups: readonly string[] };

const COMMAND_WORD = '<command>';
const OPTIONS_WORD = '[options]';
const EXAMPLE_INDENT = '  ';
const PARAGRAPH_FRAME_WIDTH = 2;
const TITLES = { arguments: 'Arguments', options: 'Options', commands: 'Commands', examples: 'Examples', error: 'Error' } as const;

function argumentName(argument: ArgumentShape): string {
  return `<${argument.name}>${argument.variadic ? '...' : ''}`;
}

function argumentWord(argument: ArgumentShape): string {
  return argument.required ? argumentName(argument) : `[${argumentName(argument)}]`;
}

export function usageLine(tool: string, path: readonly CommandShape[]): string {
  const last = path.at(-1);
  const tail = last === undefined || subcommandsOf(last).length > 0 ? [COMMAND_WORD] : argumentsOf(last).map(argumentWord);
  return [tool, ...path.map((spec) => spec.name), ...tail, OPTIONS_WORD].join(' ');
}

export function helpCommand(tool: string, path: readonly string[]): string {
  return [tool, ...path, `--${HELP_OPTION.name}`].join(' ');
}

class HelpWriter {
  readonly #screen: Screen;
  readonly #paint: Paint;

  constructor(screen: Screen) {
    this.#screen = screen;
    this.#paint = new Paint(screen.colour);
  }

  panel(title: string, lines: readonly string[]): string[] {
    return panel(title, lines, this.#screen.width, this.#paint.dim, (text) => text);
  }

  errorPanel(lines: readonly string[]): string[] {
    return panel(TITLES.error, lines, this.#screen.width, this.#paint.red, (text) => this.#paint.bold(this.#paint.red(text)));
  }

  table(rows: readonly Row[]): string[] {
    return tableLines(rows, panelInnerWidth(this.#screen.width));
  }

  wrapped(cell: Cell): string[] {
    return wrapCell(cell, panelInnerWidth(this.#screen.width));
  }

  paragraph(cell: Cell | string): string[] {
    const segments = typeof cell === 'string' ? [{ text: cell }] : cell;
    return wrapCell(segments, this.#screen.width - PARAGRAPH_FRAME_WIDTH).map((line) => ` ${line}`);
  }

  titleCell(tool: ToolShape): Cell {
    return [{ text: `${tool.name}:`, paint: this.#paint.bold }, { text: tool.headline }];
  }

  usage(line: string): string[] {
    return [` ${this.#paint.bold('Usage:')} ${line}`];
  }

  commandRow(spec: CommandShape): Row {
    return [[{ text: spec.name, paint: this.#paint.name }], [{ text: spec.headline }]];
  }

  optionRow(option: OptionShape): Row {
    const notes = [
      ...(option.default === undefined || option.default === false ? [] : [`[default: ${String(option.default)}]`]),
      ...(option.choices === undefined ? [] : [`[choices: ${option.choices.join(', ')}]`]),
    ];
    return [
      [{ text: `--${option.name}`, paint: this.#paint.cyan }],
      [{ text: option.short === undefined ? '' : `-${option.short}`, paint: this.#paint.cyan }],
      [{ text: option.value === undefined ? '' : `<${option.value}>`, paint: this.#paint.dim }],
      [{ text: option.description }, ...notes.map((note) => ({ text: note, paint: this.#paint.dim }))],
    ];
  }

  argumentRow(argument: ArgumentShape): Row {
    return [
      [{ text: argument.required ? '*' : '', paint: this.#paint.red }],
      [{ text: argumentName(argument), paint: this.#paint.cyan }],
      [
        { text: argument.description },
        ...(argument.choices === undefined ? [] : [{ text: `[choices: ${argument.choices.join(', ')}]`, paint: this.#paint.dim }]),
        ...(argument.required ? [{ text: '[required]', paint: this.#paint.red }] : []),
      ],
    ];
  }

  exampleLines(example: Example): string[] {
    const description = wrapCell([{ text: example.description, paint: this.#paint.dim }], panelInnerWidth(this.#screen.width) - EXAMPLE_INDENT.length);
    return [...this.wrapped([{ text: example.command, paint: this.#paint.cyan }]), ...description.map((line) => EXAMPLE_INDENT + line)];
  }

  suggestionCell(suggestion: string): Cell {
    return [{ text: 'Did you mean' }, { text: `${suggestion}?`, paint: this.#paint.name }];
  }
}

function groupOrder(tool: ToolShape, commands: readonly GroupedCommandShape[]): string[] {
  const named = commands.map((spec) => spec.group);
  return [...tool.groups.filter((group) => named.includes(group)), ...new Set(named.filter((group) => !tool.groups.includes(group)))];
}

export function toolHelp(tool: ToolShape, commands: readonly GroupedCommandShape[], screen: Screen): string {
  const writer = new HelpWriter(screen);
  const groups = groupOrder(tool, commands).flatMap((group) =>
    writer.panel(group, writer.table(commands.filter((spec) => spec.group === group).map((spec) => writer.commandRow(spec)))),
  );
  return [
    ...writer.paragraph(writer.titleCell(tool)),
    '',
    ...writer.usage(usageLine(tool.name, [])),
    '',
    ...groups,
    ...writer.panel(TITLES.options, writer.table([HELP_OPTION, VERSION_OPTION].map((option) => writer.optionRow(option)))),
    '',
    ...writer.paragraph(`Run '${tool.name} ${COMMAND_WORD} --${HELP_OPTION.name}' for more.`),
  ].join('\n');
}

export function commandHelp(tool: string, path: readonly CommandShape[], screen: Screen): string {
  const writer = new HelpWriter(screen);
  const spec = path.at(-1);
  if (spec === undefined) return '';
  const argumentLines = writer.table(argumentsOf(spec).map((argument) => writer.argumentRow(argument)));
  const commandLines = writer.table(subcommandsOf(spec).map((sub) => writer.commandRow(sub)));
  return [
    ...writer.usage(usageLine(tool, path)),
    '',
    ...writer.paragraph(spec.headline),
    ...(spec.description === '' ? [] : ['', ...writer.paragraph(spec.description)]),
    '',
    ...(argumentLines.length > 0 ? writer.panel(TITLES.arguments, argumentLines) : []),
    ...writer.panel(TITLES.options, writer.table([...optionsOf(spec), HELP_OPTION].map((option) => writer.optionRow(option)))),
    ...(commandLines.length > 0 ? writer.panel(TITLES.commands, commandLines) : []),
    ...(spec.examples.length > 0 ? writer.panel(TITLES.examples, spec.examples.flatMap((example) => writer.exampleLines(example))) : []),
  ].join('\n');
}

type UsageProblem = { message: string; suggestion?: string | undefined };

export function errorPage(problem: UsageProblem, helpLine: string, screen: Screen): string {
  const writer = new HelpWriter(screen);
  const lines = [...writer.wrapped([{ text: problem.message }]), ...(problem.suggestion === undefined ? [] : writer.wrapped(writer.suggestionCell(problem.suggestion)))];
  return [...writer.errorPanel(lines), ...writer.paragraph(`Try '${helpLine}'`)].join('\n');
}
