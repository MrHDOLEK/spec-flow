import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { vaultNameOf } from '#adapters/notes-vault-plugin';
import { environmentPlaces, homePlace, loadConfiguration, MACHINE_KEYS, missingMachinePlaces, placesForBackend, type RunConfiguration, setUserValue, userFile } from '#adapters/settings-files';
import { xdgFolders } from '#lib/xdg-folders';
import { type KnownPlaces, knownPlaces, type MachineKey } from './known-places.ts';
import type { MachineContext } from './machine-context.ts';
import { OBSIDIAN_REGISTRY_FILE, registeredVaults } from './obsidian-vault.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';
import { windowsLocalAppData } from './windows-folders.ts';

type PlaceValue = string | readonly string[];

type Proposal = { key: string; value: PlaceValue | undefined; searched: readonly string[]; open: string; remedy?: string };

type Settle = (proposal: Proposal) => PlaceValue | undefined;

type NotesBackend = RunConfiguration['notes']['backend'];

type WindowsFolder = () => string | undefined;

type PlacesState = PartState & { windowsFolder: WindowsFolder };

const PART_NAME = 'machine places';
const NOTES_FOLDER = 'notes.folder';
const KNOWN_PLACES_FILE = ['config', 'machine-places.yaml'];
const LIST_KEYS: readonly MachineKey[] = ['managedSettings', 'secretFolders', 'programFolders'];
const CONFIGURATION_MARK = '{configuration}';
const USER_MARK = '{user}';
const WINDOWS_LOCAL_APP_DATA_MARK = '{windows-local-app-data}';
const WINDOWS_FOLDER_UNFOUND = 'the 1Password folder of the Windows app was not found (cmd.exe or wslpath)';
const WINDOWS_USER_LOCAL_APP_DATA = '/mnt/c/Users/<Windows user>/AppData/Local';
const SINGLE_QUOTE = /'/g;

function placesOf(context: MachineContext) {
  return { home: context.home, cwd: '/', env: context.env };
}

function userConfiguration(context: MachineContext) {
  return loadConfiguration(placesOf(context), { withoutRepository: true, withoutEnvironment: true }).configuration;
}

function expanded(context: MachineContext, path: string): string {
  const user = context.env.USER ?? basename(context.home);
  const marked = path.replace(CONFIGURATION_MARK, xdgFolders(context.env, context.home).configuration).replace(USER_MARK, user);
  return homePlace(marked, context.home);
}

function windowsFolderOnce(context: MachineContext): WindowsFolder {
  let found: { folder: string | undefined } | undefined;
  return () => {
    found ??= { folder: windowsLocalAppData(context) };
    return found.folder;
  };
}

function tablePaths(context: MachineContext, paths: readonly string[], windowsFolder: string): string[] {
  return paths.map((path) => expanded(context, path.replace(WINDOWS_LOCAL_APP_DATA_MARK, windowsFolder)));
}

function setPlaceCommand(key: string, value: string): string {
  return `run spec-run config set ${key} ${value}`;
}

function shellListArgument(paths: readonly string[]): string {
  const list = `[${paths.map((path) => JSON.stringify(path)).join(', ')}]`;
  return `'${list.replace(SINGLE_QUOTE, "'\\''")}'`;
}

function variableValue(context: MachineContext, key: string, notesBackend: NotesBackend): { variable: string; value: PlaceValue } | undefined {
  const set = placesForBackend(environmentPlaces(context.env), notesBackend).find((place) => place.path.join('.') === key);
  if (set === undefined) return undefined;
  const value = Array.isArray(set.value) ? set.value.map((path: string) => homePlace(path, context.home)) : homePlace(String(set.value), context.home);
  return { variable: set.variable, value };
}

function variableProposal(context: MachineContext, key: string, notesBackend: NotesBackend): Proposal | undefined {
  const set = variableValue(context, key, notesBackend);
  if (set === undefined || typeof set.value !== 'string') return undefined;
  if (existsSync(set.value)) return { key, value: set.value, searched: [], open: '' };
  return { key, value: undefined, searched: [], open: `${set.variable} names ${set.value}, which does not exist`, remedy: `unset ${set.variable} or point it at an existing path` };
}

function listProposal(context: MachineContext, key: string, searched: readonly string[], notesBackend: NotesBackend): Proposal {
  const set = variableValue(context, key, notesBackend);
  const added = set === undefined ? [] : typeof set.value === 'string' ? [set.value] : set.value;
  return { key, value: [...new Set([...searched, ...added])], searched, open: '' };
}

function choice(key: string, searched: readonly string[], found: readonly string[]): Proposal {
  if (found.length === 1) return { key, value: found[0], searched, open: '' };
  if (found.length > 1) return { key, value: undefined, searched: found, open: `found ${found.join(', ')}` };
  return { key, value: undefined, searched, open: `found none of ${searched.join(', ')}` };
}

