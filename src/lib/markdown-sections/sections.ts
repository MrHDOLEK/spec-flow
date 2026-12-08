const SECTION_MARK = '## ';

export type SectionEdit = { readonly text: string; readonly replaced: readonly string[] };

function headingOf(name: string): string {
  return `${SECTION_MARK}${name}`;
}

export function sectionOf(markdown: string, name: string): string[] {
  const lines = markdown.split('\n');
  const start = lines.indexOf(headingOf(name));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith(SECTION_MARK));
  return end < 0 ? rest : rest.slice(0, end);
}

export function setSection(markdown: string, name: string, body: readonly string[]): SectionEdit {
  const heading = headingOf(name);
  const out: string[] = [];
  const replaced: string[] = [];
  let inside = false;
  for (const line of markdown.split('\n')) {
    if (line === heading) {
      out.push(line, '', ...body, '');
      inside = true;
      continue;
    }
    if (line.startsWith(SECTION_MARK)) inside = false;
    if (inside) replaced.push(line);
    else out.push(line);
  }
  return { text: out.join('\n'), replaced };
}
