# ADR 0002: Systeme finden und Netzwerk-Werkzeuge

[English](0002-discovery-and-network-tools.md) · **Deutsch**

- **Status:** angenommen
- **Datum:** 13.12.2026
- **Baut auf:** [ADR 0001](0001-gateway-architecture.de.md) (Pakete, Rechte, Protokoll), basis-app Paket-ABI 1 (`api`, `net_tls`, Inhaltsarten)

## Ausgangslage

Heute installiert der Besitzer CustosHome, öffnet den Katalog und muss wissen, welche Pakete zum Zuhause passen. Sein Bild: CustosHome startet, schaut sich um und bietet an, was es gefunden hat. „Ich habe einen Docker-Host gefunden. Docker-Paket installieren?“ Ist Docker installiert, liest es die Container und macht weiter: „Ich habe einen Ablago-Container und Nginx Proxy Manager gefunden. Diese Pakete auch installieren?“ Jedes Paket sagt selbst, woran man es erkennt.

Dieselben Werkzeuge, die sich umschauen, nützen dem Assistenten direkt: „Welche mDNS-Dienste siehst du?“, „Pinge 192.168.1.1 bis .50“, „Welche Ports sind am NAS offen?“, „Wann läuft das Zertifikat des Mailservers ab?“, „Blockt AdGuard noch Werbung?“

Zwei Vorgaben des Besitzers:

- **basis-app wächst nicht.** mDNS, SSDP, Ping und Portscans braucht CustosHome, nicht DomusVox oder Ablago. Nichts davon kommt in basis-app.
- **Klein anfangen.** Jeder Schritt muss für sich nützen.

Alle Namen und Adressen in diesem Dokument sind ausgedacht.

## Entscheidungen

### 1. Was wohin gehört

| Wo                      | Was                                                                                                                                                                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **basis-app**           | **Nichts Neues.** Alles Nötige gibt es schon: Inhaltsarten, die eine App festlegt, `key`/`name` von Inhalten im signierten Katalog, die Host-Funktion `api` (ein Paket ruft die eigene Schnittstelle der App mit den bei der Installation bestätigten Rechten), Werkzeugarten, das Protokoll. |
| **CustosHome-Zugang**   | Die Sonden (mDNS/SSDP-Zuhörer, Ping, TCP-Verbindung, TLS mit STARTTLS) als Modul `gateway/src/network/`, hinter der eigenen Schnittstelle von CustosHome, mit einem Zaun (Entscheidung 4). Der Abgleich und die Seite „Gefunden“.                                                             |
| **custoshome-registry** | Vier kleine Werkzeug-Pakete (Entscheidung 3) und eine Datei `contents/discovery.yaml` in jedem Systempaket, das sich erkennen lässt.                                                                                                                                                          |

Braucht je eine zweite App die Sonden, zieht das Modul in ein eigenes npm-Paket (`@custoshome/netprobe`), weiterhin außerhalb von basis-app.

| Möglichkeit                                                     | Dafür                                                                     | Dagegen                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Sonden in CustosHome, Pakete rufen sie über `api`** (gewählt) | keine Änderung an basis-app; Rechte und Protokoll kommen mit `api`; klein | die Sonden laufen im Prozess des Zugangs, nicht in der Sandbox                 |
| Neue Host-Funktionen `net_udp`, `net_icmp`, `net_tcp` im Runner | Pakete könnten jedes Protokoll sprechen                                   | jede App der Familie trägt rohe Sockets; größere Angriffsfläche in der Sandbox |
| Eine eingebaute Seite „Erkennung“ ohne Pakete                   | am schnellsten                                                            | der Assistent kann sie nicht nutzen; nichts zum Abschalten                     |

### 2. Jedes Paket sagt, woran man es erkennt

Eine neue Inhaltsart `discovery` von CustosHome (`registry.yaml`: `kinds: [mcpUpstream, discovery]`). Ein Paket bringt `contents/discovery.yaml` mit; jeder Eintrag ist ein **Merkmal** mit einem `key` der Form `<Art>:<Wert>` und einem lesbaren `name`:

```yaml
# packages/ablago/contents/discovery.yaml
- {
    key: "docker.image:ghcr.io/motom001/ablago",
    name: Ablago container,
    address: "http://{host}:{port}",
  }
- { key: "http.title:Ablago", name: Ablago web page }
# packages/hue/contents/discovery.yaml
- { key: "mdns:_hue._tcp", name: Hue bridge, values: { address: "https://{host}" } }
- { key: "mac:00:17:88", name: Philips Lighting network card, hint: true }
```

