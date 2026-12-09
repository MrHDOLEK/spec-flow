import { isAbsolute, join, resolve } from 'node:path';
import { expandHome, WILDCARD_CHARS, pathInside, placePattern } from '../../../core/process-engine/rules/index.ts';
import type { CallFactsReader } from '../values/index.ts';

export type RulePlaces = { cwd: string; home: string; facts: CallFactsReader };

export type PathReach = 'either' | 'real';

type HomePlaces = Pick<RulePlaces, 'cwd' | 'home'>;

const HOME_MARK = '~';

function globPrefix(pattern: string): string {
  const glob = pattern.search(WILDCARD_CHARS);
  if (glob < 0) return pattern;
  const slash = pattern.lastIndexOf('/', glob);
  return slash <= 0 ? '/' : pattern.slice(0, slash);
}

function realPattern(pattern: string, facts: CallFactsReader): string {
  const prefix = globPrefix(pattern);
  const rest = pattern.substring(prefix.length);
  return facts.realPath(prefix) + rest;
}

export function inputPath(tool: string, input: Record<string, unknown>, places: HomePlaces): string | undefined {
  const named = [input.file_path, input.notebook_path, input.path].find((value) => typeof value === 'string');
  if (tool === 'Glob' && typeof input.pattern === 'string') {
    const pattern = expandHome(input.pattern, places.home);
    if (isAbsolute(pattern)) return globPrefix(pattern);
  }
  if (typeof named === 'string') return resolve(places.cwd, expandHome(named, places.home));
  return tool === 'Grep' || tool === 'Glob' ? places.cwd : undefined;
}

function pathForms(path: string, facts: CallFactsReader): string[] {
  return [...new Set([path, facts.realPath(path)])];
}

export function rulePlace(content: string, places: HomePlaces): string {
  if (content.startsWith('//')) return content.slice(1);
  if (content.startsWith(`${HOME_MARK}/`)) return expandHome(content, places.home);
  if (content.startsWith('/')) return join(places.cwd, content);
  return resolve(places.cwd, content);
}

export function pathFormsMatch(place: string, tool: string, input: Record<string, unknown>, places: RulePlaces, reach: PathReach): boolean {
  const path = inputPath(tool, input, places);
  if (path === undefined) return false;
  const real = placePattern(realPattern(place, places.facts));
  if (reach === 'real') return real.test(places.facts.realPath(path));
  const literal = placePattern(place);
  return pathForms(path, places.facts).some((form) => literal.test(form) || real.test(form));
}

export function placeHolds(place: string, path: string, facts: CallFactsReader): boolean {
  const places = [...new Set([place, realPattern(place, facts)])];
  return pathForms(path, facts).some((form) => places.some((folder) => pathInside(form, folder)));
}

export function placeHoldsReal(place: string, path: string, facts: CallFactsReader): boolean {
  return pathInside(facts.realPath(path), realPattern(place, facts));
}
