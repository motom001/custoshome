# ADR 0003: Eine Frage an jedes Smart-Home-System

[English](0003-one-question-for-every-home-system.md) · **Deutsch**

- **Status:** angenommen (Rahmen, Möglichkeit A)
- **Datum:** 14.12.2026
- **Issue:** #90
- **Baut auf:** [Smart-Home-Werkzeuge](../smart-home-tools.de.md) (Namen, Arten, Werte, Einheiten), [ADR 0002](0002-discovery-and-network-tools.de.md) (Pakete legen eine Inhaltsart fest, Finder am Werkzeugnamen), basis-app ADR 0003 (Leseregeln) und ADR 0004 (Verbindungen)

## Ausgangslage

Die Website verspricht: „Gleiche Fragen, gleiche Werkzeuge: Räume, Geräte und Szenen heißen bei Home Assistant, Homey, Hue und Zigbee2MQTT gleich; der Assistent fragt einmal und bekommt die Antwort aus jedem System.“

Zur Hälfte stimmt das heute. [Smart-Home-Werkzeuge](../smart-home-tools.de.md) legt die Namen fest (`rooms.list`, `devices.list`, `devices.get`, `scenes.list` …), die Gerätearten nach Matter, die Werte mit ihren Einheiten und die Form einer Antwort. Die vier Pakete halten sich bei den Namen daran. Drei Dinge fehlen:

1. **Der Assistent fragt immer noch viermal.** „Welche Räume gibt es?“ heißt `home_assistant.rooms.list`, `homey.rooms.list`, `hue.rooms.list` und `zigbee2mqtt.rooms.list`, jeweils mit `instance`, wenn es mehrere Verbindungen gibt.
2. **Nichts prüft das Versprechen.** Die Tabelle ist ein Dokument. Kein Test stellt sicher, dass eine `dimmable_light` von Hue so aussieht wie eine von Homey, und die gemeinsame Testsammlung, die das Dokument ankündigt, gibt es noch nicht.
3. **Niemand kann CustosHome sagen, welche Werkzeuge die gemeinsame Sprache sprechen.** Der Name allein reicht nicht: `omada.devices.list` listet Netzwerkgeräte, keine Lampen.

Thomas’ Fahrplan: Objektkategorien festlegen, Objekte festlegen, Pakete geben an, welche Objekte aus einem gemeinsamen Katalog sie bedienen, und Rechte können sich später auf Objekte beziehen („alles im Büro“), egal woher sie kommen. Dieselbe Lampe in zwei Systemen (Zigbee2MQTT und Home Assistant) zusammenzuführen, hält er für zu tief, und er stellt die Kernfrage: **Soll CustosHome inhaltlich tief hineingehen oder nur den Rahmen liefern?**

Alle Namen, Räume und Geräte in diesem Dokument sind ausgedacht.

## Die Kernfrage: Rahmen oder Inhalt

| Möglichkeit                                                                                                                                                                                       | Dafür                                                                                                                                                                                      | Dagegen                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. Rahmen** (gewählt): CustosHome legt die Sprache fest und prüft sie, fragt alle Quellen auf einmal und nennt die Quelle. Die Pakete übersetzen. Nichts wird zusammengeführt oder gespeichert. | klein; kein eigener Zustand, bleibt ein durchreichender Zugang; ein neues System braucht nur ein Paket; ein Fehler bleibt in einem Paket; die Antwort sagt ehrlich, woher jedes Ding kommt | dieselbe Lampe kann zweimal erscheinen; gleichnamige Räume bleiben getrennte Einträge                                                                                                                                                                                                                                                      |
| **B. Inhalt**: CustosHome führt ein eigenes Verzeichnis von Räumen und Geräten, erkennt Dubletten (IEEE-Adresse, Matter-Kennung, Name), lässt den Admin eine führende Quelle wählen               | eine Lampe ist eine Lampe; eine Raumliste                                                                                                                                                  | CustosHome wird selbst ein Smart-Home-System neben denen, die es liest; es muss Zustand speichern, auffrischen und abgleichen; eine falsche Zuordnung ist schlimmer als eine sichtbare Dublette (der Assistent schaltet das Falsche); jedes Paar von Systemen hat eigene Regeln (Z2M in HA, Hue in Homey …); weit weg von „klein anfangen“ |
| **C. Nichts Neues**: jedes Paket behält seine eigenen Werkzeuge                                                                                                                                   | keine Arbeit                                                                                                                                                                               | das Versprechen bleibt halb wahr; der Assistent braucht vier Aufrufe und muss jedes System kennen                                                                                                                                                                                                                                          |

