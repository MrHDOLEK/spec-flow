import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { escapeRegex } from '../regex-literal/regex-literal.ts';

export type RulePlaces = { cwd: string; home: string };

export type PathReach = 'either' | 'real';

const GLOB_CHARS = /[*?[]/;
const GLOB_STARS = /(\*\*|\*)/;
const DEEP_STARS = '**';
const DEEP_SUFFIX = `/${DEEP_STARS}`;
const HOME_MARK = '~';

export function expandHome(path: string, home: string): string {
  if (path === HOME_MARK) return home;
  return path.startsWith(`${HOME_MARK}/`) ? join(home, path.slice(2)) : path;
}

export function realPath(path: string): string {
  let existing = path;
  const missing: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(existing), ...missing.reverse());
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return path;
      missing.push(basename(existing));
      existing = parent;
    }
  }
}

function globPrefix(pattern: string): string {
  const glob = pattern.search(GLOB_CHARS);
  if (glob < 0) return pattern;
  const slash = pattern.lastIndexOf('/', glob);
  return slash <= 0 ? '/' : pattern.slice(0, slash);
}

function realPattern(pattern: string): string {
  const prefix = globPrefix(pattern);
  return `${realPath(prefix)}${pattern.slice(prefix.length)}`;
}

export function inputPath(tool: string, input: Record<string, unknown>, places: RulePlaces): string | undefined {
  const named = [input.file_path, input.notebook_path, input.path].find((value) => typeof value === 'string');
  if (tool === 'Glob' && typeof input.pattern === 'string') {
    const pattern = expandHome(input.pattern, places.home);
    if (isAbsolute(pattern)) return globPrefix(pattern);
  }
  if (typeof named === 'string') return resolve(places.cwd, expandHome(named, places.home));
  return tool === 'Grep' || tool === 'Glob' ? places.cwd : undefined;
}

export function pathForms(path: string): string[] {
  return [...new Set([path, realPath(path)])];
}

export function rulePlace(content: string, places: RulePlaces): string {
  if (content.startsWith('//')) return content.slice(1);
  if (content.startsWith(`${HOME_MARK}/`)) return expandHome(content, places.home);
  if (content.startsWith('/')) return join(places.cwd, content);
  return resolve(places.cwd, content);
}

function placePattern(place: string): RegExp {
  const folderAndBelow = place.endsWith(DEEP_SUFFIX);
  const body = folderAndBelow ? place.slice(0, -DEEP_SUFFIX.length) : place;
  const source = body
    .split(GLOB_STARS)
    .map((part) => (part === DEEP_STARS ? '.*' : part === '*' ? '[^/]*' : escapeRegex(part)))
    .join('');
  return new RegExp(`^${source}${folderAndBelow ? '(/.*)?' : ''}$`, 's');
}

export function pathFormsMatch(place: string, tool: string, input: Record<string, unknown>, places: RulePlaces, reach: PathReach): boolean {
  const path = inputPath(tool, input, places);
  if (path === undefined) return false;
  const real = placePattern(realPattern(place));
  if (reach === 'real') return real.test(realPath(path));
  const literal = placePattern(place);
  return pathForms(path).some((form) => literal.test(form) || real.test(form));
}

export function pathInside(path: string, folder: string): boolean {
  const base = folder.endsWith('/') ? folder.slice(0, -1) : folder;
  if (GLOB_CHARS.test(base)) return placePattern(`${base}${DEEP_SUFFIX}`).test(path);
  return path === base || path.startsWith(`${base}/`);
}

export function placeHolds(place: string, path: string): boolean {
  const places = [...new Set([place, realPattern(place)])];
  return pathForms(path).some((form) => places.some((folder) => pathInside(form, folder)));
}

export function placeHoldsReal(place: string, path: string): boolean {
  return pathInside(realPath(path), realPattern(place));
}
