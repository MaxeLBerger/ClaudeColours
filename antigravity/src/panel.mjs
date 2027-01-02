import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps'
import {
  ANTIGRAVITY_PROMPTS,
  archiveReason,
  devHint,
  devIcon,
  devPrompt,
  fablePrompt,
  ICON_SVG,
  meinungPrompt,
  raised,
  REPAIR_MENU_SVG,
  repairRepoPrompt,
  repairUiPrompt,
  reviewPrompt,
  stackPrompt,
  upgradePrompt,
} from '../../hooks/colors.ts'
import plugin from '../plugin/plugin.json' with { type: 'json' }

const app = new App({ name: 'Projektfarben', version: plugin.version }, {})

const swatchEl = document.querySelector('#swatch')
const projectBtn = document.querySelector('#project-btn')
const actionsContainer = document.querySelector('#actions')
const rightContainer = document.querySelector('#right-actions')
const countsContainer = document.querySelector('#counts')
const prsBtn = document.querySelector('#prs-btn')
const prsNum = document.querySelector('#prs-num')
const prsNew = document.querySelector('#prs-new')
const issuesBtn = document.querySelector('#issues-btn')
const issuesNum = document.querySelector('#issues-num')
const issuesNew = document.querySelector('#issues-new')
const repairsContainer = document.querySelector('#repairs')
const ciRow = document.querySelector('#ci-row')
const pickerPanel = document.querySelector('#picker-panel')
const pickerTitle = document.querySelector('#picker-title')
const pickerSwatches = document.querySelector('#picker-swatches')
const modeButtons = document.querySelector('#mode-buttons')
const standardBtn = document.querySelector('#standard-btn')
const recolorAllBtn = document.querySelector('#recolor-all-btn')
const pickerCloseBtn = document.querySelector('#picker-close-btn')
const overviewPanel = document.querySelector('#overview-panel')
const ovModeLabel = document.querySelector('#ov-mode-label')
const ovToggleViewBtn = document.querySelector('#ov-toggle-view')
const ovRefreshBtn = document.querySelector('#ov-refresh')
const ovCloseBtn = document.querySelector('#ov-close')
const ovChips = document.querySelector('#ov-chips')
const ovContent = document.querySelector('#ov-content')
const ovNotes = document.querySelector('#ov-notes')
const hintEl = document.querySelector('#hint')
const statusEl = document.querySelector('#status')

const actionDefs = [
  { key: 'fable', label: 'Tiefenprüfung', hint: 'Eine wichtige Frage, Entscheidung oder Änderung unabhängig und gründlich prüfen lassen.', prompt: fablePrompt },
  { key: 'meinung', label: 'Zweitmeinung', hint: 'Eine unabhängige Einschätzung zur aktuellen Frage oder zum Plan einholen.', prompt: meinungPrompt },
  { key: 'review', label: 'Review + PR', hint: 'Änderungen prüfen, Befunde beheben, committen und einen Pull Request öffnen.', prompt: reviewPrompt },
  { key: 'stack', label: 'Docker-Stack neu bauen', hint: 'Den Compose-Stack dieses Ordners neu bauen, starten und prüfen.', prompt: stackPrompt },
  { key: 'dev', label: 'Dev-Server', hint: 'Einen laufenden Server dieses Ordners öffnen oder starten.', prompt: null },
]

const repairDefs = [
  { key: 'repair-ui', label: 'UI auf Studio-Niveau', hint: 'Oberfläche im eigenen Worktree prüfen und ein Playbook mit Mockups erstellen.', prompt: repairUiPrompt, newConv: true },
  { key: 'repair-repo', label: 'Repo wieder gesund machen', hint: 'Repository im eigenen Worktree prüfen und einen Maßnahmenplan erstellen.', prompt: repairRepoPrompt, newConv: true },
  { key: 'upgrade', label: 'KI-Upgrade', hint: 'Werkzeuge, Repository und UI prüfen und das Upgrade planen.', prompt: upgradePrompt, newConv: true },
]

let state = {
  connected: false,
  canMessage: false,
  canServerTools: false,
  received: false,
  sending: false,
  cwd: null,
  project: null,
  color: null,
  satz: { id: 'bunt', label: 'bunt', isCalm: false },
  sets: [],
  services: { stack: false, dev: false },
  details: null,
  overview: null,
  ovView: 'status',
  ovFolded: new Set(['laeuft']),
}

