import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mastra } from '@mastra/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { otlpReceiver } from '../bridges/trace-export/otlp-receiver.fixture.ts';

const NAMES = ['HOME', 'PATH', 'SPEC_FLOW_ROOT', 'SPEC_VAULT_KEY'] as const;
const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
const cleanups: Array<() => Promise<void> | void> = [];
const STAND_IN_STUDIO_TOKEN = 'stand-in-studio-token';

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  for (const name of NAMES) {
    const value = saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function studioEntry(config?: string): Promise<{ mastra: Mastra; calls: () => string }> {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-studio-entry-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  if (config !== undefined) {
    mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), config);
  }
  const bin = join(home, 'bin');
  const calls = join(home, 'op.calls');
  mkdirSync(bin);
  mkdirSync(join(home, 'specs'));
  writeFileSync(join(bin, 'op'), `#!/bin/bash\necho "$*" >> '${calls}'\ncase "$*" in *SPEC_RUN_STUDIO_TOKEN) echo ${STAND_IN_STUDIO_TOKEN}; exit 0;; esac\necho "[ERROR] stand-in has no item" >&2\nexit 1\n`);
  chmodSync(join(bin, 'op'), 0o755);
  process.env.HOME = home;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  process.env.SPEC_FLOW_ROOT = join(home, 'specs');
  delete process.env.SPEC_VAULT_KEY;
  vi.resetModules();
  const { mastra } = await import('./index.ts');
  cleanups.push(() => mastra.shutdown());
  return { mastra, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '') };
}

describe('studio entry', { timeout: PROCESS_TEST_MS }, () => {
  it("secrets: Studio's run asks the configured secret source for the vault key", async () => {
    const { mastra, calls } = await studioEntry();
    const run = await mastra.getWorkflow('specRun').createRun();
    const result = await run.start({ inputData: { specId: 'ZZ-1', kind: 'start' } });
    expect(result.status).toBe('failed');
    expect(calls()).toContain('read op://Homelab/spec-run-studio/SPEC_RUN_STUDIO_TOKEN');
    expect(calls()).toContain('read op://Homelab/obsidian-cli-rest-mcp/SPEC_VAULT_KEY');
  });

  it("redaction: Studio's spans hold no value of the Studio token", async () => {
    const { mastra } = await studioEntry();
    const run = await mastra.getWorkflow('specRun').createRun();
    await run.start({ inputData: { specId: 'ZZ-1', kind: 'start', note: `the token ${STAND_IN_STUDIO_TOKEN}` } });
    await mastra.observability.getDefaultInstance()?.flush();
    const store = await mastra.getStorage()?.getStore('observability');
    const roots = (await store?.listTraces({}))?.spans ?? [];
    const traces = await Promise.all(roots.map(async (root) => JSON.stringify(await store?.getTrace({ traceId: root.traceId }))));
    expect(traces.join('\n')).toContain('[secret: SPEC_RUN_STUDIO_TOKEN]');
    expect(traces.join('\n')).not.toContain(STAND_IN_STUDIO_TOKEN);
  });

  it("telemetry: Studio's run wiring gets the record of Studio's span meter", async () => {
    const meters: unknown[] = [];
    const built: Array<{ record: unknown }> = [];
    vi.doMock('../bridges/trace-export/index.ts', async (importOriginal) => {
      const real = await importOriginal<typeof import('../bridges/trace-export/index.ts')>();
      class BuiltMeter extends real.SpanMeter {
        constructor(subjectKey: string) {
          super(subjectKey);
          built.push(this);
        }
      }
      return { ...real, SpanMeter: BuiltMeter };
    });
    vi.doMock('./studio-wiring.ts', async (importOriginal) => {
      const real = await importOriginal<typeof import('./studio-wiring.ts')>();
      return {
        studioWiring: (...args: Parameters<typeof real.studioWiring>) => {
          meters.push(args[2]);
          return real.studioWiring(...args);
        },
      };
    });
    cleanups.push(() => {
      vi.doUnmock('./studio-wiring.ts');
      vi.doUnmock('../bridges/trace-export/index.ts');
    });
    await studioEntry();
    expect(built).toHaveLength(1);
    expect(meters).toHaveLength(1);
    expect(meters[0]).toBe(built[0]?.record);
  });

  it("telemetry: Studio's collector gets the heartbeat", async () => {
    const collector = await otlpReceiver();
    cleanups.push(() => collector.close());
    const { mastra } = await studioEntry(`telemetry:\n  heartbeatSeconds: 30\n  otlp:\n    endpoint: ${collector.endpoint}\n    protocol: http/json\n`);
    await mastra.shutdown();
    expect(collector.received.map((request) => request.body).join('\n')).toContain('heartbeat');
  });
});
