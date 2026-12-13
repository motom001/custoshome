# CustosHome

Ein gesichertes Tor zwischen deinem KI-Assistenten und allen Systemen deines Zuhauses. Einmal verbinden, alles sehen, nichts ändern, ohne gefragt zu werden.

[English](README.md) · **Deutsch**

## Warum

In einem Zuhause laufen heute viele Systeme: Container, ein Reverse Proxy, das Netzwerk, ein NAS, Home Assistant, Homey. Jedes hat seine eigene Schnittstelle, manche ihren eigenen MCP-Server. Wer einen KI-Assistenten mit jedem einzeln verbindet, hat viele Anmeldungen, viele Geheimnisse und keinen gemeinsamen Blick darauf, was der Assistent darf.

CustosHome ist ein MCP-Server vor allen. Der Assistent verbindet sich einmal, per OAuth. CustosHome hält den Zugang zu jedem System und entscheidet, welche Werkzeuge der Assistent sieht.

## So funktioniert es

- **Eine Verbindung:** Der Assistent verbindet sich nur mit der Adresse von CustosHome (OAuth-Erkennung, Client-Registrierung, Zustimmung).
- **Ein Paket je System:** Jedes System ist ein Paket, das seine Werkzeuge mitbringt. Installiere nur, was es bei dir gibt.
- **Erst lesen:** Jedes Paket beginnt nur lesend. Werkzeuge, die etwas ändern, kommen später, und sie fragen immer, bevor sie handeln.
- **Ein Protokoll:** Jeder Aufruf wird festgehalten, damit du siehst, was der Assistent wann getan hat.

## Geplante Pakete

| Paket                | System                                             | Stand        |
| -------------------- | -------------------------------------------------- | ------------ |
| `docker`             | Docker, über einen Socket-Proxy                    | liest        |
| `npm`                | Nginx Proxy Manager                                | liest        |
| `adguard_home`       | AdGuard Home                                       | liest        |
| `@custoshome/omada`  | TP-Link Omada, über die Open API                   | geplant      |
| `@custoshome/ugreen` | UGREEN NAS                                         | geplant      |
| `home_assistant`     | Home Assistant, sein MCP-Server wird durchgereicht | reicht durch |
| `@custoshome/homey`  | Homey, sein MCP-Server wird durchgereicht          | geplant      |

Die Paketnamen können sich noch ändern.

## Grundlage

CustosHome ist eine App der [basis-app](https://github.com/motom001/basis-app)-Familie. Konten, Anmeldung, OAuth, Protokoll, Werkbank und Paketverwaltung kommen aus `@basis-app/server`, `@basis-app/ui`, `@basis-app/workbench` und `@basis-app/packages`. Der signierte Paketkatalog liegt in [custoshome-registry](https://github.com/motom001/custoshome-registry), die Webseite in [custoshome-website](https://github.com/motom001/custoshome-website).

## Stand

Früh. Das Gateway in [`gateway/`](gateway) meldet Claude per OAuth an. In seiner Werkbank (`/workbench`) installiert der Admin ein Paket pro System und legt in der Rechte-Matrix fest, wer welches Werkzeug nutzen darf. Das erste Paket liest Docker ([custoshome-registry](https://github.com/motom001/custoshome-registry)); weitere folgen ([Meilenstein „Read-only start“](https://github.com/motom001/custoshome/milestone/1)).

## Ausprobieren

Node 22.18 oder neuer:

```sh
npm install
npm run build
cd gateway
PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org npm start
```

Beim ersten Start legt CustosHome das Admin-Konto an und zeigt einmal einen Link, mit dem du sein Passwort setzt, 7 Tage gültig. In claude.ai fügst du einen eigenen Connector mit der Adresse `<PUBLIC_URL>/mcp` hinzu. Eine neue Verbindung darf nur lesen; mehr entscheidet die Rechte-Matrix. Ohne `PUBLIC_URL` läuft es auf `http://localhost:3000`, das claude.ai nicht erreicht. Die Daten bleiben in `DATA_DIR` (Standard `.custoshome-data`).

Nach der Anmeldung landest du in der Werkbank: Unter **Systeme** installierst du Pakete, unter **Rechte** liegt die Matrix.

![Werkbank mit installiertem Docker-Paket](docs/screenshots/workbench-systems-de.png)

![Rechte-Matrix: Verbindungen in den Spalten, Systeme in den Zeilen](docs/screenshots/workbench-rights-de.png)

Mit Docker und einem lesenden Socket-Proxy: [docs/deploy.de.md](docs/deploy.de.md).

## Regeln

- Code und Dokumentation auf Englisch, Deutsch ist die erste weitere Sprache jedes Textes.
- Niemals persönliche Daten: Beispiele nutzen ein erfundenes Zuhause.
- Wie wir arbeiten: [AGENTS.de.md](AGENTS.de.md).

## Lizenz

[Apache-2.0](LICENSE)
