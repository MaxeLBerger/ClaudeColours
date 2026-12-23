import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { BUNT, nextFarbe } from '../../hooks/colors.ts'

// The common Git directory gives a main checkout and all its worktrees one key.
export function projectFor(directory) {
  if (!directory || !isAbsolute(directory)) return null
  let root
  try {
    root = realpathSync(directory)
    if (!statSync(root).isDirectory()) return null
  } catch { return null }
  let key = root
  try {
    key = realpathSync(execFileSync('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim())
    root = basename(key) === '.git' ? dirname(key) : key
  } catch { /* Plain project directories get their own color as well. */ }
  return { name: basename(root), key: process.platform === 'win32' ? key.toLowerCase() : key }
}

export function projectColor(project) {
  const folder = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'projektfarben')
  mkdirSync(folder, { recursive: true })
  const db = new DatabaseSync(join(folder, 'farben.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS colors (project TEXT PRIMARY KEY, mark TEXT NOT NULL); BEGIN IMMEDIATE')
    const picks = Object.fromEntries(db.prepare('SELECT project, mark FROM colors').all().map(row => [row.project, row.mark]))
    const color = BUNT.farben.find(entry => entry.mark === picks[project.key]) ?? nextFarbe(project.key, picks, BUNT)
    db.prepare('INSERT OR IGNORE INTO colors VALUES (?, ?)').run(project.key, color.mark)
    db.exec('COMMIT')
    return color
  } finally { db.close() }
}
