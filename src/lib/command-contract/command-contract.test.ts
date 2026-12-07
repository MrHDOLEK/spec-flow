import { describe, expect, it } from 'vitest';
import { type Command, dispatch, type LinesView, type StreamingCommand } from './index.ts';

type Greeting = { readonly name: string };

const greet: Command<Greeting, LinesView> = {
  name: 'greet',
  parse: (args) => ({ name: args[0] ?? 'nobody' }),
  execute: async (input) => ({ lines: [`hello ${input.name}`], exitCode: 3 }),
};

describe('command-contract isolation', () => {
  it('dispatch parses the words, prints the view lines and returns the exit code of the view', async () => {
    const printed: string[] = [];

    const exitCode = await dispatch(greet, ['Ada'], (line) => printed.push(line));

    expect(printed).toEqual(['hello Ada']);
    expect(exitCode).toBe(3);
  });

  it('dispatch prints each streamed line as it comes, then the view lines', async () => {
    const printed: string[] = [];
    const seenAtSecondPart: string[] = [];
    const parts: StreamingCommand<Greeting, string, LinesView> = {
      name: 'parts',
      parse: (args) => ({ name: args.join(' ') }),
      async *execute(input) {
        yield `first part of ${input.name}`;
        seenAtSecondPart.push(...printed);
        yield 'second part';
        return { lines: ['all parts'], exitCode: 0 };
      },
    };

    const exitCode = await dispatch(parts, ['the', 'machine'], (line) => printed.push(line));

    expect(seenAtSecondPart).toEqual(['first part of the machine']);
    expect(printed).toEqual(['first part of the machine', 'second part', 'all parts']);
    expect(exitCode).toBe(0);
  });
});
