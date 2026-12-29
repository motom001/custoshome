import type { Store } from "@basis-app/server";

/** What a call to the store throws while a restore swaps the database. */
export class DatabaseClosed extends Error {
  constructor() {
    super("The database is closed while a backup is being restored.");
  }
}

/**
 * The store as something a restore can swap underneath a running CustosHome (#142). A restore replaces the database
 * file, so the connection closes before and opens again after. Everything built on the store (accounts, sessions,
 * rights, packages …) keeps the same objects; each call goes to the connection that is open at that moment.
 */
export interface ReopenableStore {
  readonly store: Store;
  /** Closes the connection; calls fail until `reopen`. */
  hold(): Promise<void>;
  reopen(): void;
}

export function reopenableStore(open: () => Store): ReopenableStore {
  let current: Store | null = open();
  const now = (): Store => {
    if (!current) throw new DatabaseClosed();
    return current;
  };
  const hold = async () => {
    const closing = current;
    current = null;
    await closing?.close();
  };

  const parts = new Map<string, object>();
  /** One part of the store (`accounts`, `settings` …) whose methods always reach the open connection. */
  const part = (name: string): object => {
    const known = parts.get(name);
    if (known) return known;
    const methods = new Map<PropertyKey, unknown>();
    const made = new Proxy(
      {},
      {
        get(_target, method) {
          if (methods.has(method)) return methods.get(method);
          const of = () => Reflect.get(now(), name) as Record<PropertyKey, unknown>;
          if (typeof of()[method] !== "function") return of()[method];
          const call = (...args: unknown[]) =>
            (of()[method] as (...a: unknown[]) => unknown)(...args);
          methods.set(method, call);
          return call;
        },
        has: (_target, method) => method in (Reflect.get(now(), name) as object),
      },
    );
    parts.set(name, made);
    return made;
  };

  const store = new Proxy({} as Store, {
    get(_target, name) {
      if (name === "close") return hold;
      if (typeof name !== "string") return undefined;
      if (parts.has(name)) return parts.get(name);
      const value: unknown = Reflect.get(now(), name);
      return value !== null && typeof value === "object" ? part(name) : value;
    },
    has: (_target, name) => name in now(),
  });

  return {
    store,
    hold,
    reopen() {
      current ??= open();
    },
  };
}
