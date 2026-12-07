import { parseArgs } from 'node:util';
import { argumentsOf, type CommandShape, HELP_OPTION, type OptionShape, parsedOptionsOf, subcommandsOf } from './command-shape.ts';
import { nearestName } from '../similar-names/index.ts';
import { UsageError } from './usage-error.ts';

type ParserOption = { type: 'boolean' | 'string'; short?: string; default?: string | boolean };

type ArgumentScan = { helpAsked: boolean; unknown: string | undefined; positionals: string[] };

const PARSE_ERROR_CODE = 'ERR_PARSE_ARGS';

function parserOption(option: OptionShape): ParserOption {
  return {
    type: option.type,
    ...(option.short === undefined ? {} : { short: option.short }),
    ...(option.default === undefined ? {} : { default: option.default }),
  };
}

export function parserOptions(spec: CommandShape): Record<string, ParserOption> {
  return Object.fromEntries(parsedOptionsOf(spec).map((option) => [option.name, parserOption(option)]));
}

export function scannedArguments(spec: CommandShape, args: string[]): ArgumentScan {
  const options = { ...parserOptions(spec), [HELP_OPTION.name]: parserOption(HELP_OPTION) };
  const { tokens } = parseArgs({ args, options, strict: false, allowPositionals: true, tokens: true });
  const scan: ArgumentScan = { helpAsked: false, unknown: undefined, positionals: [] };
  for (const token of tokens) {
    if (token.kind === 'positional') scan.positionals.push(token.value);
    if (token.kind !== 'option') continue;
    if (token.name === HELP_OPTION.name) scan.helpAsked = true;
    else if (!Object.hasOwn(options, token.name)) scan.unknown ??= token.rawName;
  }
  return scan;
}

function optionWords(spec: CommandShape): string[] {
  return [...parsedOptionsOf(spec), HELP_OPTION].map((option) => `--${option.name}`);
}

export function unknownOptionError(spec: CommandShape, args: string[]): UsageError | undefined {
  const { unknown } = scannedArguments(spec, args);
  if (unknown === undefined) return undefined;
  return new UsageError(`unknown option ${unknown}`, nearestName(unknown, optionWords(spec)));
}

export function isParseError(error: unknown): error is TypeError & { code: string } {
  return error instanceof TypeError && 'code' in error && String(error.code).startsWith(PARSE_ERROR_CODE);
}

function checkedChoices(spec: CommandShape, values: Readonly<Record<string, unknown>>): void {
  for (const option of parsedOptionsOf(spec)) {
    const value = values[option.name];
    if (option.choices === undefined || typeof value !== 'string' || option.choices.includes(value)) continue;
    throw new UsageError(`--${option.name} takes one of ${option.choices.join(', ')}`, nearestName(value, option.choices));
  }
}

export class ParsedArguments {
  readonly positionals: string[];
  readonly #spec: CommandShape;
  readonly #values: Readonly<Record<string, unknown>>;

  constructor(spec: CommandShape, values: Readonly<Record<string, unknown>>, positionals: string[]) {
    this.#spec = spec;
    this.#values = values;
    this.positionals = positionals;
  }

  flag(name: string): boolean | undefined {
    const value = this.#value(name, 'boolean');
    return typeof value === 'boolean' ? value : undefined;
  }

  text(name: string): string | undefined {
    const value = this.#value(name, 'string');
    return typeof value === 'string' ? value : undefined;
  }

  #value(name: string, type: OptionShape['type']): unknown {
    const option = parsedOptionsOf(this.#spec).find((listed) => listed.name === name);
    if (option?.type !== type) throw new Error(`${this.#spec.name} lists no ${type} option --${name}`);
    return this.#values[name];
  }
}

export function parsedArguments(spec: CommandShape, args: string[]): ParsedArguments {
  const unknown = unknownOptionError(spec, args);
  if (unknown) throw unknown;
  const allowPositionals = argumentsOf(spec).length > 0 || subcommandsOf(spec).length > 0;
  try {
    const { values, positionals } = parseArgs({ args, options: parserOptions(spec), allowPositionals, strict: true });
    checkedChoices(spec, values);
    return new ParsedArguments(spec, values, positionals);
  } catch (error) {
    if (isParseError(error)) throw new UsageError(error.message);
    throw error;
  }
}
