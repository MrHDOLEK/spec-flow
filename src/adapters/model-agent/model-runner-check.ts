import { join } from 'node:path';
import type { RunnerCheck, RunnerVerdict } from '../../core/process-engine/io/index.ts';
import type { TextFiles } from '../../lib/text-files/index.ts';
import { compareVersions, parseVersion, type Version } from '../../lib/version-order/index.ts';

const MODEL_PACKAGE = '@mastra/core';

type Manifest = { version?: unknown; dependencies?: Record<string, unknown> };

const OK: RunnerVerdict = { kind: 'ok' };

function manifestOf(text: string | undefined): Manifest {
  if (text === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Manifest) : {};
  } catch {
    return {};
  }
}

function versionOf(value: unknown): Version | undefined {
  return typeof value === 'string' ? parseVersion(value) : undefined;
}

function printed(version: Version): string {
  return `${version.major}.${version.minor}.${version.patch}`;
}

export class ModelRunnerCheck implements RunnerCheck {
  readonly #files: TextFiles;
  readonly #root: string;

  constructor(files: TextFiles, root: string) {
    this.#files = files;
    this.#root = root;
  }

  async check(): Promise<RunnerVerdict> {
    const pinned = versionOf(manifestOf(this.#files.read(join(this.#root, 'package.json'))).dependencies?.[MODEL_PACKAGE]);
    if (pinned === undefined) return { kind: 'refused', message: `refused: package.json in ${this.#root} pins no version of ${MODEL_PACKAGE}` };
    const installed = versionOf(manifestOf(this.#files.read(join(this.#root, 'node_modules', MODEL_PACKAGE, 'package.json'))).version);
    const wanted = `the version package.json pins, ${printed(pinned)}`;
    if (installed === undefined) return { kind: 'refused', message: `refused: ${MODEL_PACKAGE} is not installed, the model runner needs ${wanted}. Run npm ci.` };
    const difference = compareVersions(installed, pinned);
    if (difference === undefined) return OK;
    if (!difference.newer) return { kind: 'refused', message: `refused: ${MODEL_PACKAGE} ${printed(installed)} is older than ${wanted}. Run npm ci.` };
    return { kind: 'warning', message: `warning: ${MODEL_PACKAGE} ${printed(installed)} is newer than ${wanted}` };
  }
}
