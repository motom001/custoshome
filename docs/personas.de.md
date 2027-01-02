# Personas

[English](personas.md) · **Deutsch**

Jedes Issue von CustosHome geht von einer dieser Personen aus: wer es braucht, in welcher Lage. Alle sind ausgedacht.

## Üblicher Gebrauch

Wie viel in CustosHome liegt und wer es nutzt, damit alle für dieselbe Größe bauen und prüfen. Auch im großen Fall öffnen sich die Listen und antwortet die Suche auf einem gewöhnlichen Heimserver in etwa einer Sekunde.

|                                            | Gewöhnlich | Groß      |
| ------------------------------------------ | ---------- | --------- |
| Installierte Pakete                        | 6          | 30        |
| Verbindungen zu Systemen                   | 8          | 40        |
| Aufrufe von Werkzeugen im Protokoll        | 50.000     | 1.000.000 |
| Personen mit Konto                         | 3          | 10        |
| KI-Assistenten und Programme mit Schlüssel | 3          | 15        |
| Rückfragen, die auf ein Ja warten          | 1          | 50        |
| Gleichzeitig geöffnet                      | 1          | 5         |

## Sam, der das Zuhause betreibt · `persona:sam`

Sam hat zu Hause einen kleinen Server mit Containern, einem Reverse Proxy, dem Netzwerk-Controller, einem NAS, Home Assistant und Homey. Sam ist Admin von CustosHome: installiert es mit Docker, verbindet jedes System einmal und legt in der Tabelle der Berechtigungen fest, welcher Assistent was darf. Sam möchte Claude vom Handy aus fragen „Warum ist das NAS langsam?“, ohne für jedes System einen Port zu öffnen, und möchte, dass sich nichts ohne ein Ja ändert.

**Wichtig für Sam:** eine Tür statt vieler, Geheimnisse, die nie beim Assistenten ankommen, am Anfang nur lesen, ein Protokoll, das zeigt, was passiert ist.

## Lea, die auch dort wohnt · `persona:lea`

Lea hat ein eigenes Konto und verbindet ihren eigenen Assistenten. Sie darf Licht einschalten und sehen, ob das Internet weg ist, aber keine Container neu starten. Sie meldet sich mit einem zweiten Faktor auf ihrem Handy an.

**Wichtig für Lea:** Es funktioniert einfach, es fragt sie nie nach technischen Einzelheiten, und sie sieht und beendet ihre Verbindungen selbst.

## Der KI-Assistent · `persona:assistant`

Claude auf claude.ai oder in den Apps, oder ein anderer MCP-Client. Er verbindet sich einmal über die Adresse, meldet sich per OAuth für eine Person an und sieht nur die Werkzeuge, die diese Person und diese Verbindung benutzen dürfen. Ein Werkzeug, das etwas ändert, antwortet zuerst mit einer Vorschau; der Assistent fragt die Person und ruft mit der Bestätigung noch einmal auf.

**Wichtig für den Assistenten:** klare Werkzeugnamen und Beschreibungen, Antworten als einfacher Text mit Daten, wo es hilft, Fehler, die er erklären kann.

## Dana, die ein Paket schreibt · `persona:dana`

Dana möchte, dass CustosHome ein weiteres System erreicht, etwa einen Drucker oder einen Wechselrichter. Sie schreibt ein Paket: ein Manifest mit Einstellungen und Werkzeugen und Code, der in der Sandbox läuft, oder ein Durchreichen eines vorhandenen MCP-Servers. Sie testet mit ausgedachten Daten und veröffentlicht über die Registry.

**Wichtig für Dana:** eine kurze Anleitung, eine Vorlage, Prüfungen, die ihr vor dem Review sagen, was nicht stimmt.

## Mo, der Betreuer · `persona:mo`

Mo hält das Image klein und die CI schlank, verfolgt die Releases von basis-app und liefert CustosHome in den Kanälen `next`, `beta` und `latest` aus.

**Wichtig für Mo:** gemeinsame Workflows statt Kopien, kostenlose CI-Minuten, keine Überraschung bei einem Update.
