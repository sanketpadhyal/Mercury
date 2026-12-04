const DEFAULT_SERVER_URL = 'http://127.0.0.1:3333'

async function getServerUrl() {
  const stored = await chrome.storage.local.get(['mercuryUrl'])
  const raw = typeof stored.mercuryUrl === 'string' ? stored.mercuryUrl.trim() : ''
  return (raw || DEFAULT_SERVER_URL).replace(/\/+$/, '').replace(/\/mcp$/, '')
}

async function checkHealth() {
  const baseUrl = await getServerUrl()
  const res = await fetch(`${baseUrl}/`, { method: 'GET' })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`)
  }
  return await res.json()
}

async function callMcpTool(name, args = {}, llm = 'browser') {
  const baseUrl = await getServerUrl()
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-mercury-llm': String(llm || 'browser'),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: { ...args, llm: String(llm || 'browser') } },
    }),
  })
  if (!res.ok) {
    throw new Error(`MCP HTTP ${res.status}`)
  }
  const payload = await res.json()
  if (payload.error) {
    throw new Error(payload.error.message || 'MCP error')
  }
  if (payload.result?.isError) {
    throw new Error(payload.result.content?.[0]?.text || 'Tool error')
  }
  return payload.result?.content?.[0]?.text || ''
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  ;(async () => {
    if (msg?.type === 'MERCURY_GET_CONFIG') {
      const serverUrl = await getServerUrl()
      sendResponse({ ok: true, serverUrl })
      return
    }
    if (msg?.type === 'MERCURY_SET_CONFIG') {
      const clean = String(msg.serverUrl || DEFAULT_SERVER_URL)
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/mcp$/, '')
      await chrome.storage.local.set({ mercuryUrl: clean || DEFAULT_SERVER_URL })
      sendResponse({ ok: true, serverUrl: clean || DEFAULT_SERVER_URL })
      return
    }
    if (msg?.type === 'MERCURY_HEALTH') {
      const data = await checkHealth()
      sendResponse({ ok: true, data })
      return
    }
    if (msg?.type === 'MERCURY_TOOL') {
      const text = await callMcpTool(msg.name, msg.args || {}, msg.llm || 'browser')
      sendResponse({ ok: true, text })
      return
    }
    sendResponse({ ok: false, error: 'Unknown message type' })
  })().catch((err) => {
    sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
  })
  return true
})
