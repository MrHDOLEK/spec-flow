import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type CliCommand, type CliDeps, EXIT, isCliCommand, UsageError } from './cli/cli-command.ts';
import type { Mastra } from '@mastra/core';
import type { ProcessWiring } from './mastra/run-wiring.ts';
import type { CollectorExporter } from './run-telemetry/collector-export.ts';
import type { SpanMeter } from './run-telemetry/span-meter.ts';
import { errorText } from './error-text/error-text.ts';

export { EXIT } from './cli/cli-command.ts';
export type { CliCommand, CliDeps } from './cli/cli-command.ts';

const COMMAND_FOLDER = join(import.meta.dirname, 'cli');
const COMMAND_NAME = /^[a-z][a-z-]*$/;
const COMMAND_FILE = /^([a-z][a-z-]*)\.ts$/;

async function commandNamed(name: string): Promise<CliCommand | undefined> {
  if (!COMMAND_NAME.test(name)) return undefined;
  const path = join(COMMAND_FOLDER, `${name}.ts`);
  if (!existsSync(path)) return undefined;
  const loaded: { command?: unknown } = await import(pathToFileURL(path).href);
  return isCliCommand(loaded.command) ? loaded.command : undefined;
}

export async function usage(): Promise<string> {
  const names = readdirSync(COMMAND_FOLDER)
    .map((file) => COMMAND_FILE.exec(file)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
  const lines: string[] = [];
  for (const name of names) lines.push(...((await commandNamed(name))?.usage ?? []));
  return ['usage: spec-run <command>', ...lines.map((line) => `  ${line}`)].join('\n');
}

async function dispatch(argv: string[], deps: CliDeps): Promise<number> {
  const [name, ...rest] = argv;
  const command = name === undefined ? undefined : await commandNamed(name);
  if (!command) throw new UsageError(name ? `unknown command: ${name}` : 'no command');
  return command.run(rest, deps);
}

export async function main(argv: string[], deps: CliDeps): Promise<number> {
  try {
    return await dispatch(argv, deps);
  } catch (error) {
    if (error instanceof UsageError || (error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'))) {
      deps.warn(error.message);
      deps.warn(await usage());
      return EXIT.usage;
    }
    deps.warn(`spec-run: ${errorText(error)}`);
    return EXIT.failed;
  }
}

type ProcessDeps = { deps: CliDeps; shutdown(): Promise<void>; hangingUp(): boolean };

const RUN_VIEW_COMMANDS: ReadonlySet<string | undefined> = new Set(['start', 'resume']);

async function processDeps(command: string | undefined): Promise<ProcessDeps> {
  const { processFlowParts, processHangupWiring, repositoryPath, runTerminal, StaleLines } = await import('./mastra/run-wiring.ts');
  const { SecretRedactor } = await import('./secret-redaction/secret-redaction.ts');
  const { SpanMeter } = await import('./run-telemetry/span-meter.ts');
  const stale = new StaleLines();
  const redactor = new SecretRedactor();
  const meter = new SpanMeter();
  const flow = processFlowParts(process.env, { stale, redactor });
  const viewed = RUN_VIEW_COMMANDS.has(command);
  let mastra: Mastra | undefined;
  let collector: CollectorExporter | undefined;
  const hangup = processHangupWiring(
    { parts: flow, stale, redactor, meter: meter.record, ...(viewed ? { terminal: runTerminal(redactor) } : {}) },
    { mastra: () => mastra, collector: () => collector, exit: (code) => process.exit(code) },
  );
  const { wiring } = hangup;
  const deps: CliDeps = {
    store: () => wiring().store,
    flow,
    env: process.env,
    cwd: process.cwd(),
    print: (line) => process.stdout.write(`${line}\n`),
    warn: (line) => process.stderr.write(`${line}\n`),
    serveSession: async () => {
      const { serveSessionOverStdio } = await import('./session-server/session-process.ts');
      return serveSessionOverStdio({ warn: (line) => process.stderr.write(`${line}\n`) });
    },
    runSpec: async (request) => {
      const { checkInstalledCli } = await import('./actor-launch/cli-version.ts');
      const verdict = await checkInstalledCli(wiring().claudePath);
      if (verdict.kind === 'refused') return { status: 'refused', message: verdict.message };
      if (verdict.kind === 'warning') process.stderr.write(`${verdict.message}\n`);
      const { runSpecWorkflow, useRunWiring } = await import('./mastra/workflows/spec-run.ts');
      useRunWiring(async () => wiring());
      if (!mastra) ({ mastra, collector } = await runMastra(wiring(), meter));
      try {
        return await runSpecWorkflow(mastra, request, repositoryPath(process.env));
      } finally {
        wiring().terminal.close();
      }
    },
  };
  const shutdown = async () => {
    hangup.closeTerminal();
    if (!mastra) return;
    const { pruneStore, shutdownWithin } = await import('./mastra/spec-run-mastra.ts');
    await pruneStore(mastra);
    await shutdownWithin(mastra);
  };
  return { deps, shutdown, hangingUp: hangup.hangingUp };
}

async function runMastra(wiring: ProcessWiring, meter: SpanMeter): Promise<{ mastra: Mastra; collector: CollectorExporter | undefined }> {
  const { observabilityFileBeside, specRunMastra } = await import('./mastra/spec-run-mastra.ts');
  const { runCollector } = await import('./mastra/run-collector.ts');
  const { configuredSecretSource } = await import('./secret-source/configured-secrets.ts');
  const secrets = configuredSecretSource({ env: process.env, cwd: process.cwd() });
  const collector = await runCollector(wiring.configuration.telemetry, wiring.redactor, secrets);
  const mastra = specRunMastra(wiring.storeUrl, undefined, {
    secretNames: wiring.secretNames,
    redactor: wiring.redactor,
    meter,
    observabilityFile: observabilityFileBeside(wiring.storeUrl),
    ...(collector ? { collector } : {}),
  });
  return { mastra, collector };
}

function calledDirectly(): boolean {
  const script = process.argv[1];
  return script !== undefined && realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
}

export type ProcessEnd = { hangingUp(): boolean; shutdown(): Promise<void>; exit(code: number): void };

export async function endProcess(code: number, end: ProcessEnd): Promise<void> {
  if (end.hangingUp()) return;
  await end.shutdown();
  end.exit(code);
}

if (calledDirectly()) {
  const { deps, shutdown, hangingUp } = await processDeps(process.argv[2]);
  const code = await main(process.argv.slice(2), deps);
  await endProcess(code, { hangingUp, shutdown, exit: (exitCode) => process.exit(exitCode) });
}
