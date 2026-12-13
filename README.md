# CustosHome

One secured gateway between your AI assistant and all systems of your home. Connect once, see everything, change nothing without being asked.

**English** · [Deutsch](README.de.md)

## Why

A home today runs many systems: containers, a reverse proxy, the network, a NAS, Home Assistant, Homey. Each brings its own API, and some their own MCP server. Connecting an AI assistant to each of them means many sign-ins, many secrets and no common view of what the assistant may do.

CustosHome is one MCP server in front of all of them. The assistant connects once, by OAuth. CustosHome holds the access to each system and decides which tools the assistant sees.

## How it works

- **One connection:** the assistant connects to CustosHome by its address alone (OAuth discovery, client registration, consent).
- **One package per system:** each system is a package that brings its tools. Install only what your home has.
- **Read first:** every package starts read-only. Tools that change something come later, and they always ask before they act.
- **A log:** every call is written down, so you can see what the assistant did and when.

## Planned packages

| Package              | System                                         | Status         |
| -------------------- | ---------------------------------------------- | -------------- |
| `docker`             | Docker, through a socket proxy                 | reads          |
| `npm`                | Nginx Proxy Manager                            | reads          |
| `adguard_home`       | AdGuard Home                                   | reads          |
| `@custoshome/omada`  | TP-Link Omada, through the Open API            | planned        |
| `@custoshome/ugreen` | UGREEN NAS                                     | planned        |
| `home_assistant`     | Home Assistant, passing its MCP server through | passes through |
| `@custoshome/homey`  | Homey, passing its MCP server through          | planned        |

Package names may still change.

## Built on

CustosHome is an app of the [basis-app](https://github.com/motom001/basis-app) family. Accounts, sign-in, OAuth, the log, the Workbench and the package manager come from `@basis-app/server`, `@basis-app/ui`, `@basis-app/workbench` and `@basis-app/packages`. The signed package catalogue lives in [custoshome-registry](https://github.com/motom001/custoshome-registry), the website in [custoshome-website](https://github.com/motom001/custoshome-website).

## Status

Early. The gateway in [`gateway/`](gateway) signs Claude in by OAuth. In its Workbench (`/workbench`) the admin installs a package per system and sets in the rights matrix who may use which tool. The first package reads Docker ([custoshome-registry](https://github.com/motom001/custoshome-registry)); more follow ([milestone "Read-only start"](https://github.com/motom001/custoshome/milestone/1)).

## Try it

Node 22.18 or newer:

```sh
npm install
npm run build
cd gateway
PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org npm start
```

On the first start CustosHome creates the admin account and prints a link to set its password, once, valid 7 days. In claude.ai add a custom connector with the address `<PUBLIC_URL>/mcp`. A new connection may only read; the rights matrix decides more. Without `PUBLIC_URL` it runs on `http://localhost:3000`, which claude.ai cannot reach. Data stays in `DATA_DIR` (default `.custoshome-data`).

After signing in you land in the Workbench: **Systems** installs packages, **Rights** is the matrix.

![Workbench with the Docker package installed](docs/screenshots/workbench-systems-en.png)

![Rights matrix: connections in the columns, systems in the rows](docs/screenshots/workbench-rights-en.png)

With Docker and a read-only socket proxy: [docs/deploy.md](docs/deploy.md).

## Rules

- Code and docs in English, German is the first further language of every text.
- No personal data, ever: examples use a made-up home.
- How we work: [AGENTS.md](AGENTS.md).

## Licence

[Apache-2.0](LICENSE)
