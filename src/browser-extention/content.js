;(() => {
  if (document.getElementById('mercury-ext-root')) return

  let allFiles = []
  let autoApply = false
  let drawerOpen = false
  const appliedBlocks = new WeakSet()

  function sendBg(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, resolve)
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

  function extractEditSpec(codeEl) {
    const raw = codeEl.innerText || ''
    const trimmed = raw.trim()
    if (!trimmed) return null

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (parsed && typeof parsed.path === 'string' && (Array.isArray(parsed.edits) || typeof parsed.newContent === 'string')) {
          return { path: parsed.path, edits: parsed.edits, newContent: parsed.newContent }
        }
      } catch {
        void 0
      }
    }

    const lines = raw.split('\n')
    const firstLine = lines[0]?.trim() || ''
    const headerMatch = firstLine.match(/^(?:\/\/|#|\/\*|<!--)\s*(?:path|file)\s*:\s*([^\s*]+)(?:\s*\*\/|\s*-->)?$/i)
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

    const container = codeEl.closest('pre')?.previousElementSibling
    const prevText = container?.textContent?.trim() || ''
    const pathCandidate = prevText.match(/([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]{1,8})$/)
    if (pathCandidate && pathCandidate[1].includes('/')) {
      return { path: pathCandidate[1], newContent: raw }
    }

    return null
  }

  async function applySpec(spec, btn) {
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
        btn.classList.add('applied')
        btn.textContent = `✔ Applied to ${spec.path}`
      } else {
        btn.textContent = `✖ Failed (${res?.error || 'error'})`
      }
    }
    return res
  }

  function scanCodeBlocks() {
    const blocks = document.querySelectorAll('pre code')
    for (const codeEl of blocks) {
      const pre = codeEl.closest('pre')
      if (!pre || pre.dataset.mercuryProcessed) continue
      const spec = extractEditSpec(codeEl)
      if (!spec) continue

      pre.dataset.mercuryProcessed = '1'
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'mercury-inline-apply-btn'
      btn.textContent = `⚡ Apply to ${spec.path}`
      btn.addEventListener('click', () => {
        void applySpec(spec, btn)
      })
      pre.insertAdjacentElement('afterend', btn)

      if (autoApply && !appliedBlocks.has(pre)) {
        appliedBlocks.add(pre)
        void applySpec(spec, btn)
      }
    }
  }

  const root = document.createElement('div')
  root.id = 'mercury-ext-root'
  root.innerHTML = `
    <div class="mercury-drawer hidden" id="mercuryDrawer">
      <div class="mercury-drawer-head">
        <div class="mercury-drawer-title">mercury<span>_</span> bridge</div>
        <button type="button" class="mercury-close-btn" id="mercuryCloseBtn">close</button>
      </div>
      <div class="mercury-drawer-body">
        <div class="mercury-status-line" id="mercuryStatusLine">Checking local MCP...</div>
        <div class="mercury-toggle-row">
          <span>Auto-apply detected file blocks</span>
          <input type="checkbox" id="mercuryAutoApply" />
        </div>
        <div class="mercury-row">
          <input type="text" class="mercury-input" id="mercuryFilterInput" placeholder="Filter or search files..." />
          <button type="button" class="mercury-btn" id="mercuryRefreshBtn">Sync</button>
        </div>
        <div class="mercury-row">
          <button type="button" class="mercury-btn mercury-btn-primary" id="mercuryInjectTreeBtn">Inject Tree + Edit Prompt</button>
        </div>
        <div class="mercury-file-list" id="mercuryFileList"></div>
        <div class="mercury-log" id="mercuryLog"></div>
      </div>
    </div>
    <button type="button" class="mercury-pill" id="mercuryPill">
      <span class="mercury-pill-dot" id="mercuryPillDot"></span>
      <span>mercury</span>
    </button>
  `
  document.body.appendChild(root)

  const drawer = document.getElementById('mercuryDrawer')
  const pill = document.getElementById('mercuryPill')
  const pillDot = document.getElementById('mercuryPillDot')
  const closeBtn = document.getElementById('mercuryCloseBtn')
  const statusLine = document.getElementById('mercuryStatusLine')
  const filterInput = document.getElementById('mercuryFilterInput')
  const refreshBtn = document.getElementById('mercuryRefreshBtn')
  const injectTreeBtn = document.getElementById('mercuryInjectTreeBtn')
  const fileListEl = document.getElementById('mercuryFileList')
  const logEl = document.getElementById('mercuryLog')
  const autoApplyCheckbox = document.getElementById('mercuryAutoApply')

  function setLog(text) {
    logEl.textContent = text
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
          setLog(`Injected ${filePath} into chat`)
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
      statusLine.textContent = `Connected: ${health.data.workspace}`
      const res = await sendBg({ type: 'MERCURY_TOOL', name: 'list_files', args: {} })
      if (res?.ok) {
        allFiles = (res.text || '').split('\n').filter(Boolean)
        renderFiles(filterInput.value)
        setLog(`Synced ${allFiles.length} files`)
      }
    } else {
      pillDot.className = 'mercury-pill-dot offline'
      statusLine.textContent = 'Offline — start mercury in your project terminal'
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
    setLog(autoApply ? 'Auto-apply enabled' : 'Manual apply mode')
  })

  injectTreeBtn.addEventListener('click', async () => {
    const tree = allFiles.slice(0, 150).join('\n')
    const prompt = [
      'Here is my live workspace file tree via Mercury:',
      '```',
      tree,
      '```',
      'Whenever you want to modify or create a file, output a fenced code block whose very first line is `// path: relative/file/path.ext` with the full updated file content.',
    ].join('\n')
    if (insertIntoComposer(prompt)) {
      setLog('Injected project tree into chat')
    } else {
      await navigator.clipboard.writeText(prompt).catch(() => void 0)
      setLog('Copied project tree to clipboard')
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
  observer.observe(document.body, { childList: true, subtree: true })

  void syncWorkspace()
  scanCodeBlocks()
})()
