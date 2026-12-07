import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { AskedQuestion, AskOwnerResult } from './owner-questions.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import type { HandOffNotes } from './context-hand-off.ts';
import type { RecordedWrite } from './flow-record.ts';

export const FLOW_SERVER_NAME = 'spec-run';

export type ActorRole = 'actor' | 'critic' | 'slice' | 'close' | 'postmortem';

export type ActorServerContext = {
  specId: string;
  actor: string;
  role: ActorRole;
  step: string;
  auto: boolean;
  redactor: Redactor;
  askOwner(questions: AskedQuestion[]): Promise<AskOwnerResult>;
  stop(name: string, line: string, entry?: string): Promise<string>;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
  writeHandOff?(text: string, notes: HandOffNotes): Promise<string>;
};

export type ActorServerFactory = (context: ActorServerContext) => McpServerConfig;
