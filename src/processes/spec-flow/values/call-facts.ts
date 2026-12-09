export type GitOverrides = Readonly<Record<string, string>>;

export type CallFactsReader = {
  realPath(path: string): string;
  realFolder(folder: string): string;
  exists(path: string): boolean;
  fileText(path: string): string | undefined;
  gitText(cwd: string, args: readonly string[], overrides?: GitOverrides): string | undefined;
  commitCheck(script: string, message: string, cwd: string): string | undefined;
};