const promptButtons = new Map()
let devBadgeEl = null
let devBtnEl = null
let wrenchBtn = null
let overviewBtn = null
let settingsBtn = null

function wireHint(button, getHint) {
  const show = () => { hintEl.textContent = getHint() }
  const hide = () => {
    if (!button.matches(':hover, :focus-visible') && hintEl.textContent === getHint()) {
      hintEl.textContent = ''
    }
  }
  button.addEventListener('pointerenter', show)
  button.addEventListener('pointerleave', hide)
  button.addEventListener('focus', show)
  button.addEventListener('blur', hide)
}

function makeIconButton(container, label, hint, icon, withLabel = false) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.setAttribute('aria-label', label)
  const computeTitle = () => (typeof hint === 'function' ? hint() : `${label}: ${hint}`)
  btn.title = computeTitle()
  wireHint(btn, () => {
    const t = computeTitle()
    btn.title = t
    return t
  })
  btn.innerHTML = icon.source
  btn.firstElementChild?.setAttribute('aria-hidden', 'true')
  if (withLabel) btn.append(document.createTextNode(label))
  container.append(btn)
  return btn
}

function updateDisabledStates() {
  const canPrompt = state.connected && state.canMessage && state.received && !state.sending
  for (const [key, btn] of promptButtons.entries()) {
    if (key === 'dev' && state.details?.dev?.lage === 'hier') {
      btn.disabled = !state.connected || state.sending
    } else {
      btn.disabled = !canPrompt
    }
  }
  if (wrenchBtn) wrenchBtn.disabled = !state.received
  if (overviewBtn) overviewBtn.disabled = !state.connected || !state.canServerTools
  if (settingsBtn) settingsBtn.disabled = !state.connected || !state.canServerTools
}

async function openUrlViaServer(url, markSeenArt) {
  if (!url) return
  if (state.canServerTools) {
    try {
      const res = await app.callServerTool({
        name: 'app_oeffne_link',
        arguments: { cwd: state.cwd ?? undefined, url, markSeenArt },
      })
      if (res?.structuredContent?.details) {
        state.details = res.structuredContent.details
        renderDetails()
      }
      if (res?.structuredContent?.opened) return
    } catch {}
  }
  try { await app.openLink({ url }) } catch {}
}

async function handlePromptClick(action, event) {
  if (state.sending || event.detail > 1) return
  if (action.key === 'dev') {
    const dev = state.details?.dev
    if (dev?.lage === 'hier' && dev.ports?.[0]) {
      statusEl.textContent = `Öffne localhost:${dev.ports[0]} …`
      await openUrlViaServer(`http://localhost:${dev.ports[0]}`)
      statusEl.textContent = `localhost:${dev.ports[0]} geöffnet.`
      return
    }
  }
  if (!state.canMessage || !state.received) return
  state.sending = true
  updateDisabledStates()
  setRepairsOpen(false)
  statusEl.textContent = `${action.label} wird angefordert …`
  try {
    const projName = state.project || 'diesem Projekt'
    let text
    if (action.key === 'dev') {
      const dev = state.details?.dev
      const woanders = dev?.lage === 'anderswo' && dev.ports?.[0]
        ? { port: dev.ports[0], ordner: dev.ordner ?? null }
        : null
      text = devPrompt(projName, woanders, ANTIGRAVITY_PROMPTS)
    } else {
      text = action.prompt(projName, ANTIGRAVITY_PROMPTS)
    }

    if (action.newConv) {
      // Antigravity supports starting a background conversation in the same project cleanly via _meta on params!
      const res = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text }],
        _meta: { 'com.google.antigravity/message': { target: 'new' } },
      })
      if (res?.isError) {
        // Fallback to current conversation if host surface declines target:new
        const fallback = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
        if (fallback?.isError) throw new Error('Antigravity hat die Nachricht abgelehnt.')
        statusEl.textContent = `${action.label} wurde in diesem Chat angefordert.`
      } else {
        statusEl.textContent = `${action.label} wurde als neue Hintergrund-Session gestartet.`
      }
    } else {
      const res = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
      if (res?.isError) throw new Error('Antigravity hat die Nachricht abgelehnt.')
      statusEl.textContent = `${action.label} wurde in diesem Chat angefordert.`
    }
    await new Promise(resolve => setTimeout(resolve, 650))
  } catch (err) {
    statusEl.textContent = `Senden fehlgeschlagen. ${err.message}`
  } finally {
    state.sending = false
    updateDisabledStates()
  }
}

