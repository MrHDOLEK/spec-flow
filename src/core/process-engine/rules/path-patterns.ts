import { join } from 'node:path';
import { escapeRegex } from '../../../lib/regex-literal/index.ts';

export const WILDCARD_CHARS = /[*?[]/;
const WILDCARD_STARS = /(\*\*|\*)/;
const DEEP_STARS = '**';
const DEEP_SUFFIX = `/${DEEP_STARS}`;
const HOME_MARK = '~';

export function expandHome(path: string, home: string): string {
  if (path === HOME_MARK) return home;
  return path.startsWith(`${HOME_MARK}/`) ? join(home, path.slice(2)) : path;
}

export function placePattern(place: string): RegExp {
  const folderAndBelow = place.endsWith(DEEP_SUFFIX);
  const body = folderAndBelow ? place.slice(0, -DEEP_SUFFIX.length) : place;
  const source = body
    .split(WILDCARD_STARS)
    .map((part) => (part === DEEP_STARS ? '.*' : part === '*' ? '[^/]*' : escapeRegex(part)))
    .join('');
  return new RegExp(`^${source}${folderAndBelow ? '(/.*)?' : ''}$`, 's');
}

export function pathInside(path: string, folder: string): boolean {
  const base = folder.endsWith('/') ? folder.slice(0, -1) : folder;
  if (WILDCARD_CHARS.test(base)) return placePattern(`${base}${DEEP_SUFFIX}`).test(path);
  return path === base || path.startsWith(`${base}/`);
}
