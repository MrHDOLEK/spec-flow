import { describe, expect, it } from 'vitest';
import { readShell } from './shell-words.ts';

function words(command: string): string[] {
  return readShell(command)?.segments.flatMap((segment) => segment.words.map((word) => word.text)) ?? [];
}

describe('callback: shell words', () => {
  it("callback: shell words: ANSI-C quoting $'…' is read with its escapes, and $\"…\" as a double quote", () => {
    expect(words("git $'push' origin")).toEqual(['git', 'push', 'origin']);
    expect(words("printf $'a\\tb\\n\\x41\\101\\u00e9\\\\\\''")).toEqual(['printf', "a\tb\nAAé\\'"]);
    expect(words('echo $"x $y"')).toEqual(['echo', 'x $y']);
    expect(readShell("git $'push")).toBeUndefined();
    expect(readShell("git $'push' x")?.segments[0]?.words[1]?.raw).toBe("$'push'");
  });
});
