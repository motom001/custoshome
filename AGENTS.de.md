# Arbeitsregeln für custoshome

[English](AGENTS.md) · **Deutsch**

Hier gelten die Regeln der Familie: [basis-app/AGENTS.de.md](https://github.com/motom001/basis-app/blob/main/AGENTS.de.md) (Sprache, Commits und Pull Requests, Issues, Personas, Releases, niemals persönliche Daten, Kosten, gemeinsame Grundlage). Diese Datei ergänzt nur, was diesem Repository eigen ist.

## Eigen in diesem Repository

- Was mehr als eine App braucht, kommt als Paket in `basis-app`, nicht hierher.
- Personas, Labels und Meilensteine folgen mit den ersten Issues.
- Jedes Paket beginnt nur lesend. Ein Werkzeug, das etwas ändert, fragt immer erst nach Bestätigung, und jeder Aufruf wird protokolliert.
- Geheimnisse der verbundenen Systeme erreichen nie den Assistenten und stehen nie in Protokollen, Issues oder Beispielen.
- Jede Umgebungsvariable von CustosHome beginnt mit `CUSTOSHOME_`, und keine ist Pflicht: CustosHome findet, was es kann (den Docker-Socket), und fragt den Rest auf seiner Einrichtungsseite ab. Eine Variable überschreibt nur.
