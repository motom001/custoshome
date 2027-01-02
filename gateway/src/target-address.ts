import { lookup } from "node:dns/promises";
import { AddressBlocked, addressAllowed } from "@basis-app/packages/addresses";

/**
 * Where the connections CustosHome opens itself may lead: pass-through to an MCP server, and the servers of the file
 * packages. Packages with code of their own are checked the same way by basis-app, whose list decides: the internet,
 * the home network and this machine itself (`127.0.0.1`, for services beside CustosHome) are fine; addresses at which a
 * cloud provider hands out data of the server (`169.254.169.254` …), multicast and `0.0.0.0/8` never are.
 *
 * A name without an address passes: the connection then fails by itself, and says so better.
 */
export async function checkTarget(
  host: string,
  resolve: (host: string) => Promise<{ address: string }[]> = (name) => lookup(name, { all: true }),
): Promise<void> {
  const found = await resolve(host.replace(/^\[|\]$/gu, "")).catch(() => []);
  if (found.some((a) => !addressAllowed(a.address, true))) throw new AddressBlocked(host);
}
