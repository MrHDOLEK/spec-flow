import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LaunchLog } from '../actor-launch/step-watch.ts';
import { ProgressPrinter } from '../run-progress/progress-printer.ts';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { SecretRedactor } from './secret-redaction.ts';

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

  it('redaction: values the secret source read and the token patterns', () => {
    const redactor: Redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', 'vault-key-value-0123456789');
    redactor.remember('SHORT_PIN', 'k3y9');
    const samples: [string, string][] = [
      ['private key', '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----'],
      ['ghp_', `ghp_${'A1'.repeat(18)}`],
      ['gho_', `gho_${'B2'.repeat(18)}`],
      ['ghs_', `ghs_${'C3'.repeat(18)}`],
      ['github_pat_', `github_pat_${'D4_'.repeat(10)}`],
      ['sk-ant-', `sk-ant-api03-${'E5'.repeat(15)}`],
      ['sk-proj-', `sk-proj-${'F6'.repeat(15)}`],
      ['sk-', `sk-${'G7'.repeat(15)}`],
      ['xoxb-', 'xoxb-1234567890-abcdefghij'],
      ['xoxp-', 'xoxp-1234567890-abcdefghij'],
      ['glpat-', `glpat-${'H8'.repeat(12)}`],
      ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
      ['op://', 'op://Private/spec-run/password'],
      ['bearer', 'Bearer abcdefghijklmnopqrstuvwx'],
      ['aws key', 'AKIAIOSFODNN7EXAMPLE'],
    ];
    for (const [name, sample] of samples) expect(redactor.redact(`before ${sample}`)).toBe(`before [secret: ${name}]`);
    expect(redactor.redact('key=vault-key-value-0123456789;')).toBe('key=[secret: SPEC_VAULT_KEY];');
    expect(redactor.redact('pin k3y9, but not ak3y9b')).toBe('pin [secret: SHORT_PIN], but not ak3y9b');
    expect(redactor.redact('a ghp_ prefix in prose, a Bearer token, sk-ant- alone')).toBe('a ghp_ prefix in prose, a Bearer token, sk-ant- alone');

    const open = (text: string) => text.slice(redactor.openSecretStart(text));
    expect(open('key vault-key-va')).toBe('vault-key-va');
    expect(open('send it to gh')).toBe('gh');
    expect(open(`token ghp_${'A1'.repeat(5)}`)).toBe(`ghp_${'A1'.repeat(5)}`);
    expect(open('header Bearer ')).toBe('Bearer ');
    expect(open('header Bearer abc')).toBe('Bearer abc');
    expect(open('-----BEGIN OPENSSH PRIV')).toBe('-----BEGIN OPENSSH PRIV');
    expect(open('plain words, all done. ')).toBe('');

    const launchPath = scratch('launch.log');
    new LaunchLog(launchPath, redactor).ended('ZZ-1', 'session vault-key-value-0123456789', undefined);
    expect(readFileSync(launchPath, 'utf8')).toContain('session=session [secret: SPEC_VAULT_KEY] cost=none');
  });
});
