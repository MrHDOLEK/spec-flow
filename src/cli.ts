import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  commandHelp,
  type CommandShape,
  errorPage,
  HELP_OPTION,
  helpCommand,
  isParseError,
  scannedArguments,
  type Screen,
  screenOf,
  subcommandNamed,
  subcommandsOf,
  toolHelp,
  type ToolShape,
  unknownOptionError,
  VERSION_OPTION,
} from '#lib/command-help';
import { nearestName } from '#lib/similar-names';
import { allCommands, type CliCommand, type CliDeps, COMMAND_GROUPS, commandNamed, TOOL_NAME, UsageError } from '#command-line/commands';
import { EXIT, printsWhole, screenLines } from '#command-line/views';
import type { Mastra } from '@mastra/core';
import type { ClaimObjects, ProcessWiring } from '#command-line/start-up';
import type { HumanChannel } from '#engine/api';
import type { CollectorExporter, SpanMeter } from '#bridges/trace-export';
import { errorText } from '#lib/error-text';
import { installPath } from '#lib/install-root';

export { EXIT } from '#command-line/views';
export type { CliCommand, CliDeps } from '#command-line/commands';

const TOOL: ToolShape = {
  name: TOOL_NAME,
  headline: "runs the spec flow's actors on a spec, each actor in its own Claude Agent SDK session.",
  groups: COMMAND_GROUPS,
};
const HELP_WORD = 'help';
const HELP_FLAGS: ReadonlySet<string> = new Set([`--${HELP_OPTION.name}`, `-${HELP_OPTION.short}`]);
const VERSION_FLAG = `--${VERSION_OPTION.name}`;
const TOP_WORDS = [HELP_WORD, ...HELP_FLAGS, VERSION_FLAG];
const PACKAGE_FILE = installPath('package.json');

export type Screens = { out: Screen; err: Screen };

function processScreens(env: CliDeps['env']): Screens {
  return { out: screenOf(process.stdout, env), err: screenOf(process.stderr, env) };
}

type TextStream = { isTTY?: boolean | undefined; columns?: number | undefined; write(text: string): boolean };

const SCREEN_ROW_END = '\n';

function screenFitted(stream: TextStream, env: CliDeps['env'], wraps: boolean): (line: string) => string {
  return (line) => (wraps && stream.isTTY === true ? screenLines(line, screenOf(stream, env).width).join(SCREEN_ROW_END) : line);
}

function versionLines(): string[] {
  const { version } = JSON.parse(readFileSync(PACKAGE_FILE, 'utf8')) as { version?: unknown };
  return [`${TOOL_NAME} ${String(version)}`, `node ${process.version}`];
}

function usageProblem(error: unknown): UsageError | undefined {
  if (error instanceof UsageError) return error;
  return isParseError(error) ? new UsageError(error.message) : undefined;
}

class CommandLine {
  readonly #deps: CliDeps;
  readonly #screens: Screens;
  #path: string[] = [];

  constructor(deps: CliDeps, screens: Screens) {
    this.#deps = deps;
    this.#screens = screens;
  }

  async run(argv: string[]): Promise<number> {
    try {
      return await this.#dispatch(argv);
    } catch (error) {
      const problem = usageProblem(error);
      if (!problem) {
        this.#deps.warn(`${TOOL_NAME}: ${errorText(error)}`);
        return EXIT.failed;
      }
      this.#deps.warn(errorPage(problem, helpCommand(TOOL_NAME, this.#path), this.#screens.err));
      return EXIT.usage;
    }
  }

  async #dispatch(argv: string[]): Promise<number> {
    const [first, ...rest] = argv;
    if (first === undefined || HELP_FLAGS.has(first)) return this.#toolHelp();
    if (first === HELP_WORD) return this.#help(rest);
    if (first === VERSION_FLAG) return this.#version();
    if (first.startsWith('-')) throw new UsageError(`unknown option ${first}`, nearestName(first, TOP_WORDS));
    const command = await this.#command(first);
    const scan = scannedArguments(command.spec, rest);
    const sub = subcommandsOf(command.spec).length > 0 ? this.#subcommand(command.spec, scan.positionals[0]) : undefined;
    if (scan.helpAsked) return this.#commandHelp(command.spec, sub);
    const unknown = unknownOptionError(command.spec, rest);
    if (unknown) throw unknown;
    return command.run(rest, this.#deps);
  }

