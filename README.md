# CustosHome

**English** · [Deutsch](README.de.md)

[![Release](https://img.shields.io/github/v/release/motom001/custoshome?label=Release)](https://github.com/motom001/custoshome/releases/latest)
[![Licence](https://img.shields.io/badge/Licence-Apache--2.0-blue)](LICENSE)
[![Support the project](https://img.shields.io/badge/Support-GitHub_Sponsors-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/motom001)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo/logo-wordmark-dark.svg">
  <img src="docs/logo/logo-wordmark.svg" alt="CustosHome" width="300">
</picture>

One secured gateway between your AI assistant and all systems of your home. Connect once, see everything, and decide what it may do.

Pictures, manual and how to install it: **[the website of CustosHome](https://motom001.github.io/custoshome-website/en/)**. This page is the technical part.

## Why

A home today runs many systems: containers, a reverse proxy, the network, a NAS, Home Assistant, Homey. Each brings its own API, and some their own MCP server. Connecting an AI assistant to each of them means many sign-ins, many secrets and no common view of what the assistant may do.

CustosHome is one MCP server in front of all of them. The assistant connects once, by OAuth. CustosHome holds the access to each system and decides which tools the assistant sees.

## How it works

- **One connection:** the assistant connects to CustosHome by its address alone (OAuth discovery, client registration, consent).
- **One package per system:** each system is a package that brings its tools. Install only what your home has.
- **Nothing by itself:** a new AI assistant or API key may do nothing until you allow it under **Rights**, and a package you install later is closed for all of them. What may change something asks before it acts, unless you allow it without asking.
- **A log:** every call is written down, so you can see what the assistant did and when.
- **Backed up every night:** encrypted, with a trial restore every week and a copy off site if you wish. Restore in the Workbench ([docs/deploy.md](docs/deploy.md#backup)).
- **A REST API too:** the same tools answer under `/rest/v1` for scripts, with an API key an admin makes under **Workbench → API keys**. A key belongs to CustosHome, not to a person: only its own rights count, one person is responsible, and the people you choose are asked. Its OpenAPI description (`/rest/v1/openapi.json`) holds only what the caller may use. What is set to ask waits for your yes under **Approvals**, for a key as for an assistant; no key can confirm by itself. The Workbench area "Tools" lists every tool, calls it, and shows what another person or an approved AI assistant sees.

## Packages

The signed catalogue in [custoshome-registry](https://github.com/motom001/custoshome-registry) holds the packages; you install them in the Workbench. Some examples:

| Package          | System                                                   |
| ---------------- | -------------------------------------------------------- |
| `docker`         | Docker, through the mounted socket                       |
| `npm`            | Nginx Proxy Manager                                      |
| `adguard_home`   | AdGuard Home                                             |
| `omada`          | TP-Link Omada, through the Open API                      |
| `ugreen`         | UGREEN NAS                                               |
| `home_assistant` | Home Assistant, through its REST and WebSocket API       |
| `homey`          | Homey, through its local Web API                         |
| `domusvox`       | DomusVox, whose own MCP server CustosHome passes through |

## Built on

CustosHome is an app of the [basis-app](https://github.com/motom001/basis-app) family. Accounts, sign-in, OAuth, the log, the Workbench and the package manager come from `@basis-app/server`, `@basis-app/ui`, `@basis-app/workbench` and `@basis-app/packages`. The signed package catalogue lives in [custoshome-registry](https://github.com/motom001/custoshome-registry), the website in [custoshome-website](https://github.com/motom001/custoshome-website).

## Status

Early. The gateway in [`gateway/`](gateway) signs Claude in by OAuth. In its Workbench (`/workbench`) the admin installs a package per kind of device or service and sets under Rights who may use which tool. The first package reads Docker ([custoshome-registry](https://github.com/motom001/custoshome-registry)); more follow ([milestone "Read-only start"](https://github.com/motom001/custoshome/milestone/1)).

## Try it

Node 26 or newer:

```sh
npm install
npm run build
cd gateway
npm start
```

Open the address in the browser and set CustosHome up: the assistant asks for the language, your account and the public address, and signs you in. Whoever opens it first becomes the admin, so do it right after the start. In claude.ai add a custom connector with the address `<public address>/mcp`. A newly connected assistant may do nothing yet; you decide that under **Rights**. Data stays in `.custoshome-data`. Optional settings, all starting with `CUSTOSHOME_`: [docs/deploy.md](docs/deploy.md#settings).

After signing in you, as the admin, land in the Workbench: **Packages** installs packages, **Connections** adds one connection per device, **Rights** is one table of who may create, read, update, delete and execute with which package; every click holds at once and can be taken back. Each of these can be allowed after asking you first, reading too.

![Workbench with the Docker package installed](docs/screenshots/workbench-systems-en.png)

![Rights: connected assistants in the columns, packages in the rows](docs/screenshots/workbench-rights-en.png)

As one container with Docker: [docs/deploy.md](docs/deploy.md).

## Rules

- Code and docs in English, German is the first further language of every text.
- No personal data, ever: examples use a made-up home.
- How we work: [AGENTS.md](AGENTS.md).

## Licence

[Apache-2.0](LICENSE)
