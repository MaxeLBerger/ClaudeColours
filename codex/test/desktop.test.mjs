import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { withAppServer } from '../src/app-server.mjs'
import { projectFor } from '../src/project.mjs'
import plugin from '../plugin/plugin.json' with { type: 'json' }
import { CODEX_PROMPTS, devPrompt, fablePrompt, meinungPrompt,
  repairRepoPrompt, repairUiPrompt, reviewPrompt, stackPrompt, upgradePrompt } from '../../hooks/colors.ts'

const market = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const run = (bin, args, options) => execFileSync(bin, args, { encoding: 'utf8', windowsHide: true, ...options })

test('Hauptcheckout und verknüpfter Worktree gehören zum selben Projekt', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pf-git-'))
  const repo = join(folder, 'Projekt')
  const worktree = join(folder, 'Worktree')
  run('git', ['init', '--quiet', repo])
  run('git', ['-C', repo, '-c', 'user.email=test@localhost', '-c', 'user.name=Test',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Test'])
  run('git', ['-C', repo, 'worktree', 'add', '--quiet', '--detach', worktree])
  assert.deepEqual(projectFor(worktree), projectFor(repo))
})

// The host below implements just the iframe bridge. Plugin discovery, resource reads,
// naming and turns use the real desktop binary; only model responses are synthetic.
test('Installierte Aktionsleiste erkennt die Projektdienste und sendet alle acht Aufträge in den richtigen Chat', { timeout: 180000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'pf-desktop-'))
  const home = join(base, 'profile')
  const folders = ['Projekt A', 'Projekt B'].map(name => join(base, name))
  await Promise.all([home, ...folders].map(path => mkdir(path)))
  await Promise.all([
    writeFile(join(folders[0], 'compose.dev.yaml'), 'services: {}'),
    writeFile(join(folders[0], 'package.json'), '{"scripts":{"dev":"vite"}}'),
    writeFile(join(folders[1], 'package.json'), '{"scripts":{"test":"node --test"}}'),
  ])
  const exe = process.env.CODEX_APP_RUNTIME_CLI_PATH || (process.platform === 'win32' ? 'codex.exe' : 'codex')
  const env = { ...process.env, CODEX_HOME: home, CODEX_SQLITE_HOME: home, NO_PROXY: 'localhost,127.0.0.1' }
  for (const key of ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'OPENAI_API_KEY', 'CODEX_ACCESS_TOKEN', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) delete env[key]
  run(exe, ['plugin', 'marketplace', 'add', market], { env })
  const install = JSON.parse(run(exe, ['plugin', 'add', 'projektfarben@projektfarben-lokal', '--json'], { env }))
  assert.equal(install.version, plugin.version)
  // Give this freshly built hook the same reviewed state as an installed desktop
  // hook, exclusively in the throwaway profile created above.
  const { data } = await withAppServer(call => call('hooks/list', { cwds: [base] }), { env })
  const hook = data[0].hooks.find(entry => entry.pluginId === install.pluginId && entry.eventName === 'stop')
  assert.ok(hook)
  const [declarationHash, contentHash] = hook.currentHash.split('/')
  assert.match(contentHash, /^sha256:[0-9a-f]{64}$/)
  await appendFile(join(home, 'config.toml'),
    '\n[hooks.state.' + JSON.stringify(hook.key) + ']\ntrusted_hash = ' + JSON.stringify(declarationHash) +
    '\ntrusted_content_hash = ' + JSON.stringify(contentHash) + '\n')
  const http = createServer((req, res) => {
    if (req.url === '/') { res.end('<!doctype html><html lang="de"></html>'); return }
    if (req.url !== '/v1/responses') { res.writeHead(404).end(); return }
    req.resume()
    const response = { id: 'resp_test', object: 'response', model: 'probe', output: [] }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const item = { type: 'message', id: 'msg_probe', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: 'OK', annotations: [] }] }
    const events = [
      { type: 'response.created', response: { ...response, status: 'in_progress' } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { ...response, status: 'completed', output: [item] } },
    ]
    res.end(events.map(data => {
      return 'event: ' + data.type + '\ndata: ' + JSON.stringify(data) + '\n\n'
    }).join(''))
  }).listen(0, '127.0.0.1')
  await once(http, 'listening')
  t.after(() => { http.closeAllConnections(); http.close() })
  const url = 'http://127.0.0.1:' + http.address().port
  const flags = ['model_provider="probe"', 'model_providers.probe.name="Probe"', 'model_providers.probe.wire_api="responses"',
    'model_providers.probe.supports_websockets=false', 'model_providers.probe.base_url="' + url + '/v1"']
  const completed = new Map()
  const hookEvents = []
  async function waitForTurn(id) {
    for (let n = 0; n < 200 && !completed.has(id); n++) await delay(50)
    assert.equal(completed.get(id), 'completed', 'Lokaler Test-Turn ' + id)
  }
  await withAppServer(async call => {
    const sessions = []
    for (const cwd of folders) {
      const { thread } = await call('thread/start', { cwd, model: 'probe', modelProvider: 'probe' })
      const threadId = thread.id
      await call('thread/name/set', { threadId, name: 'Integrationstest' })
      const { turn } = await call('turn/start', { threadId, input: [{ type: 'text', text: 'Lokaler Test' }] })
      await waitForTurn(turn.id)
      const tools = await call('mcpServerStatus/list', { threadId, serverName: 'projektfarben' })
      const descriptor = tools.data[0].tools.projektfarben_panel
      assert.deepEqual(descriptor._meta['openai/ui'].entrypoints, [{ type: 'thread' }])
      const toolResult = await call('mcpServer/tool/call', { threadId, server: 'projektfarben', tool: 'projektfarben_panel', arguments: {} })
      const { project, color, services } = toolResult.structuredContent
      assert.equal(project, projectFor(cwd).name)
      assert.deepEqual(services, { stack: cwd === folders[0], dev: cwd === folders[0] })
      let title
      for (let attempt = 0; attempt < 30; attempt++) {
        title = (await call('thread/read', { threadId })).thread.name
        if (title === color.mark + ' Integrationstest') break
        await delay(200)
      }
      assert.equal(title, color.mark + ' Integrationstest', JSON.stringify(hookEvents))
      sessions.push({ threadId, toolResult, uri: descriptor._meta.ui.resourceUri })
    }
    assert.notEqual(sessions[0].toolResult.structuredContent.color.mark, sessions[1].toolResult.structuredContent.color.mark)
    const resource = await call('mcpServer/resource/read', { threadId: sessions[0].threadId, server: 'projektfarben', uri: sessions[0].uri })
    const html = resource.contents[0].text
    assert.equal(html, await readFile(join(install.installedPath, 'panel.html'), 'utf8'))
    const browser = await chromium.launch({
      channel: process.env.PF_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'), headless: true,
    })
    try {
      const page = await browser.newPage()
      await page.goto(url)
      const accepted = []
      await page.exposeFunction('sendTestMessage', async (index, message) => {
        assert.equal(message.role, 'user')
        const text = message.content[0].text
        const threadId = sessions[index].threadId
        const { turn } = await call('turn/start', { threadId, input: [{ type: 'text', text }] })
        await waitForTurn(turn.id)
        accepted.push({ threadId, text })
      })
      await page.evaluate(({ html, results }) => {
        const frames = []
        window.addEventListener('message', async event => {
          const index = frames.findIndex(frame => frame.contentWindow === event.source)
          if (index < 0) return
          const { method, id, params } = event.data
          const post = data => event.source.postMessage({ jsonrpc: '2.0', ...data }, event.origin)
          if (method === 'ui/initialize') post({ id, result: { protocolVersion: params.protocolVersion,
            hostInfo: { name: 'test', version: '1' }, hostContext: {}, hostCapabilities: index < results.length ? { message: { text: {} } } : {} } })
          if (method === 'ui/notifications/initialized') post({ method: 'ui/notifications/tool-result', params: results[index] ?? results[0] })
          if (method === 'ui/message') {
            if (window.rejectNext) { window.rejectNext = false; post({ id, result: { isError: true } }); return }
            await window.sendTestMessage(index, params)
            post({ id, result: {} })
          }
        })
        for (let index = 0; index <= results.length; index++) {
          const frame = document.createElement('iframe')
          frames.push(frame)
          frame.style.width = '245px'
          frame.srcdoc = html
          document.body.append(frame)
        }
      }, { html, results: sessions.map(session => session.toolResult) })
      for (const index of [1, 0]) {
        const panel = page.frameLocator('iframe').nth(index)
        await panel.getByRole('heading', { name: sessions[index].toolResult.structuredContent.project, exact: true }).waitFor()
        await panel.getByRole('button', { name: 'Review + PR' }).dblclick()
        await panel.getByText('Review + PR wurde in diesem Chat angefordert.').waitFor()
      }
      assert.deepEqual(accepted.map(item => item.threadId), [sessions[1].threadId, sessions[0].threadId])
      for (const [index, session] of sessions.entries()) {
        const text = accepted.find(item => item.threadId === session.threadId).text
        assert.ok(text.includes('„Projekt ' + (index === 0 ? 'A' : 'B') + '“'))
        const { thread } = await call('thread/read', { threadId: session.threadId, includeTurns: true })
        assert.equal(thread.turns.length, 2)
        assert.ok(JSON.stringify(thread.turns[1].items).includes(text.split('\n')[0]))
      }
      const panel = page.frameLocator('iframe').nth(0)
      const plain = page.frameLocator('iframe').nth(1)
      const unavailable = page.frameLocator('iframe').nth(2)
      await unavailable.getByText('Dieser Host unterstützt keine Chatnachrichten aus dem Panel.').waitFor()
      assert.ok(await unavailable.getByRole('button', { name: 'Review + PR', exact: true }).isDisabled())
      assert.deepEqual(await panel.locator('#actions button:visible').evaluateAll(items => items.map(item => item.ariaLabel)), [
        'Tiefenprüfung', 'Zweitmeinung', 'Review + PR', 'Docker-Stack neu bauen', 'Dev-Server', 'Reparieren',
      ])
      for (const name of ['Docker-Stack neu bauen', 'Dev-Server']) assert.equal(await plain.getByRole('button', { name }).count(), 0)
      const wrench = panel.getByRole('button', { name: 'Reparieren' })
      const repairs = panel.getByRole('group', { name: 'Reparaturaufträge' })
      await wrench.focus()
      await panel.getByText('Reparieren: UI, Repo oder KI-Upgrade auswählen.', { exact: true }).waitFor()
      await wrench.click()
      await repairs.getByRole('button').first().focus()
      await page.keyboard.press('Escape')
      assert.ok(await repairs.isHidden())
      assert.ok(await wrench.evaluate(button => button === document.activeElement))
      await wrench.press('Enter')
      assert.equal(await wrench.getAttribute('aria-expanded'), 'true')
      assert.ok(await panel.locator('html').evaluate(root => root.scrollWidth <= root.clientWidth))
      await page.evaluate(() => { window.rejectNext = true })
      await panel.getByRole('button', { name: 'Zweitmeinung' }).click()
      await panel.getByText(/Senden fehlgeschlagen/).waitFor()
      assert.equal(accepted.length, 2)
      const project = sessions[0].toolResult.structuredContent.project
      assert.equal(accepted[1].text, reviewPrompt(project, CODEX_PROMPTS))
      for (const [label, prompt] of [
        ['Tiefenprüfung', fablePrompt], ['Zweitmeinung', meinungPrompt], ['Review + PR', reviewPrompt],
        ['Docker-Stack neu bauen', stackPrompt], ['Dev-Server', name => devPrompt(name, null, CODEX_PROMPTS)],
        ['UI auf Studio-Niveau', repairUiPrompt],
        ['Repo wieder gesund machen', repairRepoPrompt], ['KI-Upgrade', upgradePrompt],
      ]) {
        const button = panel.getByRole('button', { name: label, exact: true })
        await button.click()
        await panel.getByText(label + ' wurde in diesem Chat angefordert.', { exact: true }).waitFor()
        const expected = prompt(project, CODEX_PROMPTS)
        assert.doesNotMatch(expected, /CLAUDE\.md|\.claude\/skills|Agent-Tool|subagent_type|Haiku|Sonnet|Opus|Fable/i)
        assert.deepEqual(accepted.at(-1), { threadId: sessions[0].threadId, text: expected })
      }
      assert.equal(accepted.length, 10)
    } finally { await browser.close() }
  }, { env, cwd: base, args: flags.flatMap(flag => ['-c', flag]), onNotification(message) {
    if (message.method === 'turn/completed') completed.set(message.params.turn.id, message.params.turn.status)
    if (message.method?.includes('hook/') || message.method === 'warning') hookEvents.push(message.params)
  } })
})
