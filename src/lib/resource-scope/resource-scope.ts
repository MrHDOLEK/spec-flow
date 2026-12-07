type Closer = () => void | Promise<void>;

export class ResourceScope {
  readonly #closers: Closer[] = [];
  #closing: Promise<void> | undefined;

  async open<T>(make: () => T | Promise<T>, close: (resource: T) => void | Promise<void>): Promise<T> {
    this.#refuseWhenClosed();
    const resource = await make();
    if (this.#closing !== undefined) {
      await close(resource);
      this.#refuseWhenClosed();
    }
    this.#closers.push(() => close(resource));
    return resource;
  }

  close(): Promise<void> {
    this.#closing ??= this.#closeAll();
    return this.#closing;
  }

  #refuseWhenClosed(): void {
    if (this.#closing !== undefined) throw new Error('ResourceScope.open: the scope is closed');
  }

  async #closeAll(): Promise<void> {
    const failures: unknown[] = [];
    for (const closer of this.#closers.splice(0).reverse()) {
      try {
        await closer();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw new AggregateError(failures, `ResourceScope.close: ${failures.length} of the closers failed`);
  }
}
