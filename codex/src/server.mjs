import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'
import { projectColor, projectFor } from './project.mjs'
import { withAppServer } from './app-server.mjs'
import { erkenneDienste, hatDevSkript } from '../../hooks/colors.ts'
import plugin from '../plugin/plugin.json' with { type: 'json' }

const server = new McpServer({ name: 'projektfarben', version: plugin.version })
const uri = 'ui://projektfarben/panel-' + plugin.version + '.html'
registerAppResource(server, 'Projektfarben', uri, {}, async () => ({
  contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: await readFile(join(dirname(process.argv[1]), 'panel.html'), 'utf8') }],
}))

async function workspaceRoot() {
  if (!server.server.getClientCapabilities()?.roots) return null
  try {
    const { roots } = await server.server.listRoots({}, { timeout: 2000 })
    if (roots.length === 1 && roots[0].uri.startsWith('file:')) return fileURLToPath(roots[0].uri)
  } catch { /* A host may decline to share the project's path. */ }
  return null
}

async function projectServices(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const files = entries.filter(entry => entry.isFile()).map(entry => entry.name)
  const { hasCompose, hasDevConfig, hasPackage } = erkenneDienste(files)
  const hasDev = hasDevConfig ||
    (hasPackage && hatDevSkript(await readFile(join(directory, 'package.json'), 'utf8').catch(() => ''))) ||
    await stat(join(directory, '.claude', 'launch.json')).then(info => info.isFile(), () => false)
  return { stack: hasCompose, dev: hasDev }
}

registerAppTool(server, 'projektfarben_panel', {
  title: 'Projektfarben',
  description: 'Öffnet das Projektfarben-Panel in diesem Chat. Beim Aufruf aus einem Projekt dessen absoluten Arbeitsordner mitgeben.',
  inputSchema: { arbeitsordner: z.string().optional().describe('Absoluter Arbeitsordner dieses Chats') },
  _meta: { ui: { resourceUri: uri }, 'openai/ui': { entrypoints: [{ type: 'thread' }] } },
}, async ({ arbeitsordner }, extra) => {
  // Codex supplies threadId even when the side-panel entrypoint opens with {}.
  const threadId = extra._meta?.threadId
  let directory
  if (typeof threadId === 'string' && threadId) {
    try {
      const { thread } = await withAppServer(call => call('thread/read', { threadId }))
      directory = thread.cwd
    } catch { /* New unsaved chats may not yet be readable by another client. */ }
  }
  directory ??= arbeitsordner ?? await workspaceRoot()
  const project = projectFor(directory)
  const color = project ? projectColor(project) : null
  const services = project ? await projectServices(directory) : { stack: false, dev: false }
  return {
    content: [{ type: 'text', text: project ? color.mark + ' ' + project.name : 'Projektfarben für diesen Chat' }],
    structuredContent: { project: project?.name ?? null, color, services },
  }
})
server.connect(new StdioServerTransport()).catch(error => { console.error(error.message); process.exitCode = 1 })