// Build left action buttons
for (const action of actionDefs) {
  const initialIcon = action.key === 'dev' ? devIcon('aus') : ICON_SVG[action.key]
  const hintGetter = action.key === 'dev'
    ? () => `Dev-Server: ${devHint(state.details?.dev ?? null).replace(' (Haiku)', '')}`
    : action.hint
  const btn = makeIconButton(actionsContainer, action.label, hintGetter, initialIcon, false)
  if (action.key === 'dev') {
    devBtnEl = btn
    devBadgeEl = document.createElement('span')
    devBadgeEl.className = 'badge ok'
    btn.append(devBadgeEl)
  }
  btn.addEventListener('click', event => handlePromptClick(action, event))
  promptButtons.set(action.key, btn)
}

for (const key of ['stack', 'dev']) promptButtons.get(key).hidden = true

wrenchBtn = makeIconButton(
  actionsContainer,
  'Reparieren',
  'UI, Repo oder KI-Upgrade auswählen.',
  ICON_SVG.repair,
  false,
)
wrenchBtn.setAttribute('aria-controls', 'repairs')

for (const rep of repairDefs) {
  const btn = makeIconButton(repairsContainer, rep.label, rep.hint, REPAIR_MENU_SVG[rep.key], true)
  btn.addEventListener('click', event => handlePromptClick(rep, event))
  promptButtons.set(rep.key, btn)
}

overviewBtn = makeIconButton(
  rightContainer,
  'Übersicht',
  'Stand aller offenen Sessions anzeigen',
  ICON_SVG.uebersicht,
  false,
)

settingsBtn = makeIconButton(
  rightContainer,
  'Einstellungen',
  'Farbe wählen, Schlafmodus umschalten, alle Chats einfärben',
  ICON_SVG.einstellungen,
  false,
)

function setRepairsOpen(open) {
  repairsContainer.hidden = !open
  wrenchBtn.setAttribute('aria-expanded', String(open))
  const svgWrap = wrenchBtn.querySelector('svg')
  const icon = open ? REPAIR_MENU_SVG.schliessen : ICON_SVG.repair
  if (svgWrap) {
    const temp = document.createElement('div')
    temp.innerHTML = icon.source
    temp.firstElementChild?.setAttribute('aria-hidden', 'true')
    svgWrap.replaceWith(temp.firstElementChild)
  }
  if (open) {
    pickerPanel.hidden = true
    settingsBtn.classList.remove('active')
  }
}
setRepairsOpen(false)

wrenchBtn.addEventListener('click', () => setRepairsOpen(repairsContainer.hidden))

overviewBtn.addEventListener('click', () => {
  const opening = overviewPanel.hidden
  overviewPanel.hidden = !opening
  overviewBtn.classList.toggle('active', opening)
  if (opening) {
    pickerPanel.hidden = true
    settingsBtn.classList.remove('active')
    setRepairsOpen(false)
    void loadOverview(false)
  }
})

settingsBtn.addEventListener('click', () => {
  const opening = pickerPanel.hidden
  pickerPanel.hidden = !opening
  settingsBtn.classList.toggle('active', opening)
  if (opening) {
    overviewPanel.hidden = true
    overviewBtn.classList.remove('active')
    setRepairsOpen(false)
    renderPicker()
  }
})

pickerCloseBtn.addEventListener('click', () => {
  pickerPanel.hidden = true
  settingsBtn.classList.remove('active')
})

ovCloseBtn.addEventListener('click', () => {
  overviewPanel.hidden = true
  overviewBtn.classList.remove('active')
})

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!repairsContainer.hidden) {
      setRepairsOpen(false)
      wrenchBtn.focus()
    } else if (!pickerPanel.hidden) {
      pickerPanel.hidden = true
      settingsBtn.classList.remove('active')
      settingsBtn.focus()
    } else if (!overviewPanel.hidden) {
      overviewPanel.hidden = true
      overviewBtn.classList.remove('active')
      overviewBtn.focus()
    }
  }
})

