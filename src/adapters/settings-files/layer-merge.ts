import { modeNamed } from '#engine/rules';
import {
  ANY_KEY,
  dotted,
  type LayerPolicy,
  mergeLayers as mergeSettingsLayers,
  type NarrowingTest,
  type PlaceFinder,
  type SettingsLayer,
  type SettingsOrigin,
  type SettingsPath,
  setAt,
  type SettingsTree,
  WideningRefusal,
} from '#lib/layered-settings';
import { PERMISSION_MODES } from '#processes/spec-flow/io';
import { configurationSchema, type RunConfiguration } from './configuration-schema.ts';
import { ConfigurationError, type ConfigurationPath, type LayerName, type YamlLayer } from './yaml-layer.ts';

export type Origin = SettingsOrigin & { layer: LayerName };

export type MergedConfiguration = {
  configuration: RunConfiguration;
  origins: Map<string, Origin[]>;
};

export type EnvironmentValue = { variable: string; path: ConfigurationPath; value: number | string | readonly string[] };

const NARROW_ONLY = 'repository files may only narrow';

const MACHINE_BLOCK = 'machine';

const JOINED: SettingsPath[] = [
  ['rules', 'deny'],
  ['rules', 'ask'],
  ['rules', 'denyRead'],
  ['machine', 'managedSettings'],
  ['actors', ANY_KEY, 'deny'],
  ['actors', ANY_KEY, 'ask'],
  ['actors', ANY_KEY, 'sandbox', 'denyRead'],
  ['actors', ANY_KEY, 'sandbox', 'denyWrite'],
];

const lower: NarrowingTest = (current, incoming) => typeof current === 'number' && typeof incoming === 'number' && incoming <= current;

const lowerMode: NarrowingTest = (current, incoming) => {
  const from = typeof current === 'string' ? modeNamed(PERMISSION_MODES, current) : undefined;
  const to = typeof incoming === 'string' ? modeNamed(PERMISSION_MODES, incoming) : undefined;
  if (from === undefined || to === undefined || to.userLayerOnly) return false;
  return to.rank <= from.rank;
};

const falseOnly: NarrowingTest = (current, incoming) => incoming === false || (incoming === true && current === true);

const free: NarrowingTest = () => true;

const POLICY: LayerPolicy = {
  joined: JOINED,
  narrowing: [
    [['limits', ANY_KEY], lower],
    [['permissions', ANY_KEY], lowerMode],
    [['commits', 'body'], falseOnly],
    [['commits', 'trailers'], falseOnly],
    [['commits', 'noVerify'], falseOnly],
    [['language', 'record'], free],
  ],
};

function yamlLayer(layer: YamlLayer): SettingsLayer {
  return {
    name: layer.name,
    data: layer.data,
    placeOf: (path) => {
      const line = layer.lineOf([...path]);
      return line === undefined ? layer.file : `${layer.file}:${line}`;
    },
    narrowOnly: layer.name === 'repository',
  };
}

function environmentLayer(values: EnvironmentValue[]): SettingsLayer {
  const data: SettingsTree = {};
  for (const { path, value } of values) setAt(data, path, value);
  return {
    name: 'environment',
    data,
    placeOf: (path) => values.find((value) => dotted(value.path) === dotted(path))?.variable ?? 'environment',
  };
}

function parsed(tree: SettingsTree, placeOf: PlaceFinder): RunConfiguration {
  const result = configurationSchema.safeParse(tree);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const path = (issue?.path ?? []).filter((part) => typeof part !== 'number').map(String);
  const [unknownKey] = issue && 'keys' in issue && Array.isArray(issue.keys) ? issue.keys : [];
  const named = unknownKey === undefined ? path : [...path, String(unknownKey)];
  throw new ConfigurationError(`${placeOf(named) ?? 'configuration'} ${dotted(named)}: ${issue?.message ?? 'not valid'}`);
}

export type MergeInput = {
  defaults: YamlLayer;
  user?: YamlLayer;
  repository?: YamlLayer;
  environment?: EnvironmentValue[];
};

function refuseMachinePlaces(layer: YamlLayer | undefined): void {
  if (layer === undefined || typeof layer.data !== 'object' || layer.data === null) return;
  const machine: unknown = (layer.data as Record<string, unknown>)[MACHINE_BLOCK];
  const [key] = typeof machine === 'object' && machine !== null ? Object.keys(machine) : [];
  if (key === undefined) return;
  const path = [MACHINE_BLOCK, key];
  throw new ConfigurationError(`${yamlLayer(layer).placeOf(path)} ${dotted(path)}: ${NARROW_ONLY}`);
}

export function mergeLayers(input: MergeInput): MergedConfiguration {
  refuseMachinePlaces(input.repository);
  const layers = [input.defaults, input.user, input.repository].filter((layer) => layer !== undefined).map(yamlLayer);
  if (input.environment) layers.push(environmentLayer(input.environment));
  try {
    const merged = mergeSettingsLayers(layers, POLICY, parsed);
    return { configuration: merged.value, origins: merged.origins as Map<string, Origin[]> };
  } catch (error) {
    if (error instanceof WideningRefusal) throw new ConfigurationError(`${error.place} ${dotted(error.path)}: ${NARROW_ONLY}`);
    throw error;
  }
}
