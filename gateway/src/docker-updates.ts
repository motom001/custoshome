import { type IncomingMessage, request } from "node:http";
import { lookup } from "node:dns/promises";
import { readFileSync } from "node:fs";

/**
 * Narrow steps for updating a container: pull an image, move a container to it, bring the old container back, remove
 * the kept old one, and say how far a step is. When to do what, backing up and checking is the business of whoever
 * calls; CustosHome offers the steps, decides under Rights who may take them, and guards what they can do.
 *
 * A caller names a container and at most a tag. The repository of the image, mounts, ports, rights and everything else
 * come from the container that runs: nobody can bring in a foreign image or another setting, because whoever may choose
 * those is root on the host. Out of reach are CustosHome itself and the reverse proxy it is reached through.
 *
 * The old container stays, stopped, as `<name>-custoshome-old`. What links the two is a label on the new one, so Docker
 * holds the whole state and a restart of CustosHome in the middle of a step is put right with `recover`.
 */

/** On the new container: the id of the old one that is kept. */
const PREVIOUS = "custoshome.previous";
const OLD = "-custoshome-old";
/** A new container that is not in place yet, or one that is on its way out. */
const NEW = "-custoshome-new";

const NAME = "[A-Za-z0-9][A-Za-z0-9_.-]{0,127}";
const STEP = new RegExp(`^/custoshome/containers/(${NAME})/(pull|replace|restore|forget)$`, "u");
const STATUS = "/custoshome/updates";
const TAG = /^\w[\w.-]{0,127}$/u;
const PULL_QUIET_MS = 5 * 60_000;
const JOBS_KEPT = 20;

/** Images that answer for other apps: without them nobody reaches CustosHome to say yes, or to go back. */
const PROXIES =
  /(^|\/)(nginx-proxy-manager|nginx-proxy|traefik|caddy|swag|haproxy|cloudflared|zoraxy|npmplus)(-[\w.-]+)?$/u;
/** Web servers that may be the reverse proxy; only port 443 tells. */
const WEB_SERVERS = /(^|\/)(nginx|openresty|angie|httpd|apache|envoy)(-[\w.-]+)?$/u;
/** They take port 443 for encrypted DNS or their own page, and pass nothing on to other apps. */
const DNS_SERVERS =
  /(^|\/)(adguardhome|adguard-home|pihole|pi-hole|dns-server|blocky|unbound|bind9|coredns)$/u;
/** Each container has an address of its own there, and published ports have no effect. */
const OWN_ADDRESS = new Set(["macvlan", "ipvlan"]);

export type Step = "pull" | "replace" | "restore" | "forget";

export interface Job {
  id: number;
  step: Step;
  container: string;
  image: string | null;
  state: "running" | "done" | "failed";
  /** What happens right now, or why it failed. */
  says: string;
  started: string;
  ended: string | null;
}

/** What a step would do; the same for the preview and for the answer. */
export interface Plan {
  step: Step;
  container: string;
  /** The image the container was made from, and what it moves to. */
  image: string | null;
  to: string | null;
  /** Ids of the images, where they are known. */
  image_id: string | null;
  to_id: string | null;
  /** The name under which the old container is kept. */
  kept: string | null;
  /** What the person should know before a yes; null when there is nothing. */
  hint: string | null;
}

