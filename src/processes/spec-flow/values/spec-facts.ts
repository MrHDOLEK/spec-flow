export type SpecFacts = {
  id: string;
  title: string;
  specPath: string;
  repo: string;
  branch: string;
  mode: string;
  auto: boolean;
  autonomy: string;
  step: string;
  status: string;
};

export type BumpStatus = 'doing' | 'blocked' | 'done' | 'todo';
