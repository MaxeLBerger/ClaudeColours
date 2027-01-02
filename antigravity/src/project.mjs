import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import {
  assignFarben,
  BUNT,
  farbeFor,
  markSeen,
  newCount,
  readPicks,
  readSeen,
  readStand,
  readTried,
  rememberStand,
  rememberTry,
  SAETZE,
  satzOf,
  seenFor,
} from '../../hooks/colors.ts'

export function dataFolder(explicitDir) {
  const fromArg = process.argv.find(arg => arg.startsWith('--data-dir='))?.slice('--data-dir='.length)
  const dir = explicitDir || process.env.PROJEKTFARBEN_DATA_DIR || fromArg || process.env.PLUGIN_DATA ||
    join(process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity'), 'plugin_data', 'projektfarben')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function withStore(work, explicitDir) {
  const db = new DatabaseSync(join(dataFolder(explicitDir), 'farben.sqlite'))
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS colors (project TEXT PRIMARY KEY, mark TEXT NOT NULL);
    `)
    const get = key => {
      const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key)
      if (!row) return undefined
      try { return JSON.parse(row.value) } catch { return undefined }
    }
    const set = (key, value) => {
      db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, JSON.stringify(value))
    }
    // Migrate legacy colors table rows if kv('farben') is empty.
    if (get('farben') === undefined) {
      const legacy = db.prepare('SELECT project, mark FROM colors').all()
      if (legacy.length > 0) {
        const map = {}
        for (const row of legacy) map[String(row.project).toLowerCase()] = String(row.mark)
        set('farben', map)
      }
    }
    return work({ db, get, set })
  } finally {
    db.close()
  }
}

/** Converts a `file://` URI (including Windows `%3A` drives) or plain path into a local path. */
export function uriToPath(uriOrPath) {
  if (!uriOrPath || typeof uriOrPath !== 'string') return null
  const trimmed = uriOrPath.trim()
  if (trimmed.startsWith('file://')) {
    try { return fileURLToPath(trimmed) } catch { return null }
  }
  return isAbsolute(trimmed) ? trimmed : null
}

/**
 * Resolves a workspace folder to its canonical project name and repository key.
 * Linked Git worktrees share the common `.git` directory so they get the same color as the main checkout.
 */
export function projectFor(directoryOrUri) {
  const directory = uriToPath(directoryOrUri)
  if (!directory || !isAbsolute(directory)) return null
  const normalized = directory.replace(/\\/g, '/').replace(/\/+$/, '')
  if (/\/scratch-workspaces\//i.test(normalized) || /\/playground\//i.test(normalized)) return null
  let root
  try {
    root = realpathSync(directory)
    if (!statSync(root).isDirectory()) return null
  } catch {
    // Historical conversations may point at a deleted worktree or moved folder; keep its basename if plausible.
    const cut = normalized.search(/\/\.claude\/worktrees\//i)
    const fallbackRoot = cut >= 0 ? normalized.slice(0, cut) : normalized
    const fallbackName = fallbackRoot.split('/').pop() ?? ''
    if (!fallbackName || /^[a-z]:$/i.test(fallbackName)) return null
    return {
      name: fallbackName,
      colorKey: fallbackName.toLowerCase(),
      repoKey: fallbackRoot.toLowerCase(),
      cwd: directory,
    }
  }
  let gitKey = root
  try {
    gitKey = realpathSync(execFileSync('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim())
    root = basename(gitKey) === '.git' ? dirname(gitKey) : gitKey
  } catch {
    const asPosix = root.replace(/\\/g, '/').replace(/\/+$/, '')
    const cut = asPosix.search(/\/\.claude\/worktrees\//i)
    if (cut >= 0) root = asPosix.slice(0, cut)
  }
  const name = basename(root)
  if (!name || /^[a-z]:$/i.test(name)) return null
  return {
    name,
    colorKey: name.toLowerCase(),
    repoKey: root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(),
    cwd: directory,
  }
}

export function activeSatz(explicitDir) {
  return withStore(({ get }) => satzOf(get('modus')), explicitDir)
}

export function setActiveSatz(satzId, explicitDir) {
  const satz = satzOf(satzId)
  withStore(({ set }) => set('modus', satz.id), explicitDir)
  return satz
}

export function projectColor(project, explicitDir, satzOverride) {
  if (!project) return null
  return withStore(({ db, get, set }) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const satz = satzOverride ?? satzOf(get('modus'))
      const picks = readPicks(get(satz.storeKey), satz)
      const next = assignFarben([project.name], picks, satz)
      if (Object.keys(next).length !== Object.keys(picks).length) {
        set(satz.storeKey, next)
      }
      const color = farbeFor(project.name, next, satz)
      db.exec('COMMIT')
      return { color, satz, allSets: SAETZE }
    } catch (err) {
      try { db.exec('ROLLBACK') } catch {}
      throw err
    }
  }, explicitDir)
}

export function chooseProjectColor(project, farbeOrNull, explicitDir) {
  if (!project) return null
  return withStore(({ db, get, set }) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const satz = satzOf(get('modus'))
      const picks = readPicks(get(satz.storeKey), satz)
      const key = project.name.toLowerCase()
      delete picks[key]
      const next = farbeOrNull === null
        ? assignFarben([project.name], picks, satz)
        : { ...picks, [key]: farbeOrNull.mark }
      set(satz.storeKey, next)
      const color = farbeFor(project.name, next, satz)
      db.exec('COMMIT')
      return { color, satz }
    } catch (err) {
      try { db.exec('ROLLBACK') } catch {}
      throw err
    }
  }, explicitDir)
}

export function recordTurnStand(conversationId, grund, um, explicitDir) {
  if (!conversationId) return
  withStore(({ get, set }) => {
    const stand = readStand(get('stand'))
    set('stand', rememberStand(stand, conversationId, { grund, um }))
  }, explicitDir)
}

export function getStandMap(explicitDir) {
  return withStore(({ get }) => readStand(get('stand')), explicitDir)
}

export function getCachedMark(conversationId, explicitDir) {
  if (!conversationId) return null
  return withStore(({ get }) => {
    const map = get('gefaerbt')
    return map && typeof map === 'object' && !Array.isArray(map) ? (map[conversationId] ?? null) : null
  }, explicitDir)
}

export function setCachedMark(conversationId, mark, explicitDir) {
  if (!conversationId || !mark) return
  withStore(({ get, set }) => {
    const raw = get('gefaerbt')
    const entries = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.entries(raw).filter(([id]) => id !== conversationId)
      : []
    entries.push([conversationId, mark])
    set('gefaerbt', Object.fromEntries(entries.slice(-500)))
  }, explicitDir)
}

export function hasTriedTitle(conversationId, title, explicitDir) {
  return withStore(({ get }) => readTried(get('versucht'))[conversationId] === title, explicitDir)
}

export function recordTriedTitle(conversationId, title, explicitDir) {
  withStore(({ get, set }) => {
    const tried = readTried(get('versucht'))
    set('versucht', rememberTry(tried, conversationId, title))
  }, explicitDir)
}

export function updateSeenCounts(project, prNumbers, issueNumbers, isFirstOnly, explicitDir) {
  if (!project) return { newPrs: 0, newIssues: 0 }
  return withStore(({ get, set }) => {
    let seen = readSeen(get('gesehen'))
    const before = seen
    if (Array.isArray(prNumbers)) {
      seen = markSeen(seen, project.repoKey, 'pr', prNumbers, isFirstOnly, project.name)
    }
    if (Array.isArray(issueNumbers)) {
      seen = markSeen(seen, project.repoKey, 'issue', issueNumbers, isFirstOnly, project.name)
    }
    if (seen !== before) set('gesehen', seen)
    const known = seenFor(seen, project.repoKey, project.name)
    return {
      newPrs: Array.isArray(prNumbers) ? newCount(prNumbers, known.pr) : 0,
      newIssues: Array.isArray(issueNumbers) ? newCount(issueNumbers, known.issue) : 0,
    }
  }, explicitDir)
}

export function markArtSeen(project, art, numbers, explicitDir) {
  if (!project || !Array.isArray(numbers)) return
  withStore(({ get, set }) => {
    const seen = readSeen(get('gesehen'))
    const next = markSeen(seen, project.repoKey, art, numbers, false, project.name)
    if (next !== seen) set('gesehen', next)
  }, explicitDir)
}
