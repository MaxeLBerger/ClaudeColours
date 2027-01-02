import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import {
  assignFarben,
  BUNT,
  buildBereiche,
  buildUebersicht,
  desiredTitle,
  farbeFor,
  learnPicks,
  readPicks,
  uebersichtText,
  uebersichtZaehler,
} from '../../hooks/colors.ts'
import {
  callConversationService,
  discoverLanguageServer,
  getConversation,
  listInteractiveConversations,
  loadProjectFolders,
  loadSummaryWorkspaces,
  resolveConversationCwd,
} from './ls-client.mjs'
import {
  activeSatz,
  getStandMap,
  projectColor,
  projectFor,
  recordTurnStand,
  setCachedMark,
  withStore,
} from './project.mjs'
import { readCurrentBranch, readRepoPrs } from './system.mjs'

function displayTitleOf(conv) {
  return (conv?.annotations?.title?.trim() || conv?.state?.summary?.trim() || '').trim()
}

function previewTitle(text) {
  const firstLine = String(text ?? '').trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
  const chars = Array.from(firstLine)
  return chars.length <= 96 ? firstLine : chars.slice(0, 95).join('').trimEnd() + '…'
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let nextIndex = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++
      results[idx] = await worker(items[idx], idx)
    }
  })
  await Promise.all(runners)
  return results
}

/** Learns existing color marks from conversation titles once so previous picks survive. */
export async function learnOnceFromConversations(convs, projectFolders, summaryWorkspaces, dataDir) {
  const rows = []
  for (const conv of convs) {
    const cwd = resolveConversationCwd(conv, projectFolders, summaryWorkspaces)
    const title = displayTitleOf(conv)
    if (cwd && title) rows.push({ sessionId: conv.id, title, cwd })
  }
  withStore(({ get, set }) => {
    if (get('gelernt') === true) return
    const learned = learnPicks(rows, BUNT)
    if (Object.keys(learned).length > 0) {
      set(BUNT.storeKey, { ...readPicks(get(BUNT.storeKey), BUNT), ...learned })
    }
    set('gelernt', true)
  }, dataDir)
}

/**
 * Recolors a single conversation (used by SessionStart/PostInvocation/Stop hooks and background watcher).
 * Waits for Antigravity's native LLM title on brand-new chats (< 90s old) before falling back to `state.summary`.
 */
export async function recolorSingleConversation(conversationId, cwdHint, options = {}) {
  if (!conversationId) return { outcome: 'missing-id' }
  const ls = options.ls ?? await discoverLanguageServer(options.env)
  if (!ls) return { outcome: 'no-ls' }
  const projectFolders = loadProjectFolders(options.env)
  const summaryWorkspaces = loadSummaryWorkspaces(options.env)
  const waits = options.waits ?? [0, 900, 2200]

  for (let i = 0; i < waits.length; i++) {
    const waitMs = waits[i]
    if (waitMs) await delay(waitMs)
    const conv = await getConversation(conversationId, { ...options, ls })
    if (!conv || conv.metadata?.parentConversationId) return { outcome: 'subagent' }
    const cwd = cwdHint || resolveConversationCwd(conv, projectFolders, summaryWorkspaces)
    const project = projectFor(cwd)
    if (!project) return { outcome: 'no-project' }

    const createdMs = conv.metadata?.createTime ? Date.parse(conv.metadata.createTime) : 0
    const isFresh = Number.isFinite(createdMs) && createdMs > 0 && Date.now() - createdMs < 90_000
    const allowFallback = Boolean(options.allowSummaryFallback) || !isFresh
    const explicitTitle = conv.annotations?.title?.trim() ?? ''
    const rawTitle = explicitTitle || (allowFallback ? previewTitle(conv.state?.summary) : '')
    if (!rawTitle) continue

    const { color } = projectColor(project, options.dataDir)
    const wanted = desiredTitle(rawTitle, color.mark)
    if (!wanted) continue

    if (explicitTitle === wanted) {
      setCachedMark(conversationId, color.mark, options.dataDir)
      return { outcome: 'same', title: wanted, color, project }
    }

    await callConversationService(
      'UpdateConversation',
      { conversationId, annotations: { title: wanted } },
      { ...options, ls },
    )
    setCachedMark(conversationId, color.mark, options.dataDir)
    return { outcome: 'renamed', title: wanted, color, project }
  }
  return { outcome: 'unnamed' }
}

/**
 * Recolors all open interactive conversations (or only those belonging to `onlyProject`).
 * Uses server-side `projectId` filtering when `onlyProject` maps to known project IDs,
 * and verifies all updated titles afterwards.
 */
