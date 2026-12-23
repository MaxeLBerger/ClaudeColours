import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'
import {
  BUNT,
  ciStand,
  ciText,
  devText,
  erkenneDienste,
  findFarbe,
  findSatz,
  hatDevSkript,
  modusLabel,
  prLabel,
  promptsMarkdown,
  SAETZE,
  SCHLAFSAETZE,
  superscript,
} from '../../hooks/colors.ts'
import plugin from '../plugin/plugin.json' with { type: 'json' }
import {
  callConversationService,
  discoverLanguageServer,
  getConversation,
  loadProjectFolders,
  loadSummaryWorkspaces,
  resolveConversationCwd,
} from './ls-client.mjs'
import {
  activeSatz,
  chooseProjectColor,
  markArtSeen,
  projectColor,
  projectFor,
  setActiveSatz,
  updateSeenCounts,
} from './project.mjs'
import { buildAntigravityOverview, recolorOpenConversations } from './recolor-open.mjs'
import {
  openExternalUrl,
  readCiStatus,
  readDevState,
  readOpenNumbers,
  readRepoUrl,
} from './system.mjs'

const server = new McpServer({ name: 'projektfarben', version: plugin.version })
const APP_URI = `ui://projektfarben/panel-${plugin.version}.html`

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'Projektfarben' },
      { type: 'global', title: 'Projektfarben' },
    ],
  },
}

const APP_ONLY_META = {
  ui: { visibility: ['app'] },
}

registerAppResource(
  server,
  'Projektfarben',
  APP_URI,
  { ui: { prefersBorder: false } },
  async () => ({
    contents: [{
      uri: APP_URI,
      mimeType: RESOURCE_MIME_TYPE,
      text: await readFile(join(dirname(process.argv[1]), 'panel.html'), 'utf8'),
    }],
  }),
)

async function workspaceRootFromMcp() {
  if (!server.server.getClientCapabilities()?.roots) return null
  try {
    const { roots } = await server.server.listRoots({}, { timeout: 2000 })
    if (roots.length >= 1 && roots[0].uri.startsWith('file:')) {
      return fileURLToPath(roots[0].uri)
    }
  } catch {}
  return null
}

async function resolveActiveDirectory(arbeitsordner, extra) {
  if (arbeitsordner) return arbeitsordner
  const rootFromMcp = await workspaceRootFromMcp()
  if (rootFromMcp) return rootFromMcp
  const convId = extra?._meta?.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID
  if (convId) {
    try {
      const ls = await discoverLanguageServer()
      if (ls) {
        const conversation = await getConversation(convId, { ls })
        const cwd = resolveConversationCwd(conversation, loadProjectFolders(), loadSummaryWorkspaces())
        if (cwd) return cwd
      }
    } catch {}
  }
  // Fallback: most recently updated top-level conversation's workspace
  try {
    const ls = await discoverLanguageServer()
    if (ls) {
      const page = await callConversationService('ListConversations', { pageSize: 5, includeArchived: false }, { ls })
      const projectFolders = loadProjectFolders()
      const summaryWorkspaces = loadSummaryWorkspaces()
      for (const conv of page.conversations ?? []) {
        if (conv.metadata?.parentConversationId) continue
        const cwd = resolveConversationCwd(conv, projectFolders, summaryWorkspaces)
        if (cwd) return cwd
      }
    }
  } catch {}
  return null
}

async function projectServices(directory) {
  if (!directory) return { stack: false, dev: false }
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const files = entries.filter(e => e.isFile()).map(e => e.name)
  const { hasCompose, hasDevConfig, hasPackage } = erkenneDienste(files)
  const hasDev =
    hasDevConfig ||
    (hasPackage && hatDevSkript(await readFile(join(directory, 'package.json'), 'utf8').catch(() => ''))) ||
    await stat(join(directory, '.claude', 'launch.json')).then(info => info.isFile(), () => false)
  return { stack: hasCompose, dev: hasDev }
}

function serializeSets(activeId) {
  return SAETZE.map(s => ({
    id: s.id,
    label: s.label,
    emoji: s.emoji,
    modusLabel: modusLabel(s),
    isCalm: s !== BUNT,
    isActive: s.id === activeId,
    farben: s.farben,
  }))
}

async function buildPanelSnapshot(directory, includeDetails = false) {
  const project = projectFor(directory)
  const satz = activeSatz()
  const picked = project ? projectColor(project, undefined, satz) : null
  const services = project ? await projectServices(project.cwd) : { stack: false, dev: false }
  const snapshot = {
    cwd: project?.cwd ?? directory ?? null,
    project: project?.name ?? null,
    repoKey: project?.repoKey ?? null,
    color: picked?.color ?? null,
    satz: { id: satz.id, label: satz.label, emoji: satz.emoji, isCalm: satz !== BUNT },
    sets: serializeSets(satz.id),
    services,
    details: null,
  }
  if (includeDetails && project) {
    snapshot.details = await fetchLiveDetails(project)
  }
  return snapshot
}

