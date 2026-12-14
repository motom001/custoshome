# ADR 0003: One question for every smart home system

**English** · [Deutsch](0003-one-question-for-every-home-system.de.md)

- **Status:** accepted (frame, option A)
- **Date:** 2026-12-14
- **Issue:** #90
- **Builds on:** [Smart home tools](../smart-home-tools.md) (names, kinds, values, units), [ADR 0002](0002-discovery-and-network-tools.md) (packages declare a content kind, finders by tool name), basis-app ADR 0003 (read rules) and ADR 0004 (connections)

## Context

The website promises: "Same questions, same tools: rooms, devices and scenes are called the same in Home Assistant, Homey, Hue and Zigbee2MQTT; the assistant asks once and gets the answer from every system."

Half of it holds today. [Smart home tools](../smart-home-tools.md) fixes the names (`rooms.list`, `devices.list`, `devices.get`, `scenes.list` …), the kinds of device after Matter, the values and their units, and the shape of an answer. The four packages follow it by name. Three things are missing:

1. **The assistant still asks four times.** "Which rooms are there?" means `home_assistant.rooms.list`, `homey.rooms.list`, `hue.rooms.list` and `zigbee2mqtt.rooms.list`, each with an `instance` when there are several connections.
2. **Nothing checks the promise.** The table is a document. No test makes sure that a `dimmable_light` from Hue looks like one from Homey, and the shared test set the document announces does not exist yet.
3. **Nobody can tell CustosHome which tools speak the shared language.** The name alone is not enough: `omada.devices.list` lists network devices, not lamps.

Thomas's roadmap: fix the categories of objects, fix the objects, packages say which objects of a shared catalogue they serve, and rights may later refer to objects ("everything in the office"), wherever they come from. Matching the same lamp in two systems (Zigbee2MQTT and Home Assistant) he considers too deep, and he asks the core question: **should CustosHome go deep into the content, or only provide the frame?**

All names, rooms and devices in this document are made up.

## The core question: frame or content

| Option                                                                                                                                                                   | For                                                                                                                                                                                   | Against                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. Frame** (chosen): CustosHome fixes the language and checks it, asks every source at once and names the source. The packages translate. Nothing is merged or stored. | small; no state of its own, stays a read-through gateway; a new system needs only a package; a mistake stays inside one package; the answer says honestly where each thing comes from | the same lamp can appear twice; rooms with the same name stay separate entries                                                                                                                                                                                                                                           |
| **B. Content**: CustosHome keeps its own register of rooms and devices, matches duplicates (IEEE address, Matter id, name), lets the admin choose a leading source       | one lamp is one lamp; one room list                                                                                                                                                   | CustosHome becomes a smart home system of its own, next to the ones it reads; it has to store, refresh and reconcile state; a wrong match is worse than a visible duplicate (the assistant switches the wrong thing); each pair of systems has its own rules (Z2M inside HA, Hue inside Homey …); far from "start small" |
| **C. Nothing new**: every package keeps its own tools                                                                                                                    | no work                                                                                                                                                                               | the promise stays half true; the assistant needs four calls and must know every system                                                                                                                                                                                                                                   |

**Decision: A, the frame** (Thomas, 2026-12-14). CustosHome owns three things only: the **language** (which objects, fields, kinds, values and units exist), the **check** that a package speaks it, and the **one call** that asks every source and puts the answers side by side. What a Homey "socket" or a Home Assistant `cover` is, how a system is asked and what its values mean: that stays in the package, as it does today.

Duplicates are no reason for B. A home where Zigbee2MQTT feeds Home Assistant chose that itself, and the admin decides which side the assistant sees with a read rule that already exists today: "Claude does not read `zigbee2mqtt.devices`" makes Home Assistant the leading source, without any matching (decision 4).

## Decisions

### 1. The language is a versioned contract: `home` 1

- [Smart home tools](../smart-home-tools.md) becomes the contract **`home` version 1**, with a JSON Schema per answer (`schema/home/1.json` in custoshome-registry) next to the document. The document stays the readable form; the schema is what is checked.
- **Objects in version 1:** room, device, scene. Nothing more.
  - **Room:** `id`, `name`, `in` (the floor or area around it, or null), `devices` (number).
  - **Device:** `id`, `name`, `room` (name or null), `kind`, `values`, `reachable`, optionally `other`.
  - An `id` starts with the short name of the system and a colon (`hue:…`, `ha:…`).
  - **Scene:** `id`, `name`, `room` (or null), optionally `active` (left out or null when the system does not know).
- **Categories are properties, not a hierarchy.** A device has exactly one `kind` from the Matter table (light, thermostat, contact sensor …). "Everything about light" or "everything about climate" is a filter over kinds, not a tree of its own.
- **A measurement is not an object.** It is a value of a device (`temperature`, `power` …) with unit and time, as the table says. History stays a tool per package (`history.get`) for now.
- Automations, flows, users, energy dashboards and everything else stay with the package, under its own name.
- A new object or field is a new **minor** version (`home` 1.1) that only adds; anything that changes the meaning is version 2. A package says which version it speaks.

### 2. A package says that it speaks `home`

A new content kind `home` of CustosHome (`registry.yaml`: `kinds: [mcpUpstream, discovery, home]`), as `discovery` in ADR 0002. A package brings `contents/home.yaml`, one entry per tool that follows the contract:

```yaml
# packages/hue/contents/home.yaml
- { key: "home.rooms.list:1", name: Rooms, tool: rooms.list }
- { key: "home.devices.list:1", name: Devices, tool: devices.list }
- { key: "home.scenes.list:1", name: Scenes, tool: scenes.list }
```

