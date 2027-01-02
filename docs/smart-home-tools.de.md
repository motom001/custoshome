# Smart-Home-Werkzeuge

[English](smart-home-tools.md) · **Deutsch**

Jedes Smart-Home-Paket von CustosHome (Homey, Home Assistant, später Apple Home und andere) bietet dieselben Werkzeuge mit denselben Namen, Gerätearten, Werten und Einheiten. Der Assistent fragt „Ist ein Fenster offen?“ immer gleich, egal welches System antwortet. Vorbild ist **Matter**: Seine Gerätetypen sagen, was ein Gerät ist, seine Cluster, welche Werte es hat und welche Befehle es annimmt. Jedes Paket bildet die Namen seines Systems auf diesen Standard ab; was darin keinen Platz hat, steht unter `other` mit dem Namen des Systems.

Ein Paket für ein System mit eigenem MCP-Server (Home Assistant) darf diesen zusätzlich durchreichen, für alles über den Standard hinaus.

## Werkzeuge

Die Werkzeuge heißen `<paket>.<gruppe>.<werkzeug>`, zum Beispiel `homey.devices.list` und `home_assistant.devices.list`.

| Stufe      | Werkzeug             | Was es tut                                                                                         | Kind      |
| ---------- | -------------------- | -------------------------------------------------------------------------------------------------- | --------- |
| 1 lesen    | `rooms.list`         | Räume und Etagen, mit der Zahl der Geräte                                                          | lesen     |
| 1 lesen    | `devices.list`       | Geräte mit Raum, Art und wichtigstem Wert; Filter `room`, `kind`, `query`                          | lesen     |
| 1 lesen    | `devices.get`        | ein Gerät mit allen Werten, ihrer Einheit und wann sie sich zuletzt geändert haben                 | lesen     |
| 1 lesen    | `automations.list`   | Flows oder Automationen: an oder aus, zuletzt gelaufen                                             | lesen     |
| 1 lesen    | `scenes.list`        | Moods oder Szenen                                                                                  | lesen     |
| 1 lesen    | `history.get`        | Werte eines Geräts über einen Zeitraum: `device`, `value`, `span` (`hour`, `day`, `week`, `month`) | lesen     |
| 1 lesen    | `system.info`        | System, Version, erreichbar, Zahl der Geräte                                                       | lesen     |
| 2 schalten | `devices.set`        | Werte eines Geräts setzen: `device`, `values` (zum Beispiel `{ "on_off": true, "level": 40 }`)     | schreiben |
| 2 schalten | `scenes.activate`    | einen Mood oder eine Szene starten                                                                 | schreiben |
| 2 schalten | `automations.run`    | einen Flow oder eine Automation einmal ausführen                                                   | schreiben |
| 3 ändern   | `automations.enable` | eine Automation ein- oder ausschalten                                                              | schreiben |

Stufe 1 kommt zuerst, nur lesend. Eine neue Verbindung sieht nichts, bis es erlaubt ist; ist ein schreibendes Werkzeug in der Rechte-Matrix erlaubt, zeigt jeder Aufruf seine Vorschau und wartet auf Bestätigung.

## Eine Frage an jedes System

CustosHome selbst bietet `home.rooms.list`, `home.devices.list` (Filter `room`, `kind`, `query`) und `home.scenes.list` ([ADR 0003](adr/0003-one-question-for-every-home-system.de.md)). Jedes fragt das passende Werkzeug jeder Verbindung, die der Assistent lesen darf, gleichzeitig und stellt die Antworten nebeneinander: Jeder Eintrag trägt `source` (`package`, `connection`, `name`), und ein System, das scheitert oder länger als 5 Sekunden braucht, steht unter `failed`. Nichts wird zusammengeführt: Eine Lampe, die Zigbee2MQTT und Home Assistant beide kennen, steht zweimal da. Welche Seite der Assistent sieht, entscheidet eine Leseregel („Claude liest `zigbee2mqtt.devices` nicht“).

Ein Paket macht mit, indem es seine Werkzeuge in `contents/home.yaml` angibt und die Prüfung von custoshome-registry besteht (`schema/home/1.json`):

