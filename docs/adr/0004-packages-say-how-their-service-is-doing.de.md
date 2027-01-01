# ADR 0004: Pakete sagen, wie es ihrem Dienst geht

[English](0004-packages-say-how-their-service-is-doing.md) · **Deutsch**

- **Status:** angenommen
- **Datum:** 31.12.2026
- **Issue:** #183
- **Baut auf:** [ADR 0003](0003-one-question-for-every-home-system.de.md) (eine Frage, Antworten nebeneinander, nichts zusammengeführt), basis-app ADR 0003 (Leseregeln) und ADR 0005 (REST-API)

## Ausgangslage

Ein Programm, das zeigt, ob zu Hause alles läuft und aktuell ist (DomusVigil ist das erste), müsste jedes System kennen: woran man erkennt, dass es Docker, einer FRITZ!Box oder einem Omada-Controller gut geht, welche Version läuft und was hilft, wenn etwas nicht stimmt. Die Pakete von CustosHome kennen diese Systeme schon. Dort soll das Wissen liegen, einmal.

Thomas hat die Grenze gezogen (31.12.2026): **CustosHome ermöglicht nur die Verbindung.** Was eine Antwort bedeutet und was man damit tut, ist nicht seine Sache.

Alle Namen in diesem Dokument sind ausgedacht.

## Entscheidungen

### 1. Eine gemeinsame Sprache `service`, Version 1

Das Muster ist das von `home`: ein Vertrag mit Version, ein JSON Schema (`schema/service/1.json` in custoshome-registry), eine Inhaltsart und eine gemeinsame Prüfung in den Tests der Pakete. Zwei Fragen beantworten Werkzeuge des Pakets:

- **Bestand** (`service.items`): was es zu überwachen gibt, mit Zustand und Version in einer Antwort, damit beides vom selben Augenblick stammt.
- **Messwerte** (`service.sensors`): die Werte, die sich überwachen lassen.

| Eintrag    |                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `id`       | bleibt über Neustarts und Updates gleich: `docker:garden/db` (Compose-Projekt und Dienst), nie die ID eines Containers                |
| `name`     | für Menschen                                                                                                                          |
| `kind`     | `container`, `device`, `app`, `repository` oder `other`                                                                               |
| `status`   | `ok`, `degraded`, `down` oder `unknown`                                                                                               |
| `reasons`  | warum es nicht `ok` ist: eine feste `id` wie `not_reachable`, dazu auf Wunsch `detail` für Menschen                                   |
| `version`  | die laufende Version oder null                                                                                                        |
| `reported` | auf Wunsch: was das System selbst über Updates sagt, `{ update: true, version: "8.27" }`; `version` ist null, wenn es sie nicht nennt |
| `lookup`   | auf Wunsch: wo sich die neueste Version nachsehen lässt, `{ from: "image", … }` oder `{ from: "github", repo }`                       |
| `image`    | nur Container: `name`, `tag`, `digest`, jeweils null, wenn unbekannt                                                                  |

Ein **Messwert** hat `id`, `item` (die Kennung des Eintrags, zu dem er gehört), `name` und `name_de`, `value` (Zahl, Text, wahr/falsch oder null), `unit` (oder null) und, wo es sinnvoll ist, `normal`: `{ min, max }` oder `{ is }`.

Eine Zahl sagt, dass etwas ist, aber nicht was. Das Paket kennt die Einträge beim Zählen, deshalb darf ein Messwert sie als `affected` tragen, höchstens 100:

```json
{
  "id": "home_assistant:unreachable_devices",
  "value": 14,
  "affected": [
    {
      "id": "3f1c",
      "name": "Bewegungsmelder Flur",
      "detail": "Flur",
      "path": "/config/devices/device/3f1c"
    }
  ]
}
```

- `id` bleibt von Antwort zu Antwort gleich, `detail` ist kurz: ein Raum, ein Fehlertext, eine Version.
- `path` ist die Seite des Eintrags, ab der `address` weiter unten. Liegt sie woanders, etwa bei GitHub, steht in `link` die ganze Adresse mit `https://`.
- `value` bleibt die ganze Zahl, daran sieht man, dass Einträge fehlen. Ohne das Feld kennt das Paket sie nicht; eine leere Liste heißt, dass keiner betroffen ist.
- Keine Geheimnisse und keine Messwerte der Einträge.

Neben ihrer Liste darf eine Antwort `address` tragen: wo **ein Mensch das System im Browser öffnet**, mit `http://` oder `https://`, ohne Zugangsdaten und ohne Abfrageteil. CustosHome setzt sie in die `source` jedes Eintrags, in beiden Listen gleich. So kann ein Programm aus einer Meldung dorthin führen, wo im System die Ursache steht; welche Seite das ist, weiß das Programm. Home Assistant nennt die Adresse selbst, andere Pakete nehmen die der Verbindung, wenn sie auch zur Weboberfläche führt. Ein Paket, das nicht sicher ist, lässt sie weg, vor allem bei einer Adresse, die nur Container erreichen.

