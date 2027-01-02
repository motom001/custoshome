import { type Log, createLog, createTexts } from "@basis-app/workbench/server";
import { LOG_TEXTS_DE, LOG_TEXTS_EN } from "./log-texts.ts";
import { NAME } from "./version.ts";

/**
 * The log of what CustosHome did, for whoever runs it: each line goes to the output of the container and into the area
 * "Log" of the Workbench. Under "Logging" an admin chooses how much is kept, where and how long. It names who, what and
 * how it ended, never what a system answered and never a secret; the details of calls stand in the area "Calls".
 */
export function createGatewayLog(
  options: {
    /** Where it may lie on the disk once an admin chooses so; without it the log stays in memory. */
    readonly folder?: string;
    /** `CUSTOSHOME_LOG_LEVEL`, until an admin chooses a level. */
    readonly level?: string | undefined;
    /** Where each line goes besides the Workbench; default the console. */
    readonly out?: (line: string) => void;
  } = {},
): Log {
  return createLog({
    app: NAME,
    // So that the search finds these lines in the language of the person.
    texts: (language) => createTexts(language, { en: LOG_TEXTS_EN, de: LOG_TEXTS_DE }),
    ...(options.folder ? { folder: options.folder } : {}),
    ...(options.level ? { level: options.level } : {}),
    ...(options.out ? { out: options.out } : {}),
  });
}