async function fetchLiveDetails(project) {
  const cwd = project.cwd
  const [prs, issues, repoUrl, ci, devRes] = await Promise.all([
    readOpenNumbers(cwd, 'pr'),
    readOpenNumbers(cwd, 'issue'),
    readRepoUrl(cwd),
    readCiStatus(cwd).catch(() => null),
    readDevState(cwd).catch(() => ({ lauscher: null, dev: null })),
  ])
  const { newPrs, newIssues } = updateSeenCounts(project, prs.numbers, issues.numbers, true)
  return {
    openPrs: prs.numbers ? prs.numbers.length : null,
    openPrsLabel: prs.numbers ? prLabel(prs.numbers.length) : '?',
    prNumbers: prs.numbers ?? [],
    newPrs,
    newPrsSup: superscript(newPrs),
    prsNote: prs.note,
    openIssues: issues.numbers ? issues.numbers.length : null,
    openIssuesLabel: issues.numbers ? prLabel(issues.numbers.length) : '?',
    issueNumbers: issues.numbers ?? [],
    newIssues,
    newIssuesSup: superscript(newIssues),
    issuesNote: issues.note,
    repoUrl,
    ci: ci
      ? {
          ...ci,
          stand: ciStand(ci),
          text: ciText(ci),
        }
      : null,
    dev: devRes.dev,
  }
}

registerAppTool(
  server,
  'projektfarben_panel',
  {
    title: 'Projektfarben',
    description: 'Öffnet das Projektfarben-Panel im Seitenbereich (Aux Pane) mit Projektfarbe, allen acht Ein-Klick-Aktionen, PR-/Issue-Zählern, CI-Zeile, Dev-Server-Status, Farbwahl und Session-Übersicht.',
    inputSchema: {
      arbeitsordner: z.string().optional().describe('Optionaler absoluter Arbeitsordner dieses Projekts'),
      ansicht: z.enum(['band', 'uebersicht']).optional().describe('Startansicht im Panel (Standard: band)'),
    },
    _meta: PANE_META,
  },
  async ({ arbeitsordner, ansicht }, extra) => {
    const directory = await resolveActiveDirectory(arbeitsordner, extra)
    const snapshot = await buildPanelSnapshot(directory, false)
    snapshot.initialTab = ansicht ?? 'band'
    const text = snapshot.project
      ? `${snapshot.color.mark} ${snapshot.project} (${snapshot.color.name}${snapshot.satz.isCalm ? `, Schlafmodus ${snapshot.satz.label}` : ''})`
      : 'Projektfarben-Panel geöffnet'
    return {
      content: [{ type: 'text', text }],
      structuredContent: snapshot,
    }
  },
)

