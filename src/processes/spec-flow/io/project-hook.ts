import { join } from 'node:path';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import type { RepositoryTooling } from './repository-tooling.port.ts';
import {
  DECISIONS_FOLDER,
  GUARDRAIL_FILES,
  type HookAnswers,
  type HookQuestion,
  PLANS_FOLDER,
  filledHookText,
  hookAsksText,
  hookFilledLine,
  hookLeftText,
  hookPath,
  hookPlaceholders,
  hookQuestions,
  hookWrittenLine,
  placeholderNoticeText,
  projectHookText,
} from '../values/index.ts';

export type HookRound = { readonly path: string; readonly questions: readonly HookQuestion[] };

export type HookFill = { readonly line: string; readonly refusal: string | undefined };

export function placeholderNotice(ports: SpecFlowPorts): string | undefined {
  const path = hookPath(ports.place.specRoot);
  return placeholderNoticeText(path, hookPlaceholders(ports.files.read(path)));
}

export function hookAsks(ports: SpecFlowPorts): string | undefined {
  const path = hookPath(ports.place.specRoot);
  const asked = hookPlaceholders(ports.files.read(path)).length;
  return asked === 0 ? undefined : hookAsksText(path, asked);
}

export function hookRound(ports: SpecFlowPorts, tooling: RepositoryTooling): HookRound | undefined {
  const path = hookPath(ports.place.specRoot);
  const text = ports.files.read(path);
  if (hookPlaceholders(text).length === 0) return undefined;
  return { path, questions: hookQuestions(text, tooling.facts(ports.place.repo)) };
}

export function fillProjectHook(ports: SpecFlowPorts, answers: HookAnswers): HookFill {
  const path = hookPath(ports.place.specRoot);
  const text = ports.files.read(path) ?? '';
  const filled = filledHookText(text, answers);
  ports.files.write(path, filled);
  const left = hookPlaceholders(filled).length;
  return { line: hookFilledLine(path, hookPlaceholders(text).length - left, left), refusal: left === 0 ? undefined : hookLeftText(path, left) };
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
