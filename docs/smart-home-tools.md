# Smart home tools

**English** · [Deutsch](smart-home-tools.de.md)

Every smart home package of CustosHome (Homey, Home Assistant, later Apple Home and others) offers the same tools with the same names, kinds of device, values and units. The assistant asks "is a window open?" the same way, whichever system answers. The model is **Matter**: its device types say what a device is, its clusters say which values it has and which commands it takes. Each package maps the names of its system onto this standard; what has no place in it stays under `other` with the system's own name.

A package of a system with its own MCP server (Home Assistant) may pass that server through as well, for everything beyond the standard.

## Tools

The tools are named `<package>.<group>.<tool>`, for example `homey.devices.list` and `home_assistant.devices.list`.

| Level    | Tool                 | What it does                                                                                      | Kind  |
| -------- | -------------------- | ------------------------------------------------------------------------------------------------- | ----- |
| 1 read   | `rooms.list`         | rooms and floors, with the number of devices                                                      | read  |
| 1 read   | `devices.list`       | devices with room, kind and main value; filter `room`, `kind`, `query`                            | read  |
| 1 read   | `devices.get`        | one device with every value, its unit and when it last changed                                    | read  |
| 1 read   | `automations.list`   | flows or automations: on or off, last run                                                         | read  |
| 1 read   | `scenes.list`        | moods or scenes                                                                                   | read  |
| 1 read   | `history.get`        | values of one device over a time span: `device`, `value`, `span` (`hour`, `day`, `week`, `month`) | read  |
| 1 read   | `system.info`        | system, version, reachable, number of devices                                                     | read  |
| 2 switch | `devices.set`        | set values of a device: `device`, `values` (for example `{ "on_off": true, "level": 40 }`)        | write |
| 2 switch | `scenes.activate`    | start a mood or scene                                                                             | write |
| 2 switch | `automations.run`    | run a flow or automation once                                                                     | write |
| 3 change | `automations.enable` | switch an automation on or off                                                                    | write |

Level 1 comes first, read only. A new connection sees nothing until it is allowed; once a write is allowed in the rights matrix, every call shows its preview and waits for confirmation.

## One question for every system

CustosHome itself offers `home.rooms.list`, `home.devices.list` (filters `room`, `kind`, `query`) and `home.scenes.list` ([ADR 0003](adr/0003-one-question-for-every-home-system.md)). Each asks the matching tool of every connection the assistant may read, at once, and puts the answers side by side: every entry carries `source` (`package`, `connection`, `name`), and a system that fails or takes longer than 5 seconds is named under `failed`. Nothing is merged: a lamp that Zigbee2MQTT and Home Assistant both know appears twice. A read rule decides which side the assistant sees ("Claude does not read `zigbee2mqtt.devices`").

A package joins by declaring its tools in `contents/home.yaml` and passing the check of custoshome-registry (`schema/home/1.json`):

```yaml
- { key: "home.rooms.list:1", name: Rooms, tool: rooms.list }
- { key: "home.devices.list:1", name: Devices, tool: devices.list }
- { key: "home.scenes.list:1", name: Scenes, tool: scenes.list }
```

## Answers

Each tool answers with a short text for the assistant and the same content as data. A device in `devices.list` and `devices.get`:

```json
{
  "id": "homey:3f2a…",
  "name": "Kitchen ceiling",
  "room": "Kitchen",
  "kind": "dimmable_light",
  "values": {
    "on_off": { "value": true, "changed": "2026-12-13T07:12:00Z" },
    "level": { "value": 40, "unit": "%", "changed": "2026-12-13T07:12:00Z" }
  },
  "other": { "measure_power": { "value": 6.1, "unit": "W" } },
  "reachable": true
}
```

Ids carry the package (`homey:`, `home_assistant:`), so they never mix. Times are ISO 8601 in UTC; units are fixed (below), so 0–1 or 0–255 of a system becomes per cent.

## Kinds of device (after Matter device types)

| Kind                  | Matter device type   | Homey class                                 | Home Assistant                         |
| --------------------- | -------------------- | ------------------------------------------- | -------------------------------------- |
| `light`               | On/Off Light         | `light`                                     | `light` (on/off only)                  |
| `dimmable_light`      | Dimmable Light       | `light` with `dim`                          | `light` with brightness                |
| `color_light`         | Extended Color Light | `light` with `light_hue`                    | `light` with hs or xy colour           |
| `plug`                | On/Off Plug-in Unit  | `socket`                                    | `switch` (outlet)                      |
| `switch`              | Generic Switch       | `button`, `remote`                          | `event`, `button`                      |
| `thermostat`          | Thermostat           | `thermostat`                                | `climate`                              |
| `window_covering`     | Window Covering      | `windowcoverings`, `blinds`, `curtain`      | `cover`                                |
| `door_lock`           | Door Lock            | `lock`                                      | `lock`                                 |
| `fan`                 | Fan                  | `fan`                                       | `fan`                                  |
| `air_purifier`        | Air Purifier         | `airpurifier`                               | `fan` (purifier)                       |
| `robot_vacuum`        | Robot Vacuum Cleaner | `vacuumcleaner`                             | `vacuum`                               |
| `contact_sensor`      | Contact Sensor       | `sensor` with `alarm_contact`               | `binary_sensor` door, window, opening  |
| `occupancy_sensor`    | Occupancy Sensor     | `sensor` with `alarm_motion`                | `binary_sensor` motion, occupancy      |
| `temperature_sensor`  | Temperature Sensor   | `sensor` with `measure_temperature`         | `sensor` temperature                   |
| `humidity_sensor`     | Humidity Sensor      | `sensor` with `measure_humidity`            | `sensor` humidity                      |
| `air_quality_sensor`  | Air Quality Sensor   | `sensor` with `measure_co2`, `measure_pm25` | `sensor` co2, pm25                     |
| `smoke_alarm`         | Smoke CO Alarm       | `sensor` with `alarm_smoke`, `alarm_co`     | `binary_sensor` smoke, carbon_monoxide |
| `water_leak_detector` | Water Leak Detector  | `sensor` with `alarm_water`                 | `binary_sensor` moisture               |
| `energy_meter`        | Electrical Sensor    | `sensor` with `meter_power`                 | `sensor` energy, power                 |
| `speaker`             | Speaker              | `speaker`                                   | `media_player`                         |
| `video_player`        | Basic Video Player   | `tv`                                        | `media_player` (tv)                    |
| `other`               | —                    | everything else                             | everything else                        |

