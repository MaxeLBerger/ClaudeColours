import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  brambleKandidaten,
  brambleRoot,
  brambleStart,
  CI_QUERY,
  ciAnzeige,
  ciCommitOf,
  ciKurve,
  devAnzeige,
  ghJobVorlage,
  ghLaeufe,
  ghNumbers,
  ghPrs,
  LAUSCHER_LSOF,
  LAUSCHER_WINDOWS,
  lauscherAusJson,
  lauscherAusLsof,
  lsofOrdner,
  mergePrs,
  neuesterBuild,
  ordnerAusLsof,
  PR_LIMIT,
  vorlageKey,
} from '../../hooks/colors.ts'

const execFileAsync = promisify(execFile)

async function runCmd(bin, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
      timeout: options.timeoutMs ?? 20_000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    })
    return { exitCode: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }
  } catch (err) {
    if (typeof err?.code === 'number') {
      return { exitCode: err.code, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? err.message ?? '') }
    }
    return { exitCode: -1, stdout: '', stderr: String(err?.message ?? err) }
  }
}

const firstLine = text => String(text ?? '').trim().split(/\r?\n/)[0]?.slice(0, 120) ?? ''

export async function readOpenNumbers(cwd, art) {
  const { exitCode, stdout, stderr } = await runCmd(
    'gh',
    [art, 'list', '--state', 'open', '--limit', String(PR_LIMIT + 1), '--json', 'number'],
    { cwd, timeoutMs: 15_000 },
  )
  if (exitCode !== 0) return { numbers: null, note: `gh meldet: ${firstLine(stderr)}` }
  const numbers = ghNumbers(stdout)
  return { numbers, note: numbers === null ? 'gh antwortet in einem unerwarteten Format' : null }
}

export async function readRepoUrl(cwd) {
  const { exitCode, stdout } = await runCmd('gh', ['repo', 'view', '--json', 'url', '--jq', '.url'], { cwd, timeoutMs: 12_000 })
  const url = stdout.trim()
  return exitCode === 0 && /^https:\/\/\S+$/.test(url) ? url : null
}

export async function readCurrentBranch(cwd) {
  const { exitCode, stdout } = await runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeoutMs: 4000 })
  const branch = stdout.trim()
  return exitCode === 0 && branch && branch !== 'HEAD' ? branch : null
}

export async function readRepoPrs(cwd) {
  const ghPrList = async args => {
    const { exitCode, stdout, stderr } = await runCmd('gh', ['pr', 'list', ...args], { cwd, timeoutMs: 20_000 })
    if (exitCode !== 0) return { prs: null, note: `gh meldet: ${firstLine(stderr)}` }
    const prs = ghPrs(stdout)
    return { prs, note: prs === null ? 'gh antwortet in einem unerwarteten Format' : null }
  }
  const [open, all] = await Promise.all([
    ghPrList(['--state', 'open', '--limit', '100', '--json', 'number,state,headRefName,isDraft,reviewDecision,statusCheckRollup']),
    ghPrList(['--state', 'all', '--limit', '200', '--json', 'number,state,headRefName']),
  ])
  const prs = mergePrs(open.prs, all.prs)
  return { prs, note: prs === null ? open.note : null }
}

// CI baseline cache in memory across requests in the MCP server.
const vorlagen = new Map()

async function ghApi(cwd, args) {
  const { exitCode, stdout } = await runCmd('gh', ['api', ...args], { cwd, timeoutMs: 18_000 })
  return exitCode === 0 ? stdout : null
}

async function readVorlage(cwd, job) {
  if (job.workflowId === null) return null
  const event = job.event === '' ? '' : `&event=${encodeURIComponent(job.event)}`
  const runs = ghLaeufe((await ghApi(cwd, ['--cache', '30m', `repos/{owner}/{repo}/actions/workflows/${job.workflowId}/runs?status=success${event}&per_page=5`])) ?? '')
  for (const id of runs) {
    const jobs = await ghApi(cwd, ['--cache', '24h', `repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=100`])
    const found = jobs === null ? null : ghJobVorlage(jobs, job.name)
    if (found === null) continue
    const log = await ghApi(cwd, ['--cache', '24h', `repos/{owner}/{repo}/actions/jobs/${found.jobId}/logs`])
    return { dauerSek: found.dauerSek, kurve: log === null ? null : ciKurve(log, found.schritte) }
  }
  return null
}

