import type { PackageRunner, RunnablePackage } from "@basis-app/packages";
import { describe, expect, it } from "vitest";
import { connectLocalServices } from "./packages.ts";

/** Only the two methods connectLocalServices wraps, recording what reaches them. */
function fakeRunner() {
  const seen: {
    read?: (id: string) => Promise<Record<string, unknown>>;
    loaded?: readonly RunnablePackage[];
  } = {};
  const runner = {
    useSettings(read: (id: string) => Promise<Record<string, unknown>>) {
      seen.read = read;
    },
    async load(list: readonly RunnablePackage[]) {
      seen.loaded = list;
      return [];
    },
  };
  return { runner: runner as unknown as PackageRunner, seen };
}

const pkg = (id: string, confirmed?: string[]) =>
  ({
    id,
    name: id,
    version: "0.1.0",
    module: new Uint8Array(),
    code: { addresses: ["proxy"] },
    ...(confirmed ? { confirmed } : {}),
  }) as unknown as RunnablePackage;

describe("local services (#32)", () => {
  const local = { docker: { setting: "proxy", url: "http://127.0.0.1:2375" } };

  it("gives the docker package the mounted socket when its address is empty", async () => {
    const { runner, seen } = fakeRunner();
    connectLocalServices(runner, local);
    runner.useSettings(async () => ({ proxy: "" }));
    expect(await seen.read!("docker")).toEqual({ proxy: "http://127.0.0.1:2375" });
    await runner.load([pkg("docker"), pkg("omada")]);
    expect(seen.loaded![0]!.confirmed).toEqual(["http://127.0.0.1:2375"]);
    expect(seen.loaded![1]!.confirmed).toBeUndefined();
  });

  it("keeps an address the admin entered, and leaves other packages alone", async () => {
    const { runner, seen } = fakeRunner();
    connectLocalServices(runner, local);
    runner.useSettings(async () => ({ proxy: "http://192.168.1.20:2375" }));
    expect(await seen.read!("docker")).toEqual({ proxy: "http://192.168.1.20:2375" });
    expect(await seen.read!("omada")).toEqual({ proxy: "http://192.168.1.20:2375" });
    await runner.load([pkg("docker", ["http://192.168.1.20:2375"])]);
    expect(seen.loaded![0]!.confirmed).toEqual(["http://192.168.1.20:2375"]);
  });
});
