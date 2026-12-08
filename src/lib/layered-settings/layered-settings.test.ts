import { describe, expect, it } from 'vitest';
import { ANY_KEY, type LayerPolicy, mergeLayers, type SettingsLayer, type SettingsTree, WideningRefusal } from './index.ts';

const POLICY: LayerPolicy = {
  joined: [['lists', ANY_KEY]],
  narrowing: [[['limits', ANY_KEY], (current, incoming) => typeof current === 'number' && typeof incoming === 'number' && incoming <= current]],
};

function layer(name: string, data: unknown, narrowOnly = false): SettingsLayer {
  return { name, data, placeOf: (path) => `${name}.yaml:${path.join('.')}`, narrowOnly };
}

const asTree = (tree: SettingsTree): SettingsTree => tree;

describe('layered-settings isolation', () => {
  it('a later layer replaces a value and its origin', () => {
    const layers = [layer('base', { limits: { rounds: 5 } }), layer('top', { limits: { rounds: 7 } })];

    const merged = mergeLayers(layers, POLICY, asTree);

    expect({ value: merged.value, origins: merged.origins.get('limits.rounds') }).toEqual({
      value: { limits: { rounds: 7 } },
      origins: [{ layer: 'top', place: 'top.yaml:limits.rounds' }],
    });
  });

  it('a joined path keeps the values of every layer once, with each origin', () => {
    const layers = [layer('base', { lists: { names: ['a', 'b'] } }), layer('top', { lists: { names: ['b', 'c'] } })];

    const merged = mergeLayers(layers, POLICY, asTree);

    expect({ value: merged.value, origins: merged.origins.get('lists.names')?.map((origin) => origin.layer) }).toEqual({
      value: { lists: { names: ['a', 'b', 'c'] } },
      origins: ['base', 'top'],
    });
  });

  it('a narrow-only layer that narrows a value is merged', () => {
    const layers = [layer('base', { limits: { rounds: 5 } }), layer('narrow', { limits: { rounds: 3 } }, true)];

    const merged = mergeLayers(layers, POLICY, asTree);

    expect(merged.value).toEqual({ limits: { rounds: 3 } });
  });

  it('a narrow-only layer that widens a value is refused at its place', () => {
    const layers = [layer('base', { limits: { rounds: 5 } }), layer('narrow', { limits: { rounds: 9 } }, true)];

    const merge = () => mergeLayers(layers, POLICY, asTree);

    expect(merge).toThrow(new WideningRefusal(['limits', 'rounds'], 'narrow.yaml:limits.rounds'));
  });

  it('the parse step finds the place of the last layer that set a path', () => {
    const layers = [layer('base', { limits: { rounds: 5 } }), layer('top', { limits: { rounds: 7 } })];

    const merged = mergeLayers(layers, POLICY, (_tree, placeOf) => placeOf(['limits', 'rounds', 'deeper']));

    expect(merged.value).toBe('top.yaml:limits.rounds');
  });
});
