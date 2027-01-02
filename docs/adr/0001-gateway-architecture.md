# ADR 0001: Architecture of the CustosHome gateway

**English** · [Deutsch](0001-gateway-architecture.de.md)

- **Status:** proposed
- **Date:** 2026-12-13
- **Builds on:** basis-app ADR 0001 (server technology) and ADR 0002 (Workbench from Ablago), basis-app issue #70

## Context

A home runs many systems: containers, a reverse proxy, the network, a NAS, Home Assistant, Homey. Each has its own API, some their own MCP server. An AI assistant such as Claude should reach all of them through **one** connection, and the owner should decide in **one** place which assistant may do what with which system.

The owner's own picture is a **matrix**: the columns are the assistants that connect (Claude on claude.ai, another assistant), the rows are the systems, opened up into their functions and tools; each cell says what that assistant may do with that function. CustosHome is the guard that holds this matrix, keeps the access data of every system, and lets nothing through that the matrix does not allow.

Everything that more than one app needs comes from basis-app: accounts, sign-in with a second factor, OAuth 2.1 for MCP connectors, rights, confirmation, the log, the Workbench and the package manager with signed catalogues and a WebAssembly sandbox. CustosHome adds only what is special to a home gateway.

All names and addresses in this document are made up.

## Decisions

### 1. One app, one MCP endpoint

