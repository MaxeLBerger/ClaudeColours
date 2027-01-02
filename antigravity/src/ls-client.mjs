import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { uriToPath } from './project.mjs'

export function appDataDir(env = process.env) {
  return env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity')
}

export function geminiConfigDir(env = process.env) {
  return env.GEMINI_CONFIG_DIR || join(homedir(), '.gemini', 'config')
}

/**
 * Discovers the running Antigravity Language Server address and CSRF token:
 * prefers `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` when injected,
 * otherwise scans `<appDataDir>/daemon/hub_*.json` (newest first) and checks `/healthz`.
 */
export async function discoverLanguageServer(env = process.env) {
  if (env.ANTIGRAVITY_LS_ADDRESS && env.ANTIGRAVITY_CSRF_TOKEN) {
    return {
      address: env.ANTIGRAVITY_LS_ADDRESS.replace(/^https?:\/\//, ''),
      csrfToken: env.ANTIGRAVITY_CSRF_TOKEN,
    }
  }
  const daemonDir = join(appDataDir(env), 'daemon')
  let files = []
  try {
    files = readdirSync(daemonDir)
      .filter(name => name.startsWith('hub_') && name.endsWith('.json'))
      .map(name => {
        const full = join(daemonDir, name)
        return { full, mtimeMs: statSync(full).mtimeMs }
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
  } catch {
    return null
  }
  for (const { full } of files) {
    try {
      const info = JSON.parse(readFileSync(full, 'utf8'))
      if (!info?.httpPort || !info?.csrfToken) continue
      const address = `localhost:${info.httpPort}`
      const res = await fetch(`http://${address}/healthz`, { signal: AbortSignal.timeout(1500) })
      if (res.ok) return { address, csrfToken: String(info.csrfToken) }
    } catch {
      // Stale daemon file from an earlier run; check next.
    }
  }
  return null
}

/** Calls a `product.v1.ConversationService` Connect HTTP+JSON method. */
export async function callConversationService(method, body = {}, options = {}) {
  const ls = options.ls ?? await discoverLanguageServer(options.env)
  if (!ls) throw new Error('Antigravity-Language-Server nicht erreichbar')
  const res = await fetch(`http://${ls.address}/product.v1.ConversationService/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': ls.csrfToken,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`${method} fehlgeschlagen (${res.status}): ${text.slice(0, 160)}`)
  }
  return text ? JSON.parse(text) : {}
}

/**
 * Reads a single Conversation object via `GetConversation`.
 * Note: `GetConversation` returns the `Conversation` object directly at the top level
 * (`{ id, metadata, annotations, state }`), unlike `CreateConversation` (`{ conversation }`).
 */
export async function getConversation(conversationId, options = {}) {
  const raw = await callConversationService('GetConversation', { conversationId }, options)
  return raw?.conversation ?? (raw?.id ? raw : null)
}

/** Reads projectId -> workspace folder path from `~/.gemini/config/projects/*.json`. */
export function loadProjectFolders(env = process.env) {
  const map = new Map()
  const dir = join(geminiConfigDir(env), 'projects')
  let files = []
  try { files = readdirSync(dir).filter(name => name.endsWith('.json')) } catch { return map }
  for (const file of files) {
    try {
      const data = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      if (!data?.id) continue
      const resources = data.projectResources?.resources ?? []
      for (const r of resources) {
        const uri = r?.gitFolder?.folderUri ?? r?.folderUri
        const folder = uriToPath(uri)
        if (folder) {
          map.set(String(data.id), folder)
          break
        }
      }
    } catch {}
  }
  return map
}

/** Reads `conversation_id -> workspace path` from `conversation_summaries.db` (read-only). */
export function loadSummaryWorkspaces(env = process.env) {
  const map = new Map()
  const dbPath = join(appDataDir(env), 'conversation_summaries.db')
  if (!existsSync(dbPath)) return map
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare('SELECT conversation_id, workspace_uris, project_id FROM conversation_summaries').all()
    for (const row of rows) {
      let folder = null
      if (row.workspace_uris) {
        try {
          const uris = JSON.parse(String(row.workspace_uris))
          if (Array.isArray(uris) && uris.length > 0) folder = uriToPath(uris[0])
        } catch {}
      }
      if (row.conversation_id) {
        map.set(String(row.conversation_id), { folder, projectId: row.project_id ? String(row.project_id) : null })
      }
    }
  } catch {
    // Database may be busy or absent in minimal test profiles.
  } finally {
    try { db?.close() } catch {}
  }
  return map
}

/** Resolves the workspace directory for a conversation object using project config and summary DB. */
export function resolveConversationCwd(conv, projectFolders, summaryWorkspaces) {
  if (!conv) return null
  const id = conv.id
  const fromSummary = summaryWorkspaces?.get(id)?.folder
  if (fromSummary) return fromSummary
  const projectId = conv.metadata?.projectId || summaryWorkspaces?.get(id)?.projectId
  if (projectId && projectFolders?.has(projectId)) return projectFolders.get(projectId)
  return null
}

/**
 * Lists all interactive (top-level) conversations via ConversationService pagination.
 * Uses `pageSize: 20` (the service's sweet spot) so large conversation histories never time out.
 */
export async function listInteractiveConversations(options = {}) {
  const ls = options.ls ?? await discoverLanguageServer(options.env)
  if (!ls) throw new Error('Antigravity-Language-Server nicht erreichbar')
  const includeArchived = Boolean(options.includeArchived)
  const pageSize = options.pageSize ?? 20
  const projectIds = Array.isArray(options.projectIds) && options.projectIds.length > 0
    ? options.projectIds
    : [null]
  const seen = new Set()
  const all = []

  for (const projectId of projectIds) {
    let pageToken
    do {
      const body = { pageSize, includeArchived }
      if (projectId) body.projectId = projectId
      if (pageToken) body.pageToken = pageToken
      const page = await callConversationService('ListConversations', body, { timeoutMs: 35_000, ...options, ls })
      for (const conv of page.conversations ?? []) {
        if (!conv.metadata?.parentConversationId && !seen.has(conv.id)) {
          seen.add(conv.id)
          all.push(conv)
        }
      }
      pageToken = page.nextPageToken
    } while (pageToken)
  }
  return all
}
