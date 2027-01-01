import { AsyncLocalStorage } from "node:async_hooks";
import type { Handler, McpTool, McpTools } from "@basis-app/server";
import { wrapTools } from "./origin.ts";
import { PROPOSE_TOOL } from "./same-kind.ts";

/**
 * Plans over the REST API: a program names its plan in the header `Plan`, so that the id meets no input of a tool, and
 * reads how its plan stands from `data` and `code` instead of a sentence. `restRoutes` of `@basis-app/server` knows
 * nothing of plans; `withPlans` stands around it and adds both, in the answers and in the OpenAPI description.
 */

const HEADER = "Plan";
const PLANS = "custoshome.plan.";

/** How a plan stands, for a program. */
export interface PlanState {
  plan: string;
  state: "waiting" | "open" | "done" | "denied" | "over";
  /** Milliseconds since 1970: when the question or the plan ends. */
  until?: number;
}

/** What the answer says beside its text; with `code` it is an error. */
interface Said {
  data?: PlanState;
  status?: number;
  code?: "plan-waiting" | "plan-over" | "input";
}

const calls = new AsyncLocalStorage<{ plan: string | undefined; said?: Said }>();

/** Whether this call came over the REST API. */
export const overRest = () => calls.getStore() !== undefined;

/** The plan this call names in its header. */
export const planOfHeader = () => calls.getStore()?.plan;

/** Adds to the answer of this call; over MCP nothing happens. */
export function sayOverRest(said: Said): void {
  const call = calls.getStore();
  if (call) call.said = said;
}

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  [PROPOSE_TOOL]:
    "Hands in every step of a task, so that the person is asked once for all of them. With an API key the plan allows " +
    "exactly these calls, each with exactly the input named here, in any order and also more than once; `open` is not " +
    'possible. Name each tool by its `x-rights`, say in `purpose` what this is for, such as "Update Example App to ' +
    '2.1", and in `when` under which condition a step is taken. While the person has not answered, this answers 202 ' +
    "after up to 40 seconds: `data.plan` is the id, and custoshome.plan.status goes on waiting. 403 with the code " +
    "`person` means no. Once the plan is open, send its id in the header `Plan` with every call that belongs to it, " +
    "reading too. Any other call with this header is asked by itself, and a no ends the plan. A plan ends 15 minutes " +
    "after its last call, at the latest after two hours; close it with custoshome.plan.done.",
  [`${PLANS}status`]:
    "Waits for the person's answer to a plan, as handing it in does; later tells in `data` that it is open and until " +
    "when. A plan that is unknown or over answers 409 with the code `plan-over`.",
  [`${PLANS}done`]:
    "Closes a plan when its steps are done or no longer needed. What it allowed ends with it.",
};

/** The tools as the REST API offers them: what opens or closes a plan is a POST, described for a program. */
export function toolsForRest(tools: McpTools): McpTools {
  return wrapTools(tools, (tool: McpTool) => {
    const description = DESCRIPTIONS[tool.name];
    if (!description) return tool;
    return { ...tool, description, kind: tool.name === `${PLANS}status` ? "read" : "write" };
  });
}

const HEADER_WORDS = {
  en: "The id of an open plan this call belongs to.",
  de: "Die Kennung eines offenen Plans, zu dem dieser Aufruf gehört.",
};
const OVER_WORDS = {
  en: "The plan is unknown or over (`plan-over`), or the person has not answered yet (`plan-waiting`). Nothing has happened.",
  de: "Den Plan gibt es nicht oder nicht mehr (`plan-over`), oder die Person hat noch nicht geantwortet (`plan-waiting`). Es ist nichts geschehen.",
};

interface Operation {
  summary?: string;
  parameters?: object[];
  responses: Record<string, object>;
  "x-tool"?: string;
}

/** Says in the description how a call names its plan; nothing when this caller may hand in none. */
function describePlans(doc: { paths?: Record<string, Record<string, Operation>> }): void {
  const all = Object.values(doc.paths ?? {}).flatMap((path) => Object.values(path));
  const propose = all.find((o) => o["x-tool"] === PROPOSE_TOOL);
  if (!propose) return;
  const lang = propose.summary === "Plan einreichen" ? "de" : "en";
  const { Waiting, Person } = {
    Waiting: { $ref: "#/components/schemas/Waiting" },
    Person: { $ref: "#/components/responses/Person" },
  };
  for (const operation of all) {
    const tool = operation["x-tool"] ?? "";
    if (!tool.startsWith(PLANS))
      operation.parameters = [
        ...(operation.parameters ?? []),
        {
          name: HEADER,
          in: "header",
          required: false,
          description: HEADER_WORDS[lang],
          schema: { type: "string" },
        },
      ];
    else if (tool !== `${PLANS}done`) {
      operation.responses["202"] ??= {
        description:
          lang === "de"
            ? "Die Person hat noch nicht geantwortet."
            : "The person has not answered yet.",
        content: { "application/json": { schema: Waiting } },
      };
      operation.responses["403"] ??= Person;
    }
    operation.responses["409"] ??= {
      description: OVER_WORDS[lang],
      content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
    };
  }
}

export const withPlans =
  (handler: Handler): Handler =>
  async (request, info) => {
    const plan = request.headers.get(HEADER)?.trim() || undefined;
    const call: { plan: string | undefined; said?: Said } = { plan };
    const response = await calls.run(call, () => handler(request, info));
    if (!response) return response;
    const description = response.ok && new URL(request.url).pathname.endsWith("/openapi.json");
    if (!call.said && !description) return response;
    const body = (await response.json()) as Record<string, unknown>;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    if (!call.said) {
      describePlans(body);
      return Response.json(body, { status: response.status, headers });
    }
    const { data, code, status } = call.said;
    return code
      ? Response.json(
          { error: body.text ?? body.error, code, ...(data ? { data } : {}) },
          { status: status ?? 409, headers },
        )
      : Response.json({ ...body, ...(data ? { data } : {}) }, { status: response.status, headers });
  };
