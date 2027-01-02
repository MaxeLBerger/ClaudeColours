import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import plugin from '../plugin/plugin.json' with { type: 'json' }

// Use the desktop runtime when launched by Codex. Each request is bounded so a
// background hook cannot keep a process or an unanswered request around.
export async function withAppServer(work, options = {}) {
  const env = options.env ?? process.env
  const exe = env.CODEX_APP_RUNTIME_CLI_PATH || (process.platform === 'win32' ? 'codex.exe' : 'codex')
  const child = spawn(exe, ['app-server', '--listen', 'stdio://', ...(options.args ?? [])], {
    cwd: options.cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  })
  const pending = new Map()
  let nextId = 0
  const lines = createInterface({ input: child.stdout })
  const fail = error => { for (const request of pending.values()) request.reject(error) }
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.on('close', () => fail(new Error('Codex-App-Server beendet')))
  lines.on('line', line => {
    let message
    try { message = JSON.parse(line) } catch { return }
    const request = pending.get(message.id)
    if (!request) { options.onNotification?.(message); return }
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  })
  async function call(method, params, timeoutMs = 7000) {
    const id = ++nextId
    let timer
    try {
      return await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        timer = setTimeout(() => reject(new Error('Zeitüberschreitung bei ' + method)), timeoutMs)
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
      })
    } finally { clearTimeout(timer); pending.delete(id) }
  }
  try {
    await call('initialize', { clientInfo: { name: plugin.name, version: plugin.version } })
    child.stdin.write('{"method":"initialized"}\n')
    return await work(call)
  } finally { lines.close(); child.stdin.end(); child.kill() }
}
