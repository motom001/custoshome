# Working rules for custoshome

**English** · [Deutsch](AGENTS.de.md)

The rules of the family hold here: [basis-app/AGENTS.md](https://github.com/motom001/basis-app/blob/main/AGENTS.md) (language, commits and pull requests, issues, personas, releases, never personal data, costs, shared base). This file adds only what is special to this repository.

## Special to this repository

- What more than one app needs goes into `basis-app` as a package, not here.
- Personas, labels and milestones follow once the first issues are written.
- Every package starts read-only. A tool that changes something always asks for confirmation first, and every call is logged.
- Secrets of the connected systems never reach the assistant and never appear in logs, issues or examples.
- Every environment variable of CustosHome starts with `CUSTOSHOME_`, and none is required: CustosHome finds what it can (the Docker socket) and asks for the rest on its setup page. A variable only overrides.