```yaml
- { key: "home.rooms.list:1", name: Rooms, tool: rooms.list }
- { key: "home.devices.list:1", name: Devices, tool: devices.list }
- { key: "home.scenes.list:1", name: Scenes, tool: scenes.list }
```

## Antworten

Jedes Werkzeug antwortet mit einem kurzen Text für den Assistenten und demselben Inhalt als Daten. Ein Gerät in `devices.list` und `devices.get`:

```json
{
  "id": "homey:3f2a…",
  "name": "Küche Decke",
  "room": "Küche",
  "kind": "dimmable_light",
  "values": {
    "on_off": { "value": true, "changed": "2026-12-13T07:12:00Z" },
    "level": { "value": 40, "unit": "%", "changed": "2026-12-13T07:12:00Z" }
  },
  "other": { "measure_power": { "value": 6.1, "unit": "W" } },
  "reachable": true
}
```

Ids tragen das Paket (`homey:`, `home_assistant:`), damit sie sich nie mischen. Zeiten sind ISO 8601 in UTC; die Einheiten stehen fest (unten), aus 0–1 oder 0–255 eines Systems wird also Prozent.

## Gerätearten (nach den Matter-Gerätetypen)

| Art                   | Matter-Gerätetyp     | Homey-Klasse                               | Home Assistant                         |
| --------------------- | -------------------- | ------------------------------------------ | -------------------------------------- |
| `light`               | On/Off Light         | `light`                                    | `light` (nur an/aus)                   |
| `dimmable_light`      | Dimmable Light       | `light` mit `dim`                          | `light` mit Helligkeit                 |
| `color_light`         | Extended Color Light | `light` mit `light_hue`                    | `light` mit hs- oder xy-Farbe          |
| `plug`                | On/Off Plug-in Unit  | `socket`                                   | `switch` (outlet)                      |
| `switch`              | Generic Switch       | `button`, `remote`                         | `event`, `button`                      |
| `thermostat`          | Thermostat           | `thermostat`                               | `climate`                              |
| `window_covering`     | Window Covering      | `windowcoverings`, `blinds`, `curtain`     | `cover`                                |
| `door_lock`           | Door Lock            | `lock`                                     | `lock`                                 |
| `fan`                 | Fan                  | `fan`                                      | `fan`                                  |
| `air_purifier`        | Air Purifier         | `airpurifier`                              | `fan` (purifier)                       |
| `robot_vacuum`        | Robot Vacuum Cleaner | `vacuumcleaner`                            | `vacuum`                               |
| `contact_sensor`      | Contact Sensor       | `sensor` mit `alarm_contact`               | `binary_sensor` door, window, opening  |
| `occupancy_sensor`    | Occupancy Sensor     | `sensor` mit `alarm_motion`                | `binary_sensor` motion, occupancy      |
| `temperature_sensor`  | Temperature Sensor   | `sensor` mit `measure_temperature`         | `sensor` temperature                   |
| `humidity_sensor`     | Humidity Sensor      | `sensor` mit `measure_humidity`            | `sensor` humidity                      |
| `air_quality_sensor`  | Air Quality Sensor   | `sensor` mit `measure_co2`, `measure_pm25` | `sensor` co2, pm25                     |
| `smoke_alarm`         | Smoke CO Alarm       | `sensor` mit `alarm_smoke`, `alarm_co`     | `binary_sensor` smoke, carbon_monoxide |
| `water_leak_detector` | Water Leak Detector  | `sensor` mit `alarm_water`                 | `binary_sensor` moisture               |
| `energy_meter`        | Electrical Sensor    | `sensor` mit `meter_power`                 | `sensor` energy, power                 |
| `speaker`             | Speaker              | `speaker`                                  | `media_player`                         |
| `video_player`        | Basic Video Player   | `tv`                                       | `media_player` (tv)                    |
| `other`               | —                    | alles andere                               | alles andere                           |

Ein Gerät mit mehreren Teilen (eine Steckdose, die auch Leistung misst) hat eine Art, die erste passende dieser Tabelle, und alle seine Werte.

## Werte (nach den Matter-Clustern)

