import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, matchesGlob, normalize, relative } from 'node:path';
import {
  AGENT_RUNNER,
  type CheckId,
  COMPUTED_IMPORT_SCOPE,
  ENTRY_FILES,
  GLOBAL_PROCESS,
  HERITAGE_SCOPE,
  LAYERS,
  NAME_RULES,
  type PackageKind,
  PLUGIN_CHECKS,
  PORT_ONLY_SCOPE,
  PROCESSES,
  ROOTS,
  RUNNER_CALL_SCOPE,
  STATE_WRITER_LAYER,
  STATE_WRITE_ROOTS,
  STATE_WRITE_SCOPE,
  SUBPATH_NAMES,
  TOOL_PATHS,
} from './boundary-map.ts';
import { globalUses } from './global-uses.ts';
import { refusedWord } from './name-words.ts';
import { excludedPlaces, type PlaceExclusion } from './place-exclusions.ts';
import { sourceFacts } from './source-syntax.ts';

export type SourceFile = { readonly path: string; readonly text: string };

const SOURCE = /\.(ts|mts|mjs|js)$/;
const NAMED_PATH = /(?:^|\s)((?:\.\/)?[\w.-]+(?:\/[\w.-]+)*\.(?:ts|mts|mjs|js|json|ini))(?=\s|$)/g;
const SOURCE_PATH_IN_TEXT = /\bsrc\/[\w./-]*[\w]/g;

function inside(path: string, place: string): boolean {
  return path === place || path.startsWith(`${place}/`);
}

function outsideExclusions(check: CheckId, exclusions: readonly PlaceExclusion[]): (file: SourceFile) => boolean {
  const excluded = excludedPlaces(check, exclusions);
  return (file) => !excluded.some((place) => inside(file.path, place));
}

export function sourceFiles(root: string, places: readonly string[]): SourceFile[] {
  const found: SourceFile[] = [];
  const visit = (path: string) => {
    const full = join(root, path);
    if (!existsSync(full)) return;
    if (statSync(full).isDirectory()) {
      for (const entry of readdirSync(full).sort()) visit(join(path, entry));
    } else if (SOURCE.test(path)) {
      found.push({ path, text: readFileSync(full, 'utf8') });
    }
  };
  for (const place of places) visit(place);
  return found;
}

function nameRuleOf(path: string) {
  return NAME_RULES.find((rule) => rule.places.some((place) => inside(path, place)));
}

export function refusedNames(files: readonly SourceFile[], exclusions: readonly PlaceExclusion[]): string[] {
  return files.filter(outsideExclusions(11, exclusions)).flatMap((file) => {
    const rule = nameRuleOf(file.path);
    if (rule === undefined) return [];
    const place = rule.places.find((candidate) => inside(file.path, candidate)) ?? '';
    const folders = relative(place, dirname(file.path)).split('/').filter((part) => part !== '' && part !== '.');
    const facts = sourceFacts(file.path, file.text);
    const names = [
      ...folders.map((name) => ({ name, method: false, what: 'folder' })),
      { name: basename(file.path).replace(SOURCE, ''), method: false, what: 'file' },
      ...facts.exportedNames.map((name) => ({ ...name, what: 'export' })),
      ...facts.members.map((name) => ({ ...name, what: 'member' })),
    ];
    return names.flatMap(({ name, method, what }) => {
      const word = refusedWord(name, rule.refused, method);
      return word === undefined ? [] : [`${file.path}: ${what} ${name} holds the word ${word}`];
    });
  });
}

function stateWriter(path: string): boolean {
  return inside(path, `${ROOTS.engine}/${STATE_WRITER_LAYER}`) || PROCESSES.some((process) => inside(path, `${ROOTS.process}/${process}/${STATE_WRITER_LAYER}`));
}

export function stateWrites(files: readonly SourceFile[], exclusions: readonly PlaceExclusion[]): string[] {
  return files
    .filter((file) => STATE_WRITE_SCOPE.some((place) => inside(file.path, place)) && !stateWriter(file.path))
    .filter(outsideExclusions(13, exclusions))
    .flatMap((file) => sourceFacts(file.path, file.text, STATE_WRITE_ROOTS).memberWrites.map((write) => `${file.path}:${write.line} writes ${write.root}`));
}

function engineLayerOf(path: string): string | undefined {
  return LAYERS.find((layer) => inside(path, `${ROOTS.engine}/${layer}`));
}

function importedPath(file: string, source: string): string | undefined {
  if (source.startsWith('.')) return normalize(join(dirname(file), source));
  const kind = (Object.keys(SUBPATH_NAMES) as PackageKind[]).find((candidate) => source.startsWith(`${SUBPATH_NAMES[candidate]}/`));
  return kind === undefined ? undefined : normalize(`${ROOTS[kind]}${source.slice(SUBPATH_NAMES[kind].length)}`);
}

