import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = dirname(fileURLToPath(import.meta.url))
const output = join(root, 'dist', 'projektfarben')

await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })
await cp(join(root, 'plugin'), output, { recursive: true })
await cp(join(root, '..', 'LICENSE'), join(output, 'LICENSE'))

await build({
  absWorkingDir: root,
  entryPoints: ['src/server.mjs', 'src/title-hook.mjs'],
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  bundle: true,
  external: ['node:sqlite'],
  outdir: output,
  outExtension: { '.js': '.cjs' },
})

const panel = await build({
  absWorkingDir: root,
  entryPoints: ['src/panel.mjs'],
  platform: 'browser',
  target: 'es2022',
  bundle: true,
  minify: true,
  write: false,
})

const template = await readFile(join(root, 'src/panel.html'), 'utf8')
const script = panel.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
await writeFile(
  join(output, 'panel.html'),
  template.replace('<!-- script -->', () => '<script>' + script + '</script>'),
)

if (process.argv.includes('--install')) {
  const configDir = process.env.GEMINI_CONFIG_DIR || join(homedir(), '.gemini', 'config')
  const installTarget = join(configDir, 'plugins', 'projektfarben')
  await mkdir(installTarget, { recursive: true })
  await cp(output, installTarget, { recursive: true, force: true })
  console.log('Installiert nach:', installTarget)
}