export async function recolorOpenConversations(options = {}) {
  const ls = options.ls ?? await discoverLanguageServer(options.env)
  if (!ls) throw new Error('Antigravity-Language-Server nicht erreichbar')
  const projectFolders = loadProjectFolders(options.env)
  const summaryWorkspaces = loadSummaryWorkspaces(options.env)

  const wantedProject = options.onlyProject ? String(options.onlyProject).toLowerCase() : null
  let targetProjectIds = null
  if (wantedProject) {
    const matching = []
    for (const [projId, folder] of projectFolders.entries()) {
      if (projectFor(folder)?.name.toLowerCase() === wantedProject) matching.push(projId)
    }
    if (matching.length > 0) targetProjectIds = matching
  }

  const convs = await listInteractiveConversations({
    ...options,
    ls,
    includeArchived: false,
    projectIds: targetProjectIds,
  })
  if (!wantedProject) {
    await learnOnceFromConversations(convs, projectFolders, summaryWorkspaces, options.dataDir)
  }

  const satz = activeSatz(options.dataDir)
  const resolved = convs.map(conv => {
    const cwd = resolveConversationCwd(conv, projectFolders, summaryWorkspaces)
    return { conv, cwd, project: projectFor(cwd) }
  })
  const projectNames = [...new Set(resolved.map(r => r.project?.name).filter(Boolean))]
  const picks = withStore(({ get, set }) => {
    const current = readPicks(get(satz.storeKey), satz)
    const next = assignFarben(projectNames, current, satz)
    if (Object.keys(next).length !== Object.keys(current).length) set(satz.storeKey, next)
    return next
  }, options.dataDir)

  const report = {
    found: convs.length,
    changed: 0,
    alreadyColored: 0,
    fromSummary: 0,
    noProject: 0,
    failed: [],
    satz: satz.id,
  }
  const expected = new Map()
  const marksUsed = new Set()

  for (const { conv, project } of resolved) {
    if (!project) {
      report.noProject++
      continue
    }
    if (wantedProject && project.name.toLowerCase() !== wantedProject) continue
    const color = farbeFor(project.name, picks, satz)
    marksUsed.add(color.mark)
    const explicitTitle = conv.annotations?.title?.trim() ?? ''
    const fallbackSummary = previewTitle(conv.state?.summary)
    let wanted = desiredTitle(explicitTitle, color.mark)
    if (!wanted) {
      wanted = desiredTitle(fallbackSummary, color.mark) ?? `${color.mark} ${project.name}`
      report.fromSummary++
    }
    expected.set(conv.id, wanted)
    if (explicitTitle === wanted) {
      setCachedMark(conv.id, color.mark, options.dataDir)
      report.alreadyColored++
      continue
    }
    try {
      await callConversationService(
        'UpdateConversation',
        { conversationId: conv.id, annotations: { title: wanted } },
        { ...options, ls },
      )
      setCachedMark(conv.id, color.mark, options.dataDir)
      report.changed++
    } catch (err) {
      report.failed.push({ id: conv.id, reason: err.message })
    }
  }

  const freshList = await listInteractiveConversations({
    ...options,
    ls,
    includeArchived: false,
    projectIds: targetProjectIds,
  })
  const freshById = new Map(freshList.map(c => [c.id, c]))
  let verified = 0
  for (const [id, title] of expected) {
    const fresh = freshById.get(id)
    if (!fresh) continue
    if (fresh.annotations?.title === title) verified++
    else if (!report.failed.some(f => f.id === id)) {
      report.failed.push({ id, reason: 'Gespeicherter Titel weicht ab' })
    }
  }

  return {
    ...report,
    verified,
    projects: projectNames.length,
    colors: marksUsed.size,
  }
}

const prCache = new Map()
const PR_CACHE_TTL_MS = 5 * 60_000

async function cachedRepoPrs(repoKey, cwd, isForced) {
  const now = Date.now()
  const hit = prCache.get(repoKey)
  if (!isForced && hit && now - hit.um < PR_CACHE_TTL_MS) return hit
  const fresh = await readRepoPrs(cwd)
  const entry = { ...fresh, um: now }
  prCache.set(repoKey, entry)
  return entry
}

/**
 * Builds the full cross-project session overview (`Uebersicht`, `bereiche`, `zaehler`, `text`)
 * from Antigravity's ConversationService and GitHub's PR rollup.
 */
