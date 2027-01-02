# Projektfarben für Google Antigravity

Dieses Paket bringt **Projektfarben** nativ nach **Google Antigravity** (App & IDE):

- **Automatische Farbpunkte in Chat-Titeln**: Ein `Stop`-Hook setzt nach jeder abgeschlossenen Antwort das Farb-Emoji des Projekts vor den Titel der Konversation (`ConversationService/UpdateConversation`). Verknüpfte Git-Worktrees teilen sich die Farbe ihres Haupt-Repositorys.
- **Interaktives Projektfarben-Panel (MCP App)**: Öffnet im rechten Seitenbereich (**Aux Pane** über das `+`-Menü -> **Projektfarben**) sowie als globale Ansicht in der linken Seitenleiste:
  - Alle **11 Ein-Klick-Aktionen** mit den Originalsymbolen, angepasst auf Antigravity-Subagenten (`invoke_subagent`, `Model pro`/`flash`, `AGENTS.md`/`GEMINI.md`, `.agents/skills`).
  - Die drei **Reparieren**-Aufträge (*UI auf Studio-Niveau*, *Repo wieder gesund machen*, *KI-Upgrade*) starten direkt eine eigenständige Hintergrund-Konversation im selben Projekt (`com.google.antigravity/message` mit `target: "new"`).
  - **PR- und Issue-Zähler** inklusive `+x` für ungesehene Einträge (öffnen in Bramble, sonst im Systembrowser), **CI-Zeile** (`@{u}` mit Fortschrittsschätzung) und **Dev-Server-Erkennung** (grüner Punkt mit Port öffnet `localhost:<Port>`, sonst startet ein Subagent den Server).
  - **Session-Übersicht (`☰`)** über alle offenen Antigravity-Konversationen (nach Status oder nach Projekt gruppiert, inklusive Ein-Klick-Archivierung ruhender Chats).
  - **Farbwahl & Schlafmodus (`⚙`)**: 18 kräftige Farben (`🎨 Bunt`) und 10 gedämpfte Formen (`🌙 Dämmerung`).
- **Slash-Command `/projektfarbe`**: Bundled Skill für `/projektfarbe`, `/projektfarbe <farbe>`, `/projektfarbe alle`, `/projektfarbe status`, `/projektfarbe übersicht`, `/projektfarbe dev`, `/projektfarbe prompts`, `/projektfarbe schlaf` und `/projektfarbe bunt`.

## Installation

Voraussetzungen: Git, Node.js ab 22.13, npm (sowie optional `gh` für PR-, Issue- und CI-Anzeigen). Im Verzeichnis `antigravity`:

```powershell
npm ci
npm run install:local
```

`npm run install:local` baut das eigenständige Bundle nach `antigravity/dist/projektfarben` und kopiert es direkt nach `~/.gemini/config/plugins/projektfarben`. Antigravity erkennt Plugins in `~/.gemini/config/plugins/` automatisch ohne Neustart.

Um alle bereits vorhandenen offenen Konversationen in Antigravity einmalig einzufärben:

```powershell
npm run farben:alle
```

## Nutzung in Antigravity

1. **Seitenpanel öffnen**: Im rechten Bereich (Auxiliary Pane) auf **`+`** klicken und **Projektfarben** wählen, oder im Chat `/projektfarbe panel` bzw. „Öffne das Projektfarben-Panel“ senden.
2. **Befehle im Chat**: `/projektfarbe`, `/projektfarbe rot`, `/projektfarbe schlaf`, `/projektfarbe bunt`, `/projektfarbe alle`, `/projektfarbe status`, `/projektfarbe dev`.
3. **Verwalten**: Unter **Customizations -> Installed -> Projektfarben** lassen sich Plugin, MCP-Server (`projektfarben_panel`), Skill und Hook jederzeit einsehen oder umschalten.

## Tests

```powershell
npm test
```

`npm test` baut das Paket, testet die Worktree- und `file://`-Auflösung, startet einen lokalen Antigravity-Language-Server-Mock samt `title-hook.cjs` und echtem `server.cjs`-MCP-Prozess und klickt in einem Headless-Browser (Edge/Chrome) alle acht Prompt-Aktionen, den Doppelklickschutz, die Session-Übersicht mit Archivierung sowie den Farbwähler durch.
