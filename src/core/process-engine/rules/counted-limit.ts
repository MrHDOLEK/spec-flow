export type CountedLimit = {
  readonly counted: RegExp;
  readonly since: RegExp | undefined;
  readonly allowed: number;
  readonly extension: RegExp;
  readonly latestOnly: boolean;
};

export type LimitVerdict = { readonly kind: 'within' | 'reached'; readonly count: number; readonly allowed: number };

function linesSince(lines: readonly string[], start: RegExp | undefined): readonly string[] {
  if (start === undefined) return lines;
  const from = lines.findLastIndex((line) => start.test(line));
  return from < 0 ? lines : lines.slice(from);
}

export function countedVerdict(limit: CountedLimit, text: string): LimitVerdict {
  const lines = linesSince(text.split('\n'), limit.since);
  const count = lines.filter((line) => limit.counted.test(line)).length;
  const allowed = lines.reduce((sum, line) => {
    const match = limit.extension.exec(line);
    return match ? sum + Number(match[1]) : sum;
  }, limit.allowed);
  const reached = limit.latestOnly ? count > allowed : count >= allowed;
  return { kind: reached ? 'reached' : 'within', count, allowed };
}
