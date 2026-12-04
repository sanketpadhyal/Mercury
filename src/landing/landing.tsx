import { useCallback, useEffect, useRef, useState } from 'react'
import logo from '../assets/logo.png'
import { MERCURY_CONFIG } from '../config.js'
import './landing.css'

interface BurstParticle {
  id: number
  text: string
  x: number
  y: number
  color: string
}

const FROG_MOODS = [
  { face: '^‿^', text: 'ribbit! live socket warm & ready' },
  { face: '(*^▽^*)', text: 'boing! hopping into your codebase' },
  { face: '( •̀ ω •́ )✧', text: 'paste the /mcp link in chatgpt!' },
  { face: '(づ｡◕‿‿◕｡)づ', text: 'zero storage. zero auth. 100% local.' },
  { face: 'ദ്ദി(ᵔᗜᵔ)', text: 'watching files & streaming diffs live' },
  { face: '＼(＾O＾)／', text: 'mega ribbit! any MCP LLM welcome' },
]

const BURST_GLYPHS = [
  { text: '^‿^', color: '#7ee787' },
  { text: 'ribbit!', color: '#7ee787' },
  { text: '✨', color: '#fde68a' },
  { text: '💧', color: '#a5b4fc' },
  { text: '*boing!*', color: '#f48fb1' },
  { text: '⚡', color: '#7ee787' },
  { text: '♥', color: '#f48fb1' },
]

const INSTALL_COMMANDS = MERCURY_CONFIG.commands
const MCP_TOOLS = MERCURY_CONFIG.tools
const CLI_FLAGS = MERCURY_CONFIG.flags

