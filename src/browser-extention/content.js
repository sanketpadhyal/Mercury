;(() => {
  if (document.getElementById('mercury-ext-root')) return

  let allFiles = []
  let autoApply = false
  let drawerOpen = false
  let lastFilesKey = ''
  let lastHistoryKey = ''
  const blockTimers = new WeakMap()
  const blockAppliedHashes = new WeakMap()
  const BOTS = globalThis.MERCURY_BOTS || []
  const logoUrl = chrome.runtime.getURL('icon.png')

  function detectActiveLlm() {
    const host = window.location.hostname.toLowerCase()
    const hit = BOTS.find((b) => b.match.some((m) => host.includes(m)))
    return hit ? hit.id : 'web-llm'
  }

  const activeLlm = detectActiveLlm()

  function sendBg(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ ...msg, llm: activeLlm }, resolve)
    })
  }

  function findComposer() {
    return (
      document.querySelector('#prompt-textarea') ||
      document.querySelector('div[contenteditable="true"].ProseMirror') ||
      document.querySelector('rich-textarea div[contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea')
    )
  }

  function insertIntoComposer(text) {
    const el = findComposer()
    if (!el) return false
    el.focus()
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const next = el.value ? `${el.value}\n\n${text}` : text
      el.value = next
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }
    const existing = el.innerText.trim()
    el.innerText = existing ? `${existing}\n\n${text}` : text
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }))
    return true
  }

  function isChatStreaming() {
    return Boolean(
      document.querySelector(
        'button[data-testid="stop-button"], button[aria-label*="Stop"], button[aria-label*="stop"], button[aria-label*="Cancel"], .stop-generating'
      )
    )
  }

  function readCodeText(codeEl) {
    return (codeEl.textContent || codeEl.innerText || '').replace(/\r\n/g, '\n')
  }

  function extractEditSpecs(codeEl) {
    const raw = readCodeText(codeEl)
    const trimmed = raw.trim()
    if (!trimmed) return []

    const normalizeItem = (item) =>
      item &&
      typeof item.path === 'string' &&
      (Array.isArray(item.edits) || typeof item.newContent === 'string')
        ? [{ path: item.path, edits: item.edits, newContent: item.newContent }]
        : []

    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          const items = parsed.flatMap(normalizeItem)
          if (items.length > 0) return items
        } else {
          const single = normalizeItem(parsed)
          if (single.length > 0) return single
        }
      } catch {
        void 0
      }
    }

    const lines = raw.split('\n')
    const firstLine = lines[0]?.trim() || ''
    const headerMatch = firstLine.match(
      /^(?:\/\/|#|\/\*|<!--)\s*(?:path|file)\s*:\s*([^\s*]+)(?:\s*\*\/|\s*-->)?$/i
    )
    if (headerMatch) {
      return [
        {
          path: headerMatch[1],
          newContent: lines.slice(1).join('\n'),
        },
      ]
    }

    const className = codeEl.className || ''
    const langPathMatch = className.match(/language-[^:\s]+:([^\s]+)/)
    if (langPathMatch) {
      return [{ path: langPathMatch[1], newContent: raw }]
    }

    const pre = codeEl.closest('pre')
    const headerEl = pre?.querySelector('div, span')
    const headerText = headerEl && !headerEl.contains(codeEl) ? headerEl.textContent?.trim() || '' : ''
    const prevText = pre?.previousElementSibling?.textContent?.trim() || ''
    const combined = `${headerText}\n${prevText}`
    const pathCandidate = combined.match(/([a-zA-Z0-9_./-]+\/[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,8})/)
    if (pathCandidate) {
      return [{ path: pathCandidate[1], newContent: raw }]
    }

    return []
  }

  async function applySpecFromCode(codeEl, btn) {
    const specs = extractEditSpecs(codeEl)
    if (specs.length === 0) return null
    const payloadHash = JSON.stringify(specs)
    if (btn) {
      btn.disabled = true
      btn.textContent = 'Applying...'
    }
    let lastRes = null
    const labels = []
    for (const spec of specs) {
      lastRes = await sendBg({
        type: 'MERCURY_TOOL',
        name: 'apply_edit',
        args: spec,
      })
      if (!lastRes?.ok) break
      labels.push(spec.path)
    }
    if (btn) {
      btn.disabled = false
      if (lastRes?.ok) {
        blockAppliedHashes.set(codeEl, payloadHash)
        btn.classList.add('applied')
        btn.textContent = `Applied (${activeLlm}) · ${labels.join(', ')}`
      } else {
        btn.textContent = `Failed (${lastRes?.error || 'error'})`
      }
    }
    return lastRes
  }

  function scheduleAutoApply(codeEl, btn) {
    if (!autoApply) return
    const existingTimer = blockTimers.get(codeEl)
    if (existingTimer) window.clearTimeout(existingTimer)

    const timer = window.setTimeout(() => {
      if (!autoApply) return
      if (isChatStreaming()) {
        scheduleAutoApply(codeEl, btn)
        return
      }
      const rawText = readCodeText(codeEl).trim()
      if ((rawText.startsWith('{') && !rawText.endsWith('}')) || (rawText.startsWith('[') && !rawText.endsWith(']'))) {
        scheduleAutoApply(codeEl, btn)
        return
      }
      const specs = extractEditSpecs(codeEl)
      if (specs.length === 0) return
      const payloadHash = JSON.stringify(specs)
      if (blockAppliedHashes.get(codeEl) === payloadHash) return
      void applySpecFromCode(codeEl, btn)
    }, 1400)

    blockTimers.set(codeEl, timer)
  }

  function scanCodeBlocks() {
    const blocks = document.querySelectorAll('pre code')
    for (const codeEl of blocks) {
      const pre = codeEl.closest('pre')
      if (!pre) continue
      const specs = extractEditSpecs(codeEl)
      if (specs.length === 0) continue

      const rawSnapshot = readCodeText(codeEl)
      let btn = pre.nextElementSibling
      if (!btn || !btn.classList.contains('mercury-inline-apply-btn')) {
        btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'mercury-inline-apply-btn'
        btn.addEventListener('click', () => {
          void applySpecFromCode(codeEl, btn)
        })
        pre.insertAdjacentElement('afterend', btn)
      }

      if (codeEl.dataset.mercuryLen !== String(rawSnapshot.length)) {
        codeEl.dataset.mercuryLen = String(rawSnapshot.length)
        btn.classList.remove('applied')
        btn.textContent = `Apply to ${specs.map((s) => s.path).join(', ')}`
        if (autoApply) {
          scheduleAutoApply(codeEl, btn)
        }
      }
    }
  }

  const root = document.createElement('div')
  root.id = 'mercury-ext-root'
  root.innerHTML = `
    <div class="mercury-drawer hidden" id="mercuryDrawer">
      <div class="mercury-drawer-head">
        <div class="mercury-brand-head">
          <img src="${logoUrl}" alt="Mercury" class="mercury-head-logo" />
          <div>
            <div class="mercury-drawer-title">Mercury</div>
            <div class="mercury-drawer-sub">${activeLlm} · live</div>
          </div>
        </div>
        <button type="button" class="mercury-close-btn" id="mercuryCloseBtn">Done</button>
      </div>
      <div class="mercury-drawer-body">
        <div class="mercury-card">
          <div class="mercury-status-line" id="mercuryStatusLine">Connecting...</div>
          <div class="mercury-toggle-row">
            <span>Auto-apply</span>
            <button type="button" role="switch" aria-checked="false" class="mercury-switch" id="mercuryAutoApply">
              <span class="mercury-switch-slider"></span>
            </button>
          </div>
        </div>
        <div class="mercury-row">
          <input type="text" class="mercury-input" id="mercuryFilterInput" placeholder="Filter files..." />
        </div>
        <button type="button" class="mercury-btn mercury-btn-primary" id="mercuryInjectContextBtn">Share Entire Codebase (${activeLlm})</button>
        <div class="mercury-row">
          <button type="button" class="mercury-btn" id="mercuryApplyAllBtn" style="flex:1">Apply All</button>
          <button type="button" class="mercury-btn" id="mercuryUndoBtn" style="flex:1">Undo</button>
        </div>
        <div class="mercury-file-list" id="mercuryFileList"></div>
        <div class="mercury-history" id="mercuryHistory"></div>
        <div class="mercury-log" id="mercuryLog"></div>
      </div>
    </div>
    <button type="button" class="mercury-pill" id="mercuryPill">
      <img src="${logoUrl}" alt="Mercury" class="mercury-pill-logo" />
      <span class="mercury-pill-dot" id="mercuryPillDot"></span>
      <span>Mercury</span>
    </button>
  `
  document.body.appendChild(root)

  const drawer = document.getElementById('mercuryDrawer')
  const pill = document.getElementById('mercuryPill')
  const pillDot = document.getElementById('mercuryPillDot')
  const closeBtn = document.getElementById('mercuryCloseBtn')
  const statusLine = document.getElementById('mercuryStatusLine')
  const filterInput = document.getElementById('mercuryFilterInput')
  const injectContextBtn = document.getElementById('mercuryInjectContextBtn')
  const applyAllBtn = document.getElementById('mercuryApplyAllBtn')
  const undoBtn = document.getElementById('mercuryUndoBtn')
  const fileListEl = document.getElementById('mercuryFileList')
  const historyEl = document.getElementById('mercuryHistory')
  const logEl = document.getElementById('mercuryLog')
  const autoApplyCheckbox = document.getElementById('mercuryAutoApply')

  function setLog(text) {
    logEl.textContent = text
  }

  function renderHistory(sharedContext) {
    const key = JSON.stringify({ goal: sharedContext?.goal, edits: sharedContext?.recentEdits?.slice(0, 4) })
    if (key === lastHistoryKey) return
    lastHistoryKey = key

    historyEl.innerHTML = ''
    const edits = sharedContext?.recentEdits || []
    const goal = sharedContext?.goal || ''
    if (goal) {
      const g = document.createElement('div')
      g.className = 'mercury-history-item'
      g.textContent = `Goal: ${goal}`
      historyEl.appendChild(g)
    }
    if (edits.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'mercury-history-item'
      empty.textContent = 'Live edits appear here'
      historyEl.appendChild(empty)
      return
    }
    for (const item of edits.slice(0, 4)) {
      const line = document.createElement('div')
      line.className = 'mercury-history-item'
      const who = document.createElement('span')
      who.className = 'mercury-history-llm'
      who.textContent = `[${item.llm}] `
      line.appendChild(who)
      line.appendChild(document.createTextNode(`${item.action} ${item.path}`))
      historyEl.appendChild(line)
    }
  }

  function renderFiles(query = '') {
    const q = query.trim().toLowerCase()
    const filtered = q ? allFiles.filter((f) => f.toLowerCase().includes(q)) : allFiles
    fileListEl.innerHTML = ''
    for (const filePath of filtered.slice(0, 80)) {
      const row = document.createElement('div')
      row.className = 'mercury-file-item'
      const name = document.createElement('span')
      name.className = 'mercury-file-name'
      name.textContent = filePath
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'mercury-mini-btn'
      btn.textContent = '+ Inject'
      btn.addEventListener('click', async () => {
        setLog(`Reading ${filePath}...`)
        const res = await sendBg({ type: 'MERCURY_TOOL', name: 'read_file', args: { path: filePath } })
        if (!res?.ok) {
          setLog(`Error: ${res?.error || 'failed'}`)
          return
        }
        const snippet = [
          `// path: ${filePath}`,
          res.text,
          '',
          `To edit ${filePath}, NEVER rewrite the entire file. Output ONLY a JSON patch block: {"path":"${filePath}","edits":[{"search":"exact existing lines","replace":"updated lines"}]}`,
        ].join('\n')
        if (insertIntoComposer(snippet)) {
          setLog(`Injected ${filePath}`)
        } else {
          await navigator.clipboard.writeText(snippet).catch(() => void 0)
          setLog(`Copied ${filePath}`)
        }
      })
      row.appendChild(name)
      row.appendChild(btn)
      fileListEl.appendChild(row)
    }
  }

  function applyLiveSnapshot(payload) {
    if (!payload) return
    pillDot.className = 'mercury-pill-dot online'
    statusLine.textContent = payload.workspace || 'Connected'
    renderHistory(payload.sharedContext)

    if (Array.isArray(payload.files)) {
      const filesKey = `${payload.files.length}:${payload.files[0] || ''}:${payload.files[payload.files.length - 1] || ''}`
      if (filesKey !== lastFilesKey) {
        lastFilesKey = filesKey
        allFiles = payload.files
        renderFiles(filterInput.value)
      }
      setLog(`Live · ${allFiles.length} files`)
    }
  }

  async function refreshLiveFallback() {
    const health = await sendBg({ type: 'MERCURY_HEALTH' })
    if (health?.ok && health.data?.status === 'running') {
      pillDot.className = 'mercury-pill-dot online'
      statusLine.textContent = health.data.workspace
      renderHistory(health.data.sharedContext)
      const res = await sendBg({ type: 'MERCURY_TOOL', name: 'list_files', args: {} })
      if (res?.ok) {
        const nextFiles = (res.text || '').split('\n').filter(Boolean)
        applyLiveSnapshot({
          workspace: health.data.workspace,
          files: nextFiles,
          sharedContext: health.data.sharedContext,
        })
      }
    } else {
      pillDot.className = 'mercury-pill-dot offline'
      statusLine.textContent = 'Offline — run mercury'
    }
  }

  function toggleDrawer(force) {
    drawerOpen = typeof force === 'boolean' ? force : !drawerOpen
    drawer.classList.toggle('hidden', !drawerOpen)
    if (drawerOpen) {
      void refreshLiveFallback()
    }
  }

  pill.addEventListener('click', () => toggleDrawer())
  closeBtn.addEventListener('click', () => toggleDrawer(false))

  let filterTimer = null
  filterInput.addEventListener('input', () => {
    if (filterTimer) window.clearTimeout(filterTimer)
    filterTimer = window.setTimeout(() => renderFiles(filterInput.value), 120)
  })

  autoApplyCheckbox.addEventListener('click', () => {
    autoApply = !autoApply
    autoApplyCheckbox.setAttribute('aria-checked', String(autoApply))
    setLog(autoApply ? 'Auto-apply active' : 'Manual apply mode')
  })

  injectContextBtn.addEventListener('click', async () => {
    setLog('Sharing entire directory...')
    const res = await sendBg({
      type: 'MERCURY_TOOL',
      name: 'get_shared_context',
      args: { maxChars: 180000 },
    })
    if (!res?.ok) {
      setLog(`Error: ${res?.error || 'failed'}`)
      return
    }
    if (insertIntoComposer(res.text)) {
      setLog(`Shared ${allFiles.length} files (${activeLlm})`)
    } else {
      await navigator.clipboard.writeText(res.text).catch(() => void 0)
      setLog(`Copied ${allFiles.length} files`)
    }
  })

  applyAllBtn.addEventListener('click', async () => {
    const buttons = Array.from(document.querySelectorAll('.mercury-inline-apply-btn:not(.applied)'))
    if (buttons.length === 0) {
      setLog('No pending code blocks')
      return
    }
    setLog(`Applying ${buttons.length} edit(s)...`)
    for (const btn of buttons) {
      const pre = btn.previousElementSibling
      const codeEl = pre?.querySelector('code')
      if (codeEl) {
        await applySpecFromCode(codeEl, btn)
      }
    }
    setLog(`Applied ${buttons.length} edit(s)`)
  })

  undoBtn.addEventListener('click', async () => {
    setLog('Reverting last edit...')
    const res = await sendBg({ type: 'MERCURY_TOOL', name: 'undo_edit', args: {} })
    if (res?.ok) {
      setLog(res.text || 'Reverted')
    } else {
      setLog(`Error: ${res?.error || 'failed'}`)
    }
  })

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'MERCURY_TOGGLE_PANEL') {
      toggleDrawer()
      return
    }
    if (msg?.type === 'MERCURY_LIVE_EVENT' && msg.payload) {
      applyLiveSnapshot(msg.payload)
      return
    }
    if (msg?.type === 'MERCURY_LIVE_OFFLINE') {
      pillDot.className = 'mercury-pill-dot offline'
      statusLine.textContent = 'Offline — run mercury'
    }
  })

  let scanTimer = null
  const observer = new MutationObserver(() => {
    if (scanTimer) window.clearTimeout(scanTimer)
    scanTimer = window.setTimeout(() => scanCodeBlocks(), 150)
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })

  void refreshLiveFallback()
  scanCodeBlocks()
})()
