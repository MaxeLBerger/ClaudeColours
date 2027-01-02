# Projektfarben

Farbpunkte vor jedem Konversationstitel pro Projekt in Antigravity, ein ruhiger Schlafmodus (`Dämmerung`) und das interaktive **Projektfarben-Panel** im Seitenbereich (`+` -> **Projektfarben** oder über die linke Seitenleiste).

## Funktionen

- **Automatische Projektfarben im Chat-Titel**: Nach jeder abgeschlossenen Antwort setzt der `Stop`-Hook das Farbzeichen des Projekts vor den Titel der Konversation (Worktrees teilen sich die Farbe ihres Haupt-Repositorys).
- **Projektfarben-Panel (MCP App)**:
  - **8 Ein-Klick-Aktionen** mit den Originalsymbolen: Tiefenprüfung (goldener Doktorhut), Zweitmeinung, Review + PR, Docker-Stack neu bauen (bei Compose-Datei), Dev-Server öffnen/starten (mit Live-Port-Erkennung), sowie Reparieren (**UI auf Studio-Niveau**, **Repo wieder gesund machen**, **KI-Upgrade**, starten jeweils eine neue Hintergrund-Konversation im selben Projekt).
  - **Live-Zähler & CI-Zeile**: Offene Pull Requests und Issues mit `+x`-Markierung für Ungesehenes sowie der aktuelle GitHub-Actions-Stand (`@{u}`) mit Fortschrittsschätzung.
  - **Session-Übersicht (`☰`)**: Alle offenen Konversationen nach Status (*Problem*, *Du bist dran*, *PR wartet*, *Läuft*, *Aufräumen*) oder nach Projekt gruppiert, inklusive Ein-Klick-Archivierung erledigter Chats.
  - **Farbwähler & Schlafmodus (`⚙`)**: 18 bunte Farben oder 10 gedämpfte Formen im Modus `🌙 Dämmerung`.
- **Slash-Command `/projektfarbe`**: Steuert Farben, Modus, Sammelfärbung (`alle`), Session-Status (`status`), Dev-Server-Prüfung (`dev`) und Prompt-Ausgabe (`prompts`) direkt im Chat.
