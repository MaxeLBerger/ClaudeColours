import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { chromium } from 'playwright-core'
import plugin from '../plugin/plugin.json' with { type: 'json' }
import {
  ANTIGRAVITY_PROMPTS,
  devPrompt,
  fablePrompt,
  meinungPrompt,
  repairRepoPrompt,
  repairUiPrompt,
  reviewPrompt,
  stackPrompt,
  upgradePrompt,
} from '../../hooks/colors.ts'
import { projectFor } from '../src/project.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(root, 'dist', 'projektfarben')
const run = (bin, args, options) => execFileSync(bin, args, { encoding: 'utf8', windowsHide: true, ...options })

test('projectFor löst file://-URIs und verknüpfte Git-Worktrees auf dasselbe Projekt auf', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pf-agy-git-'))
  const repo = join(folder, 'Klosterbraeu')
  const worktree = join(folder, 'FeatureWorktree')
  run('git', ['init', '--quiet', repo])
  run('git', ['-C', repo, '-c', 'user.email=test@localhost', '-c', 'user.name=Test',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Init'])
  run('git', ['-C', repo, 'worktree', 'add', '--quiet', '--detach', worktree])

  const fromPath = projectFor(repo)
  const fromWorktree = projectFor(worktree)
  const fromUri = projectFor(pathToFileURL(repo).href)

  assert.equal(fromPath.name, 'Klosterbraeu')
  assert.equal(fromWorktree.name, 'Klosterbraeu')
  assert.equal(fromUri.name, 'Klosterbraeu')
  assert.equal(fromPath.repoKey, fromWorktree.repoKey)
})

test('Stop-Hook, ConversationService-Sammelfärbung, Schlafmodus, MCP-Tools und Panel-UI funktionieren zusammen', { timeout: 120_000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'pf-agy-e2e-'))
  const appData = join(base, 'appdata')
  const configDir = join(base, 'config')
  const dataDir = join(base, 'plugin_data')
  const projA = join(base, 'Projekt Alpha')
  const projB = join(base, 'Projekt Beta')

  await Promise.all([
    mkdir(join(appData, 'daemon'), { recursive: true }),
    mkdir(join(configDir, 'projects'), { recursive: true }),
    mkdir(dataDir, { recursive: true }),
    mkdir(projA, { recursive: true }),
    mkdir(projB, { recursive: true }),
  ])

  await Promise.all([
    writeFile(join(projA, 'compose.dev.yaml'), 'services: {}'),
    writeFile(join(projA, 'package.json'), '{"scripts":{"dev":"vite"}}'),
    writeFile(join(projB, 'package.json'), '{"scripts":{"test":"node --test"}}'),
    writeFile(join(configDir, 'projects', 'proj-a.json'), JSON.stringify({
      id: 'proj-a',
      name: 'Projekt Alpha',
      projectResources: { resources: [{ gitFolder: { folderUri: pathToFileURL(projA).href } }] },
    })),
    writeFile(join(configDir, 'projects', 'proj-b.json'), JSON.stringify({
      id: 'proj-b',
      name: 'Projekt Beta',
      projectResources: { resources: [{ folderUri: pathToFileURL(projB).href }] },
    })),
  ])

  // Fake Antigravity Language Server implementing /healthz and product.v1.ConversationService/*
  const csrfToken = 'test-csrf-token-123'
  const conversations = new Map([
    ['conv-1', {
      id: 'conv-1',
      metadata: { projectId: 'proj-a', createTime: '2026-12-05T20:00:00Z' },
      annotations: { title: 'Login Bugfix', archived: false },
      state: { summary: 'Fix login issue', runState: 'RUN_STATE_IDLE', updateTime: new Date(Date.now() - 15 * 60_000).toISOString() },
    }],
    ['conv-2', {
      id: 'conv-2',
      metadata: { projectId: 'proj-b', createTime: '2026-12-01T10:00:00Z' },
      annotations: { title: '', archived: false },
      state: { summary: 'Alte Recherche ohne Titel\nZweite Zeile', runState: 'RUN_STATE_IDLE', updateTime: new Date(Date.now() - 5 * 24 * 3600_000).toISOString() },
    }],
    ['conv-sub', {
      id: 'conv-sub',
      metadata: { projectId: 'proj-a', parentConversationId: 'conv-1' },
      annotations: { title: 'Subagent Worker', archived: false },
      state: { summary: 'Worker', runState: 'RUN_STATE_IDLE', updateTime: new Date().toISOString() },
    }],
  ])

  let getConvCalls = 0
  const lsServer = createServer(async (req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}')
      return
    }
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html lang="de"><body></body></html>')
      return
    }
    if (req.headers['x-antigravity-csrf-token'] !== csrfToken) {
      res.writeHead(403).end('Invalid CSRF')
      return
    }
    const chunks = []
    for await (const c of req) chunks.push(c)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}

    if (req.url === '/product.v1.ConversationService/GetConversation') {
      getConvCalls++
      const conv = conversations.get(body.conversationId)
      if (!conv) { res.writeHead(404).end('{}'); return }
      // Real Antigravity LS returns Conversation directly at top-level (not wrapped in { conversation }).
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(structuredClone(conv)))
      return
    }
    if (req.url === '/product.v1.ConversationService/ListConversations') {
      const list = [...conversations.values()].filter(c =>
        (body.includeArchived || !c.annotations?.archived) &&
        (!body.projectId || c.metadata?.projectId === body.projectId),
      )
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ conversations: structuredClone(list) }))
      return
    }
    if (req.url === '/product.v1.ConversationService/UpdateConversation') {
      const conv = conversations.get(body.conversationId)
      if (!conv) { res.writeHead(404).end('{}'); return }
      conv.annotations = { ...conv.annotations, ...body.annotations }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(structuredClone(conv)))
      return
    }
    res.writeHead(404).end('{}')
  }).listen(0, '127.0.0.1')
  await once(lsServer, 'listening')
  t.after(() => { lsServer.closeAllConnections(); lsServer.close() })

  const port = lsServer.address().port
  await writeFile(join(appData, 'daemon', `hub_${port}.json`), JSON.stringify({
    pid: process.pid,
    httpPort: port,
    csrfToken,
  }))

  const env = {
    ...process.env,
    ANTIGRAVITY_APP_DATA_DIR: appData,
    GEMINI_CONFIG_DIR: configDir,
    PROJEKTFARBEN_DATA_DIR: dataDir,
    PLUGIN_ROOT: distDir,
    PLUGIN_DATA: dataDir,
    PF_DISABLE_DETACHED_WATCH: '1',
  }
  delete env.ANTIGRAVITY_LS_ADDRESS
  delete env.ANTIGRAVITY_CSRF_TOKEN
  delete env.ANTIGRAVITY_CONVERSATION_ID

  const runHook = payload => new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [join(distDir, 'title-hook.cjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('error', rejectPromise)
    child.on('close', code => code === 0 ? resolvePromise(out.trim()) : rejectPromise(new Error(`Hook code ${code}: ${err}`)))
    child.stdin.end(JSON.stringify(payload))
  })

  // 1a. PostInvocation colors conv-1 during its active turn, and subsequent PostInvocations skip HTTP via SQLite cache!
  const postOut1 = await runHook({ hookEventName: 'PostInvocation', conversationId: 'conv-1', cwd: projA })
  assert.equal(postOut1, '{}')
  assert.equal(conversations.get('conv-1').annotations.title, '🟦 Login Bugfix')
  const callsAfterFirst = getConvCalls
  const postOut2 = await runHook({ hookEventName: 'PostInvocation', conversationId: 'conv-1', cwd: projA })
  assert.equal(postOut2, '{}')
  assert.equal(getConvCalls, callsAfterFirst, 'Cached PostInvocation must make zero LS HTTP calls')

  // 1b. If user renames conv-1 mid-turn without mark, Stop hook puts the mark back and records stand!
  conversations.get('conv-1').annotations.title = 'Login Bugfix'
  const hookOut = await runHook({
    hookEventName: 'Stop',
    conversationId: 'conv-1',
    terminationReason: 'NO_TOOL_CALL',
    cwd: projA,
  })
  assert.equal(hookOut, '{}')
  assert.equal(conversations.get('conv-1').annotations.title, '🟦 Login Bugfix')
  assert.equal(conversations.get('conv-sub').annotations.title, 'Subagent Worker')

  // 2. Connect real MCP client to bundled server.cjs
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(distDir, 'server.cjs'), `--data-dir=${dataDir}`],
    env,
  })
  const client = new Client({ name: 'test-host', version: '1.0.0' })
  await client.connect(transport)
  t.after(async () => { await client.close().catch(() => {}) })

  const { tools } = await client.listTools()
  const panelTool = tools.find(tool => tool.name === 'projektfarben_panel')
  assert.ok(panelTool)
  assert.deepEqual(panelTool._meta['com.google.antigravity/ui'].entrypoints, [
    { type: 'aux_pane', title: 'Projektfarben' },
    { type: 'global', title: 'Projektfarben' },
  ])

  // Recolor all conversations via projektfarben_befehl
  const alleRes = await client.callTool({ name: 'projektfarben_befehl', arguments: { befehl: 'alle', arbeitsordner: projA } })
  assert.match(alleRes.content[0].text, /1 Konversation\(en\) neu eingefärbt/)
  assert.equal(conversations.get('conv-2').annotations.title, '🟩 Alte Recherche ohne Titel')

  // Test sleep mode switch (`schlaf`) and back (`bunt`)
  const schlafRes = await client.callTool({ name: 'projektfarben_befehl', arguments: { befehl: 'schlaf', arbeitsordner: projA } })
  assert.match(schlafRes.content[0].text, /Schlafmodus \(Dämmerung\) an/)
  assert.equal(conversations.get('conv-1').annotations.title, '⬤ Login Bugfix')
  assert.equal(conversations.get('conv-2').annotations.title, '■ Alte Recherche ohne Titel')

  const buntRes = await client.callTool({ name: 'projektfarben_befehl', arguments: { befehl: 'bunt', arbeitsordner: projA } })
  assert.match(buntRes.content[0].text, /Bunte Farben wieder an/)
  assert.equal(conversations.get('conv-1').annotations.title, '🟦 Login Bugfix')
  assert.equal(conversations.get('conv-2').annotations.title, '🟩 Alte Recherche ohne Titel')

  // Test panel snapshot for both projects
  const snapA = await client.callTool({ name: 'projektfarben_panel', arguments: { arbeitsordner: projA } })
  const snapB = await client.callTool({ name: 'projektfarben_panel', arguments: { arbeitsordner: projB } })
  assert.equal(snapA.structuredContent.project, 'Projekt Alpha')
  assert.deepEqual(snapA.structuredContent.services, { stack: true, dev: true })
  assert.equal(snapB.structuredContent.project, 'Projekt Beta')
  assert.deepEqual(snapB.structuredContent.services, { stack: false, dev: false })

  // Read bundled UI HTML resource
  const resRead = await client.readResource({ uri: panelTool._meta.ui.resourceUri })
  const html = resRead.contents[0].text
  assert.equal(html, await readFile(join(distDir, 'panel.html'), 'utf8'))

  // 3. Test interactive MCP App iframe in Playwright (all 11 actions + overview + color picker + archive)
  const browser = await chromium.launch({
    channel: process.env.PF_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    headless: true,
  })
  try {
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${port}/`)
    const sentMessages = []

    await page.exposeFunction('bridgeCallServerTool', async params => {
      if (params.name === 'app_lade_details') {
        // Avoid spawning external PowerShell/gh in headless browser test
        return {
          content: [{ type: 'text', text: 'OK' }],
          structuredContent: {
            ...snapA.structuredContent,
            details: {
              openPrs: 3,
              openPrsLabel: '3',
              prNumbers: [11, 12, 14],
              newPrs: 1,
              newPrsSup: '⁺¹',
              prsNote: null,
              openIssues: 5,
              openIssuesLabel: '5',
              issueNumbers: [1, 2, 3, 4, 5],
              newIssues: 0,
              newIssuesSup: '',
              issuesNote: null,
              repoUrl: 'https://github.com/example/projekt-alpha',
              ci: {
                gruen: 4, rot: 0, laeuft: 0, wartet: 0, abgebrochen: 0,
                rotNamen: [], haupt: null, restSek: null, isFertig: true,
                url: 'https://github.com/example/projekt-alpha/actions',
                stand: { text: '✓\u00a04', ton: 'gruen' },
                text: 'CI: ✓ 4 grün',
              },
              dev: { lage: 'aus', ports: [], ordner: null },
            },
          },
        }
      }
      return await client.callTool({ name: params.name, arguments: params.arguments ?? {} })
    })

    await page.exposeFunction('bridgeSendMessage', async params => {
      sentMessages.push(params)
      return {}
    })

    await page.evaluate(({ html, initialResult }) => {
      const frame = document.createElement('iframe')
      frame.style.width = '360px'
      frame.style.height = '600px'
      frame.srcdoc = html
      window.addEventListener('message', async event => {
        if (event.source !== frame.contentWindow) return
        const { method, id, params } = event.data ?? {}
        const post = data => event.source.postMessage({ jsonrpc: '2.0', ...data }, '*')
        if (method === 'ui/initialize') {
          post({
            id,
            result: {
              protocolVersion: params.protocolVersion,
              hostInfo: { name: 'antigravity-test', version: '2.38.0' },
              hostContext: { theme: 'dark', styles: { variables: {} } },
              hostCapabilities: { message: { text: {} }, serverTools: {}, openLinks: {} },
            },
          })
        } else if (method === 'ui/notifications/initialized') {
          post({ method: 'ui/notifications/tool-result', params: initialResult })
        } else if (method === 'tools/call') {
          const result = await window.bridgeCallServerTool(params)
          post({ id, result })
        } else if (method === 'ui/message') {
          const result = await window.bridgeSendMessage(params)
          post({ id, result })
        }
      })
      document.body.append(frame)
    }, { html, initialResult: snapA })

    const panel = page.frameLocator('iframe').first()
    await panel.getByRole('button', { name: 'Projekt Alpha' }).waitFor()
    await panel.getByText('✓ 4', { exact: true }).waitFor()
    assert.equal(await panel.locator('#prs-num').textContent(), '3')
    assert.equal(await panel.locator('#prs-new').textContent(), '⁺¹')

    // Check visible action buttons order
    const visibleLabels = await panel.locator('#actions button:visible').evaluateAll(btns => btns.map(b => b.getAttribute('aria-label')))
    assert.deepEqual(visibleLabels, [
      'Tiefenprüfung', 'Zweitmeinung', 'Review + PR',
      'Docker-Stack neu bauen', 'Dev-Server', 'Reparieren',
    ])

    // Double-click protection on Review + PR
    await panel.getByRole('button', { name: 'Review + PR' }).dblclick()
    await panel.getByText('Review + PR wurde in diesem Chat angefordert.').waitFor()
    assert.equal(sentMessages.length, 1)
    assert.equal(sentMessages[0].content[0].text, reviewPrompt('Projekt Alpha', ANTIGRAVITY_PROMPTS))

    // Test remaining regular actions + repair actions
    for (const [label, promptFn, isRepair] of [
      ['Tiefenprüfung', fablePrompt, false],
      ['Zweitmeinung', meinungPrompt, false],
      ['Review + PR', reviewPrompt, false],
      ['Docker-Stack neu bauen', stackPrompt, false],
      ['Dev-Server', name => devPrompt(name, null, ANTIGRAVITY_PROMPTS), false],
      ['UI auf Studio-Niveau', repairUiPrompt, true],
      ['Repo wieder gesund machen', repairRepoPrompt, true],
      ['KI-Upgrade', upgradePrompt, true],
    ]) {
      if (isRepair) {
        await panel.getByRole('button', { name: 'Reparieren' }).click()
      }
      await panel.getByRole('button', { name: label, exact: true }).click()
      const expectedStatus = isRepair
        ? `${label} wurde als neue Hintergrund-Session gestartet.`
        : `${label} wurde in diesem Chat angefordert.`
      await panel.getByText(expectedStatus, { exact: true }).waitFor()
      const expectedText = promptFn('Projekt Alpha', ANTIGRAVITY_PROMPTS)
      assert.doesNotMatch(expectedText, /CLAUDE\.md|\.claude\/skills|Agent-Tool|subagent_type|Haiku|Sonnet|Opus|Fable/i)
      const lastMsg = sentMessages.at(-1)
      assert.equal(lastMsg.content[0].text, expectedText)
      if (isRepair) {
        assert.deepEqual(lastMsg._meta, { 'com.google.antigravity/message': { target: 'new' } })
      }
    }
    assert.equal(sentMessages.length, 9)

    // Test Session Overview & Archive button on resting session conv-2
    await panel.getByRole('button', { name: 'Übersicht' }).click()
    await panel.getByText('2 Sessions').waitFor()
    await panel.getByText('Alte Recherche ohne Titel').waitFor()
    await panel.getByRole('button', { name: 'archivieren' }).click()
    await panel.getByText('„Alte Recherche ohne Titel“ archiviert.').waitFor()
    assert.equal(conversations.get('conv-2').annotations.archived, true)

    // Test Settings color picker
    await panel.getByRole('button', { name: 'Einstellungen' }).click()
    await panel.getByRole('button', { name: 'Farbe rot', exact: true }).click()
    await panel.getByText(/Projekt Alpha ist jetzt rot/).waitFor()
    assert.equal(conversations.get('conv-1').annotations.title, '🟥 Login Bugfix')
  } finally {
    await browser.close()
  }
})
