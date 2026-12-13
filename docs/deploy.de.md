# CustosHome mit Docker betreiben

[English](deploy.md) · **Deutsch**

CustosHome läuft als ein Container neben einem [Socket-Proxy](https://github.com/Tecnativa/docker-socket-proxy). CustosHome bekommt nie den Docker-Socket: Es fragt den Proxy, und der beantwortet nur die lesenden Teile der Docker-API, die eingeschaltet sind. Dein Reverse Proxy (Nginx Proxy Manager, Caddy, Traefik …) gibt ihm eine https-Adresse, die claude.ai braucht.

## Schritte

1. Kopiere [`docker-compose.yml`](../docker-compose.yml) auf deinen Server.
2. Leite einen Hostnamen deines Reverse Proxys mit https auf `127.0.0.1:3000` dieses Servers.
3. Starte mit dieser Adresse und der Mail-Adresse des Admins (hier ausgedachte Werte):

   ```sh
   PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org docker compose up -d
   ```

4. Beim ersten Start zeigt das Protokoll einmal einen Link, mit dem du das Admin-Passwort setzt, 7 Tage gültig:

   ```sh
   docker compose logs custoshome
   ```

5. Füge in claude.ai einen eigenen Connector mit der Adresse `https://custoshome.example.org/mcp` hinzu und melde dich an. Eine neue Verbindung darf nur lesen.

## Docker anbinden

1. Melde dich unter `https://custoshome.example.org/workbench` an und öffne **Systeme**.
2. Installiere das Paket `docker`. Solange der Katalog von [custoshome-registry](https://github.com/motom001/custoshome-registry) noch nicht signiert und veröffentlicht ist, nimm **Paketdatei hochladen** mit einem dort gebauten Archiv (`npx basis-registry catalogue` schreibt `site/archives/docker-<version>.zip`). Die Vorschau zeigt, was sein Code darf; nach deiner Bestätigung wird installiert.
3. Trag unter **Einstellungen** des Pakets den Socket-Proxy ein, `http://docker-proxy:2375`, und bestätige die Adresse.
4. Claude sieht jetzt `docker_containers_list`, `docker_containers_inspect`, `docker_containers_logs`, `docker_images_list` und `docker_system_info`, alle nur lesend. Wer sie nutzen darf, legst du unter **Rechte** fest.

## Ohne Socket-Proxy

Wer den Socket-Proxy nicht betreiben möchte: [`docker-compose.socket.yml`](../docker-compose.socket.yml) mountet den Docker-Socket direkt in CustosHome. CustosHome reicht dann nur eine feste Liste lesender Anfragen weiter (GET auf Container, ihre Logs und Statistiken ohne Streaming, Images, Volumes, Netzwerke, Info und Version), unter `http://127.0.0.1:2375` in seinem Container, und weist alles andere ab, bevor es den Socket erreicht.

```sh
DOCKER_GID=$(stat -c %g /var/run/docker.sock) \
PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org \
docker compose -f docker-compose.socket.yml up -d
```

Im Paket docker dann `http://127.0.0.1:2375` statt `http://docker-proxy:2375` eintragen.

**Was das bedeutet:** `:ro` am Socket macht die Docker-API nicht schreibgeschützt. Wer den Socket öffnen kann, kann einen Container mit der Festplatte des Hosts starten, also Root auf dem Host. In diesem Aufbau ist die Leseliste von CustosHome der einzige Schutz; ein Fehler in CustosHome wäre Root auf deinem Server oder NAS. Mit dem Socket-Proxy müsste zusätzlich ein zweites Programm versagen. Der Aufbau mit Proxy bleibt die Empfehlung; beides lässt sich kombinieren (Proxy, und davor die Liste von CustosHome).

## Home Assistant anbinden

1. Füge in Home Assistant die Integration **Model Context Protocol Server** hinzu und wähle ihre Werkzeuge. Leg ein langlebiges Zugriffstoken an (Profil, Sicherheit), am besten für einen eigenen Benutzer mit nur den Rechten, die der Assistent braucht.
2. Installiere in CustosHome das Paket `home_assistant` (wie bei Docker) und trag unter **Einstellungen** die Adresse ein, unter der CustosHome Home Assistant erreicht, zum Beispiel `http://192.168.1.20:8123` (in Docker klappt eine IP-Adresse besser als `homeassistant.local`), dazu das Token. Das Token wird versiegelt gespeichert.
3. CustosHome verbindet sich und bietet die Werkzeuge von Home Assistant als `home_assistant.<gruppe>.<werkzeug>` an. Lesende Werkzeuge sind für eine neue Verbindung offen; schaltende und ändernde bleiben verborgen, bis du sie unter **Rechte** erlaubst, und dann fragt jeder Aufruf nach deiner Bestätigung. Das Status-Werkzeug `custoshome_gateway_status` sagt, ob die Verbindung steht.

## Was die Compose-Datei tut

| Einstellung                                        | Warum                                                                   |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| `docker-proxy` mit `POST: 0`                       | die Docker-API nur zum Lesen: Container, Images, Netzwerke, Volumes     |
| Netzwerk `docker` ist `internal`                   | nur CustosHome erreicht den Proxy, und der Proxy erreicht sonst nichts  |
| Port `127.0.0.1:3000`                              | nur der Reverse Proxy auf diesem Server erreicht CustosHome             |
| `read_only`, `cap_drop: [ALL]`, keine neuen Rechte | der Container kann sich nicht selbst ändern; Daten liegen nur im Volume |
| Volume `custoshome-data`                           | Datenbank und Server-Schlüssel; sichere es                              |

## Notfallzugang

Kann sich niemand mehr anmelden, schreib `EMERGENCY_ACCESS` in die Datei `RESCUE` im Daten-Volume; ein einmaliger Link erscheint dann in dieser Datei.

```sh
docker compose exec custoshome sh -c 'echo EMERGENCY_ACCESS > /data/RESCUE'
```