A device with several parts (a plug that also measures power) has one kind, the first that fits in this table, and every value it has.

## Values (after Matter clusters)

| Value                | Unit       | Matter cluster (attribute)                         | Homey capability                      | Home Assistant                                    | Set |
| -------------------- | ---------- | -------------------------------------------------- | ------------------------------------- | ------------------------------------------------- | --- |
| `on_off`             | yes/no     | On/Off (OnOff)                                     | `onoff`                               | state `on`/`off`                                  | yes |
| `level`              | %          | Level Control (CurrentLevel)                       | `dim` (0–1)                           | `brightness` (0–255), fan `percentage`            | yes |
| `color_temperature`  | K          | Color Control (ColorTemperatureMireds)             | `light_temperature` (0–1)             | `color_temp_kelvin`                               | yes |
| `hue`, `saturation`  | °, %       | Color Control (CurrentHue, CurrentSaturation)      | `light_hue`, `light_saturation` (0–1) | `hs_color`                                        | yes |
| `temperature`        | °C         | Temperature Measurement                            | `measure_temperature`                 | sensor temperature, climate `current_temperature` | no  |
| `target_temperature` | °C         | Thermostat (OccupiedHeatingSetpoint)               | `target_temperature`                  | climate `temperature`                             | yes |
| `thermostat_mode`    | text       | Thermostat (SystemMode)                            | `thermostat_mode`                     | climate `hvac_mode`                               | yes |
| `humidity`           | %          | Relative Humidity Measurement                      | `measure_humidity`                    | sensor humidity                                   | no  |
| `illuminance`        | lx         | Illuminance Measurement                            | `measure_luminance`                   | sensor illuminance                                | no  |
| `occupancy`          | yes/no     | Occupancy Sensing                                  | `alarm_motion`                        | binary_sensor motion, occupancy                   | no  |
| `contact_open`       | yes/no     | Boolean State                                      | `alarm_contact`                       | binary_sensor door, window, opening               | no  |
| `water_leak`         | yes/no     | Boolean State                                      | `alarm_water`                         | binary_sensor moisture                            | no  |
| `smoke`, `co`        | yes/no     | Smoke CO Alarm                                     | `alarm_smoke`, `alarm_co`             | binary_sensor smoke, carbon_monoxide              | no  |
| `co2`, `pm25`        | ppm, µg/m³ | Concentration Measurement                          | `measure_co2`, `measure_pm25`         | sensor co2, pm25                                  | no  |
| `position`           | %          | Window Covering (CurrentPositionLiftPercent100ths) | `windowcoverings_set` (0–1)           | cover `current_position`                          | yes |
| `locked`             | yes/no     | Door Lock (LockState)                              | `locked`                              | lock state `locked`                               | yes |
| `power`              | W          | Electrical Power Measurement (ActivePower)         | `measure_power`                       | sensor power                                      | no  |
| `energy`             | kWh        | Electrical Energy Measurement                      | `meter_power`                         | sensor energy                                     | no  |
| `battery`            | %          | Power Source (BatPercentRemaining)                 | `measure_battery`                     | sensor battery                                    | no  |
| `app`                | text       | Application Launcher (CurrentApp)                  | —                                     | media_player `app_name`                           | no  |
| `playback_state`     | text       | Media Playback (CurrentState)                      | `speaker_playing`                     | media_player state                                | no  |

Two values are turned around on purpose, so the assistant never has to: `position` 100 % means fully open (as in Homey and Home Assistant; Matter counts how far it is closed), and `contact_open` yes means open.

For `speaker` and `video_player`, `level` is the volume. `playback_state` is one of `playing`, `paused`, `buffering`, `not_playing`; `app` is the name of the running app, or null when none runs.

## For a new package

1. Map the kinds of device and the values of the system onto the two tables; keep the rest under `other`.
2. Convert to the units above.
3. Offer level 1 first; switch and change come later, each as a write.
4. Test with made-up devices of each kind against the same expected answers (a shared test set follows with the first package, Homey).
