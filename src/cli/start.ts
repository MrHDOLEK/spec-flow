import { type ParsedArguments, parsedArguments } from '../cli-help/argument-parser.ts';
import type { OptionSpec } from '../cli-help/command-spec.ts';
import { repoPlace } from '../flow-record/repo-place.ts';
import { specFileIn } from '../flow-record/spec-resolution.ts';
import { type EngineResult, INTERRUPTED } from '../mastra/workflows/run-engine.ts';
import type { RunRequest } from '../mastra/workflows/run-session.ts';
import { checkoutHolding, closedSpecOnBranch } from '../vault-flow/spec-location.ts';
import { isSpecId } from '../spec-id/spec-id-form.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

export const AUTO_OPTIONS: readonly OptionSpec[] = [
  { name: 'auto', type: 'boolean', description: 'Let the agents settle the questions in this run. Some kinds of question still wait for you.' },
  { name: 'noauto', type: 'boolean', description: 'Ask you every question in this run. Without --auto or --noauto, the run keeps the auto of the spec.' },
];

export const SPEC_ID_ARGUMENT = { name: 'ID', description: 'The spec ID, such as AG-9.', required: true } as const;

export function autoFlag(parsed: ParsedArguments): boolean | undefined {
  const auto = parsed.flag('auto');
  const noauto = parsed.flag('noauto');
  if (auto && noauto) throw new UsageError('--auto and --noauto exclude each other');
  if (auto) return true;
  if (noauto) return false;
  return undefined;
}

export function resultLines(specId: string, result: EngineResult): { lines: string[]; code: number } {
  switch (result.status) {
    case 'success':
      return { lines: [`${specId}: the run ended, the spec is closed`], code: EXIT.done };
    case 'continue':
      return { lines: [`${specId}: the run stopped between steps`], code: EXIT.failed };
    case 'suspended':
      return {
        lines: [
          `${specId}: suspended at ${result.stop}: ${result.detail}`,
          ...(result.message ? [result.message] : [`Run spec-run resume ${specId} when the owner's part is done.`]),
        ],
        code: EXIT.suspended,
      };
    case 'failed':
      return { lines: [result.reason === INTERRUPTED ? `${specId}: ${INTERRUPTED}` : `${specId}: the run failed: ${result.reason}`], code: EXIT.failed };
    case 'refused':
      return { lines: [result.message], code: EXIT.failed };
  }
}

export function noSpec(specId: string): string {
  return `${specId}: no spec with this ID`;
}

function specFileKnown(specId: string, deps: CliDeps): boolean {
  const place = repoPlace(deps.cwd, deps.env.SPEC_FLOW_ROOT);
  return specFileIn(place.specRoot, specId) !== undefined || checkoutHolding(place.repo, specId) !== undefined || closedSpecOnBranch(place, specId) !== undefined;
}

async function specKnown(specId: string, deps: CliDeps): Promise<boolean> {
  if (!isSpecId(specId)) return false;
  if (await deps.store().latest(specId)) return true;
  return specFileKnown(specId, deps);
}

export async function runSpecCommand(request: RunRequest, deps: CliDeps): Promise<number> {
  if (!(await specKnown(request.specId, deps))) {
    deps.warn(noSpec(request.specId));
    return EXIT.failed;
  }
  const { lines, code } = resultLines(request.specId, await deps.runSpec(request));
  for (const line of lines) (code === EXIT.done ? deps.print : deps.warn)(line);
  return code;
}

const spec: CliCommandSpec = {
  name: 'start',
  group: 'Run a spec',
  summary: 'Run a spec from its next actor until a suspend or the end.',
  description:
    'Runs each actor in turn, from the next one, until a suspend or the end. When the run suspends, it names the stop and exits with code 3. Then you do what the stop asks and run resume.',
  arguments: [SPEC_ID_ARGUMENT],
  options: [
    ...AUTO_OPTIONS,
    { name: 'server', type: 'string', value: 'url', description: 'Start the spec on a running serve at this URL, then follow it as attach does.' },
  ],
  examples: [
    { command: 'spec-run start AG-9', description: 'Run AG-9 in this terminal and ask you each question.' },
    { command: 'spec-run start AG-9 --auto', description: 'Run AG-9 and let the agents settle the questions.' },
    { command: 'spec-run start AG-9 --server http://127.0.0.1:4112', description: 'Start AG-9 on the run server and follow it.' },
  ],
};

async function start(args: string[], deps: CliDeps): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const specId = oneId(parsed.positionals, 'start');
  const auto = autoFlag(parsed);
  const server = parsed.text('server');
  if (server === undefined) return runSpecCommand({ specId, kind: 'start', auto, acceptLines: false }, deps);
  formedId(specId, 'start');
  const { attachTo } = await import('./attach.ts');
  return attachTo({ specId, url: server, start: { specId, kind: 'start', ...(auto === undefined ? {} : { auto }) } }, deps);
}

export const command: CliCommand = { spec, run: start };
