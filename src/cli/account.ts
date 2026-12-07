import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { CLAUDE_HOME_NAME } from '../actor-launch/actor-environment.ts';
import { type AccountPlaces, accountHome, accountNames, addAccountHome, CLAUDE_FOLDER, claudeAccounts, removeAccountHome } from '../claude-accounts/claude-accounts.ts';
import { ACTOR_MARKER_NAME } from '../flow-contracts/actor-environment.ts';
import { type ConfigurationPlaces, loadConfiguration, userFile } from '../run-configuration/run-configuration.ts';
import { editUserFile, setUserValue } from '../run-configuration/user-file-edit.ts';
import { ConfigurationError } from '../run-configuration/yaml-layer.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';

const ACTIONS = ['add', 'list', 'remove'] as const;
type Action = (typeof ACTIONS)[number];

function configurationPlaces(deps: CliDeps): ConfigurationPlaces {
  return { home: deps.env.HOME ?? homedir(), cwd: deps.cwd, env: deps.env };
}

function accountPlaces(deps: CliDeps): AccountPlaces {
  const home = deps.env.HOME ?? homedir();
  return { home, defaultHome: deps.env[CLAUDE_HOME_NAME] || join(home, CLAUDE_FOLDER) };
}

function accountSettings(deps: CliDeps) {
  return loadConfiguration(configurationPlaces(deps)).configuration.accounts;
}

function list(deps: CliDeps): number {
  const settings = accountSettings(deps);
  const accounts = claudeAccounts(settings, accountPlaces(deps));
  for (const name of accountNames(settings)) {
    const chosen = accounts(name);
    if ('refused' in chosen) throw new ConfigurationError(`account list: ${chosen.refused}`);
    deps.print(existsSync(chosen.home) ? `${name} ${chosen.home}` : `${name} ${chosen.home} (missing)`);
  }
  return EXIT.done;
}

function add(deps: CliDeps, name: string): number {
  if (accountSettings(deps)[name] !== undefined) throw new ConfigurationError(`account add: ${name} is listed already`);
  const made = addAccountHome(name, accountPlaces(deps));
  if ('refused' in made) throw new ConfigurationError(`account add: ${made.refused}`);
  setUserValue(configurationPlaces(deps), userFile(accountPlaces(deps).home), `accounts.${name}.home`, JSON.stringify(made.home));
  deps.print(`account add: ${name} at ${made.home}. Run CLAUDE_CONFIG_DIR=${made.home} claude, then /login once.`);
  return EXIT.done;
}

function withoutAccount(file: string, name: string): void {
  const document = parseDocument(readFileSync(file, 'utf8'), { version: '1.2', merge: false });
  document.deleteIn(['accounts', name]);
  writeFileSync(file, document.toString());
}

function remove(deps: CliDeps, name: string): number {
  const settings = accountSettings(deps);
  if (settings[name] === undefined) throw new ConfigurationError(`account remove: ${name} is not listed`);
  const refused = removeAccountHome({ name, home: accountHome(name, settings, accountPlaces(deps)) });
  if (refused !== undefined) throw new ConfigurationError(`account remove: ${refused}`);
  editUserFile(configurationPlaces(deps), userFile(accountPlaces(deps).home), (copy) => withoutAccount(copy, name));
  deps.print(`account remove: ${name}`);
  return EXIT.done;
}

function account(deps: CliDeps, action: Action, name: string | undefined): number {
  if (action === 'list') return list(deps);
  if (name === undefined) throw new UsageError(`account ${action} takes <name>`);
  const actor = deps.env[ACTOR_MARKER_NAME];
  if (actor) throw new ConfigurationError(`account ${action}: refused inside an actor (${ACTOR_MARKER_NAME}=${actor})`);
  return action === 'add' ? add(deps, name) : remove(deps, name);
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
    try {
      return account(deps, known, name);
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      deps.warn(error.message);
      return EXIT.failed;
    }
  },
};
