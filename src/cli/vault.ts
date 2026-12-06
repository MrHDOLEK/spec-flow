import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { holdsSpec, type RunSnapshot, type RunStore } from '../mastra/workflows/run-store.ts';
import { loadConfiguration } from '../run-configuration/run-configuration.ts';
import { lazySecretSource } from '../secret-source/configured-secrets.ts';
import { vaultKeyReader } from '../secret-source/vault-key.ts';
import { type ConfiguredNotes, configuredNotes, homeOf, NotesSettingsError } from '../vault-client/notes-backends.ts';
import { NotesIndexFailure } from '../notes-index/notes-index.ts';
import { exportNotes, importNotes, TransferRefused } from '../vault-client/vault-transfer.ts';
import { type CliCommand, type CliDeps, EXIT, UsageError } from './cli-command.ts';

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

function notesOf(deps: CliDeps): ConfiguredNotes {
  return configuredNotes({
    home: homeOf(deps.env),
    cwd: deps.cwd,
    env: deps.env,
    key: vaultKeyReader(lazySecretSource({ env: deps.env, home: homeOf(deps.env), cwd: deps.cwd })),
    stale: (line) => deps.warn(line),
  });
}

function indexOf(notes: ConfiguredNotes) {
  if (!notes.index) throw new NotesSettingsError(`the notes index serves the folder backend, and notes.backend is ${notes.settings.backend}`);
  return notes.index;
}

async function vault(deps: CliDeps, action: Action, words: string[], force: boolean): Promise<number> {
  const notes = notesOf(deps);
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
      const written = await exportNotes(notes.backend, folder);
      deps.print(`vault export: ${written.length} notes from the ${notes.backend.kind} backend to ${folder}`);
      return EXIT.done;
    }
    const result = await importNotes(notes.backend, folder, force);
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

export const command: CliCommand = {
  usage: ['vault reindex | search <words> | export <folder> | import <folder> [--force]'],
  run: async (args, deps) => {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { force: { type: 'boolean' } } });
    const [action, ...rest] = positionals;
    const chosen = ACTIONS.find((name) => name === action);
    if (!chosen) throw new UsageError('vault takes reindex, search, export or import');
    const force = values.force === true;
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
