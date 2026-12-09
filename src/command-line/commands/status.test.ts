import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, type CliDeps } from './cli-command.ts';
import { command as statusCommand } from './status.ts';
import type { ProgressEvent } from '../../core/process-engine/values/index.ts';
import { contextWhat } from '../../core/process-engine/values/index.ts';
import { lastProgressLine, ProgressPrinter, progressLogPath } from '../../adapters/progress-log-file/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { memoryRunStore } from '../../processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';

const folders: string[] = [];

function scratchHome(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-progress-'));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const AT = new Date(2026, 11, 5, 14, 2, 7);

function event(what: string, extra: Partial<ProgressEvent> = {}): ProgressEvent {
  return { at: AT, subject: 'ZZ-4', stage: 'developer', step: 'work', what, ...extra };
}

describe('status', () => {
  it('cli: status shows the meter, the API-price estimate and the time since the last event of each actor and slice', async () => {
    const home = scratchHome();
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    const at = new Date(Date.now() - 65_000);
    printer.event(event('started: session s-1', { at, stage: 'analyst' }));
    printer.event(event('ended: cost $0.42', { at, stage: 'analyst' }));
    printer.event(event('started: session s-2', { at, lane: 'S12', step: 'slice' }));
    printer.event(event(contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }), { at, lane: 'S12', step: 'slice' }));
    const store = memoryRunStore();
    await store.save({ ...freshSnapshot('ZZ-4', false), actor: 'developer', step: 'slice' });
    const out: string[] = [];
    const deps = { store: () => store, claims: () => standInClaims(tmpdir()), env: { HOME: home }, print: (line: string) => out.push(line), warn: () => {} } as unknown as CliDeps;
    expect(await statusCommand.run(['ZZ-4'], deps)).toBe(EXIT.done);
    expect(out.slice(2).join('\n')).toMatch(
      /^ {2}analyst work · context unknown · API-price estimate \$0\.42 · idle 1m [56]s\n {2}developer\/S12 slice · context 120k of 500k · API-price estimate unknown · idle 1m [56]s$/,
    );
  });

  it('progress: spec-run status names the last progress line of the run', async () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    expect(lastProgressLine(path)).toBeUndefined();
    const printer = new ProgressPrinter({ logPath: path, print: () => {}, redactor: new SecretRedactor() });
    printer.event(event('one'));
    printer.event(event('two'));
    expect(lastProgressLine(path)).toBe('2026-12-05 14:02:07 developer work: two');
    const store = memoryRunStore();
    const snapshot = { ...freshSnapshot('ZZ-4', false), actor: 'developer', step: 'work' };
    await store.save(snapshot);
    const out: string[] = [];
    const deps = { store: () => store, claims: () => standInClaims(tmpdir()), env: { HOME: home }, print: (line: string) => out.push(line), warn: () => {} } as unknown as CliDeps;
    expect(await statusCommand.run(['ZZ-4'], deps)).toBe(EXIT.done);
    expect(out[1]).toBe('  last: 2026-12-05 14:02:07 developer work: two');
    const without: string[] = [];
    await statusCommand.run(['ZZ-4'], { ...deps, env: {}, print: (line: string) => without.push(line) } as CliDeps);
    expect(without).toHaveLength(1);
  });
});
