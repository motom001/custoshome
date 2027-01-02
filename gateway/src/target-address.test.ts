import { AddressBlocked } from "@basis-app/packages/addresses";
import { describe, expect, it } from "vitest";
import { openDrive } from "./storage/open.ts";
import { targetOf } from "./storage/target.ts";
import { checkTarget } from "./target-address.ts";

describe("where a connection may lead", () => {
  it("takes the home network, this machine and the internet", async () => {
    for (const host of ["127.0.0.1", "192.168.1.20", "[fd00::20]", "203.0.113.7", "1.1.1.1"])
      await expect(checkTarget(host), host).resolves.toBeUndefined();
  });

  it("refuses the data services of cloud providers, by name too", async () => {
    for (const host of ["169.254.169.254", "[fd00:ec2::254]", "0.0.0.0"])
      await expect(checkTarget(host), host).rejects.toThrow(AddressBlocked);
    const resolve = async () => [{ address: "192.168.1.20" }, { address: "169.254.169.254" }];
    await expect(checkTarget("nas.home.example", resolve)).rejects.toThrow(AddressBlocked);
  });

  it("leaves a name nobody knows to the connection itself", async () => {
    await expect(
      checkTarget("nas.home.example", () => Promise.reject(new Error("ENOTFOUND"))),
    ).resolves.toBeUndefined();
  });

  it("says so for every kind of file server", async () => {
    for (const protocol of ["sftp", "ftp", "ftps", "webdav", "nfs"] as const) {
      const target = targetOf({
        protocol,
        server: protocol === "webdav" ? "http://169.254.169.254" : "169.254.169.254",
        share: "/files",
      })!;
      await expect(openDrive(target, { saw: async () => {} } as never), protocol).rejects.toThrow(
        "This address cannot be a server of the home",
      );
    }
  });
});