projectBtn.addEventListener('click', () => {
  const url = state.details?.repoUrl
  if (url) void openUrlViaServer(url)
})

prsBtn.addEventListener('click', () => {
  const repoUrl = state.details?.repoUrl
  if (repoUrl) void openUrlViaServer(`${repoUrl}/pulls`, 'pr')
})

issuesBtn.addEventListener('click', () => {
  const repoUrl = state.details?.repoUrl
  if (repoUrl) void openUrlViaServer(`${repoUrl}/issues`, 'issue')
})

standardBtn.addEventListener('click', async () => {
  if (!state.canServerTools) return
  statusEl.textContent = 'Wähle nächste freie Farbe …'
  try {
    const res = await app.callServerTool({
      name: 'app_setze_farbe',
      arguments: { cwd: state.cwd ?? undefined, farbe: null },
    })
    applySnapshot(res?.structuredContent)
    if (res?.structuredContent?.message) statusEl.textContent = res.structuredContent.message
  } catch (err) {
    statusEl.textContent = `Fehler: ${err.message}`
  }
})

recolorAllBtn.addEventListener('click', async () => {
  if (!state.canServerTools) return
  statusEl.textContent = 'Färbe alle offenen Chats ein …'
  try {
    const res = await app.callServerTool({ name: 'app_faerbe_alle', arguments: {} })
    const r = res?.structuredContent
    statusEl.textContent = r
      ? `${r.changed} Chat(s) neu gefärbt (${r.alreadyColored} unverändert, ${r.verified} verifiziert).`
      : 'Alle Chats eingefärbt.'
  } catch (err) {
    statusEl.textContent = `Fehler: ${err.message}`
  }
})

function renderPicker() {
  pickerTitle.textContent = state.project ? `Farbe für ${state.project}:` : 'Farben im aktiven Modus:'
  pickerSwatches.innerHTML = ''
  const activeSet = state.sets.find(s => s.isActive) ?? state.sets[0]
  if (activeSet) {
    for (const f of activeSet.farben) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'swatch-btn' + (state.color?.mark === f.mark ? ' selected' : '')
      btn.title = f.name
      btn.setAttribute('aria-label', `Farbe ${f.name}`)
      btn.textContent = f.mark
      if (activeSet.isCalm) btn.style.color = f.hex
      btn.disabled = !state.project || !state.canServerTools
      btn.addEventListener('click', async () => {
        statusEl.textContent = `Setze Farbe ${f.name} …`
        try {
          const res = await app.callServerTool({
            name: 'app_setze_farbe',
            arguments: { cwd: state.cwd ?? undefined, farbe: f.name },
          })
          applySnapshot(res?.structuredContent)
          pickerPanel.hidden = true
          settingsBtn.classList.remove('active')
          if (res?.structuredContent?.message) statusEl.textContent = res.structuredContent.message
        } catch (err) {
          statusEl.textContent = `Fehler: ${err.message}`
        }
      })
      pickerSwatches.append(btn)
    }
  }

  modeButtons.innerHTML = ''
  for (const s of state.sets) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'mini-btn' + (s.isActive ? ' active' : ' muted')
    btn.style.fontWeight = s.isActive ? '700' : '400'
    btn.textContent = s.modusLabel
    btn.addEventListener('click', async () => {
      if (s.isActive || !state.canServerTools) return
      statusEl.textContent = `Wechsle zu ${s.label} …`
      try {
        const res = await app.callServerTool({
          name: 'app_setze_farbe',
          arguments: { cwd: state.cwd ?? undefined, modus: s.id },
        })
        applySnapshot(res?.structuredContent)
        renderPicker()
        if (res?.structuredContent?.message) statusEl.textContent = res.structuredContent.message
      } catch (err) {
        statusEl.textContent = `Fehler: ${err.message}`
      }
    })
    modeButtons.append(btn)
  }
}

