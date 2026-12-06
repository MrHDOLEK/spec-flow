import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { ACTOR_NAMES, type ActorName } from '../run-configuration/configuration-schema.ts';
import { dotted, leaves, type Origin } from '../run-configuration/layer-merge.ts';
import { ACTOR_MARKER_NAME } from '../flow-contracts/actor-environment.ts';
import { type ConfigurationPlaces, loadConfiguration, userFile } from '../run-configuration/run-configuration.ts';
import { editUserFile, setUserValue } from '../run-configuration/user-file-edit.ts';
import { ConfigurationError } from '../run-configuration/yaml-layer.ts';
import { type CliCommand, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { heldRuns, notesChangeRefusal, notesInUse, openRuns } from './vault.ts';

const ACTIONS = ['show', 'check', 'set', 'edit'] as const;
type Action = (typeof ACTIONS)[number];

function places(deps: CliDeps): ConfigurationPlaces {
  return { home: deps.env.HOME ?? homedir(), cwd: deps.cwd, env: deps.env };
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
  const changed = (await heldRuns(deps.store())).filter((snapshot) => snapshot.notesBackend !== undefined && snapshot.notesBackend !== backend);
  for (const snapshot of changed) deps.warn(`config check: notes.backend is ${backend}, and the open or suspended run ${snapshot.specId} uses ${snapshot.notesBackend}`);
  if (changed.length > 0) return EXIT.failed;
  deps.print(`config: ok: ${[files.defaults, files.user, files.repository].filter(Boolean).join(', ')}`);
  return EXIT.done;
}

function userNotes(deps: CliDeps, text: string): string {
  return JSON.stringify(loadConfiguration(places(deps), { userText: text, withoutRepository: true, withoutEnvironment: true }).configuration.notes);
}

async function editChecked(deps: CliDeps, file: string): Promise<void> {
  const held = await openRuns(deps.store());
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

export const command: CliCommand = {
  usage: ['config show [<actor>] [--origin] | check | set <path> <value> | edit'],
  run: async (args, deps) => {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { origin: { type: 'boolean' } } });
    const [action, ...rest] = positionals;
    const known = ACTIONS.find((name) => name === action);
    if (!known) throw new UsageError('config takes show, check, set or edit');
    if (values.origin && known !== 'show') throw new UsageError('--origin goes with config show');
    try {
      return await config(deps, known, rest, values.origin === true);
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      deps.warn(error.message);
      return EXIT.failed;
    }
  },
};
