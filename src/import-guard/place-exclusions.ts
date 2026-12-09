import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckId } from './boundary-map.ts';
import { mappedPlaces } from './place-paths.ts';

export type PlaceExclusion = { readonly place: string; readonly checks: readonly CheckId[]; readonly endsInSlice: string; readonly reason: string };

export const PLACE_EXCLUSIONS_FOLDER = join(import.meta.dirname, 'place-exclusions');

const SLICE_NUMBER = /^(?:[0-9]|1[0-4]|13[a-d])$/;

function exclusionOf(file: string, text: string): PlaceExclusion {
  const exclusion = JSON.parse(text) as PlaceExclusion;
  const known = mappedPlaces().some((place) => place.path === exclusion.place);
  if (!known) throw new Error(`${file}: ${exclusion.place} is not a place of the boundary map; an exclusion names a whole place, never one import`);
  if (!SLICE_NUMBER.test(exclusion.endsInSlice)) throw new Error(`${file}: ${JSON.stringify(exclusion.endsInSlice)} is not a slice; endsInSlice is 0 to 14 or 13a to 13d`);
  return exclusion;
}

export function placeExclusions(folder: string = PLACE_EXCLUSIONS_FOLDER): PlaceExclusion[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => exclusionOf(file, readFileSync(join(folder, file), 'utf8')));
}

export function excludedPlaces(check: CheckId, exclusions: readonly PlaceExclusion[]): string[] {
  return exclusions.filter((exclusion) => exclusion.checks.includes(check)).map((exclusion) => exclusion.place);
}
