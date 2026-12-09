import type { AskedQuestion, AskHumanResult, TurnRole } from '../values/index.ts';
import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import type { HandOffDocuments } from './hand-off-documents.port.ts';
import type { RecordedWrite } from '../storage/index.ts';

export type ToolServerContext<Traits = unknown> = {
  subject: string;
  stage: string;
  role: TurnRole;
  step: string;
  traits: Traits;
  redactor: Redactor;
  askHuman(questions: AskedQuestion[]): Promise<AskHumanResult>;
  stop(name: string, line: string, entry?: string): Promise<string>;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
  writeHandOff?(text: string, notes: HandOffDocuments): Promise<string>;
};

export type ToolServerFactory<Server> = (context: ToolServerContext) => Server;

export type AgentToolServer<Instance = unknown> = { readonly type: 'sdk'; readonly name: string; readonly instance: Instance };