| Wert                 | Einheit    | Matter-Cluster (Attribut)                          | Homey-Fähigkeit                       | Home Assistant                                    | Setzbar |
| -------------------- | ---------- | -------------------------------------------------- | ------------------------------------- | ------------------------------------------------- | ------- |
| `on_off`             | ja/nein    | On/Off (OnOff)                                     | `onoff`                               | state `on`/`off`                                  | ja      |
| `level`              | %          | Level Control (CurrentLevel)                       | `dim` (0–1)                           | `brightness` (0–255), fan `percentage`            | ja      |
| `color_temperature`  | K          | Color Control (ColorTemperatureMireds)             | `light_temperature` (0–1)             | `color_temp_kelvin`                               | ja      |
| `hue`, `saturation`  | °, %       | Color Control (CurrentHue, CurrentSaturation)      | `light_hue`, `light_saturation` (0–1) | `hs_color`                                        | ja      |
| `temperature`        | °C         | Temperature Measurement                            | `measure_temperature`                 | sensor temperature, climate `current_temperature` | no      |
| `target_temperature` | °C         | Thermostat (OccupiedHeatingSetpoint)               | `target_temperature`                  | climate `temperature`                             | ja      |
| `thermostat_mode`    | Text       | Thermostat (SystemMode)                            | `thermostat_mode`                     | climate `hvac_mode`                               | ja      |
| `humidity`           | %          | Relative Humidity Measurement                      | `measure_humidity`                    | sensor humidity                                   | nein    |
| `illuminance`        | lx         | Illuminance Measurement                            | `measure_luminance`                   | sensor illuminance                                | nein    |
| `occupancy`          | ja/nein    | Occupancy Sensing                                  | `alarm_motion`                        | binary_sensor motion, occupancy                   | nein    |
| `contact_open`       | ja/nein    | Boolean State                                      | `alarm_contact`                       | binary_sensor door, window, opening               | nein    |
| `water_leak`         | ja/nein    | Boolean State                                      | `alarm_water`                         | binary_sensor moisture                            | nein    |
| `smoke`, `co`        | ja/nein    | Smoke CO Alarm                                     | `alarm_smoke`, `alarm_co`             | binary_sensor smoke, carbon_monoxide              | nein    |
| `co2`, `pm25`        | ppm, µg/m³ | Concentration Measurement                          | `measure_co2`, `measure_pm25`         | sensor co2, pm25                                  | nein    |
| `position`           | %          | Window Covering (CurrentPositionLiftPercent100ths) | `windowcoverings_set` (0–1)           | cover `current_position`                          | ja      |
| `locked`             | ja/nein    | Door Lock (LockState)                              | `locked`                              | lock state `locked`                               | ja      |
| `power`              | W          | Electrical Power Measurement (ActivePower)         | `measure_power`                       | sensor power                                      | nein    |
| `energy`             | kWh        | Electrical Energy Measurement                      | `meter_power`                         | sensor energy                                     | nein    |
| `battery`            | %          | Power Source (BatPercentRemaining)                 | `measure_battery`                     | sensor battery                                    | nein    |
| `app`                | Text       | Application Launcher (CurrentApp)                  | —                                     | media_player `app_name`                           | nein    |
| `playback_state`     | Text       | Media Playback (CurrentState)                      | `speaker_playing`                     | media_player state                                | nein    |

Zwei Werte sind absichtlich umgedreht, damit der Assistent es nie muss: `position` 100 % heißt ganz offen (wie bei Homey und Home Assistant; Matter zählt, wie weit geschlossen ist), und `contact_open` ja heißt offen.

Bei `speaker` und `video_player` ist `level` die Lautstärke. `playback_state` ist eins von `playing`, `paused`, `buffering`, `not_playing`; `app` ist der Name der laufenden App, oder null, wenn keine läuft.

## Für ein neues Paket

1. Bilde Geräteart und Werte des Systems auf die beiden Tabellen ab; der Rest bleibt unter `other`.
2. Rechne in die Einheiten oben um.
3. Biete zuerst Stufe 1 an; Schalten und Ändern kommen später, jeweils als schreibendes Werkzeug.
4. Teste mit ausgedachten Geräten jeder Art gegen dieselben erwarteten Antworten (ein gemeinsamer Testsatz kommt mit dem ersten Paket, Homey).
