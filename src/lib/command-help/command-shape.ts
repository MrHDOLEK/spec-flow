export type OptionShape = {
  name: string;
  short?: string;
  type: 'boolean' | 'string';
  value?: string;
  default?: string | boolean;
  description: string;
  choices?: readonly string[];
};

export type ArgumentShape = {
  name: string;
  description: string;
  required: boolean;
  variadic?: boolean;
  choices?: readonly string[];
};

export type Example = { command: string; description: string };

export type CommandShape = {
  name: string;
  headline: string;
  description: string;
  arguments?: readonly ArgumentShape[];
  options?: readonly OptionShape[];
  subcommands?: readonly CommandShape[];
  examples: readonly Example[];
};

export type GroupedCommandShape = CommandShape & { group: string };

export const HELP_OPTION: OptionShape = { name: 'help', short: 'h', type: 'boolean', description: 'Show this help and exit.' };

export const VERSION_OPTION: OptionShape = { name: 'version', type: 'boolean', description: 'Show the version of spec-run and Node, and exit.' };

const NONE: readonly never[] = [];

export function argumentsOf(spec: CommandShape): readonly ArgumentShape[] {
  return spec.arguments ?? NONE;
}

export function optionsOf(spec: CommandShape): readonly OptionShape[] {
  return spec.options ?? NONE;
}

export function subcommandsOf(spec: CommandShape): readonly CommandShape[] {
  return spec.subcommands ?? NONE;
}

export function parsedOptionsOf(spec: CommandShape): readonly OptionShape[] {
  return [...optionsOf(spec), ...subcommandsOf(spec).flatMap(optionsOf)];
}

export function subcommandNamed(spec: CommandShape, name: string | undefined): CommandShape | undefined {
  return subcommandsOf(spec).find((sub) => sub.name === name);
}
