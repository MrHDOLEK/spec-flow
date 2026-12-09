import {
  ADAPTERS,
  BRIDGES,
  COMMAND_LINE_PARTS,
  GENERIC_LIBRARIES,
  LAYERS,
  LEGACY_UNITS,
  MACHINE_UPKEEP,
  OUTSIDE_PLACES,
  type Place,
  PROCESSES,
  ROOTS,
} from './boundary-map.ts';

const SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\]/g;
const ANY_DEPTH = '**';
const ANY_NAME = '*';
const SOURCE_FILE = /\.(ts|mts|cts|js|mjs|cjs)$/;

export function escaped(text: string): string {
  return text.replace(SPECIAL_CHARACTERS, '\\$&');
}

export function isFilePlace(path: string): boolean {
  return SOURCE_FILE.test(path);
}

function packagePlaces(): Place[] {
  const units = (root: string, names: readonly string[], reason: string): Place[] => names.map((name) => ({ path: `${root}/${name}`, reason }));
  return [
    ...units(ROOTS.library, GENERIC_LIBRARIES, 'a generic library'),
    ...units(ROOTS.engine, LAYERS, 'an engine layer'),
    ...PROCESSES.flatMap((process) => units(`${ROOTS.process}/${process}`, LAYERS, `a layer of the process ${process}`)),
    ...units(ROOTS.upkeep, MACHINE_UPKEEP, 'a machine upkeep service'),
    ...units(ROOTS.adapter, ADAPTERS, 'an adapter'),
    ...units(ROOTS.bridge, BRIDGES, 'a bridge'),
    ...units(ROOTS.commandLine, COMMAND_LINE_PARTS, 'a part of the command line'),
  ];
}

export function mappedPlaces(): Place[] {
  const legacy: Place[] = LEGACY_UNITS.map((unit) => ({ path: unit.path, reason: 'a folder of today, until its slice moves it' }));
  const byKey = new Map<string, Place>();
  for (const place of [...packagePlaces(), ...OUTSIDE_PLACES, ...legacy]) byKey.set(`${place.path}|${place.fileNames ?? ''}`, place);
  return [...byKey.values()];
}

function nestedNames(path: string, places: readonly Place[]): string[] {
  return places
    .filter((other) => other.fileNames === undefined && other.path.startsWith(`${path}/`))
    .map((other) => other.path.slice(path.length + 1));
}

export function placePattern(place: Place | string, places: readonly Place[] = mappedPlaces()): string {
  const { path, fileNames } = typeof place === 'string' ? { path: place, fileNames: undefined } : place;
  if (isFilePlace(path)) return `^${escaped(path)}$`;
  if (fileNames !== undefined) return `^${escaped(path)}/${fileNames}$`;
  const nested = nestedNames(path, places);
  if (nested.length === 0) return `^${escaped(path)}/`;
  return `^${escaped(path)}/(?!(${nested.map(escaped).join('|')})(/|$))`;
}

export function treePattern(path: string): string {
  return isFilePlace(path) ? `^${escaped(path)}$` : `^${escaped(path)}/`;
}

export function placeGlobs(path: string, places: readonly Place[] = mappedPlaces()): string[] {
  if (isFilePlace(path)) return [path];
  return nestedNames(path, places).length === 0 ? [[path, ANY_DEPTH].join('/')] : [[path, ANY_NAME].join('/')];
}
