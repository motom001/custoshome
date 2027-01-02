# ADR 0001: Architektur des CustosHome-Zugangs

[English](0001-gateway-architecture.md) · **Deutsch**

- **Status:** vorgeschlagen
- **Datum:** 13.12.2026
- **Baut auf:** basis-app ADR 0001 (Server-Technik) und ADR 0002 (Werkbank aus Ablago), basis-app Issue #70

## Ausgangslage

Ein Zuhause hat viele Systeme: Container, einen Reverse Proxy, das Netzwerk, ein NAS, Home Assistant, Homey. Jedes hat seine eigene Schnittstelle, manche einen eigenen MCP-Server. Ein KI-Assistent wie Claude soll alle über **eine** Verbindung erreichen, und der Besitzer soll an **einer** Stelle festlegen, welcher Assistent was mit welchem System darf.

Das Bild des Besitzers ist eine **Matrix**: Die Spalten sind die Assistenten, die sich verbinden (Claude auf claude.ai, ein anderer Assistent), die Zeilen sind die Systeme, aufgeklappt bis zu ihren Funktionen und Werkzeugen; jede Zelle sagt, was dieser Assistent mit dieser Funktion darf. CustosHome ist der Wächter, der diese Matrix hält, die Zugangsdaten aller Systeme verwahrt und nichts durchlässt, was die Matrix nicht erlaubt.

Alles, was mehr als eine App braucht, kommt aus basis-app: Konten, Anmeldung mit zweitem Faktor, OAuth 2.1 für MCP-Konnektoren, Rechte, Bestätigung, Protokoll, Werkbank und Paketverwaltung mit signierten Katalogen und WebAssembly-Sandbox. CustosHome ergänzt nur, was einen Zugang fürs Zuhause ausmacht.

Alle Namen und Adressen in diesem Dokument sind ausgedacht.

## Entscheidungen

### 1. Eine App, ein MCP-Endpunkt

