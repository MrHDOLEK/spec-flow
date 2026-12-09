import { describe, expect, it } from 'vitest';
import { ScopeRegistry } from './index.ts';

type Scope = { readonly key: string; readonly seed: string | undefined };

function scopeOf(key: string): (seed: string | undefined) => Scope {
  return (seed) => ({ key, seed });
}

describe('scope-registry isolation', () => {
  it('open hands the seed reserved under another key to the maker, and get finds the scope', () => {
    const registry = new ScopeRegistry<string, string, Scope>();
    registry.reserve('host-7', 'remote channel');

    const scope = registry.open('key-1', scopeOf('key-1'), 'host-7');

    expect(scope).toEqual({ key: 'key-1', seed: 'remote channel' });
    expect(registry.get('key-1')).toBe(scope);
    expect(registry.reserve('host-7', 'next channel')).toBe(true);
  });

  it('open with no reservation of its own hands the maker no seed', () => {
    const registry = new ScopeRegistry<string, string, Scope>();
    registry.reserve('host-7', 'remote channel');

    const scope = registry.open('key-1', scopeOf('key-1'));

    expect(scope.seed).toBeUndefined();
  });

  it('reserve refuses a key that is reserved or open', () => {
    const registry = new ScopeRegistry<string, string, Scope>();
    registry.reserve('key-1', 'first');
    registry.open('key-2', scopeOf('key-2'));

    const refusals = [registry.reserve('key-1', 'second'), registry.reserve('key-2', 'second')];

    expect(refusals).toEqual([false, false]);
  });

  it('reserved holds a key from its reservation until a scope opens under it', () => {
    const registry = new ScopeRegistry<string, string, Scope>();
    registry.reserve('host-7', 'remote channel');
    const before = registry.reserved('host-7');

    registry.open('key-1', scopeOf('key-1'), 'host-7');

    expect([before, registry.reserved('host-7'), registry.reserved('key-1')]).toEqual([true, false, false]);
  });

  it('open refuses a key that is already open', () => {
    const registry = new ScopeRegistry<string, string, Scope>();
    registry.open('key-1', scopeOf('key-1'));

    expect(() => registry.open('key-1', scopeOf('key-1'))).toThrow('already open');
  });

  it('values lists the open scopes and no reservation, and release takes a scope out', () => {
    const registry = new ScopeRegistry<string, string, Scope>();
    registry.reserve('host-7', 'remote channel');
    const kept = registry.open('key-1', scopeOf('key-1'));
    registry.open('key-2', scopeOf('key-2'));

    registry.release('key-2');

    expect(registry.values()).toEqual([kept]);
    expect(registry.get('key-2')).toBeUndefined();
  });
});
