import { stripTerminalSequences } from '@earendil-works/pi-tui';

export function trimmed(lines: readonly string[]): string[] {
  return lines.map((line) => stripTerminalSequences(line).trimEnd());
}
