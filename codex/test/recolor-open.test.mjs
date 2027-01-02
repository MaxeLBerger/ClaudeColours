import assert from 'node:assert/strict'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { recolorOpenChats } from '../src/recolor-open.mjs'

test('Die Sammelfärbung berücksichtigt Seiten, alte Chats, Archive und spätere Titeländerungen', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pf-sammelfarbe-'))
  const profile = join(root, 'profile')
  const repo = join(root, 'Spiel')
  await Promise.all([mkdir(repo), mkdir(profile)])
  const previous = process.env.CODEX_HOME
  process.env.CODEX_HOME = profile
  t.after(() => { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous })
  const rows = [
    { id: 'a', cwd: repo, name: 'Speicherstand' },
    { id: 'b', cwd: join(repo, 'alter-unterordner'), name: null, preview: 'Frage zum Laden\nWeitere Zeile' },
    { id: 'c', cwd: join(root, 'entfernt'), name: null, preview: 'Ä'.repeat(120) },
    { id: 'd', cwd: repo, name: 'Archiv', archived: true },
    { id: 'e', cwd: repo, name: 'Wird archiviert' },
    { id: 'f', cwd: repo, name: 'Interner Worker', source: 'subAgent' },
  ].map(row => ({ source: 'vscode', ...row }))
  const changed = []
  async function call(method, params) {
    if (method === 'thread/list') {
      assert.equal(params.archived, false)
      assert.deepEqual(params.modelProviders, [])
      const offset = Number(params.cursor ?? 0)
      const visible = rows.filter(row => !row.archived && params.sourceKinds.includes(row.source))
      return { data: visible.slice(offset, offset + 2).map(row => ({ ...row })),
        nextCursor: offset + 2 < visible.length ? String(offset + 2) : null }
    }
    const row = rows.find(entry => entry.id === params.threadId)
    if (method === 'thread/read') {
      if (row.id === 'a' && !changed.length) row.name = 'Manuell umbenannt'
      if (row.id === 'e') { row.archived = true; row.path = join(profile, 'archived_sessions', 'test.jsonl') }
      return { thread: { ...row } }
    }
    assert.equal(method, 'thread/name/set')
    assert.ok(!row.archived)
    row.name = params.name
    changed.push(row.id)
    return {}
  }
  const first = await recolorOpenChats(call)
  assert.deepEqual(changed, ['a', 'b', 'c'])
  assert.equal(first.verified, 3)
  assert.equal(first.archivedDuringRun, 1)
  assert.deepEqual(first.failed, [])
  assert.equal(rows[0].name, '🟦 Manuell umbenannt')
  assert.equal(rows[1].name, '🟦 Frage zum Laden')
  assert.equal(rows[2].name, '🟩 ' + 'Ä'.repeat(95) + '…')
  const second = await recolorOpenChats(call)
  assert.equal(second.changed, 0)
  assert.equal(second.verified, 3)
})
