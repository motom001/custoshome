import { suggestionsTool } from "./suggestions.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Catalogue, PackageToolHandle } from "@basis-app/packages";
import { describe, expect, it } from "vitest";
import {
  Discovery,
  checkDiscovery,
  dockerHostAddress,
  fill,
  finderTools,
  imageName,
  matches,
  parseSignKey,
  patternPort,
  privateAddress,
  rankPorts,
  sameService,
  addressOf,
  readFindings,
} from "./discovery.ts";

/** Made-up data only (ADR 0002). */
const finding = (value: string, extra: Record<string, unknown> = {}) => ({
  type: "docker.image",
  value,
  source: "container x",
  finder: "docker",
  ...extra,
});

describe("signs and findings", () => {
  it("reads a sign key", () => {
    expect(parseSignKey("docker.image:ghcr.io/motom001/ablago")).toEqual({
      type: "docker.image",
      value: "ghcr.io/motom001/ablago",
    });
    expect(parseSignKey("ssdp:urn:ses-com:device:SatIPServer:1")?.value).toBe(
      "urn:ses-com:device:SatIPServer:1",
    );
    expect(parseSignKey("smell:roses")).toBeNull();
    expect(parseSignKey("mdns:")).toBeNull();
  });

  it("checks a discovery content", () => {
    expect(
      checkDiscovery([
        { key: "mdns:_hue._tcp", name: "Hue bridge", values: { address: "https://{host}" } },
      ]),
    ).toEqual([]);
    expect(checkDiscovery({})).toEqual(["discovery must be a list of signs."]);
    expect(checkDiscovery([{ key: "x", name: "" }])).toHaveLength(2);
    expect(checkDiscovery([{ key: "mdns:_a._tcp", name: "A", values: { address: 1 } }])).toEqual([
      "sign 1: values must map setting keys to text.",
    ]);
  });

  it("compares images without tag, digest and Docker Hub defaults", () => {
    expect(imageName("ghcr.io/motom001/ablago:2.4")).toBe("ghcr.io/motom001/ablago");
    expect(imageName("docker.io/library/nginx:1.27@sha256:abc")).toBe("nginx");
    expect(imageName("registry.example.org:5000/team/app")).toBe(
      "registry.example.org:5000/team/app",
    );
    const sign = { type: "docker.image", value: "jc21/nginx-proxy-manager" };
    expect(matches(sign, finding("docker.io/jc21/nginx-proxy-manager:2.12"))).toBe(true);
    expect(matches(sign, finding("jc21/nginx-proxy-manager-beta"))).toBe(false);
    expect(
      matches({ type: "mac", value: "00:17:88" }, { ...finding("00-17-88-AA-BB-CC"), type: "mac" }),
    ).toBe(true);
  });

  it("fills host and port, and leaves out a pattern without its port", () => {
    expect(fill("http://{host}:{port}", "192.168.1.30", 8080)).toBe("http://192.168.1.30:8080");
    expect(fill("http://{host}:{port}", "192.168.1.30")).toBeNull();
    expect(fill("https://{host}", "fd00::10")).toBe("https://[fd00::10]");
  });

  it("reads the answer of a finder and drops what is not a finding", () => {
    expect(
      readFindings(
        {
          findings: [
            { type: "docker.image", value: "a/b:1", source: "container b", port: 81, host: "" },
            { type: "docker.image" },
            { type: "mdns", value: "_hue._tcp", port: 70000 },
          ],
        },
        "docker",
      ),
    ).toEqual([
      { type: "docker.image", value: "a/b:1", source: "container b", port: 81, finder: "docker" },
      { type: "mdns", value: "_hue._tcp", source: "docker", finder: "docker" },
    ]);
    expect(readFindings("nonsense", "docker")).toEqual([]);
  });

  it("finds the Docker host from the default route of a bridge network", () => {
    const dir = mkdtempSync(join(tmpdir(), "route-"));
    const route = join(dir, "route");
    // Gateway 172.18.0.1, little-endian hex as in /proc/net/route.
    writeFileSync(
      route,
      "Iface\tDestination\tGateway\tFlags\nlo0\t00000000\t010012AC\t0003\neth0\t000012AC\t00000000\t0001\n",
    );
    expect(dockerHostAddress(route)).toBe("172.18.0.1");
    // A gateway outside Docker's ranges is the router: the host network, so the host itself.
    writeFileSync(route, "Iface\tDestination\tGateway\tFlags\neth0\t00000000\t0101A8C0\t0003\n");
    expect(dockerHostAddress(route)).toBe("127.0.0.1");
    expect(dockerHostAddress(join(dir, "missing"))).toBe("127.0.0.1");
  });
});

