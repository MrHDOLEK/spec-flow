import { escapeRegex } from '../../../lib/regex-literal/index.ts';

export const WHERE_IT_STANDS = 'Where it stands';
export const SUMMARY_MARKER = /^## Where it stands$/m;
export const FINAL_REVIEW_MARKER = /^## Final review$/m;
export const FINAL_REVIEW_SECTION = 'Final review';
export const FINAL_REVIEW_HEADING = '## Final review';
export const FINAL_REVIEW_STEP = 'qa';
export const RUN_MODE = 'run';
export const SESSION_MODE = 'session';
export const FINAL_REVIEW_WAITS = 'final review: waiting on the owner';
export const POSTMORTEM_MARKER = /^# /m;
export const POSTMORTEM_ENTRY_HEADING = /^## \d{4}-\d{2}-\d{2} — /;
export const REFUSED_MARK = ' — refused by the owner: ';
export const LEFT_MARK = ' — left proposed: ';

export function summaryPath(spec: { ticketFolder: string }): string {
  return `${spec.ticketFolder}/summary.md`;
}

export function postmortemPath(spec: { ticketFolder: string }): string {
  return `${spec.ticketFolder}/postmortem.md`;
}

export function postmortemTitle(specId: string): string {
  return `# ${specId} — post-mortems`;
}

export function specTags(id: string, step: string, branchTag: string, status: string): string {
  return `[spec/${id}, step/${step}, branch/${branchTag}, status/${status}]`;
}

export function cardPrefix(id: string): RegExp {
  return new RegExp(`^\`#spec/${escapeRegex(id)}\` · \`#step/[a-z]*\``);
}

export function cardTags(id: string, step: string): string {
  return `\`#spec/${id}\` · \`#step/${step}\``;
}

export function autoRefusal(branch: string): string {
  return `auto refused: ${branch} is the default branch`;
}

export function noPostmortemEntry(path: string): string {
  return `no post-mortem entry headed ## <date> — in ${path}`;
}

export function noOpenAction(action: string, path: string): string {
  return `no open action ${action} in the last entry of ${path}`;
}

export function noSpecFile(path: string): string {
  return `no spec file at ${path}`;
}
