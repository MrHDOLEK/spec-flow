export type SpecFacts = {
  id: string;
  title: string;
  specPath: string;
  repo: string;
  branch: string;
  mode: string;
  auto: boolean;
  step: string;
  status: string;
};

export type BoardColumn = 'Backlog' | 'Analyst' | 'Researcher' | 'Architect' | 'Developer' | 'QA' | 'Done';

export type BumpStatus = 'doing' | 'blocked' | 'done' | 'todo';

export type RowResult = { line: string; result: string };

export type LineRecorder = (line: string) => Promise<void>;

export type RecordedWrite = <T>(note: string, write: (recorder: LineRecorder) => Promise<T>) => Promise<T>;

export type ActionOutcome = { written: string } | { refused: string } | { left: string };

export interface LimitRecord {
  noteText(actor: string): Promise<string | undefined>;
  noteLog(actor: string, line: string, recorder?: LineRecorder): Promise<void>;
  bump(step: string, status: BumpStatus, line: string, recorder?: LineRecorder): Promise<void>;
}

export interface ClarifyRecord {
  clarify(actor: string): Promise<string>;
  setClarify(actor: string, body: string): Promise<void>;
  noteLog(actor: string, line: string, recorder?: LineRecorder): Promise<void>;
  addDecision(line: string): Promise<void>;
}

export interface FlowRecord extends LimitRecord, ClarifyRecord {
  spec(): Promise<SpecFacts>;
  specLog(): Promise<string[]>;
  openNote(actor: string, critic: string, title: string, recorder?: LineRecorder): Promise<void>;
  sectionLine(actor: string, section: string, text: string): Promise<void>;
  moveCard(column: BoardColumn): Promise<void>;
  setAuto(on: boolean): Promise<void>;
  autoAnswers(): Promise<string>;
  deleteSummary(): Promise<void>;
  appendPostmortem(text: string): Promise<void>;
  tickPostmortemAction(action: string, outcome: ActionOutcome): Promise<void>;
  commitClosedSpec(): Promise<string>;
  pullRequest(): Promise<string>;
  postmortemCwd(): Promise<string>;
  closeWorktree(): Promise<string>;
  writeRowResults(results: RowResult[]): Promise<void>;
  hookNotice(): Promise<string>;
}
