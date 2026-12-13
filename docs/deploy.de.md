# CustosHome mit Docker betreiben

[English](deploy.md) · **Deutsch**

CustosHome läuft als ein Container. Es bekommt den Docker-Socket gemountet und reicht nur eine feste Liste lesender Anfragen weiter (siehe [Docker-Socket](#docker-socket)). Dein Reverse Proxy (Nginx Proxy Manager, Caddy, Traefik …) gibt ihm eine https-Adresse, die claude.ai braucht.

## Schritte

1. Kopiere [`docker-compose.yml`](../docker-compose.yml) auf deinen Server.
2. Leite einen Hostnamen deines Reverse Proxys mit https auf `127.0.0.1:3000` dieses Servers.
3. Starte mit dieser Adresse, der Mail-Adresse des Admins und der Gruppe des Docker-Sockets (hier ausgedachte Werte):

   ```sh
   DOCKER_GID=$(stat -c %g /var/run/docker.sock) \
   PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org \
   docker compose up -d
   ```

4. Beim ersten Start zeigt das Protokoll einmal einen Link, mit dem du das Admin-Passwort setzt, 7 Tage gültig:

   ```sh
   docker compose logs custoshome
   ```

5. Füge in claude.ai einen eigenen Connector mit der Adresse `https://custoshome.example.org/mcp` hinzu und melde dich an. Eine neue Verbindung darf nur lesen.

## Docker anbinden

1. Melde dich unter `https://custoshome.example.org/workbench` an und öffne **Systeme**.
2. Installiere das Paket `docker`. Solange der Katalog von [custoshome-registry](https://github.com/motom001/custoshome-registry) noch nicht signiert und veröffentlicht ist, nimm **Paketdatei hochladen** mit einem dort gebauten Archiv (`npx basis-registry catalogue` schreibt `site/archives/docker-<version>.zip`). Die Vorschau zeigt, was sein Code darf; nach deiner Bestätigung wird installiert.
3. Einzutragen ist nichts: Das Paket findet den Docker-Socket des CustosHome-Containers von selbst. Nur für Docker auf einem anderen Host trägst du dessen Adresse unter **Einstellungen** ein.
4. Claude sieht jetzt die Werkzeuge des Pakets (Container, ihre Logs und Ressourcen, Compose-Stacks, Images, Volumes, Netzwerke, System), alle nur lesend. Wer sie nutzen darf, legst du unter **Rechte** fest.

## Docker-Socket

CustosHome reicht nur eine feste Liste lesender Anfragen an den Socket weiter (GET auf Container, ihre Logs und Statistiken ohne Streaming, Images, Volumes, Netzwerke, Info und Version) und weist alles andere ab, bevor es den Socket erreicht. Im Container antwortet diese Liste unter `http://127.0.0.1:2375`; das Paket docker nimmt sie, wenn seine Adresse leer ist.

**Was das bedeutet:** `:ro` am Socket macht die Docker-API nicht schreibgeschützt. Wer den Socket öffnen kann, kann einen Container mit der Festplatte des Hosts starten, also Root auf dem Host. Die Leseliste von CustosHome ist der Schutz; ein Fehler in CustosHome wäre Root auf deinem Server oder NAS.

Ohne Docker in CustosHome lässt du in der Compose-Datei die Socket-Zeile, `DOCKER_SOCKET` und `group_add` weg.

## Home Assistant anbinden

1. Füge in Home Assistant die Integration **Model Context Protocol Server** hinzu und wähle ihre Werkzeuge. Leg ein langlebiges Zugriffstoken an (Profil, Sicherheit), am besten für einen eigenen Benutzer mit nur den Rechten, die der Assistent braucht.
2. Installiere in CustosHome das Paket `home_assistant` (wie bei Docker) und trag unter **Einstellungen** die Adresse ein, unter der CustosHome Home Assistant erreicht, zum Beispiel `http://192.168.1.20:8123` (in Docker klappt eine IP-Adresse besser als `homeassistant.local`), dazu das Token. Das Token wird versiegelt gespeichert.
3. CustosHome verbindet sich und bietet die Werkzeuge von Home Assistant als `home_assistant.<gruppe>.<werkzeug>` an. Lesende Werkzeuge sind für eine neue Verbindung offen; schaltende und ändernde bleiben verborgen, bis du sie unter **Rechte** erlaubst, und dann fragt jeder Aufruf nach deiner Bestätigung. Das Status-Werkzeug `custoshome_gateway_status` sagt, ob die Verbindung steht.

## Was die Compose-Datei tut

| Einstellung                                        | Warum                                                                   |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| Socket gemountet, `DOCKER_SOCKET`                  | Docker für das Paket docker, durch die Leseliste von CustosHome         |
| `group_add` mit `DOCKER_GID`                       | der Benutzer ohne Rechte von CustosHome darf den Socket öffnen          |
| Port `127.0.0.1:3000`                              | nur der Reverse Proxy auf diesem Server erreicht CustosHome             |
| `read_only`, `cap_drop: [ALL]`, keine neuen Rechte | der Container kann sich nicht selbst ändern; Daten liegen nur im Volume |
| Volume `custoshome-data`                           | Datenbank und Server-Schlüssel; sichere es                              |

## Notfallzugang

Kann sich niemand mehr anmelden, schreib `EMERGENCY_ACCESS` in die Datei `RESCUE` im Daten-Volume; ein einmaliger Link erscheint dann in dieser Datei.

```sh
docker compose exec custoshome sh -c 'echo EMERGENCY_ACCESS > /data/RESCUE'
```
