import { useCallback, useEffect, useRef, useState } from 'react'
import { MERCURY_CONFIG } from '../config.js'
import './landing.css'

interface BurstParticle {
  id: number
  text: string
  x: number
  y: number
  color: string
}

interface FrogFrame {
  arm: string
  eyeL: string
  eyeR: string
  mouth: string
  dropY: number
  say: string
}

const IDLE_FRAMES: FrogFrame[] = [
  { arm: '╲', eyeL: '◉', eyeR: '◉', mouth: '╰─╯', dropY: 0, say: 'hi! ^‿^' },
  { arm: '╱', eyeL: '◉', eyeR: '◉', mouth: '╰─╯', dropY: 0, say: 'hi! (*^▽^*)' },
  { arm: '│', eyeL: '─', eyeR: '─', mouth: '╰─╯', dropY: 1, say: 'ribbit!' },
  { arm: '╲', eyeL: '◉', eyeR: '◉', mouth: '╰─╯', dropY: 0, say: 'ready ⚡' },
]

const HAPPY_FRAME: FrogFrame = {
  arm: '╱',
  eyeL: '^',
  eyeR: '^',
  mouth: '╰▽╯',
  dropY: 0,
  say: 'hi! *boing!*',
}

const FROG_MOODS = [
  { face: '^‿^', text: 'hi! ready when you are' },
  { face: '(*^▽^*)', text: 'boing! hopping into your codebase' },
  { face: '( •̀ ω •́ )✧', text: 'start server or grab the extension!' },
  { face: '(づ｡◕‿‿◕｡)づ', text: 'zero storage. zero auth. 100% local.' },
  { face: 'ദ്ദി(ᵔᗜᵔ)', text: 'watching files & streaming diffs live' },
  { face: '＼(＾O＾)／', text: 'mega ribbit! any LLM welcome' },
]

const BURST_GLYPHS = [
  { text: 'hi!', color: '#7ee787' },
  { text: '^‿^', color: '#7ee787' },
  { text: 'ribbit!', color: '#7ee787' },
  { text: '✨', color: '#fde68a' },
  { text: '💧', color: '#bacde0' },
  { text: '*boing!*', color: '#f48fb1' },
  { text: '♥', color: '#f48fb1' },
]

const INSTALL_COMMANDS = MERCURY_CONFIG.commands
const MCP_TOOLS = MERCURY_CONFIG.tools
const CLI_FLAGS = MERCURY_CONFIG.flags

function TerminalFrog({ frame, showBubble = true }: { frame: FrogFrame; showBubble?: boolean }) {
  return (
    <pre className="terminal-frog-art" aria-hidden="true">
      <span className="f-green">{'     ▄▄▄▄     ▄▄▄▄     '}</span>
      <span className="f-silver">{frame.dropY === 0 ? ' ▄ ' : '   '}</span>
      {'\n'}
      <span className="f-green">{'    ▐█'}</span>
      <span className="f-white">{frame.eyeL}</span>
      <span className="f-green">{' █▌▄▄▄▐█'}</span>
      <span className="f-white">{frame.eyeR}</span>
      <span className="f-green">{' █▌   '}</span>
      <span className="f-silver">{frame.dropY === 0 ? '███' : ' ▄ '}</span>
      {showBubble && <span className="f-say">{`  ${frame.say}`}</span>}
      {'\n'}
      <span className="f-green">{`  ${frame.arm}▝███████████████▘  `}</span>
      <span className="f-silver">{frame.dropY === 0 ? '▝▀▘' : '███'}</span>
      {'\n'}
      <span className="f-green">{'   ▐██ '}</span>
      <span className="f-pink">{'// '}</span>
      <span className="f-white">{frame.mouth}</span>
      <span className="f-pink">{' // '}</span>
      <span className="f-green">{'██▌  '}</span>
      <span className="f-silver">{frame.dropY === 1 ? '▝▀▘' : '   '}</span>
      {'\n'}
      <span className="f-green">{'    ▝▀▀▀▀▀▀▀▀▀▀▀▀▀▘'}</span>
      {'\n'}
      <span className="f-green">{'      ▘▘       ▝▝'}</span>
    </pre>
  )
}