export async function buildAntigravityOverview(options = {}) {
  const ls = options.ls ?? await discoverLanguageServer(options.env)
  if (!ls) throw new Error('Antigravity-Language-Server nicht erreichbar')
  const projectFolders = loadProjectFolders(options.env)
  const summaryWorkspaces = loadSummaryWorkspaces(options.env)
  const convs = await listInteractiveConversations({ ...options, ls, includeArchived: false })

  const satz = activeSatz(options.dataDir)
  const stand = getStandMap(options.dataDir)
  const selfId = options.selfId ?? options.env?.ANTIGRAVITY_CONVERSATION_ID ?? null

  const rawRows = []
  const repoFolders = new Map()
  for (const conv of convs) {
    if (conv.annotations?.archived) continue
    const cwd = resolveConversationCwd(conv, projectFolders, summaryWorkspaces) ?? ''
    const project = projectFor(cwd)
    if (project && !repoFolders.has(project.repoKey) && existsSync(project.cwd)) {
      repoFolders.set(project.repoKey, { cwd: project.cwd, name: project.name })
    }
    rawRows.push({ conv, cwd: project?.cwd ?? cwd, project })
  }

  const picks = withStore(({ get, set }) => {
    const current = readPicks(get(satz.storeKey), satz)
    const names = [...new Set(rawRows.map(r => r.project?.name).filter(Boolean))]
    const next = assignFarben(names, current, satz)
    if (Object.keys(next).length !== Object.keys(current).length) set(satz.storeKey, next)
    return next
  }, options.dataDir)

  // Query GitHub PRs & Git branches with bounded concurrency (6 repos at a time).
  const repoEntries = await mapLimit(
    [...repoFolders.entries()],
    6,
    async ([repoKey, { cwd, name }]) => {
      const [branch, prData] = await Promise.all([
        options.skipGitHub ? Promise.resolve(null) : readCurrentBranch(cwd),
        options.skipGitHub ? Promise.resolve({ prs: [], note: null }) : cachedRepoPrs(repoKey, cwd, Boolean(options.isForced)),
      ])
      return { repoKey, name, branch, prs: prData.prs, note: prData.note }
    },
  )
  const prsByRepo = new Map(repoEntries.map(e => [e.repoKey, e.prs]))
  const branchByRepo = new Map(repoEntries.map(e => [e.repoKey, e.branch]))
  const hinweise = repoEntries
    .filter(e => e.note !== null)
    .map(e => `PR-Stand für ${e.name} nicht verfügbar: ${e.note}`)

  const sessions = rawRows.map(({ conv, cwd, project }) => {
    const title = displayTitleOf(conv) || project?.name || 'Unbenannt'
    const runState = conv.state?.runState ?? ''
    const isRunning = runState === 'RUN_STATE_RUNNING' || conv.id === selfId
    const parsedTime = conv.state?.updateTime ? Date.parse(conv.state.updateTime) : Number.NaN
    return {
      sessionId: conv.id,
      title,
      cwd,
      branch: project ? (branchByRepo.get(project.repoKey) ?? null) : null,
      isRunning,
      isArchived: false,
      lastActivityAt: Number.isFinite(parsedTime) ? parsedTime : null,
      appPr: null,
      link: `conversation://${conv.id}`,
    }
  })

  const uebersicht = buildUebersicht({
    sessions,
    selfId,
    stand,
    prs: prsByRepo,
    markOf: projectName => farbeFor(projectName, picks, satz).mark,
    now: Date.now(),
    hinweise,
  })
  const bereiche = buildBereiche(uebersicht)
  const zaehler = uebersichtZaehler(uebersicht)
  const colorByProject = {}
  for (const name of Object.keys(picks)) {
    colorByProject[name.toLowerCase()] = farbeFor(name, picks, satz)
  }
  for (const group of uebersicht.gruppen) {
    if (group.project) {
      colorByProject[group.project.toLowerCase()] = farbeFor(group.project, picks, satz)
    }
  }
  return {
    uebersicht,
    bereiche,
    zaehler,
    text: uebersichtText(uebersicht),
    satz: { id: satz.id, label: satz.label, emoji: satz.emoji, isCalm: satz !== BUNT },
    colorByProject,
  }
}

export function mapTerminationReasonToGrund(reason) {
  switch (reason) {
    case 'USER_CANCELED':
      return 'aborted'
    case 'ERROR':
    case 'MAX_INVOCATIONS':
    case 'MAX_FORCED_INVOCATIONS':
    case 'MAX_TOKEN_BUDGET_EXCEEDED':
      return 'error'
    default:
      return 'answer'
  }
}

export function recordHookStop(event, dataDir) {
  if (!event?.conversationId) return
  const grund = mapTerminationReasonToGrund(event.terminationReason)
  recordTurnStand(event.conversationId, grund, Date.now(), dataDir)
}
