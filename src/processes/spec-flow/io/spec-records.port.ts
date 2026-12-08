import type { BoardColumn, ActionOutcome, RowResult, BumpStatus, SpecFacts } from '../values/index.ts';
import type { LineRecorder } from '../../../core/process-engine/storage/index.ts';
import type { BranchFacts } from '../../../core/process-engine/values/index.ts';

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
  setAuto(on: boolean, autonomy?: string): Promise<void>;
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
  branchFacts(): Promise<BranchFacts>;
}
