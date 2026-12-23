import { basename, dirname, isAbsolute, normalize } from 'node:path'
import { desiredTitle } from '../../hooks/colors.ts'
import { projectColor, projectFor } from './project.mjs'

const interactiveSources = ['cli', 'vscode', 'appServer']
const folderKey = folder => process.platform === 'win32' ? normalize(folder).toLowerCase() : normalize(folder)

export async function listOpenChats(call, indexedOnly = false) {
  const chats = new Map()
  let cursor
  do {
    const page = await call('thread/list', {
      archived: false, modelProviders: [], sourceKinds: interactiveSources,
      limit: 100, sortKey: 'created_at', cursor, useStateDbOnly: indexedOnly,
    }, 120_000)
    for (const thread of page.data) {
      if (!thread.ephemeral && !thread.parentThreadId && interactiveSources.includes(thread.source)) chats.set(thread.id, thread)
    }
    cursor = page.nextCursor
  } while (cursor)
  return chats
}

function projectLookup(threads) {
  const folders = new Map()
  for (const { cwd } of threads) {
    if (cwd && isAbsolute(cwd) && !folders.has(folderKey(cwd))) folders.set(folderKey(cwd), projectFor(cwd))
  }
  return cwd => {
    if (!cwd || !isAbsolute(cwd)) return null
    const key = folderKey(cwd)
    if (!folders.has(key)) folders.set(key, projectFor(cwd))
    // Historical chats can outlive a checkout. A known enclosing project wins
    // over inventing a new project for a vanished subdirectory.
    for (let dir = key; ; dir = dirname(dir)) {
      const project = folders.get(dir)
      if (project) return project
      if (dir === dirname(dir)) break
    }
    return { name: basename(cwd) || cwd, key }
  }
}

function previewTitle(preview) {
  const firstLine = preview?.trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
  const chars = Array.from(firstLine)
  return chars.length <= 96 ? firstLine : chars.slice(0, 95).join('').trimEnd() + '…'
}

export async function recolorOpenChats(call) {
  // Snapshot before renaming so changes to a thread never shift it across pages.
  const chats = await listOpenChats(call)
  const lookup = projectLookup(chats.values())
  const marks = new Map()
  const expected = new Map()
  const report = { found: chats.size, changed: 0, alreadyColored: 0, fromPreview: 0, archivedDuringRun: 0, failed: [] }
  for (const id of chats.keys()) {
    try {
      // Use the latest title (including recent manual renames), without loading chat content.
      const { thread } = await call('thread/read', { threadId: id, includeTurns: false })
      if (thread.path && basename(dirname(thread.path)) === 'archived_sessions') {
        report.archivedDuringRun++
        continue
      }
      const project = lookup(thread.cwd)
      if (!project) throw new Error('Kein Projektordner gespeichert')
      if (!marks.has(project.key)) marks.set(project.key, projectColor(project).mark)
      const mark = marks.get(project.key)
      let title = desiredTitle(thread.name ?? '', mark)
      if (!title) {
        title = desiredTitle(previewTitle(thread.preview), mark) ?? (mark + ' ' + project.name)
        report.fromPreview++
      }
      expected.set(id, title)
      if (title === thread.name) { report.alreadyColored++; continue }
      await call('thread/name/set', { threadId: id, name: title })
      report.changed++
    } catch (error) { report.failed.push({ id, reason: error.message }) }
  }
  const fresh = await listOpenChats(call, true)
  let verified = 0
  for (const [id, title] of expected) {
    if (!fresh.has(id)) { report.archivedDuringRun++; continue }
    if (fresh.get(id).name === title) verified++
    else if (!report.failed.some(failure => failure.id === id)) report.failed.push({ id, reason: 'Gespeicherter Titel weicht ab' })
  }
  return { ...report, verified, projects: marks.size, colors: new Set(marks.values()).size }
}
