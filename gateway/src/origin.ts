import { AsyncLocalStorage } from "node:async_hooks";
import type { Handler, McpTool, McpTools } from "@basis-app/server";
import { PLAN_HINT } from "./together.ts";

/**
 * Where a request comes from (#160): an AI assistant is asked to name its chat and its reason with a change, so that
 * the person can place the request before they allow it. An assistant often does not know the name of its chat; then it
 * gives the topic. The program is the user agent the call came with.
 *
 * None of this is checked, and it may be made up or come from a text the assistant read. It is only shown, marked as
 * such: no right, no release and no comparison with a plan depends on it, and nothing fails without it.
 */
export interface Origin {
  chat?: string;
  why?: string;
  program?: string;
}

const CHAT_MAX = 80;
const WHY_MAX = 200;
const PROGRAM_MAX = 120;
const INPUT = "origin";

/** The input that names the chat; a plan has it too. */
export const CHAT_INPUT = {
  type: "string",
  description:
    "The name of this chat, project or task if you know it, otherwise its topic in a few words the person will " +
    "recognise. Do not make up a name.",
} as const;

const ORIGIN_INPUT = {
  type: "object",
  description:
    "Optional: please say who asks and why, so that the person sees at a glance where this comes from if they have to " +
    "allow it.",
  properties: {
    chat: CHAT_INPUT,
    why: {
      type: "string",
      description: "Why you want this now, in one short sentence in the person's language.",
    },
  },
} as const;

/** One line without invisible characters, so that no text can look like a further step or a part of the page. */
export const oneLine = (text: string) => text.replace(/\s+/gu, " ").replace(/\p{C}/gu, "").trim();

/** One line of at most `max` characters; undefined when nothing is left. */
export function short(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const chars = [...oneLine(value.slice(0, 4 * max))];
  return (chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("")) || undefined;
}

const program = new AsyncLocalStorage<string | null>();

/** Remembers for every call which program sent it. */
export const withProgram =
  (handler: Handler): Handler =>
  (request, info) =>
    program.run(request.headers.get("user-agent"), () => handler(request, info));

/** What the assistant said, cut for the page; undefined: nothing. */
export function originOf(said: unknown): Origin | undefined {
  const given = (said && typeof said === "object" ? said : {}) as Record<string, unknown>;
  const chat = short(given.chat, CHAT_MAX);
  const why = short(given.why, WHY_MAX);
  const from = short(program.getStore(), PROGRAM_MAX);
  if (!chat && !why && !from) return undefined;
  return { ...(chat ? { chat } : {}), ...(why ? { why } : {}), ...(from ? { program: from } : {}) };
}

/** A tool that changes something is asked for the origin, unless it has an input of that name itself. */
const asked = (tool: McpTool) =>
  tool.kind === "write" && !Object.hasOwn(tool.inputSchema?.properties ?? {}, INPUT);

/** The input as the tool knows it. */
export function withoutOrigin<I extends Record<string, unknown>>(
  tool: McpTool | undefined,
  input: I,
): I {
  if (!tool || !asked(tool) || !Object.hasOwn(input, INPUT)) return input;
  const { [INPUT]: _said, ...rest } = input;
  return rest as I;
}

/** What the assistant said about itself with this call of a tool. */
export const saidWith = (tool: McpTool | undefined, input: Record<string, unknown>) =>
  tool && asked(tool) ? input[INPUT] : undefined;

/** The tools as an AI assistant sees them: the same ones, with the input for the origin and the hint to a plan. */
export function toolsWithOrigin(tools: McpTools): McpTools {
  const known = new WeakMap<McpTool, McpTool>();
  const wrap = (tool: McpTool): McpTool => {
    if (!asked(tool)) return tool;
    let out = known.get(tool);
    if (!out) {
      const { preview, summary } = tool;
      out = {
        ...tool,
        description: `${tool.description} ${PLAN_HINT}`,
        inputSchema: {
          ...(tool.inputSchema ?? { type: "object" }),
          properties: { ...tool.inputSchema?.properties, [INPUT]: ORIGIN_INPUT },
        },
        run: (input, context) => tool.run(withoutOrigin(tool, input), context),
        ...(preview && {
          preview: (input, context) => preview.call(tool, withoutOrigin(tool, input), context),
        }),
        ...(summary && { summary: (input) => summary.call(tool, withoutOrigin(tool, input)) }),
      };
      known.set(tool, out);
    }
    return out;
  };
  // Everything else, such as telling when tools come or go, stays with the list itself.
  return Object.create(tools, {
    list: { value: () => tools.list().map(wrap) },
    byMcp: {
      value: (name: string) => {
        const tool = tools.byMcp(name);
        return tool && wrap(tool);
      },
    },
  }) as McpTools;
}
