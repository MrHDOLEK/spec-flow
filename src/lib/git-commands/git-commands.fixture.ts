import type { GitCommands, GitPlace, GitReply } from './index.ts';

export type ScriptedReply = {
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly reply: GitReply;
};

export type HeardCall = {
  readonly args: readonly string[];
  readonly place: GitPlace;
};

function sameWords(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((word, at) => word === right[at]);
}

export class ScriptedGit implements GitCommands {
  readonly heard: HeardCall[] = [];
  readonly #script: readonly ScriptedReply[];

  constructor(script: readonly ScriptedReply[]) {
    this.#script = script;
  }

  async run(args: readonly string[], place: GitPlace = {}): Promise<GitReply> {
    this.heard.push({ args: [...args], place });
    const found = this.#script.find((line) => sameWords(line.args, args) && (line.cwd === undefined || line.cwd === place.cwd));
    return found?.reply ?? { code: 1, stdout: '', stderr: `no scripted reply for git ${args.join(' ')}\n` };
  }
}