function renderDetails() {
  const d = state.details
  const dev = d?.dev ?? null
  const devLage = dev?.lage ?? 'aus'
  const showsDev = Boolean(state.services?.dev || devLage !== 'aus')
  promptButtons.get('dev').hidden = !showsDev

  // Update Dev icon + port badge
  if (devBtnEl) {
    const oldSvg = devBtnEl.querySelector('svg')
    const nextSvg = devIcon(devLage)
    if (oldSvg) {
      const wrap = document.createElement('div')
      wrap.innerHTML = nextSvg.source
      wrap.firstElementChild?.setAttribute('aria-hidden', 'true')
      oldSvg.replaceWith(wrap.firstElementChild)
    }
    devBadgeEl.textContent = devLage === 'hier' && dev?.ports?.[0] ? String(dev.ports[0]) : ''
  }

  if (!d) {
    prsNum.textContent = '?'
    prsNum.className = 'count-num unknown'
    prsNew.textContent = ''
    issuesNum.textContent = '?'
    issuesNum.className = 'count-num unknown'
    issuesNew.textContent = ''
    ciRow.hidden = true
    updateDisabledStates()
    return
  }

  projectBtn.disabled = !d.repoUrl
  projectBtn.title = d.repoUrl ? `Repository öffnen: ${d.repoUrl}` : (state.project || 'Projektfarben')

  prsNum.textContent = d.openPrsLabel
  prsNum.className = 'count-num' + (d.openPrs === null ? ' unknown' : '')
  prsNew.textContent = d.newPrsSup || ''
  prsBtn.disabled = !d.repoUrl
  if (d.prsNote) prsBtn.title = d.prsNote

  issuesNum.textContent = d.openIssuesLabel
  issuesNum.className = 'count-num' + (d.openIssues === null ? ' unknown' : '')
  issuesNew.textContent = d.newIssuesSup || ''
  issuesBtn.disabled = !d.repoUrl
  if (d.issuesNote) issuesBtn.title = d.issuesNote

  // CI row
  ciRow.innerHTML = ''
  if (d.ci) {
    ciRow.hidden = false
    const ciBtn = document.createElement('button')
    ciBtn.type = 'button'
    ciBtn.className = 'ci-label'
    ciBtn.textContent = 'CI'
    ciBtn.disabled = !d.ci.url
    if (d.ci.url) {
      ciBtn.title = `CI-Checks öffnen: ${d.ci.url}`
      ciBtn.addEventListener('click', () => void openUrlViaServer(d.ci.url))
    }
    ciRow.append(ciBtn)
    // The short reading in the row, everything in full on hover, as in the Claude band.
    const stand = document.createElement('span')
    stand.className = `ci-part ci-${d.ci.stand.ton}`
    stand.textContent = d.ci.stand.text
    stand.title = d.ci.text
    ciRow.append(stand)
  } else {
    ciRow.hidden = true
  }
  updateDisabledStates()
}

function applySnapshot(snap) {
  if (!snap) return
  state.received = true
  state.cwd = snap.cwd ?? state.cwd
  state.project = snap.project ?? null
  state.color = snap.color ?? null
  state.satz = snap.satz ?? state.satz
  state.sets = snap.sets ?? state.sets
  state.services = snap.services ?? { stack: false, dev: false }
  if (snap.details !== undefined && snap.details !== null) {
    state.details = snap.details
  }

  projectBtn.textContent = state.project || 'Projektfarben'
  const hex = state.color?.hex
  const validHex = /^#[0-9a-f]{6}$/i.test(hex) ? hex : 'GrayText'
  document.body.style.setProperty('--project-color', validHex)

  const isCalm = Boolean(state.satz?.isCalm)
  swatchEl.classList.toggle('calm', isCalm)
  projectBtn.classList.toggle('calm', isCalm)
  swatchEl.textContent = isCalm && state.color?.mark ? state.color.mark : ''

  countsContainer.hidden = !state.project
  promptButtons.get('stack').hidden = !state.services?.stack
  renderDetails()
  updateDisabledStates()
}

async function refreshLiveDetails() {
  if (!state.canServerTools || !state.project) return
  try {
    const res = await app.callServerTool({
      name: 'app_lade_details',
      arguments: { cwd: state.cwd ?? undefined },
    })
    applySnapshot(res?.structuredContent)
  } catch {}
}

