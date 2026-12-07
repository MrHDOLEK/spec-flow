import type { AskedQuestion, AskOwnerResult, ActorRole } from '../values/index.ts';
import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import type { HandOffNotes } from './hand-off-notes.port.ts';
import type { RecordedWrite } from '../storage/index.ts';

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

export type ActorServerFactory<Server> = (context: ActorServerContext) => Server;
