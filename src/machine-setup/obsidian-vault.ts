import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homePlace, notesFolderOf } from '#adapters/settings-files';
import { lastLine, type MachineContext, onPath, runTool, toolProject } from './machine-context.ts';
import { machineSettings, missingPlace, userConfiguration } from './machine-reports.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

export const OBSIDIAN_REGISTRY_FILE = 'obsidian.json';
export const VAULT_PLUGIN = 'cli-rest-mcp';
export const BLOCKED_COMMANDS = ['rename', 'move'];

const PLUGIN_ASSETS = ['main.js', 'manifest.json', 'styles.css'];
const VAULT_FOLDERS = [['Boards'], ['Tickets'], ['Knowledge'], ['.obsidian', 'plugins']];

type Notes = ReturnType<typeof userConfiguration>['notes'];

type VaultPlugin = { id: string; release: string; version: string };
type BaseFile = { source: string; target: string[]; ownerKeeps: boolean };
type VaultPlace = { folder: string; files: string; registry: string; plugins: VaultPlugin[] };

const BASE_FILES: BaseFile[] = [
  { source: 'Repos.base', target: ['Boards', 'Repos.base'], ownerKeeps: false },
  { source: 'Knowledge.base', target: ['Knowledge', 'Knowledge.base'], ownerKeeps: false },
  { source: 'graph.json', target: ['.obsidian', 'graph.json'], ownerKeeps: true },
];

function jsonOf<T>(path: string, fallback: T): T {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : fallback;
}

function vaultPlace(context: MachineContext, notes: Notes, obsidianSettings: string): VaultPlace {
  const files = join(toolProject(context), 'config', 'obsidian-vault');
  return {
    folder: notesFolderOf(notes, context.home),
    files,
    registry: join(homePlace(obsidianSettings, context.home), OBSIDIAN_REGISTRY_FILE),
    plugins: jsonOf<VaultPlugin[]>(join(files, 'plugins.json'), []),
  };
}

function pluginFolder(place: VaultPlace, id: string): string {
  return join(place.folder, '.obsidian', 'plugins', id);
}

function installedVersion(place: VaultPlace, plugin: VaultPlugin): string | undefined {
  return jsonOf<{ version?: string }>(join(pluginFolder(place, plugin.id), 'manifest.json'), {}).version;
}

function enabledPluginsFile(place: VaultPlace): string {
  return join(place.folder, '.obsidian', 'community-plugins.json');
}

function pluginSettingsFile(place: VaultPlace): string {
  return join(pluginFolder(place, VAULT_PLUGIN), 'data.json');
}

export function registeredVaults(registry: string): string[] {
  const { vaults } = jsonOf<{ vaults?: Record<string, { path?: string }> }>(registry, {});
  return Object.values(vaults ?? {}).flatMap((entry) => (entry.path ? [entry.path] : []));
}

function registeredFolders(place: VaultPlace): string[] {
  return registeredVaults(place.registry);
}

function baseFileCurrent(place: VaultPlace, base: BaseFile): boolean {
  const target = join(place.folder, ...base.target);
  if (!existsSync(target)) return false;
  return base.ownerKeeps || readFileSync(target, 'utf8') === readFileSync(join(place.files, base.source), 'utf8');
}

function missingParts(place: VaultPlace): string[] {
  const enabled = jsonOf<string[]>(enabledPluginsFile(place), []);
  const blocked = jsonOf<{ blockedCommands?: string[] }>(pluginSettingsFile(place), {}).blockedCommands ?? [];
  const open = BLOCKED_COMMANDS.filter((command) => !blocked.includes(command));
  return [
    ...(registeredFolders(place).includes(place.folder) ? [] : ['not registered in Obsidian']),
    ...place.plugins.flatMap((plugin) => {
      const version = installedVersion(place, plugin);
      return version === plugin.version ? [] : [`${plugin.id} ${version ?? 'missing'}, wanted ${plugin.version}`];
    }),
    ...place.plugins.filter((plugin) => !enabled.includes(plugin.id)).map((plugin) => `${plugin.id} off`),
    ...(open.length > 0 ? [`${VAULT_PLUGIN} does not block ${open.join(', ')}`] : []),
    ...BASE_FILES.filter((base) => !baseFileCurrent(place, base)).map((base) => `${base.target.join('/')} not current`),
  ];
}

