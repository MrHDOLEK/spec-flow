import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import type { PermissionOutcome, ShownPermission } from '../values/index.ts';

export interface PermissionHost {
  readonly redactor: Redactor;
  sessionId(): string;
  takeGrant(sessionId: string, inputHash: string): boolean;
  request(shown: ShownPermission, sessionId: string): Promise<PermissionOutcome>;
  asked(detail: string): Promise<void>;
  answered(inputHash: string, outcome: PermissionOutcome): Promise<void>;
  hold(detail: string): Promise<void>;
}
