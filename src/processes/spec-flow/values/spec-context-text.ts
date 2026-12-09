import { DEDICATED_LINE, fieldOf, linesOf, type Spec } from './spec-file-text.ts';

export const HOOK_LINE = 'hook:';

export function actorScopeLines(actor: string, step: string): string[] {
  return [`actor: ${actor}`, `run step: ${step}`];
}

export function specContextLines(spec: Spec, specText: string, repo: string, scope: readonly string[], hook: string): string {
  const dedicated = linesOf(specText).includes(DEDICATED_LINE) ? ' (dedicated)' : '';
  return [
    `id: ${spec.id}`,
    `title: ${spec.title}`,
    `name: ${spec.name}`,
    `spec: ${spec.path}`,
    `ticket folder: ${spec.ticketFolder}`,
    `mode: ${spec.mode}`,
    `auto: ${spec.auto ? 'on' : 'off'}`,
    `step: ${fieldOf(specText, 'step')}`,
    `status: ${fieldOf(specText, 'status')}`,
    `branch: ${fieldOf(specText, 'branch')}`,
    `worktree: ${repo}${dedicated}`,
    ...scope,
    HOOK_LINE,
    hook,
  ].join('\n');
}

export function historyLine(actor: string, line: string): string {
  return `${actor}: ${line}`;
}

export function specStatusLine(spec: Spec, specText: string): string {
  return `${spec.id}: ${fieldOf(specText, 'step')}/${fieldOf(specText, 'status')}`;
}
