export type OptionSpec = {
  name: string;
  short?: string;
  type: 'boolean' | 'string';
  value?: string;
  default?: string | boolean;
  description: string;
  choices?: readonly string[];
};

export type ArgumentSpec = {
  name: string;
  description: string;
  required: boolean;
  variadic?: boolean;
  choices?: readonly string[];
};

export type Example = { command: string; description: string };

export type CommandSpec = {
  name: string;
  summary: string;
  description: string;
  arguments?: readonly ArgumentSpec[];
  options?: readonly OptionSpec[];
  subcommands?: readonly CommandSpec[];
  examples: readonly Example[];
};

export type GroupedCommandSpec = CommandSpec & { group: string };

export const HELP_OPTION: OptionSpec = { name: 'help', short: 'h', type: 'boolean', description: 'Show this help and exit.' };

export const VERSION_OPTION: OptionSpec = { name: 'version', type: 'boolean', description: 'Show the version of spec-run and Node, and exit.' };

const NONE: readonly never[] = [];

export function argumentsOf(spec: CommandSpec): readonly ArgumentSpec[] {
  return spec.arguments ?? NONE;
}

export function optionsOf(spec: CommandSpec): readonly OptionSpec[] {
  return spec.options ?? NONE;
}

export function subcommandsOf(spec: CommandSpec): readonly CommandSpec[] {
  return spec.subcommands ?? NONE;
}

export function parsedOptionsOf(spec: CommandSpec): readonly OptionSpec[] {
  return [...optionsOf(spec), ...subcommandsOf(spec).flatMap(optionsOf)];
}

export function subcommandNamed(spec: CommandSpec, name: string | undefined): CommandSpec | undefined {
  return subcommandsOf(spec).find((sub) => sub.name === name);
}
