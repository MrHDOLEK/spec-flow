import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { stopHolding } from '#lib/spawned-programs/matching-programs.fixture.ts';

export type HostStandIn = {
  folder: string;
  path: string;
  calls(): string[];
  environment(name: string): string[];
  ready(name: string): boolean;
  stop(): Promise<void>;
};

export function hostStandIn(names: string[] = ['rex', 'hc'], exitCode = 0, body = '', trap = ''): HostStandIn {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-hosts-'));
  const log = join(folder, 'calls.log');
  for (const name of names) {
    const script = join(folder, name);
    const lines = [
      '#!/bin/sh',
      trap,
      `: > "${join(folder, `${name}.ready`)}"`,
      `env > "${join(folder, `${name}.env`)}"`,
      `printf '%s' "${name}" >> "${log}"`,
      `for a in "$@"; do printf ' %s' "$a" >> "${log}"; done`,
      `printf '\\n' >> "${log}"`,
      body,
      `exit ${exitCode}`,
    ];
    writeFileSync(script, `${lines.join('\n')}\n`);
    chmodSync(script, 0o755);
  }
  const lines = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean) : []);
  const stand: HostStandIn = {
    folder,
    path: `${folder}:/usr/bin:/bin`,
    calls: () => lines(log),
    environment: (name) => lines(join(folder, `${name}.env`)),
    ready: (name) => existsSync(join(folder, `${name}.ready`)),
    stop: async () => {
      await stopHolding([folder]);
    },
  };
  onTestFinished(() => stand.stop());
  return stand;
}
