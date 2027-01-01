# ADR 0004: Packages say how their service is doing

**English** · [Deutsch](0004-packages-say-how-their-service-is-doing.de.md)

- **Status:** accepted
- **Date:** 2026-12-31
- **Issue:** #183
- **Builds on:** [ADR 0003](0003-one-question-for-every-home-system.md) (one question, answers side by side, nothing merged), basis-app ADR 0003 (read rules) and ADR 0005 (REST API)

## Context

A program that shows whether everything at home runs and is up to date (DomusVigil is the first) would have to know every system: how to tell that Docker, a FRITZ!Box or an Omada controller is well, which version runs, what helps when it is not. The packages of CustosHome know these systems already. The knowledge should be kept there, once.

Thomas set the boundary (2026-12-31): **CustosHome only makes the connection.** What an answer means and what is done with it is not its business.

All names in this document are made up.

## Decisions

### 1. A shared language `service`, version 1

The pattern is that of `home`: a contract with a version, a JSON Schema (`schema/service/1.json` in custoshome-registry), a content kind and a shared check in the tests of the packages. Two questions are answered by tools of the package:

- **Items** (`service.items`): what there is to watch, with its state and version, in one answer, so that both are of the same moment.
- **Sensors** (`service.sensors`): the values that can be watched.

| Item       |                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `id`       | stays the same over restarts and updates: `docker:garden/db` (compose project and service), never the id of a container              |
| `name`     | for people                                                                                                                           |
| `kind`     | `container`, `device`, `app`, `repository` or `other`                                                                                |
| `status`   | `ok`, `degraded`, `down` or `unknown`                                                                                                |
| `reasons`  | why it is not `ok`: a fixed `id` such as `not_reachable`, optionally a `detail` for people                                           |
| `version`  | the running version, or null                                                                                                         |
| `reported` | optional: what the system itself says about updates, `{ update: true, version: "8.27" }`; `version` is null when it does not name it |
| `lookup`   | optional: where a newest version can be looked up, `{ from: "image", … }` or `{ from: "github", repo }`                              |
| `image`    | containers only: `name`, `tag`, `digest`, each null when unknown                                                                     |

A **sensor** has `id`, `item` (the id of the item it belongs to), `name` and `name_de`, `value` (number, text, true/false or null), `unit` (or null) and, where it makes sense, `normal`: `{ min, max }` or `{ is }`.

A number says that something is, not what. The package knows the entries while it counts, so a sensor may carry them as `affected`, at most 100:

```json
{
  "id": "home_assistant:unreachable_devices",
  "value": 14,
  "affected": [
    {
      "id": "3f1c",
      "name": "Motion sensor hallway",
      "detail": "Hallway",
      "path": "/config/devices/device/3f1c"
    }
  ]
}
```

- `id` stays the same from answer to answer, `detail` is short: a room, an error text, a version.
- `path` is the page of the entry, from the `address` below on. When it is elsewhere, such as on GitHub, `link` holds the whole address with `https://`.
- `value` stays the whole number, which shows when entries are missing. Without the field the package does not know them; an empty list says that none is affected.
- No secrets and no measured values of the entries.

Beside its list, an answer may carry `address`: where **a person opens the system in the browser**, with `http://` or `https://`, without credentials and query. CustosHome puts it into the `source` of every entry, the same in both lists, so that a program can link from a message to the place in the system where the cause is. Which page that is, the program knows. Home Assistant names the address itself; other packages take the one of the connection when it leads to the web interface too. A package that is not sure leaves it out, above all for an address only containers can reach.

```json
"source": {
  "package": "home_assistant",
  "connection": "default",
  "name": "Home Assistant",
  "address": "https://homeassistant.example.org"
}
```

A package never guesses: what it cannot tell is `unknown` or null. An addition is version 1.1, a change of meaning version 2.

### 2. The package declares its tools and its help in `contents/service.yaml`

```yaml
- { key: "service.items:1", name: State, tool: service.items }
- { key: "service.sensors:1", name: Internet line, tool: service.sensors }
- { key: "service.sensors:1", name: Phone numbers, tool: service.phones }
- key: "service.help.not_reachable:1"
  name: Does not answer
  means: The box does not answer.
  steps: [Check that it has power, Check its address in the settings]
  link: https://example.org/help
  de:
    name: Antwortet nicht
    means: Die Box antwortet nicht.
    steps: [Prüfen, ob sie Strom hat, Die Adresse in den Einstellungen prüfen]
```

- The tools are new ones of their own. An existing tool such as `system.info` or `fritzbox.box.read` tells more than the question needs, and a right on it would be too wide.
- **Several tools may answer for sensors.** Whatever a person may want to allow separately gets its own tool: Wi-Fi names, phone numbers. The package delivers them in full; who may read them is decided under Rights.
- Help belongs to a reason, not to a text, and is there in English and German. Every reason a package names has its help.

### 3. Three shared tools in CustosHome

`service.items.list`, `service.sensors.list` and `service.help.list`, over MCP and the REST API like every tool. The first two ask every connection the caller may read at once, exactly as `home.*` does: each entry carries its `source`, what does not answer stands under `failed`, and the rights of each package's own tool decide. A source has 20 seconds instead of 5, because a FRITZ!Box answers a dozen questions one after the other. The code that asks is shared with `home` (`ask-every.ts`).

An API key has its own column under Rights, so a program needs no account of its own. A new key may read everything its person may, so it is narrowed to the `service` tools there.

### 4. CustosHome looks nothing up on the internet

A package passes on what a device reports itself (FRITZ!OS, Omada) and names where a newest version can be found. Asking Docker Hub or GitHub, comparing, remembering and alerting is the task of the program that asks.

### 5. Nothing is merged

Home Assistant can appear twice: as a container and as a connection of its own. As in ADR 0003, CustosHome does not match them; the program that asks can, with the `image` of the container and the package of the other entry.

## Not now

- **Updates:** how a service is updated (a description, version 1.1) and running an update. Running one needs its own decision: whoever may create containers has full access to the host, a fixed version stands in a compose file the Docker package cannot write, and an update of CustosHome or the reverse proxy cuts the connection it runs over.
- **The log:** each request of a program that asks every few minutes is a line in the log. How the log deals with that is a general question, answered elsewhere.

## Consequences

- One place to maintain what is known about a system, for every program and for the assistant: "Is everything all right at home?" is one question.
- A package joins with one or two tools and a small file; without them nothing changes for it.
- Order: CustosHome with the kind `service` first, then the packages. First Docker, Home Assistant, Omada, AdGuard Home, FRITZ!Box and GitHub.
