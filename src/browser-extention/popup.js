const statusDot = document.getElementById('statusDot')
const statusText = document.getElementById('statusText')
const workspaceText = document.getElementById('workspaceText')
const serverUrlInput = document.getElementById('serverUrl')
const saveBtn = document.getElementById('saveBtn')
const refreshBtn = document.getElementById('refreshBtn')
const togglePanelBtn = document.getElementById('togglePanelBtn')

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, resolve)
  })
}

async function refreshStatus() {
  statusDot.className = 'dot'
  statusText.textContent = 'Checking server...'
  const res = await sendMessage({ type: 'MERCURY_HEALTH' })
  if (res?.ok && res.data?.status === 'running') {
    statusDot.className = 'dot online'
    statusText.textContent = `Connected (v${res.data.version || '0.1.0'})`
    workspaceText.textContent = res.data.workspace || 'Active workspace'
  } else {
    statusDot.className = 'dot offline'
    statusText.textContent = 'Server offline — run mercury'
    workspaceText.textContent = res?.error || 'Could not reach local MCP'
  }
}

async function init() {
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
