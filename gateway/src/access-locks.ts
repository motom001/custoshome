import { type Store, newId } from "@basis-app/server";

/**
 * The person stops one AI assistant at once, with every chat it has, or one API key, and lets it go on later (#174). Its
 * connection stays as it is: nothing has to be connected again. `PlanConfirmations` asks here before every call.
 *
 * A lock has no end of its own. It goes with the account, the connection or the key.
 */
export interface AccessLock {
  id: string;
  app: string | null;
  since: number;
}

const LOCK = "access.lock";

/** Whether the access still exists: the connection of an assistant, or an API key. */
export const stands = async (store: Store, access: string): Promise<boolean> =>
  (await store.oauth.getGrant(access)) !== null || (await store.apiKeys.get(access)) !== null;

export class AccessLocks {
  private readonly store: Store;
  private readonly clock: () => number;

  constructor(store: Store, clock: () => number) {
    this.store = store;
    this.clock = clock;
  }

  async locked(accountId: string, connection: string): Promise<boolean> {
    return (await this.store.short.get(LOCK, `${accountId}:${connection}`)) !== null;
  }

  async lock(accountId: string, connection: string, app: string | null): Promise<void> {
    const value: AccessLock = { id: newId(), app, since: this.clock() };
    await this.store.short.claim(LOCK, `${accountId}:${connection}`, null, value);
  }

  async list(accountId: string): Promise<{ connection: string; lock: AccessLock }[]> {
    const prefix = `${accountId}:`;
    const out = [];
    for (const e of await this.store.short.list(LOCK, prefix)) {
      const connection = e.key.slice(prefix.length);
      if (await stands(this.store, connection))
        out.push({ connection, lock: e.value as AccessLock });
      // Disconnected since: nothing is left to unlock.
      else await this.store.short.delete(LOCK, e.key);
    }
    return out;
  }

  async unlock(accountId: string, connection: string): Promise<void> {
    await this.store.short.delete(LOCK, `${accountId}:${connection}`);
  }

  async endAccount(accountId: string): Promise<void> {
    await this.store.short.delete(LOCK, `${accountId}:`, { prefix: true });
  }
}
