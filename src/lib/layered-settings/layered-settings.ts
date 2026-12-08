export type SettingsPath = readonly string[];

export type SettingsTree = Record<string, unknown>;

export type SettingsLayer = {
  readonly name: string;
  readonly data: unknown;
  readonly placeOf: (path: SettingsPath) => string;
  readonly narrowOnly?: boolean;
};

export type SettingsOrigin = {
  readonly layer: string;
  readonly place: string;
};

export type NarrowingTest = (current: unknown, incoming: unknown) => boolean;

export type LayerPolicy = {
  readonly joined: readonly SettingsPath[];
  readonly narrowing: readonly (readonly [SettingsPath, NarrowingTest])[];
};

export type PlaceFinder = (path: SettingsPath) => string | undefined;

export type MergedLayers<T> = {
  readonly value: T;
  readonly origins: Map<string, SettingsOrigin[]>;
};

export class WideningRefusal extends Error {
  readonly path: SettingsPath;
  readonly place: string;

  constructor(path: SettingsPath, place: string) {
    super(`${place} ${dotted(path)}: a narrow-only layer may only narrow`);
    this.path = path;
    this.place = place;
  }
}

export const ANY_KEY = '*';

export function dotted(path: SettingsPath): string {
  return path.join('.');
}

function matches(pattern: SettingsPath, path: SettingsPath): boolean {
  return pattern.length === path.length && pattern.every((part, index) => part === ANY_KEY || part === path[index]);
}

function isTree(value: unknown): value is SettingsTree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function leaves(value: unknown, path: SettingsPath = []): [SettingsPath, unknown][] {
  if (isTree(value)) return Object.entries(value).flatMap(([key, inner]) => leaves(inner, [...path, key]));
  return path.length === 0 ? [] : [[path, value]];
}

function valueAt(tree: SettingsTree, path: SettingsPath): unknown {
  let node: unknown = tree;
  for (const key of path) node = isTree(node) ? node[key] : undefined;
  return node;
}

export function setAt(tree: SettingsTree, path: SettingsPath, value: unknown): void {
  const last = path.at(-1);
  if (last === undefined) return;
  let node = tree;
  for (const key of path.slice(0, -1)) {
    if (!isTree(node[key])) node[key] = {};
    node = node[key] as SettingsTree;
  }
  node[last] = value;
}

function joinedValue(current: unknown, incoming: unknown): unknown {
  if (!Array.isArray(current) || !Array.isArray(incoming)) return incoming;
  return [...new Set([...current, ...incoming])];
}

class LayerStack {
  readonly tree: SettingsTree = {};
  readonly origins = new Map<string, SettingsOrigin[]>();
  readonly #policy: LayerPolicy;

  constructor(policy: LayerPolicy) {
    this.#policy = policy;
  }

  #joins(path: SettingsPath): boolean {
    return this.#policy.joined.some((pattern) => matches(pattern, path));
  }

  #narrows(path: SettingsPath, incoming: unknown): boolean {
    if (this.#joins(path)) return true;
    const test = this.#policy.narrowing.find(([pattern]) => matches(pattern, path))?.[1];
    return test?.(valueAt(this.tree, path), incoming) ?? false;
  }

  #put(path: SettingsPath, value: unknown, origin: SettingsOrigin, join: boolean): void {
    const key = dotted(path);
    setAt(this.tree, path, join ? joinedValue(valueAt(this.tree, path), value) : structuredClone(value));
    for (const stale of this.origins.keys()) if (stale.startsWith(`${key}.`)) this.origins.delete(stale);
    this.origins.set(key, join ? [...(this.origins.get(key) ?? []), origin] : [origin]);
  }

  add(layer: SettingsLayer, first: boolean): void {
    if (first && isTree(layer.data)) Object.assign(this.tree, structuredClone(layer.data));
    for (const [path, value] of leaves(layer.data)) {
      const place = layer.placeOf(path);
      if (layer.narrowOnly && !this.#narrows(path, value)) throw new WideningRefusal(path, place);
      this.#put(path, value, { layer: layer.name, place }, !first && this.#joins(path));
    }
  }

  placeOf(path: SettingsPath): string | undefined {
    for (let length = path.length; length > 0; length -= 1) {
      const latest = this.origins.get(dotted(path.slice(0, length)))?.at(-1);
      if (latest) return latest.place;
    }
    const prefix = `${dotted(path)}.`;
    for (const [key, origins] of this.origins) {
      const latest = origins.at(-1);
      if (latest && key.startsWith(prefix)) return latest.place;
    }
    return undefined;
  }
}

export function mergeLayers<T>(
  layers: readonly SettingsLayer[],
  policy: LayerPolicy,
  parse: (tree: SettingsTree, placeOf: PlaceFinder) => T,
): MergedLayers<T> {
  const stack = new LayerStack(policy);
  for (const [index, layer] of layers.entries()) stack.add(layer, index === 0);
  return { value: parse(stack.tree, (path) => stack.placeOf(path)), origins: stack.origins };
}