export function foreignHeritage(files: readonly SourceFile[], exclusions: readonly PlaceExclusion[]): string[] {
  return files
    .filter((file) => HERITAGE_SCOPE.some((place) => inside(file.path, place)))
    .filter(outsideExclusions(14, exclusions))
    .flatMap((file) =>
      sourceFacts(file.path, file.text).heritage.flatMap(({ name, source }) => {
        const path = source === undefined ? undefined : importedPath(file.path, source);
        const target = path === undefined ? undefined : engineLayerOf(path);
        if (target === undefined || target === engineLayerOf(file.path)) return [];
        return [`${file.path}: ${name} of the engine layer ${target} is extended outside its layer`];
      }),
    );
}

export function computedImports(files: readonly SourceFile[], exclusions: readonly PlaceExclusion[]): string[] {
  return files
    .filter((file) => COMPUTED_IMPORT_SCOPE.some((place) => inside(file.path, place)))
    .filter(outsideExclusions(16, exclusions))
    .flatMap((file) => sourceFacts(file.path, file.text).computedImports.map((line) => `${file.path}:${line} imports a computed path`));
}

export function runnerStarts(files: readonly SourceFile[], exclusions: readonly PlaceExclusion[]): string[] {
  return files
    .filter((file) => RUNNER_CALL_SCOPE.some((place) => inside(file.path, place)) && !inside(file.path, AGENT_RUNNER.caller))
    .filter(outsideExclusions(19, exclusions))
    .flatMap((file) =>
      sourceFacts(file.path, file.text, [], [AGENT_RUNNER.port])
        .typedCalls.filter((call) => call.method === AGENT_RUNNER.method)
        .map((call) => `${file.path}:${call.line} calls ${AGENT_RUNNER.port}.${AGENT_RUNNER.method}`),
    );
}

const GLOBAL_USE_TEXT = { global: `uses the global ${GLOBAL_PROCESS.name}`, globalObject: `uses globalThis.${GLOBAL_PROCESS.name} or global.${GLOBAL_PROCESS.name}`, escape: `passes globalThis or global on, so the check cannot follow ${GLOBAL_PROCESS.name}`, unknownKey: 'takes an unknown key from globalThis or global', module: `imports ${GLOBAL_PROCESS.modules.join(' or ')}` } as const;

export function globalProcessUses(files: readonly SourceFile[], exclusions: readonly PlaceExclusion[]): string[] {
  return files
    .filter((file) => PORT_ONLY_SCOPE.some((place) => inside(file.path, place)))
    .filter(outsideExclusions(7, exclusions))
    .flatMap((file) => globalUses(file.path, file.text, GLOBAL_PROCESS.name, GLOBAL_PROCESS.modules).map((use) => `${file.path}:${use.line} ${GLOBAL_USE_TEXT[use.how]}`));
}

function jsonAt<T>(root: string, path: string): T {
  return JSON.parse(readFileSync(join(root, path), 'utf8')) as T;
}

function covered(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => !pattern.startsWith('!') && (matchesGlob(path, pattern) || inside(path, pattern)));
}

export function missingToolPaths(root: string): string[] {
  const scripts = jsonAt<{ scripts: Record<string, string> }>(root, TOOL_PATHS.packageScripts).scripts;
  const knip = jsonAt<{ entry: string[] }>(root, TOOL_PATHS.knip);
  const typeCheck = jsonAt<{ include: string[] }>(root, TOOL_PATHS.typeCheck);
  const lint = jsonAt<{ files: { includes: string[] } }>(root, TOOL_PATHS.lint);
  const hook = readFileSync(join(root, TOOL_PATHS.projectHook), 'utf8');
  const named = [
    ...ENTRY_FILES.map((path) => ({ path, by: 'an entry file' })),
    ...Object.entries(scripts).flatMap(([script, line]) => [...line.matchAll(NAMED_PATH)].map((match) => ({ path: match[1] ?? '', by: `the script ${script}` }))),
    ...[...hook.matchAll(SOURCE_PATH_IN_TEXT)].map((match) => ({ path: match[0], by: TOOL_PATHS.projectHook })),
    ...PLUGIN_CHECKS.map((plugin) => ({ path: plugin.plugin, by: TOOL_PATHS.lint })),
  ];
  const missing = named.filter(({ path }) => !existsSync(join(root, path))).map(({ path, by }) => `${path}, named by ${by}, is missing`);
  const emptyEntries = knip.entry.filter((pattern) => globSync(pattern, { cwd: root }).length === 0).map((pattern) => `${pattern}, an entry of ${TOOL_PATHS.knip}, matches no file`);
  const scriptFiles = sourceFiles(root, [TOOL_PATHS.scripts]).map((file) => file.path);
  const unchecked = scriptFiles.flatMap((path) => [
    ...(covered(path, typeCheck.include) ? [] : [`${path} is outside the include of ${TOOL_PATHS.typeCheck}`]),
    ...(covered(path, lint.files.includes) ? [] : [`${path} is outside the files.includes of ${TOOL_PATHS.lint}`]),
  ]);
  return [...missing, ...emptyEntries, ...unchecked];
}