describe("Discovery", () => {
  const catalogue = {
    format: 1,
    created: "2026-12-13T00:00:00Z",
    source: "https://example.org",
    packages: [
      {
        id: "ablago",
        name: "Ablago",
        description: "Reads Ablago.",
        de: { name: "Ablago", description: "Liest Ablago." },
        current: "0.2.0",
        versions: [
          {
            version: "0.2.0",
            contents: {
              discovery: [
                { key: "docker.image:ghcr.io/motom001/ablago", name: "Ablago container" },
              ],
            },
          },
          { version: "0.1.0", contents: {} },
        ],
      },
      {
        id: "npm",
        name: "Nginx Proxy Manager",
        description: "Reads NPM.",
        versions: [
          {
            version: "0.2.0",
            contents: {
              discovery: [{ key: "docker.image:jc21/nginx-proxy-manager", name: "NPM container" }],
            },
          },
        ],
      },
      {
        id: "docker",
        name: "Docker",
        description: "Reads Docker.",
        versions: [{ version: "0.3.0", contents: {} }],
      },
    ],
  } as unknown as Catalogue;

  const setup = (
    o: {
      installed?: string[];
      settings?: Record<string, Record<string, string>>;
      /** Addresses that answer, "host:port". */
      answer?: string[];
      /** The ablago container, as the finder names it. */
      ablago?: Record<string, unknown>;
      /** Connections per package (ADR 0004), with their settings by instance id. */
      connections?: Record<string, Record<string, Record<string, string>>>;
      dockerHosts?: string[];
      /** More findings of the same finder. */
      more?: Array<Record<string, unknown>>;
    } = {},
  ) => {
    const kept = new Map<string, unknown>();
    let runs = 0;
    const asked: Array<Record<string, unknown>> = [];
    const docker: PackageToolHandle = {
      name: "docker.discovery.findings",
      package: "docker",
      title: { en: "Findings", de: "Funde" },
      description: "",
      kind: "read",
      ...(o.dockerHosts ? { instances: o.dockerHosts.map((id) => ({ id, name: id })) } : {}),
      run: async (input) => {
        runs++;
        asked.push(input);
        return {
          text: "3 running containers.",
          data: {
            findings: [
              o.ablago ?? {
                type: "docker.image",
                value: "ghcr.io/motom001/ablago:2.4",
                source: "container ablago",
                port: 8080,
                host: "",
              },
              {
                type: "docker.image",
                value: "jc21/nginx-proxy-manager:2.12",
                source: "container proxy",
                port: 81,
                host: "",
              },
              { type: "docker.image", value: "example/weather:1.0", source: "container weather" },
              {
                type: "docker.image",
                value: "ghcr.io/motom001/custoshome:next",
                source: "container custoshome",
              },
              ...(o.more ?? []),
            ],
          },
        };
      },
    };
    const installed = o.installed ?? ["docker"];
    const discovery = new Discovery({
      manager: {
        installed: async () => installed.map((id) => ({ id, name: id, version: "0.1.0" })) as never,
        contents: async (id: string) =>
          id === "ablago"
            ? {
                discovery: [
                  {
                    key: "docker.image:ghcr.io/motom001/ablago",
                    name: "Ablago container",
                    values: { address: "http://{host}:{port}" },
                  },
                ],
              }
            : {},
        settingValues: async (id: string, instance?: string) =>
          (instance ? o.connections?.[id]?.[instance] : undefined) ?? o.settings?.[id] ?? {},
        instances: async (id: string) =>
          Object.keys(o.connections?.[id] ?? { default: {} }).map((i) => ({
            id: i,
            name: i,
            created: "",
            by: "",
          })),
      },
      catalogue: async () => catalogue,
      tools: () => (installed.includes("docker") ? [docker] : []),
      settings: {
        get: async <T>(k: string) => (kept.get(k) as T) ?? null,
        set: async (k, v) => void kept.set(k, v),
      },
      dockerSocket: true,
      dockerHost: () => "172.18.0.1",
      probe: async (host, port) =>
        (o.answer ?? ["172.18.0.1:8080", "172.18.0.1:81"]).includes(`${host}:${port}`),
      clock: () => Date.parse("2026-12-13T18:00:00Z"),
    });
    return { discovery, runs: () => runs, installed, asked };
  };

  it("suggests Docker first when the socket is mounted and no finder runs", async () => {
    const { discovery } = setup({ installed: [] });
    const v = await discovery.view();
    expect(v.finders).toEqual([]);
    expect(v.suggested.map((s) => s.package)).toEqual(["docker"]);
  });

  it("looks again by itself once Docker is installed, and lists it as set up", async () => {
    const { discovery, installed } = setup({ installed: [] });
    expect((await discovery.view()).suggested.map((s) => s.package)).toEqual(["docker"]);
    installed.push("docker");
    const v = await discovery.view();
    expect(v.finders.map((f) => f.package)).toEqual(["docker"]);
    expect(v.suggested.map((s) => s.package)).not.toContain("docker");
    expect(v.known).toContainEqual({
      package: "docker",
      name: "docker",
      where: "/var/run/docker.sock",
    });
  });

  it("reads the signs of the current version, with the German texts", async () => {
    const v = await setup().discovery.view();
    const ablago = v.suggested.find((s) => s.package === "ablago")!;
    expect(ablago.de).toEqual({ name: "Ablago", description: "Liest Ablago." });
  });

  it("leaves out the container of CustosHome itself", async () => {
    const v = await setup().discovery.view();
    expect(JSON.stringify(v)).not.toContain("motom001/custoshome");
  });

  it("counts MAC addresses no package fits per finder instead of listing each (#109)", async () => {
    const mac = (value: string) => ({ type: "mac", value, source: `client ${value}` });
    const v = await setup({
      more: [mac("02-00-5E-00-00-01"), mac("02-00-5E-00-00-02"), mac("02-00-5E-00-00-02")],
    }).discovery.view();
    expect(v.quiet).toEqual([{ finder: "docker", name: "docker", type: "mac", count: 2 }]);
    expect(v.unknown.map((u) => u.type)).not.toContain("mac");
    expect(v.unknown.map((u) => u.value)).toEqual(["example/weather:1.0"]);
    const text = (await suggestionsTool(setup({ more: [mac("02-00-5E-00-00-03")] }).discovery).run(
      {},
      { actor: {} as never, scopes: [] },
    )) as { text: string };
    expect(text.text).toContain("- docker [docker]: 1 MAC address");
    expect(text.text).not.toContain("02-00-5E");
  });

  it("gives the assistant the same suggestions as a read tool, without setting values (#107)", async () => {
    const { discovery } = setup({ installed: ["docker", "ablago"] });
    const tool = suggestionsTool(discovery);
    expect(tool.kind).toBe("read");
    const answer = (await tool.run({}, { actor: {} as never, scopes: [] })) as {
      text: string;
      data: Record<string, unknown>;
    };
    expect(answer.text).toContain("Last search: 2026-12-13T18:00:00.000Z.");
    expect(answer.text).toContain("Finders: docker.");
    expect(answer.text).toContain("the package network_discovery is not installed");
    expect(answer.text).toContain(
      "- Nginx Proxy Manager [npm]: NPM container (docker.image, 172.18.0.1:81, answers, found by docker)",
    );
    expect(answer.text).toContain("- Ablago [ablago] (installed, not yet set up for this address)");
    expect(answer.text).toContain("Found, but no package knows it:\n- example/weather:1.0");
    expect(answer.text).not.toContain("Set aside");
    expect(JSON.stringify(answer.data)).not.toContain("values");
    expect(answer.data.unknown).toContainEqual({
      type: "docker.image",
      value: "example/weather:1.0",
      source: "container weather",
      where: "",
    });
  });

  it("finds the address that answers when nothing is published, and says when none does", async () => {
    const ablago = {
      type: "docker.image",
      value: "ghcr.io/motom001/ablago:2.4",
      source: "container ablago",
      networks: [{ name: "proxy", ip: "172.20.0.7" }],
      private: [8080],
      domains: ["ablago.example.org"],
      status: "Up 2 hours (healthy)",
    };
    const v = await setup({
      installed: ["docker", "ablago"],
      ablago,
      answer: ["172.20.0.7:8080"],
    }).discovery.view();
    const s = v.suggested.find((x) => x.package === "ablago")!;
    expect([s.finding.where, s.reachable, s.status]).toEqual([
      "172.20.0.7:8080",
      true,
      "Up 2 hours (healthy)",
    ]);
    expect(s.values).toEqual({ address: "http://172.20.0.7:8080" });

    const behindProxy = await setup({
      installed: ["docker", "ablago"],
      ablago,
      answer: ["ablago.example.org:443"],
    }).discovery.view();
    const p = behindProxy.suggested.find((x) => x.package === "ablago")!;
    expect([p.finding.where, p.reachable, p.values]).toEqual([
      "ablago.example.org",
      true,
      { address: "https://ablago.example.org" },
    ]);

    const none = await setup({
      installed: ["docker", "ablago"],
      ablago,
      answer: [],
    }).discovery.view();
    const n = none.suggested.find((x) => x.package === "ablago")!;
    expect([n.finding.where, n.reachable, n.tried]).toEqual([
      "172.20.0.7:8080",
      false,
      ["172.20.0.7:8080", "ablago.example.org"],
    ]);

    // A public address is never knocked at: "not checked", not "does not answer".
    const elsewhere = await setup({
      installed: ["docker", "ablago"],
      ablago: {
        type: "docker.image",
        value: ablago.value,
        source: "x",
        host: "203.0.113.7",
        port: 8080,
      },
      answer: [],
    }).discovery.view();
    const e = elsewhere.suggested.find((x) => x.package === "ablago")!;
    expect([e.finding.where, e.reachable, e.tried]).toEqual(["203.0.113.7:8080", null, []]);
  });

  it("tries the host's own address and a web port first for a container on the host network", async () => {
    const v = await setup({
      installed: ["docker", "ablago"],
      ablago: {
        type: "docker.image",
        value: "ghcr.io/motom001/ablago:2.4",
        source: "container ablago.example.org",
        mode: "host",
        networks: [],
        private: [53, 3000, 80],
        domains: ["ablago.example.org"],
      },
      answer: ["172.18.0.1:53", "172.18.0.1:80", "ablago.example.org:443"],
    }).discovery.view();
    const s = v.suggested.find((x) => x.package === "ablago")!;
    expect([s.finding.where, s.values, s.tried]).toEqual([
      "172.18.0.1:80",
      { address: "http://172.18.0.1:80" },
      ["172.18.0.1:80"],
    ]);
    expect(rankPorts([8043], [53, 3000, 80, 443, 22])).toEqual([8043, 80, 443, 3000]);
    expect(fill("http://{host}:{port}", "192.168.1.30", 8443)).toBe("https://192.168.1.30:8443");
  });

  it("drops a finding as soon as a connection holds its address, without asking the finders", async () => {
    const settings: Record<string, Record<string, string>> = {};
    const { discovery, runs } = setup({ installed: ["docker", "ablago"], settings });
    expect((await discovery.view()).suggested.map((s) => s.package)).toEqual(["ablago", "npm"]);
    settings.ablago = { address: "http://172.18.0.1:8080" };
    expect((await discovery.view()).suggested.map((s) => s.package)).toEqual(["npm"]);
    expect(runs()).toBe(1);
  });

  it("knows a finding on the Docker host from the address of the host in the home", async () => {
    const v = await setup({
      installed: ["docker", "ablago"],
      settings: { ablago: { address: "http://192.168.1.30:8080/" } },
    }).discovery.view();
    expect(v.suggested.map((s) => s.package)).toEqual(["npm"]);
    expect(addressOf("https://omada.example.org")).toEqual({
      host: "omada.example.org",
      port: 443,
    });
    expect(addressOf("192.168.1.30:8043")).toEqual({ host: "192.168.1.30", port: 8043 });
    const onHost = { host: "172.18.0.1", port: 8043, kind: "published" } as const;
    expect(sameService(onHost, "https://192.168.1.30:8043")).toBe(true);
    expect(sameService(onHost, "https://192.168.1.30:8443")).toBe(false);
    // An address alone names no port: the usual one is meant.
    expect(sameService({ ...onHost, host: "192.168.1.30" }, " 192.168.1.30 ")).toBe(true);
    expect(sameService({ ...onHost, host: "192.168.1.30" }, "192.168.1.31")).toBe(false);
    expect(sameService({ ...onHost, kind: "network" }, "https://192.168.1.30:8043")).toBe(false);
    expect(
      sameService(
        { host: "omada.example.org", port: 443, kind: "domain" },
        "https://OMADA.example.org/",
      ),
    ).toBe(true);
  });

  it("knocks only on private addresses", () => {
    expect(["10.0.0.1", "172.20.0.7", "192.168.1.20", "127.0.0.1"].every(privateAddress)).toBe(
      true,
    );
    expect(["8.8.8.8", "172.32.0.1", "example.org"].some(privateAddress)).toBe(false);
    expect(patternPort("https://{host}:8043")).toBe(8043);
    expect(patternPort("http://{host}:{port}")).toBeUndefined();
  });

  it("matches the containers against the catalogue, with where they were found", async () => {
    const { discovery } = setup();
    const v = await discovery.view();
    expect(v.finders).toEqual([{ package: "docker", ok: true, text: "3 running containers." }]);
    expect(v.suggested.map((s) => [s.package, s.finding.where, s.installed, s.values])).toEqual([
      ["ablago", "172.18.0.1:8080", false, null],
      ["npm", "172.18.0.1:81", false, null],
    ]);
    expect(v.unknown.map((u) => u.value)).toEqual(["example/weather:1.0"]);
  });

  it("shows the address to enter once the package is installed, and knows an address already set", async () => {
    const fresh = await setup({ installed: ["docker", "ablago"] }).discovery.view();
    const ablago = fresh.suggested.find((s) => s.package === "ablago")!;
    expect(ablago.installed).toBe(true);
    expect(ablago.values).toEqual({ address: "http://172.18.0.1:8080" });

    const set = await setup({
      installed: ["docker", "ablago"],
      settings: { ablago: { address: "http://172.18.0.1:8080", api_key: "made-up" } },
    }).discovery.view();
    expect(set.suggested.map((s) => s.package)).toEqual(["npm"]);
    expect(set.known).toEqual([
      { package: "docker", name: "docker", where: "/var/run/docker.sock" },
      { package: "ablago", name: "Ablago", where: "172.18.0.1:8080" },
    ]);
  });

  it("asks each Docker host on its own, and knows an address set in any connection", async () => {
    const { discovery, asked } = setup({
      installed: ["docker", "ablago"],
      dockerHosts: ["default", "nas"],
      connections: { ablago: { default: {}, office: { address: "http://172.18.0.1:8080" } } },
    });
    const v = await discovery.view();
    expect(asked).toEqual([{ instance: "default" }, { instance: "nas" }]);
    expect(v.known).toContainEqual({ package: "ablago", name: "Ablago", where: "172.18.0.1:8080" });
  });

  it("hides a suggestion and shows it again, without asking the finders again", async () => {
    const { discovery, runs } = setup();
    await discovery.view();
    const hidden = await discovery.hide("npm|container proxy|jc21/nginx-proxy-manager:2.12", true);
    expect(hidden.suggested.map((s) => s.package)).toEqual(["ablago"]);
    expect(hidden.hidden.map((s) => s.package)).toEqual(["npm"]);
    const shown = await discovery.hide("npm|container proxy|jc21/nginx-proxy-manager:2.12", false);
    expect(shown.suggested.map((s) => s.package)).toEqual(["ablago", "npm"]);
    expect(runs()).toBe(1);
    await discovery.view(true);
    expect(runs()).toBe(2);
  });

  it("checks the content kind before an install", () => {
    const kind = setup().discovery.kind();
    expect(
      kind.check?.([{ key: "nope", name: "x" }], { id: "a", name: "A", version: "1.0.0" }),
    ).toHaveLength(1);
    expect(
      kind.preview?.([{ key: "mdns:_hue._tcp", name: "Hue bridge" }], null, {
        id: "hue",
        name: "Hue",
        version: "1.0.0",
      }),
    ).toEqual({ added: ["Hue bridge"], changed: [], removed: [] });
  });

  it("keeps only finder tools at hand", () => {
    const f = finderTools();
    const tool = (name: string) => ({ name }) as PackageToolHandle;
    f.add(tool("docker.containers.list"));
    f.add(tool("docker.discovery.findings"));
    expect(f.list().map((t) => t.name)).toEqual(["docker.discovery.findings"]);
    f.remove("docker.discovery.findings");
    expect(f.list()).toEqual([]);
  });
});
