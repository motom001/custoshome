# ADR 0002: Finding systems and network tools

**English** · [Deutsch](0002-discovery-and-network-tools.de.md)

- **Status:** accepted
- **Date:** 2026-12-13
- **Builds on:** [ADR 0001](0001-gateway-architecture.md) (packages, rights, log), basis-app package ABI 1 (`api`, `net_tls`, content kinds)

## Context

Today the owner installs CustosHome, opens the catalogue and has to know which packages fit the home. The owner's picture: CustosHome starts, looks around, and offers what it found. "I found a Docker host. Install the Docker package?" Once Docker is installed, it reads the containers and goes on: "I found an Ablago container and Nginx Proxy Manager. Install those packages too?" Each package says by itself how it can be recognised.

The same tools that look around are useful to the assistant directly: "Which mDNS services do you see?", "Ping 192.168.1.1 to .50", "Which ports are open on the NAS?", "When does the certificate of the mail server run out?", "Does AdGuard still block ads?"

Two limits from the owner:

- **basis-app does not grow.** mDNS, SSDP, ping and port scans are needed by CustosHome, not by DomusVox or Ablago. Nothing of it goes into basis-app.
- **Start small.** Each step must be useful by itself.

All names and addresses in this document are made up.

## Decisions

### 1. What lives where

