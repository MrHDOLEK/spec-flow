import { type ParsedArguments, parsedArguments, type OptionShape } from '../../lib/command-help/index.ts';
import type { EngineResult } from '../../core/process-engine/api/index.ts';
import { INTERRUPTED, type RunRequest } from '../../processes/spec-flow/api/index.ts';
import { ARCHIVE_FACT, archivePlaceRefusal, isSpecId, SPEC_KIT } from '../../processes/spec-flow/api/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';

const POLICY_NAMES = specFlow.answers.map((policy) => policy.name);
const POLICY_LIST = `${POLICY_NAMES.slice(0, -1).join(', ')} or ${POLICY_NAMES.at(-1) ?? ''}`;

export const AUTO_OPTIONS: readonly OptionShape[] = [
  { name: 'auto', type: 'boolean', description: 'Let the agents settle the questions in this run. Some kinds of question still wait for you.' },
  { name: 'noauto', type: 'boolean', description: 'Ask you every question in this run. Without --auto or --noauto, the run keeps the auto of the spec.' },
  {
    name: 'autonomy',
    type: 'string',
    value: 'name',
    description: `Choose the answer policy by name: ${POLICY_LIST}. It excludes --auto and --noauto.`,
  },
];

const ARCHIVE_OPTIONS: readonly OptionShape[] = [
  { name: 'archive', type: 'boolean', description: 'At the close, copy the Spec Kit files into the knowledge place, without asking.' },
  { name: 'archive-to', type: 'string', value: 'place', description: 'As --archive, into another folder, named from the top of the notes.' },
  { name: 'noarchive', type: 'boolean', description: 'At the close, skip the Spec Kit archive, without asking.' },
];

function archiveAnswers(parsed: ParsedArguments): Pick<RunRequest, 'answers'> {
  const archive = parsed.flag('archive');
  const archiveTo = parsed.text('archive-to');
  const noarchive = parsed.flag('noarchive');
  if (noarchive && (archive || archiveTo !== undefined)) throw new UsageError('--noarchive excludes --archive and --archive-to');
  if (noarchive) return { answers: { [ARCHIVE_FACT.chosen]: false } };
  if (!archive && archiveTo === undefined) return {};
  const refusal = archiveTo === undefined ? undefined : archivePlaceRefusal(archiveTo);
  if (refusal !== undefined) throw new UsageError(refusal);
  return { answers: { [ARCHIVE_FACT.chosen]: true, [ARCHIVE_FACT.place]: archiveTo ?? SPEC_KIT.archivePlace } };
}

export const SPEC_ID_ARGUMENT = { name: 'ID', description: 'The spec ID, such as AG-9.', required: true } as const;

export type AutoChoice = Pick<RunRequest, 'auto' | 'autonomy'>;

export function autoChoice(parsed: ParsedArguments): AutoChoice {
  const auto = parsed.flag('auto');
  const noauto = parsed.flag('noauto');
  const autonomy = parsed.text('autonomy');
  if (auto && noauto) throw new UsageError('--auto and --noauto exclude each other');
  if (autonomy !== undefined && (auto || noauto)) throw new UsageError('--autonomy excludes --auto and --noauto');
  if (auto) return { auto: true };
  if (noauto) return { auto: false };
  return autonomy === undefined ? {} : { autonomy };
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

async function specKnown(specId: string, deps: CliDeps): Promise<boolean> {
  if (!isSpecId(specId)) return false;
  if (await deps.store().latest(specId)) return true;
  return deps.flow.specKnown(specId);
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
  headline: 'Run a spec from its next actor until a suspend or the end.',
  description:
    'Runs each actor in turn, from the next one, until a suspend or the end. When the run suspends, it names the stop and exits with code 3. Then you do what the stop asks and run resume.',
  arguments: [SPEC_ID_ARGUMENT],
  options: [
    ...AUTO_OPTIONS,
    ...ARCHIVE_OPTIONS,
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
  const choice = { ...autoChoice(parsed), ...archiveAnswers(parsed) };
  const server = parsed.text('server');
  if (server === undefined) return runSpecCommand({ specId, kind: 'start', ...choice, acceptLines: false }, deps);
  formedId(specId, 'start');
  const { attachTo } = await import('./attach.ts');
  return attachTo({ specId, url: server, start: { subject: specId, kind: 'start', ...choice } }, deps);
}

export const command: CliCommand = { spec, run: start };
