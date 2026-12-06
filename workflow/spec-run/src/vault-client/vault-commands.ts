export function withoutTrailingNewlines(text: string): string {
  return text.replace(/\n+$/, '');
}
