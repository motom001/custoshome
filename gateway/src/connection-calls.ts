import type {
  HistoryLine,
  Logger,
  PackageRef,
  PackageRunner,
  PackageState,
  PackageUsage,
  Store,
} from "@basis-app/packages";

/** Lines kept per package, and for how long; the same as the runner keeps for packages with code. */
const LINES = 2000;
const DAYS = 30;
const DAY_MS = 86_400_000;
const keyOf = (id: string) => `connections.calls.${id}`;

export interface ConnectionCall {
  /** What was asked, never with what. */
  name: string;
  ok: boolean;
  ms: number;
  /** Why it failed, in words of CustosHome: never an answer of the system. */
  error?: string;
  instance?: string;
}

interface Known {
  pkg: PackageRef;
  /** Several connections: only then a line says which one, as the Workbench expects it. */
  many: boolean;
  lines: HistoryLine[];
}

/**
 * The last calls and tests of the packages without code (#195): passed-through MCP servers and files on servers.
 *
 * The Workbench marks a connection by the lines of the package runner, which knows only packages with code. CustosHome
 * talks to the others itself, so it writes down here how that went. `ok` is about the connection: a system that
 * answers "no such file" is reached.
 */
export class ConnectionCalls {
  private readonly store: Store;
  private readonly logger: Logger;
  private readonly known = new Map<string, Known>();
  private readonly loading = new Map<string, Promise<void>>();
  private saving: Promise<void> = Promise.resolve();
  private readonly waiting = new Set<string>();

  constructor(o: { store: Store; logger: Logger }) {
    this.store = o.store;
    this.logger = o.logger;
  }

  /** A package without code is there, or has a new version; its lines come back after a restart. */
  async add(pkg: PackageRef, many = false): Promise<void> {
    const ref = { id: pkg.id, name: pkg.name, version: pkg.version };
    const there = this.known.get(pkg.id);
    if (there) {
      there.pkg = ref;
      there.many = many;
      return;
    }
    let loading = this.loading.get(pkg.id);
    if (!loading) {
      loading = this.store
        .get<HistoryLine[]>(keyOf(pkg.id))
        .catch(() => undefined)
        .then((lines) => {
          // Removed while its lines were read: it stays away.
          if (this.loading.get(pkg.id) === loading)
            this.known.set(pkg.id, { pkg: ref, many, lines: Array.isArray(lines) ? lines : [] });
        })
        .finally(() => {
          if (this.loading.get(pkg.id) === loading) this.loading.delete(pkg.id);
        });
      this.loading.set(pkg.id, loading);
    }
    await loading;
  }

  remove(id: string): Promise<void> {
    this.known.delete(id);
    this.loading.delete(id);
    return this.save(id);
  }

  note(id: string, call: ConnectionCall): void {
    const there = this.known.get(id);
    if (!there) return;
    const { name, ok, ms, error, instance } = call;
    there.lines.push({
      at: new Date().toISOString(),
      kind: "call",
      call: "action",
      name,
      ok,
      ms,
      text: `${name} ${ok ? "ok" : "failed"} in ${ms} ms`,
      ...(error ? { error } : {}),
      ...(instance && there.many ? { instance } : {}),
    });
    there.lines = trimmed(there.lines);
    void this.save(id);
  }

  states(): PackageState[] {
    return [...this.known.values()].map(({ pkg, lines }) => ({
      ...pkg,
      loaded: true,
      error: null,
      account: null,
      events: [],
      calls: lines.length,
      failures: lines.filter((l) => l.ok === false).length,
      lastCall: lines.at(-1)?.at ?? null,
      history: [...lines],
    }));
  }

  usage(id: string, days: number, limits: PackageUsage["limits"]): PackageUsage | null {
    const there = this.known.get(id);
    if (!there) return null;
    const from = new Date(Date.now() - days * DAY_MS).toISOString();
    const calls = there.lines.filter((l) => l.at >= from);
    const ms = calls.map((c) => c.ms ?? 0);
    return {
      days,
      calls: calls.length,
      perDay: Math.round((calls.length / days) * 10) / 10,
      failures: calls.filter((c) => c.ok === false).length,
      msMean: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null,
      msMax: ms.length ? Math.max(...ms) : null,
      memoryMaxMB: null,
      limitTime: 0,
      limitMemory: 0,
      limits,
      events: { delivered: 0, open: 0 },
    };
  }

  /** One write at a time; calls that come meanwhile share the next one. A failing store never breaks a call. */
  private save(id: string): Promise<void> {
    if (this.waiting.has(id)) return this.saving;
    this.waiting.add(id);
    this.saving = this.saving
      .then(() => {
        this.waiting.delete(id);
        return this.store.set(keyOf(id), this.known.get(id)?.lines);
      })
      .catch((error: unknown) =>
        this.logger.warn("Calls of a connection not saved", {
          package: id,
          reason: error instanceof Error ? error.name : "error",
        }),
      );
    return this.saving;
  }
}

/** Without old lines, except the last one of each connection: a quiet connection does not become an untested one. */
function trimmed(lines: HistoryLine[]): HistoryLine[] {
  const oldest = new Date(Date.now() - DAYS * DAY_MS).toISOString();
  const last = new Map(lines.map((l) => [l.instance ?? "", l]));
  return lines.filter(
    (l, i) => (i >= lines.length - LINES && l.at >= oldest) || last.get(l.instance ?? "") === l,
  );
}

/** The runner as the Workbench asks it, with the packages without code beside those it runs. */
export function withConnectionCalls(
  runner: Pick<PackageRunner, "states" | "usage" | "limits">,
  calls: ConnectionCalls | undefined,
) {
  return {
    states: (): PackageState[] => {
      const own = runner.states();
      const ids = new Set(own.map((s) => s.id));
      return [...own, ...(calls?.states() ?? []).filter((s) => !ids.has(s.id))];
    },
    usage: (id: string, days = 7): PackageUsage | null =>
      runner.usage(id, days) ??
      // The page says "the same for all packages", so these are the limits of the runner.
      calls?.usage(id, days, { ...runner.limits, parallel: PARALLEL }) ??
      null,
  };
}

/** Calls at once over all packages, as the runner has it unless told otherwise. */
const PARALLEL = 2;
