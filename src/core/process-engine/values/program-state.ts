export type ProgramState = {
  readonly state: 'working' | 'blocked' | 'done' | 'error';
  readonly kind?: 'question' | 'permission';
  readonly text: string;
};
