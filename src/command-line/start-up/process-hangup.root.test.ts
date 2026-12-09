import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mastra } from '@mastra/core';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { SystemClock } from '../../lib/clock/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { FIXED_SECRET_NAMES } from '../../adapters/secret-store/index.ts';
import { hostMastra } from '../../bridges/workflow-host/index.ts';
import { CollectorExporter } from '../../bridges/trace-export/index.ts';
import { lastEvents, otlpReceiver } from '../../bridges/trace-export/otlp-receiver.fixture.ts';
import type { HumanChannel } from '../../core/process-engine/io/index.ts';
import { PromptQueue } from '../../processes/spec-flow/operators/index.ts';
import { standInObjects } from '../../run-continuity/run-claims.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { endProcess } from '../../cli.ts';
import type { LocalOpenedRun as OpenedRun } from './local-run-wiring.ts';
import { processHangupWiring } from './process-wiring.root.ts';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const requestSchema = z.object({ specId: z.string(), note: z.string().optional() });
const resultSchema = z.object({ status: z.string(), stop: z.string().optional() });

function standInRun(work: () => Promise<void>, result: z.infer<typeof resultSchema>) {
  const step = createStep({
    id: 'owner-question',
    inputSchema: requestSchema,
    outputSchema: resultSchema,
    execute: async () => {
      await work();
      return result;
    },
  });
  return createWorkflow({ id: 'specRun', inputSchema: requestSchema, outputSchema: resultSchema }).then(step).commit();
}

function scratchMastra(specRun: ReturnType<typeof standInRun>, collector: CollectorExporter): Mastra {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-telemetry-'));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return hostMastra(`file:${join(folder, 'spec-run.db')}`, { specRun }, { secretNames: FIXED_SECRET_NAMES, collector, observabilityFile: join(folder, 'observability.duckdb') });
}

async function standInCollector() {
  const receiver = await otlpReceiver(true);
  cleanups.push(() => receiver.close());
  return receiver;
}

const waitingOwner: HumanChannel = {
  present: true,
  choose: () => new Promise(() => {}),
  allowOrDeny: () => new Promise(() => {}),
  close: () => {},
};

describe('process hang-up wiring', { timeout: PROCESS_TEST_MS }, () => {
  it("telemetry: a SIGTERM through the CLI's hangup wiring sends one last event, the hangup one, though the step ends first", async () => {
    const collector = await standInCollector();
    const exporter = new CollectorExporter({ endpoint: collector.endpoint, protocol: 'http/json' }, { redactor: new SecretRedactor(), hostWorkflowId: 'specRun' });
    let atStep: () => void = () => {};
    const stepRunning = new Promise<void>((resolve) => {
      atStep = resolve;
    });
    let release: () => void = () => {};
    const mastra = scratchMastra(
      standInRun(
        async () => {
          atStep();
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        },
        { status: 'failed' },
      ),
      exporter,
    );
    const run = await mastra.getWorkflow('specRun').createRun();
    const running = run.start({ inputData: { specId: 'ZZ-1' } }).catch(() => undefined);
    await stepRunning;
    const home = mkdtempSync(join(tmpdir(), 'spec-run-cli-hangup-'));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const opened = {
      control: {
        promptQueue: new PromptQueue({ clock: new SystemClock(), terminal: waitingOwner, permissionMinutes: 10 }),
        hangUpChildren: async () => {
          release();
          await running;
        },
        writeHeldSuspend: async () => {},
        writeHungUp: async () => {},
        clock: new SystemClock(),
      },
    } as unknown as OpenedRun;
    const before = process.listeners('SIGTERM');
    let exited: (code: number) => void = () => {};
    const exitCode = new Promise<number>((resolve) => {
      exited = resolve;
    });
    const hangup = await processHangupWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home, cwd: home, env: { HOME: home }, terminal: waitingOwner }, { mastra: () => mastra, collector: () => exporter, exit: (code) => exited(code) });
    const { hangingUp } = hangup;
    const hooks = hangup.wiring().onOpen?.(opened);
    cleanups.push(() => hooks?.detach());
    for (const listener of process.listeners('SIGTERM').filter((listener) => !before.includes(listener))) listener('SIGTERM');
    expect(await exitCode).toBe(1);
    expect(lastEvents(collector.received)).toEqual([{ name: 'run ended', status: 'interrupted' }]);
    expect(hangingUp()).toBe(true);
    const afterMain: string[] = [];
    await endProcess(0, { hangingUp, shutdown: async () => void afterMain.push('shutdown'), exit: (code) => void afterMain.push(`exit ${code}`) });
    expect(afterMain).toEqual([]);
  });
});
