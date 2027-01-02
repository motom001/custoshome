# CustosHome

[English](README.md) · **Deutsch**

[![Release](https://img.shields.io/github/v/release/motom001/custoshome?label=Release)](https://github.com/motom001/custoshome/releases/latest)
[![Lizenz](https://img.shields.io/badge/Lizenz-Apache--2.0-blue)](LICENSE)
[![Projekt unterstützen](https://img.shields.io/badge/Unterst%C3%BCtzen-GitHub_Sponsors-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/motom001)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo/logo-wordmark-dark.svg">
  <img src="docs/logo/logo-wordmark.svg" alt="CustosHome" width="300">
</picture>

Ein gesichertes Tor zwischen deinem KI-Assistenten und allen Systemen deines Zuhauses. Einmal verbinden, alles sehen, und selbst entscheiden, was er darf.

Bilder, Handbuch und wie du es installierst: **[die Webseite von CustosHome](https://motom001.github.io/custoshome-website/de/)**. Diese Seite ist der technische Teil.

## Warum

In einem Zuhause laufen heute viele Systeme: Container, ein Reverse Proxy, das Netzwerk, ein NAS, Home Assistant, Homey. Jedes hat seine eigene Schnittstelle, manche ihren eigenen MCP-Server. Wer einen KI-Assistenten mit jedem einzeln verbindet, hat viele Anmeldungen, viele Geheimnisse und keinen gemeinsamen Blick darauf, was der Assistent darf.

CustosHome ist ein MCP-Server vor allen. Der Assistent verbindet sich einmal, per OAuth. CustosHome hält den Zugang zu jedem System und entscheidet, welche Werkzeuge der Assistent sieht.

## So funktioniert es

- **Eine Verbindung:** Der Assistent verbindet sich nur mit der Adresse von CustosHome (OAuth-Erkennung, Client-Registrierung, Zustimmung).
- **Ein Paket je System:** Jedes System ist ein Paket, das seine Werkzeuge mitbringt. Installiere nur, was es bei dir gibt.
- **Nichts von selbst:** Ein neuer KI-Assistent oder API-Schlüssel darf nichts, bis du es unter **Berechtigungen** erlaubst, und ein später installiertes Paket ist für alle zu. Was etwas ändern darf, fragt vorher, außer du erlaubst es ohne Rückfrage.
- **Jede Nacht gesichert:** verschlüsselt, mit wöchentlicher Probe-Wiederherstellung und auf Wunsch mit einer Kopie außer Haus. Wiederherstellen geht in der Werkbank ([docs/deploy.de.md](docs/deploy.de.md#sicherung)).
- **Auch eine REST-API:** Dieselben Werkzeuge antworten unter `/rest/v1` für Skripte, mit einem API-Schlüssel, den ein Admin unter **Werkbank → API-Schlüssel** anlegt. Ein Schlüssel gehört zu CustosHome, nicht zu einer Person: Nur seine eigenen Berechtigungen zählen, eine Person ist verantwortlich, und gefragt werden die, die du auswählst. Ihre OpenAPI-Beschreibung (`/rest/v1/openapi.json`) enthält nur, was der Aufrufer nutzen darf. Was auf Rückfrage steht, wartet unter **Rückfragen** auf dein Ja, bei einem Schlüssel genauso wie bei einem Assistenten; kein Schlüssel kann selbst bestätigen. Der Werkbank-Bereich „Werkzeuge“ listet jedes Werkzeug, ruft es auf und zeigt, was eine andere Person oder ein zugelassener KI-Assistent sieht.

## Pakete

Der signierte Katalog in [custoshome-registry](https://github.com/motom001/custoshome-registry) enthält die Pakete; installiert werden sie in der Werkbank. Einige Beispiele:

| Paket            | System                                                       |
| ---------------- | ------------------------------------------------------------ |
| `docker`         | Docker, über den gemounteten Socket                          |
| `npm`            | Nginx Proxy Manager                                          |
| `adguard_home`   | AdGuard Home                                                 |
| `omada`          | TP-Link Omada, über die Open API                             |
| `ugreen`         | UGREEN NAS                                                   |
| `home_assistant` | Home Assistant, über seine REST- und WebSocket-Schnittstelle |
| `homey`          | Homey, über seine lokale Web-API                             |
| `domusvox`       | DomusVox, dessen eigenen MCP-Server CustosHome durchreicht   |

## Grundlage

CustosHome ist eine App der [basis-app](https://github.com/motom001/basis-app)-Familie. Benutzerkonten, Anmeldung, OAuth, Protokoll, Werkbank und Paketverwaltung kommen aus `@basis-app/server`, `@basis-app/ui`, `@basis-app/workbench` und `@basis-app/packages`. Der signierte Paketkatalog liegt in [custoshome-registry](https://github.com/motom001/custoshome-registry), die Webseite in [custoshome-website](https://github.com/motom001/custoshome-website).

## Stand

Früh. Das Gateway in [`gateway/`](gateway) meldet Claude per OAuth an. In seiner Werkbank (`/workbench`) installiert der Admin ein Paket je Gerät oder Dienst und legt unter Berechtigungen fest, wer welches Werkzeug nutzen darf. Das erste Paket liest Docker ([custoshome-registry](https://github.com/motom001/custoshome-registry)); weitere folgen ([Meilenstein „Read-only start“](https://github.com/motom001/custoshome/milestone/1)).

## Ausprobieren

Node 26 oder neuer:

```sh
npm install
npm run build
cd gateway
npm start
```

Öffne die Adresse im Browser und richte CustosHome ein: Der Assistent fragt nach der Sprache, deinem Konto und der öffentlichen Adresse und meldet dich an. Wer es zuerst öffnet, wird der Admin, also mach es gleich nach dem Start. In claude.ai fügst du einen eigenen Connector mit der Adresse `<öffentliche Adresse>/mcp` hinzu. Ein neu zugelassener KI-Assistent darf noch nichts; was er darf, legst du unter **Berechtigungen** fest. Die Daten bleiben in `.custoshome-data`. Optionale Einstellungen, alle mit `CUSTOSHOME_`: [docs/deploy.de.md](docs/deploy.de.md#einstellungen).

Nach der Anmeldung landest du als Admin in der Werkbank: Unter **Pakete** installierst du Pakete, unter **Verbindungen** legst du je Gerät eine Verbindung an, unter **Berechtigungen** steht in einer Tabelle, wer mit welchem Paket anlegen, lesen, ändern, löschen und ausführen darf; jeder Klick gilt sofort und lässt sich zurücknehmen. Jedes davon kannst du auch mit Rückfrage erlauben, Lesen eingeschlossen.

![Werkbank mit installiertem Docker-Paket](docs/screenshots/workbench-systems-de.png)

![Berechtigungen: zugelassene KI-Assistenten in den Spalten, Pakete in den Zeilen](docs/screenshots/workbench-rights-de.png)

Als ein Container mit Docker: [docs/deploy.de.md](docs/deploy.de.md).

## Regeln

- Code und Dokumentation auf Englisch, Deutsch ist die erste weitere Sprache jedes Textes.
- Niemals persönliche Daten: Beispiele nutzen ein erfundenes Zuhause.
- Wie wir arbeiten: [AGENTS.de.md](AGENTS.de.md).

## Lizenz

[Apache-2.0](LICENSE)