  async #command(name: string): Promise<CliCommand> {
    const command = await commandNamed(name);
    if (!command) {
      const names = (await allCommands()).map((known) => known.spec.name);
      throw new UsageError(`unknown command ${name}`, nearestName(name, [...names, HELP_WORD]));
    }
    this.#path = [name];
    return command;
  }

  #subcommand(spec: CommandShape, name: string | undefined): CommandShape | undefined {
    if (name === undefined) return undefined;
    const sub = subcommandNamed(spec, name);
    if (!sub) throw new UsageError(`unknown command ${name} for ${spec.name}`, nearestName(name, subcommandsOf(spec).map((known) => known.name)));
    this.#path = [spec.name, name];
    return sub;
  }

  async #help(words: string[]): Promise<number> {
    const [name, subName, ...extra] = words;
    if (name === undefined) return this.#toolHelp();
    if (extra.length > 0) throw new UsageError(`${HELP_WORD} takes a command and one of its commands at most`);
    const command = await this.#command(name);
    return this.#commandHelp(command.spec, this.#subcommand(command.spec, subName));
  }

  async #toolHelp(): Promise<number> {
    const commands = (await allCommands()).map((command) => command.spec);
    this.#deps.print(toolHelp(TOOL, commands, this.#screens.out));
    return EXIT.done;
  }

  #commandHelp(spec: CommandShape, sub: CommandShape | undefined): number {
    this.#deps.print(commandHelp(TOOL_NAME, sub ? [spec, sub] : [spec], this.#screens.out));
    return EXIT.done;
  }

  #version(): number {
    for (const line of versionLines()) this.#deps.print(line);
    return EXIT.done;
  }
}

export async function main(argv: string[], deps: CliDeps, screens: Screens = processScreens(deps.env)): Promise<number> {
  return new CommandLine(deps, screens).run(argv);
}

type ProcessDeps = { deps: CliDeps; shutdown(): Promise<void>; hangingUp(): boolean };

const SPEC_RUN_COMMANDS: ReadonlySet<string | undefined> = new Set(['new', 'start', 'resume']);

