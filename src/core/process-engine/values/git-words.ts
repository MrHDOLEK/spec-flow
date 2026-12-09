const GLOBAL_WITH_VALUE = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env|--exec-path)$/;

export function gitWords(args: readonly string[]): { globals: string[]; at: number } {
  const globals: string[] = [];
  let at = 0;
  while (at < args.length && (args[at] ?? '').startsWith('-')) {
    const flag = args[at] ?? '';
    const valued = GLOBAL_WITH_VALUE.test(flag);
    globals.push(valued ? `${flag}=${args[at + 1] ?? ''}` : flag);
    at += valued ? 2 : 1;
  }
  return { globals, at };
}