export default function Landing() {
  const [bootPhase, setBootPhase] = useState<'center' | 'glide' | 'open'>('center')
  const [activeOption, setActiveOption] = useState<'server' | 'extension'>('server')

  const [idleFrameIdx, setIdleFrameIdx] = useState(0)
  const [tapCount, setTapCount] = useState(0)
  const [isJumping, setIsJumping] = useState(false)
  const [isMegaJump, setIsMegaJump] = useState(false)
  const [moodIndex, setMoodIndex] = useState(0)
  const [particles, setParticles] = useState<BurstParticle[]>([])

  const [selectedCmd, setSelectedCmd] = useState(0)
  const [copiedCmd, setCopiedCmd] = useState(false)

  const [demoMode, setDemoMode] = useState<'auto' | 'review'>('auto')
  const [reviewDecision, setReviewDecision] = useState<'pending' | 'approved' | 'rejected'>('pending')
  const [demoStep, setDemoStep] = useState(4)

  const jumpTimerRef = useRef<number | null>(null)
  const particleIdRef = useRef(0)

  const triggerFrogJump = useCallback(() => {
    const nextTap = tapCount + 1
    const mega = nextTap % 5 === 0
    setTapCount(nextTap)
    setMoodIndex((prev) => (prev + 1) % FROG_MOODS.length)

    setIsJumping(false)
    setIsMegaJump(false)
    requestAnimationFrame(() => {
      setIsJumping(true)
      setIsMegaJump(mega)
    })

    if (jumpTimerRef.current) {
      window.clearTimeout(jumpTimerRef.current)
    }
    jumpTimerRef.current = window.setTimeout(() => {
      setIsJumping(false)
      setIsMegaJump(false)
    }, 680)

    const spawned: BurstParticle[] = Array.from({ length: mega ? 7 : 4 }, (_, i) => {
      const glyph = BURST_GLYPHS[(nextTap + i) % BURST_GLYPHS.length]
      const angle = (-135 + i * (mega ? 45 : 70) + (Math.random() * 20 - 10)) * (Math.PI / 180)
      const dist = (mega ? 74 : 52) + Math.random() * 24
      return {
        id: ++particleIdRef.current,
        text: glyph.text,
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist - 14,
        color: glyph.color,
      }
    })

    setParticles((prev) => [...prev.slice(-14), ...spawned])
    window.setTimeout(() => {
      const ids = new Set(spawned.map((p) => p.id))
      setParticles((prev) => prev.filter((p) => !ids.has(p.id)))
    }, 850)
  }, [tapCount])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIdleFrameIdx((idx) => (idx + 1) % IDLE_FRAMES.length)
    }, 600)
    return () => {
      window.clearInterval(timer)
      if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (bootPhase === 'center') {
      const t = window.setTimeout(() => setBootPhase('glide'), 1050)
      return () => window.clearTimeout(t)
    }
    if (bootPhase === 'glide') {
      const t = window.setTimeout(() => {
        setBootPhase('open')
        setIsJumping(true)
        window.setTimeout(() => setIsJumping(false), 680)
      }, 650)
      return () => window.clearTimeout(t)
    }
  }, [bootPhase])

  const replayBoot = () => {
    setBootPhase('center')
  }

  const replayDemo = () => {
    setReviewDecision('pending')
    setDemoStep(0)
  }

  useEffect(() => {
    if (demoStep >= 4) return
    const t = window.setTimeout(() => {
      setDemoStep((s) => s + 1)
    }, 450)
    return () => window.clearTimeout(t)
  }, [demoStep])

  const handleCopyCommand = async (cmdOverride?: string) => {
    const cmd = cmdOverride ?? INSTALL_COMMANDS[selectedCmd].cmd
    try {
      await navigator.clipboard.writeText(cmd)
    } catch {
      void 0
    }
    setCopiedCmd(true)
    window.setTimeout(() => setCopiedCmd(false), 1600)
  }

  const handleStartServerOption = () => {
    setActiveOption('server')
    triggerFrogJump()
    void handleCopyCommand('mercury --start')
    setReviewDecision('pending')
    setDemoStep(0)
    document.getElementById('workspace-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleDownloadExtensionOption = () => {
    setActiveOption('extension')
    triggerFrogJump()
    document.getElementById('workspace-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const mood = FROG_MOODS[moodIndex]
  const activeCommand = INSTALL_COMMANDS[selectedCmd]
  const currentFrogFrame = isJumping ? HAPPY_FRAME : IDLE_FRAMES[idleFrameIdx]

  return (
    <div className={`cli-page phase-${bootPhase}`}>
      {bootPhase !== 'open' && (
        <div
          className={`splash-stage ${bootPhase === 'glide' ? 'is-gliding' : ''}`}
          role="status"
          aria-label="Launching Mercury CLI"
        >
          <div className="splash-logo-anchor">
            <div className="splash-terminal-box">
              <TerminalFrog frame={IDLE_FRAMES[idleFrameIdx]} showBubble />
            </div>
            <div className="splash-title">
              mercury<span className="cursor-underscore">_</span>
            </div>
          </div>
        </div>
      )}

      <header className="cli-topbar">
        <div className="cli-topbar-inner">
          <div className="cli-win-dots" aria-hidden="true">
            <span className="dot dot-red" />
            <span className="dot dot-yellow" />
            <span className="dot dot-green" />
            <span className="cli-title-path">mercury — zsh — ~/your-project</span>
          </div>
          <nav className="cli-nav" aria-label="Primary">
            <button type="button" className="nav-replay-btn" onClick={replayBoot}>
              [replay intro]
            </button>
            <a href="#about">[about]</a>
            <a href="#tools">[tools]</a>
            <a href="#flags">[flags]</a>
            <span className="live-pill">
              <span className="live-dot" />
              local cli
            </span>
          </nav>
        </div>
      </header>

      <main className="cli-main">
        <section id="about" className="cli-hero-shell" aria-label="Mercury CLI Home">
          <div className="top-left-brand-row">
            <div className="mascot-stage">
              <button
                type="button"
                className={`mascot-button ${isJumping ? 'is-jumping' : ''} ${
                  isMegaJump ? 'is-mega' : ''
                }`}
                onClick={triggerFrogJump}
                aria-label="Tap Mercury frog mascot to make it wave, smile, and jump"
              >
                <div className="mascot-terminal-card">
                  <TerminalFrog frame={currentFrogFrame} showBubble />
                </div>

                <span className="particle-layer" aria-hidden="true">
                  {particles.map((p) => (
                    <span
                      key={p.id}
                      className="burst-particle"
                      style={
                        {
                          '--tx': `${p.x}px`,
                          '--ty': `${p.y}px`,
                          color: p.color,
                        } as React.CSSProperties
                      }
                    >
                      {p.text}
                    </span>
                  ))}
                </span>
              </button>

              <div className="mascot-shadow" aria-hidden="true" />
              <span className="tap-hint">
                {tapCount === 0
                  ? 'tap frog to wave & jump'
                  : `hops: ${tapCount}${isMegaJump ? ' · mega!' : ''}`}
              </span>
            </div>

            <div className="top-left-meta">
              <div className="brand-row">
                <h1 className="brand-title">
                  mercury<span className="cursor-underscore">_</span>
                </h1>
                <span className="brand-badge">v{MERCURY_CONFIG.version} · MIT</span>
              </div>

              <div className="frog-speech-line" role="status" aria-live="polite">
                <span className="speech-face">{mood.face}</span>
                <span className="speech-text">{mood.text}</span>
              </div>
            </div>
          </div>

          <div className="downside-panel">
            <div className="about-block">
              <span className="section-kicker">&gt; ABOUT US</span>
              <p className="about-copy">
                Mercury is a zero-config, zero-storage open-source CLI that turns any local
                folder into a live workspace for ChatGPT, Claude, Gemini, or any LLM. No cloud
                database, no auth setup—just live codebase context and real-time colored diffs in
                your terminal.
              </p>
            </div>

            <div className="options-block">
              <span className="section-kicker">&gt; OPTIONS</span>
              <div className="options-grid">
                <button
                  type="button"
                  className={`option-action-card ${activeOption === 'server' ? 'is-active' : ''}`}
                  onClick={handleStartServerOption}
                >
                  <span className="option-arrow">›</span>
                  <div>
                    <div className="option-title">[1] Start Server</div>
                    <div className="option-desc">
                      Launch local MCP &amp; HTTP bridge (<code>mercury --start</code>) and watch
                      live edits
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  className={`option-action-card ${activeOption === 'extension' ? 'is-active' : ''}`}
                  onClick={handleDownloadExtensionOption}
                >
                  <span className="option-arrow">›</span>
                  <div>
                    <div className="option-title">[2] Download Extension</div>
                    <div className="option-desc">
                      Connect normal ChatGPT, Gemini &amp; Claude web chats directly to localhost
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <div className="cli-prompt-strip">
              <div className="cmd-tabs" role="tablist" aria-label="CLI commands">
                {INSTALL_COMMANDS.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selectedCmd === idx}
                    className={`cmd-tab ${selectedCmd === idx ? 'active' : ''}`}
                    onClick={() => setSelectedCmd(idx)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="cmd-box">
                <span className="cmd-prompt">$</span>
                <code className="cmd-code">{activeCommand.cmd}</code>
                <button
                  type="button"
                  className="cmd-copy-btn"
                  onClick={() => void handleCopyCommand()}
                >
                  {copiedCmd ? '✔ copied' : 'copy'}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section id="workspace-panel" className="cli-section">
          {activeOption === 'extension' ? (
            <div className="terminal-window extension-panel">
              <div className="section-head">
                <div>
                  <span className="section-kicker">&gt; chrome://extensions</span>
                  <h2>Connect normal ChatGPT, Gemini &amp; Claude</h2>
                </div>
                <a
                  className="cmd-copy-btn ext-download-link"
                  href="https://github.com/sanketpadhyal/Mercury"
                  target="_blank"
                  rel="noreferrer"
                >
                  Get from GitHub ↗
                </a>
              </div>

              <div className="ext-steps">
                <div className="term-line">
                  <span className="t-green">1.</span> Clone or download Mercury:{' '}
                  <code>git clone https://github.com/sanketpadhyal/Mercury.git</code>
                </div>
                <div className="term-line">
                  <span className="t-green">2.</span> Start your local bridge: <code>mercury --start</code>
                </div>
                <div className="term-line">
                  <span className="t-green">3.</span> Open <code>chrome://extensions</code> → enable{' '}
                  <strong>Developer mode</strong> → <strong>Load unpacked</strong>
                </div>
                <div className="term-line">
                  <span className="t-green">4.</span> Open regular ChatGPT / Gemini / Claude and
                  click <strong>Sync Codebase</strong>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="section-head">
                <div>
                  <span className="section-kicker">&gt; live_session.log</span>
                  <h2>Watch edits land in real time</h2>
                </div>

                <div className="demo-controls">
                  <button
                    type="button"
                    className={`mode-btn ${demoMode === 'auto' ? 'active' : ''}`}
                    onClick={() => {
                      setDemoMode('auto')
                      setReviewDecision('pending')
                    }}
                  >
                    auto-apply
                  </button>
                  <button
                    type="button"
                    className={`mode-btn ${demoMode === 'review' ? 'active' : ''}`}
                    onClick={() => {
                      setDemoMode('review')
                      setReviewDecision('pending')
                    }}
                  >
                    --review [y/N]
                  </button>
                  <button type="button" className="replay-btn" onClick={replayDemo}>
                    ↻ replay
                  </button>
                </div>
              </div>

              <div className="terminal-window">
                <div className="terminal-body">
                  <div className="term-line">
                    <span className="t-dim">20:56:01</span>{' '}
                    <span className="t-cyan">ℹ</span> Starting local bridge on 127.0.0.1:3333...
                  </div>
                  {demoStep >= 1 && (
                    <div className="term-line">
                      <span className="t-dim">20:56:02</span>{' '}
                      <span className="t-green">✔</span> Live Link:{' '}
                      <span className="t-green-bold">
                        https://swift-frog.trycloudflare.com/mcp
                      </span>
                    </div>
                  )}
                  {demoStep >= 2 && (
                    <>
                      <div className="term-line">
                        <span className="t-dim">20:56:08</span>{' '}
                        <span className="t-cyan">ℹ</span> LLM client connected (session 2c9930d4...)
                      </div>
                      <div className="term-line">
                        <span className="t-dim">20:56:09</span>{' '}
                        <span className="t-magenta">⚡</span> <strong>list_files</strong>{' '}
                        <span className="t-white">(root)</span>
                      </div>
                    </>
                  )}
                  {demoStep >= 3 && (
                    <div className="term-line">
                      <span className="t-dim">20:56:10</span>{' '}
                      <span className="t-magenta">⚡</span> <strong>read_file</strong>{' '}
                      <span className="t-white">src/routes/health.ts:1-24</span>
                    </div>
                  )}
                  {demoStep >= 4 && (
                    <>
                      <div className="term-line">
                        <span className="t-dim">20:56:12</span>{' '}
                        <span className="t-magenta">⚡</span> <strong>apply_edit</strong>{' '}
                        <span className="t-white">src/routes/health.ts</span>
                      </div>

                      <pre className="diff-block">
                        <span className="diff-file">--- a/src/routes/health.ts</span>
                        {'\n'}
                        <span className="diff-file">+++ b/src/routes/health.ts</span>
                        {'\n'}
                        <span className="diff-hunk">@@ -4,7 +4,9 @@</span>
                        {'\n'}
                        <span className="diff-ctx"> export function getHealth() {'{'}</span>
                        {'\n'}
                        <span className="diff-del">-  return {'{'} ok: true {'}'}</span>
                        {'\n'}
                        <span className="diff-add">+  return {'{'}</span>
                        {'\n'}
                        <span className="diff-add">+    ok: true,</span>
                        {'\n'}
                        <span className="diff-add">+    uptime: process.uptime(),</span>
                        {'\n'}
                        <span className="diff-add">+  {'}'}</span>
                        {'\n'}
                        <span className="diff-ctx"> {'}'}</span>
                      </pre>

                      {demoMode === 'auto' ? (
                        <div className="term-line">
                          <span className="t-dim">20:56:12</span>{' '}
                          <span className="t-green">✔</span> Updated src/routes/health.ts
                        </div>
                      ) : (
                        <div className="review-prompt-row">
                          <span className="t-yellow">
                            Apply this edit to src/routes/health.ts? [y/N]
                          </span>
                          {reviewDecision === 'pending' ? (
                            <span className="review-actions">
                              <button
                                type="button"
                                className="yn-btn yn-yes"
                                onClick={() => setReviewDecision('approved')}
                              >
                                y (apply)
                              </button>
                              <button
                                type="button"
                                className="yn-btn yn-no"
                                onClick={() => setReviewDecision('rejected')}
                              >
                                n (reject)
                              </button>
                            </span>
                          ) : reviewDecision === 'approved' ? (
                            <span className="t-green">y → ✔ Updated src/routes/health.ts</span>
                          ) : (
                            <span className="t-yellow">n → ⚠ Edit rejected by user in CLI.</span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </section>

        <section id="tools" className="cli-section">
          <div className="section-head">
            <div>
              <span className="section-kicker">&gt; tools/list</span>
              <h2>4 focused MCP tools</h2>
            </div>
          </div>

          <div className="tools-grid">
            {MCP_TOOLS.map((tool) => (
              <article key={tool.name} className="tool-card">
                <div className="tool-card-top">
                  <span className="tool-bolt">⚡</span>
                  <h3 className="tool-name">{tool.name}</h3>
                  <code className="tool-sig">{tool.sig}</code>
                </div>
                <p className="tool-desc">{tool.desc}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="flags" className="cli-section">
          <div className="section-head">
            <div>
              <span className="section-kicker">&gt; mercury --help</span>
              <h2>CLI flags</h2>
            </div>
          </div>

          <div className="flags-box">
            {CLI_FLAGS.map((item) => (
              <div key={item.flag} className="flag-row">
                <code className="flag-name">{item.flag}</code>
                <span className="flag-desc">{item.desc}</span>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="cli-footer">
        <div className="cli-footer-inner">
          <span>mercury_ · MIT open source · zero storage · zero auth</span>
          <button
            type="button"
            className="footer-frog-btn"
            onClick={triggerFrogJump}
          >
            {mood.face} hop ({tapCount})
          </button>
        </div>
      </footer>
    </div>
  )
}