| Where                   | What                                                                                                                                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **basis-app**           | **Nothing new.** Everything needed is already there: content kinds an app declares, the `key`/`name` of contents in the signed catalogue, the host function `api` (a package calls the app's own API with the rights confirmed at install), tool kinds, the log. |
| **CustosHome gateway**  | The probes (mDNS/SSDP listener, ping, TCP connect, TLS with STARTTLS) as a module `gateway/src/network/`, behind CustosHome's own API, guarded by a fence (decision 4). The matcher and the page "Found".                                                        |
| **custoshome-registry** | Four small tool packages (decision 3), and a file `contents/discovery.yaml` in every system package that can be recognised.                                                                                                                                      |

If a second app ever needs the probes, the module moves into its own npm package (`@custoshome/netprobe`), still outside basis-app.

| Option                                                            | For                                                           | Against                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Probes in CustosHome, packages call them by `api`** (chosen)    | no change in basis-app; rights and log come with `api`; small | the probes run in the gateway process, not in the sandbox                         |
| New host functions `net_udp`, `net_icmp`, `net_tcp` in the runner | packages could speak any protocol                             | every app of the family carries raw sockets; bigger attack surface in the sandbox |
| One built-in "discovery" page without packages                    | quickest                                                      | the assistant cannot use it; nothing to switch off                                |

### 2. Each package says how it is recognised

A new content kind `discovery` of CustosHome (`registry.yaml`: `kinds: [mcpUpstream, discovery]`). A package brings `contents/discovery.yaml`; each entry is one **sign** with a `key` in the form `<type>:<value>` and a readable `name`:

```yaml
# packages/ablago/contents/discovery.yaml
- {
    key: "docker.image:ghcr.io/motom001/ablago",
    name: Ablago container,
    address: "http://{host}:{port}",
  }
- { key: "http.title:Ablago", name: Ablago web page }
# packages/hue/contents/discovery.yaml
- { key: "mdns:_hue._tcp", name: Hue bridge, values: { address: "https://{host}" } }
- { key: "mac:00:17:88", name: Philips Lighting network card, hint: true }
```

| Type           | Value                                 | Found by                   | Strength |
| -------------- | ------------------------------------- | -------------------------- | -------- |
| `docker.image` | image without tag                     | `docker` package           | sure     |
| `mdns`         | service type                          | `network_discovery`        | sure     |
| `ssdp`         | search target / device type (`urn:…`) | `network_discovery`        | sure     |
| `http.title`   | text in the title of the start page   | `network_scan` (on demand) | good     |
| `port`         | TCP port                              | `network_scan`             | hint     |
| `mac`          | first three bytes (OUI)               | `omada`, `adguard_home`    | hint     |

The build of basis-app already copies `key` and `name` of every content item into the signed catalogue (`defaultContentNames`). So CustosHome can match against **every** package of the catalogue, installed or not, without a new field in the manifest schema. `values` holds patterns for settings of the package, by their setting keys; they are filled in from the finding. A **suggestion** is then `{ package, name, values }`, for example `{ package: "hue", name: "Hue bridge 192.168.1.40", values: { address: "https://192.168.1.40" } }`. This is the same shape the planned instances of a package take (basis-app #233): "Install" or, if the package is installed, "Add as new instance" opens the form with these values. An address that is already in an instance counts as known and is not offered again.

### 3. Finders are packages; four of them are tools

A **finder** is any installed package with the read tool `<package>.discovery.findings`. It answers a list in one shape:

```json
[
  {
    "type": "docker.image",
    "value": "ghcr.io/motom001/ablago:2.4",
    "host": "192.168.1.30",
    "port": 8080,
    "source": "container ablago"
  }
]
```

The `docker` package gets this tool (containers and their images), later `omada` and `adguard_home` (clients and MAC addresses). This is how the chain works: a newly installed package can be a finder itself.

Four new packages, each optional, each with its own tools for the assistant:

| Package             | Tools                                                                                                                                                                                                                               | Rights of its code |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `network_discovery` | `mdns.list`, `ssdp.list`, `discovery.findings`                                                                                                                                                                                      | `network.listen`   |
| `network_scan`      | `hosts.ping` (range), `ports.check` (host, ports), `http.identify` (host, port)                                                                                                                                                     | `network.scan`     |
| `tls_check`         | `certificate.check` (host, port, protocol: https, smtp, imap, pop3, ftp, ldap, plain TLS)                                                                                                                                           | `network.tls`      |
| `dns_check`         | `dns.query` (name, type A, AAAA, CNAME, MX, TXT, PTR, SRV, CAA; server; transport udp, tcp, DoT, DoH), `dns.compare` (one name against several servers), `adblock.test` (a list of known ad and tracker domains against one server) | `network.dns`      |

The package code is small WebAssembly that calls CustosHome's API with `api` (for example `POST /network/ping`) and shapes the answer. CustosHome declares the four rights in `registry.yaml` (`code.rights`, empty today) and answers `api` itself (today a fixed 404 in `gateway/src/packages.ts`). The rights are shown and confirmed at install like every right of package code. Without the package, the API answers 403 and the tools do not exist.

### 4. The fence

Everything is read-only; nothing installs or signs in by itself. In addition:

- **Only the home network.** Targets must lie in a range of the package's setting "Allowed ranges", which starts with the private network CustosHome is in (for example `192.168.1.0/24`). Only RFC 1918, link-local and ULA ranges can be added, each no wider than its private block: `192.168.0.0/8` is refused with the hint `192.168.0.0/16`, never widened to public addresses. A package whose setting is empty uses the ranges another network package names, then the own network, so the home networks are entered once. `tls_check` may also check host names the owner lists (the own public domain, `*.home.example` for all names below it), and may connect to an address inside the ranges (the reverse proxy) while sending a public name as SNI. A search or scan waits for the one running before it, up to 30 seconds, instead of failing. `dns_check` asks only DNS servers in the allowed ranges or listed by the owner (the router, AdGuard Home, the provider's resolver); the names it asks for are free, since a lookup changes nothing.
- **Size and speed.** At most 256 addresses and 100 ports per call, 32 at a time, one scan at a time, at most 10 scans a minute, 60 seconds per call.
- **DNS.** At most 50 names per call and 60 lookups a minute; each answer shows records, TTL, response code, time and whether the server says DNSSEC was checked (`AD` flag). `adblock.test` counts a domain as blocked when the answer is `0.0.0.0`, `::`, `NXDOMAIN` or `REFUSED`, and names which.
- **Log.** Every call is in the log: who, which app, range, ports, counts. No answers, no banners.
- **Rights matrix.** The tools are kind `read`. `network_scan` starts at `none` for every connected app; the owner opens it on purpose.
- **Suggestions only.** Installing, entering access data and trusting a certificate always need the owner.

### 5. The page "Found"

> **Changed after testing on a real NAS:** findings are no area of their own. They stand at the bottom of the overview, one card per finding, findings of the same package grouped ("AdGuard Home, 3× found"). The action is "Set up connection", not "Install": it opens a window over the overview with three steps: install the package (after the owner has seen what it may do; left out when it is there), set up the connection with the found address filled in, test it. At the end the window shows the connection. Closing it before the test worked drops the connection, unless the owner chose "Save anyway". A group is set up one finding after the other in the same window. Set-up findings disappear by themselves, "Not now" hides one, findings without a package fold open for their details. The text below is the first plan.

A new area in the Workbench, under "Build": the matcher calls the finders (at start, every hour, and with the button "Look again"), compares the findings with the signs of the catalogue and shows:

- **Suggested:** packages with a sure sign, with what was found, where, and the address it would use. "Install" opens the normal install preview of the package manager with the address filled in; only the access data is missing.
- **Maybe:** packages with only hints (MAC, port).
- **Unknown:** findings no package knows, for example to write a new package.
- **Already installed** and **Hidden** ("not now", "never").

New findings appear only here and as a count on the overview, never in a package's list of instances. A package's page lists only its instances; one that came from a finding says where it was found.

The mockup shows one entry per package in the menu only for clicking through. In the app, packages stay one area of the three-column frame: the middle column lists all packages, the right one shows the chosen package with its instances.

Before the first finder is installed the page offers `docker` (if the socket is mounted) and `network_discovery`.

### 6. Container and network

- **Docker:** works today through the mounted socket.
- **mDNS and SSDP** use multicast and see nothing from a Docker bridge network. The owner chooses in `docker-compose.yml`: `network_mode: host` (the simplest, fine on a NAS) or a `macvlan` network. The page says so when `network_discovery` hears nothing.
- **Ping** uses the unprivileged ICMP socket (`ping_group_range`, set by Docker for containers); no `NET_RAW`. Where that is closed, `hosts.ping` falls back to a TCP connect to ports 80, 443, 22 and says so.
- **Port check, TLS and DNS** need nothing special; DNS over UDP and TCP port 53, DoT on 853, DoH over HTTPS.

## Mockup

A clickable mockup with made-up data (German) shows the page "Found", the signs of a package and the four tool packages:

| Found                                                         | Signs of a package                                        |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| ![Page Found](../screenshots/discovery-found-de.png)          | ![Signs of Ablago](../screenshots/discovery-signs-de.png) |
| **Network scan**                                              | **TLS check**                                             |
| ![Network scan](../screenshots/discovery-network-scan-de.png) | ![TLS check](../screenshots/discovery-tls-check-de.png)   |
| **DNS check with ad blocker test**                            |                                                           |
| ![DNS check](../screenshots/discovery-dns-check-de.png)       |                                                           |

## Order of work, small steps

1. **Signs and Docker** (about two days): content kind `discovery`, signs in `ablago`, `npm`, `adguard_home`, `home_assistant`, `jellyfin`; `docker.discovery.findings`; matcher and page "Found" with Docker only.
2. **`tls_check` and `dns_check`** (about two days): useful alone, need no special network. `dns_check` gives a quick test that the ad blocker works.
3. **`network_discovery`** (about two days): mDNS and SSDP, signs for `hue`, `google_cast`, `xoro_satip`, `printer`, `homey`; compose with host network.
4. **`network_scan`** (about two days): ping, ports, HTTP title, fence settings.
5. **MAC hints** from `omada` and `adguard_home`.

Each step is one pull request per repository and can stop after it.

## Consequences

- basis-app does not change. DomusVox and Ablago carry no network probes.
- The probes run in the gateway process with Node's own sockets, not in the WebAssembly sandbox; they are small, read-only and behind the fence and the rights of `api`.
- A package that can be recognised needs only one more file; packages without it stay as they are.
- Signs in the catalogue are public. They name products, never addresses of a home.

## Open points

- `ping_group_range` with `network_mode: host` depends on the NAS; to be tried on the UGREEN NAS.
- Whether "Found" may run by itself every hour, or only on the button, once the owner has seen how noisy SSDP is.
- `http.identify` reads only the title and the `Server` header; more (favicon hashes) only if titles are not enough.
