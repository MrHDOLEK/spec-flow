import { argumentsOf, type CommandShape, HELP_OPTION, type OptionShape, optionsOf, parsedOptionsOf, subcommandsOf, VERSION_OPTION } from './command-shape.ts';

export const SHELLS = ['zsh', 'bash', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];

const HELP_WORD = 'help';

function optionWords(options: readonly OptionShape[]): string[] {
  return options.flatMap((option) => [`--${option.name}`, ...(option.short === undefined ? [] : [`-${option.short}`])]);
}

function choiceWords(spec: CommandShape): string[] {
  return argumentsOf(spec).flatMap((argument) => argument.choices ?? []);
}

function levelWords(spec: CommandShape): string[] {
  return [...optionWords([...optionsOf(spec), HELP_OPTION]), ...choiceWords(spec)];
}

function commandWords(spec: CommandShape): string[] {
  return [...subcommandsOf(spec).map((sub) => sub.name), ...optionWords([...parsedOptionsOf(spec), HELP_OPTION]), ...choiceWords(spec)];
}

function topWords(commands: readonly CommandShape[]): string[] {
  return [...commands.map((spec) => spec.name), HELP_WORD, ...optionWords([HELP_OPTION, VERSION_OPTION])];
}

function functionName(tool: string): string {
  return `_${tool.replaceAll('-', '_')}`;
}

function bashCase(spec: CommandShape): string[] {
  const subs = subcommandsOf(spec);
  if (subs.length === 0) return [`    ${spec.name}) words='${commandWords(spec).join(' ')}' ;;`];
  return [
    `    ${spec.name})`,
    `      case "\${COMP_WORDS[2]}" in`,
    ...subs.map((sub) => `        ${sub.name}) words='${levelWords(sub).join(' ')}' ;;`),
    `        *) words='${commandWords(spec).join(' ')}' ;;`,
    '      esac',
    '      ;;',
  ];
}

function bashScript(tool: string, commands: readonly CommandShape[]): string {
  const name = functionName(tool);
  return [
    `${name}() {`,
    `  local current="\${COMP_WORDS[COMP_CWORD]}"`,
    "  local words=''",
    '  if [ "$COMP_CWORD" -eq 1 ]; then',
    `    words='${topWords(commands).join(' ')}'`,
    '  else',
    `    case "\${COMP_WORDS[1]}" in`,
    `    ${HELP_WORD}) words='${commands.map((spec) => spec.name).join(' ')}' ;;`,
    ...commands.flatMap(bashCase),
    '    esac',
    '  fi',
    '  COMPREPLY=($(compgen -W "$words" -- "$current"))',
    '}',
    `complete -o default -F ${name} ${tool}`,
  ].join('\n');
}

function zshQuoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

function zshEntries(specs: readonly CommandShape[]): string {
  return specs.map((spec) => zshQuoted(`${spec.name}:${spec.headline}`)).join(' ');
}

function zshDescribed(indent: string, specs: readonly CommandShape[], words: readonly string[]): string[] {
  return [`${indent}entries=(${zshEntries(specs)})`, `${indent}_describe 'command' entries`, `${indent}compadd -- ${words.join(' ')}`];
}

function zshCase(spec: CommandShape): string[] {
  const subs = subcommandsOf(spec);
  if (subs.length === 0) return [`    ${spec.name})`, `      compadd -- ${commandWords(spec).join(' ')}`, '      _files', '      ;;'];
  return [
    `    ${spec.name})`,
    '      if (( CURRENT == 3 )); then',
    ...zshDescribed('        ', subs, optionWords([...parsedOptionsOf(spec), HELP_OPTION])),
    '        return',
    '      fi',
    '      case $words[3] in',
    ...subs.map((sub) => `        ${sub.name}) compadd -- ${levelWords(sub).join(' ')} ;;`),
    '      esac',
    '      _files',
    '      ;;',
  ];
}

function zshScript(tool: string, commands: readonly CommandShape[]): string {
  const name = `_${tool}`;
  return [
    `#compdef ${tool}`,
    '',
    `${name}() {`,
    '  local -a entries',
    '  if (( CURRENT == 2 )); then',
    ...zshDescribed('    ', commands, [HELP_WORD, ...optionWords([HELP_OPTION, VERSION_OPTION])]),
    '    return',
    '  fi',
    '  case $words[2] in',
    `    ${HELP_WORD})`,
    `      entries=(${zshEntries(commands)})`,
    "      _describe 'command' entries",
    '      ;;',
    ...commands.flatMap(zshCase),
    '  esac',
    '}',
    '',
    `if [ "$funcstack[1]" = "${name}" ]; then`,
    `  ${name} "$@"`,
    'else',
    `  compdef ${name} ${tool}`,
    'fi',
  ].join('\n');
}

function fishQuoted(text: string): string {
  return `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

function fishOption(tool: string, condition: string, option: OptionShape): string {
  const short = option.short === undefined ? '' : ` -s ${option.short}`;
  const value = option.type === 'string' ? ' -r' : '';
  return `complete -c ${tool} -n ${fishQuoted(condition)} -l ${option.name}${short}${value} -d ${fishQuoted(option.description)}`;
}

function fishWord(tool: string, condition: string, word: string, description: string): string {
  return `complete -c ${tool} -f -n ${fishQuoted(condition)} -a ${word} -d ${fishQuoted(description)}`;
}

function fishChoices(tool: string, condition: string, spec: CommandShape): string[] {
  const choices = choiceWords(spec);
  return choices.length === 0 ? [] : [`complete -c ${tool} -f -n ${fishQuoted(condition)} -a ${fishQuoted(choices.join(' '))}`];
}

function fishCommand(tool: string, spec: CommandShape): string[] {
  const seen = `__fish_seen_subcommand_from ${spec.name}`;
  const subs = subcommandsOf(spec);
  const subNames = subs.map((sub) => sub.name).join(' ');
  return [
    fishWord(tool, '__fish_use_subcommand', spec.name, spec.headline),
    ...optionsOf(spec).map((option) => fishOption(tool, seen, option)),
    ...fishChoices(tool, seen, spec),
    ...subs.flatMap((sub) => {
      const inSub = `${seen}; and __fish_seen_subcommand_from ${sub.name}`;
      return [
        fishWord(tool, `${seen}; and not __fish_seen_subcommand_from ${subNames}`, sub.name, sub.headline),
        ...optionsOf(sub).map((option) => fishOption(tool, inSub, option)),
        ...fishChoices(tool, inSub, sub),
      ];
    }),
  ];
}

function fishScript(tool: string, commands: readonly CommandShape[]): string {
  return [
    `complete -c ${tool} -l ${HELP_OPTION.name} -s ${HELP_OPTION.short ?? ''} -d ${fishQuoted(HELP_OPTION.description)}`,
    `complete -c ${tool} -n __fish_use_subcommand -l ${VERSION_OPTION.name} -d ${fishQuoted(VERSION_OPTION.description)}`,
    fishWord(tool, '__fish_use_subcommand', HELP_WORD, HELP_OPTION.description),
    `complete -c ${tool} -f -n ${fishQuoted(`__fish_seen_subcommand_from ${HELP_WORD}`)} -a ${fishQuoted(commands.map((spec) => spec.name).join(' '))}`,
    ...commands.flatMap((spec) => fishCommand(tool, spec)),
  ].join('\n');
}

export function completionScript(shell: Shell, tool: string, commands: readonly CommandShape[]): string {
  if (shell === 'bash') return bashScript(tool, commands);
  if (shell === 'zsh') return zshScript(tool, commands);
  return fishScript(tool, commands);
}
