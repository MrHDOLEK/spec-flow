import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { installPath } from '#lib/install-root';
import { type PackageKind, ROOTS, SUBPATH_NAMES, TOOL_PATHS } from './boundary-map.ts';

type NameTargets = Readonly<Record<string, string>>;

function jsonAt<T>(path: string): T {
  return JSON.parse(readFileSync(installPath(path), 'utf8')) as T;
}

function importsField(): NameTargets {
  return jsonAt<{ imports: NameTargets }>(TOOL_PATHS.packageScripts).imports;
}

function typeCheckPaths(): Readonly<Record<string, readonly string[]>> {
  return jsonAt<{ compilerOptions: { paths: Record<string, string[]> } }>(TOOL_PATHS.typeCheck).compilerOptions.paths;
}

function firstPartOf(name: string): string {
  return name.slice(0, name.indexOf('/'));
}

function pointsIntoItsRoot(name: string, target: string): boolean {
  const kind = (Object.keys(SUBPATH_NAMES) as PackageKind[]).find((candidate) => SUBPATH_NAMES[candidate] === firstPartOf(name));
  return kind !== undefined && target.startsWith(`./${ROOTS[kind]}/`);
}

describe('subpath names match in every list', () => {
  it('the paths of tsconfig.json repeat the imports field of package.json', () => {
    const expected = Object.fromEntries(Object.entries(importsField()).map(([name, target]) => [name, [target]]));

    const paths = typeCheckPaths();

    expect(paths).toEqual(expected);
  });

  it('each name of the imports field starts with a name of SUBPATH_NAMES and points into its root', () => {
    const entries = Object.entries(importsField());

    const strays = entries.filter(([name, target]) => !pointsIntoItsRoot(name, target)).map(([name]) => name);
    const firstParts = new Set(entries.map(([name]) => firstPartOf(name)));

    expect(strays).toEqual([]);
    expect([...firstParts].sort()).toEqual(Object.values(SUBPATH_NAMES).sort());
  });
});
