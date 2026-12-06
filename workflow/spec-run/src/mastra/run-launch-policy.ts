import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { startCommitRules } from '../actor-callbacks/commit-check.ts';
import { CLAUDE_HOME_NAME } from '../actor-launch/actor-environment.ts';
import { gitRead } from '../actor-profiles/git-read.ts';
import type { LaunchPolicy, ProfileChoice, ProfileStep } from '../actor-profiles/launch-plan.ts';
import type { Environment } from '../flow-contracts/actor-environment.ts';
import type { PathPlaces } from '../flow-contracts/actor-profile.ts';
import { TOOL_APM_FOLDER } from '../machine-setup/apm-install.ts';
import { ACTOR_NAMES, type ActorName, type RunConfiguration } from '../run-configuration/configuration-schema.ts';
import { actorProfile } from '../run-configuration/run-configuration.ts';
import { notesFolderOf } from '../vault-client/notes-backends.ts';

export const OBSIDIAN_DOCUMENTS = ['Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents'];
export const VAULT_FOLDER_NAME = 'SPEC_VAULT_DIR';
const PRIVATE_FOLDER = 0o700;
const GROUP_OR_OTHERS = 0o077;

export type PolicyInput = {
  configuration: RunConfiguration;
  env: Environment;
  home: string;
  repository: string;
  tmpRoot?: string;
};

function knownActor(name: string): ActorName {
  const known: readonly string[] = ACTOR_NAMES;
  if (!known.includes(name)) throw new Error(`no profile for ${name}; the profiles: ${ACTOR_NAMES.join(', ')}`);
  return name as ActorName;
}

export function notesPlace(input: PolicyInput): string {
  const notes = input.configuration.notes;
  if (notes.backend === 'folder') return notesFolderOf(notes, input.home);
  const vault = input.env.SPEC_VAULT || notes.vault;
  return input.env[VAULT_FOLDER_NAME] || join(input.home, ...OBSIDIAN_DOCUMENTS, vault);
}

export function privateTmpRoot(root: string): string {
  mkdirSync(root, { recursive: true, mode: PRIVATE_FOLDER });
  const stats = lstatSync(root);
  if (!stats.isDirectory() || stats.uid !== process.getuid?.()) throw new Error(`${root} is not a folder of this user, so the run makes no {tmp} in it`);
  if ((stats.mode & GROUP_OR_OTHERS) !== 0) chmodSync(root, PRIVATE_FOLDER);
  return root;
}

export class RunTmpFolders {
  readonly #root: string;
  readonly #made = new Map<string, Map<string, string>>();

  constructor(root: string) {
    this.#root = root;
  }

  folder(specId: string, owner: string): string {
    const ofSpec = this.#made.get(specId) ?? new Map<string, string>();
    this.#made.set(specId, ofSpec);
    const known = ofSpec.get(owner);
    if (known) return known;
    const made = mkdtempSync(join(privateTmpRoot(this.#root), `${specId}-${owner}-`));
    ofSpec.set(owner, made);
    return made;
  }

  remove(specId: string): void {
    for (const folder of this.#made.get(specId)?.values() ?? []) rmSync(folder, { recursive: true, force: true });
    this.#made.delete(specId);
  }
}

export function stepPlaces(step: ProfileStep, notes: string, tmp: string): PathPlaces {
  const worktree = gitRead(step.cwd, ['rev-parse', '--show-toplevel']) ?? step.cwd;
  const git = gitRead(step.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']) ?? join(worktree, '.git');
  const repository = basename(git) === '.git' ? dirname(git) : worktree;
  return { '{tmp}': tmp, '{worktree}': worktree, '{git}': git, '{repository}': repository, '{notes}': notes };
}

export function runLaunchPolicy(input: PolicyInput): LaunchPolicy {
  const { configuration, env, home } = input;
  const tmpFolders = new RunTmpFolders(input.tmpRoot ?? join(realpathSync(tmpdir()), 'spec-run'));
  return {
    profile: (choice: ProfileChoice) => actorProfile(configuration, knownActor(choice.actor), choice.slice),
    places: (step) => stepPlaces(step, notesPlace(input), tmpFolders.folder(step.specId, step.owner)),
    removeTmp: (specId) => tmpFolders.remove(specId),
    home,
    claudeHome: env[CLAUDE_HOME_NAME] || join(home, '.claude'),
    toolFolder: join(input.repository, 'workflow', 'spec-run'),
    skillsFolder: join(home, TOOL_APM_FOLDER),
    secretSource: configuration.secrets.source,
    commits: startCommitRules(configuration.commits),
    permissionMinutes: configuration.limits.permissionMinutes,
    servers: {},
    languages: configuration.language,
  };
}