function notesState(context: MachineContext): PartState {
  const { notes } = userConfiguration(context);
  if (notes.backend === 'folder') return done(`folder${notes.folder ? ` ${notes.folder}` : ''}`);
  if (notes.folder === undefined) return wanting('obsidian, notes.folder is not set');
  const { obsidianSettings } = machineSettings(context);
  if (obsidianSettings === undefined) return missingPlace('obsidianSettings');
  const place = vaultPlace(context, notes, obsidianSettings);
  const missing = missingParts(place);
  if (missing.length > 0) return wanting(`obsidian, vault ${place.folder}: ${missing.join('; ')}`);
  return done(`obsidian, vault ${place.folder}, ${place.plugins.map((plugin) => `${plugin.id} ${plugin.version}`).join(', ')} on`);
}

function register(place: VaultPlace): void {
  if (registeredFolders(place).includes(place.folder)) return;
  const registry = jsonOf<{ vaults?: Record<string, { path: string; ts: number }> }>(place.registry, {});
  registry.vaults = { ...registry.vaults, [randomBytes(8).toString('hex')]: { path: place.folder, ts: Date.now() } };
  writeFileSync(place.registry, JSON.stringify(registry));
}

function downloadPlugins(context: MachineContext, place: VaultPlace): string | undefined {
  const curl = onPath(context, 'curl');
  for (const plugin of place.plugins.filter((each) => installedVersion(place, each) !== each.version)) {
    if (!curl) return 'curl is not on PATH';
    const folder = pluginFolder(place, plugin.id);
    mkdirSync(folder, { recursive: true });
    for (const asset of PLUGIN_ASSETS) {
      const url = `https://github.com/${plugin.release}/releases/download/${plugin.version}/${asset}`;
      const result = runTool(context, curl, ['-fsSL', url, '-o', join(folder, asset)]);
      if (result.code !== 0) return `${plugin.id} ${plugin.version}: curl ended with ${result.code} on ${asset}: ${lastLine(result.output)}`;
    }
  }
  return undefined;
}

function enablePlugins(place: VaultPlace): void {
  const enabled = jsonOf<string[]>(enabledPluginsFile(place), []);
  const missing = place.plugins.map((plugin) => plugin.id).filter((id) => !enabled.includes(id));
  if (missing.length > 0) writeFileSync(enabledPluginsFile(place), JSON.stringify([...enabled, ...missing]));
}

function blockCommands(place: VaultPlace): void {
  const settings = jsonOf<{ blockedCommands?: string[] }>(pluginSettingsFile(place), {});
  const current = settings.blockedCommands ?? [];
  const missing = BLOCKED_COMMANDS.filter((command) => !current.includes(command));
  if (missing.length === 0) return;
  mkdirSync(dirname(pluginSettingsFile(place)), { recursive: true });
  writeFileSync(pluginSettingsFile(place), `${JSON.stringify({ ...settings, blockedCommands: [...current, ...missing] }, null, 2)}\n`);
}

function copyBaseFiles(place: VaultPlace): void {
  for (const base of BASE_FILES.filter((each) => !baseFileCurrent(place, each))) {
    const target = join(place.folder, ...base.target);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(place.files, base.source), target);
  }
}

function setUpVault(context: MachineContext, found: PartState): PartState {
  const { notes } = userConfiguration(context);
  const { obsidianSettings } = machineSettings(context);
  if (found.ok || notes.backend === 'folder' || notes.folder === undefined || obsidianSettings === undefined) return found;
  const place = vaultPlace(context, notes, obsidianSettings);
  if (!existsSync(place.registry)) return wanting(`obsidian, Obsidian has not run yet: open it once, then run spec-run install again`);
  for (const folder of VAULT_FOLDERS) mkdirSync(join(place.folder, ...folder), { recursive: true });
  register(place);
  const failure = downloadPlugins(context, place);
  if (failure) return wanting(`obsidian, vault ${place.folder}: ${failure}`);
  enablePlugins(place);
  blockCommands(place);
  copyBaseFiles(place);
  return notesState(context);
}

export const notesPart: SetupPart = { name: 'notes', check: notesState, install: setUpVault };
