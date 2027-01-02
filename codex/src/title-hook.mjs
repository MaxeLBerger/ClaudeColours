import { setTimeout as delay } from 'node:timers/promises'
import { desiredTitle } from '../../hooks/colors.ts'
import { projectColor, projectFor } from './project.mjs'
import { withAppServer } from './app-server.mjs'

async function updateTitle() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const event = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (event.hook_event_name !== 'Stop' || event.agent_id || !event.session_id) return
  await withAppServer(async call => {
    // The native title can arrive just after the first turn completes.
    for (const waitMs of [0, 1200, 3500]) {
      if (waitMs) await delay(waitMs)
      const { thread } = await call('thread/read', { threadId: event.session_id })
      if (thread.ephemeral || (typeof thread.source === 'object' && thread.source?.subAgent)) return
      if (!thread.name?.trim()) continue
      const project = projectFor(thread.cwd)
      if (!project) return
      const title = desiredTitle(thread.name, projectColor(project).mark)
      if (title && title !== thread.name) await call('thread/name/set', { threadId: thread.id, name: title })
      return
    }
  })
}

updateTitle().then(() => console.log('{}')).catch(error => {
  console.error('Projektfarben:', error.message)
  process.exitCode = 1
})