**Entscheidung: A, der Rahmen** (Thomas, 14.12.2026). CustosHome gehören nur drei Dinge: die **Sprache** (welche Objekte, Felder, Arten, Werte und Einheiten es gibt), die **Prüfung**, dass ein Paket sie spricht, und **der eine Aufruf**, der alle Quellen fragt und die Antworten nebeneinanderstellt. Was eine Homey-„socket“ oder ein Home-Assistant-`cover` ist, wie ein System gefragt wird und was seine Werte bedeuten, bleibt im Paket, wie heute.

Dubletten sind kein Grund für B. Ein Zuhause, in dem Zigbee2MQTT Home Assistant beliefert, hat das selbst so gewählt, und welche Seite der Assistent sieht, entscheidet der Admin mit einer Leseregel, die es heute schon gibt: „Claude liest `zigbee2mqtt.devices` nicht“ macht Home Assistant zur führenden Quelle, ganz ohne Zuordnung (Entscheidung 4).

## Entscheidungen

### 1. Die Sprache ist ein Vertrag mit Version: `home` 1

- [Smart-Home-Werkzeuge](../smart-home-tools.de.md) wird der Vertrag **`home` Version 1**, mit einem JSON Schema je Antwort (`schema/home/1.json` in custoshome-registry) neben dem Dokument. Das Dokument bleibt die lesbare Form; geprüft wird das Schema.
- **Objekte in Version 1:** Raum, Gerät, Szene. Mehr nicht.
  - **Raum:** `id`, `name`, `in` (Stockwerk oder Bereich drumherum, oder null), `devices` (Anzahl).
  - **Gerät:** `id`, `name`, `room` (Name oder null), `kind`, `values`, `reachable`, wahlweise `other`.
  - Eine `id` beginnt mit dem Kurznamen des Systems und einem Doppelpunkt (`hue:…`, `ha:…`).
  - **Szene:** `id`, `name`, `room` (oder null), wahlweise `active` (fehlt oder null, wenn das System es nicht weiß).
- **Kategorien sind Eigenschaften, keine Hierarchie.** Ein Gerät hat genau eine `kind` aus der Matter-Tabelle (Licht, Thermostat, Kontaktsensor …). „Alles zu Licht“ oder „alles zu Klima“ ist ein Filter über Arten, kein eigener Baum.
- **Ein Messwert ist kein Objekt.** Er ist ein Wert eines Geräts (`temperature`, `power` …) mit Einheit und Zeit, wie die Tabelle sagt. Der Verlauf bleibt vorerst ein Werkzeug je Paket (`history.get`).
- Automationen, Flows, Benutzer, Energie-Übersichten und alles andere bleiben beim Paket, unter seinem eigenen Namen.
- Ein neues Objekt oder Feld ist eine neue **Unterversion** (`home` 1.1), die nur hinzufügt; was die Bedeutung ändert, ist Version 2. Ein Paket sagt, welche Version es spricht.

### 2. Ein Paket sagt, dass es `home` spricht

Eine neue Inhaltsart `home` von CustosHome (`registry.yaml`: `kinds: [mcpUpstream, discovery, home]`), wie `discovery` in ADR 0002. Ein Paket bringt `contents/home.yaml` mit, ein Eintrag je Werkzeug, das dem Vertrag folgt:

```yaml
# packages/hue/contents/home.yaml
- { key: "home.rooms.list:1", name: Rooms, tool: rooms.list }
- { key: "home.devices.list:1", name: Devices, tool: devices.list }
- { key: "home.scenes.list:1", name: Scenes, tool: scenes.list }
```