- `key` names the shared tool and the version of the contract, `tool` the package's own tool that answers it. So a package can keep a different name of its own, and `omada.devices.list` never joins in because Omada brings no `home.yaml`.
- **basis-app needs nothing new.** Content kinds, `key`/`name` in the signed catalogue and `manager.contents()` exist already (ADR 0002). The rule of the registry holds: CustosHome with the kind `home` is published first, then the packages that bring it.
- **The check:** every package with a `home.yaml` runs the **shared test set** of custoshome-registry: made-up devices of every kind, and its answers must match the schema. `npm run check` fails otherwise. This is the test set [Smart home tools](../smart-home-tools.md) announced.

| Option                                                       | For                                                      | Against                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Content kind `home`** (chosen)                             | no change in basis-app; same path as discovery; per tool | one more small file per package                                           |
| A field on the tool in the basis-app manifest (`implements`) | close to the tool                                        | basis-app schema grows for something only CustosHome needs                |
| Recognise by tool name only (`*.rooms.list`)                 | no file at all                                           | catches tools that mean something else (`omada.devices.list`); no version |

### 3. Three shared tools in the gateway: ask once, answer from every source

- CustosHome offers, like `custoshome.gateway.status`, the read tools **`home.rooms.list`**, **`home.devices.list`** (filters `room`, `kind`, `query`, as in the contract) and **`home.scenes.list`**.
- A call goes to every **connection** of every package that declares the tool, in parallel, with a time limit per source (5 s), and only to those the calling app may read: each inner call is checked against the read rules under its own path (`hue.@living_room.rooms.list`). So the rights need nothing new. Whoever cannot read Hue gets no Hue answers through `home.*` either.
- Every item carries its **source**: `source: { package: "hue", connection: "living_room", name: "Hue living room" }`. The id stays the package's own (`hue:3f2a…`); with `source` it is unique, and a later write finds its way back through both.
- A source that fails or is too slow does not spoil the answer: it is listed under `failed` with its reason, the others answer.
- The text for the assistant sorts by room, so "Kitchen (Homey)" and "Kitchen (Home Assistant)" stand next to each other. That is order, not merging: there are two entries.
- Every call is logged as `home.devices.list`; the requests of the packages it asked are its steps, as for any call. Only the caller's own rights decide which connections are asked: the tool gets them from basis-app as `McpToolContext.may`.
- The tools of each package stay as they are, for everything beyond the contract and for an assistant that wants to ask one system.

### 4. Duplicates are shown, not merged

- CustosHome does not match objects across sources: no register, no "same lamp" detection, no leading source in the data.
- **A leading source is a read rule.** When Zigbee2MQTT feeds Home Assistant, the admin writes "Claude does not read `zigbee2mqtt.devices`" (basis-app ADR 0003), and `home.devices.list` shows the lamps once, from Home Assistant. The test run already shows why.
- A later version of the contract may add an optional field `hardware` (IEEE address, Matter unique id), so the assistant itself can see that two entries are one device. CustosHome would still only pass it on. Not in version 1.

### 5. Rights on objects come later, and only through the contract

"Claude may read everything in the office" or "no cameras" are conditions on the **content** of an answer, not on the tool. Today's read rules decide **before** a call, by its path; rights on objects would have to filter **after** it.

- That is possible in the frame of A, because every `home` answer has the same fields: a condition kind `room` or `kind` (basis-app ADR 0003 already names `room` as a later kind) would filter items of `home` answers by `room` and `kind`.
- It only holds if it filters every tool that speaks `home`, the package's own ones too (`homey.devices.list` would otherwise show the office anyway), and if writes check the object before they run.
- It needs its own ADR, after decisions 1 to 3 run. Nothing in 1 to 3 blocks it.

### 6. Where the code lives

| Where                   | What                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **basis-app**           | Nothing new.                                                                                                                                           |
| **CustosHome gateway**  | The content kind `home` in `registry.yaml`, a module `gateway/src/home.ts` (reads the declarations, asks the sources, adds `source`), the three tools. |
| **custoshome-registry** | `schema/home/1.json`, the shared test set, `contents/home.yaml` in Home Assistant, Homey, Hue and Zigbee2MQTT, the check in `npm run check`.           |

### 7. Order

1. Schema and shared test set; the four packages pass it (the differences that turn up are fixed in the packages).
2. Kind `home` and `home.rooms.list`, `home.devices.list`, `home.scenes.list` in CustosHome; then `home.yaml` in the four packages.
3. Website and manual name the three tools; the promise holds.

Each step is useful by itself: step 1 alone already makes the four packages answer alike.

## Thomas's roadmap, mapped

| Roadmap                                                | Here                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Fix the categories of objects                          | `kind` after Matter, as a property (decision 1); exists, becomes checked      |
| Fix the objects                                        | room, device, scene in `home` 1 (decision 1)                                  |
| Packages say which objects of the catalogue they serve | `contents/home.yaml` (decision 2)                                             |
| Rights on objects, wherever they come from             | later, own ADR, possible because of the contract (decision 5)                 |
| (Matching duplicates)                                  | not done; the source is shown, a read rule picks the leading one (decision 4) |

## Consequences

- The assistant asks once and gets rooms, devices and scenes of every system, each with its source. The website promise holds.
- CustosHome stays a gateway without content of its own: nothing to store, refresh or reconcile.
- A package that wants to join brings a small file and passes the shared tests; the rest of its tools stay free.
- The same lamp can stand twice; the admin decides with a read rule which source the assistant sees.

## Not now

Writes through `home` (`home.devices.set`, routed by id to the package's own write tool with its confirmation); `home.devices.get` and history across sources; automations in the contract; the field `hardware`; rights on objects (decision 5); any matching of duplicates by CustosHome.
