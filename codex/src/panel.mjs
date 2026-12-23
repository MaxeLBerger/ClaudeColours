import { App } from '@modelcontextprotocol/ext-apps'
import {
  CODEX_PROMPTS, ICON_SVG, REPAIR_MENU_SVG, devIcon, devPrompt, fablePrompt, meinungPrompt,
  repairRepoPrompt, repairUiPrompt, reviewPrompt, stackPrompt, upgradePrompt,
} from '../../hooks/colors.ts'
import plugin from '../plugin/plugin.json' with { type: 'json' }

const app = new App({ name: 'Projektfarben', version: plugin.version }, {})
const band = document.querySelector('#actions')
const repairs = document.querySelector('#repairs')
const status = document.querySelector('#status')
const hintText = document.querySelector('#hint')
const heading = document.querySelector('#project')
const actions = [
  { key: 'fable', label: 'Tiefenprüfung', hint: 'Eine wichtige Frage, Entscheidung oder Änderung unabhängig und gründlich prüfen lassen.', prompt: fablePrompt },
  { key: 'meinung', label: 'Zweitmeinung', hint: 'Eine unabhängige Einschätzung zur aktuellen Frage oder zum Plan einholen.', prompt: meinungPrompt },
  { key: 'review', label: 'Review + PR', hint: 'Änderungen prüfen, Befunde beheben, committen und einen Pull Request öffnen.', prompt: reviewPrompt },
  { key: 'stack', label: 'Docker-Stack neu bauen', hint: 'Den Compose-Stack dieses Ordners neu bauen, starten und prüfen.', prompt: stackPrompt },
  { key: 'dev', label: 'Dev-Server', hint: 'Einen laufenden Server dieses Ordners finden oder starten und seine Adresse ausgeben.', prompt: project => devPrompt(project, null, CODEX_PROMPTS) },
]
const repairActions = [
  { key: 'repair-ui', label: 'UI auf Studio-Niveau', hint: 'Die Oberfläche in einem eigenen Worktree prüfen und einen Plan mit Mockups erstellen.', prompt: repairUiPrompt },
  { key: 'repair-repo', label: 'Repo wieder gesund machen', hint: 'Das Repository in einem eigenen Worktree prüfen und einen Maßnahmenplan erstellen.', prompt: repairRepoPrompt },
  { key: 'upgrade', label: 'KI-Upgrade', hint: 'Werkzeuge, Repository und UI prüfen und das Upgrade planen.', prompt: upgradePrompt },
]

let project = null
let ready = false
let received = false
let sending = false
const buttons = new Map()

function iconButton(container, label, hint, icon) {
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('aria-label', label)
  button.title = label + ': ' + hint
  const showHint = () => { hintText.textContent = button.title }
  const clearHint = () => {
    if (!button.matches(':hover, :focus-visible') && hintText.textContent === button.title) hintText.textContent = ''
  }
  button.addEventListener('pointerenter', showHint)
  button.addEventListener('pointerleave', clearHint)
  button.addEventListener('focus', showHint)
  button.addEventListener('blur', clearHint)
  button.innerHTML = icon.source
  button.firstElementChild.setAttribute('aria-hidden', 'true')
  if (container === repairs) button.append(document.createTextNode(label))
  container.append(button)
  return button
}

function updateButtons() {
  for (const button of buttons.values()) button.disabled = !ready || !received || sending
}

async function sendAction(action, event) {
  if (!ready || !received || sending || event.detail > 1) return
  sending = true
  updateButtons()
  status.textContent = action.label + ' wird angefordert …'
  try {
    const text = action.prompt(project || 'diesem Projekt', CODEX_PROMPTS)
    const response = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
    if (response.isError) throw new Error('Codex hat die Nachricht abgelehnt.')
    status.textContent = action.label + ' wurde in diesem Chat angefordert.'
    // An acknowledgement can arrive between the two clicks of a double tap.
    await new Promise(resolve => setTimeout(resolve, 650))
  } catch (error) {
    status.textContent = 'Senden fehlgeschlagen. ' + error.message
  } finally {
    sending = false
    updateButtons()
  }
}

function addAction(container, action, icon) {
  const button = iconButton(container, action.label, action.hint, icon)
  button.addEventListener('click', event => sendAction(action, event))
  buttons.set(action.key, button)
}
for (const action of actions) addAction(band, action, action.key === 'dev' ? devIcon('aus') : ICON_SVG[action.key])
for (const action of repairActions) addAction(repairs, action, REPAIR_MENU_SVG[action.key])
for (const key of ['stack', 'dev']) buttons.get(key).hidden = true
updateButtons()

const wrench = iconButton(band, 'Reparieren', 'UI, Repo oder KI-Upgrade auswählen.', ICON_SVG.repair)
wrench.setAttribute('aria-controls', repairs.id)
function setRepairs(open) {
  repairs.hidden = !open
  wrench.setAttribute('aria-expanded', String(open))
}
setRepairs(false)
wrench.addEventListener('click', () => setRepairs(repairs.hidden))
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !repairs.hidden) {
    setRepairs(false)
    wrench.focus()
  }
})

app.ontoolresult = ({ structuredContent }) => {
  received = true
  project = structuredContent?.project || null
  heading.textContent = project || 'Projektfarben'
  const hex = structuredContent?.color?.hex
  document.body.style.setProperty('--project-color', /^#[0-9a-f]{6}$/i.test(hex) ? hex : 'GrayText')
  for (const key of ['stack', 'dev']) buttons.get(key).hidden = !structuredContent?.services?.[key]
  updateButtons()
}
app.connect().then(() => {
  ready = Boolean(app.getHostCapabilities()?.message?.text)
  if (!ready) status.textContent = 'Dieser Host unterstützt keine Chatnachrichten aus dem Panel.'
  updateButtons()
}).catch(() => { status.textContent = 'Das Panel konnte keine Verbindung zu Codex herstellen.' })