CustosHome is a single Node.js app in one Docker image. It serves one MCP endpoint, `/mcp` (Streamable HTTP), and the Workbench for the owner. The assistant connects by the address alone: discovery, client registration, sign-in with a second factor and consent come from `@basis-app/server` (`oauthRoutes`, `pageRoutes`). The tool list is served by `mcpRoutes` (basis-app #191): it shows each person and connection only the tools they may use, checks the input, sends write tools through the confirmation and logs every call.

| Option                                           | For                              | Against                                                       |
| ------------------------------------------------ | -------------------------------- | ------------------------------------------------------------- |
| **One gateway, one endpoint** (chosen)           | one sign-in, one matrix, one log | the gateway must be well guarded (it is the point of the app) |
| One MCP server per system, added one by one      | nothing to build                 | many sign-ins and secrets in the assistant, no common rights  |
| A generic MCP proxy in front of separate servers | little code                      | rights only per server, not per tool; one process per system  |

### 2. One package per system, from the signed catalogue

Each system is a package in [custoshome-registry](https://github.com/motom001/custoshome-registry): `docker`, `npm` (Nginx Proxy Manager), `omada`, `ugreen`, `home-assistant`, `homey`. The owner installs only what the home has, with the package manager of `@basis-app/packages` (preview, signature, publisher, rights of the code). A package has two possible kinds:

- **Own code** (Docker, Nginx Proxy Manager, Omada, UGREEN): WebAssembly in the sandbox of `@basis-app/packages`. The manifest declares its tools (basis-app #192), its settings (basis-app #176) and which settings are service addresses. The code has no file system and reaches only the addresses the owner confirmed; it gets its settings, secrets included, in the JSON of each call and answers with text and data.
- **Pass-through** (Home Assistant, Homey): the package brings no code, only a manifest of the content kind `mcp-upstream` with the address and the kind of sign-in of the upstream MCP server. CustosHome itself connects as an MCP client, reads the upstream tool list and offers those tools under the package's name (decision 4). This content kind is special to CustosHome and lives here, through the `Contents` port of the package manager.

| Option                                           | For                                                 | Against                                                            |
| ------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------ |
| **WebAssembly packages + pass-through** (chosen) | sandbox, signed, installable; no copied MCP servers | package code in C or Rust; pass-through needs a client in the core |
| TypeScript plug-ins in the core                  | quick to write                                      | no sandbox: one package could read every other system's secrets    |
| Every system built into the image                | simplest                                            | every home carries every system; no catalogue, no own packages     |

### 3. Access data stays in CustosHome

Addresses, tokens, client IDs and secrets of the systems are **package settings** (basis-app #176): secrets are sealed with the server key, never shown again, never written to the log or the history, and given to a package's code only inside the call. They never reach the assistant: no tool returns them, and tool input never carries them. Service addresses count as confirmed by the owner, so the sandbox may reach them in the home network. A service with a self-signed certificate gets its fingerprint confirmed once (basis-app #193); a changed certificate stops the calls until the owner looks again. Server key and database live together in the data volume. A backup holds only the database and the packages, encrypted; the key stands on the emergency sheet (#142).

### 4. Tool names: package, group, tool

Every tool is named `<package>.<group>.<tool>`, for example `docker.containers.list`, `docker.containers.logs`, `omada.clients.list`, `home-assistant.lights.turn_on`. MCP sees the same name with `_` instead of `.` (`docker_containers_list`), because Claude accepts only letters, digits, `_` and `-`. The package manager refuses tools outside the package's own name. For pass-through packages the upstream name becomes the tool, and the package maps tools to groups by rules in its manifest (prefixes, or one group `other`).

The groups are the rows of the matrix between the system and the single tool.

### 5. The rights matrix

_Since December 2026 this is one table with create, read, update, delete and execute per tool ([basis-app ADR 0006](https://github.com/motom001/basis-app/blob/main/docs/adr/0006-one-table-of-rights.md)). The four levels below are history; columns and rows still hold. An AI assistant never gets more than its person; an API key belongs to CustosHome, and only its own column counts._

The rights page is a matrix (basis-app #197 for the model, #198 for the page):

- **Columns:** the connected apps of a person (Claude on claude.ai, another assistant, a fixed client, an API key), and optionally roles and people.
- **Rows:** systems → groups → tools, as a tree that opens and closes, with sticky headers.
- **Cells:** `none`, `read`, `write after confirmation`, `write`. A level set on a system holds for all its groups and tools, a group's for its tools, unless a deeper row sets its own; inherited cells look different from set ones. A whole row or column can be set at once.
- **Effective level** = the lowest of the person's level, the app's level and the scopes the person agreed to. An app never gets more than its person, and never admin rights.
- **New apps start with nothing:** an AI assistant or API key may do nothing until an admin opens it, and a package added later is closed for all of them. Only handing in a plan and getting an address for files are open from the start: they reach nothing by themselves.

The matrix is generic and lives in basis-app; CustosHome fills it with the tools of its packages.

### 6. Read first, change only after confirmation

The first version of every package brings read tools only. Write tools come later and always have a preview: a call without a confirmation returns what would happen and a one-time token (five minutes, same person, app, tool and input); only the same call with that token changes anything (`Confirmations` of `@basis-app/server`). A write tool set to `write` in the matrix runs without asking; the default for write tools is `write after confirmation`.

Pass-through tools take their kind from the upstream annotations: `readOnlyHint: true` counts as read, everything else as write. For a write tool of an upstream server the preview is CustosHome's own sentence ("Calls home-assistant.lights.turn_on with …", in the language of the person), because upstream servers have no preview.

**Since #149** CustosHome asks the person itself: a call of an AI assistant gets no token but waits until the person allows it in the browser, told by a push notification (`Approvals` of `@basis-app/server`). The token stays for the Workbench. Since the REST API may change things too, a call with an API key waits in the same way, for the people named in the key; the first answer decides: "ask" means the same over every interface.

**Since #156** the assistant can hand in a plan first (`custoshome.plan.propose`): every step in order, with its exact input. The person allows it once, steps that delete included, and exactly these steps run. Any other call meanwhile, reading too, waits for the person, and a no ends the plan. That shows when a text the assistant read (a letter, a log) leads it astray. A text read before the plan may already have shaped it, so every plan that changes something is asked. `gateway/src/plans.ts` puts this between the MCP routes and `Approvals`.

**Since #160** an assistant may name its chat and its reason with a change (input `origin`) or a plan (`chat`), and CustosHome keeps the user agent of the call. The person sees all three with the request, marked as unchecked. CustosHome takes `origin` out before it compares, logs or runs the call, so no right, release or plan depends on it. `gateway/src/origin.ts` adds the input to the tools the MCP routes list.

**Since #166** CustosHome leads the assistant to a plan: in the instructions it gets when it connects, in the description of every tool that changes something, and in the answer to a second change within 10 minutes without a plan. That one is not asked; the assistant may hand in a plan or send the same call again, and then it is asked as a single change. This is advice, so no right depends on it (`gateway/src/together.ts`). A step may name inputs as `open` that only an earlier step gives, such as the form of a setup. The person sees their names, the call may fill in exactly those, and everything else has to match. Never open are the input that selects the rights, choices from a list, yes/no inputs, the instance, paths and the like, and any step that can delete. What is filled in is not asked again, so an open input is a looser yes than a whole one.

**Since #170** a plan is a frame, not a list of exact steps as in #156 and #166. It allows actions: a tool, what it acts on (every input with fixed values, such as `area` or `light`) and the rights its steps need. Order, number and entries are not compared, also not when it deletes: CustosHome cannot judge which entry is meant, so a wrong entry within an allowed action is not noticed. Another action or a further right is held as "Not in the plan". Reading in the systems of the plan is part of it, except where the rights ask before reading (#168): then the plan has to name it. A file handed over is always the very file the plan names. Each call names its plan by an id in the input `plan`, which CustosHome adds to every tool and takes out again, so several chats of one connection have plans at the same time. A call without an id is treated as if there were no plan; if an open plan would cover it, the assistant is told once. The name of a chat is only shown, never compared.

A program with an API key hands in plans under the same rules, over the REST API and with the plan in the header `Plan`, so that the id meets no input of a tool. Its plan allows exact calls, tool and whole input, not actions: a program knows its inputs beforehand, so nothing is lost, and the yes for one container never covers another one. For the same reason nothing may be `open`, and the person sees the exact inputs instead of the preview of the package, which for a later step could only say that the earlier one has not run yet. Steps that exclude each other, such as bringing the old container back or removing it, say so in `when`; it is shown, never checked. `gateway/src/rest-plans.ts` adds header, states and codes around the REST routes of `@basis-app/server`.

**Since #162** a pass-through package can name tools of its upstream that hand out a one-time address for a file (`uploads` in `mcpUpstream`). The assistant never gets that address. It asks CustosHome for one of its own (`custoshome.upload.address`), sends the file there and names its id in the call, which waits for the person like every change, always and with name and size. Then CustosHome calls the upstream tool and sends the file, using only the path of the answer below the address in the settings. If the assistant cannot reach CustosHome's address, the person adds the file to the request. Addresses are kept as hashes, belong to one connection and one tool, and are masked in the log of calls. `gateway/src/uploads.ts` holds addresses and files.

**Since #179** a package can describe servers with files (content kind `fileStorage`: `maxMB`, and since #184 `protocols`). It brings no code: package code reaches no plain sockets, and a password or private key stays out of it this way. CustosHome speaks SFTP, FTPS, FTP, WebDAV and NFS itself (`gateway/src/storage/`) and offers `<package>.files.list`, `read`, `download`, `store` and `change`, per connection of the package. The settings have fixed names: `protocol`, `server`, `folder`, `user`, `password`, `private_key`, `fingerprint`, `share`, `uid`, `gid`. Each protocol is a package of its own, so nobody sees settings of another one. NFS 3 is written here: the maintained library for Node can only read. Nothing outside the start folder is reached; over SFTP links are checked too, over NFS none is followed, over FTP and WebDAV the server decides about them. The key of an SFTP server is remembered at the first connection and checked before the password is sent; a certificate no public authority vouches for counts only with its fingerprint in the settings. A download is the counterpart of the upload: CustosHome fetches the file first and gives out an address (`/download/…`) under the same rules, for this one file. **Since #192** `edit` changes exact places of a text file, for API keys too. The places come with the call, not the whole file, since reading hides passwords. The person sees the changed lines; request, history and log hold only a fingerprint of them. The file is written in place, so owner and rights stay, and is put back when that breaks off.

### 7. The log

Every call is in the log of `@basis-app/server`: who, through which app, which tool, the result (`ok`, `previewed`, `confirmed`, `refused`, `failed`) and a summary the tool chooses, never secrets. The log is chained by hash and cannot be changed by normal accounts. A package's network calls are logged with host and counts only (no path, no content). Text from upstream systems is limited in length before it reaches the assistant, and upstream tool descriptions are shown to the owner when a pass-through package is installed, since they speak to the assistant.

### 8. Deployment with Docker

- Image `ghcr.io/motom001/custoshome` (channels `next`, `beta`, `latest` like basis-app), Node 24 on Alpine, runs as an unprivileged user, data in `/data` (database, server key, `RESCUE` file for the emergency access).
- `docker-compose.yml` with CustosHome and a **socket proxy** for Docker (for example `tecnativa/docker-socket-proxy`, only `CONTAINERS`, `IMAGES`, `INFO`, `NETWORKS`, `VOLUMES` and no `POST`): CustosHome never mounts the Docker socket; the `docker` package reaches the proxy as a confirmed service address `http://socket-proxy:2375`.
  _Changed by #32:_ CustosHome now runs as one container, mounts the Docker socket and passes on only a fixed list of reading requests; the `docker` package uses it without an address. No socket proxy.
- Reached from outside only through the home's reverse proxy with HTTPS (for example Nginx Proxy Manager, `https://custos.home.example`), which is the address the assistant connects to; `PUBLIC_URL` and `TRUST_PROXY` as in basis-app (since #37 `CUSTOSHOME_PUBLIC_URL` and `CUSTOSHOME_TRUST_PROXY`, both optional). For a first try a Cloudflare quick tunnel, as in the basis-app demo.
- No port of the systems is opened to the internet; CustosHome is the only door.

## Order of work

1. basis-app: release `@basis-app/server` on npm (#190), MCP tools helper (#191), package settings with secrets (#176), packages bring MCP tools (#192), pinned certificates (#193), rights per app and group (#197) and the matrix page (#198).
2. CustosHome: skeleton with sign-in, `/mcp`, Workbench and the empty matrix; Docker image and compose; repository setup (CI from basis-app, labels, ruleset).
3. First package `docker` (read: containers, images, logs) through the socket proxy, in custoshome-registry with the shared registry tools (basis-app #59).
4. Pass-through for Home Assistant (token sign-in), then Homey (OAuth sign-in at the upstream).
5. Further packages: Nginx Proxy Manager, Omada, UGREEN. Write tools after that, each with its preview.

## Consequences

- CustosHome stays small: almost all of its safety comes from basis-app, which every app of the family tests and uses.
- Package code is written for WebAssembly (C or Rust with the WASI SDK); that is slower to write than TypeScript, but one bad package cannot read another system's secrets.
- The pass-through client is the one larger piece of code in CustosHome itself.
- Until basis-app #192, #176 and #197 are done, CustosHome can serve sign-in and an empty tool list, but no system.

## Open points

- Homey's MCP server signs in with an Athom account by OAuth: CustosHome then acts as an OAuth client at the upstream. To be checked when that package starts.
- Whether people other than the owner get accounts at all (family members with their own assistant) changes only the columns of the matrix, not the architecture.
