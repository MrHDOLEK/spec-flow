import type { CliDeps } from './cli-command.ts';
import { hookReady } from './project-hook-round.ts';

export async function boardAndHookReady(deps: CliDeps, specId?: string): Promise<string | undefined> {
  const made = await deps.flow.boardInitMissing(specId);
  for (const line of made.lines) deps.print(line);
  return made.refusal ?? hookReady(deps, specId);
}