server.registerTool(
  'projektfarben_befehl',
  {
    title: 'Projektfarbe verwalten',
    description: 'Führt die /projektfarbe-Befehle in Antigravity aus: Farbe zeigen oder setzen (z. B. rot, grün, moos, standard), Schlafmodus umschalten (schlaf, bunt), alle offenen Chats umfärben (alle), Session-Stand ausgeben (status), Dev-Server prüfen (dev) oder Aktions-Prompts ausgeben (prompts).',
    inputSchema: {
      befehl: z.string().optional().describe('Argument wie bei /projektfarbe: leer, Farbname/Emoji, standard, alle, status, dev, prompts, schlaf, bunt'),
      arbeitsordner: z.string().optional().describe('Absoluter Projektordner der aktuellen Konversation'),
    },
  },
  async ({ befehl, arbeitsordner }, extra) => {
    const rawArg = (befehl ?? '').trim()
    const arg = rawArg.toLowerCase()
    const directory = await resolveActiveDirectory(arbeitsordner, extra)
    const project = projectFor(directory)
    const satz = activeSatz()

    const hilfe = s => [
      '/projektfarbe            zeigt Projektfarbe, offene PRs/Issues und CI-Zeile',
      '/projektfarbe <farbe>    setzt die Farbe dieses Projekts und färbt seine Chats um',
      '/projektfarbe standard   nächste freie Farbe automatisch vergeben',
      '/projektfarbe alle       färbt alle offenen Konversationen neu ein',
      '/projektfarbe status     Stand aller offenen Konversationen nach Projekt',
      '/projektfarbe übersicht  öffnet das Projektfarben-Panel in der Session-Übersicht',
      '/projektfarbe dev        zeigt laufende Dev-Server dieses Ordners und Repositorys',
      '/projektfarbe prompts    gibt die acht Prompts hinter den Aktions-Knöpfen aus',
      '/projektfarbe schlaf     Schlafmodus (ruhige Formen und gedämpfte Farben)',
      '/projektfarbe bunt       zurück zu den kräftigen Farben',
      '',
      `Farben (${s.label}): ${s.farben.map(f => `${f.mark} ${f.name}`).join(', ')}`,
    ].join('\n')

    if (arg === '') {
      if (!project) {
        return { content: [{ type: 'text', text: `Diese Konversation liegt in keinem erkannten Projektordner.\n\n${hilfe(satz)}` }] }
      }
      const { color } = projectColor(project, undefined, satz)
      const details = await fetchLiveDetails(project)
      const neu = n => (n > 0 ? ` (${n} neu)` : '')
      const prsLine = details.openPrs !== null
        ? `\nOffene PRs: ${details.openPrsLabel}${neu(details.newPrs)}`
        : details.prsNote ? `\nPR-Zahl nicht verfügbar: ${details.prsNote}` : ''
      const issuesLine = details.openIssues !== null
        ? `\nOffene Issues: ${details.openIssuesLabel}${neu(details.newIssues)}`
        : details.issuesNote ? `\nIssue-Zahl nicht verfügbar: ${details.issuesNote}` : ''
      const ciLine = details.ci ? `\n${details.ci.text}` : ''
      const head = `${color.mark} ${project.name}: ${color.name}${satz === BUNT ? '' : ` (Schlafmodus, ${satz.label})`}`
      return { content: [{ type: 'text', text: `${head}${prsLine}${issuesLine}${ciLine}\n\n${hilfe(satz)}` }] }
    }

    if (arg === 'alle') {
      const res = await recolorOpenConversations()
      return {
        content: [{
          type: 'text',
          text: `${res.changed} Konversation(en) neu eingefärbt (${res.alreadyColored} trugen bereits ihre Farbe, ${res.verified} geprüft across ${res.projects} Projekte).`,
        }],
      }
    }

    if (arg === 'status' || arg === 'übersicht' || arg === 'uebersicht') {
      const ov = await buildAntigravityOverview({ isForced: true })
      return { content: [{ type: 'text', text: ov.text }] }
    }

    if (arg === 'dev') {
      if (!project) return { content: [{ type: 'text', text: 'Kein Projektordner erkannt.' }] }
      const { lauscher } = await readDevState(project.cwd)
      return { content: [{ type: 'text', text: devText(lauscher, project.cwd) }] }
    }

    if (arg === 'prompts') {
      return { content: [{ type: 'text', text: promptsMarkdown(project?.name ?? '{Projekt}') }] }
    }

    if (arg === 'bunt') {
      setActiveSatz(BUNT.id)
      const res = await recolorOpenConversations().catch(() => ({ changed: 0 }))
      return { content: [{ type: 'text', text: `Bunte Farben wieder an; ${res.changed} Konversation(en) umbenannt.` }] }
    }

    if (arg === 'schlaf' || arg.startsWith('schlaf ')) {
      const wanted = arg.slice('schlaf'.length).trim()
      const sleep = wanted === '' ? SCHLAFSAETZE[0] : findSatz(wanted)
      if (!sleep) {
        return { content: [{ type: 'text', text: `Unbekannter Schlafmodus „${wanted}“. Verfügbar: ${SCHLAFSAETZE.map(s => s.label).join(', ')}.` }] }
      }
      setActiveSatz(sleep.id)
      const res = await recolorOpenConversations().catch(() => ({ changed: 0 }))
      return { content: [{ type: 'text', text: `Schlafmodus (${sleep.label}) an; ${res.changed} Konversation(en) umbenannt.` }] }
    }

    if (arg === 'standard') {
      if (!project) return { content: [{ type: 'text', text: 'Diese Konversation liegt in keinem Projektordner.' }] }
      const { color } = chooseProjectColor(project, null)
      const res = await recolorOpenConversations({ onlyProject: project.name }).catch(() => ({ changed: 0 }))
      return { content: [{ type: 'text', text: `${color.mark} ${project.name} ist jetzt ${color.name}; ${res.changed} Konversation(en) umbenannt.` }] }
    }

    const wantedFarbe = findFarbe(rawArg, satz)
    if (!wantedFarbe) {
      return { content: [{ type: 'text', text: `Unbekannte Farbe „${rawArg}“.\n\n${hilfe(satz)}` }] }
    }
    if (!project) {
      return { content: [{ type: 'text', text: 'Diese Konversation liegt in keinem Projektordner.' }] }
    }
    const { color } = chooseProjectColor(project, wantedFarbe)
    const res = await recolorOpenConversations({ onlyProject: project.name }).catch(() => ({ changed: 0 }))
    return { content: [{ type: 'text', text: `${color.mark} ${project.name} ist jetzt ${color.name}; ${res.changed} Konversation(en) umbenannt.` }] }
  },
)