```json
"source": {
  "package": "home_assistant",
  "connection": "default",
  "name": "Home Assistant",
  "address": "https://homeassistant.example.org"
}
```

Ein Paket rät nie: Was es nicht sagen kann, ist `unknown` oder null. Eine Ergänzung ist Version 1.1, eine geänderte Bedeutung Version 2.

### 2. Das Paket nennt seine Werkzeuge und seine Hilfe in `contents/service.yaml`

```yaml
- { key: "service.items:1", name: State, tool: service.items }
- { key: "service.sensors:1", name: Internet line, tool: service.sensors }
- { key: "service.sensors:1", name: Phone numbers, tool: service.phones }
- key: "service.help.not_reachable:1"
  name: Does not answer
  means: The box does not answer.
  steps: [Check that it has power, Check its address in the settings]
  link: https://example.org/help
  de:
    name: Antwortet nicht
    means: Die Box antwortet nicht.
    steps: [Prüfen, ob sie Strom hat, Die Adresse in den Einstellungen prüfen]
```

- Die Werkzeuge sind neue, eigene. Ein vorhandenes wie `system.info` oder `fritzbox.box.read` verrät mehr, als die Frage braucht, und ein Recht darauf wäre zu weit.
- **Messwerte dürfen auf mehrere Werkzeuge verteilt sein.** Was jemand getrennt erlauben möchte, bekommt ein eigenes: WLAN-Namen, Rufnummern. Das Paket liefert sie vollständig; wer sie lesen darf, wird unter Berechtigungen entschieden.
- Hilfe gehört zu einem Grund, nicht zu einem Text, und ist auf Englisch und Deutsch da. Zu jedem Grund, den ein Paket nennt, gibt es die Hilfe.

### 3. Drei gemeinsame Werkzeuge in CustosHome

`service.items.list`, `service.sensors.list` und `service.help.list`, über MCP und die REST-API wie jedes Werkzeug. Die ersten beiden fragen alle Verbindungen, die der Aufrufer lesen darf, auf einmal, genau wie `home.*`: Jeder Eintrag trägt seine `source`, was nicht antwortet, steht unter `failed`, und es entscheiden die Rechte des Werkzeugs im jeweiligen Paket. Eine Quelle hat 20 statt 5 Sekunden, weil eine FRITZ!Box ein Dutzend Fragen nacheinander beantwortet. Der Code zum Fragen ist derselbe wie bei `home` (`ask-every.ts`).

Ein API-Schlüssel hat unter Berechtigungen seine eigene Spalte, ein Programm braucht also kein eigenes Konto. Ein neuer Schlüssel darf alles lesen, was sein Mensch darf; dort wird er auf die Werkzeuge `service` begrenzt.

### 4. CustosHome sieht nichts im Internet nach

Ein Paket gibt weiter, was ein Gerät selbst meldet (FRITZ!OS, Omada), und nennt, wo sich eine neueste Version finden lässt. Docker Hub oder GitHub zu fragen, zu vergleichen, sich etwas zu merken und zu melden ist Aufgabe des Programms, das fragt.

### 5. Nichts wird zusammengeführt

Home Assistant kann zweimal erscheinen: als Container und als eigene Verbindung. Wie in ADR 0003 ordnet CustosHome sie einander nicht zu; das fragende Programm kann es, mit dem `image` des Containers und dem Paket des anderen Eintrags.

## Noch nicht

- **Updates:** wie ein Dienst aktualisiert wird (eine Beschreibung, Version 1.1) und das Ausführen. Das Ausführen braucht eine eigene Entscheidung: Wer Container anlegen darf, hat vollen Zugriff auf den Host, eine feste Version steht in einer Compose-Datei, die das Docker-Paket nicht schreiben kann, und ein Update von CustosHome oder des Reverse Proxys trennt die Verbindung, über die es läuft.
- **Das Protokoll:** Jede Abfrage eines Programms, das alle paar Minuten fragt, ist eine Zeile im Protokoll. Wie das Protokoll damit umgeht, ist eine allgemeine Frage und wird an anderer Stelle beantwortet.

## Folgen

- Das Wissen über ein System wird an einer Stelle gepflegt, für jedes Programm und für den Assistenten: „Ist zu Hause alles in Ordnung?“ ist eine Frage.
- Ein Paket macht mit ein oder zwei Werkzeugen und einer kleinen Datei mit; ohne sie ändert sich für es nichts.
- Reihenfolge: zuerst CustosHome mit der Art `service`, dann die Pakete. Zuerst Docker, Home Assistant, Omada, AdGuard Home, FRITZ!Box und GitHub.