function machineProposal(context: MachineContext, known: KnownPlaces, key: MachineKey, notesBackend: NotesBackend, windowsFolder: WindowsFolder): Proposal {
  const name = `machine.${key}`;
  const found = known[key].some((path) => path.includes(WINDOWS_LOCAL_APP_DATA_MARK)) ? windowsFolder() : '';
  if (found === undefined) {
    const remedy = setPlaceCommand(name, shellListArgument(tablePaths(context, known[key], WINDOWS_USER_LOCAL_APP_DATA)));
    return { key: name, value: undefined, searched: [], open: WINDOWS_FOLDER_UNFOUND, remedy };
  }
  const searched = tablePaths(context, known[key], found);
  if (LIST_KEYS.includes(key)) return listProposal(context, name, searched, notesBackend);
  const variable = variableProposal(context, name, notesBackend);
  if (variable !== undefined) return variable;
  return choice(name, searched, searched.filter((path) => existsSync(path)));
}

function notesProposal(context: MachineContext, notes: RunConfiguration['notes'], obsidianFolders: readonly string[]): Proposal {
  const vault = vaultNameOf(context.env, notes.vault);
  const variable = variableProposal(context, NOTES_FOLDER, notes.backend);
  if (variable !== undefined) return variable;
  const registries = obsidianFolders.map((folder) => join(folder, OBSIDIAN_REGISTRY_FILE));
  const found = [...new Set(registries.flatMap(registeredVaults).filter((path) => basename(path) === vault))];
  const proposal = choice(NOTES_FOLDER, registries, found);
  return found.length === 0 ? { ...proposal, open: `found no vault ${vault} in ${registries.join(', ')}` } : proposal;
}

function obsidianFolders(proposal: Proposal | undefined, configured: string | undefined, settled: PlaceValue | undefined, home: string): readonly string[] {
  if (configured !== undefined) return [homePlace(configured, home)];
  if (typeof settled === 'string') return [settled];
  return proposal?.searched ?? [];
}

function settledProposals(context: MachineContext, settle: Settle, windowsFolder: WindowsFolder): { proposal: Proposal; value: PlaceValue | undefined }[] {
  const configuration = userConfiguration(context);
  const missing = missingMachinePlaces(configuration);
  const known = knownPlaces(join(context.repository, ...KNOWN_PLACES_FILE), context.system);
  const machine = MACHINE_KEYS.filter((key) => missing.includes(`machine.${key}`)).map((key) => {
    const proposal = machineProposal(context, known, key, configuration.notes.backend, windowsFolder);
    return { proposal, value: settle(proposal) };
  });
  if (!missing.includes(NOTES_FOLDER)) return machine;
  const obsidian = machine.find((each) => each.proposal.key === 'machine.obsidianSettings');
  const folders = obsidianFolders(obsidian?.proposal, configuration.machine?.obsidianSettings, obsidian?.value, context.home);
  const notes = notesProposal(context, configuration.notes, folders);
  return [{ proposal: notes, value: settle(notes) }, ...machine];
}

function valueText(value: PlaceValue): string {
  return typeof value === 'string' ? value : value.join(', ');
}

function proposalText(proposal: Proposal): string {
  return proposal.value === undefined ? `${proposal.key} ${proposal.open}` : `${proposal.key} proposed ${valueText(proposal.value)}`;
}

function checkedPlaces(context: MachineContext): PlacesState {
  const windowsFolder = windowsFolderOnce(context);
  const proposals = settledProposals(context, (proposal) => proposal.value, windowsFolder).map((each) => each.proposal);
  const state = proposals.length === 0 ? done(`${context.system}, every place set`) : wanting(`${context.system}, missing ${proposals.map(proposalText).join('; ')}`);
  return { ...state, windowsFolder };
}

function answered(context: MachineContext, proposal: Proposal): PlaceValue | undefined {
  if (proposal.value !== undefined || proposal.remedy !== undefined) return proposal.value;
  const typed = context.ask?.(`${proposal.key}: ${proposal.open}`, proposal.searched);
  return typed === undefined ? undefined : expanded(context, typed);
}

function writtenPlaces(context: MachineContext, found: PlacesState): PartState {
  if (found.ok) return done(found.text);
  const file = userFile(xdgFolders(context.env, context.home).configuration);
  const settle: Settle = (proposal) => {
    const value = answered(context, proposal);
    if (value !== undefined) setUserValue(placesOf(context), file, proposal.key, JSON.stringify(value));
    return value;
  };
  const open = settledProposals(context, settle, found.windowsFolder).filter((each) => each.value === undefined);
  if (open.length === 0) return done(`${context.system}, every place set`);
  return wanting(open.map(({ proposal }) => `${proposal.key}: ${proposal.open}; ${proposal.remedy ?? setPlaceCommand(proposal.key, '<path>')}`).join(`\n${PART_NAME}: `));
}

export const machinePlacesPart: SetupPart<PlacesState> = { name: PART_NAME, check: checkedPlaces, install: writtenPlaces };
