import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parsedArguments } from '../../lib/command-help/index.ts';
import { dotted, leaves } from '../../lib/layered-settings/index.ts';
import { ACTOR_NAMES, type ActorName, type Origin, type ConfigurationPlaces, loadConfiguration, userFile, editUserFile, setUserValue, ConfigurationError } from '../../adapters/settings-files/index.ts';
import { ACTOR_MARKER_NAME } from '../../processes/spec-flow/api/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { notesInUse } from '../../machine-upkeep/notes-maintenance/index.ts';
import { homeOf, liveExecutions } from '../start-up/index.ts';
import { notesChangeRefusal } from './vault.ts';

const ACTIONS = ['show', 'check', 'set', 'edit'] as const;
type Action = (typeof ACTIONS)[number];

function places(deps: CliDeps): ConfigurationPlaces {
  return { home: homeOf(deps.env), cwd: deps.cwd, env: deps.env };
}

function shownValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function originText(origins: Origin[] | undefined): string {
  return (origins ?? []).map((origin) => `${origin.layer} ${origin.place}`).join(', ');
}

function isActorName(name: string): name is ActorName {
  return (ACTOR_NAMES as readonly string[]).includes(name);
}

function show(deps: CliDeps, positionals: string[], withOrigin: boolean): number {
  const [actor, ...extra] = positionals;
  if (extra.length > 0 || (actor !== undefined && !isActorName(actor))) throw new UsageError(`config show takes one of ${ACTOR_NAMES.join(', ')}`);
  const { configuration, origins } = loadConfiguration(places(deps));
  for (const [path, value] of leaves(configuration)) {
    if (actor !== undefined && path[0] === 'actors' && path[1] !== actor) continue;
    const key = dotted(path);
    deps.print(withOrigin ? `${key}: ${shownValue(value)}  # ${originText(origins.get(key))}` : `${key}: ${shownValue(value)}`);
  }
  return EXIT.done;
}

async function check(deps: CliDeps): Promise<number> {
  const { configuration, files } = loadConfiguration(places(deps));
  const backend = configuration.notes.backend;
  const store = deps.store();
  const held = await Promise.all((await liveExecutions(store, deps.claims()).keys()).map((key) => store.latest(key)));
  const changed = held.flatMap((row) => (row?.notesBackend !== undefined && row.notesBackend !== backend ? [row] : []));
  for (const row of changed) deps.warn(`config check: notes.backend is ${backend}, and the open or suspended run ${row.specId} uses ${row.notesBackend}`);
  if (changed.length > 0) return EXIT.failed;
  deps.print(`config: ok: ${[files.defaults, files.user, files.repository].filter(Boolean).join(', ')}`);
  return EXIT.done;
}

function userNotes(deps: CliDeps, text: string): string {
  return JSON.stringify(loadConfiguration(places(deps), { userText: text, withoutRepository: true, withoutEnvironment: true }).configuration.notes);
}

async function editChecked(deps: CliDeps, file: string): Promise<void> {
  const held = await liveExecutions(deps.store(), deps.claims()).keys();
  const before = userNotes(deps, existsSync(file) ? readFileSync(file, 'utf8') : '');
  editUserFile(places(deps), file, (copy) => {
    runEditor(deps, copy);
    if (held.length > 0 && userNotes(deps, readFileSync(copy, 'utf8')) !== before) throw new ConfigurationError(notesInUse('config edit', held));
  });
}

function refusedInsideActor(deps: CliDeps, action: Action): void {
  const actor = deps.env[ACTOR_MARKER_NAME];
  if (actor) throw new ConfigurationError(`config ${action}: refused inside an actor (${ACTOR_MARKER_NAME}=${actor})`);
}

function runEditor(deps: CliDeps, file: string): void {
  const editor = deps.env.VISUAL || deps.env.EDITOR;
  if (!editor) throw new ConfigurationError('config edit: set EDITOR or VISUAL');
  const result = spawnSync('/bin/sh', ['-c', `${editor} "$1"`, 'editor', file], { stdio: 'inherit', env: deps.env });
  if (result.status !== 0) throw new ConfigurationError(`config edit: the editor ended with ${result.status ?? result.signal}`);
}

async function config(deps: CliDeps, action: Action, positionals: string[], withOrigin: boolean): Promise<number> {
  if (action === 'show') return show(deps, positionals, withOrigin);
  const [path, value, ...extra] = positionals;
  if (action === 'set' && (path === undefined || value === undefined || extra.length > 0)) throw new UsageError('config set takes <path> <value>');
  if (action !== 'set' && positionals.length > 0) throw new UsageError(`config ${action} takes no argument`);
  if (action === 'check') return check(deps);
  refusedInsideActor(deps, action);
  const file = userFile(places(deps).home);
  if (path !== undefined && value !== undefined) {
    const refused = await notesChangeRefusal(deps, path, value);
    if (refused) throw new ConfigurationError(refused);
    setUserValue(places(deps), file, path, value);
  } else {
    await editChecked(deps, file);
  }
  deps.print(`config ${action}: ${file}`);
  return EXIT.done;
}

const spec: CliCommandSpec = {
  name: 'config',
  group: 'Set up',
  headline: 'Show, check and edit the configuration.',
  description:
    'The configuration has four layers: the defaults, the user file, the repository file and the environment. set and edit change the user file only. Inside an actor, set and edit refuse.',
  subcommands: [
    {
      name: 'show',
      headline: 'Print each value of the configuration.',
      description: 'Prints each value as a dotted path and its value, after all layers join.',
      arguments: [{ name: 'actor', description: 'Show the values under actors for this actor only.', required: false, choices: ACTOR_NAMES }],
      options: [{ name: 'origin', type: 'boolean', description: 'Name the layer and the file of each value.' }],
      examples: [{ command: 'spec-run config show qa --origin', description: 'Show each value of qa and the layer it comes from.' }],
    },
    {
      name: 'check',
      headline: 'Check the configuration and the notes backend of the open runs.',
      description: 'Loads every layer and names the files. It fails when an open or suspended run uses another notes backend.',
      examples: [{ command: 'spec-run config check', description: 'Check the configuration.' }],
    },
    {
      name: 'set',
      headline: 'Set one value in the user file.',
      description: 'Writes one value into the user file, then checks the whole configuration. A change of the notes backend refuses while a run holds it.',
      arguments: [
        { name: 'path', description: 'The dotted path of the value, such as limits.critics.', required: true },
        { name: 'value', description: 'The new value.', required: true },
      ],
      examples: [{ command: 'spec-run config set limits.critics 3', description: 'Allow three critic rounds.' }],
    },
    {
      name: 'edit',
      headline: 'Open the user file in VISUAL or EDITOR.',
      description: 'Opens a copy of the user file in VISUAL or EDITOR, checks it, then writes it back.',
      examples: [{ command: 'EDITOR=vim spec-run config edit', description: 'Edit the user file in vim.' }],
    },
  ],
  examples: [
    { command: 'spec-run config check', description: 'Check the configuration.' },
    { command: 'spec-run config set notes.backend folder', description: 'Keep the notes in a folder.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    const [action, ...rest] = parsed.positionals;
    const known = ACTIONS.find((name) => name === action);
    if (!known) throw new UsageError('config takes show, check, set or edit');
    const origin = parsed.flag('origin') === true;
    if (origin && known !== 'show') throw new UsageError('--origin goes with config show');
    try {
      return await config(deps, known, rest, origin);
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      deps.warn(error.message);
      return EXIT.failed;
    }
  },
};
