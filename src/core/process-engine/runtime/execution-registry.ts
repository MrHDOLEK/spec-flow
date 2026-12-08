import { ScopeRegistry } from '../../../lib/scope-registry/index.ts';

export class ExecutionRegistry<Seed = undefined, Scope = unknown> {
  readonly #claims = new Map<string, string>();
  readonly #scopes = new ScopeRegistry<string, Seed | undefined, Scope>();
  readonly #hosted = new Map<string, Scope>();

  holds(lockPath: string): boolean {
    return this.#claims.has(lockPath);
  }

  claimed(token: string): boolean {
    return [...this.#claims.values()].includes(token);
  }

  claim(lockPath: string, token: string): boolean {
    if (this.#claims.has(lockPath)) return false;
    this.#claims.set(lockPath, token);
    return true;
  }

  release(lockPath: string, token: string): void {
    if (this.#claims.get(lockPath) === token) this.#claims.delete(lockPath);
  }

  reserve(hostKey: string, seed?: Seed): boolean {
    if (this.#hosted.has(hostKey)) return false;
    return this.#scopes.reserve(hostKey, seed);
  }

  reserved(hostKey: string): boolean {
    return this.#scopes.reserved(hostKey);
  }

  open(key: string, hostKey: string | undefined, make: (seed: Seed | undefined) => Scope): Scope {
    const scope = this.#scopes.open(key, make, hostKey ?? key);
    if (hostKey !== undefined) this.#hosted.set(hostKey, scope);
    return scope;
  }

  scope(key: string): Scope | undefined {
    return this.#scopes.get(key);
  }

  hosted(hostKey: string): Scope | undefined {
    return this.#hosted.get(hostKey);
  }

  close(key: string, scope: Scope): void {
    if (this.#scopes.get(key) === scope) this.#scopes.release(key);
    for (const [hostKey, hosted] of this.#hosted) {
      if (hosted === scope) this.#hosted.delete(hostKey);
    }
  }

  withdraw(hostKey: string): void {
    this.#scopes.release(hostKey);
    this.#hosted.delete(hostKey);
  }

  scopes(): Scope[] {
    return this.#scopes.values();
  }
}
