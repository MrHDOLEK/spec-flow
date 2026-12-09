import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseDocument } from 'yaml';
import { ACTOR_MARKER_NAME } from '../../processes/spec-flow/api/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { type AccountHomes, accountHomes, homeOf, type UserSettings, userSettings } from '../start-up/index.ts';

const ACTIONS = ['add', 'list', 'remove'] as const;
type Action = (typeof ACTIONS)[number];

type AccountTools = { readonly settings: UserSettings; readonly homes: AccountHomes };

function accountSettings({ settings }: AccountTools) {
  return settings.loaded().configuration.accounts;
}

function list(deps: CliDeps, tools: AccountTools): number {
  const settings = accountSettings(tools);
  for (const name of tools.homes.names(settings)) {
    const chosen = tools.homes.chosen(settings, name);
    if ('refused' in chosen) throw tools.settings.refusal(`account list: ${chosen.refused}`);
    deps.print(existsSync(chosen.home) ? `${name} ${chosen.home}` : `${name} ${chosen.home} (missing)`);
  }
  return EXIT.done;
}

function add(deps: CliDeps, tools: AccountTools, name: string): number {
  if (accountSettings(tools)[name] !== undefined) throw tools.settings.refusal(`account add: ${name} is listed already`);
  const made = tools.homes.add(name);
  if ('refused' in made) throw tools.settings.refusal(`account add: ${made.refused}`);
  tools.settings.setValue(`accounts.${name}.home`, JSON.stringify(made.home));
  deps.print(`account add: ${name} at ${made.home}. Run CLAUDE_CONFIG_DIR=${made.home} claude, then /login once.`);
  return EXIT.done;
}

function withoutAccount(file: string, name: string): void {
  const document = parseDocument(readFileSync(file, 'utf8'), { version: '1.2', merge: false });
  document.deleteIn(['accounts', name]);
  writeFileSync(file, document.toString());
}

function remove(deps: CliDeps, tools: AccountTools, name: string): number {
  const settings = accountSettings(tools);
  if (settings[name] === undefined) throw tools.settings.refusal(`account remove: ${name} is not listed`);
  const refused = tools.homes.remove(settings, name);
  if (refused !== undefined) throw tools.settings.refusal(`account remove: ${refused}`);
  tools.settings.edit((copy) => withoutAccount(copy, name));
  deps.print(`account remove: ${name}`);
  return EXIT.done;
}

function account(deps: CliDeps, tools: AccountTools, action: Action, name: string | undefined): number {
  if (action === 'list') return list(deps, tools);
  if (name === undefined) throw new UsageError(`account ${action} takes <name>`);
  const actor = deps.env[ACTOR_MARKER_NAME];
  if (actor) throw tools.settings.refusal(`account ${action}: refused inside an actor (${ACTOR_MARKER_NAME}=${actor})`);
  return action === 'add' ? add(deps, tools, name) : remove(deps, tools, name);
}

const NAME_ARGUMENT = { name: 'name', description: 'The name of the account, such as work.', required: true } as const;

const spec: CliCommandSpec = {
  name: 'account',
  group: 'Set up',
  headline: 'Add, list or remove the Claude Code account homes.',
  description: 'Each account is a Claude Code home of its own, listed under accounts in the user file. An actor profile names the account it runs with.',
  subcommands: [
    {
      name: 'add',
      headline: 'Make an account home and list it in the user file.',
      description: 'Makes the home of the account and writes it under accounts in the user file. Then you log in once in that home.',
      arguments: [NAME_ARGUMENT],
      examples: [{ command: 'spec-run account add work', description: 'Add the account work.' }],
    },
    {
      name: 'list',
      headline: 'List each account and its home.',
      description: 'Prints each account with its home, and marks a home that is missing.',
      examples: [{ command: 'spec-run account list', description: 'List the accounts.' }],
    },
    {
      name: 'remove',
      headline: 'Remove an account home and its entry.',
      description: 'Removes the home of the account and its entry in the user file.',
      arguments: [NAME_ARGUMENT],
      examples: [{ command: 'spec-run account remove work', description: 'Remove the account work.' }],
    },
  ],
  examples: [
    { command: 'spec-run account add work', description: 'Add the account work.' },
    { command: 'spec-run account list', description: 'List the accounts.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const [action, name, ...extra] = args;
    const known = ACTIONS.find((candidate) => candidate === action);
    if (!known || extra.length > 0 || (known === 'list' && name !== undefined)) throw new UsageError('account takes add <name>, list or remove <name>');
    const place = { home: homeOf(deps.env), cwd: deps.cwd, env: deps.env };
    const tools = { settings: await userSettings(place), homes: await accountHomes(place) };
    try {
      return account(deps, tools, known, name);
    } catch (error) {
      if (!tools.settings.refused(error)) throw error;
      deps.warn(error.message);
      return EXIT.failed;
    }
  },
};
