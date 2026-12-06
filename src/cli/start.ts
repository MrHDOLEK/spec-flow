import { parseArgs } from 'node:util';
import { repoPlace } from '../flow-record/repo-place.ts';
import { specFileIn } from '../flow-record/spec-resolution.ts';
import { type EngineResult, INTERRUPTED } from '../mastra/workflows/run-engine.ts';
import type { RunRequest } from '../mastra/workflows/run-session.ts';
import { checkoutHolding, closedSpecOnBranch } from '../vault-flow/spec-location.ts';
import { isSpecId } from '../spec-id/spec-id-form.ts';
import { type CliCommand, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

export function autoFlag(values: { auto?: boolean | undefined; noauto?: boolean | undefined }): boolean | undefined {
  if (values.auto && values.noauto) throw new UsageError('--auto and --noauto exclude each other');
  if (values.auto) return true;
  if (values.noauto) return false;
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

export async function runSpecCommand(kind: RunRequest['kind'], args: string[], deps: CliDeps): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { auto: { type: 'boolean' }, noauto: { type: 'boolean' }, 'accept-lines': { type: 'boolean' }, server: { type: 'string' } },
  });
  const specId = oneId(positionals, kind);
  if (kind === 'start' && values['accept-lines']) throw new UsageError('--accept-lines belongs to resume');
  if (values.server !== undefined) {
    if (kind !== 'start') throw new UsageError('--server belongs to start');
    formedId(specId, 'start');
    const auto = autoFlag(values);
    const { attachTo } = await import('./attach.ts');
    return attachTo({ specId, url: values.server, start: { specId, kind, ...(auto === undefined ? {} : { auto }) } }, deps);
  }
  if (!(await specKnown(specId, deps))) {
    deps.warn(noSpec(specId));
    return EXIT.failed;
  }
  const request: RunRequest = { specId, kind, auto: autoFlag(values), acceptLines: values['accept-lines'] === true };
  const { lines, code } = resultLines(specId, await deps.runSpec(request));
  for (const line of lines) (code === EXIT.done ? deps.print : deps.warn)(line);
  return code;
}

export const command: CliCommand = {
  usage: ['start <ID> [--auto | --noauto] [--server <url>]'],
  run: (args, deps) => runSpecCommand('start', args, deps),
};
