---
name: projektfarbe
description: >-
  Zeigt oder ändert die Projektfarbe, öffnet das Projektfarben-Panel im Seitenbereich,
  schaltet den Schlafmodus (Dämmerung) ein oder aus, färbt alle offenen Konversationen ein
  oder gibt den Status aller offenen Sessions, Dev-Server und Aktions-Prompts aus.
  Wird durch `/projektfarbe` oder Fragen nach Projektfarben, Session-Übersicht oder
  Schlafmodus ausgelöst.
---

# `/projektfarbe` in Antigravity

Nutze die MCP-Werkzeuge des Servers `projektfarben_panel` (falls Lazy-Loaded: `call_mcp_tool` mit `ServerName: "projektfarben_panel"`):

## 1. Panel öffnen

- Wenn die Person das Panel sehen will (`/projektfarbe panel`, `/projektfarbe band` oder „Öffne das Projektfarben-Panel“):
  Rufe `projektfarben_panel` mit `arbeitsordner` (dem absoluten Pfad des aktuellen Workspace) auf.
- Wenn die Person `/projektfarbe übersicht` oder `/projektfarbe uebersicht` aufruft:
  Rufe `projektfarben_panel` mit `arbeitsordner` und `ansicht: "uebersicht"` auf, damit sich die Session-Übersicht im Seitenbereich öffnet, und rufe zusätzlich `projektfarben_befehl` mit `befehl: "status"` auf, falls sie eine Textzusammenfassung möchte.

## 2. Befehle ausführen (`projektfarben_befehl`)

Übergib bei allen anderen Aufrufen von `/projektfarbe [Argument]` das Argument unverändert an das Tool `projektfarben_befehl` (Parameter `befehl` und `arbeitsordner` auf den aktuellen Workspace-Pfad setzen) und gib die deutsche Textausgabe des Werkzeugs direkt und ohne unnötige Umschreibung im Chat wieder:

- Leer (`/projektfarbe`): zeigt die aktuelle Projektfarbe, offene PRs/Issues, CI-Zeile und die Befehlsübersicht.
- `<farbe>` (z. B. `rot`, `grün`, `kreis-blau`, `moos`, Emoji): setzt die Projektfarbe und färbt die offenen Konversationen dieses Projekts um.
- `standard`: vergibt automatisch die nächste freie Farbe.
- `alle`: färbt alle offenen interaktiven Konversationen in Antigravity mit ihrer jeweiligen Projektfarbe ein.
- `status`: zeigt den Stand aller offenen Konversationen gruppiert nach Projekt samt GitHub-PR- und CI-Status. Erstelle bei Erwähnung einzelner Sessions klickbare Links im Format `[Titel](conversation://<id>)`.
- `dev`: prüft lauschende Ports und zeigt laufende Dev-Server aus diesem Ordner oder anderen Worktrees.
- `prompts`: gibt die acht Prompts hinter den Aktions-Knöpfen vollständig als Markdown aus.
- `schlaf [satz]`: aktiviert den ruhigen Schlafmodus (`Dämmerung` mit einfarbigen Formen und gedämpften Farben) und benennt offene Konversationen um.
- `bunt`: schaltet zurück zu den kräftigen Farben und benennt offene Konversationen um.
