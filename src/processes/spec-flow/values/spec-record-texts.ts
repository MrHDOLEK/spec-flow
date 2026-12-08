import type { CriticLevel } from './note-texts.ts';
import type { Spec } from './spec-file-text.ts';

export const CRITIC_LEVELS: readonly CriticLevel[] = ['hard', 'balanced', 'none'];

const ISSUE_BRANCH = /^[0-9]+$/;

export function criticLevelRefusal(critic: string): string {
  return `no critic level '${critic}': the levels are ${CRITIC_LEVELS.join(', ')}`;
}

export function closedSpecRefusal(id: string, shownPath: string): string {
  return `${id} is closed, and no checkout holds ${shownPath}: the run writes it no more`;
}

export function repositoryRelative(repo: string, path: string): string {
  return path.startsWith(`${repo}/`) ? path.slice(repo.length + 1) : path;
}

export function pullRequestTitle(spec: Pick<Spec, 'id' | 'title'>, branch: string): { title: string; body: string } {
  if (ISSUE_BRANCH.test(branch)) return { title: `#${branch} - ${spec.title}`, body: `Closes #${branch}` };
  return { title: `- ${spec.id} ${spec.title}`, body: `Spec ${spec.id}` };
}

export function pullRequestBody(body: string, shownPath: string): string {
  return `${body}\n\n${shownPath}`;
}
