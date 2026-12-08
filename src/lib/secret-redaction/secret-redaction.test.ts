import { describe, expect, it } from 'vitest';
import { SecretRedactor } from './index.ts';

function rememberingRedactor(): SecretRedactor {
  const redactor = new SecretRedactor();
  redactor.remember('VAULT_KEY', 'vault-key-value-0123456789');
  redactor.remember('SHORT_PIN', 'k3y9');
  return redactor;
}

describe('secret-redaction isolation', () => {
  it('puts the name of each known token form in place of the token', () => {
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
      ['op://', 'op://Private/item/password'],
      ['bearer', 'Bearer abcdefghijklmnopqrstuvwx'],
      ['aws key', 'AKIAIOSFODNN7EXAMPLE'],
    ];
    const redactor = new SecretRedactor();

    const redacted = samples.map(([, sample]) => redactor.redact(`before ${sample}`));

    expect(redacted).toEqual(samples.map(([name]) => `before [secret: ${name}]`));
  });

  it('puts the name of a remembered value in its place, and a short value only as a whole word', () => {
    const redactor = rememberingRedactor();

    const redacted = [redactor.redact('key=vault-key-value-0123456789;'), redactor.redact('pin k3y9, but not ak3y9b')];

    expect(redacted).toEqual(['key=[secret: VAULT_KEY];', 'pin [secret: SHORT_PIN], but not ak3y9b']);
  });

  it.each([
    ['once', (text: string) => JSON.stringify({ key: text })],
    ['twice', (text: string) => JSON.stringify({ wrapped: JSON.stringify({ key: text }) })],
  ])('puts the name of a remembered value in place of the value JSON-encoded %s inside other text', (_times, encoded) => {
    const redactor = new SecretRedactor();
    redactor.remember('QUOTED_KEY', 'pa"ss\\word-of-the-owner');

    const redacted = redactor.redact(`log: ${encoded('pa"ss\\word-of-the-owner')} end`);

    expect(redacted).toBe(`log: ${encoded('[secret: QUOTED_KEY]')} end`);
  });

  it('matches the JSON-escaped forms of a short value only as a whole word', () => {
    const redactor = new SecretRedactor();
    redactor.remember('SHORT_QUOTED', 'ab"cd"');

    const redacted = [redactor.redact('xab\\"cd\\"y'), redactor.redact('x ab\\"cd\\" y')];

    expect(redacted).toEqual(['xab\\"cd\\"y', 'x [secret: SHORT_QUOTED] y']);
  });

  it('leaves a token lead without its body as it is', () => {
    const prose = 'a ghp_ prefix in prose, a Bearer token, sk-ant- alone';

    const redacted = new SecretRedactor().redact(prose);

    expect(redacted).toBe(prose);
  });

  it('finds where a secret that the text has not finished yet may begin', () => {
    const redactor = rememberingRedactor();
    const texts = [
      'key vault-key-va',
      'send it to gh',
      `token ghp_${'A1'.repeat(5)}`,
      'header Bearer ',
      'header Bearer abc',
      '-----BEGIN OPENSSH PRIV',
      'plain words, all done. ',
    ];

    const tails = texts.map((text) => text.slice(redactor.openSecretStart(text)));

    expect(tails).toEqual(['vault-key-va', 'gh', `ghp_${'A1'.repeat(5)}`, 'Bearer ', 'Bearer abc', '-----BEGIN OPENSSH PRIV', '']);
  });
});
