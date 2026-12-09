import { describe, expect, it } from 'vitest';
import { commandHelp } from '#lib/command-help';
import type { EngineResult } from '#engine/api';
import { type CliDeps, EXIT, TOOL_NAME, UsageError } from './cli-command.ts';
import { command } from './run.ts';

const PLAIN = { width: 80, colour: false };

type Ran = { readonly name: string; readonly subject: string };

function standInDeps(result: EngineResult) {
  const ran: Ran[] = [];
  const out: string[] = [];
  const deps = {
    runProcess: async (name: string, subject: string) => {
      ran.push({ name, subject });
      return result;
    },
    print: (line: string) => out.push(line),
    warn: (line: string) => out.push(line),
  } as unknown as CliDeps;
  return { deps, ran, out };
}

describe('run', () => {
  it('run: runs one execution of the named process on the subject and prints its end', async () => {
    const { deps, ran, out } = standInDeps({ status: 'success' });

    const code = await command.run(['research', 'lock-free queues'], deps);

    expect({ code, ran, out }).toEqual({ code: EXIT.done, ran: [{ name: 'research', subject: 'lock-free queues' }], out: ['research lock-free queues: the execution ended'] });
  });

  it('run: a process outside the process table is a usage error that names the near process', async () => {
    const { deps } = standInDeps({ status: 'success' });

    const running = command.run(['reserch', 'lock-free queues'], deps);

    await expect(running).rejects.toThrow(UsageError);
    await expect(running).rejects.toMatchObject({ suggestion: 'research' });
  });

  it('run: the help lists research as a process, and not coding', () => {
    const help = commandHelp(TOOL_NAME, [command.spec], PLAIN);

    expect({ research: help.includes('[choices: research]'), coding: help.includes('coding') }).toEqual({ research: true, coding: false });
  });
});
