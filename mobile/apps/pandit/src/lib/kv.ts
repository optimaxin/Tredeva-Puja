/** Tiny persistence seam so the queues are testable without React Native. */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function memoryStore(): KeyValueStore & { dump(): Record<string, string> } {
  const m = new Map<string, string>();
  return {
    getItem: async (k) => m.get(k) ?? null,
    setItem: async (k, v) => void m.set(k, v),
    removeItem: async (k) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

/**
 * A JSON document in a store with a mutex around read-modify-write, so the foreground and the background task in
 * the same JS runtime cannot lose each other's updates. A corrupt value reads as `fallback` (and is replaced on the next write).
 */
export class JsonDoc<T> {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly store: KeyValueStore,
    private readonly key: string,
    private readonly fallback: T,
    private readonly valid: (v: unknown) => v is T,
  ) {}

  async read(): Promise<T> {
    try {
      const raw = await this.store.getItem(this.key);
      if (!raw) return this.fallback;
      const parsed: unknown = JSON.parse(raw);
      return this.valid(parsed) ? parsed : this.fallback;
    } catch {
      return this.fallback;
    }
  }

  async write(value: T): Promise<void> {
    await this.store.setItem(this.key, JSON.stringify(value));
  }

  /** Serialised read-modify-write. */
  update<R>(fn: (current: T) => Promise<{ next: T; result: R }> | { next: T; result: R }): Promise<R> {
    const run = this.chain.then(async () => {
      const { next, result } = await fn(await this.read());
      await this.write(next);
      return result;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
