import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { getCachedMark, projectColor, projectFor } from './project.mjs'
import { recolorSingleConversation, recordHookStop } from './recolor-open.mjs'

function spawnDetachedWatch(conversationId, cwdHint) {
  try {
    const scriptPath = typeof __filename === 'string' && __filename
      ? __filename
      : join(process.env.PLUGIN_ROOT || process.cwd(), 'title-hook.cjs')
    const args = [scriptPath, '--watch', conversationId]
    if (cwdHint) args.push(cwdHint)
    const child = spawn(process.execPath, args, {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: process.env,
    })
    child.unref()
  } catch {}
}

async function runDetachedWatch(conversationId, cwdHint) {
  const delays = [2000, 4000, 8000, 12000]
  for (let i = 0; i < delays.length; i++) {
    await delay(delays[i])
    const isLast = i === delays.length - 1
    try {
      const res = await recolorSingleConversation(conversationId, cwdHint, {
        waits: [0],
        allowSummaryFallback: isLast,
      })
      if (res.outcome === 'renamed' || res.outcome === 'same' || res.outcome === 'subagent' || res.outcome === 'no-project') {
        // On a brand-new session, check one extra time a few seconds later in case Antigravity's
        // async title generator overwrote `annotations.title` right after we touched it.
        if (i === 0) {
          await delay(4500)
          await recolorSingleConversation(conversationId, cwdHint, { waits: [0] }).catch(() => {})
        }
        return
      }
    } catch {}
  }
}

async function runHookFromStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return
  const event = JSON.parse(raw)
  const conversationId = event.conversationId
  if (!conversationId) return
  const cwdHint = event.cwd || (Array.isArray(event.workspacePaths) ? event.workspacePaths[0] : null)
  const hookName = event.hookEventName || 'Stop'

  if (hookName === 'SessionStart') {
    if (process.env.PF_DISABLE_DETACHED_WATCH !== '1') {
      spawnDetachedWatch(conversationId, cwdHint)
    }
    return
  }

  if (hookName === 'PostInvocation') {
    const project = projectFor(cwdHint)
    if (project) {
      const { color } = projectColor(project)
      if (getCachedMark(conversationId) === color.mark) return
    }
    await recolorSingleConversation(conversationId, cwdHint, { waits: [0] })
    return
  }

  if (hookName === 'Stop') {
    recordHookStop(event)
    const res = await recolorSingleConversation(conversationId, cwdHint, { waits: [0] })
    if (res.outcome === 'unnamed' && process.env.PF_DISABLE_DETACHED_WATCH !== '1') {
      spawnDetachedWatch(conversationId, cwdHint)
    }
  }
}

if (process.argv[2] === '--watch') {
  runDetachedWatch(process.argv[3], process.argv[4] || null).catch(() => {})
} else {
  // Always print `{}` on stdout so a transient LS issue never blocks the user's agent turn.
  runHookFromStdin()
    .catch(error => { console.error('Projektfarben:', error.message) })
    .finally(() => { console.log('{}') })
}