export async function readCiStatus(cwd) {
  const { exitCode, stdout } = await runCmd('git', ['rev-parse', '@{u}'], { cwd, timeoutMs: 5000 })
  const sha = stdout.trim()
  if (exitCode !== 0 || !/^[0-9a-f]{40}$/.test(sha)) return null
  const gql = await ghApi(cwd, ['graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `sha=${sha}`, '-f', `query=${CI_QUERY}`])
  if (gql === null) return null
  const commit = ciCommitOf(gql)
  if (!commit || !commit.hasLaeufe) return null
  const now = Date.now()
  for (const job of commit.jobs.filter(one => one.art === 'laeuft')) {
    const key = vorlageKey(job)
    const cached = vorlagen.get(key)
    if (cached && (cached.vorlage !== null || now - cached.um < 10 * 60_000)) continue
    const vorlage = await readVorlage(cwd, job).catch(() => null)
    vorlagen.set(key, { vorlage, um: Date.now() })
  }
  return ciAnzeige(commit, job => vorlagen.get(vorlageKey(job))?.vorlage ?? null, Date.now())
}

export async function readLauscher() {
  if (process.platform === 'win32') {
    const [bin, ...args] = LAUSCHER_WINDOWS
    const { exitCode, stdout } = await runCmd(bin, args, { timeoutMs: 25_000 })
    const found = exitCode === 0 ? lauscherAusJson(stdout) : null
    if (found !== null) return found
  }
  const [bin, ...args] = LAUSCHER_LSOF
  const { exitCode, stdout } = await runCmd(bin, args, { timeoutMs: 15_000 })
  if (exitCode !== 0 && stdout.trim() === '') return exitCode === 1 ? [] : null
  const sockets = lauscherAusLsof(stdout)
  if (sockets.length === 0) return []
  const [cwdBin, ...cwdArgs] = lsofOrdner([...new Set(sockets.map(s => s.pid))])
  const ordner = await runCmd(cwdBin, cwdArgs, { timeoutMs: 15_000 }).then(r => ordnerAusLsof(r.stdout), () => ({}))
  return sockets.map(s => ({ ...s, cmd: ordner[s.pid] ?? '' }))
}

export async function readDevState(cwd) {
  const lauscher = await readLauscher()
  return { lauscher, dev: lauscher === null ? null : devAnzeige(lauscher, cwd) }
}

export async function findBrambleExe() {
  const root = brambleRoot(process.env.BRAMBLE_REPO, process.env.USERPROFILE || process.env.HOME)
  if (!root) return null
  const worktrees = await readdir(join(root, '.claude', 'worktrees'), { withFileTypes: true })
    .then(entries => entries.filter(e => e.isDirectory()).map(e => e.name))
    .catch(() => [])
  const builds = await Promise.all(
    brambleKandidaten(root, worktrees).map(path =>
      stat(path).then(info => (info.isFile() ? { path, mtimeMs: info.mtimeMs } : null), () => null),
    ),
  )
  return neuesterBuild(builds.filter(b => b !== null))
}

const OPENERS = process.platform === 'win32'
  ? [['rundll32', 'url.dll,FileProtocolHandler']]
  : process.platform === 'darwin'
    ? [['open']]
    : [['xdg-open']]

export async function openExternalUrl(url) {
  if (!/^https?:\/\//i.test(String(url ?? ''))) return false
  const bramble = await findBrambleExe()
  if (bramble) {
    const { argv, env } = brambleStart(bramble, url)
    const [bin, ...args] = argv
    const { exitCode } = await runCmd(bin, args, { env, timeoutMs: 12_000 })
    if (exitCode === 0) return true
  }
  for (const [bin, ...args] of OPENERS) {
    const { exitCode } = await runCmd(bin, [...args, url], { timeoutMs: 10_000 })
    if (exitCode === 0) return true
  }
  return false
}
