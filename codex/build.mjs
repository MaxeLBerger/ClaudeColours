import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const output = join(root, 'dist', 'projektfarben')
await mkdir(output, { recursive: true })
await cp(join(root, 'plugin'), output, { recursive: true })
await cp(join(root, '..', 'LICENSE'), join(output, 'LICENSE'))
// The Windows desktop runtime also reads the Codex compatibility manifest.
const { extensions, ...identity } = JSON.parse(await readFile(join(output, 'plugin.json'), 'utf8'))
await mkdir(join(output, '.codex-plugin'), { recursive: true })
await writeFile(join(output, '.codex-plugin', 'plugin.json'), JSON.stringify({
  ...identity, ...extensions['com.openai'], mcpServers: './mcp.json',
}, null, 2))
await build({
  absWorkingDir: root, entryPoints: ['src/server.mjs', 'src/title-hook.mjs'],
  platform: 'node', format: 'cjs', target: 'node22', bundle: true,
  outdir: output, outExtension: { '.js': '.cjs' },
})
const panel = await build({
  absWorkingDir: root, entryPoints: ['src/panel.mjs'], platform: 'browser',
  target: 'es2022', bundle: true, minify: true, write: false,
})
const template = await readFile(join(root, 'src/panel.html'), 'utf8')
const script = panel.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
await writeFile(join(output, 'panel.html'), template.replace('<!-- script -->', () => '<script>' + script + '</script>'))
