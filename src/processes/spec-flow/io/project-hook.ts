import { join } from 'node:path';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import { DECISIONS_FOLDER, GUARDRAIL_FILES, PLANS_FOLDER, hookPath, hookPlaceholders, hookWrittenLine, placeholderNoticeText, projectHookText } from '../values/index.ts';

export function placeholderNotice(ports: SpecFlowPorts): string | undefined {
  const path = hookPath(ports.place.specRoot);
  return placeholderNoticeText(path, hookPlaceholders(ports.files.read(path)));
}

export function writeProjectHook(ports: SpecFlowPorts): string | undefined {
  const { repo, repoName, specRoot } = ports.place;
  const path = hookPath(specRoot);
  if (ports.files.has(path)) return undefined;
  const present = (name: string): boolean => ports.files.has(join(repo, name));
  const folders = { plans: present(PLANS_FOLDER), decisions: present(DECISIONS_FOLDER) };
  ports.files.makeFolder(specRoot);
  ports.files.write(path, projectHookText(repoName, ports.vaultName, folders, GUARDRAIL_FILES.filter(present)));
  return hookWrittenLine(path, repoName);
}