| Art            | Wert                                      | Gefunden von                | Stärke  |
| -------------- | ----------------------------------------- | --------------------------- | ------- |
| `docker.image` | Image ohne Tag                            | Paket `docker`              | sicher  |
| `mdns`         | Diensttyp                                 | `network_discovery`         | sicher  |
| `ssdp`         | Suchziel / Gerätetyp (`urn:…`)            | `network_discovery`         | sicher  |
| `http.title`   | Text im Titel der Startseite              | `network_scan` (auf Wunsch) | gut     |
| `port`         | TCP-Port                                  | `network_scan`              | Hinweis |
| `mac`          | erste drei Bytes (Herstellerkennung, OUI) | `omada`, `adguard_home`     | Hinweis |

Der Build von basis-app übernimmt `key` und `name` jedes Inhalts schon heute in den signierten Katalog (`defaultContentNames`). So kann CustosHome gegen **jedes** Paket des Katalogs abgleichen, installiert oder nicht, ohne neues Feld im Manifest-Schema. `values` enthält Muster für Einstellungen des Pakets, nach ihren Setting-Keys; sie werden aus dem Fund gefüllt. Ein **Vorschlag** ist dann `{ package, name, values }`, zum Beispiel `{ package: "hue", name: "Hue Bridge 192.168.1.40", values: { address: "https://192.168.1.40" } }`. Das ist dieselbe Form, die die geplanten Instanzen eines Pakets nutzen (basis-app #233): „Installieren“ oder, wenn das Paket schon da ist, „Als neue Instanz anlegen“ öffnet das Formular mit diesen Werten. Eine Adresse, die schon in einer Instanz steht, gilt als bekannt und wird nicht erneut angeboten.

### 3. Finder sind Pakete; vier davon sind Werkzeuge

Ein **Finder** ist jedes installierte Paket mit dem Lesewerkzeug `<paket>.discovery.findings`. Es antwortet eine Liste in einer Form:

```json
[
  {
    "type": "docker.image",
    "value": "ghcr.io/motom001/ablago:2.4",
    "host": "192.168.1.30",
    "port": 8080,
    "source": "container ablago"
  }
]
```

Das Paket `docker` bekommt dieses Werkzeug (Container und ihre Images), später `omada` und `adguard_home` (Clients und MAC-Adressen). So entsteht die Kette: Ein neu installiertes Paket kann selbst Finder sein.

Vier neue Pakete, jedes freiwillig, jedes mit eigenen Werkzeugen für den Assistenten:

| Paket               | Werkzeuge                                                                                                                                                                                                                                | Rechte seines Codes |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `network_discovery` | `mdns.list`, `ssdp.list`, `discovery.findings`                                                                                                                                                                                           | `network.listen`    |
| `network_scan`      | `hosts.ping` (Bereich), `ports.check` (Host, Ports), `http.identify` (Host, Port)                                                                                                                                                        | `network.scan`      |
| `tls_check`         | `certificate.check` (Host, Port, Protokoll: https, smtp, imap, pop3, ftp, ldap, reines TLS)                                                                                                                                              | `network.tls`       |
| `dns_check`         | `dns.query` (Name, Typ A, AAAA, CNAME, MX, TXT, PTR, SRV, CAA; Server; Transport udp, tcp, DoT, DoH), `dns.compare` (ein Name gegen mehrere Server), `adblock.test` (eine Liste bekannter Werbe- und Tracker-Domains gegen einen Server) | `network.dns`       |

Der Paketcode ist kleines WebAssembly, das mit `api` die Schnittstelle von CustosHome ruft (zum Beispiel `POST /network/ping`) und die Antwort aufbereitet. CustosHome legt die vier Rechte in `registry.yaml` fest (`code.rights`, heute leer) und beantwortet `api` selbst (heute fest 404 in `gateway/src/packages.ts`). Die Rechte werden bei der Installation gezeigt und bestätigt wie jedes Recht von Paketcode. Ohne das Paket antwortet die Schnittstelle 403, und die Werkzeuge gibt es nicht.

### 4. Der Zaun

Alles ist nur lesend; nichts installiert sich oder meldet sich selbst an. Dazu:

- **Nur das eigene Netz.** Ziele müssen in einem Bereich der Paket-Einstellung „Erlaubte Bereiche“ liegen. Sie beginnt mit dem privaten Netz, in dem CustosHome steht (zum Beispiel `192.168.1.0/24`). Hinzufügen lassen sich nur RFC-1918-, Link-local- und ULA-Bereiche, jeder höchstens so weit wie sein privater Block: `192.168.0.0/8` wird mit dem Hinweis `192.168.0.0/16` abgelehnt, nie auf öffentliche Adressen erweitert. Ein Paket mit leerer Einstellung nimmt die Bereiche, die ein anderes Netzwerkpaket nennt, dann das eigene Netz; die Heimnetze werden also einmal eingetragen. `tls_check` darf zusätzlich Hostnamen prüfen, die der Besitzer einträgt (die eigene öffentliche Domain, `*.home.example` für alle Namen darunter), und sich mit einer Adresse in den Bereichen verbinden (dem Reverse Proxy), während es einen öffentlichen Namen als SNI sendet. Eine Suche oder ein Scan wartet bis zu 30 Sekunden auf den laufenden, statt zu scheitern. `dns_check` fragt nur DNS-Server in den erlaubten Bereichen oder solche, die der Besitzer einträgt (Router, AdGuard Home, Resolver des Providers); die abgefragten Namen sind frei, denn eine Abfrage ändert nichts.
- **Größe und Tempo.** Höchstens 256 Adressen und 100 Ports je Aufruf, 32 gleichzeitig, ein Scan zur Zeit, höchstens 10 Scans je Minute, 60 Sekunden je Aufruf.
- **DNS.** Höchstens 50 Namen je Aufruf und 60 Abfragen je Minute; jede Antwort zeigt Einträge, TTL, Antwortcode, Zeit und ob der Server DNSSEC als geprüft meldet (`AD`-Flag). `adblock.test` zählt eine Domain als geblockt, wenn die Antwort `0.0.0.0`, `::`, `NXDOMAIN` oder `REFUSED` ist, und sagt, welche.
- **Protokoll.** Jeder Aufruf steht im Protokoll: wer, welche App, Bereich, Ports, Anzahlen. Keine Antworten, keine Banner.
- **Rechte-Matrix.** Die Werkzeuge sind von der Art `read`. `network_scan` beginnt für jede verbundene App bei `keine`; der Besitzer öffnet es bewusst.
- **Nur Vorschläge.** Installieren, Zugangsdaten eintragen und einem Zertifikat vertrauen braucht immer den Besitzer.

### 5. Die Seite „Gefunden“

> **Geändert nach dem Test auf einem echten NAS:** Funde sind kein eigener Bereich. Sie stehen unten in der Übersicht, eine Karte pro Fund, Funde desselben Pakets gruppiert („AdGuard Home, 3× gefunden“). Die Aktion heißt „Verbindung einrichten“, nicht „Installieren“: Sie öffnet ein Fenster über der Übersicht mit drei Schritten: das Paket installieren (nachdem der Besitzer gesehen hat, was es darf; entfällt, wenn es schon da ist), die Verbindung mit der gefundenen Adresse einrichten, sie testen. Am Ende zeigt das Fenster die Verbindung. Wer es schließt, bevor der Test geklappt hat, verwirft die Verbindung, außer mit „Trotzdem speichern“. Eine Gruppe wird im selben Fenster Fund für Fund eingerichtet. Eingerichtete Funde verschwinden von selbst, „Nicht jetzt“ blendet einen aus, Funde ohne Paket klappen für ihre Angaben auf. Der Text unten ist der erste Plan.

Ein neuer Bereich in der Werkbank unter „Aufbauen“: Der Abgleich ruft die Finder (beim Start, stündlich und mit dem Knopf „Erneut suchen“), vergleicht die Funde mit den Merkmalen des Katalogs und zeigt:

- **Vorgeschlagen:** Pakete mit einem sicheren Merkmal, mit was gefunden wurde, wo, und welche Adresse es nehmen würde. „Installieren“ öffnet die normale Installations-Vorschau des Paketmanagers mit vorausgefüllter Adresse; es fehlt nur der Zugang.
- **Vielleicht:** Pakete nur mit Hinweisen (MAC, Port).
- **Unbekannt:** Funde, die kein Paket kennt, zum Beispiel als Anlass für ein neues Paket.
- **Schon installiert** und **Ausgeblendet** („nicht jetzt“, „nie“).

Neue Funde stehen nur hier und als Zahl auf der Übersicht, nie in der Instanzliste eines Pakets. Die Seite eines Pakets zeigt nur seine Instanzen; eine, die aus einem Fund entstand, sagt, wo sie gefunden wurde.

Das Mockup zeigt je Paket einen Menüeintrag nur zum Durchklicken. In der App bleiben Pakete ein Bereich des Dreispalten-Rahmens: Die mittlere Spalte listet alle Pakete, die rechte zeigt das gewählte Paket mit seinen Instanzen.

Bevor der erste Finder installiert ist, bietet die Seite `docker` (wenn der Socket gemountet ist) und `network_discovery` an.

### 6. Container und Netzwerk

- **Docker:** geht heute schon über den gemounteten Socket.
- **mDNS und SSDP** nutzen Multicast und sehen aus einem Docker-Bridge-Netz nichts. Der Besitzer wählt in `docker-compose.yml`: `network_mode: host` (am einfachsten, auf einem NAS in Ordnung) oder ein `macvlan`-Netz. Die Seite sagt es, wenn `network_discovery` nichts hört.
- **Ping** nutzt den unprivilegierten ICMP-Socket (`ping_group_range`, von Docker für Container gesetzt); kein `NET_RAW`. Wo der zu ist, weicht `hosts.ping` auf eine TCP-Verbindung zu den Ports 80, 443, 22 aus und sagt das.
- **Portprüfung, TLS und DNS** brauchen nichts Besonderes; DNS über UDP und TCP Port 53, DoT auf 853, DoH über HTTPS.

## Mockup

Ein klickbares Mockup mit ausgedachten Daten zeigt die Seite „Gefunden“, die Merkmale eines Pakets und die vier Werkzeug-Pakete:

| Gefunden                                                       | Merkmale eines Pakets                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Seite Gefunden](../screenshots/discovery-found-de.png)       | ![Merkmale von Ablago](../screenshots/discovery-signs-de.png) |
| **Netzwerk-Scan**                                              | **TLS-Prüfung**                                               |
| ![Netzwerk-Scan](../screenshots/discovery-network-scan-de.png) | ![TLS-Prüfung](../screenshots/discovery-tls-check-de.png)     |
| **DNS-Prüfung mit Werbeblocker-Test**                          |                                                               |
| ![DNS-Prüfung](../screenshots/discovery-dns-check-de.png)      |                                                               |

