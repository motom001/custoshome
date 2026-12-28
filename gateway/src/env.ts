/**
 * Environment variables of CustosHome (#37). Every one starts with `CUSTOSHOME_`, so it cannot clash with variables
 * of the host or of another program. The old names without prefix still work for a while, with a warning.
 */
export const ENV_PREFIX = "CUSTOSHOME_";

/** The names CustosHome reads; the old name of each is the same without the prefix. */
export const ENV_NAMES = [
  "PUBLIC_URL",
  "ADMIN_EMAIL",
  "PORT",
  "DATA_DIR",
  "TRUST_PROXY",
  "SITE_DIR",
  "DOCKER_SOCKET",
  "DOCKER_BRIDGE_PORT",
  "DOCKER_REMOVE_IMAGES",
  "HOST",
  "BACKUP_DIR",
] as const;
export type EnvName = (typeof ENV_NAMES)[number];
/** New names without an old one: a plain `HOST` is set by many systems and means something else. */
const NO_OLD_NAME: ReadonlySet<EnvName> = new Set(["HOST", "BACKUP_DIR", "DOCKER_REMOVE_IMAGES"]);

/** Reads `CUSTOSHOME_<name>`, else the old `<name>` with a warning; empty counts as not set. */
export function envSetting(
  name: EnvName,
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = console.warn,
): string | undefined {
  const value = env[ENV_PREFIX + name]?.trim();
  if (value) return value;
  if (NO_OLD_NAME.has(name)) return undefined;
  const old = env[name]?.trim();
  if (!old) return undefined;
  warn(
    `${name} is an old name: use ${ENV_PREFIX}${name}. The old name stops working in a later version.`,
  );
  return old;
}
