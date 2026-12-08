export function headingBlocks(lines: readonly string[], heading: RegExp): string[][] {
  const found: string[][] = [[]];
  for (const line of lines) {
    if (heading.test(line)) found.push([line]);
    else found.at(-1)?.push(line);
  }
  return found.filter((block) => block.join('\n').trim() !== '');
}