/** Why a step is not taken; the message goes to the caller. */
export class NotTaken extends Error {
  readonly status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

type Json = Record<string, unknown>;

interface Endpoint {
  NetworkID?: string;
  Aliases?: string[] | null;
  Links?: string[] | null;
  IPAMConfig?: Json | null;
  DriverOpts?: Json | null;
  MacAddress?: string;
  IPAddress?: string;
  GwPriority?: number;
}
interface Mount {
  Type?: string;
  Name?: string;
  Destination?: string;
  RW?: boolean;
}
interface HostConfig extends Json {
  NetworkMode?: string;
  UTSMode?: string;
  AutoRemove?: boolean;
  RestartPolicy?: Json;
  Binds?: string[] | null;
  Mounts?: (Json & { Type?: string; Source?: string; Target?: string })[] | null;
  Links?: string[] | null;
  PortBindings?: Record<string, { HostPort?: string }[] | null> | null;
}
interface Config extends Json {
  Image?: string;
  Hostname?: string;
  MacAddress?: string;
  Env?: string[] | null;
  Labels?: Record<string, string> | null;
  Volumes?: Json | null;
  ExposedPorts?: Json | null;
  StopTimeout?: number | null;
}
export interface Container {
  Id: string;
  Name: string;
  Image: string;
  Config: Config;
  HostConfig: HostConfig;
  Mounts?: Mount[] | null;
  State?: { Running?: boolean; Paused?: boolean; Status?: string };
  NetworkSettings?: { Networks?: Record<string, Endpoint> | null };
}
interface Listed {
  Id: string;
  Names?: string[] | null;
  Image?: string;
  State?: string;
  Status?: string;
  Labels?: Record<string, string> | null;
  HostConfig?: { NetworkMode?: string };
}

const nameOf = (c: Container) => c.Name.replace(/^\//u, "");
const namesOf = (c: Listed) => (c.Names ?? []).map((n) => n.replace(/^\//u, ""));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The address older versions of Docker make from the IP address. */
const macOf = (ip = "") =>
  ["02", "42", ...ip.split(".").map((n) => Number(n).toString(16).padStart(2, "0"))].join(":");

/** `ghcr.io/example/app:1.2@sha256:…` as repository and tag; null when the container only names an id. */
export function splitImage(image: string): { repository: string; tag: string | null } | null {
  if (/^(sha256:)?[0-9a-f]{64}$/u.test(image)) return null;
  const [plain = "", digest] = image.split("@");
  const at = plain.lastIndexOf(":");
  if (at > plain.lastIndexOf("/"))
    return { repository: plain.slice(0, at), tag: plain.slice(at + 1) };
  return { repository: plain, tag: digest ? null : "latest" };
}

/**
 * The same container with another image. What the old image brought itself (its variables, command, labels …) is left
 * out, so that the new image brings its own; what somebody set stays. Volumes without a name go along by their id,
 * otherwise their data would stay behind.
 */
export function sameWithImage(
  old: Container,
  imageConfig: Config,
  image: string,
): { body: Json; networks: [string, Json][] } {
  const config: Config = { ...old.Config, Image: image };
  const host: HostConfig = { ...old.HostConfig };
  const mode = host.NetworkMode ?? "default";

  if (same(config.Entrypoint, imageConfig.Entrypoint)) {
    delete config.Entrypoint;
    // A command without an entrypoint of its own belongs to the entrypoint of the image.
    if (same(config.Cmd, imageConfig.Cmd)) delete config.Cmd;
  }
  for (const key of ["WorkingDir", "User", "Healthcheck", "StopSignal", "Shell"])
    if (same(config[key], imageConfig[key])) delete config[key];
  delete config.OnBuild;
  delete config.ArgsEscaped;
  const env = new Set(imageConfig.Env ?? []);
  config.Env = (config.Env ?? []).filter((e) => !env.has(e));
  const labels = Object.entries(config.Labels ?? {}).filter(
    ([k, v]) => imageConfig.Labels?.[k] !== v && k !== PREVIOUS,
  );
  config.Labels = { ...Object.fromEntries(labels), [PREVIOUS]: old.Id };
  config.ExposedPorts = {
    ...Object.fromEntries(
      Object.entries(config.ExposedPorts ?? {}).filter(([p]) => !imageConfig.ExposedPorts?.[p]),
    ),
    ...Object.fromEntries(Object.keys(host.PortBindings ?? {}).map((p) => [p, {}])),
  };

  // The name Docker gave by itself, or one that the network mode does not allow.
  if (
    config.Hostname === old.Id.slice(0, 12) ||
    mode === "host" ||
    mode.startsWith("container:") ||
    host.UTSMode === "host"
  )
    delete config.Hostname;
  if (mode.startsWith("container:")) {
    delete config.ExposedPorts;
    delete config.MacAddress;
  }

  const mounted = (old.Mounts ?? []).filter((m) => m.Type === "volume" && m.Name && m.Destination);
  const byDestination = new Map(mounted.map((m) => [m.Destination!, m]));
  host.Mounts = (host.Mounts ?? []).map((m) =>
    m.Type === "volume" && !m.Source && byDestination.has(m.Target ?? "")
      ? { ...m, Source: byDestination.get(m.Target!)!.Name! }
      : m,
  );
  const named = new Set([
    ...(host.Binds ?? []).map((b) => b.split(":")[1]),
    ...host.Mounts.map((m) => m.Target),
  ]);
  const unnamed = mounted.filter((m) => !named.has(m.Destination));
  host.Binds = [
    ...(host.Binds ?? []),
    ...unnamed.map((m) => `${m.Name}:${m.Destination}${m.RW === false ? ":ro" : ""}`),
  ];
  // Every volume is a mount by now; the ones the new image adds come with it.
  delete config.Volumes;
  // "/db:/app/database" as Docker shows it, "db:database" as it takes it.
  if (host.Links?.length)
    host.Links = host.Links.map((l) => {
      const [from = "", to = ""] = l.split(":");
      return `${from.replace(/^\//u, "")}:${to.split("/").at(-1)}`;
    });

  const networks: [string, Json][] = [];
  const own = !["host", "none"].includes(mode) && !mode.startsWith("container:");
  if (own)
    for (const [name, e] of Object.entries(old.NetworkSettings?.Networks ?? {})) {
      const main = name === mode || e.NetworkID === mode;
      const endpoint: Json = {};
      if (e.IPAMConfig) endpoint.IPAMConfig = e.IPAMConfig;
      if (e.DriverOpts) endpoint.DriverOpts = e.DriverOpts;
      if (e.GwPriority) endpoint.GwPriority = e.GwPriority;
      if (e.Links?.length) endpoint.Links = e.Links;
      const aliases = (e.Aliases ?? []).filter((a) => a !== old.Id.slice(0, 12));
      // The default bridge knows no aliases.
      if (aliases.length && name !== "bridge") endpoint.Aliases = aliases;
      // Docker does not say whether somebody chose the address, so it stays; only one made from the IP address may
      // belong to another container by now.
      if (e.MacAddress && e.MacAddress !== macOf(e.IPAddress)) endpoint.MacAddress = e.MacAddress;
      networks.push([name, endpoint]);
      if (main) networks.unshift(networks.pop()!);
    }
  const [first] = networks;
  return {
    body: {
      ...config,
      HostConfig: host,
      ...(first && Object.keys(first[1]).length
        ? { NetworkingConfig: { EndpointsConfig: { [first[0]]: first[1] } } }
        : {}),
    },
    networks,
  };
}

/** The id of the container this process runs in, from its own mounts; null outside a container. */
export function ownContainer(mounts?: string): string | null {
  try {
    const text = mounts ?? readFileSync("/proc/self/mountinfo", "utf8");
    return /\/containers\/([0-9a-f]{64})\/(?:hostname|hosts|resolv\.conf)/u.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}

export interface DockerUpdatesOptions {
  socket: string;
  timeoutMs?: number;
  /** The container of CustosHome itself; found by itself when left out. */
  self?: string | null;
  /** The addresses of a host name; the DNS of the system when left out. */
  resolve?: (host: string) => Promise<string[]>;
}

const addressesOf = async (host: string) =>
  (await lookup(host, { all: true })).map((a) => a.address);
/** DNS that does not answer must not hold up a step. */
const RESOLVE_MS = 3000;

export class DockerUpdates {
  private readonly socket: string;
  private readonly timeout: number;
  private readonly self: string | null;
  private readonly resolve: (host: string) => Promise<string[]>;
  /** The address people open CustosHome at, once it is known; the proxy is who answers there. */
  publicUrl: string | undefined;
  private jobs: Job[] = [];
  private last = 0;
  /** One step at a time, from its checks on: two could take the same container apart. */
  private busy = false;
  private working: Promise<void> = Promise.resolve();

  constructor(o: DockerUpdatesOptions) {
    this.socket = o.socket;
    this.timeout = o.timeoutMs ?? 30_000;
    this.self = o.self === undefined ? ownContainer() : o.self;
    this.resolve = o.resolve ?? addressesOf;
  }

  /** Whether a path is one of these steps; everything else is the reading list's. */
  static takes(url: string | undefined): boolean {
    return (url ?? "").startsWith("/custoshome/");
  }

  /** GET says what a step would do, POST takes it; the state of all steps is read at `/custoshome/updates`. */
  async answer(
    method: string | undefined,
    url: string,
  ): Promise<{ status: number; body: unknown }> {
    try {
      const [path = "", query = ""] = url.split("?");
      if (path === STATUS && method === "GET" && !query)
        return { status: 200, body: await this.status() };
      const [, container, step] = STEP.exec(path) ?? [];
      if (!container || !step || (method !== "GET" && method !== "POST"))
        return { status: 403, body: { message: "refused by CustosHome: no such step" } };
      const params = new URLSearchParams(query);
      const tag = params.get("tag");
      if ([...params.keys()].some((k) => k !== "tag") || (tag !== null && !TAG.test(tag)))
        return { status: 400, body: { message: "refused by CustosHome: not a tag" } };
      if (method === "GET")
        return { status: 200, body: (await this.check(step as Step, container, tag)).plan };
      return { status: 202, body: await this.take(step as Step, container, tag) };
    } catch (error) {
      if (error instanceof NotTaken)
        return { status: error.status, body: { message: error.message } };
      return { status: 502, body: { message: `Docker did not answer: ${said(error)}` } };
    }
  }

  /** Resolves when no step runs any more. */
  async idle(): Promise<void> {
    await this.working;
  }

  /**
   * Puts right what a restart of CustosHome left half done: the old container gets its name back and runs again.
   * Returns the names.
   */
  async recover(): Promise<string[]> {
    if (this.busy) return [];
    this.busy = true;
    const done: string[] = [];
    try {
      for (const c of await this.list()) {
        const name = namesOf(c).find((n) => n.endsWith(NEW));
        const previous = c.Labels?.[PREVIOUS];
        if (!name || !previous) continue;
        const place = name.slice(0, -NEW.length);
        await this.goBack(place, c.Id, previous);
        done.push(place);
      }
    } finally {
      this.busy = false;
    }
    return done;
  }

  private async status() {
    const all = await this.list();
    const kept = [];
    for (const c of all) {
      const old = all.find((o) => o.Id === c.Labels?.[PREVIOUS]);
      const name = namesOf(c)[0];
      if (!old || !name) continue;
      kept.push({
        container: name.endsWith(NEW) ? name.slice(0, -NEW.length) : name,
        image: c.Image ?? null,
        // Whether the new one runs well is for the caller to judge; this is what Docker says.
        state: c.State ?? null,
        status: c.Status ?? null,
        kept: namesOf(old)[0] ?? null,
        kept_image: old.Image ?? null,
      });
    }
    return { jobs: this.jobs.toReversed(), kept };
  }

  private async take(step: Step, container: string, tag: string | null) {
    if (this.busy)
      throw new NotTaken(
        "Another step is still running. Look at its state and try again after it.",
      );
    this.busy = true;
    let checked: Awaited<ReturnType<DockerUpdates["check"]>>;
    try {
      checked = await this.check(step, container, tag);
    } catch (error) {
      this.busy = false;
      throw error;
    }
    const { plan, run } = checked;
    const job: Job = {
      id: ++this.last,
      step,
      container: plan.container,
      image: plan.to,
      state: "running",
      says: "started",
      started: new Date().toISOString(),
      ended: null,
    };
    this.jobs = [...this.jobs, job].slice(-JOBS_KEPT);
    this.working = run((says) => (job.says = says))
      .then(
        (says) => Object.assign(job, { state: "done", says }),
        (error: unknown) => Object.assign(job, { state: "failed", says: said(error) }),
      )
      .then(() => {
        job.ended = new Date().toISOString();
        this.busy = false;
      });
    return { ...plan, job: job.id };
  }

  /** Everything that speaks against a step, before anything happens. */
  private async check(
    step: Step,
    asked: string,
    tag: string | null,
  ): Promise<{ plan: Plan; run: (tell: (says: string) => void) => Promise<string> }> {
    if (step === "restore" || step === "forget") return this.checkKept(step, asked);
    const old = await this.container(asked);
    const name = nameOf(old);
    await this.guard(old);
    const image = old.Config.Image ?? "";
    const parts = splitImage(image);
    if (!parts)
      throw new NotTaken(
        `${name} names no image to look for, only an id. Update it where it was set up.`,
      );
    const wanted = tag ?? parts.tag;
    if (!wanted)
      throw new NotTaken(`${name} is pinned to a digest: name the tag it should move to.`);
    const to = `${parts.repository}:${wanted}`;
    const present = await this.image(to);
    const plan: Plan = {
      step,
      container: name,
      image,
      to,
      image_id: old.Image,
      to_id: present?.Id ?? null,
      kept: step === "replace" ? name + OLD : null,
      hint: step === "replace" ? dnsHint(name, parts.repository) : null,
    };
    if (step === "pull") return { plan, run: (tell) => this.pull(parts.repository, wanted, tell) };

    if (!present) throw new NotTaken(`The image ${to} is not here yet. Pull it first.`);
    if (present.Id === old.Image) throw new NotTaken(`${name} already runs this image.`);
    if (!old.State?.Running || old.State.Paused)
      throw new NotTaken(
        `${name} does not run. Only a running container is moved to another image.`,
      );
    if (old.HostConfig.AutoRemove)
      throw new NotTaken(
        `${name} is removed as soon as it stops (--rm), so there would be no way back.`,
      );
    if (name.endsWith(OLD) || name.endsWith(NEW))
      throw new NotTaken(`${name} is the kept container of an update.`);
    const all = await this.list();
    if (all.some((c) => namesOf(c).some((n) => n === name + OLD || n === name + NEW)))
      throw new NotTaken(
        `An old container of ${name} is still kept. Bring it back or remove it first.`,
      );
    const users = all.filter((c) => {
      const mode = c.HostConfig?.NetworkMode ?? "";
      return mode === `container:${old.Id}` || mode === `container:${name}`;
    });
    if (users.length)
      throw new NotTaken(
        `${users.map((c) => namesOf(c)[0]).join(", ")} uses the network of ${name} and would lose it.`,
      );
    const before = await this.image(old.Image);
    if (!before)
      throw new NotTaken(
        `Docker no longer knows the image ${name} was made from, so its own settings cannot be told apart.`,
      );
    return {
      plan,
      run: (tell) => this.replace(old, before.Config ?? {}, to, tell),
    };
  }

  private async checkKept(step: "restore" | "forget", asked: string) {
    const all = await this.list();
    const pair = all
      .flatMap((c) => {
        const old = all.find((o) => o.Id === c.Labels?.[PREVIOUS]);
        const name = (namesOf(c)[0] ?? "").replace(new RegExp(`${NEW}$`, "u"), "");
        return old && name ? [{ name, now: c, old }] : [];
      })
      .find((p) => p.name === asked || p.now.Id.startsWith(asked));
    if (!pair) throw new NotTaken(`No old container of ${asked} is kept.`, 404);
    const { name, now, old } = pair;
    await this.guard(await this.container(now.Id));
    const plan: Plan = {
      step,
      container: name,
      image: now.Image ?? null,
      to: old.Image ?? null,
      image_id: null,
      to_id: null,
      kept: namesOf(old)[0] ?? null,
      hint:
        step === "restore" ? dnsHint(name, splitImage(now.Image ?? "")?.repository ?? "") : null,
    };
    if (step === "restore")
      return {
        plan,
        run: async (tell: (says: string) => void) => {
          tell("bringing the old container back");
          await this.goBack(name, now.Id, old.Id);
          return "the old container runs again, the new one is removed";
        },
      };
    if (now.State !== "running")
      throw new NotTaken(
        `${name} does not run, so its old container stays. Bring it back instead.`,
      );
    if (old.State === "running") throw new NotTaken(`${plan.kept} runs, so it is not removed.`);
    return {
      plan,
      run: async () => {
        // Volumes stay: the new container uses them.
        await this.ask("DELETE", `/containers/${old.Id}`);
        return "the old container is removed; its volumes and its image stay";
      },
    };
  }

  /** Containers that stay out of reach. */
  private async guard(c: Container) {
    const name = nameOf(c);
    const repository = splitImage(c.Config.Image ?? "")?.repository ?? "";
    const manual = "Update it by hand, where it was set up.";
    if (c.Id === this.self || /(^|\/)custoshome$/u.test(repository))
      throw new NotTaken(`${name} is CustosHome itself. ${manual}`, 403);
    if (this.self) {
      const me = (await this.list()).find((l) => l.Id === this.self);
      const mode = me?.HostConfig?.NetworkMode ?? "";
      if (mode === `container:${c.Id}` || mode === `container:${name}`)
        throw new NotTaken(`CustosHome uses the network of ${name}. ${manual}`, 403);
    }
    if (await this.isProxy(c, repository))
      throw new NotTaken(
        `${name} looks like the reverse proxy: without it nobody reaches CustosHome to go back. ${manual}`,
        403,
      );
    if (c.Config.Labels?.["com.docker.swarm.service.id"])
      throw new NotTaken(`${name} belongs to a Swarm service, which looks after its containers.`);
  }

  /**
   * Whether CustosHome is reached through this container: a known proxy, whoever holds port 443 of the host, or the
   * one that answers at the public address. In a network where each container has an address of its own, a published
   * port 443 says nothing, so there it counts only for a web server.
   */
  private async isProxy(c: Container, repository: string): Promise<boolean> {
    if (PROXIES.test(repository)) return true;
    const networks = Object.entries(c.NetworkSettings?.Networks ?? {});
    if (await this.answersForUs(networks.map(([, e]) => e.IPAddress))) return true;
    if (DNS_SERVERS.test(repository)) return false;
    const web = Object.values(c.HostConfig.PortBindings ?? {}).some((b) =>
      b?.some((p) => p.HostPort === "443"),
    );
    if (!web) return false;
    if (WEB_SERVERS.test(repository) || !networks.length) return true;
    for (const [name, e] of networks)
      if (!OWN_ADDRESS.has((await this.driver(e.NetworkID || name)) ?? "")) return true;
    return false;
  }

  /** Whether the public address of CustosHome leads to one of these addresses. */
  private async answersForUs(addresses: (string | undefined)[]): Promise<boolean> {
    if (!this.publicUrl || !addresses.some(Boolean)) return false;
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<string[]>((done) => {
        timer = setTimeout(() => done([]), RESOLVE_MS);
      });
      const host = new URL(this.publicUrl).hostname;
      const found = await Promise.race([this.resolve(host), late]);
      return addresses.some((a) => a && found.includes(a));
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The kind of a network; null when Docker does not say, and then it counts as one of the host. */
  private async driver(network: string): Promise<string | null> {
    try {
      const n = (await this.ask("GET", `/networks/${encodeURIComponent(network)}`)) as {
        Driver?: string;
      };
      return n.Driver ?? null;
    } catch {
      return null;
    }
  }

  private async replace(
    old: Container,
    imageConfig: Config,
    to: string,
    tell: (says: string) => void,
  ): Promise<string> {
    const name = nameOf(old);
    const { body, networks } = sameWithImage(old, imageConfig, to);
    const labels = body.Labels as Record<string, string>;
    // Compose compares this with the image of the tag; the old id would make it start the container anew.
    if (labels["com.docker.compose.image"])
      labels["com.docker.compose.image"] = (await this.image(to))?.Id ?? "";
    tell("creating the new container");
    // Made before the old one stops: a setting Docker refuses costs no downtime.
    const made = (await this.ask(
      "POST",
      `/containers/create?name=${encodeURIComponent(name + NEW)}`,
      body,
    )) as { Id: string };
    try {
      for (const [network, endpoint] of networks.slice(1))
        await this.ask("POST", `/networks/${encodeURIComponent(network)}/connect`, {
          Container: made.Id,
          EndpointConfig: endpoint,
        });
      tell("stopping the old container");
      await this.stop(old);
      // It must not come back by itself when Docker starts again.
      await this.policy(old.Id, { Name: "no" });
      await this.rename(old.Id, name + OLD);
      await this.rename(made.Id, name);
      tell("starting the new container");
      await this.ask("POST", `/containers/${made.Id}/start`);
    } catch (error) {
      tell("going back to the old container");
      try {
        await this.goBack(name, made.Id, old.Id);
      } catch (worse) {
        throw new Error(
          `${said(error)} Going back failed too: ${said(worse)} Look at ${name} and ${name + OLD}.`,
          { cause: error },
        );
      }
      throw new Error(`${said(error)} The old container runs again.`, { cause: error });
    }
    return `the new container has started; the old one is kept as ${name + OLD}`;
  }

  /** The old container takes its place again, from wherever the way there stopped; the new one goes. */
  private async goBack(name: string, now: string, previous: string): Promise<void> {
    const old = await this.container(previous);
    const made = await this.container(now);
    if (nameOf(made) !== name + NEW) await this.rename(now, name + NEW);
    if (made.State?.Running) await this.stop(made);
    if (nameOf(old) !== name) await this.rename(previous, name);
    if (made.HostConfig.RestartPolicy) await this.policy(previous, made.HostConfig.RestartPolicy);
    if (!old.State?.Running) await this.ask("POST", `/containers/${previous}/start`);
    await this.ask("DELETE", `/containers/${now}`);
  }

  private stop(c: Container) {
    const seconds = Math.max(c.Config.StopTimeout ?? 10, 0);
    return this.ask("POST", `/containers/${c.Id}/stop`, undefined, this.timeout + seconds * 1000);
  }
  private policy(id: string, policy: Json) {
    return this.ask("POST", `/containers/${id}/update`, { RestartPolicy: policy });
  }
  private rename(id: string, name: string) {
    return this.ask("POST", `/containers/${id}/rename?name=${encodeURIComponent(name)}`);
  }

  private async list(): Promise<Listed[]> {
    const all = await this.ask("GET", "/containers/json?all=1");
    if (!Array.isArray(all)) throw new Error("the list of containers is not readable.");
    return all as Listed[];
  }
  private async container(id: string): Promise<Container> {
    return (await this.ask("GET", `/containers/${id}/json`)) as Container;
  }
  private async image(name: string): Promise<{ Id: string; Config?: Config } | null> {
    try {
      return (await this.ask("GET", `/images/${name}/json`)) as { Id: string; Config?: Config };
    } catch (error) {
      if (error instanceof NotTaken && error.status === 404) return null;
      throw error;
    }
  }

  private async pull(repository: string, tag: string, tell: (says: string) => void) {
    const query = new URLSearchParams({ fromImage: repository, tag });
    const answer = await this.send("POST", `/images/create?${query}`, undefined, PULL_QUIET_MS);
    if (answer.statusCode !== 200) throw await refusal(answer);
    const layers = new Map<string, boolean>();
    let rest = "";
    const line = (text: string) => {
      if (!text.trim()) return;
      const p = JSON.parse(text) as { error?: string; status?: string; id?: string };
      // Docker answers 200 first and says only then that something went wrong.
      if (p.error) throw new Error(sentence(p.error));
      if (!p.id || p.id === tag) return;
      layers.set(p.id, /^(Pull complete|Already exists)$/u.test(p.status ?? ""));
      tell(`${[...layers.values()].filter(Boolean).length} of ${layers.size} layers are here`);
    };
    answer.setEncoding("utf8");
    for await (const part of answer) {
      const lines = (rest + String(part)).split("\n");
      rest = lines.pop() ?? "";
      lines.forEach(line);
    }
    line(rest);
    const got = await this.image(`${repository}:${tag}`);
    if (!got) throw new Error("Docker did not keep the image.");
    return `the image ${repository}:${tag} is here (${got.Id.replace("sha256:", "").slice(0, 12)})`;
  }

  /** One request to Docker; an answer of 400 or more is thrown with Docker's own words. */
  private async ask(method: string, path: string, body?: Json, timeout?: number): Promise<unknown> {
    const answer = await this.send(method, path, body, timeout ?? this.timeout);
    if ((answer.statusCode ?? 500) >= 400) throw await refusal(answer);
    const text = await textOf(answer);
    return text.trim() ? JSON.parse(text) : null;
  }

  private send(method: string, path: string, body: Json | undefined, timeout: number) {
    return new Promise<IncomingMessage>((done, fail) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        {
          socketPath: this.socket,
          method,
          path,
          timeout,
          headers: {
            host: "docker",
            ...(data === undefined
              ? {}
              : { "content-type": "application/json", "content-length": Buffer.byteLength(data) }),
          },
        },
        done,
      );
      req.on("timeout", () => req.destroy(new Error("time limit reached.")));
      req.on("error", fail);
      req.end(data);
    });
  }
}

/** Going back needs CustosHome, and its name may come from the very DNS server that is away. */
const dnsHint = (name: string, repository: string) =>
  DNS_SERVERS.test(repository)
    ? `${name} looks like a DNS server. While it is away, or if it runs badly afterwards, names may not be found, and CustosHome only answers at its IP address: note that address first.`
    : null;

async function textOf(answer: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of answer) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

async function refusal(answer: IncomingMessage): Promise<NotTaken> {
  const text = await textOf(answer);
  let message = "";
  try {
    message = String((JSON.parse(text) as { message?: unknown }).message ?? "");
  } catch {
    /* no words of Docker's own */
  }
  return new NotTaken(
    sentence(message || `Docker answered ${answer.statusCode}`),
    answer.statusCode,
  );
}

const sentence = (text: string) => {
  const t = text.replace(/\s+/gu, " ").trim().slice(0, 400);
  return /[.!?]$/u.test(t) ? t : `${t}.`;
};
const said = (error: unknown) => (error instanceof Error ? error.message : "something went wrong.");
