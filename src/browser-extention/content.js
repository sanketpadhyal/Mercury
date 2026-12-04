;(() => {
  if (document.getElementById('mercury-ext-root')) return

  let allFiles = []
  let autoApply = false
  let drawerOpen = false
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

  function extractEditSpec(codeEl) {
    const raw = readCodeText(codeEl)
    const trimmed = raw.trim()
    if (!trimmed) return null

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (
          parsed &&
          typeof parsed.path === 'string' &&
          (Array.isArray(parsed.edits) || typeof parsed.newContent === 'string')
        ) {
          return { path: parsed.path, edits: parsed.edits, newContent: parsed.newContent }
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
      return {
        path: headerMatch[1],
        newContent: lines.slice(1).join('\n'),
      }
    }

    const className = codeEl.className || ''
    const langPathMatch = className.match(/language-[^:\s]+:([^\s]+)/)
    if (langPathMatch) {
      return { path: langPathMatch[1], newContent: raw }
    }

    const pre = codeEl.closest('pre')
    const headerEl = pre?.querySelector('div, span')
    const headerText = headerEl && !headerEl.contains(codeEl) ? headerEl.textContent?.trim() || '' : ''
    const prevText = pre?.previousElementSibling?.textContent?.trim() || ''
    const combined = `${headerText}\n${prevText}`
    const pathCandidate = combined.match(/([a-zA-Z0-9_./-]+\/[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,8})/)
    if (pathCandidate) {
      return { path: pathCandidate[1], newContent: raw }
    }

    return null
  }

  async function applySpecFromCode(codeEl, btn) {
    const spec = extractEditSpec(codeEl)
    if (!spec) return null
    const payloadHash = `${spec.path}:${spec.newContent ?? JSON.stringify(spec.edits)}`
    if (btn) {
      btn.disabled = true
      btn.textContent = 'Applying...'
    }
    const res = await sendBg({
      type: 'MERCURY_TOOL',
      name: 'apply_edit',
      args: spec,
    })
    if (btn) {
      btn.disabled = false
      if (res?.ok) {
        blockAppliedHashes.set(codeEl, payloadHash)
        btn.classList.add('applied')
        btn.textContent = `✔ Applied (${activeLlm}) · ${spec.path}`
        void syncWorkspace()
      } else {
        btn.textContent = `✖ Failed (${res?.error || 'error'})`
      }
    }
    return res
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
      if (rawText.startsWith('{') && !rawText.endsWith('}')) {
        scheduleAutoApply(codeEl, btn)
        return
      }
      const spec = extractEditSpec(codeEl)
      if (!spec) return
      const payloadHash = `${spec.path}:${spec.newContent ?? JSON.stringify(spec.edits)}`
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
      const spec = extractEditSpec(codeEl)
      if (!spec) continue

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
        btn.textContent = `⚡ Apply to ${spec.path}`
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
            <div class="mercury-drawer-sub">${activeLlm} · live codebase bridge</div>
          </div>
        </div>
        <button type="button" class="mercury-close-btn" id="mercuryCloseBtn">Done</button>
      </div>
      <div class="mercury-drawer-body">
        <div class="mercury-card">
          <div class="mercury-status-line" id="mercuryStatusLine">Checking local server...</div>
          <div class="mercury-toggle-row">
            <span>Auto-apply completed code blocks</span>
            <label class="mercury-switch">
              <input type="checkbox" id="mercuryAutoApply" />
              <span class="mercury-switch-slider"></span>
            </label>
          </div>
        </div>
        <div class="mercury-card">
          <div class="mercury-bot-strip" id="mercuryBotStrip"></div>
        </div>
        <div class="mercury-row">
          <input type="text" class="mercury-input" id="mercuryTaskInput" placeholder="Task focus for smart context (optional)..." />
        </div>
        <div class="mercury-row">
          <input type="text" class="mercury-input" id="mercuryNoteInput" placeholder="Pin shared goal / note for all LLMs..." />
          <button type="button" class="mercury-btn" id="mercurySaveNoteBtn">Save</button>
        </div>
        <div class="mercury-row">
          <input type="text" class="mercury-input" id="mercuryFilterInput" placeholder="Filter files..." />
          <button type="button" class="mercury-btn" id="mercuryRefreshBtn">Sync</button>
        </div>
        <button type="button" class="mercury-btn mercury-btn-primary" id="mercuryInjectContextBtn">Inject Smart Context (${activeLlm})</button>
        <div class="mercury-row">
          <button type="button" class="mercury-btn" id="mercuryApplyAllBtn" style="flex:1">⚡ Apply All</button>
          <button type="button" class="mercury-btn" id="mercuryUndoBtn" style="flex:1">↩ Undo Last</button>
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
  const botStrip = document.getElementById('mercuryBotStrip')
  const taskInput = document.getElementById('mercuryTaskInput')
  const noteInput = document.getElementById('mercuryNoteInput')
  const saveNoteBtn = document.getElementById('mercurySaveNoteBtn')
  const filterInput = document.getElementById('mercuryFilterInput')
  const refreshBtn = document.getElementById('mercuryRefreshBtn')
  const injectContextBtn = document.getElementById('mercuryInjectContextBtn')
  const applyAllBtn = document.getElementById('mercuryApplyAllBtn')
  const undoBtn = document.getElementById('mercuryUndoBtn')
  const fileListEl = document.getElementById('mercuryFileList')
  const historyEl = document.getElementById('mercuryHistory')
  const logEl = document.getElementById('mercuryLog')
  const autoApplyCheckbox = document.getElementById('mercuryAutoApply')

  function renderBotStrip() {
    botStrip.innerHTML = ''
    for (const bot of BOTS) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.className = `mercury-bot-chip${bot.id === activeLlm ? ' active' : ''}`
      chip.title = `Switch to ${bot.name}`
      const iconWrap = document.createElement('div')
      iconWrap.style.color = bot.tint
      iconWrap.innerHTML = bot.svg
      const name = document.createElement('span')
      name.textContent = bot.name
      chip.appendChild(iconWrap)
      chip.appendChild(name)
      chip.addEventListener('click', () => {
        window.open(bot.url, '_blank', 'noopener')
      })
      botStrip.appendChild(chip)
    }
  }

  function setLog(text) {
    logEl.textContent = text
  }

  function renderHistory(sharedContext) {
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
      empty.textContent = 'No shared edits yet across LLMs'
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
    for (const filePath of filtered.slice(0, 60)) {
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
        const snippet = `// path: ${filePath}\n${res.text}\n\nWhen editing, output a fenced code block starting with "// path: ${filePath}".`
        if (insertIntoComposer(snippet)) {
          setLog(`Injected ${filePath} into ${activeLlm}`)
        } else {
          await navigator.clipboard.writeText(snippet).catch(() => void 0)
          setLog(`Copied ${filePath} to clipboard`)
        }
      })
      row.appendChild(name)
      row.appendChild(btn)
      fileListEl.appendChild(row)
    }
  }

  async function syncWorkspace() {
    const health = await sendBg({ type: 'MERCURY_HEALTH' })
    if (health?.ok && health.data?.status === 'running') {
      pillDot.className = 'mercury-pill-dot online'
      statusLine.textContent = health.data.workspace
      renderHistory(health.data.sharedContext)
      const res = await sendBg({ type: 'MERCURY_TOOL', name: 'list_files', args: {} })
      if (res?.ok) {
        allFiles = (res.text || '').split('\n').filter(Boolean)
        renderFiles(filterInput.value)
        setLog(`Synced ${allFiles.length} files`)
      }
    } else {
      pillDot.className = 'mercury-pill-dot offline'
      statusLine.textContent = 'Offline — run mercury in your terminal'
    }
  }

  function toggleDrawer(force) {
    drawerOpen = typeof force === 'boolean' ? force : !drawerOpen
    drawer.classList.toggle('hidden', !drawerOpen)
    if (drawerOpen) {
      void syncWorkspace()
    }
  }

  pill.addEventListener('click', () => toggleDrawer())
  closeBtn.addEventListener('click', () => toggleDrawer(false))
  refreshBtn.addEventListener('click', () => void syncWorkspace())
  filterInput.addEventListener('input', () => renderFiles(filterInput.value))
  autoApplyCheckbox.addEventListener('change', () => {
    autoApply = autoApplyCheckbox.checked
    setLog(autoApply ? 'Auto-apply enabled (waits for stream end)' : 'Manual apply mode')
  })

  saveNoteBtn.addEventListener('click', async () => {
    const text = noteInput.value.trim()
    if (!text) return
    const res = await sendBg({
      type: 'MERCURY_TOOL',
      name: 'save_shared_context',
      args: { decision: text },
    })
    if (res?.ok) {
      noteInput.value = ''
      setLog(`Saved shared note (${activeLlm})`)
      void syncWorkspace()
    } else {
      setLog(`Error: ${res?.error || 'failed'}`)
    }
  })

  injectContextBtn.addEventListener('click', async () => {
    const composer = findComposer()
    const composerDraft = composer
      ? (composer.value !== undefined ? composer.value : composer.innerText || '').trim()
      : ''
    const task = (taskInput.value || composerDraft || '').trim().slice(0, 300)
    setLog('Packing smart workspace context...')
    const res = await sendBg({
      type: 'MERCURY_TOOL',
      name: 'get_shared_context',
      args: { task, maxChars: 24000 },
    })
    if (!res?.ok) {
      setLog(`Error: ${res?.error || 'failed'}`)
      return
    }
    if (insertIntoComposer(res.text)) {
      setLog(`Injected smart context into ${activeLlm}`)
    } else {
      await navigator.clipboard.writeText(res.text).catch(() => void 0)
      setLog('Copied smart context to clipboard')
    }
  })

  applyAllBtn.addEventListener('click', async () => {
    const buttons = Array.from(document.querySelectorAll('.mercury-inline-apply-btn:not(.applied)'))
    if (buttons.length === 0) {
      setLog('No pending code blocks to apply')
      return
    }
    setLog(`Applying ${buttons.length} code block(s)...`)
    for (const btn of buttons) {
      const pre = btn.previousElementSibling
      const codeEl = pre?.querySelector('code')
      if (codeEl) {
        await applySpecFromCode(codeEl, btn)
      }
    }
    setLog(`Applied ${buttons.length} code block(s)`)
  })

  undoBtn.addEventListener('click', async () => {
    setLog('Reverting last edit...')
    const res = await sendBg({ type: 'MERCURY_TOOL', name: 'undo_edit', args: {} })
    if (res?.ok) {
      setLog(res.text || 'Reverted')
      void syncWorkspace()
    } else {
      setLog(`Error: ${res?.error || 'failed'}`)
    }
  })

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'MERCURY_TOGGLE_PANEL') {
      toggleDrawer()
    }
  })

  const observer = new MutationObserver(() => {
    scanCodeBlocks()
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })

  renderBotStrip()
  void syncWorkspace()
  scanCodeBlocks()
})()
