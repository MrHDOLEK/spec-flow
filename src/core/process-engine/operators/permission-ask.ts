import { createHash } from 'node:crypto';
import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import type { PermissionHost } from '../io/index.ts';
import { type PermissionOutcome, type ShownPermission, shownInput } from '../values/index.ts';
import { HumanGate } from './human-gate.ts';

export type AskedPermission = PermissionOutcome | { kind: 'granted' };

type PermissionCall = { readonly tool: string; readonly input: Record<string, unknown>; readonly title: string };

const PERMISSION_GATE = 'turn-permission';
const HASH_LENGTH = 12;

export function inputHash(input: Record<string, unknown>): string {
  const { description: _description, ...hashed } = input;
  return createHash('sha256').update(JSON.stringify(hashed)).digest('hex').slice(0, HASH_LENGTH);
}

function permissionDetail(call: PermissionCall, sessionId: string, redactor: Redactor): string {
  return `${call.tool}: ${shownInput(call.input, redactor)} (input ${inputHash(call.input)}, session ${sessionId})`;
}

function permissionGate(host: PermissionHost, shown: ShownPermission, sessionId: string, detail: string): Promise<AskedPermission> {
  return new HumanGate<PermissionOutcome, AskedPermission, PermissionOutcome>(PERMISSION_GATE, {
    ask: async () => {
      const outcome = await host.request(shown, sessionId);
      return outcome.kind === 'away' ? { kind: 'away', waiting: outcome } : { kind: 'answered', answer: outcome };
    },
    hold: () => host.hold(detail),
    held: async (outcome) => outcome,
    passed: async (outcome) => {
      await host.answered(shown.inputHash, outcome);
      return outcome;
    },
  }).pass();
}

export async function askPermission(host: PermissionHost, call: PermissionCall): Promise<AskedPermission> {
  const sessionId = host.sessionId();
  const hash = inputHash(call.input);
  if (host.takeGrant(sessionId, hash)) return { kind: 'granted' };
  const { redactor } = host;
  const detail = permissionDetail(call, sessionId, redactor);
  await host.asked(detail);
  const shown = { tool: call.tool, inputText: shownInput(call.input, redactor), inputHash: hash, title: redactor.redact(call.title) };
  return permissionGate(host, shown, sessionId, detail);
}
