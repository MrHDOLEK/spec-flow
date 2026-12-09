import { type PluginCheck, ROOTS } from './boundary-map.ts';
import { excludedPlaces, type PlaceExclusion } from './place-exclusions.ts';
import { placeGlobs } from './place-paths.ts';

const ANY_DEPTH = '**';
const ANY_NAME = '*';
const NOT = '!';

export type PluginEntry = { readonly path: string; readonly includes: readonly string[] };

function glob(...parts: string[]): string {
  return parts.join('/');
}

export function pluginIncludes(plugin: PluginCheck, exclusions: readonly PlaceExclusion[]): string[] {
  const positive = plugin.places.flatMap((place) => (plugin.fileNames === undefined ? [glob(place, ANY_DEPTH)] : plugin.fileNames.map((fileName) => glob(place, ANY_DEPTH, fileName))));
  const layer = plugin.exceptProcessLayer === undefined ? [] : [`${NOT}${glob(ROOTS.process, ANY_NAME, plugin.exceptProcessLayer, ANY_DEPTH)}`];
  const excluded = excludedPlaces(plugin.check, exclusions).flatMap((place) => placeGlobs(place).map((path) => `${NOT}${path}`));
  return [...positive, ...layer, ...excluded];
}

export function pluginEntry(plugin: PluginCheck, exclusions: readonly PlaceExclusion[]): PluginEntry {
  return { path: plugin.plugin, includes: pluginIncludes(plugin, exclusions) };
}
