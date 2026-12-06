export const ACTORS = ['analyst', 'researcher', 'architect', 'developer', 'qa'] as const;
export type Actor = (typeof ACTORS)[number];

export const LOG_LINE = /^- [0-9-]+ [0-9:]+ — /;
export const CYCLE_LINE = new RegExp(`${LOG_LINE.source}(work started|work written|feedback written)`);

export function isActor(name: string): name is Actor {
  return (ACTORS as readonly string[]).includes(name);
}

export function datedLine(text: string): RegExp {
  return new RegExp(`${LOG_LINE.source}${text}`);
}

export function lineText(line: string): string {
  return line.replace(LOG_LINE, '').trim();
}

export function sectionLines(noteText: string | undefined, section: string): string[] {
  const lines = (noteText ?? '').split('\n');
  const start = lines.indexOf(`## ${section}`);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return end < 0 ? rest : rest.slice(0, end);
}

export function sectionBody(noteText: string | undefined, section: string): string {
  return sectionLines(noteText, section).join('\n').trim();
}

export function filledLines(noteText: string | undefined, section: string): string[] {
  return sectionLines(noteText, section)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export function logLines(noteText: string | undefined): string[] {
  return sectionLines(noteText, 'Log').filter((line) => line.startsWith('- '));
}

export function finished(noteText: string | undefined): boolean {
  const steps = (noteText ?? '').split('\n').map((line) => CYCLE_LINE.exec(line)?.[1]);
  return steps.filter((step) => step !== undefined).at(-1) === 'feedback written';
}
