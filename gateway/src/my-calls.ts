/**
 * "My calls" in the work area: what the AI assistants and API keys of the person signed in did, and what they called
 * themselves, read from the same log as the area Calls, with the API keys they are responsible or answer for. Everyone
 * sees only these, an admin too. The lines carry the tool and its system in words, so that the list shows and the
 * search finds them, but not the steps and raw requests: those hold data of the devices and stand in the Workbench.
 */
import { type Actor, type AuditLog, type Rights, type Store, apiKeyApp } from "@basis-app/server";
import { type CallsServerOptions, createCallsServer } from "@basis-app/workbench/server";
import { MY_CALLS_BASE } from "./areas.ts";
import { type Title, systemOfTool } from "./tool-names.ts";

/** Beside the input of a call, under a name no input has. */
export const IN_WORDS = "custoshome:words";
export interface CallInWords {
  /** Missing when the tool is not there any more. */
  readonly tool?: Title;
  readonly system: Title;
  /** An admin who was signed in as this person. */
  readonly byAdmin?: true;
}

export function myCalls(options: {
  readonly store: Store;
  readonly rights: Rights;
  readonly actorOf: (request: Request) => Promise<Actor | null>;
  readonly nameOf: NonNullable<CallsServerOptions["nameOf"]>;
}) {
  const { store, rights, actorOf } = options;
  const server = createCallsServer({
    api: "/api/my",
    href: MY_CALLS_BASE,
    nameOf: options.nameOf,
    read: async (request, q) => {
      const account = (await actorOf(request))?.account;
      if (!account) return [];
      const keys = (await store.apiKeys.list()).filter(
        (k) => k.standalone && (k.accountId === account.id || k.approvers.includes(account.id)),
      );
      // `AuditLog.read` gives an admin everyone's lines.
      const lines: Awaited<ReturnType<AuditLog["read"]>> = (
        await Promise.all(
          [account.id, ...keys.map((k) => apiKeyApp(k.id))].map((actor) =>
            store.log.query({
              actor,
              action: "tool.call",
              limit: q.limit,
              ...(q.before ? { before: q.before } : {}),
            }),
          ),
        )
      )
        .flat()
        .sort((a, b) => b.seq - a.seq)
        .slice(0, q.limit);
      return lines.map((line) => {
        const { steps: _steps, raw: _raw, signedInBy, ...details } = line.details ?? {};
        const target = line.target ?? "?";
        const title = rights.info(target)?.title;
        const words: CallInWords = {
          ...(title ? { tool: { en: title.en, de: title.de } } : {}),
          system: systemOfTool(rights, target),
          ...(signedInBy ? { byAdmin: true } : {}),
        };
        return { ...line, details: { ...details, [IN_WORDS]: words } };
      });
    },
  });
  /** `GET /api/my/calls`, only in the browser of the person themselves. */
  return async (request: Request): Promise<Response | null> => {
    if (!new URL(request.url).pathname.startsWith("/api/my/")) return null;
    const actor = await actorOf(request);
    if (!actor?.account || actor.via !== "session")
      return Response.json({ error: "signed-out" }, { status: 401 });
    if (actor.signedInBy) return Response.json({ code: "forbidden" }, { status: 403 });
    return (await server.handle(request)) ?? Response.json({ error: "not-found" }, { status: 404 });
  };
}