async function processDeps(argv: readonly string[]): Promise<ProcessDeps> {
  const { ANSWERED_RUN_TEXTS, noColorOf, ownerLines, processFlowParts, processHangupWiring, repositoryPath, RunPrinters, runTerminal, StaleLines, StderrRoute, VIEW_STAGE, wiringAdapters } = await import('#command-line/start-up');
  const [command] = argv;
  const wraps = !printsWhole(argv);
  const printed = screenFitted(process.stdout, process.env, wraps);
  const route = new StderrRoute(process.stderr, screenFitted(process.stderr, process.env, wraps));
  const printers = new RunPrinters();
  const warn = (line: string) => route.own(line);
  const { SecretRedactor } = await import('#lib/secret-redaction');
  const { SpanMeter } = await import('#bridges/trace-export');
  const { SPEC_TRACE_KEY } = await import('#processes/spec-flow/values');
  const { processObjects } = await import('#command-line/start-up');
  const objects = processObjects();
  const stale = new StaleLines(warn);
  const redactor = new SecretRedactor();
  const meter = new SpanMeter(SPEC_TRACE_KEY);
  const adapters = await wiringAdapters();
  const flow = await processFlowParts(process.env, { stale, redactor }, adapters);
  const runsSpec = SPEC_RUN_COMMANDS.has(command);
  let mastra: Mastra | undefined;
  let collector: CollectorExporter | undefined;
  let lines: HumanChannel | undefined;
  const runView = runsSpec ? await runTerminal(redactor, { ...ANSWERED_RUN_TEXTS, noColor: noColorOf(process.env), route, logged: (line) => printers.loggedInEach(VIEW_STAGE, line) }) : undefined;
  const hangup = await processHangupWiring(
    {
      objects,
      parts: flow,
      stale,
      redactor,
      meter: meter.record,
      adapters,
      printers,
      ...(runView ? { terminal: runView } : {}),
    },
    { mastra: () => mastra, collector: () => collector, exit: (code) => process.exit(code) },
  );
  const { wiring } = hangup;
  const runs = () => (runsSpec ? wiring() : hangup.stored());
  const print = (line: string) => route.printed(line, (shown) => process.stdout.write(`${printed(shown)}\n`));
  const ownerTerminal = async (): Promise<HumanChannel> => {
    if (runView) return runView;
    lines ??= await ownerLines(redactor);
    return lines;
  };
  const deps: CliDeps = {
    store: () => runs().store,
    claims: () => runs().claims,
    flow,
    env: process.env,
    cwd: process.cwd(),
    print,
    warn,
    route,
    redactor,
    ownerTerminal,
    serveSession: async () => {
      const { serveAgentTools } = await import('#command-line/start-up');
      return serveAgentTools({ objects, warn });
    },
    installMachine: (options) => installedMachine(options, print, objects),
    runProcess: async (name, subject) => {
      const { runProcess } = await import('#command-line/start-up');
      return runProcess(name, subject, { objects, redactor, env: process.env, print });
    },
    runSpec: async (request) => {
      const { checkInstalledCli } = await import('#adapters/coding-agent');
      const verdict = await checkInstalledCli(wiring().claudePath);
      if (verdict.kind === 'refused') return { status: 'refused', message: verdict.message };
      if (verdict.kind === 'warning') warn(verdict.message);
      const { workflowResult, useHost } = await import('#bridges/workflow-host');
      const { localRunHost } = await import('#command-line/start-up');
      useHost(async () => localRunHost(wiring()));
      if (!mastra) ({ mastra, collector } = await runMastra(wiring(), meter));
      try {
        return await workflowResult(mastra, request, repositoryPath(process.env));
      } finally {
        wiring().terminal.close();
      }
    },
  };
  const shutdown = async () => {
    hangup.closeTerminal();
    runView?.close();
    lines?.close();
    if (!mastra) return;
    const { pruneStore, shutdownWithin } = await import('#bridges/workflow-host');
    await pruneStore(mastra);
    await shutdownWithin(mastra);
  };
  return { deps, shutdown, hangingUp: hangup.hangingUp };
}

async function installedMachine(options: { check: boolean }, print: (line: string) => void, objects: ClaimObjects): Promise<boolean> {
  const { homeOf, leftoverProcesses } = await import('#command-line/start-up');
  const { processMachineContext } = await import('./machine-setup/machine-context.ts');
  const { installMachine } = await import('./machine-setup/machine-setup.ts');
  const home = homeOf(process.env);
  const installed = await installMachine(processMachineContext(process.env, print, home), options);
  const leftoversClear = await leftoverProcesses({ home, env: process.env, check: options.check, objects, print });
  return installed && leftoversClear;
}

async function runMastra(wiring: ProcessWiring, meter: SpanMeter): Promise<{ mastra: Mastra; collector: CollectorExporter | undefined }> {
  const { hostMastra } = await import('#bridges/workflow-host');
  const { homeOf, specRunWorkflows } = await import('#command-line/start-up');
  const { observabilityFileBeside } = await import('#engine/api');
  const { workflowCollector } = await import('#bridges/trace-export');
  const { collectedWorkflow } = await import('#bridges/workflow-host');
  const { configuredSecretSource } = await import('#adapters/secret-store');
  const secrets = configuredSecretSource({ env: process.env, home: homeOf(process.env), kind: wiring.configuration.secrets.source });
  const collector = await workflowCollector(wiring.configuration.telemetry, wiring.redactor, secrets, collectedWorkflow);
  const mastra = hostMastra(wiring.storeUrl, await specRunWorkflows(), {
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
  const { deps, shutdown, hangingUp } = await processDeps(process.argv.slice(2));
  const code = await main(process.argv.slice(2), deps);
  await endProcess(code, { hangingUp, shutdown, exit: (exitCode) => process.exit(exitCode) });
}
