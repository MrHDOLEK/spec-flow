import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { Environment } from '#lib/child-environment';
import { SystemClock } from '#lib/clock';
import { VAULT_KEY_NAME } from '#processes/spec-flow/values';
import { ProgramTestCommand } from './index.ts';

const RUNNING = new AbortController().signal;

type NodeCommandChoice = { readonly environment?: Readonly<Environment>; readonly allowed?: readonly string[]; readonly deadlineMs?: number };

function nodeCommand(script: string, choice: NodeCommandChoice = {}): ProgramTestCommand {
  const { environment = process.env, allowed = ['PATH', 'HOME'], deadlineMs } = choice;
  return new ProgramTestCommand({ command: process.execPath, args: ['-e', script], environment, allowed, lastLines: 2 }, { clock: new SystemClock(), deadlineMs, graceMs: 200 });
}

describe('test-command adapter', () => {
  it('returns failed with the last lines of a red command, and passed for a green one', async () => {
    const red = nodeCommand("console.log('first line'); console.log('second line'); console.log('1 failed'); process.exitCode = 1");
    const green = nodeCommand("console.log('all passed')");

    const verdicts = [await red.verdict(tmpdir(), RUNNING), await green.verdict(tmpdir(), RUNNING)];

    expect(verdicts).toEqual([{ kind: 'failed', lastLines: ['second line', '1 failed', 'the test command exited with 1'] }, { kind: 'passed' }]);
  });

  it('stops a command that never exits at its deadline, and kills it when it ignores the stop', async () => {
    const endless = nodeCommand("process.on('SIGTERM', () => {}); console.log('still running'); setInterval(() => {}, 1000)", { deadlineMs: 1000 });

    const verdict = await endless.verdict(tmpdir(), RUNNING);

    expect(verdict).toEqual({ kind: 'failed', lastLines: ['still running', 'the test command ran past its time limit of 1000 ms and was stopped'] });
  });

  it('stops the command when the run aborts', async () => {
    const endless = nodeCommand("console.log('still running'); setInterval(() => {}, 1000)");
    const run = new AbortController();
    setTimeout(() => run.abort(), 500);

    const verdict = await endless.verdict(tmpdir(), run.signal);

    expect(verdict).toEqual({ kind: 'failed', lastLines: ['still running', 'the run stopped the test command'] });
  });

  it('passes only the allowed environment names, and never the vault key', async () => {
    const environment = { PATH: process.env.PATH, [VAULT_KEY_NAME]: 'vault value', OTHER: 'other value' };
    const shown = nodeCommand(`console.log(['${VAULT_KEY_NAME}', 'OTHER', 'PATH'].map((name) => name in process.env).join(' ')); process.exitCode = 1`, {
      environment,
      allowed: ['PATH', VAULT_KEY_NAME],
    });

    const verdict = await shown.verdict(tmpdir(), RUNNING);

    expect(verdict).toEqual({ kind: 'failed', lastLines: ['false false true', 'the test command exited with 1'] });
  });

  it('decodes a character whose bytes arrive in two writes', async () => {
    const split = nodeCommand('process.stdout.write(Buffer.from([0xc5])); setTimeout(() => { process.stdout.write(Buffer.from([0xbc, 0x0a])); process.exitCode = 1; }, 100)');

    const verdict = await split.verdict(tmpdir(), RUNNING);

    expect(verdict).toEqual({ kind: 'failed', lastLines: ['ż', 'the test command exited with 1'] });
  });
});
