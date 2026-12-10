import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { SecretRedactor } from '#lib/secret-redaction';
import { ActorProcesses, LaunchLog } from '#adapters/coding-agent';
import { LineChannel } from '#bridges/terminal-view';
import type { DeskLines, DeskOutcome } from '#processes/spec-flow/operators';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { localRunControl } from '#command-line/start-up';
import { fakeFlowRecord } from './flow-record.fixture.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

class TakingDesk implements DeskLines {
  readonly taken: string[] = [];

  async take(line: string): Promise<DeskOutcome> {
    this.taken.push(line);
    return 'answered';
  }

  interrupt(): boolean {
    return false;
  }

  stop(): void {}
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('desk prompt answers', () => {
  it('desk prompt answers: a discovery answer typed in the dialog never reaches the desk', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'spec-run-desk-prompt-'));
    const record = fakeFlowRecord('ZZ-7');
    folders.push(folder, record.folder.folder);
    const input = new PassThrough();
    const terminal = new LineChannel(input, new PassThrough(), new SecretRedactor());
    const control = localRunControl(
      {
        record,
        store: memoryRunStore(),
        terminal,
        processes: new ActorProcesses(),
        launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
        env: {},
        claudePath: '',
        actorServer: () => ({}) as McpServerConfig,
        permissionMinutes: 10,
        stallMinutes: 15,
        today: () => '2026-12-10',
        ...standInRunDeps(folder),
      },
      freshSnapshot('ZZ-7', false),
    );
    const desk = new TakingDesk();
    control.seatDesk(desk);

    const asked = control.promptQueue.askQuestions({ owner: 'analyst', sessionId: 's-1' }, [{ id: 'D1', text: 'Who reads the board?', options: [], recommended: '' }]);
    input.write('the owner and the team lead\n');
    const answer = await asked;
    input.write('what does the analyst do now?\n');
    await until(() => desk.taken.length === 1);
    terminal.close();

    expect({ answer, taken: desk.taken }).toEqual({
      answer: { kind: 'answered', answers: [{ id: 'D1', key: 'other', words: 'the owner and the team lead' }] },
      taken: ['what does the analyst do now?'],
    });
  });
});