export default function Landing() {
  const [tapCount, setTapCount] = useState(0)
  const [isJumping, setIsJumping] = useState(false)
  const [isMegaJump, setIsMegaJump] = useState(false)
  const [moodIndex, setMoodIndex] = useState(0)
  const [particles, setParticles] = useState<BurstParticle[]>([])

  const [selectedCmd, setSelectedCmd] = useState(0)
  const [copiedCmd, setCopiedCmd] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)

  const [demoMode, setDemoMode] = useState<'auto' | 'review'>('auto')
  const [reviewDecision, setReviewDecision] = useState<'pending' | 'approved' | 'rejected'>('pending')
  const [demoStep, setDemoStep] = useState(4)
  const [bootPhase, setBootPhase] = useState<'typing' | 'clearing' | 'open'>('typing')
  const [typedCmdLen, setTypedCmdLen] = useState(0)

  const jumpTimerRef = useRef<number | null>(null)
  const particleIdRef = useRef(0)
  const bootCommand = 'clear && mercury'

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
    return () => {
      if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (bootPhase === 'typing') {
      if (typedCmdLen < bootCommand.length) {
        const t = window.setTimeout(() => setTypedCmdLen((n) => n + 1), 32)
        return () => window.clearTimeout(t)
      }
      const t = window.setTimeout(() => setBootPhase('clearing'), 160)
      return () => window.clearTimeout(t)
    }
    if (bootPhase === 'clearing') {
      const t = window.setTimeout(() => {
        setBootPhase('open')
        setIsJumping(true)
        window.setTimeout(() => setIsJumping(false), 680)
      }, 220)
      return () => window.clearTimeout(t)
    }
  }, [bootPhase, typedCmdLen, bootCommand.length])

  const replayBoot = () => {
    setTypedCmdLen(0)
    setBootPhase('typing')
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

  const handleCopyCommand = async () => {
    const cmd = INSTALL_COMMANDS[selectedCmd].cmd
    try {
      await navigator.clipboard.writeText(cmd)
    } catch {
      void 0
    }
    setCopiedCmd(true)
    window.setTimeout(() => setCopiedCmd(false), 1600)
  }

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText('https://swift-frog.trycloudflare.com/mcp')
    } catch {
      void 0
    }
    setCopiedLink(true)
    window.setTimeout(() => setCopiedLink(false), 1600)
  }

  const mood = FROG_MOODS[moodIndex]
  const activeCommand = INSTALL_COMMANDS[selectedCmd]

  return (
    <div className={`cli-page boot-${bootPhase}`}>
      {bootPhase !== 'open' && (
        <div
          className={`terminal-boot-screen ${bootPhase === 'clearing' ? 'is-clearing' : ''}`}
          role="status"
          aria-label="Opening Mercury CLI"
        >
          <div className="boot-prompt-line">
            <span className="boot-path">~/your-project</span>{' '}
            <span className="boot-dollar">$</span>{' '}
            <span className="boot-typed">{bootCommand.slice(0, typedCmdLen)}</span>
            <span className="boot-block-cursor" aria-hidden="true" />
          </div>
          {bootPhase === 'clearing' && (
            <div className="boot-status-line">clearing terminal · launching mercury...</div>
          )}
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
              [clear &amp;&amp; mercury]
            </button>
            <a href="#demo">[demo]</a>
            <a href="#tools">[tools]</a>
            <a href="#flags">[flags]</a>
            <span className="live-pill">
              <span className="live-dot" />
              local mcp
            </span>
          </nav>
        </div>
      </header>

      <main className="cli-main">
        <section className="cli-welcome-box" aria-label="Mercury CLI Welcome">
          <div className="welcome-box-border-label">
            <span>╭─ mercury v0.1.0 </span>
            <span className="muted-tag">· zero auth · open source</span>
          </div>

          <div className="welcome-grid">
            <div className="mascot-stage">
              <button
                type="button"
                className={`mascot-button ${isJumping ? 'is-jumping' : ''} ${
                  isMegaJump ? 'is-mega' : ''
                }`}
                onClick={triggerFrogJump}
                aria-label="Tap Mercury frog mascot to make it smile and jump"
              >
                <span className="mascot-glow" aria-hidden="true" />
                <span className="mascot-frame">
                  <img
                    src={logo}
                    alt="Mercury mascot"
                    className="mascot-img"
                    draggable={false}
                  />
                </span>

                <span
                  className={`mascot-emote-badge ${isJumping ? 'visible' : ''}`}
                  aria-hidden="true"
                >
                  {mood.face}
                </span>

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

              <div className="mascot-caption">
                <span className="tap-hint">
                  {tapCount === 0
                    ? '👆 tap frog to jump'
                    : `hops: ${tapCount} ${isMegaJump ? '★ mega boing!' : '· tap again'}`}
                </span>
              </div>
            </div>

            <div className="welcome-info">
              <div className="brand-row">
                <h1 className="brand-title">
                  mercury<span className="cursor-underscore">_</span>
                </h1>
                <span className="brand-badge">MCP Bridge</span>
              </div>

              <p className="brand-subtitle">
                your codebase, live for any MCP LLM — ChatGPT, Claude, Cursor &amp; more.
              </p>

              <div className="frog-speech-line" role="status" aria-live="polite">
                <span className="speech-face">{mood.face}</span>
                <span className="speech-text">{mood.text}</span>
              </div>

              <div className="cli-meta-table">
                <div className="meta-row">
                  <span className="meta-key">workspace</span>
                  <span className="meta-val">~/Desktop/your-project</span>
                </div>
                <div className="meta-row">
                  <span className="meta-key">live link</span>
                  <span className="meta-val meta-link">
                    <span>https://swift-frog.trycloudflare.com/mcp</span>
                    <button
                      type="button"
                      className="inline-copy-btn"
                      onClick={handleCopyLink}
                    >
                      {copiedLink ? '✔ copied' : 'copy'}
                    </button>
                  </span>
                </div>
                <div className="meta-row">
                  <span className="meta-key">storage</span>
                  <span className="meta-val meta-green">
                    none · runs 100% locally with zero auth
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="cli-prompt-strip">
            <div className="cmd-tabs" role="tablist" aria-label="Install modes">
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
                onClick={handleCopyCommand}
              >
                {copiedCmd ? '✔ copied' : 'copy command'}
              </button>
            </div>
          </div>
        </section>

        <section className="cli-flow" aria-label="How it works">
          <div className="flow-card">
            <span className="flow-step">01 / RUN</span>
            <h2>Start in any folder</h2>
            <p>
              Run <code>mercury</code> locally. No config files, no database, no sign-up.
            </p>
          </div>
          <div className="flow-card">
            <span className="flow-step">02 / LINK</span>
            <h2>Connect any LLM</h2>
            <p>
              Paste the live <code>/mcp</code> URL into ChatGPT, Claude, Cursor, or Windsurf.
            </p>
          </div>
          <div className="flow-card">
            <span className="flow-step">03 / WATCH</span>
            <h2>Live diffs in CLI</h2>
            <p>
              Every read, search, and file edit streams into your terminal with colored diffs.
            </p>
          </div>
        </section>

        <section id="demo" className="cli-section">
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
                <span className="t-cyan">ℹ</span> Opening live Cloudflare quick tunnel...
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
