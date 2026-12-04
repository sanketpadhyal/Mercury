const statusDot = document.getElementById('statusDot')
const statusText = document.getElementById('statusText')
const workspaceText = document.getElementById('workspaceText')
const serverUrlInput = document.getElementById('serverUrl')
const saveBtn = document.getElementById('saveBtn')
const refreshBtn = document.getElementById('refreshBtn')
const togglePanelBtn = document.getElementById('togglePanelBtn')
const botGrid = document.getElementById('botGrid')

const BOTS = globalThis.MERCURY_BOTS || []

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, resolve)
  })
}

async function openChatbot(bot) {
  const tabs = await chrome.tabs.query({})
  const existing = tabs.find((t) => t.url && bot.match.some((m) => t.url.includes(m)))
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true })
    if (existing.windowId) {
      await chrome.windows.update(existing.windowId, { focused: true })
    }
  } else {
    await chrome.tabs.create({ url: bot.url })
  }
  window.close()
}

async function renderBots() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const activeUrl = activeTab?.url || ''
  botGrid.innerHTML = ''
  for (const bot of BOTS) {
    const tile = document.createElement('button')
    tile.type = 'button'
    const isCurrent = bot.match.some((m) => activeUrl.includes(m))
    tile.className = `bot-tile${isCurrent ? ' active' : ''}`
    tile.title = `Open ${bot.name}`

    const icon = document.createElement('span')
    icon.className = 'bot-icon'
    if (bot.logo) {
      const img = document.createElement('img')
      img.src = bot.logo
      img.alt = bot.name
      img.className = 'bot-logo-img'
      icon.appendChild(img)
    } else {
      icon.style.color = bot.tint || '#1d1d1f'
      icon.innerHTML = bot.svg || ''
    }

    const title = document.createElement('span')
    title.className = 'bot-name'
    title.textContent = bot.name

    tile.appendChild(icon)
    tile.appendChild(title)
    tile.addEventListener('click', () => void openChatbot(bot))
    botGrid.appendChild(tile)
  }
}

async function refreshStatus() {
  statusDot.className = 'dot'
  statusText.textContent = 'Checking'
  const res = await sendMessage({ type: 'MERCURY_HEALTH' })
  if (res?.ok && res.data?.status === 'running') {
    statusDot.className = 'dot online'
    statusText.textContent = `Live · v${res.data.version || '0.1.0'}`
    workspaceText.textContent = res.data.workspace || 'Active workspace'
  } else {
    statusDot.className = 'dot offline'
    statusText.textContent = 'Offline'
    workspaceText.textContent = res?.error || 'Run mercury in your project terminal'
  }
}

async function init() {
  await renderBots()
  const cfg = await sendMessage({ type: 'MERCURY_GET_CONFIG' })
  if (cfg?.ok) {
    serverUrlInput.value = cfg.serverUrl
  }
  await refreshStatus()
}

saveBtn.addEventListener('click', async () => {
  const res = await sendMessage({
    type: 'MERCURY_SET_CONFIG',
    serverUrl: serverUrlInput.value,
  })
  if (res?.ok) {
    serverUrlInput.value = res.serverUrl
    await refreshStatus()
  }
})

refreshBtn.addEventListener('click', refreshStatus)

togglePanelBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'MERCURY_TOGGLE_PANEL' }, () => {
      void chrome.runtime.lastError
    })
    window.close()
  }
})

void init()
