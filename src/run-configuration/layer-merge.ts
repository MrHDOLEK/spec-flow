import { modeNamed } from '../core/process-engine/rules/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { configurationSchema, type RunConfiguration } from './configuration-schema.ts';
import { ConfigurationError, type ConfigurationPath, type LayerName, type YamlLayer } from './yaml-layer.ts';

export type Origin = { layer: LayerName; place: string };

export type MergedConfiguration = {
  configuration: RunConfiguration;
  origins: Map<string, Origin[]>;
};

export type EnvironmentValue = { variable: string; path: ConfigurationPath; value: number | string };

type Tree = Record<string, unknown>;

type RepositoryRule = 'join' | 'lower' | 'lower-mode' | 'false-only' | 'free';

const ANY = '*';
const NARROW_ONLY = 'repository files may only narrow';

const JOINED: ConfigurationPath[] = [
  ['rules', 'deny'],
  ['rules', 'ask'],
  ['rules', 'denyRead'],
  ['actors', ANY, 'deny'],
  ['actors', ANY, 'ask'],
  ['actors', ANY, 'sandbox', 'denyRead'],
  ['actors', ANY, 'sandbox', 'denyWrite'],
];

const REPOSITORY_RULES: [ConfigurationPath, RepositoryRule][] = [
  ...JOINED.map((path): [ConfigurationPath, RepositoryRule] => [path, 'join']),
  [['limits', ANY], 'lower'],
  [['permissions', ANY], 'lower-mode'],
  [['commits', 'body'], 'false-only'],
  [['commits', 'trailers'], 'false-only'],
  [['commits', 'noVerify'], 'false-only'],
  [['language', 'record'], 'free'],
];

export function dotted(path: ConfigurationPath): string {
  return path.join('.');
}

function matches(pattern: ConfigurationPath, path: ConfigurationPath): boolean {
  return pattern.length === path.length && pattern.every((part, index) => part === ANY || part === path[index]);
}

function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function leaves(value: unknown, path: ConfigurationPath = []): [ConfigurationPath, unknown][] {
  if (isTree(value)) return Object.entries(value).flatMap(([key, inner]) => leaves(inner, [...path, key]));
  return path.length === 0 ? [] : [[path, value]];
}

function valueAt(tree: Tree, path: ConfigurationPath): unknown {
  let node: unknown = tree;
  for (const key of path) node = isTree(node) ? node[key] : undefined;
  return node;
}

function setAt(tree: Tree, path: ConfigurationPath, value: unknown): void {
  const last = path.at(-1);
  if (last === undefined) return;
  let node = tree;
  for (const key of path.slice(0, -1)) {
    if (!isTree(node[key])) node[key] = {};
    node = node[key] as Tree;
  }
  node[last] = value;
}

function joined(current: unknown, incoming: unknown): unknown {
  if (!Array.isArray(current) || !Array.isArray(incoming)) return incoming;
  return [...new Set([...current, ...incoming])];
}

function place(layer: YamlLayer, path: ConfigurationPath): string {
  const line = layer.lineOf(path);
  return line === undefined ? layer.file : `${layer.file}:${line}`;
}

function repositoryRule(path: ConfigurationPath): RepositoryRule | undefined {
  return REPOSITORY_RULES.find(([pattern]) => matches(pattern, path))?.[1];
}

function loweredMode(current: unknown, incoming: unknown): boolean {
  const from = typeof current === 'string' ? modeNamed(specFlow.permissions, current) : undefined;
  const to = typeof incoming === 'string' ? modeNamed(specFlow.permissions, incoming) : undefined;
  if (from === undefined || to === undefined || to.userLayerOnly) return false;
  return to.rank <= from.rank;
}

function narrows(rule: RepositoryRule | undefined, current: unknown, incoming: unknown): boolean {
  if (rule === 'join' || rule === 'free') return true;
  if (rule === 'lower') return typeof current === 'number' && typeof incoming === 'number' && incoming <= current;
  if (rule === 'lower-mode') return loweredMode(current, incoming);
  if (rule === 'false-only') return incoming === false || (incoming === true && current === true);
  return false;
}

class Merge {
  readonly tree: Tree;
  readonly origins = new Map<string, Origin[]>();

  constructor(defaults: YamlLayer) {
    this.tree = isTree(defaults.data) ? structuredClone(defaults.data) : {};
    for (const [path] of leaves(this.tree)) this.origins.set(dotted(path), [{ layer: defaults.name, place: place(defaults, path) }]);
  }

  put(path: ConfigurationPath, value: unknown, origin: Origin, join: boolean): void {
    const key = dotted(path);
    setAt(this.tree, path, join ? joined(valueAt(this.tree, path), value) : value);
    for (const stale of this.origins.keys()) if (stale.startsWith(`${key}.`)) this.origins.delete(stale);
    this.origins.set(key, join ? [...(this.origins.get(key) ?? []), origin] : [origin]);
  }

  user(layer: YamlLayer): void {
    for (const [path, value] of leaves(layer.data)) {
      const join = JOINED.some((pattern) => matches(pattern, path));
      this.put(path, value, { layer: layer.name, place: place(layer, path) }, join);
    }
  }

  repository(layer: YamlLayer): void {
    for (const [path, value] of leaves(layer.data)) {
      const rule = repositoryRule(path);
      const where = place(layer, path);
      if (!narrows(rule, valueAt(this.tree, path), value)) throw new ConfigurationError(`${where} ${dotted(path)}: ${NARROW_ONLY}`);
      this.put(path, value, { layer: layer.name, place: where }, rule === 'join');
    }
  }

  environment(values: EnvironmentValue[]): void {
    for (const { variable, path, value } of values) this.put(path, value, { layer: 'environment', place: variable }, false);
  }

  placeOf(path: ConfigurationPath): string {
    for (let length = path.length; length > 0; length -= 1) {
      const origins = this.origins.get(dotted(path.slice(0, length)));
      const latest = origins?.at(-1);
      if (latest) return latest.place;
    }
    const prefix = `${dotted(path)}.`;
    for (const [key, origins] of this.origins) {
      const latest = origins.at(-1);
      if (latest && key.startsWith(prefix)) return latest.place;
    }
    return 'configuration';
  }
}

export type MergeInput = {
  defaults: YamlLayer;
  user?: YamlLayer;
  repository?: YamlLayer;
  environment?: EnvironmentValue[];
};

export function mergeLayers(input: MergeInput): MergedConfiguration {
  const merge = new Merge(input.defaults);
  if (input.user) merge.user(input.user);
  if (input.repository) merge.repository(input.repository);
  if (input.environment) merge.environment(input.environment);
  const parsed = configurationSchema.safeParse(merge.tree);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    const path = (issue?.path ?? []).filter((part) => typeof part !== 'number').map(String);
    const [unknownKey] = issue && 'keys' in issue && Array.isArray(issue.keys) ? issue.keys : [];
    const named = unknownKey === undefined ? path : [...path, String(unknownKey)];
    throw new ConfigurationError(`${merge.placeOf(named)} ${dotted(named)}: ${issue?.message ?? 'not valid'}`);
  }
  return { configuration: parsed.data, origins: merge.origins };
}
