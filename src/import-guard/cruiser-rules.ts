import type { ICruiseOptions, IFlattenedRuleSet, IForbiddenRuleType, IRegularForbiddenRuleType, IRequiredRuleType } from 'dependency-cruiser';
import {
  ADAPTERS,
  BRIDGES,
  type CheckId,
  DECLARED_EDGES,
  ENGINE_NODE_MODULES,
  ENTRY_FILES,
  FORBIDDEN_FOLDER_EDGE,
  GENERIC_LIBRARIES,
  LAYER_LIBRARY_PERMITS,
  LAYERS,
  type Layer,
  LEGACY_ENGINE,
  LEGACY_UNITS,
  type LegacyUnit,
  NPM_ROWS,
  PACKAGES,
  type PackageKind,
  ROOTS,
  START_UP,
  TEST_FILE_NAMES,
  TEST_RUNNER_PACKAGE,
} from './boundary-map.ts';
import { excludedPlaces, type PlaceExclusion } from './place-exclusions.ts';
import { escaped, isFilePlace, mappedPlaces, placePattern, treePattern } from './place-paths.ts';

type Restriction = { path?: string | string[]; pathNot?: string | string[] };

export const T4_RULE = 't4-callbacks-to-profiles';

const SCANNED = '^(src|bin|scripts)/';
const UNIT_INTERNAL = '^src/(lib/[^/]+|core/process-engine/[^/]+|processes/[^/]+/[^/]+|machine-upkeep/[^/]+|adapters/[^/]+|bridges/[^/]+|command-line/[^/]+)/';
const UNIT_INDEXES = [
  '^src/(lib|core/process-engine|machine-upkeep|adapters|bridges|command-line)/[^/]+/index\\.ts$',
  '^src/(processes|adapters)/[^/]+/[^/]+/index\\.ts$',
];
const UNIT_OWNER = '^(src/lib/[^/]+|src/core/process-engine|src/processes/[^/]+|src/machine-upkeep/[^/]+|src/adapters/[^/]+|src/bridges/[^/]+|src/command-line)/';
const TEST_SUPPORT = '\\.(fixture|contract)\\.ts$';
const UPKEEP_PORT = `^${escaped(ROOTS.upkeep)}/[^/]+/[^/]+\\.port\\.ts$`;
const NEW_ROOTS = Object.values(ROOTS);
const NEW_ROOT_PATTERN = `^(${NEW_ROOTS.map(escaped).join('|')})/`;
const TYPE_ONLY = 'type-only';
const NOTHING = '$^';

function under(root: string): string {
  return treePattern(root);
}

function layerOf(root: string, layer: Layer): string {
  return `^${escaped(root)}/${layer}/`;
}

function processLayer(layer: Layer): string {
  return `^${escaped(ROOTS.process)}/[^/]+/${layer}/`;
}

function anyOf(patterns: readonly string[]): string {
  return patterns.map((pattern) => `(${pattern})`).join('|');
}

function rank(layer: Layer): number {
  return LAYERS.indexOf(layer);
}

function layersAbove(layer: Layer): Layer[] {
  return LAYERS.filter((other) => rank(other) > rank(layer));
}