// --- App-only tools called interactively by the panel iframe ---

registerAppTool(
  server,
  'app_lade_details',
  {
    title: 'Projektdetails laden',
    description: 'Lädt PRs, Issues, CI-Zeile und Dev-Server-Ports für das Panel nach.',
    inputSchema: { cwd: z.string().optional() },
    _meta: APP_ONLY_META,
  },
  async ({ cwd }, extra) => {
    const directory = await resolveActiveDirectory(cwd, extra)
    const snapshot = await buildPanelSnapshot(directory, true)
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: snapshot,
    }
  },
)

registerAppTool(
  server,
  'app_setze_farbe',
  {
    title: 'Projektfarbe oder Modus ändern',
    description: 'Setzt die Farbe des Projekts oder schaltet zwischen Bunt und Schlafmodus um und benennt offene Chats um.',
    inputSchema: {
      cwd: z.string().optional(),
      farbe: z.string().nullable().optional(),
      modus: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ cwd, farbe, modus }, extra) => {
    const directory = await resolveActiveDirectory(cwd, extra)
    const project = projectFor(directory)
    let message = ''
    if (modus) {
      const nextSatz = setActiveSatz(modus)
      const res = await recolorOpenConversations().catch(() => ({ changed: 0 }))
      message = nextSatz.id === BUNT.id
        ? `Bunte Farben an · ${res.changed} Chat(s) umbenannt.`
        : `Schlafmodus (${nextSatz.label}) an · ${res.changed} Chat(s) umbenannt.`
    } else if (project) {
      const satz = activeSatz()
      const picked = farbe === null || farbe === 'standard' ? null : findFarbe(farbe ?? '', satz)
      if (picked !== undefined) {
        const { color } = chooseProjectColor(project, picked)
        const res = await recolorOpenConversations({ onlyProject: project.name }).catch(() => ({ changed: 0 }))
        message = `${color.mark} ${project.name} ist jetzt ${color.name} (${res.changed} umbenannt).`
      }
    }
    const snapshot = await buildPanelSnapshot(directory, false)
    snapshot.message = message
    return {
      content: [{ type: 'text', text: message || 'OK' }],
      structuredContent: snapshot,
    }
  },
)

registerAppTool(
  server,
  'app_oeffne_link',
  {
    title: 'Adresse in Bramble oder Browser öffnen',
    description: 'Öffnet Repo, PR-Liste, Issue-Liste, CI oder Dev-Server und markiert PRs/Issues als gesehen.',
    inputSchema: {
      cwd: z.string().optional(),
      url: z.string(),
      markSeenArt: z.enum(['pr', 'issue']).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ cwd, url, markSeenArt }, extra) => {
    const opened = await openExternalUrl(url)
    const directory = await resolveActiveDirectory(cwd, extra)
    const project = projectFor(directory)
    let details = null
    if (opened && markSeenArt && project) {
      const fresh = await readOpenNumbers(project.cwd, markSeenArt)
      if (fresh.numbers) markArtSeen(project, markSeenArt, fresh.numbers)
      details = await fetchLiveDetails(project)
    }
    return {
      content: [{ type: 'text', text: opened ? 'Geöffnet' : 'Konnte nicht geöffnet werden' }],
      structuredContent: { opened, details },
    }
  },
)

registerAppTool(
  server,
  'app_lade_uebersicht',
  {
    title: 'Session-Übersicht laden',
    description: 'Lädt alle offenen Antigravity-Konversationen mit PR- und CI-Stand.',
    inputSchema: { force: z.boolean().optional() },
    _meta: APP_ONLY_META,
  },
  async ({ force }) => {
    const overview = await buildAntigravityOverview({ isForced: Boolean(force) })
    return {
      content: [{ type: 'text', text: `${overview.zaehler.sessions} Konversationen` }],
      structuredContent: overview,
    }
  },
)

registerAppTool(
  server,
  'app_archiviere_session',
  {
    title: 'Konversation archivieren',
    description: 'Archiviert eine abgeschlossene oder ruhende Konversation über ConversationService.',
    inputSchema: { conversationId: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ conversationId }) => {
    await callConversationService('UpdateConversation', {
      conversationId,
      annotations: { archived: true },
    })
    const overview = await buildAntigravityOverview({ isForced: false })
    return {
      content: [{ type: 'text', text: 'Archiviert' }],
      structuredContent: overview,
    }
  },
)

registerAppTool(
  server,
  'app_faerbe_alle',
  {
    title: 'Alle offenen Chats einfärben',
    description: 'Färbt alle offenen Konversationen im aktuellen Modus ein.',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const report = await recolorOpenConversations()
    return {
      content: [{ type: 'text', text: `${report.changed} umbenannt` }],
      structuredContent: report,
    }
  },
)

server.connect(new StdioServerTransport()).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
