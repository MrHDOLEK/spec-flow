export class ScopeRegistry<Key, Seed, Scope> {
  readonly #seeds = new Map<Key, Seed>();
  readonly #scopes = new Map<Key, Scope>();

  reserve(key: Key, seed: Seed): boolean {
    if (this.#seeds.has(key) || this.#scopes.has(key)) return false;
    this.#seeds.set(key, seed);
    return true;
  }

  reserved(key: Key): boolean {
    return this.#seeds.has(key);
  }

  open(key: Key, make: (seed: Seed | undefined) => Scope, reservedAs: Key = key): Scope {
    if (this.#scopes.has(key)) throw new Error(`ScopeRegistry.open: a scope is already open under ${String(key)}`);
    const scope = make(this.#seeds.get(reservedAs));
    this.#seeds.delete(reservedAs);
    this.#scopes.set(key, scope);
    return scope;
  }

  get(key: Key): Scope | undefined {
    return this.#scopes.get(key);
  }

  release(key: Key): void {
    this.#seeds.delete(key);
    this.#scopes.delete(key);
  }

  values(): Scope[] {
    return [...this.#scopes.values()];
  }
}
