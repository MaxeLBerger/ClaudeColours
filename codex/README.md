# Projektfarben für Codex Desktop

Lokale Projektchats erhalten ein Farbzeichen vor dem vorhandenen Titel.
Im Projektfarben-Tab stehen die acht Prompt-Aktionen des Claude-Mods mit den
Originalsymbolen. Die Prompts verwenden die Agenten von Codex und verweisen auf
`AGENTS.md`.

## Installation unter Windows

Voraussetzungen sind Git, Node.js ab 22.13, npm und Codex Desktop mit
Unterstützung für lokale MCP-Plugins und Hooks. Die folgenden Befehle laufen im Verzeichnis `codex`.

```powershell
npm ci
npm run build
$cli = $env:CODEX_APP_RUNTIME_CLI_PATH
if (!$cli) { $cli = (Get-Command codex.exe).Source }
& $cli plugin marketplace add (Get-Location).Path
& $cli plugin add projektfarben@projektfarben-lokal
```

Der Build erzeugt ein eigenständiges Paket unter `dist/projektfarben`. Der
Marketplace verweist auf diesen Ordner. Git und die installierte Codex-Version
sollten für den Desktop-Prozess erreichbar sein.

## Im Chat

1. In einem lokalen Chat **Tabs anzeigen** öffnen. Im neuen Tab unter den weiteren
   Werkzeugen **Projektfarben** wählen. Alternativ „Öffne das Projektfarben-Panel
   für dieses Projekt“ senden und beim Widget **App in Tab öffnen** wählen.
2. Mit der Maus über ein Symbol fahren, um Name und Funktion zu lesen. Ein Klick
   sendet den Auftrag als App-Nachricht in den Chat, zu dem der Tab gehört.
3. Für automatische Titelmarkierungen in den Codex-Einstellungen unter **Hooks**
   den Stop-Hook von Projektfarben prüfen und bei Bedarf freigeben.

| Aktion | Auftrag |
| --- | --- |
| Tiefenprüfung (goldener Doktorhut) | Einen unabhängigen Codex-Agenten mit hoher Denktiefe für eine wichtige Frage, einen Plan oder ein Review hinzuziehen. |
| Zweitmeinung (grauer Doktorhut) | Eine zweite Einschätzung zur aktuellen Frage einholen. |
| Review + PR | Änderungen prüfen, Befunde beheben, committen und den Pull Request öffnen. |
| Docker-Stack neu bauen | Den Compose-Stack neu bauen und prüfen. Erscheint bei einer Compose-Datei im Arbeitsordner des Chats. |
| Dev-Server | Einen laufenden Server dieses Ordners finden oder starten und die Adresse im Chat ausgeben. Erscheint bei einer erkannten Dev-Konfiguration oder einem passenden Paket-Skript. |
| Reparieren (Schraubenschlüssel) | Öffnet **UI auf Studio-Niveau**, **Repo wieder gesund machen** und **KI-Upgrade**. Jeder Auftrag fordert einen neuen Chat mit eigenem Worktree an. Audit und Plan sind freigegeben. Vor der Umsetzung fragt Codex nach deinem Ja. |

Nach einer abgeschlossenen Antwort ergänzt der Hook das Farbzeichen am
gespeicherten Chat-Titel. Git-Worktrees desselben Repositorys teilen sich eine
Farbe. Die Zuordnung liegt im Codex-Profil unter `projektfarben/farben.sqlite`.
Ein noch unbenannter Chat wird beim nächsten Turn erneut geprüft.

Für bereits bestehende Chats gibt es im Verzeichnis `codex` den Befehl
`npm run farben:alle`. Er markiert alle nicht archivierten interaktiven Chats
im lokalen Profil und liest die gespeicherten Titel zur Kontrolle erneut ein.
Bei älteren Chats ohne eigenen Titel übernimmt er die erste Zeile der Vorschau
mit bis zu 96 Zeichen. Weitere Aufrufe behalten vorhandene Projektmarkierungen bei.

Beim Windows-Desktop-Paket **26.1117.3838.0** kann die bereits geöffnete
Seitenleiste den vorherigen Titel weiter anzeigen. Der lokal gestartete
App-Server bestätigt den neuen Namen. Im Test mit zwei echten Desktop-Chats
zeigte die Seitenleiste nach erneutem Öffnen bei einem Chat bereits die Farbe.
Beim zweiten war zu diesem Zeitpunkt noch der vorherige Name sichtbar.
Nach der Sammelfärbung hat **Datei → Neues Fenster** die Titel auch in der
ursprünglichen Seitenleiste aktualisiert. Das zusätzliche Fenster kann danach
wieder geschlossen werden.

## Integrationstest

`npm test` baut das Paket, installiert es in einem temporären Codex-Profil und
prüft zwei Projektchats. Der gelieferte Panel-Code läuft in Edge gegen eine
Testimplementierung der Host-Brücke. Er klickt alle acht Aktionen, prüft deren
Nachrichten, den Doppelklickschutz und die Projekterkennung für Docker und Dev-Server.
Chat-Titel, Plugin-Discovery, MCP-Aufrufe
und Nachrichten laufen über den installierten Codex-App-Server. Modellantworten
liefert ein lokaler Testserver. Der Test benötigt unter Windows Microsoft Edge
und Zugriff auf die Loopback-Adresse.