CustosHome ist eine einzige Node.js-App in einem Docker-Image. Sie bietet einen MCP-Endpunkt `/mcp` (Streamable HTTP) und die Werkbank für den Besitzer. Der Assistent verbindet sich nur mit der Adresse: Discovery, Client-Registrierung, Anmeldung mit zweitem Faktor und Zustimmung kommen aus `@basis-app/server` (`oauthRoutes`, `pageRoutes`). Die Werkzeugliste liefert `mcpRoutes` (basis-app #191): Es zeigt jeder Person und Verbindung nur die Werkzeuge, die sie benutzen darf, prüft die Eingabe, schickt schreibende Werkzeuge durch die Bestätigung und protokolliert jeden Aufruf.

| Möglichkeit                                     | Dafür                                      | Dagegen                                                                    |
| ----------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| **Ein Zugang, ein Endpunkt** (gewählt)          | eine Anmeldung, eine Matrix, ein Protokoll | der Zugang muss gut geschützt sein (genau darum geht es)                   |
| Je System ein MCP-Server, einzeln hinzugefügt   | nichts zu bauen                            | viele Anmeldungen und Geheimnisse im Assistenten, keine gemeinsamen Rechte |
| Ein allgemeiner MCP-Proxy vor einzelnen Servern | wenig Code                                 | Rechte nur je Server, nicht je Werkzeug; ein Prozess je System             |

### 2. Ein Paket pro System, aus dem signierten Katalog

Jedes System ist ein Paket in [custoshome-registry](https://github.com/motom001/custoshome-registry): `docker`, `npm` (Nginx Proxy Manager), `omada`, `ugreen`, `home-assistant`, `homey`. Der Besitzer installiert nur, was das Zuhause hat, mit der Paketverwaltung von `@basis-app/packages` (Vorschau, Signatur, Herausgeber, Rechte des Codes). Ein Paket gibt es in zwei Arten:

- **Eigener Code** (Docker, Nginx Proxy Manager, Omada, UGREEN): WebAssembly in der Sandbox von `@basis-app/packages`. Das Manifest nennt seine Werkzeuge (basis-app #192), seine Einstellungen (basis-app #176) und welche Einstellungen Dienstadressen sind. Der Code hat kein Dateisystem und erreicht nur die Adressen, die der Besitzer bestätigt hat; er bekommt seine Einstellungen, Geheimnisse eingeschlossen, im JSON jedes Aufrufs und antwortet mit Text und Daten.
- **Durchreichen** (Home Assistant, Homey): Das Paket bringt keinen Code, nur ein Manifest der Inhaltsart `mcp-upstream` mit Adresse und Anmeldeart des vorgelagerten MCP-Servers. CustosHome verbindet sich selbst als MCP-Client, liest dessen Werkzeugliste und bietet diese Werkzeuge unter dem Namen des Pakets an (Entscheidung 4). Diese Inhaltsart ist eine Besonderheit von CustosHome und lebt hier, über den `Contents`-Port der Paketverwaltung.

| Möglichkeit                                     | Dafür                                                        | Dagegen                                                              |
| ----------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| **WebAssembly-Pakete + Durchreichen** (gewählt) | Sandbox, signiert, installierbar; keine kopierten MCP-Server | Paketcode in C oder Rust; Durchreichen braucht einen Client im Kern  |
| TypeScript-Erweiterungen im Kern                | schnell geschrieben                                          | keine Sandbox: ein Paket könnte die Geheimnisse aller Systeme lesen  |
| Jedes System fest im Image                      | am einfachsten                                               | jedes Zuhause trägt jedes System; kein Katalog, keine eigenen Pakete |

### 3. Zugangsdaten bleiben in CustosHome

Adressen, Tokens, Client-IDs und Geheimnisse der Systeme sind **Paket-Einstellungen** (basis-app #176): Geheimnisse werden mit dem Server-Schlüssel versiegelt, nie wieder angezeigt, nie ins Protokoll oder den Verlauf geschrieben und dem Code eines Pakets nur innerhalb des Aufrufs übergeben. Sie erreichen nie den Assistenten: Kein Werkzeug gibt sie zurück, und keine Werkzeugeingabe trägt sie. Dienstadressen gelten als vom Besitzer bestätigt, deshalb darf die Sandbox sie im Heimnetz erreichen. Ein Dienst mit selbstsigniertem Zertifikat bekommt seinen Fingerabdruck einmal bestätigt (basis-app #193); ein geändertes Zertifikat stoppt die Aufrufe, bis der Besitzer nachsieht. Server-Schlüssel und Datenbank liegen gemeinsam im Daten-Volume. Eine Sicherung enthält nur die Datenbank und die Pakete, verschlüsselt; der Schlüssel steht auf dem Notfallblatt (#142).

### 4. Werkzeugnamen: Paket, Gruppe, Werkzeug

Jedes Werkzeug heißt `<paket>.<gruppe>.<werkzeug>`, zum Beispiel `docker.containers.list`, `docker.containers.logs`, `omada.clients.list`, `home-assistant.lights.turn_on`. MCP sieht denselben Namen mit `_` statt `.` (`docker_containers_list`), weil Claude nur Buchstaben, Ziffern, `_` und `-` annimmt. Die Paketverwaltung lehnt Werkzeuge außerhalb des eigenen Paketnamens ab. Bei durchgereichten Paketen wird der Name des vorgelagerten Werkzeugs übernommen, und das Paket ordnet Werkzeuge über Regeln im Manifest Gruppen zu (Präfixe, sonst eine Gruppe `other`).

Die Gruppen sind die Zeilen der Matrix zwischen System und einzelnem Werkzeug.

### 5. Die Rechte-Matrix

_Seit Dezember 2026 ist das eine Tabelle mit Anlegen, Lesen, Ändern, Löschen und Ausführen je Werkzeug ([basis-app ADR 0006](https://github.com/motom001/basis-app/blob/main/docs/adr/0006-one-table-of-rights.de.md)). Die vier Stufen unten sind Geschichte; Spalten und Zeilen gelten weiter. Ein KI-Assistent bekommt nie mehr als seine Person; ein API-Schlüssel gehört zu CustosHome, und nur seine eigene Spalte zählt._

Die Rechteseite ist eine Matrix (basis-app #197 für das Modell, #198 für die Seite):

- **Spalten:** die verbundenen Apps einer Person (Claude auf claude.ai, ein anderer Assistent, ein fester Client, ein API-Schlüssel), wahlweise auch Rollen und Personen.
- **Zeilen:** Systeme → Gruppen → Werkzeuge, als auf- und zuklappbarer Baum mit festen Kopfzeilen.
- **Zellen:** `keins`, `lesen`, `schreiben nach Bestätigung`, `schreiben`. Eine Stufe am System gilt für alle seine Gruppen und Werkzeuge, eine an der Gruppe für deren Werkzeuge, solange eine tiefere Zeile keine eigene setzt; geerbte Zellen sehen anders aus als gesetzte. Eine ganze Zeile oder Spalte lässt sich auf einmal setzen.
- **Wirksame Stufe** = die niedrigste aus der Stufe der Person, der Stufe der App und den Scopes, denen die Person zugestimmt hat. Eine App bekommt nie mehr als ihre Person und nie Admin-Rechte.
- **Neue Apps starten mit nichts:** Ein KI-Assistent oder API-Schlüssel darf nichts, bis ein Admin es öffnet, und ein später hinzugefügtes Paket ist für alle zu. Offen sind von Anfang an nur das Einreichen eines Plans und die Adresse für Dateien: Sie erreichen selbst nichts.

Die Matrix ist allgemein und lebt in basis-app; CustosHome füllt sie mit den Werkzeugen seiner Pakete.

### 6. Zuerst lesen, ändern nur nach Bestätigung

Die erste Version jedes Pakets bringt nur lesende Werkzeuge. Schreibende kommen später und haben immer eine Vorschau: Ein Aufruf ohne Bestätigung liefert, was passieren würde, und ein Einmal-Token (fünf Minuten, gleiche Person, App, Werkzeug und Eingabe); erst derselbe Aufruf mit diesem Token ändert etwas (`Confirmations` aus `@basis-app/server`). Ein schreibendes Werkzeug, das in der Matrix auf `schreiben` steht, läuft ohne Nachfrage; der Standard für schreibende Werkzeuge ist `schreiben nach Bestätigung`.

Durchgereichte Werkzeuge bekommen ihre Art aus den Angaben des vorgelagerten Servers: `readOnlyHint: true` gilt als lesend, alles andere als schreibend. Für ein schreibendes Werkzeug eines vorgelagerten Servers ist die Vorschau ein eigener Satz von CustosHome („Würde home-assistant.lights.turn_on aufrufen mit …“), weil vorgelagerte Server keine Vorschau kennen.

**Seit #149** fragt CustosHome die Person selbst: Der Aufruf eines KI-Assistenten bekommt kein Token, sondern wartet, bis die Person ihn im Browser zulässt; eine Push-Mitteilung sagt ihr Bescheid (`Approvals` aus `@basis-app/server`). Das Token bleibt für die Werkbank. Seit auch die REST-API ändern darf, wartet ein Aufruf mit einem API-Schlüssel genauso, und zwar auf die Menschen, die der Schlüssel nennt; die erste Antwort entscheidet: „Mit Rückfrage“ bedeutet über jede Schnittstelle dasselbe.

**Seit #156** kann der Assistent zuerst einen Plan einreichen (`custoshome.plan.propose`): alle Schritte der Reihe nach, mit genauer Eingabe. Die Person lässt ihn einmal zu, auch die Schritte, die löschen, und genau diese Schritte laufen. Jeder andere Aufruf währenddessen, auch ein lesender, wartet auf die Person, und ein Nein beendet den Plan. So fällt auf, wenn ein gelesener Text (ein Brief, ein Log) den Assistenten umlenkt. Ein Text, den er vor dem Plan gelesen hat, kann schon im Plan stecken; deshalb wird jeder Plan, der etwas ändert, gefragt. `gateway/src/plans.ts` sitzt dafür zwischen den MCP-Routen und `Approvals`.

**Seit #160** kann ein Assistent zu einer Änderung (Eingabe `origin`) oder einem Plan (`chat`) seinen Chat und seinen Grund nennen, und CustosHome merkt sich den User-Agent des Aufrufs. Die Person sieht alle drei an der Anfrage, als ungeprüft gekennzeichnet. CustosHome nimmt `origin` heraus, bevor es den Aufruf vergleicht, protokolliert oder ausführt; kein Recht, keine Freigabe und kein Plan hängt davon ab. `gateway/src/origin.ts` ergänzt die Eingabe an den Werkzeugen, die die MCP-Routen auflisten.

**Seit #166** führt CustosHome den Assistenten zum Plan: in der Anleitung, die er beim Verbinden bekommt, in der Beschreibung jedes Werkzeugs, das etwas ändert, und in der Antwort auf eine zweite Änderung ohne Plan innerhalb von 10 Minuten. Diese wird nicht gefragt; der Assistent kann einen Plan einreichen oder denselben Aufruf noch einmal schicken, dann wird er als einzelne Änderung gefragt. Das ist nur ein Hinweis, kein Recht hängt davon ab (`gateway/src/together.ts`). Ein Schritt kann Eingaben als offen (`open`) nennen, die erst ein früherer Schritt liefert, etwa das Formular einer Einrichtung. Die Person sieht ihre Namen, der Aufruf darf genau diese ergänzen, alles andere muss übereinstimmen. Nie offen sind die Eingabe, die die Rechte bestimmt, Auswahlen aus einer Liste, Ja/Nein-Eingaben, die Instanz, Pfade und Ähnliches sowie jeder Schritt, der löschen kann. Was ergänzt wird, wird nicht noch einmal gefragt; eine offene Eingabe ist also ein lockereres Ja als eine vollständige.

**Seit #170** ist ein Plan ein Rahmen, keine Liste genauer Schritte wie in #156 und #166. Er erlaubt Aktionen: ein Werkzeug, worauf es wirkt (jede Eingabe mit festen Werten, etwa `area` oder `light`) und die Rechte, die seine Schritte brauchen. Reihenfolge, Anzahl und Einträge werden nicht verglichen, auch nicht beim Löschen: CustosHome kann nicht beurteilen, welcher Eintrag gemeint ist, ein falscher Eintrag innerhalb einer erlaubten Aktion fällt also nicht auf. Eine andere Aktion oder ein weiteres Recht wird als „Nicht im Plan“ angehalten. Lesen in den Systemen des Plans gehört dazu, außer wo die Rechte vor dem Lesen fragen (#168): Dann muss der Plan es nennen. Eine übergebene Datei ist immer genau die, die der Plan nennt. Jeder Aufruf nennt seinen Plan über eine Kennung in der Eingabe `plan`, die CustosHome jedem Werkzeug hinzufügt und wieder herausnimmt; so haben mehrere Chats einer Verbindung gleichzeitig Pläne. Ein Aufruf ohne Kennung gilt, als gäbe es keinen Plan; würde ein offener Plan ihn abdecken, erfährt der Assistent das einmal. Der Name eines Chats wird nur gezeigt, nie verglichen.

Ein Programm mit API-Schlüssel reicht Pläne nach denselben Regeln ein, über die REST-API und mit dem Plan im Header `Plan`, damit die Kennung keiner Eingabe eines Werkzeugs in die Quere kommt. Sein Plan erlaubt genaue Aufrufe, Werkzeug und ganze Eingabe, keine Aktionen: Ein Programm kennt seine Eingaben vorher, es geht also nichts verloren, und das Ja für einen Container gilt nie für einen anderen. Aus demselben Grund darf nichts `open` sein, und die Person sieht die genauen Eingaben statt der Vorschau des Pakets, die bei einem späteren Schritt nur sagen könnte, dass der frühere noch nicht gelaufen ist. Schritte, die einander ausschließen, etwa den alten Container zurückholen oder ihn entfernen, sagen das in `when`; es wird gezeigt, nie geprüft. `gateway/src/rest-plans.ts` legt Header, Zustände und Codes um die REST-Routen von `@basis-app/server`.

**Seit #162** kann ein Durchreich-Paket Werkzeuge seines vorgelagerten Systems nennen, die eine einmalige Adresse für eine Datei ausgeben (`uploads` in `mcpUpstream`). Der Assistent bekommt diese Adresse nie. Er holt sich eine von CustosHome (`custoshome.upload.address`), schickt die Datei dorthin und nennt ihre Kennung im Aufruf; der wartet wie jede Änderung auf die Person, und zwar immer, mit Name und Größe. Danach ruft CustosHome das vorgelagerte Werkzeug auf und schickt die Datei; aus der Antwort nimmt es nur den Pfad, der Host kommt aus den Einstellungen. Erreicht der Assistent die Adresse von CustosHome nicht, legt die Person die Datei in die Anfrage. Adressen werden nur als Hash gehalten, gehören zu einer Verbindung und einem Werkzeug und sind im Protokoll der Aufrufe unkenntlich. `gateway/src/uploads.ts` verwaltet Adressen und Dateien.

**Seit #179** kann ein Paket Server mit Dateien beschreiben (Inhalt `fileStorage`: `maxMB` und seit #184 `protocols`). Es bringt keinen Code mit: Paket-Code erreicht keine einfachen Sockets, und so bleiben Passwort und privater Schlüssel aus ihm heraus. CustosHome spricht SFTP, FTPS, FTP, WebDAV und NFS selbst (`gateway/src/storage/`) und bietet je Verbindung des Pakets `<Paket>.files.list`, `read`, `download`, `store` und `change` an. Die Einstellungen heißen fest `protocol`, `server`, `folder`, `user`, `password`, `private_key`, `fingerprint`, `share`, `uid` und `gid`. Jedes Protokoll ist ein eigenes Paket, damit niemand Einstellungen eines anderen sieht. NFS 3 ist hier selbst geschrieben: Die gepflegte Bibliothek für Node kann nur lesen. Außerhalb des Startordners ist nichts erreichbar; bei SFTP werden auch Verknüpfungen geprüft, bei NFS wird keiner gefolgt, bei FTP und WebDAV entscheidet der Server darüber. Den Schlüssel eines SFTP-Servers merkt sich CustosHome bei der ersten Verbindung und prüft ihn, bevor das Passwort hinausgeht; ein Zertifikat ohne öffentliche Stelle zählt nur mit seinem Fingerabdruck in den Einstellungen. Das Herunterladen ist das Gegenstück zum Hochladen: CustosHome holt die Datei zuerst und gibt nach denselben Regeln eine Adresse (`/download/…`) für genau diese Datei aus. **Seit #192** ändert `edit` genaue Stellen einer Textdatei, auch für API-Schlüssel. Mit dem Aufruf kommen die Stellen, nicht die ganze Datei, denn das Lesen verbirgt Passwörter. Der Mensch sieht die geänderten Zeilen; Anfrage, Verlauf und Protokoll enthalten davon nur einen Fingerabdruck. Die Datei wird an ihrem Platz geschrieben, damit Besitzer und Rechte bleiben, und zurückgesetzt, wenn das abbricht.

### 7. Das Protokoll

Jeder Aufruf steht im Protokoll von `@basis-app/server`: wer, über welche App, welches Werkzeug, das Ergebnis (`ok`, `previewed`, `confirmed`, `refused`, `failed`) und eine Zusammenfassung, die das Werkzeug wählt, nie Geheimnisse. Das Protokoll ist per Hash verkettet und für normale Konten nicht änderbar. Netzwerkaufrufe eines Pakets werden nur mit Host und Anzahl protokolliert (kein Pfad, kein Inhalt). Text aus vorgelagerten Systemen wird in der Länge begrenzt, bevor er den Assistenten erreicht, und die Werkzeugbeschreibungen vorgelagerter Server werden dem Besitzer bei der Installation eines Durchreich-Pakets gezeigt, weil sie zum Assistenten sprechen.

### 8. Betrieb mit Docker

- Image `ghcr.io/motom001/custoshome` (Kanäle `next`, `beta`, `latest` wie basis-app), Node 24 auf Alpine, läuft als Benutzer ohne Sonderrechte, Daten in `/data` (Datenbank, Server-Schlüssel, `RESCUE`-Datei für den Notzugang).
- `docker-compose.yml` mit CustosHome und einem **Socket-Proxy** für Docker (zum Beispiel `tecnativa/docker-socket-proxy`, nur `CONTAINERS`, `IMAGES`, `INFO`, `NETWORKS`, `VOLUMES` und kein `POST`): CustosHome bindet den Docker-Socket nie ein; das Paket `docker` erreicht den Proxy als bestätigte Dienstadresse `http://socket-proxy:2375`.
  _Geändert durch #32:_ CustosHome läuft jetzt als ein Container, bindet den Docker-Socket ein und reicht nur eine feste Liste lesender Anfragen weiter; das Paket `docker` nimmt sie ohne Adresse. Kein Socket-Proxy.
- Von außen nur über den Reverse Proxy des Hauses mit HTTPS erreichbar (zum Beispiel Nginx Proxy Manager, `https://custos.home.example`); das ist die Adresse, mit der sich der Assistent verbindet; `PUBLIC_URL` und `TRUST_PROXY` wie in basis-app (seit #37 `CUSTOSHOME_PUBLIC_URL` und `CUSTOSHOME_TRUST_PROXY`, beide optional). Zum ersten Ausprobieren ein Cloudflare-Quick-Tunnel wie in der Demo von basis-app.
- Kein Port der Systeme wird zum Internet geöffnet; CustosHome ist die einzige Tür.

## Reihenfolge

1. basis-app: `@basis-app/server` auf npm (#190), MCP-Baustein (#191), Paket-Einstellungen mit Geheimnissen (#176), Pakete bringen MCP-Werkzeuge (#192), bestätigte Zertifikate (#193), Rechte je App und Gruppe (#197) und die Matrix-Seite (#198).
2. CustosHome: Grundgerüst mit Anmeldung, `/mcp`, Werkbank und leerer Matrix; Docker-Image und Compose; Repository-Einrichtung (CI aus basis-app, Labels, Ruleset).
3. Erstes Paket `docker` (lesen: Container, Images, Logs) über den Socket-Proxy, in custoshome-registry mit den gemeinsamen Registry-Werkzeugen (basis-app #59).
4. Durchreichen für Home Assistant (Anmeldung per Token), danach Homey (Anmeldung per OAuth beim vorgelagerten Server).
5. Weitere Pakete: Nginx Proxy Manager, Omada, UGREEN. Danach schreibende Werkzeuge, jedes mit Vorschau.

## Folgen

- CustosHome bleibt klein: Fast seine ganze Sicherheit kommt aus basis-app, das jede App der Familie testet und nutzt.
- Paketcode wird für WebAssembly geschrieben (C oder Rust mit dem WASI SDK); das ist langsamer als TypeScript, aber ein schlechtes Paket kann nicht die Geheimnisse eines anderen Systems lesen.
- Der Durchreich-Client ist das eine größere Stück Code in CustosHome selbst.
- Bis basis-app #192, #176 und #197 fertig sind, kann CustosHome Anmeldung und eine leere Werkzeugliste bieten, aber noch kein System.

## Offene Punkte

- Der MCP-Server von Homey meldet sich per OAuth mit einem Athom-Konto an: CustosHome ist dann OAuth-Client beim vorgelagerten Server. Zu prüfen, wenn dieses Paket beginnt.
- Ob außer dem Besitzer weitere Personen Konten bekommen (Familienmitglieder mit eigenem Assistenten), ändert nur die Spalten der Matrix, nicht die Architektur.