function slug(path: string): string {
  return path.replace(/^src\//, '').replace(/\.ts$/, '').replace(/[^a-z0-9]+/g, '-');
}

export function legacyRuleName(path: string): string {
  return `check-2-legacy-${slug(path)}`;
}

function packageRule(kind: PackageKind, imports: string): string {
  const row = PACKAGES.find((candidate) => candidate.kind === kind);
  return `${ROOTS[kind]}, rank ${row?.rank}, ${row?.reason}: ${imports}`;
}

function legacyTargets(): string[] {
  return [...LEGACY_UNITS.map((unit) => under(unit.path)), ...ENTRY_FILES.map(under)];
}

class RuleBook {
  readonly #exclusions: readonly PlaceExclusion[];
  readonly #places = mappedPlaces();
  readonly rules: IForbiddenRuleType[] = [];
  readonly required: IRequiredRuleType[] = [];

  constructor(exclusions: readonly PlaceExclusion[]) {
    this.#exclusions = exclusions;
  }

  #excluded(check: CheckId): string[] {
    return excludedPlaces(check, this.#exclusions).map((place) => placePattern(place, this.#places));
  }

  #from(check: CheckId, from: Restriction, production: boolean): Restriction {
    const pathNot = [...[from.pathNot ?? []].flat(), ...(production ? [TEST_FILE_NAMES] : []), ...this.#excluded(check)];
    return pathNot.length === 0 ? from : { ...from, pathNot };
  }

  add(check: CheckId, name: string, comment: string, from: Restriction, to: IRegularForbiddenRuleType['to'], production = true): void {
    this.rules.push({ name, severity: 'error', comment: `check ${check}: ${comment}`, from: this.#from(check, from, production), to });
  }

  #excludedFolders(check: CheckId): string[] {
    return excludedPlaces(check, this.#exclusions)
      .filter((place) => !isFilePlace(place))
      .map((place) => `^${escaped(place)}$`);
  }

  addFolderCycle(name: string, comment: string): void {
    const from = this.#from(8, { path: NEW_ROOT_PATTERN, pathNot: this.#excludedFolders(8) }, false);
    this.rules.push({ name, severity: 'error', comment: `check 8: ${comment}`, scope: 'folder', from, to: { circular: true } });
  }

  addUnmapped(): void {
    const pathNot = [...this.#places.map((place) => placePattern(place, this.#places)), ...this.#excluded(1)];
    this.required.push({
      name: 'check-1-unmapped-file',
      severity: 'error',
      comment: 'check 1: every file under src/ and bin/ sits in a place of src/import-guard/boundary-map.ts',
      module: { path: '^(src|bin)/', pathNot },
      to: { path: NOTHING },
    });
  }
}

function legacyRule(book: RuleBook, unit: LegacyUnit): void {
  const lower = unit.layer === undefined ? [] : LEGACY_UNITS.filter((other) => other.layer !== undefined && other.layer < (unit.layer ?? 0));
  const others = unit.importsNoUnit ? LEGACY_UNITS.filter((other) => other.path !== unit.path && !unit.path.startsWith(`${other.path}/`)) : [];
  const targets = [...lower.map((other) => other.path), ...(unit.mayNotImport ?? []), ...others.map((other) => other.path)];
  if (targets.length === 0) return;
  const reason = unit.importsNoUnit ? 'imports no folder of today' : `is legacy layer ${unit.layer} and imports only its own layer or a higher number, and its one-way pairs`;
  book.add(2, legacyRuleName(unit.path), `${unit.path} ${reason}`, { path: placePattern(unit.path) }, { path: anyOf(targets.map(under)) });
}

function packageTableRules(book: RuleBook): void {
  const legacy = anyOf(legacyTargets());
  const outward = (roots: readonly string[]) => anyOf([...roots.map(under), legacy]);
  book.add(2, 'check-2-library-imports-a-package', packageRule('library', 'it imports only other libraries'), { path: under(ROOTS.library) }, { path: outward(NEW_ROOTS.filter((root) => root !== ROOTS.library)) });
  book.add(2, 'check-2-engine-imports-outward', packageRule('engine', 'it imports only libraries and its own lower layers'), { path: under(ROOTS.engine) }, { path: outward([ROOTS.process, ROOTS.upkeep, ROOTS.adapter, ROOTS.bridge, ROOTS.commandLine]) });
  book.add(2, 'check-2-process-imports-outward', packageRule('process', 'it imports libraries, engine layers and its own process'), { path: under(ROOTS.process) }, { path: outward([ROOTS.upkeep, ROOTS.adapter, ROOTS.bridge, ROOTS.commandLine]) });
  book.add(2, 'check-2-process-imports-a-process', 'processes never import each other', { path: `^${escaped(ROOTS.process)}/([^/]+)/` }, { path: under(ROOTS.process), pathNot: `^${escaped(ROOTS.process)}/$1/` });
  const upkeepEngine = LAYERS.filter((layer) => !['values', 'rules', 'io'].includes(layer)).map((layer) => layerOf(ROOTS.engine, layer));
  book.add(2, 'check-2-upkeep-imports', packageRule('upkeep', 'it imports libraries and the engine layers values, rules and io'), { path: `^${escaped(ROOTS.upkeep)}/([^/]+)/` }, {
    path: anyOf([...upkeepEngine, ...[ROOTS.process, ROOTS.adapter, ROOTS.bridge, ROOTS.commandLine, ROOTS.upkeep].map(under), legacy]),
    pathNot: `^${escaped(ROOTS.upkeep)}/$1/`,
  });
  const processRest = LAYERS.filter((layer) => layer !== 'values' && layer !== 'io').map(processLayer);
  book.add(2, 'check-2-adapter-imports', packageRule('adapter', 'it imports libraries, engine layers but dsl, a process values and io, and an upkeep port'), { path: under(ROOTS.adapter) }, {
    path: anyOf([layerOf(ROOTS.engine, 'dsl'), ...processRest, under(ROOTS.upkeep), under(ROOTS.bridge), under(ROOTS.commandLine), legacy]),
    pathNot: UPKEEP_PORT,
  });
  book.add(2, 'check-2-bridge-imports', packageRule('bridge', 'it imports libraries, the engine runtime and below, and the engine api'), { path: under(ROOTS.bridge) }, {
    path: anyOf([layerOf(ROOTS.engine, 'dsl'), ...[ROOTS.process, ROOTS.upkeep, ROOTS.adapter, ROOTS.commandLine].map(under), legacy]),
    pathNot: under(LEGACY_ENGINE),
  });
  book.add(2, 'check-2-legacy-engine-importers', 'only bridges/workflow-host and command-line/start-up import the legacy engine', { path: NEW_ROOT_PATTERN, pathNot: anyOf(['src/bridges/workflow-host', START_UP].map(under)) }, { path: under(LEGACY_ENGINE) });
  const commandLineEngine = LAYERS.filter((layer) => !['api', 'dsl', 'runtime'].includes(layer)).map((layer) => layerOf(ROOTS.engine, layer));
  const commandLineProcess = LAYERS.filter((layer) => layer !== 'api' && layer !== 'dsl').map(processLayer);
  book.add(2, 'check-2-command-line-imports', packageRule('commandLine', 'it imports engine api, dsl and runtime types, and process api and dsl'), { path: under(ROOTS.commandLine) }, {
    path: anyOf([...commandLineEngine, ...commandLineProcess, legacy]),
    pathNot: under(LEGACY_ENGINE),
  });
  book.add(2, 'check-2-command-line-runtime-values', 'the command line takes only types from the engine runtime', { path: under(ROOTS.commandLine) }, { path: layerOf(ROOTS.engine, 'runtime'), dependencyTypesNot: [TYPE_ONLY] });
  book.add(2, 'check-2-command-line-static-adapter', 'the command line loads adapters and bridges only through import()', { path: under(ROOTS.commandLine) }, { path: anyOf([ROOTS.adapter, ROOTS.bridge].map(under)), dependencyTypesNot: ['dynamic-import'] });
  book.add(2, 'check-2-adapter-loader', 'only command-line/start-up loads adapters and bridges', { path: under(ROOTS.commandLine), pathNot: under(START_UP) }, { path: anyOf([ROOTS.adapter, ROOTS.bridge].map(under)) });
}

function rankRules(book: RuleBook): void {
  for (const layer of LAYERS) {
    const above = layersAbove(layer);
    if (above.length > 0) {
      book.add(3, `check-3-engine-${layer}-imports-above`, `engine layer ${layer} imports only its own layer and lower ones`, { path: layerOf(ROOTS.engine, layer) }, { path: anyOf(above.map((other) => layerOf(ROOTS.engine, other))) });
      book.add(3, `check-3-process-${layer}-imports-above`, `process layer ${layer} imports engine and process layers of its rank or lower`, { path: processLayer(layer) }, { path: anyOf(above.flatMap((other) => [layerOf(ROOTS.engine, other), processLayer(other)])) });
      book.add(3, `check-3-adapter-${layer}-imports-above`, `adapter layer ${layer} imports engine layers and layers of its own adapter of its rank or lower`, { path: `^${escaped(ROOTS.adapter)}/([^/]+)/${layer}/` }, {
        path: anyOf(above.flatMap((other) => [layerOf(ROOTS.engine, other), `^${escaped(ROOTS.adapter)}/$1/${other}/`])),
      });
    }
    const permitted = LAYER_LIBRARY_PERMITS[layer];
    const refused = GENERIC_LIBRARIES.filter((library) => !permitted.includes(library));
    if (refused.length > 0) {
      book.add(3, `check-3-${layer}-library-permits`, `layer ${layer} imports only the libraries of its permit list, and a port library only as a type`, { path: anyOf([layerOf(ROOTS.engine, layer), processLayer(layer)]) }, {
        path: anyOf(refused.map((library) => under(`${ROOTS.library}/${library}`))),
        dependencyTypesNot: [TYPE_ONLY],
      });
    }
  }
}

function indexRules(book: RuleBook): void {
  book.add(4, 'check-4-package-import-through-index', 'another package is imported only at its index.ts', { path: UNIT_OWNER, pathNot: under(ROOTS.adapter) }, { path: UNIT_INTERNAL, pathNot: ['^$1/', ...UNIT_INDEXES, TEST_SUPPORT] }, false);
  book.add(4, 'check-4-adapter-import-through-index', 'an adapter imports another package only at its index.ts, or an upkeep service also at a port file at its top', { path: `^(${escaped(ROOTS.adapter)}/[^/]+)/` }, {
    path: UNIT_INTERNAL,
    pathNot: ['^$1/', ...UNIT_INDEXES, TEST_SUPPORT, UPKEEP_PORT],
  }, false);
  book.add(4, 'check-4-outside-import-through-index', 'a package is imported only at its index.ts', { path: SCANNED, pathNot: NEW_ROOT_PATTERN }, { path: UNIT_INTERNAL, pathNot: [...UNIT_INDEXES, TEST_SUPPORT] }, false);
}

function npmRowRules(book: RuleBook): void {
  const units = mappedPlaces().filter((place) => NEW_ROOTS.some((root) => place.path.startsWith(`${root}/`)));
  const groups = new Map<string, string[]>();
  for (const unit of units) {
    const allowed = NPM_ROWS.filter((row) => row.places.some((place) => unit.path === place || unit.path.startsWith(`${place}/`))).flatMap((row) => row.packages);
    const key = [...new Set(allowed)].sort().join(' ');
    groups.set(key, [...(groups.get(key) ?? []), unit.path]);
  }
  for (const [key, paths] of groups) {
    const allowed = key === '' ? [] : key.split(' ');
    const notOnRow = allowed.length === 0 ? '(^|/)node_modules/' : `(^|/)node_modules/(?!(${allowed.map(escaped).join('|')})/)`;
    book.add(5, 'check-5-npm-off-row', `an npm path off the row of ${paths.join(', ')}`, { path: anyOf(paths.map(under)) }, { path: notOnRow });
  }
  book.add(5, 'check-5-test-runner-in-production', `${TEST_RUNNER_PACKAGE} only in tests, fixtures and set-up files`, { path: SCANNED }, { path: `(^|/)node_modules/${TEST_RUNNER_PACKAGE}/` });
}

function nodeModuleRule(book: RuleBook): void {
  book.add(6, 'check-6-node-module-in-engine-or-process', `the engine and a process use only node:${ENGINE_NODE_MODULES.join(' and node:')}`, { path: anyOf([ROOTS.engine, ROOTS.process].map(under)) }, {
    dependencyTypes: ['core'],
    pathNot: `^(node:)?(${ENGINE_NODE_MODULES.join('|')})$`,
  });
}

function cycleRules(book: RuleBook): void {
  book.add(8, 'check-8-file-cycle', 'no cycle between files, type-only edges left out', { path: SCANNED }, { circular: true, viaOnly: { dependencyTypesNot: [TYPE_ONLY] } }, false);
  book.addFolderCycle('check-8-folder-cycle', 'no cycle between folders of the seven packages, type-only edges counted');
  book.add(8, T4_RULE, `${FORBIDDEN_FOLDER_EDGE.from} does not import ${FORBIDDEN_FOLDER_EDGE.to}, until slice 4 dissolves both`, { path: under(FORBIDDEN_FOLDER_EDGE.from) }, { path: under(FORBIDDEN_FOLDER_EDGE.to) }, false);
}

function declaredEdgeRules(book: RuleBook): void {
  const kinds = [
    { root: ROOTS.library, names: GENERIC_LIBRARIES, word: 'library' },
    { root: ROOTS.adapter, names: ADAPTERS, word: 'adapter' },
    { root: ROOTS.bridge, names: BRIDGES, word: 'bridge' },
  ];
  for (const { root, word } of kinds) {
    const sources = [...new Set(DECLARED_EDGES.filter((edge) => edge.from.startsWith(`${root}/`)).map((edge) => edge.from))];
    book.add(9, `check-9-${word}-edge`, `a ${word} imports another ${word} only by a declared edge`, { path: `^${escaped(root)}/([^/]+)/`, pathNot: sources.map(under) }, { path: under(root), pathNot: `^${escaped(root)}/$1/` });
    for (const source of sources) {
      const targets = DECLARED_EDGES.filter((edge) => edge.from === source).map((edge) => edge.to);
      book.add(9, `check-9-${slug(source)}-edge`, `${source} imports only the ${word}s it declares: ${targets.join(', ')}`, { path: under(source) }, { path: under(root), pathNot: [source, ...targets].map(under) });
    }
  }
}

function commandLineImporterRule(book: RuleBook): void {
  book.add(10, 'check-10-command-line-importer', 'only the two entry files import the command line', { path: SCANNED, pathNot: anyOf([...ENTRY_FILES, ROOTS.commandLine].map(under)) }, { path: under(ROOTS.commandLine) }, false);
}

export function cruiserRuleSet(exclusions: readonly PlaceExclusion[]): IFlattenedRuleSet {
  const book = new RuleBook(exclusions);
  book.addUnmapped();
  for (const unit of LEGACY_UNITS) legacyRule(book, unit);
  packageTableRules(book);
  rankRules(book);
  indexRules(book);
  npmRowRules(book);
  nodeModuleRule(book);
  cycleRules(book);
  declaredEdgeRules(book);
  commandLineImporterRule(book);
  return { forbidden: book.rules, required: book.required };
}

export function cruiserOptions(): ICruiseOptions {
  return {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    parser: 'swc',
    moduleSystems: ['es6'],
    enhancedResolveOptions: { extensions: ['.ts', '.mjs', '.js', '.json'] },
  };
}
