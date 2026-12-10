import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parsedArguments } from '#lib/command-help';
import { dotted, leaves } from '#lib/layered-settings';
import { ACTOR_MARKER_NAME, ACTOR_NAMES, type ActorName } from '#processes/spec-flow/api';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { notesInUse } from '#machine-upkeep/notes-maintenance';
import { homeOf, liveExecutions, type UserSettings, userSettings } from '../start-up/index.ts';
import { notesChangeRefusal } from './vault.ts';

const ACTIONS = ['show', 'check', 'set', 'edit'] as const;
type Action = (typeof ACTIONS)[number];

type ShownOrigin = { readonly layer: string; readonly place: string };

function shownValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function originText(origins: readonly ShownOrigin[] | undefined): string {
  return (origins ?? []).map((origin) => `${origin.layer} ${origin.place}`).join(', ');
}

function isActorName(name: string): name is ActorName {
  return (ACTOR_NAMES as readonly string[]).includes(name);
}

function show(deps: CliDeps, settings: UserSettings, positionals: string[], withOrigin: boolean): number {
  const [actor, ...extra] = positionals;
  if (extra.length > 0 || (actor !== undefined && !isActorName(actor))) throw new UsageError(`config show takes one of ${ACTOR_NAMES.join(', ')}`);
  const { configuration, origins } = settings.loaded();
  for (const [path, value] of leaves(configuration)) {
    if (actor !== undefined && path[0] === 'actors' && path[1] !== actor) continue;
    const key = dotted(path);
    deps.print(withOrigin ? `${key}: ${shownValue(value)}  # ${originText(origins.get(key))}` : `${key}: ${shownValue(value)}`);
  }
  return EXIT.done;
}

async function check(deps: CliDeps, settings: UserSettings): Promise<number> {
  const { configuration, files } = settings.loaded();
  const backend = configuration.notes.backend;
  const store = deps.store();
  const held = await Promise.all((await liveExecutions(store, deps.claims()).keys()).map((key) => store.latest(key)));
  const changed = held.flatMap((row) => (row?.notesBackend !== undefined && row.notesBackend !== backend ? [row] : []));
  for (const row of changed) deps.warn(`config check: notes.backend is ${backend}, and the open or suspended run ${row.specId} uses ${row.notesBackend}`);
  const placesRefused = settings.placesRefusal();
  if (placesRefused !== undefined) deps.warn(`config check: ${placesRefused}`);
  if (changed.length > 0 || placesRefused !== undefined) return EXIT.failed;
  deps.print(`config: ok: ${[files.defaults, files.user, files.repository].filter(Boolean).join(', ')}`);
  return EXIT.done;
}

function userNotes(settings: UserSettings, text: string): string {
  return JSON.stringify(settings.loaded({ userText: text, withoutRepository: true, withoutEnvironment: true }).configuration.notes);
}

async function editChecked(deps: CliDeps, settings: UserSettings): Promise<void> {
  const held = await liveExecutions(deps.store(), deps.claims()).keys();
  const before = userNotes(settings, existsSync(settings.file) ? readFileSync(settings.file, 'utf8') : '');
  settings.edit((copy) => {
    runEditor(deps, settings, copy);
    if (held.length > 0 && userNotes(settings, readFileSync(copy, 'utf8')) !== before) throw settings.refusal(notesInUse('config edit', held));
  });
}

function refusedInsideActor(deps: CliDeps, settings: UserSettings, action: Action): void {
  const actor = deps.env[ACTOR_MARKER_NAME];
  if (actor) throw settings.refusal(`config ${action}: refused inside an actor (${ACTOR_MARKER_NAME}=${actor})`);
}

function runEditor(deps: CliDeps, settings: UserSettings, file: string): void {
  const editor = deps.env.VISUAL || deps.env.EDITOR;
  if (!editor) throw settings.refusal('config edit: set EDITOR or VISUAL');
  const result = spawnSync('/bin/sh', ['-c', `${editor} "$1"`, 'editor', file], { stdio: 'inherit', env: deps.env });
  if (result.status !== 0) throw settings.refusal(`config edit: the editor ended with ${result.status ?? result.signal}`);
}

async function config(deps: CliDeps, settings: UserSettings, action: Action, positionals: string[], withOrigin: boolean): Promise<number> {
  if (action === 'show') return show(deps, settings, positionals, withOrigin);
  const [path, value, ...extra] = positionals;
  if (action === 'set' && (path === undefined || value === undefined || extra.length > 0)) throw new UsageError('config set takes <path> <value>');
  if (action !== 'set' && positionals.length > 0) throw new UsageError(`config ${action} takes no argument`);
  if (action === 'check') return check(deps, settings);
  refusedInsideActor(deps, settings, action);
  if (path !== undefined && value !== undefined) {
    const refused = await notesChangeRefusal(deps, path, value);
    if (refused) throw settings.refusal(refused);
    settings.setValue(path, value);
  } else {
    await editChecked(deps, settings);
  }
  deps.print(`config ${action}: ${settings.file}`);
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
      description: 'Loads every layer and names the files. It fails when a machine place is missing, or when an open or suspended run uses another notes backend.',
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
    const settings = await userSettings({ home: homeOf(deps.env), cwd: deps.cwd, env: deps.env });
    try {
      return await config(deps, settings, known, rest, origin);
    } catch (error) {
      if (!settings.refused(error)) throw error;
      deps.warn(error.message);
      return EXIT.failed;
    }
  },
};
