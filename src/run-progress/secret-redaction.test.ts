import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LaunchLog } from '../adapters/coding-agent/index.ts';
import { ProgressPrinter } from './progress-printer.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI_C1 = String.fromCharCode(0x9b);
const SHOWN_CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0a)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`);

function scratch(name: string): string {
  return join(mkdtempSync(join(tmpdir(), 'spec-run-redaction-')), name);
}

describe('redaction', () => {
  it('redaction: control characters', () => {
    const logPath = scratch('progress.log');
    const printed: string[] = [];
    const printer = new ProgressPrinter({ logPath, print: (line) => printed.push(line), redactor: new SecretRedactor() });
    const split = `ghp_${'a'.repeat(18)}${ESC}${'b'.repeat(18)}`;
    const what = `bell${BEL} colour ${ESC}[31m osc ${ESC}]52;c;aGVsbG8=${BEL} c1 ${CSI_C1}2J token ${split}`;
    printer.event({ at: new Date('2026-12-06T10:00:00Z'), specId: 'ZZ-1', actor: 'developer', step: 'developer', what });
    const lines = [...printed, readFileSync(logPath, 'utf8').trimEnd()];
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).not.toMatch(SHOWN_CONTROL);
      expect(line).toContain('token [secret: ghp_]');
      expect(line).not.toContain('a'.repeat(18));
    }
  });

  it('redaction: the launch log names a remembered value instead of the value', () => {
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', 'vault-key-value-0123456789');
    const launchPath = scratch('launch.log');

    new LaunchLog(launchPath, redactor).ended('ZZ-1', 'session vault-key-value-0123456789', undefined);

    expect(readFileSync(launchPath, 'utf8')).toContain('session=session [secret: SPEC_VAULT_KEY] cost=none');
  });
});