- `key` nennt das gemeinsame Werkzeug und die Version des Vertrags, `tool` das eigene Werkzeug des Pakets, das dafür antwortet. So darf ein Paket einen eigenen Namen behalten, und `omada.devices.list` kommt nie dazu, weil Omada keine `home.yaml` mitbringt.
- **basis-app braucht nichts Neues.** Inhaltsarten, `key`/`name` im signierten Katalog und `manager.contents()` gibt es schon (ADR 0002). Die Regel der Registry gilt: Erst wird CustosHome mit der Art `home` veröffentlicht, dann die Pakete, die sie mitbringen.
- **Die Prüfung:** Jedes Paket mit einer `home.yaml` durchläuft die **gemeinsame Testsammlung** von custoshome-registry: ausgedachte Geräte jeder Art, und seine Antworten müssen zum Schema passen. Sonst schlägt `npm run check` fehl. Das ist die Testsammlung, die [Smart-Home-Werkzeuge](../smart-home-tools.de.md) angekündigt hat.

| Möglichkeit                                               | Dafür                                                                  | Dagegen                                                                            |
| --------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Inhaltsart `home`** (gewählt)                           | keine Änderung in basis-app; derselbe Weg wie beim Finden; je Werkzeug | eine kleine Datei mehr je Paket                                                    |
| Ein Feld am Werkzeug im basis-app-Manifest (`implements`) | nah am Werkzeug                                                        | das basis-app-Schema wächst für etwas, das nur CustosHome braucht                  |
| Nur am Werkzeugnamen erkennen (`*.rooms.list`)            | gar keine Datei                                                        | erwischt Werkzeuge, die etwas anderes meinen (`omada.devices.list`); keine Version |

### 3. Drei gemeinsame Werkzeuge im Zugang: einmal fragen, aus jeder Quelle antworten

- CustosHome bietet, wie `custoshome.gateway.status`, die Lesewerkzeuge **`home.rooms.list`**, **`home.devices.list`** (Filter `room`, `kind`, `query`, wie im Vertrag) und **`home.scenes.list`**.
- Ein Aufruf geht an jede **Verbindung** jedes Pakets, das das Werkzeug angibt, gleichzeitig, mit einer Zeitgrenze je Quelle (5 s), und nur an die, die die aufrufende App lesen darf: Jeder innere Aufruf wird unter seinem eigenen Pfad gegen die Leseregeln geprüft (`hue.@living_room.rooms.list`). Die Rechte brauchen also nichts Neues. Wer Hue nicht lesen darf, bekommt auch über `home.*` keine Hue-Antworten.
- Jeder Eintrag trägt seine **Quelle**: `source: { package: "hue", connection: "living_room", name: "Hue Wohnzimmer" }`. Die Kennung bleibt die des Pakets (`hue:3f2a…`); mit `source` ist sie eindeutig, und ein späteres Schalten findet über beide den Weg zurück.
- Eine Quelle, die scheitert oder zu langsam ist, verdirbt die Antwort nicht: Sie steht unter `failed` mit ihrem Grund, die anderen antworten.
- Der Text für den Assistenten ist nach Raum sortiert, so stehen „Küche (Homey)“ und „Küche (Home Assistant)“ nebeneinander. Das ist Ordnung, kein Zusammenführen: Es bleiben zwei Einträge.
- Jeder Aufruf steht im Protokoll als `home.devices.list`; die Anfragen der gefragten Pakete sind seine Schritte, wie bei jedem Aufruf. Welche Verbindungen gefragt werden, entscheiden allein die Rechte des Aufrufers: Das Werkzeug bekommt sie von basis-app als `McpToolContext.may`.
- Die Werkzeuge jedes Pakets bleiben, wie sie sind: für alles jenseits des Vertrags und für einen Assistenten, der ein System gezielt fragen will.

### 4. Dubletten werden gezeigt, nicht zusammengeführt

- CustosHome ordnet Objekte nicht quellenübergreifend zu: kein Verzeichnis, keine „dieselbe Lampe“-Erkennung, keine führende Quelle in den Daten.
- **Eine führende Quelle ist eine Leseregel.** Beliefert Zigbee2MQTT Home Assistant, schreibt der Admin „Claude liest `zigbee2mqtt.devices` nicht“ (basis-app ADR 0003), und `home.devices.list` zeigt die Lampen einmal, aus Home Assistant. Der Testlauf zeigt schon heute, warum.
- Eine spätere Version des Vertrags kann ein freiwilliges Feld `hardware` bekommen (IEEE-Adresse, Matter-Kennung), damit der Assistent selbst sieht, dass zwei Einträge ein Gerät sind. CustosHome würde es auch dann nur weitergeben. Nicht in Version 1.

