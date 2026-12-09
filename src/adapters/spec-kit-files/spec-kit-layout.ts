const MARKDOWN_FILE = /\.md$/i;
const DEEPEST_FOLDER = 6;

export function isMarkdownFile(path: string): boolean {
  return MARKDOWN_FILE.test(path);
}

export function withinDepth(path: string, folder: string): boolean {
  return path.slice(folder.length + 1).split('/').length <= DEEPEST_FOLDER;
}

export function archivedPath(place: string, subject: string, folder: string, file: string): string {
  return `${place}/${subject}/${file.slice(folder.length + 1)}`;
}

export function archivePagePath(place: string, subject: string): string {
  return `${place}/${subject}.md`;
}

export function archivePageText(subject: string, archived: readonly string[]): string {
  return [`# Spec Kit archive of ${subject}`, '', ...archived.map((path) => `- [[${path.replace(/\.md$/i, '')}]]`)].join('\n');
}

export function archiveLink(page: string): string {
  return `\n- Spec Kit archive: [[${page.replace(/\.md$/i, '')}]]`;
}