async function loadOverview(force = false) {
  if (!state.canServerTools) return
  ovRefreshBtn.textContent = 'lädt …'
  try {
    const res = await app.callServerTool({ name: 'app_lade_uebersicht', arguments: { force } })
    state.overview = res?.structuredContent ?? null
    renderOverview()
  } catch (err) {
    ovContent.textContent = `Übersicht konnte nicht geladen werden: ${err.message}`
  } finally {
    ovRefreshBtn.textContent = '↻ aktualisieren'
  }
}

ovToggleViewBtn.addEventListener('click', () => {
  state.ovView = state.ovView === 'status' ? 'projekt' : 'status'
  ovModeLabel.textContent = state.ovView === 'status' ? 'Nach Status' : 'Nach Projekt'
  ovToggleViewBtn.textContent = state.ovView === 'status' ? 'nach Projekt' : 'nach Status'
  renderOverview()
})

ovRefreshBtn.addEventListener('click', () => void loadOverview(true))

function renderOverviewRow(zeile, withProject, colorByProject, isCalm) {
  const row = document.createElement('div')
  const bereich = zeile.bereichId || ''
  row.className = `ov-row ${bereich}`

  const body = document.createElement('div')
  body.className = 'ov-body'

  const top = document.createElement('div')
  top.className = 'ov-top'

  const titleWrap = document.createElement('div')
  titleWrap.className = 'ov-title-wrap'

  const sign = document.createElement('span')
  sign.textContent = zeile.status.mark
  titleWrap.append(sign)

  if (withProject && zeile.project) {
    const col = colorByProject?.[zeile.project.toLowerCase()]
    const dot = document.createElement('span')
    if (isCalm && col) {
      dot.textContent = col.mark
      dot.style.color = col.hex
    } else if (col) {
      dot.style.width = '10px'
      dot.style.height = '10px'
      dot.style.borderRadius = '2px'
      dot.style.background = col.hex
      dot.style.display = 'inline-block'
    }
    titleWrap.append(dot)
  }

  const title = document.createElement('span')
  title.className = 'ov-title'
  title.textContent = zeile.title
  title.title = zeile.title
  titleWrap.append(title)

  if (zeile.isSelf) {
    const selfBadge = document.createElement('span')
    selfBadge.className = 'muted'
    selfBadge.style.fontSize = '0.8rem'
    selfBadge.textContent = '(dieser Chat)'
    titleWrap.append(selfBadge)
  } else if (withProject && zeile.project) {
    const projSpan = document.createElement('span')
    projSpan.className = 'muted'
    projSpan.style.fontSize = '0.8rem'
    projSpan.textContent = zeile.project
    titleWrap.append(projSpan)
  }

  top.append(titleWrap)

  const btns = document.createElement('div')
  btns.style.display = 'flex'
  btns.style.gap = '4px'
  const reason = archiveReason(zeile)
  if (reason) {
    const archBtn = document.createElement('button')
    archBtn.type = 'button'
    archBtn.className = 'mini-btn muted'
    archBtn.textContent = 'archivieren'
    archBtn.title = `Archivieren (${reason})`
    archBtn.addEventListener('click', async () => {
      archBtn.disabled = true
      try {
        const res = await app.callServerTool({
          name: 'app_archiviere_session',
          arguments: { conversationId: zeile.sessionId },
        })
        state.overview = res?.structuredContent ?? state.overview
        renderOverview()
        statusEl.textContent = `„${zeile.title}“ archiviert.`
      } catch (err) {
        archBtn.disabled = false
        statusEl.textContent = `Archivieren fehlgeschlagen: ${err.message}`
      }
    })
    btns.append(archBtn)
  }
  top.append(btns)
  body.append(top)

  const sub = document.createElement('div')
  sub.className = 'ov-sub muted'
  sub.textContent = zeile.status.label + (zeile.alter ? ` · ${zeile.alter}` : '')
  body.append(sub)

  row.append(body)
  return row
}