### 5. Rechte auf Objekte kommen später, und nur über den Vertrag

„Claude darf alles im Büro lesen“ oder „keine Kameras“ sind Bedingungen an den **Inhalt** einer Antwort, nicht an das Werkzeug. Die heutigen Leseregeln entscheiden **vor** einem Aufruf, an seinem Pfad; Rechte auf Objekte müssten **danach** filtern.

- Im Rahmen von A geht das, weil jede `home`-Antwort dieselben Felder hat: eine Bedingungsart `room` oder `kind` (basis-app ADR 0003 nennt `room` schon als spätere Art) würde Einträge von `home`-Antworten nach `room` und `kind` filtern.
- Das trägt nur, wenn es jedes Werkzeug filtert, das `home` spricht, auch die eigenen des Pakets (`homey.devices.list` zeigte das Büro sonst trotzdem), und wenn ein Schalten das Objekt prüft, bevor es läuft.
- Dafür braucht es eine eigene ADR, wenn die Entscheidungen 1 bis 3 laufen. Nichts in 1 bis 3 steht dem im Weg.

### 6. Wo der Code lebt

| Wo                      | Was                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **basis-app**           | Nichts Neues.                                                                                                                                           |
| **CustosHome-Zugang**   | Die Inhaltsart `home` in `registry.yaml`, ein Modul `gateway/src/home.ts` (liest die Angaben, fragt die Quellen, ergänzt `source`), die drei Werkzeuge. |
| **custoshome-registry** | `schema/home/1.json`, die gemeinsame Testsammlung, `contents/home.yaml` in Home Assistant, Homey, Hue und Zigbee2MQTT, die Prüfung in `npm run check`.  |

### 7. Reihenfolge

1. Schema und gemeinsame Testsammlung; die vier Pakete bestehen sie (was dabei an Unterschieden auftaucht, wird in den Paketen behoben).
2. Art `home` und `home.rooms.list`, `home.devices.list`, `home.scenes.list` in CustosHome; danach `home.yaml` in den vier Paketen.
3. Website und Handbuch nennen die drei Werkzeuge; das Versprechen stimmt.

Jeder Schritt nützt für sich: Schon Schritt 1 sorgt dafür, dass die vier Pakete gleich antworten.

## Thomas’ Fahrplan, zugeordnet

| Fahrplan                                                  | Hier                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Objektkategorien festlegen                                | `kind` nach Matter, als Eigenschaft (Entscheidung 1); gibt es, wird geprüft                |
| Objekte festlegen                                         | Raum, Gerät, Szene in `home` 1 (Entscheidung 1)                                            |
| Pakete geben an, welche Objekte des Katalogs sie bedienen | `contents/home.yaml` (Entscheidung 2)                                                      |
| Rechte auf Objekte, egal woher sie kommen                 | später, eigene ADR, möglich dank des Vertrags (Entscheidung 5)                             |
| (Dubletten zusammenführen)                                | nicht gemacht; die Quelle wird gezeigt, eine Leseregel wählt die führende (Entscheidung 4) |

## Folgen

- Der Assistent fragt einmal und bekommt Räume, Geräte und Szenen aus jedem System, jeweils mit Quelle. Das Versprechen der Website stimmt.
- CustosHome bleibt ein Zugang ohne eigenen Inhalt: nichts zu speichern, aufzufrischen oder abzugleichen.
- Ein Paket, das mitmachen will, bringt eine kleine Datei mit und besteht die gemeinsamen Tests; seine übrigen Werkzeuge bleiben frei.
- Dieselbe Lampe kann zweimal dastehen; welche Quelle der Assistent sieht, entscheidet der Admin mit einer Leseregel.

## Nicht jetzt

Schalten über `home` (`home.devices.set`, an Hand der Kennung zum eigenen Schreibwerkzeug des Pakets mit dessen Bestätigung); `home.devices.get` und Verlauf über Quellen hinweg; Automationen im Vertrag; das Feld `hardware`; Rechte auf Objekte (Entscheidung 5); jedes Zusammenführen von Dubletten durch CustosHome.