## Reihenfolge, in kleinen Schritten

1. **Merkmale und Docker** (etwa zwei Tage): Inhaltsart `discovery`, Merkmale in `ablago`, `npm`, `adguard_home`, `home_assistant`, `jellyfin`; `docker.discovery.findings`; Abgleich und Seite „Gefunden“ nur mit Docker.
2. **`tls_check` und `dns_check`** (etwa zwei Tage): nützen allein und brauchen kein besonderes Netz. `dns_check` liefert gleich einen Schnelltest, ob der Werbeblocker wirkt.
3. **`network_discovery`** (etwa zwei Tage): mDNS und SSDP, Merkmale für `hue`, `google_cast`, `xoro_satip`, `printer`, `homey`; Compose mit Host-Netz.
4. **`network_scan`** (etwa zwei Tage): Ping, Ports, HTTP-Titel, Zaun-Einstellungen.
5. **MAC-Hinweise** aus `omada` und `adguard_home`.

Jeder Schritt ist ein Pull Request je Repository und kann für sich stehen bleiben.

## Folgen

- basis-app ändert sich nicht. DomusVox und Ablago tragen keine Netzwerk-Sonden.
- Die Sonden laufen im Prozess des Zugangs mit Nodes eigenen Sockets, nicht in der WebAssembly-Sandbox; sie sind klein, nur lesend und hinter dem Zaun und den Rechten von `api`.
- Ein erkennbares Paket braucht nur eine Datei mehr; Pakete ohne sie bleiben, wie sie sind.
- Merkmale im Katalog sind öffentlich. Sie nennen Produkte, nie Adressen eines Zuhauses.

## Offene Punkte

- `ping_group_range` mit `network_mode: host` hängt vom NAS ab; auf dem UGREEN-NAS ausprobieren.
- Ob „Gefunden“ stündlich von selbst laufen darf oder nur auf Knopfdruck, wenn der Besitzer gesehen hat, wie gesprächig SSDP ist.
- `http.identify` liest nur den Titel und den Kopf `Server`; mehr (Favicon-Hashes) nur, wenn Titel nicht reichen.
