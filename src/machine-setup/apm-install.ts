import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { skillsFolderOf } from '#adapters/coding-agent';
import { xdgFolders } from '#lib/xdg-folders';
import { lastLine, type MachineContext, onPath, runTool, toolProject } from './machine-context.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

const APM_MISSING = 'not on PATH; install APM, then run spec-run install again';

export function apmFolder(context: MachineContext): string {
  return skillsFolderOf(xdgFolders(context.env, context.home).data);
}

function installed(context: MachineContext): PartState {
  const target = apmFolder(context);
  return existsSync(join(target, 'apm.lock.yaml')) ? done(`installed in ${target}`) : wanting(`missing: ${target}`);
}

export const apmPart: SetupPart = {
  name: 'apm',
  check: (context) => (onPath(context, 'apm') ? installed(context) : wanting(APM_MISSING)),
  install: (context) => {
    const apm = onPath(context, 'apm');
    if (!apm) return wanting(APM_MISSING);
    const result = runTool(context, apm, ['install', '--only', 'apm', '--root', apmFolder(context), '--target', 'claude'], { cwd: toolProject(context) });
    if (result.code !== 0) return wanting(`apm install ended with ${result.code}: ${lastLine(result.output)}`);
    return installed(context);
  },
};
