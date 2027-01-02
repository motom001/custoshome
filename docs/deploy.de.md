# CustosHome mit Docker betreiben

[English](deploy.md) · **Deutsch**

CustosHome läuft als ein Container. Es bekommt den Docker-Socket gemountet und reicht nur eine feste Liste lesender Anfragen weiter (siehe [Docker-Socket](#docker-socket)). Dein Reverse Proxy (Nginx Proxy Manager, Caddy, Traefik …) gibt ihm eine https-Adresse, die claude.ai braucht.

## Schritte

1. Kopiere [`docker-compose.yml`](../docker-compose.yml) auf deinen Server.
2. Leite einen Hostnamen deines Reverse Proxys mit https auf `127.0.0.1:3000` dieses Servers.
3. Starte. Einzustellen ist nichts:

   ```sh
   docker compose up -d
   ```

4. Öffne CustosHome gleich im Browser und richte es ein: über deinen Reverse Proxy (`https://custoshome.example.org`) oder auf dem Server selbst. Der Assistent fragt nach der Sprache, deinem eigenen Konto mit Passwort und der öffentlichen Adresse (eingetragen ist die, unter der du ihn geöffnet hast) und meldet dich am Ende an. Wer ein frisches CustosHome zuerst öffnet, richtet es ein und wird sein Admin; danach ist der Assistent für immer geschlossen.

   ![Der Einrichtungsassistent](screenshots/setup-de.png)

5. Füge in claude.ai einen eigenen Connector mit der Adresse `https://custoshome.example.org/mcp` hinzu und melde dich an. Eine neue Verbindung darf noch nichts; du erlaubst es unter **Berechtigungen**.

## Docker anbinden

1. Melde dich unter `https://custoshome.example.org/workbench` an und öffne **Pakete**.
2. Installiere das Paket `docker`. Solange der Katalog von [custoshome-registry](https://github.com/motom001/custoshome-registry) noch nicht signiert und veröffentlicht ist, nimm **Paketdatei hochladen** mit einem dort gebauten Archiv (`npx basis-registry catalogue` schreibt `site/archives/docker-<version>.zip`). Die Vorschau zeigt, was sein Code darf; nach deiner Bestätigung wird installiert.
3. Einzutragen ist nichts: Das Paket findet den Docker-Socket des CustosHome-Containers von selbst. Nur für Docker auf einem anderen Host trägst du dessen Adresse unter **Einstellungen** ein.
4. Erlaube Claude unter **Berechtigungen**, das Paket zu lesen. Dann sieht es seine Werkzeuge (Container, ihre Logs und Ressourcen, Compose-Stacks, Images, Volumes, Netzwerke, System), alle nur lesend; [ungenutzte Images zu löschen](#ungenutzte-images-löschen) ist gesperrt, bis du es erlaubst.

## Docker-Socket

CustosHome reicht nur eine feste Liste lesender Anfragen an den Socket weiter (GET auf Container, ihre Logs und Statistiken ohne Streaming, Images, Volumes, Netzwerke, Info und Version), dazu eine, die [ein ungenutztes Image löscht](#ungenutzte-images-löschen), und die fünf Schritte, um [einen Container zu aktualisieren](#einen-container-aktualisieren), und weist alles andere ab, bevor es den Socket erreicht. Im Container antwortet diese Liste unter `http://127.0.0.1:2375`; das Paket docker nimmt sie, wenn seine Adresse leer ist.

**Was das bedeutet:** `:ro` am Socket macht die Docker-API nicht schreibgeschützt. Wer den Socket öffnen kann, kann einen Container mit der Festplatte des Hosts starten, also Root auf dem Host. Die Leseliste von CustosHome ist der Schutz; ein Fehler in CustosHome wäre Root auf deinem Server oder NAS.

Der Container startet nur als Root, um seinem Benutzer ohne Rechte die Gruppe des Sockets zu geben, ausgelesen am Socket selbst; dann gibt er Root endgültig ab, bevor CustosHome läuft. Deshalb erlaubt die Compose-Datei `SETUID`, `SETGID` und `CHOWN` (siehe [Datenordner](#datenordner)) und sonst nichts. Ohne Docker in CustosHome lässt du die Socket-Zeile weg.

### Ungenutzte Images löschen

Alte Images füllen die Festplatte. Das Paket docker (ab 0.7.1) kann sie löschen. Das entscheidest du an einer Stelle, unter **Berechtigungen**: Das Werkzeug `docker.images.remove` ist für jeden KI-Assistenten und API-Schlüssel gesperrt, bis du das **Löschen** erlaubst, in seiner eigenen Zeile oder für das ganze Paket. Das gilt auch für ein gesperrtes Werkzeug, das ein späteres Update des Pakets mitbringt: Ist das Paket erlaubt, ist es sofort offen. Mit Nachfrage zeigt es vorher jedes Image mit Name, Alter und Größe und löscht nur die Liste, die du bestätigst.

Dafür reicht CustosHome eine ändernde Anfrage an Docker weiter: ein einzelnes Image über seine volle Kennung löschen. Ein Image, das ein Container nutzt, ob er läuft oder gestoppt ist, weist es ab, und es erzwingt nie etwas. Die Anfrage geht nur vom Paket docker aus durch: Seine Adresse trägt ein Geheimnis, das bei jedem Start neu ist. Andere Programme, die Port 2375 erreichen (mit `network_mode: host`), können also nur lesen.

Ein gelöschtes Image lässt sich meist neu laden; ein selbst gebautes oder ein alter Stand ohne Namen kann endgültig weg sein.

### Einen Container aktualisieren

Für Programme wie DomusVigil bietet CustosHome fünf enge Schritte an, jeder ein Werkzeug des Pakets docker (ab 0.9.0) mit eigenem Recht, alle gesperrt, bis du sie unter **Berechtigungen** erlaubst. Stellst du sie auf Rückfrage, wartet jeder Schritt auf dein Ja.

- **Image laden:** nur eine andere Version des Images, das der Container schon nutzt.
- **Container darauf umstellen:** Ports, Volumes, Netzwerke, Variablen und alles Übrige bleiben, wie sie sind. Der alte Container wird gestoppt und als `<Name>-custoshome-old` aufgehoben. Startet der neue nicht, geht CustosHome von selbst zurück.
- **Alten Container zurückholen** oder **den aufgehobenen entfernen**; seine Volumes bleiben immer.
- **Stand:** was läuft, was fertig ist, was fehlgeschlagen ist und welche alten Container aufgehoben sind. Dieser Schritt liest nur.

Reihenfolge, Sicherung und die Prüfung, ob die neue Version funktioniert, liegen bei dem, der aufruft. Beachte dabei:

- **Daten gehen nicht mit zurück.** Alter und neuer Container nutzen dieselben Volumes. Hat die neue Version eine Datenbank umgebaut, kann die alte sie vielleicht nicht mehr lesen. Sichere vorher.
- **Die Compose-Datei ändert sich nicht.** Steht darin eine feste Version, stellt das nächste `docker compose up` sie wieder her: Ändere die Version auch dort. Derselbe Befehl entfernt auch den aufgehobenen alten Container.
- Welcher Container aktualisiert wird, entscheidest du. Abgelehnt wird nur, was nicht gehen kann: CustosHome selbst, Container, die mit `--rm` gestartet wurden, solche eines Swarm-Dienstes und einer, dessen Netzwerk ein anderer Container mitnutzt.
- Startet CustosHome mitten in einem Schritt neu, holt es den alten Container beim Start zurück.

Ein anderes Image oder andere Einstellungen kann niemand mitgeben: CustosHome nimmt sie vom laufenden Container. Wer sie wählen dürfte, wäre Root auf dem Host. Wie das Löschen eines Images gehen diese Schritte nur vom Paket docker aus durch.

## Home Assistant anbinden

1. Füge in Home Assistant die Integration **Model Context Protocol Server** hinzu und wähle ihre Werkzeuge. Leg ein langlebiges Zugriffstoken an (Profil, Sicherheit), am besten für einen eigenen Benutzer mit nur den Rechten, die der Assistent braucht.
2. Installiere in CustosHome das Paket `home_assistant` (wie bei Docker) und trag unter **Einstellungen** die Adresse ein, unter der CustosHome Home Assistant erreicht, zum Beispiel `http://192.168.1.20:8123` (in Docker klappt eine IP-Adresse besser als `homeassistant.local`), dazu das Token. Das Token wird versiegelt gespeichert.
3. CustosHome verbindet sich und bietet die Werkzeuge von Home Assistant als `home_assistant.<gruppe>.<werkzeug>` an. Lesende Werkzeuge sind für einen neu zugelassenen KI-Assistenten offen; schaltende und ändernde bleiben verborgen, bis du sie unter **Berechtigungen** erlaubst, und dann fragt jeder Aufruf nach deiner Bestätigung. Das Status-Werkzeug `custoshome_gateway_status` sagt, ob die Verbindung steht.

## Mein Bereich und die Werkbank

**Mein Bereich** ist für alle mit einem Konto: **Rückfragen** zeigt, was auf dein Ja wartet, **Meine Aufrufe**, was deine KI-Assistenten in deinem Namen getan haben, was du selbst aufgerufen hast und was die API-Schlüssel getan haben, für die du verantwortlich bist oder gefragt wirst. Jeder sieht dort nur das, auch ein Admin. In der **Werkbank** wird CustosHome eingerichtet; sie sieht nur, wer etwas verwaltet, und dort stehen unter **Aufrufe** die Aufrufe von allen. Ohne Werkbank landest du nach der Anmeldung in Mein Bereich.

![Mein Bereich mit den Aufrufen einer Person](screenshots/my-area-calls-de.png)

**Passkeys.** Unter **Mein Konto → Sicherheit → Passkeys** legt jeder seine eigenen an und meldet sich dann mit Fingerabdruck, Gesicht oder Geräte-PIN an. Ein Passkey gehört zur öffentlichen https-Adresse von CustosHome (`CUSTOSHOME_PUBLIC_URL`) und gilt nur dort.

**Anmeldeschutz.** In der Werkbank unter **Anmeldeschutz** legst du fest, nach wie vielen Fehlversuchen eine Anmeldung wie lange gesperrt ist, welche Adressen nie gesperrt werden und wer einen zweiten Faktor oder einen Passkey braucht. Dort stehen auch die gesperrten Anmeldungen, mit **Freigeben**. Die Anmeldung über einen eigenen Anbieter (OpenID Connect, zum Beispiel Authentik oder Keycloak) richtest du ebenfalls dort ein; die Seite nennt die Adresse, die beim Anbieter einzutragen ist. Bis dahin ist sie aus.

## Rückfragen und Mitteilungen

Was ein KI-Assistent nur mit Rückfrage ändern darf, wartet, bis du selbst Ja sagst. Der Assistent bekommt keinen Code, mit dem er bestätigen könnte. Sie stehen in **Mein Bereich** unter **Rückfragen** (`/approvals`): in der Mitte die Liste, daneben die gewählte Anfrage. Die Seite beginnt mit dem Filter **Offen** und zeigt so nur, was wartet; das steht immer oben, egal welcher Filter gewählt ist; am Smartphone führen Pfeile von einer Anfrage zur nächsten. Bist du in der Werkbank, sagt die Zahl neben **Mein Bereich**, wie viele warten. Nach einem Nein fragt die Seite, ob das reicht. **Zugang sperren** stoppt diesen Assistenten sofort mit allen Chats, Plänen, Freigaben und wartenden Anfragen; er bleibt verbunden, und du gibst ihn auf derselben Seite wieder frei. Der **Wartungsmodus** (nur für Admins) weist alle KI-Assistenten und API-Schlüssel ab und meldet alle anderen ab, bis du ihn beendest, auf derselben Seite oder unter **Werkbank → Wartungsmodus**. Mit den anderen Filtern steht darunter, was gerade ohne Rückfrage läuft und was du in den letzten drei Tagen zugelassen oder abgelehnt hast, über welches Gerät, und was abgelaufen ist. Die Filter zeigen nur Zugelassenes, Abgelehntes, Fehlgeschlagenes oder Abgelaufenes, außerdem kannst du nach Chat filtern und suchen. **Fehlgeschlagen** heißt: Du hast es zugelassen, aber es hat nicht geklappt. An jeder Anfrage steht, was der Assistent damit getan hat. Eine Markierung sagt, was im selben Chat in den letzten 24 Stunden war: rot, wenn du etwas abgelehnt hast, gelb bei der ersten Anfrage oder ohne Chat, grün bei einem bekannten Chat. Sie ist nur ein Hinweis, denn zugeordnet wird nach dem Chatnamen, den der Assistent nennt. Jede Anfrage sagt, welcher Assistent aus welchem Chat fragt, worum es geht und welche Rechte er dafür braucht, als Ausschnitt der Tabelle unter **Berechtigungen**. Den Chat und den Zweck eines Plans gibt der Assistent selbst an, geprüft ist beides nicht. Du hast 10 Minuten Zeit. Wiederholt der Assistent dieselbe Änderung oft, öffne an der Anfrage **Nicht jedes Mal fragen …** und wähle **15 Min. alles dieser Art zulassen**: Dann läuft dieselbe Aktion desselben Werkzeugs im selben System für diesen Assistenten ohne Rückfrage, auch wenn sie löscht. Eine andere Aktion, eine andere Art von Eintrag oder ein anderer Assistent wird weiter gefragt. Ebenfalls dort, unter **Mehr erlauben**, gibst du ein ganzes System für 15 oder 60 Minuten frei; vor dem Löschen wirst du dann trotzdem jedes Mal gefragt. Für ein Skript, das nachts läuft, wählt ein Admin dort **Immer ohne Rückfrage erlauben**: Das ändert die **Berechtigungen** für genau diesen Assistenten oder API-Schlüssel und dieses Werkzeug, braucht eine frische Anmeldung und gilt, bis du es unter **Berechtigungen → Letzte Änderungen** zurücknimmst. Hast du dasselbe dreimal zugelassen, steht der Knopf direkt an der Anfrage. Für Löschen gibt es ihn nicht. Was gerade ohne Rückfrage läuft, steht in derselben Liste; öffne es, um zu sehen, welche Änderungen durchgelaufen sind, und um es zu beenden. Solange ein Plan wartet oder läuft, wird beides nicht angeboten. Was du vorher freigegeben hast, gilt weiter für Aufrufe ohne Plan, nie für Abweichungen von einem Plan.

**Pläne.** Für mehrere Änderungen reicht der Assistent zuerst einen Plan ein. Dein Ja erlaubt dessen Aktionen, zum Beispiel „Bereiche: ändern, löschen“, in beliebiger Reihenfolge, so oft wie nötig und für jeden Eintrag, auch beim Löschen. Lesen in denselben Systemen gehört dazu, außer du hast es auf Rückfrage gestellt: Dann muss der Plan es nennen. Eine andere Aktion, etwa Lichter statt Bereiche, oder ein weiteres Recht wartet als „Nicht im zugelassenen Plan“ auf dich; lehnst du ab, endet der Plan. CustosHome erkennt nicht, ob der Assistent den richtigen Eintrag nimmt; lies deshalb die geplanten Schritte, bevor du Löschen zulässt. Jeder Chat hat seinen eigenen Plan, mehrere können gleichzeitig laufen. Sie stehen unter **Rückfragen**, dort kannst du sie beenden. Von selbst endet ein Plan 15 Minuten nach seinem letzten Aufruf, spätestens nach zwei Stunden. Eine zweite Änderung ohne Plan innerhalb von 10 Minuten geht einmal an den Assistenten zurück, bevor du gefragt wirst; eine einzelne Änderung bleibt eine einzelne Rückfrage. Steht an einem Schritt „Noch offen“, setzt der Assistent diese Angaben später ein, etwa die Antworten einer Einrichtung.

**Wer fragt.** Unter der Verbindung, die CustosHome geprüft hat, zeigt eine Anfrage, was der Assistent über sich selbst sagt: seinen Chat oder sein Thema, warum er das möchte, und das Programm (User-Agent), mit dem der Aufruf kam. Um Chat und Grund wird der Assistent gebeten, nicht gezwungen; fehlen sie, steht an der Anfrage „nicht angegeben“. Diese Angaben prüft niemand, und sie können erfunden sein: Sie helfen beim Zuordnen, sind aber kein Beweis. Eine Freigabe gilt immer für die ganze Verbindung, also für alle ihre Chats.

**API-Schlüssel.** Ein Admin legt sie unter **Werkbank → API-Schlüssel** an, für ein Skript oder ein Programm, das allein arbeitet. Ein Schlüssel gehört zu CustosHome, nicht zu einer Person: Nur seine eigene Spalte unter **Berechtigungen** zählt, „ohne Rückfrage“ heißt also auch ohne Rückfrage. Eine Person ist verantwortlich; wer unter **Rückfragen an** steht, bekommt die Mitteilung, und die erste Antwort entscheidet. In die Werkbank, an die Konten und an andere Schlüssel kommt ein Schlüssel nie. Er lässt sich erneuern (das alte Geheimnis geht noch 24 Stunden), anhalten und widerrufen; wird seine Person gesperrt oder gelöscht, geht er an den Admin, der das tut. „Mit Rückfrage“ bedeutet über jede Schnittstelle dasselbe: Ein Aufruf der REST-API (`/rest/v1`) mit einem API-Schlüssel wartet auf derselben Seite auf ein Ja, beim Lesen wie beim Ändern. Einen Code zum Bestätigen bekommt es nicht. Der Aufruf wartet bis zu 40 Sekunden, dann antwortet er mit 202 und `status: "waiting"`; derselbe Aufruf noch einmal wartet weiter, und nach deinem Ja läuft er. Nach einem Nein antwortet er mit 403. Ein neuer Schlüssel darf nichts; unter **Berechtigungen** stellst du jedes Werkzeug je Schlüssel ein, oder du kopierst auf seiner Seite die Berechtigungen eines anderen. Eine Änderung, die gesperrt ist, bis du sie erlaubst, etwa ein Image zu löschen oder einen Container zu aktualisieren, bleibt auch für einen Schlüssel gesperrt, bis du sie erlaubst: in der Zeile dieses Werkzeugs oder für seine ganze Gruppe, seine Verbindung oder sein Paket. Ein einzelner Aufruf mit einem Schlüssel nennt keinen Chat. Nach einem Nein kannst du ihn auf derselben Seite sperren wie einen Assistenten.

**Pläne eines Programms.** Auch ein Programm mit API-Schlüssel reicht einen Plan ein, zum Beispiel für das Update eines Containers: das Image laden, den Container umstellen und danach entweder den alten zurückholen oder ihn entfernen. Du sagst einmal Ja, bevor etwas beginnt. Anders als der Plan eines Assistenten erlaubt er genau die Aufrufe, die du siehst, jeden mit genau diesen Eingaben, auch mehrmals: Ein anderer Container oder eine andere Version fragt dich neu, und lehnst du das ab, endet der Plan. Ein Schritt kann sagen, wann er kommt, etwa „nur wenn die neue Version nicht läuft“; wie der Zweck sind das Angaben des Programms, die niemand prüft. Nur der Schlüssel, der den Plan eingereicht hat, kann ihn nutzen. Eine Textdatei zu ändern bleibt außerhalb von Plänen und fragt für sich.

Für alle, die ein solches Programm schreiben:

| Aufruf                                       | Was er tut                                                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /rest/v1/custoshome/plan/propose`      | reicht `purpose` und `steps` ein (`tool`, `input`, `when`); `tool` ist das `x-rights` der OpenAPI-Beschreibung, `open` ist nicht möglich |
| `GET /rest/v1/custoshome/plan/status?plan=…` | wartet auf die Antwort, sagt später, bis wann der Plan offen ist                                                                         |
| `POST /rest/v1/custoshome/plan/done`         | schließt den Plan ab (`plan`)                                                                                                            |
| jeder Aufruf mit dem Header `Plan: plan_…`   | gehört zum Plan; auch ein lesender, und der verlängert ihn                                                                               |

`data` enthält `plan`, `state` und `until`. Solange du nicht geantwortet hast, bekommt das Programm 202, nach einem Nein 403 mit `code: "person"`. Ein Plan, den es nicht oder nicht mehr gibt, antwortet mit 409 und `code: "plan-over"`, ein Aufruf vor deiner Antwort mit 409 und `code: "plan-waiting"`, und ein Plan, der sich so nicht einreichen lässt, mit 400 und `code: "input"`. Ein Plan endet 15 Minuten nach seinem letzten Aufruf, spätestens nach zwei Stunden.

**Dateien.** Ein Assistent kann einem System eine Datei übergeben, zum Beispiel DomusPagina die ZIP-Datei einer Seite. Dafür bekommt er eine Adresse von CustosHome, die niemand erraten kann; sie gilt 10 Minuten und nimmt mehrere Dateien an. Weitergegeben ist damit noch nichts: Die Anfrage zeigt Name und Größe der Datei, und erst nach deinem Ja schickt CustosHome sie an das System. Jede Datei wird einzeln gefragt, eine Freigabe für Minuten gilt dafür nicht. Ist eine Datei weitergegeben, löscht CustosHome sie, spätestens nach einer Stunde oder bei einem Neustart.

- Die Umgebung des Chats muss die Adresse von CustosHome erreichen dürfen, wie jede andere Adresse im Internet. Darf sie das nicht, fragt der Assistent ohne Datei, und du ziehst sie selbst in die Anfrage.
- Dein Reverse-Proxy muss den Pfad `/upload/` durchlassen, wie `/mcp`, und Dateien dieser Größe erlauben (nginx: `client_max_body_size`).

**Dateien auf einem Server.** Mit den Paketen `sftp`, `nfs`, `webdav` und `ftp` (auch FTPS) listet ein Assistent Dateien auf einem NAS oder Server auf, legt welche ab und holt sie, nur unterhalb des Startordners, den du einträgst. Das Ablegen läuft wie oben. Zum Herunterladen bekommt er ebenfalls eine Adresse (`/download/`), die 10 Minuten und nur für diese eine Datei gilt; wer die Adresse hat, kommt an die Datei. Auflisten, Lesen und Herunterladen laufen ohne Rückfrage, außer du stellst das Lesen unter **Rechte** auf Rückfrage; Ablegen, Ersetzen, Verschieben und Löschen sind eigene Rechte.

- Einen SFTP-Server erkennt CustosHome an seinem Schlüssel: Es merkt sich den ersten und lehnt einen anderen ab. FTPS und `https` brauchen ein Zertifikat einer öffentlichen Stelle oder dessen Fingerabdruck in den Einstellungen; „Verbindung testen“ nennt ihn.
- **Eine Textdatei ändern:** Das Werkzeug `edit` ersetzt genaue Stellen, zum Beispiel die Version in einer Compose-Datei, für Assistenten und für Programme mit API-Schlüssel. Die Anfrage zeigt dir die geänderten Zeilen und kommt jedes Mal; kein Plan und keine Freigabe deckt sie ab. Hat sich die Datei seit dem Lesen geändert, passiert nichts. Passwörter erscheinen beim Lesen als `(hidden)`, und weder Gelesenes noch Geändertes steht im Protokoll der Aufrufe. Besitzer und Zugriffsrechte bleiben; bei WebDAV entscheidet das der Server.
- `edit` ist ein eigenes Recht und gesperrt, bis du es unter **Rechte** öffnest. **Wer Compose-Dateien ändern darf, steuert den ganzen Server.** Leg dafür eine eigene Verbindung an, deren Startordner nur der Ordner der Compose-Dateien ist, öffne `edit` nur für den einen Schlüssel oder Assistenten, der es braucht, und lass es auf Rückfrage.
- NFS (Version 3) hat kein Passwort und keine Verschlüsselung: Der Server vertraut der Adresse von CustosHome und den Nummern von Benutzer und Gruppe. Mit `network_mode: host` kann CustosHome keinen Port unter 1024 benutzen; dann muss die Freigabe andere erlauben (unter Linux „insecure“, auf vielen NAS „Verbindungen von nicht privilegierten Ports zulassen“).
- FTP und `http` sind unverschlüsselt: Passwort und Dateien lassen sich unterwegs mitlesen. Nimm sie nur, wo nichts anderes geht.
- Zum Herunterladen muss dein Reverse-Proxy `/download/` durchlassen, wie `/upload/`.

**Mitteilungen.** Öffne **Mein Konto → Mitteilungen** auf jedem Gerät und schalte sie dort ein; „Test schicken“ zeigt, ob sie ankommen. Auf einem iPhone oder iPad (ab iOS 16.4) öffne CustosHome zuerst in Safari, wähle **Teilen → Zum Home-Bildschirm**, öffne es über das neue Symbol und melde dich dort an. Ein Tipp auf die Mitteilung öffnet die Rückfrage.

- CustosHome schickt sie verschlüsselt über den Push-Dienst des Browser-Herstellers (Apple, Google, Mozilla oder Microsoft); der Container braucht dafür einen Weg ins Internet. Der Dienst kann den Text nicht lesen.
- Um unterwegs zu antworten, muss die Weboberfläche dort erreichbar sein. Sperrt dein Reverse-Proxy sie von außen, kommt die Mitteilung trotzdem an, antworten kannst du aber nur zu Hause oder über dein VPN. CustosHome selbst antwortet jeder Adresse: Welcher Weg von außen hineinführt, bestimmt dein Reverse-Proxy.

## Geräte im Heimnetz finden

Das Paket **Netzwerksuche** (`network_discovery`) findet Geräte, die sich über mDNS (Bonjour) und SSDP (UPnP) melden: Hue-Bridges, Chromecasts, Drucker, SAT>IP-Server, den Router. Multicast verlässt ein Docker-Bridge-Netz nicht, in der Standardeinrichtung hört es also nichts. Dafür läuft CustosHome im Netz des Hosts: in `docker-compose.yml` `ports` löschen, `network_mode: host` einkommentieren und `CUSTOSHOME_HOST=127.0.0.1` setzen, damit Port 3000 nur von diesem Host aus erreichbar bleibt. Ein macvlan-Netz geht auch, mit einer eigenen Adresse im Heimnetz.

Was die Seite **Gefunden** vorschlägt, liest dein KI-Assistent auch, mit dem Werkzeug `custoshome_gateway_suggestions`: welche Pakete zu den gefundenen Systemen passen, unter welcher Adresse, und welche Funde noch kein Paket kennt. Zusammen mit den Gerätelisten des Routers (FRITZ!Box, Omada) und `network_discovery_mdns_list` kann er dir sagen, was sich hinter einer Adresse verbirgt. Er liest nur; installieren bleibt bei dir in der Workbench.

## Was die Compose-Datei tut

| Einstellung                                        | Warum                                                                                              |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Socket gemountet                                   | Docker für das Paket docker, durch die Leseliste von CustosHome                                    |
| `cap_add: [SETUID, SETGID, CHOWN]`                 | der Start findet den Benutzer für den Datenordner und die Gruppe des Sockets, dann gibt er Root ab |
| Port `127.0.0.1:3000`                              | nur der Reverse Proxy auf diesem Server erreicht CustosHome                                        |
| `read_only`, `cap_drop: [ALL]`, keine neuen Rechte | der Container kann sich nicht selbst ändern; Daten liegen nur im Volume                            |
| Volume `custoshome-data`                           | Datenbank, Pakete und Server-Schlüssel; siehe [Sicherung](#sicherung)                              |

## Datenordner

Statt des benannten Volumes kannst du einen Ordner des Hosts mounten, zum Beispiel auf einem UGREEN-NAS (UGOS) `/volume1/docker/custoshome:/data`. Einzustellen ist nichts: Der Start schaut sich den Ordner an.

- Gehört er einem normalen Benutzer (zum Beispiel deinem UGOS-Benutzer), läuft CustosHome als genau dieser Benutzer und ändert keine Rechte.
- Gehört er root oder fehlt er, legt der Start ihn an und übergibt, was root gehört, an den Benutzer `node` des Images (1000:1000).
- Dann schreibt er eine Testdatei. Klappt das nicht, nennen die Seite unter der Adresse von CustosHome und das Protokoll den Ordner, beide IDs und die Lösung, etwa `sudo chown -R 1000:1000 /volume1/docker/custoshome`. Ein `chmod 777` ist nicht nötig. CustosHome sieht alle paar Sekunden wieder nach und macht von selbst weiter.

## Sicherung

Die Werkbank sichert CustosHome unter **Sicherung**. Eine Sicherung enthält die Datenbank (Konten, Verbindungen mit ihren Zugangsdaten, Berechtigungen, Einstellungen, Protokoll) und die installierten Pakete, verschlüsselt.

1. Öffne **Verschlüsselung** und lade das **Notfallblatt** herunter. Darauf steht der Schlüssel; ohne ihn kann niemand eine Sicherung öffnen. Bewahre es getrennt von den Sicherungen auf.
2. Das war es: Ab jetzt sichert CustosHome jede Nacht um 02:00 Uhr und behält die neuesten 7 täglichen, 4 wöchentlichen und 3 monatlichen Sicherungen. Die erste entsteht sofort. Jeden Sonntag stellt es die neueste zur Probe wieder her, ohne deine Daten anzufassen.

**Wo die Sicherungen liegen.** Ohne weiteres Zutun in `backups` im Datenordner, auf derselben Platte wie die Daten. Besser mountest du eine andere Platte oder einen Ordner deines NAS unter `/backups`; CustosHome benutzt ihn von selbst:

```yaml
volumes:
  - custoshome-data:/data
  - /volume2/backups/custoshome:/backups
```

Gehört dieser Ordner root, übergibt der Start den Ordner selbst an den Benutzer von CustosHome. Gehört er jemand anderem, nennt das Protokoll den Befehl, der es behebt. Für eine Kopie außer Haus trägst du unten unter **Sicherung** einen WebDAV-Ordner ein (Nextcloud, viele NAS).

**Uhrzeit.** 02:00 Uhr gilt in der Zeitzone unter **Werkbank → Region** (am Anfang Europe/Berlin). Der Bereich ist zuerst ausgeblendet: Die Suche findet ihn. Ein `TZ` des Containers geht vor.

**Wiederherstellen.** Wähle die Sicherung unter **Sicherung → Wiederherstellen** und bestätige. CustosHome sichert zuerst den jetzigen Stand, spielt die Sicherung ein, beendet sich und wird von Docker neu gestartet (`restart: unless-stopped`). KI-Assistenten bekommen währenddessen die Antwort, es gleich noch einmal zu versuchen. Was nach der Sicherung geändert wurde, ist weg: Ein seitdem geändertes Passwort ist wieder das alte, und ein seitdem verbundener oder erneuerter KI-Assistent muss vielleicht neu verbunden werden. Ein seitdem abgemeldetes Gerät kann wieder angemeldet sein; beende unter **Benutzer** und **KI-Assistenten**, was nicht mehr da sein soll.

**Auf einem neuen Gerät.** Richte CustosHome wie beim ersten Start ein, lade die `.backup`-Datei unter **Sicherung** hoch und stell sie mit dem Schlüssel vom Notfallblatt wieder her. Auch die öffentliche Adresse kommt aus der Sicherung; hat sie sich geändert, setz `CUSTOSHOME_PUBLIC_URL`.

## Protokoll

CustosHome schreibt auf, was es tut: Start und Ende, Anmeldungen, Änderungen, Aufrufe von Werkzeugen und Störungen. Jede Zeile geht in die Ausgabe des Containers (`docker compose logs custoshome`) und in die Werkbank unter **Protokoll**. Dort filterst und durchsuchst du sie und schaltest für 24 Stunden den Debug-Modus ein, während du einen Fehler suchst. Unter **Protokollierung** wählst du, wie viel geschrieben wird, ob es im Arbeitsspeicher liegt (so ist es am Anfang) oder auf dem Datenträger im Datenordner, wie lange es bleibt und ob es auch an einen Log-Server geht. Es nennt, wer was getan hat und wie es ausging, nie ein Passwort, einen Schlüssel oder die Antwort eines Systems. Was genau ein KI-Assistent aufgerufen hat, steht unter **Aufrufe**.

**Gemeldete Fehler.** Jeder kann im Menü unter dem eigenen Namen **Fehler melden** wählen und sieht vorher, was mitgeht. Die Meldung kommt in der Werkbank unter **Gemeldete Fehler** an, neben Fehlern, die die Seite und der Server selbst bemerkt haben. Nichts davon verlässt CustosHome. Es liegt in `errors.db` im Datenordner; eine Sicherung lässt es aus.

**Systemzustand** zeigt, wie ausgelastet der Container ist, welche Prozesse laufen und wie voll die Ordner für Daten und Sicherungen sind.

**Die Suche** in der Kopfleiste der Werkbank findet Bereiche, Einstellungen, Personen und Seiten des Handbuchs. Für das Handbuch holt CustosHome den Suchindex seiner Webseite, wenn jemand sucht, höchstens einmal am Tag; wonach du suchst, bleibt bei dir.

## Einstellungen

Keine ist Pflicht. Jede überschreibt nur; alle beginnen mit `CUSTOSHOME_`. Die alten Namen ohne Präfix gehen übergangsweise noch, mit einer Warnung im Protokoll.

| Variable                        | Standard                                                          | Was                                                                                                                   |
| ------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `CUSTOSHOME_PUBLIC_URL`         | die Adresse aus dem Einrichtungsassistenten                       | die https-Adresse, unter der claude.ai CustosHome erreicht                                                            |
| `CUSTOSHOME_DOCKER_SOCKET`      | `/var/run/docker.sock`, wenn er gemountet ist                     | ein anderer Pfad, oder `off` für kein Docker                                                                          |
| `CUSTOSHOME_DOCKER_BRIDGE_PORT` | `2375`                                                            | Port der Leseliste im Container                                                                                       |
| `CUSTOSHOME_TRUST_PROXY`        | `auto`                                                            | welche Proxys die Client-Adresse setzen dürfen (siehe basis-app)                                                      |
| `CUSTOSHOME_PORT`               | `3000`                                                            | Port im Container                                                                                                     |
| `CUSTOSHOME_HOST`               | alle Adressen                                                     | Adresse, auf der CustosHome lauscht; `127.0.0.1` bei `network_mode: host`                                             |
| `CUSTOSHOME_DATA_DIR`           | `/data`                                                           | Datenbank, Server-Schlüssel, Datei `RESCUE`                                                                           |
| `CUSTOSHOME_BACKUP_DIR`         | `/backups`, wenn es gemountet ist, sonst `backups` im Datenordner | ein anderer Ordner für die Sicherungen                                                                                |
| `CUSTOSHOME_LOG_LEVEL`          | `info`                                                            | wie viel das Protokoll erzählt, bis du es unter **Protokollierung** wählst: `error`, `warn`, `info`, `debug`, `trace` |

Die öffentliche Adresse wird nicht bei jeder Anfrage aus dem Host-Header gelesen: Sie steht in den Anmelde-Antworten für claude.ai (OAuth), und ein gefälschter Header darf sie nicht ändern. Sie wird einmal im Einrichtungsassistenten bestätigt und gespeichert.

Wer an CustosHome arbeitet: [`compose.dev.yml`](../compose.dev.yml) baut das Image aus dem Quellcode, statt es zu laden: `docker compose -f docker-compose.yml -f compose.dev.yml up -d --build`.

## Notfallzugang

Kann sich niemand mehr anmelden, öffne aus dem Heimnetz `/emergency` an der Adresse von CustosHome, gib den Notfallcode vom Notfallblatt ein und setz ein neues Passwort. Ohne Notfallblatt schreib `EMERGENCY_ACCESS` in die Datei `RESCUE` im Daten-Volume; ein einmaliger Link erscheint dann in dieser Datei.

```sh
docker compose exec custoshome sh -c 'echo EMERGENCY_ACCESS > /data/RESCUE'
```
