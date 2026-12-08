import { resolve } from 'node:path';
import { parsedArguments } from '../../lib/command-help/index.ts';
import { holdsSpec, type RunSnapshot, type RunStore } from '../../mastra/workflows/run-store.ts';
import { loadConfiguration, NotesSettingsError } from '../../adapters/settings-files/index.ts';
import { lazySecretSource, vaultKeyReader } from '../../adapters/secret-store/index.ts';
import { type ConfiguredNotes, homeOf, notesFrom, transferFiles } from '../start-up/index.ts';
import { NotesIndexFailure } from '../../adapters/notes-search-index/index.ts';
import { exportNotes, importNotes, TransferRefused } from '../../machine-upkeep/notes-maintenance/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';

const ACTIONS = ['reindex', 'search', 'export', 'import'] as const;
type Action = (typeof ACTIONS)[number];

const NOTES_PATH = /^notes(\.|$)/;

export async function heldRuns(store: RunStore): Promise<RunSnapshot[]> {
  const latest = new Map<string, RunSnapshot>();
  for (const snapshot of await store.bySpec()) latest.set(snapshot.specId, snapshot);
  return [...latest.values()].filter((snapshot) => holdsSpec(snapshot));
}

export async function openRuns(store: RunStore): Promise<string[]> {
  return (await heldRuns(store)).map((snapshot) => snapshot.specId);
}

export function notesInUse(command: string, held: string[]): string {
  return `${command}: refused, the notes backend is in use by an open or suspended run: ${held.join(', ')}`;
}

export async function notesChangeRefusal(deps: CliDeps, path: string, value: string): Promise<string | undefined> {
  if (!NOTES_PATH.test(path)) return undefined;
  const { configuration } = loadConfiguration({ home: homeOf(deps.env), cwd: deps.cwd, env: deps.env });
  const current = path.split('.').slice(1).reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], configuration.notes);
  if (current !== undefined && String(current) === value) return undefined;
  const held = await openRuns(deps.store());
  if (held.length === 0) return undefined;
  return notesInUse(`config set ${path}`, held);
}

function notesOf(deps: CliDeps): Promise<ConfiguredNotes> {
  const home = homeOf(deps.env);
  const { configuration } = loadConfiguration({ home, cwd: deps.cwd, env: deps.env });
  return notesFrom(configuration.notes, configuration.language.knowledge, {
    home,
    cwd: deps.cwd,
    env: deps.env,
    key: vaultKeyReader(lazySecretSource({ env: deps.env, home, kind: () => configuration.secrets.source })),
    stale: (line) => deps.warn(line),
  });
}

function indexOf(notes: ConfiguredNotes) {
  if (!notes.index) throw new NotesSettingsError(`the notes index serves the folder backend, and notes.backend is ${notes.settings.backend}`);
  return notes.index;
}

async function vault(deps: CliDeps, action: Action, words: string[], force: boolean): Promise<number> {
  const notes = await notesOf(deps);
  try {
    if (action === 'reindex') {
      const started = Date.now();
      const count = await indexOf(notes).rebuild();
      deps.print(`vault reindex: ${count} notes from ${notes.folder} in ${Date.now() - started} ms`);
      return EXIT.done;
    }
    if (action === 'search') {
      const hits = await indexOf(notes).ranked(words);
      if (hits.length === 0) {
        deps.print(`vault search: no note holds ${words.join(' ')}`);
        return EXIT.failed;
      }
      for (const hit of hits) deps.print(`${hit.path}: ${hit.snippet}`);
      return EXIT.done;
    }
    const folder = resolve(deps.cwd, words[0] ?? '');
    if (action === 'export') {
      const written = await exportNotes(notes.backend, await transferFiles(), folder);
      deps.print(`vault export: ${written.length} notes from the ${notes.backend.kind} backend to ${folder}`);
      return EXIT.done;
    }
    const result = await importNotes(notes.backend, await transferFiles(), folder, force);
    deps.print(`vault import: ${result.written.length} notes into the ${notes.backend.kind} backend from ${folder}`);
    for (const replaced of [...result.replacedTickets, ...result.replacedPages]) deps.print(`vault import: replaced ${replaced}`);
    return EXIT.done;
  } finally {
    notes.index?.close();
  }
}

function checkedArguments(action: Action, positionals: string[], force: boolean): void {
  if (force && action !== 'import') throw new UsageError('--force goes with vault import');
  if (action === 'reindex' && positionals.length > 0) throw new UsageError('vault reindex takes no argument');
  if (action === 'search' && positionals.length === 0) throw new UsageError('vault search takes <words>');
  if ((action === 'export' || action === 'import') && positionals.length !== 1) throw new UsageError(`vault ${action} takes <folder>`);
}

const spec: CliCommandSpec = {
  name: 'vault',
  group: 'Board and notes',
  headline: 'Search the notes index, and move notes between places.',
  description: 'Works on the notes of notes.backend. The notes index serves the folder backend only.',
  subcommands: [
    {
      name: 'reindex',
      headline: 'Rebuild the notes index of the folder backend.',
      description: 'Reads every note of the folder backend again and rebuilds the notes index.',
      examples: [{ command: 'spec-run vault reindex', description: 'Rebuild the notes index.' }],
    },
    {
      name: 'search',
      headline: 'Find the notes that hold some words.',
      description: 'Prints the path and a snippet of each note that holds the words, best match first. It exits with 1 when no note holds them.',
      arguments: [{ name: 'words', description: 'The words to find.', required: true, variadic: true }],
      examples: [{ command: 'spec-run vault search retry fetch', description: 'Find the notes about the retry of the fetch.' }],
    },
    {
      name: 'export',
      headline: 'Copy every note of the backend into a folder.',
      description: 'Copies the tickets, the knowledge pages and the boards of the notes backend into a folder.',
      arguments: [{ name: 'folder', description: 'The folder to write the notes into.', required: true }],
      examples: [{ command: 'spec-run vault export ~/notes-copy', description: 'Copy every note into ~/notes-copy.' }],
    },
    {
      name: 'import',
      headline: 'Copy the notes of a folder into the backend.',
      description: 'Copies the notes of a folder into the notes backend. It refuses to replace a note unless you add --force.',
      arguments: [{ name: 'folder', description: 'The folder to read the notes from.', required: true }],
      options: [{ name: 'force', type: 'boolean', description: 'Replace the notes that the backend holds already.' }],
      examples: [{ command: 'spec-run vault import ~/notes-copy --force', description: 'Copy the notes back and replace the notes there.' }],
    },
  ],
  examples: [
    { command: 'spec-run vault search retry', description: 'Find the notes that name a retry.' },
    { command: 'spec-run vault export ~/notes-copy', description: 'Copy every note into a folder.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    const [action, ...rest] = parsed.positionals;
    const chosen = ACTIONS.find((name) => name === action);
    if (!chosen) throw new UsageError('vault takes reindex, search, export or import');
    const force = parsed.flag('force') === true;
    checkedArguments(chosen, rest, force);
    try {
      return await vault(deps, chosen, rest, force);
    } catch (error) {
      const known = [TransferRefused, NotesSettingsError, NotesIndexFailure].some((kind) => error instanceof kind);
      if (!known || !(error instanceof Error)) throw error;
      deps.warn(`vault ${chosen}: ${error.message}`);
      return EXIT.failed;
    }
  },
};