function renderOverview() {
  const ov = state.overview
  ovChips.innerHTML = ''
  ovContent.innerHTML = ''
  ovNotes.textContent = ''
  if (!ov) return

  const z = ov.zaehler
  const addChip = (text, cls = '') => {
    const s = document.createElement('span')
    if (cls) s.className = cls
    s.textContent = text
    ovChips.append(s)
  }
  addChip(`${z.sessions} ${z.sessions === 1 ? 'Session' : 'Sessions'}`)
  if (z.dringend > 0) addChip(`⚠ ${z.dringend} dringend`, 'chip-err')
  if (z.dudran > 0) addChip(`💬 ${z.dudran} warten auf dich`, 'chip-warn')
  if (z.pr > 0) addChip(`${z.pr} mit offenem PR`, 'muted')
  if (z.ruht > 0) addChip(`${z.ruht} ruhen`, 'muted')

  if (z.sessions === 0) {
    const empty = document.createElement('p')
    empty.className = 'muted'
    empty.textContent = 'Keine offenen Sessions gefunden.'
    ovContent.append(empty)
    return
  }

  const isCalm = Boolean(ov.satz?.isCalm)
  if (state.ovView === 'status') {
    for (const bereich of ov.bereiche ?? []) {
      const sec = document.createElement('div')
      sec.className = 'ov-section'
      const folded = state.ovFolded.has(bereich.id)
      const head = document.createElement('button')
      head.type = 'button'
      head.className = 'ov-heading'
      const titelText = bereich.id === 'dudran' ? 'Du bist dran: Agent wartet' : bereich.titel
      head.textContent = `${folded ? '▸' : '▾'} ${bereich.zeichen} ${titelText} (${bereich.zeilen.length})`
      head.addEventListener('click', () => {
        if (state.ovFolded.has(bereich.id)) state.ovFolded.delete(bereich.id)
        else state.ovFolded.add(bereich.id)
        renderOverview()
      })
      sec.append(head)
      if (!folded) {
        for (const zeile of bereich.zeilen) {
          sec.append(renderOverviewRow({ ...zeile, bereichId: bereich.id }, true, ov.colorByProject, isCalm))
        }
      }
      ovContent.append(sec)
    }
  } else {
    for (const gruppe of ov.uebersicht?.gruppen ?? []) {
      const sec = document.createElement('div')
      sec.className = 'ov-section'
      const foldId = `projekt-${gruppe.project ?? ''}`
      const folded = state.ovFolded.has(foldId)
      const head = document.createElement('button')
      head.type = 'button'
      head.className = 'ov-heading'
      const label = gruppe.project ? `${gruppe.mark ?? ''} ${gruppe.project}`.trim() : 'Ohne Projekt'
      head.textContent = `${folded ? '▸' : '▾'} ${label} (${gruppe.zeilen.length})`
      head.addEventListener('click', () => {
        if (state.ovFolded.has(foldId)) state.ovFolded.delete(foldId)
        else state.ovFolded.add(foldId)
        renderOverview()
      })
      sec.append(head)
      if (!folded) {
        for (const zeile of gruppe.zeilen) {
          sec.append(renderOverviewRow({ ...zeile, project: gruppe.project }, false, ov.colorByProject, isCalm))
        }
      }
      ovContent.append(sec)
    }
  }

  if (ov.uebersicht?.hinweise?.length) {
    ovNotes.textContent = ov.uebersicht.hinweise.join(' · ')
  }
}

app.ontoolresult = ({ structuredContent }) => {
  applySnapshot(structuredContent)
  if (structuredContent?.initialTab === 'uebersicht') {
    overviewPanel.hidden = false
    overviewBtn.classList.add('active')
    void loadOverview(false)
  }
  void refreshLiveDetails()
}

app.onhostcontextchanged = ctx => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
}

app.connect().then(() => {
  const ctx = app.getHostContext()
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)

  const caps = app.getHostCapabilities()
  state.connected = true
  state.canMessage = Boolean(caps?.message)
  state.canServerTools = Boolean(caps?.serverTools ?? true)
  if (!state.canMessage) {
    // Global view has no conversation; auto-open session overview where global view shines!
    statusEl.textContent = 'Globale Ansicht ohne aktiven Chat: Session-Übersicht und Farbwahl sind aktiv.'
    overviewPanel.hidden = false
    overviewBtn.classList.add('active')
    void loadOverview(false)
  }
  updateDisabledStates()
  if (state.received) void refreshLiveDetails()
}).catch(() => {
  statusEl.textContent = 'Das Panel konnte keine Verbindung zu Antigravity herstellen.'
})
