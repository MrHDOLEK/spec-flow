export type NewSpecOptions = {
  title: string;
  id?: string | undefined;
  brief?: string | undefined;
  work?: string | undefined;
  worktree: boolean;
  auto: boolean;
};

export type BoardAction = 'init' | 'sync' | 'show';
