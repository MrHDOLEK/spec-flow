import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parserOptions } from '../cli-help/argument-parser.ts';
import { type CommandSpec, parsedOptionsOf, subcommandsOf } from '../cli-help/command-spec.ts';
import { COMMAND_GROUPS } from './cli-command.ts';
import { allCommands } from './command-catalog.ts';

const FOLDER = import.meta.dirname;
const OPTION_READ = /\.(flag|text)\('([a-z-]+)'\)/g;
const LOCAL_IMPORT = /from '\.\/([a-z-]+)\.ts'/g;
const MOST_EXAMPLES = 3;

function source(name: string): string {
  return readFileSync(join(FOLDER, `${name}.ts`), 'utf8');
}

function readOptions(text: string): Set<string> {
  return new Set([...text.matchAll(OPTION_READ)].map(([, kind, name]) => `${kind === 'flag' ? 'boolean' : 'string'} --${name}`));
}

function importedText(name: string): string {
  return [...source(name).matchAll(LOCAL_IMPORT)].map(([, imported]) => source(imported ?? '')).join('\n');
}

function listedOptions(spec: CommandSpec): Set<string> {
  return new Set(parsedOptionsOf(spec).map((option) => `${option.type} --${option.name}`));
}

function everySpec(spec: CommandSpec): CommandSpec[] {
  return [spec, ...subcommandsOf(spec)];
}

describe('command metadata', () => {
  it('metadata: a command reads only the options its metadata lists, with the listed type', async () => {
    for (const { spec } of await allCommands()) {
      expect({ command: spec.name, unlisted: [...readOptions(source(spec.name))].filter((read) => !listedOptions(spec).has(read)) }).toEqual({ command: spec.name, unlisted: [] });
    }
  });

  it('metadata: every option the metadata lists is read by its command', async () => {
    for (const { spec } of await allCommands()) {
      const read = readOptions(`${source(spec.name)}\n${importedText(spec.name)}`);
      expect({ command: spec.name, unread: [...listedOptions(spec)].filter((listed) => !read.has(listed)) }).toEqual({ command: spec.name, unread: [] });
    }
  });

  it('metadata: the parser takes exactly the listed options, with their type, short name and default', async () => {
    for (const { spec } of await allCommands()) {
      const expected = Object.fromEntries(
        parsedOptionsOf(spec).map((option) => [
          option.name,
          { type: option.type, ...(option.short === undefined ? {} : { short: option.short }), ...(option.default === undefined ? {} : { default: option.default }) },
        ]),
      );
      expect(parserOptions(spec)).toEqual(expected);
    }
  });

  it('metadata: no command calls parseArgs itself', () => {
    const files = readdirSync(FOLDER).filter((file) => file.endsWith('.ts') && !file.includes('.test.'));
    expect(files.filter((file) => readFileSync(join(FOLDER, file), 'utf8').includes('parseArgs'))).toEqual([]);
  });

  it('metadata: each command and subcommand has a summary, a description and one to three examples', async () => {
    const commands = await allCommands();
    expect(commands.map((command) => command.spec.name)).toContain('completion');
    for (const { spec } of commands) {
      expect(COMMAND_GROUPS).toContain(spec.group);
      for (const each of everySpec(spec)) {
        expect(each.summary, each.name).toMatch(/^[A-Z].*\.$/);
        expect(each.description, each.name).not.toBe('');
        expect(each.examples.length, each.name).toBeGreaterThan(0);
        expect(each.examples.length, each.name).toBeLessThanOrEqual(MOST_EXAMPLES);
        for (const example of each.examples) expect(example.command, each.name).toContain('spec-run');
      }
    }
  });
});
