export type Spec = {
  id: string;
  title: string;
  name: string;
  path: string;
  ticketFolder: string;
  index: string;
  mode: string;
  auto: boolean;
  extra: string;
};

export const INDEX_MARKER = /^(id|ticket): /m;
export const SPEC_CARD = '<!-- spec-card -->';

export type WorktreeWord = 'worktree' | 'noworktree' | '';

export const DEDICATED_LINE = 'worktree: dedicated';

export function linesOf(text: string): string[] {
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}

export function fileText(lines: string[]): string {
  return `${lines.join('\n')}\n`;
}

export function fieldOf(text: string, name: string): string {
  const prefix = `${name}:`;
  const line = linesOf(text).find((candidate) => candidate.startsWith(prefix));
  return line === undefined ? '' : line.slice(prefix.length).replace(/^ */, '');
}

export function dedicatedBranchOf(text: string): string | undefined {
  return linesOf(text).includes(DEDICATED_LINE) ? fieldOf(text, 'branch') : undefined;
}

export function mapFrontmatter(lines: string[], change: (line: string) => string[]): string[] {
  let fences = 0;
  return lines.flatMap((line) => {
    if (line === '---') {
      fences += 1;
      return [line];
    }
    return fences === 1 ? change(line) : [line];
  });
}

export function frontmatterHas(lines: string[], wanted: string): boolean {
  let fences = 0;
  for (const line of lines) {
    if (line === '---') {
      fences += 1;
      continue;
    }
    if (fences === 1 && line === wanted) return true;
  }
  return false;
}

export function withModeLine(lines: string[], mode: string): string[] {
  let seen = false;
  return mapFrontmatter(lines, (line) => {
    if (line.startsWith('mode: ')) {
      seen = true;
      return [`mode: ${mode}`];
    }
    if (line.startsWith('branch: ') && !seen) {
      seen = true;
      return [`mode: ${mode}`, line];
    }
    return [line];
  });
}

export function withAutoLine(lines: string[], auto: boolean, autonomy = ''): string[] {
  const flags = [...(auto ? ['auto: true'] : []), ...(autonomy === '' ? [] : [`autonomy: ${autonomy}`])];
  return mapFrontmatter(lines, (line) => {
    if (line.startsWith('auto: ') || line.startsWith('autonomy: ')) return [];
    if (line.startsWith('mode: ')) return [line, ...flags];
    return [line];
  });
}

export function withFlags(lines: string[], mode: string, auto: boolean, autonomy = ''): string[] {
  return withAutoLine(withModeLine(lines, mode), auto, autonomy);
}
