import { describe, expect, it } from 'vitest';
import { type CommandShape, parsedArguments, scannedArguments, screenOf, UsageError, usageLine } from './index.ts';

const COPY: CommandShape = {
  name: 'copy',
  headline: 'Copy a file.',
  description: '',
  arguments: [{ name: 'source', description: 'The file to copy.', required: true }],
  options: [
    { name: 'force', short: 'f', type: 'boolean', description: 'Write over a file that exists.' },
    { name: 'mode', type: 'string', description: 'How to copy.', choices: ['fast', 'safe'] },
    { name: 'target', type: 'string', value: 'folder', description: 'Where to copy to.' },
  ],
  examples: [],
};

const ADD: CommandShape = {
  name: 'add',
  headline: 'Add a remote.',
  description: '',
  arguments: [
    { name: 'name', description: 'The name of the remote.', required: true },
    { name: 'url', description: 'Its addresses.', required: false, variadic: true },
  ],
  examples: [],
};

const REMOTE: CommandShape = { name: 'remote', headline: 'Manage the remotes.', description: '', subcommands: [ADD], examples: [] };

function thrownBy(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('command-help isolation', () => {
  it('reads each listed option by its name and type, and the other words as positionals', () => {
    const words = ['a.txt', '-f', '--mode', 'safe'];

    const parsed = parsedArguments(COPY, words);

    expect([parsed.flag('force'), parsed.text('mode'), parsed.text('target'), parsed.positionals]).toEqual([true, 'safe', undefined, ['a.txt']]);
  });

  it('refuses an unknown option, and suggests the nearest listed option', () => {
    const words = ['a.txt', '--forse'];

    const error = thrownBy(() => parsedArguments(COPY, words));

    expect(error).toBeInstanceOf(UsageError);
    expect(error).toMatchObject({ message: 'unknown option --forse', suggestion: '--force' });
  });

  it('refuses a value outside the choices of an option, and suggests the nearest choice', () => {
    const words = ['a.txt', '--mode', 'fsat'];

    const error = thrownBy(() => parsedArguments(COPY, words));

    expect(error).toBeInstanceOf(UsageError);
    expect(error).toMatchObject({ message: '--mode takes one of fast, safe', suggestion: 'fast' });
  });

  it('turns an option without its value into a usage error', () => {
    const words = ['a.txt', '--mode'];

    const error = thrownBy(() => parsedArguments(COPY, words));

    expect(error).toBeInstanceOf(UsageError);
  });

  it('refuses to read an option that the command does not list with that type', () => {
    const parsed = parsedArguments(COPY, ['a.txt']);

    const error = thrownBy(() => parsed.flag('mode'));

    expect(error).toEqual(new Error('copy lists no boolean option --mode'));
  });

  it('scans for help and positionals without refusing an unknown option', () => {
    const words = ['a.txt', '--nope', '--other', '-h'];

    const scan = scannedArguments(COPY, words);

    expect(scan).toEqual({ helpAsked: true, unknown: '--nope', positionals: ['a.txt'] });
  });

  it('a usage line names a command word above subcommands, and the arguments of the last command', () => {
    const paths = [[REMOTE], [REMOTE, ADD]];

    const lines = paths.map((path) => usageLine('files', path));

    expect(lines).toEqual(['files remote <command> [options]', 'files remote add <name> [<url>...] [options]']);
  });

  it('colour needs a TTY and no NO_COLOR, and FORCE_COLOR decides over both', () => {
    const settings = [
      { stream: { isTTY: true }, env: {} },
      { stream: { isTTY: false }, env: {} },
      { stream: { isTTY: true }, env: { NO_COLOR: '1' } },
      { stream: { isTTY: false }, env: { FORCE_COLOR: '1' } },
      { stream: { isTTY: true }, env: { FORCE_COLOR: '0' } },
    ];

    const colours = settings.map(({ stream, env }) => screenOf(stream, env).colour);

    expect(colours).toEqual([true, false, false, true, false]);
  });

  it('the screen is as wide as the columns of the stream, or 100 when the stream gives none', () => {
    const streams = [{ isTTY: true, columns: 120 }, { isTTY: false }];

    const widths = streams.map((stream) => screenOf(stream, {}).width);

    expect(widths).toEqual([120, 100]);
  });
});
