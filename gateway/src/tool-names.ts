import type { Rights } from "@basis-app/server";

export interface Title {
  en: string;
  de: string;
}

/** The system of a tool as the person knows it, with its connection where the package has several. */
export function systemOfTool(rights: Rights, tool: string): Title {
  const groups = rights.groups();
  const nameOf = (name: string) => groups.find((g) => g.name === name)?.title;
  const [system = tool, instance = ""] = tool.split(".");
  const title = nameOf(system) ?? { en: system, de: system };
  const own = instance.startsWith("@") ? nameOf(`${system}.${instance}`) : undefined;
  return own ? { en: `${title.en}: ${own.en}`, de: `${title.de}: ${own.de}` } : title;
}
