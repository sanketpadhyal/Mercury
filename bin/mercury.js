#!/usr/bin/env node
import http from 'node:http'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { stdin as input, stdout as output } from 'node:process'
import { MERCURY_CONFIG } from '../src/config.js'
import {
  createSharedMemory,
  buildProjectProfile,
  buildHandoffPrompt,
  parseLlmResponseEdits,
  createIgnoreFilter,
  readEntireDirectory,
} from '../src/mercury-skills/index.js'

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[38;2;126;231;135m',
  yellow: '\x1b[33m',
  cyan: '\x1b[38;2;121;192;255m',
  magenta: '\x1b[38;2;210;168;255m',
  silver: '\x1b[38;2;166;178;192m',
  white: '\x1b[38;2;230;237;243m',
  bgBlack: '\x1b[48;2;0;0;0m',
  clearAll: '\x1b[3J\x1b[2J\x1b[H',
  enterAltScreen: '\x1b[?1049h',
  exitAltScreen: '\x1b[?1049l',
  disableAltScroll: '\x1b[?1007l',
  restoreAltScroll: '\x1b[?1007h',
  enableMouse: '\x1b[?1000h\x1b[?1006h',
  disableMouse: '\x1b[?1000l\x1b[?1006l',
  syncStart: '\x1b[?2026h',
  syncEnd: '\x1b[?2026l',
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
}

const BLOCKED_FILES = [/^\.git(\/|$)/, /^\.env($|\.)/i]
const LOGO_PATH = new URL('../src/assets/logo.png', import.meta.url)

function getTerminalSize() {
  return {
    rows: Math.max(12, process.stdout.rows || 24),
    cols: Math.max(40, process.stdout.columns || 80),
  }
}

function getLogoSize(termRows, termCols) {
  if (termRows <= 16 || termCols < 56) return { cols: 16, rows: 7 }
  return { cols: 22, rows: 10 }
}

let detectedInlineProto = null

function supportsInlineImage() {
  if (detectedInlineProto) return detectedInlineProto
  if (process.argv.includes('--image')) return 'iterm2'
  const tp = process.env.TERM_PROGRAM || ''
  if (process.env.KITTY_WINDOW_ID || process.env.TERM === 'xterm-kitty' || tp === 'ghostty') {
    return 'kitty'
  }
  if (tp === 'iTerm.app' || tp === 'WezTerm' || tp === 'WarpTerminal') {
    return 'iterm2'
  }
  return null
}

function detectInlineImageProtocol() {
  if (supportsInlineImage()) return Promise.resolve(supportsInlineImage())
  if (!process.stdin.isTTY || !process.stdout.isTTY) return Promise.resolve(null)

  return new Promise((resolve) => {
    let buffer = ''
    let settled = false
    const done = (proto) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      process.stdin.off('data', onData)
      try {
        process.stdin.setRawMode(false)
      } catch {
        void 0
      }
      if (proto) detectedInlineProto = proto
      resolve(proto)
    }

    const onData = (chunk) => {
      buffer += chunk.toString('utf8')
      if (buffer.includes('\x1b_Gi=31;OK')) {
        done('kitty')
      } else if (new RegExp(`${String.fromCharCode(27)}\\[\\?[0-9;]*4[;c]`).test(buffer)) {
        done('iterm2')
      }
    }

    const timer = setTimeout(() => done(null), 80)
    try {
      process.stdin.setRawMode(true)
      process.stdin.resume()
      process.stdin.on('data', onData)
      process.stdout.write('\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[c')
    } catch {
      done(null)
    }
  })
}

function getInlineLogoSequence(cols, rows, proto) {
  try {
    const b64 = fsSync.readFileSync(LOGO_PATH).toString('base64')
    if (proto === 'kitty') {
      const chunkSize = 4096
      let out = ''
      for (let i = 0; i < b64.length; i += chunkSize) {
        const chunk = b64.slice(i, i + chunkSize)
        const more = i + chunkSize < b64.length ? 1 : 0
        out += i === 0
          ? `\x1b_Ga=T,f=100,c=${cols},r=${rows},q=2,m=${more};${chunk}\x1b\\`
          : `\x1b_Gm=${more};${chunk}\x1b\\`
      }
      return out
    }
    return `\x1b]1337;File=inline=1;width=${cols};height=${rows};preserveAspectRatio=1:${b64}\x07`
  } catch {
    return ''
  }
}

function wrapText(text, maxWidth) {
  const words = text.split(/\s+/)
  const lines = []
  let current = ''
  for (const w of words) {
    if (!current) {
      current = w
    } else if (current.length + 1 + w.length <= maxWidth) {
      current += ' ' + w
    } else {
      lines.push(current)
      current = w
    }
  }
  if (current) lines.push(current)
  return lines
}

function fitLine(text, maxLen) {
  if (maxLen <= 0) return ''
  return text.length > maxLen ? text.slice(0, Math.max(0, maxLen - 1)) + '…' : text
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function log(icon, color, text) {
  const ts = new Date().toLocaleTimeString()
  console.log(`${ANSI.bgBlack}${ANSI.dim}${ts}${ANSI.reset}${ANSI.bgBlack} ${color}${icon}${ANSI.reset}${ANSI.bgBlack} ${text}${ANSI.reset}`)
}

function renderLogoHalfBlocks(cols, rows) {
  const sprite = [
    '   ................   ',
    '  ..................  ',
    ' ................#... ',
    ' ...............#S#.. ',
    ' ....####..####.#SS#. ',
    ' ...#G##G##G##G#WSS#. ',
    ' ...#WDW#GG#WDW#SSSS# ',
    ' ...##W##GG##W##.###. ',
    ' ..#GGGGGGGGGGGGGG#.. ',
    ' ..#GGPPGGGGGGPPGG#.. ',
    ' ..#GPPGGGGGGGGPPG#.. ',
    ' ..#GGGGGGGGGGGGGG#.. ',
    ' ...#GGGG#GG#GGGG#... ',
    ' ...#GGGGG##GGGGG#... ',
    ' ....#GGGGGGGGGG#.... ',
    ' .....##GGGGGG##..... ',
    ' .......######....... ',
    '  ..................  ',
    '   ................   ',
    '    ..............    ',
  ]
  const palette = {
    ' ': [0, 0, 0],
    '.': [0, 0, 0],
    '#': [56, 82, 62],
    D: [24, 34, 26],
    G: [144, 213, 140],
    P: [238, 134, 150],
    S: [176, 194, 212],
    W: [255, 255, 255],
  }

  const pxHeight = rows * 2
  const sampleSprite = (px, py) => {
    const sy = Math.min(sprite.length - 1, Math.floor(((py + 0.5) / pxHeight) * sprite.length))
    const sx = Math.min(sprite[0].length - 1, Math.floor(((px + 0.5) / cols) * sprite[0].length))
    return palette[sprite[sy][sx]] || [0, 0, 0]
  }

  const lines = []
  for (let row = 0; row < rows; row++) {
    let line = ''
    const topY = row * 2
    const botY = row * 2 + 1
    for (let col = 0; col < cols; col++) {
      const [tr, tg, tb] = sampleSprite(col, topY)
      const [br, bgc, bb] = sampleSprite(col, botY)
      line += `\x1b[48;2;${tr};${tg};${tb}m\x1b[38;2;${br};${bgc};${bb}m▄`
    }
    lines.push(`${line}${ANSI.reset}${ANSI.bgBlack}`)
  }
  return lines
}

function clearTerminalPureBlack() {
  const { rows, cols } = getTerminalSize()
  const blank = `${ANSI.bgBlack}${' '.repeat(cols)}${ANSI.reset}`
  let out = ANSI.syncStart + ANSI.bgBlack + ANSI.clearAll
  for (let r = 1; r <= rows; r++) {
    out += `\x1b[${r};1H${blank}`
  }
  out += '\x1b[H' + ANSI.bgBlack + ANSI.syncEnd
  process.stdout.write(out)
}

function moveLogoFrame(logoLines, logoCols, prev, next, subtitle = '') {
  let buf = ANSI.syncStart + ANSI.bgBlack
  const blank = ' '.repeat(logoCols)
  if (prev) {
    for (let i = 0; i < logoLines.length; i++) {
      buf += `\x1b[${Math.max(1, prev.row + i)};${Math.max(1, prev.col)}H${ANSI.bgBlack}${blank}`
    }
    if (prev.hasSub) {
      buf += `\x1b[${Math.max(1, prev.row + logoLines.length + 1)};${Math.max(1, prev.col)}H${ANSI.bgBlack}${blank}`
    }
  }
  for (let i = 0; i < logoLines.length; i++) {
    buf += `\x1b[${Math.max(1, next.row + i)};${Math.max(1, next.col)}H${ANSI.bgBlack}${logoLines[i]}`
  }
  if (subtitle) {
    const subCol = Math.max(1, next.col + Math.max(0, Math.floor((logoCols - 8) / 2)))
    buf += `\x1b[${Math.max(1, next.row + logoLines.length + 1)};${subCol}H${ANSI.bgBlack}${subtitle}`
  }
  buf += ANSI.syncEnd
  process.stdout.write(buf)
}

async function playSplashToTopLeft() {
  const { rows: termRows, cols: termCols } = getTerminalSize()
  const { cols: logoCols, rows: logoRows } = getLogoSize(termRows, termCols)
  const logoLines = renderLogoHalfBlocks(logoCols, logoRows)
  const centerRow = Math.max(2, Math.floor((termRows - logoLines.length - 2) / 2))
  const centerCol = Math.max(3, Math.floor((termCols - logoCols) / 2))
  const targetRow = 2
  const targetCol = 3
  const title = `${ANSI.bold}${ANSI.white}mercury${ANSI.green}_${ANSI.reset}${ANSI.bgBlack}`

  process.stdout.write(ANSI.enterAltScreen + ANSI.disableAltScroll + ANSI.hideCursor)
  clearTerminalPureBlack()

  let prev = null
  const show = (row, col, sub) => {
    const next = { row, col, hasSub: Boolean(sub) }
    moveLogoFrame(logoLines, logoCols, prev, next, sub)
    prev = next
  }

  show(centerRow, centerCol, title)
  await sleep(340)
  show(Math.max(1, centerRow - 1), centerCol, title)
  await sleep(110)
  show(centerRow, centerCol, title)
  await sleep(240)

  const steps = 8
  for (let s = 1; s <= steps; s++) {
    const t = s / steps
    const ease = 1 - Math.pow(1 - t, 3)
    const r = Math.round(centerRow + (targetRow - centerRow) * ease)
    const c = Math.round(centerCol + (targetCol - centerCol) * ease)
    show(r, c, s < 3 ? title : '')
    await sleep(40)
  }
}

function hasMercuryFile(rootDir) {
  return fsSync.existsSync(path.join(rootDir, '.mercury'))
}

async function writeMercuryFile(rootDir) {
  const target = path.join(rootDir, '.mercury')
  await fs.writeFile(
    target,
    JSON.stringify({ version: MERCURY_CONFIG.version, initializedAt: new Date().toISOString() }, null, 2) + '\n',
    'utf8'
  )
}

function renderHomeMenu(rootDir, selectedIdx, subview) {
  const { rows: termRows, cols: termCols } = getTerminalSize()
  const { cols: logoCols, rows: logoRows } = getLogoSize(termRows, termCols)
  const logoLines = renderLogoHalfBlocks(logoCols, logoRows)
  const initialized = hasMercuryFile(rootDir)

  let buf = ANSI.syncStart + ANSI.bgBlack
  const blank = `${ANSI.bgBlack}${' '.repeat(termCols)}${ANSI.reset}`
  for (let r = 1; r <= termRows; r++) {
    buf += `\x1b[${r};1H${blank}`
  }

  const compact = termRows <= 20
  const startRow = compact ? 1 : 2
  const inlineProto = supportsInlineImage()
  const inlineSeq = inlineProto ? getInlineLogoSequence(logoCols, logoRows, inlineProto) : ''
  if (inlineSeq) {
    buf += `\x1b[${startRow};3H${inlineSeq}`
  } else {
    for (let i = 0; i < logoLines.length; i++) {
      if (startRow + i <= termRows) {
        buf += `\x1b[${startRow + i};3H${ANSI.bgBlack}${logoLines[i]}`
      }
    }
  }

  const infoCol = 3 + logoCols + 3
  const rightAvail = Math.max(16, termCols - infoCol - 1)
  const titleRow = startRow + Math.max(0, Math.floor(logoRows / 2) - 2)
  const hintNav = initialized ? '↑/↓ + Enter or press 1–4' : 'Enter or 1 to setup · q to quit'
  const devPrefix = 'developed by Sanket Padhyal · '
  const devSite = 'sanketpadhyal.in'
  const devFull = devPrefix + devSite
  const devRendered =
    rightAvail >= devFull.length
      ? `${ANSI.dim}${devPrefix}${ANSI.reset}${ANSI.bgBlack}${ANSI.cyan}\x1b]8;;https://sanketpadhyal.in\x07${devSite}\x1b]8;;\x07${ANSI.reset}`
      : `${ANSI.dim}${fitLine(devFull, rightAvail)}${ANSI.reset}`
  buf += `\x1b[${titleRow};${infoCol}H${ANSI.bgBlack}${ANSI.bold}${ANSI.white}mercury${ANSI.green}_${ANSI.reset}${ANSI.bgBlack} ${ANSI.dim}v${MERCURY_CONFIG.version}${ANSI.reset}`
  if (titleRow + 1 <= termRows) {
    buf += `\x1b[${titleRow + 1};${infoCol}H${ANSI.bgBlack}${devRendered}`
  }
  const hintRow = compact ? titleRow + 2 : titleRow + 3
  if (hintRow <= termRows) {
    buf += `\x1b[${hintRow};${infoCol}H${ANSI.bgBlack}${ANSI.dim}${fitLine(hintNav, rightAvail)}${ANSI.reset}`
  }

  let row = startRow + logoLines.length + (compact ? 1 : 2)
  const textWidth = Math.max(24, termCols - 5)
  const cardWidth = Math.max(28, Math.min(72, textWidth))
  const innerWidth = cardWidth - 6
  const borderCol = '\x1b[38;2;42;62;50m'
  const cardBg = '\x1b[48;2;7;10;9m'

  const drawCard = (tagPlain, tagRendered, entries) => {
    const topFill = Math.max(0, cardWidth - 3 - tagPlain.length)
    buf += `\x1b[${row};3H${cardBg}${borderCol}╭─ ${tagRendered} ${borderCol}${'─'.repeat(topFill)}╮${ANSI.reset}`
    row++
    for (const { plain, styled } of entries) {
      if (row >= termRows) break
      const pad = ' '.repeat(Math.max(0, innerWidth - plain.length))
      buf += `\x1b[${row};3H${cardBg}${borderCol}│  ${styled}${cardBg}${pad}  ${borderCol}│${ANSI.reset}`
      row++
    }
    if (row <= termRows) {
      buf += `\x1b[${row};3H${cardBg}${borderCol}╰${'─'.repeat(Math.max(0, cardWidth - 2))}╯${ANSI.reset}`
      row++
    }
  }

  if (subview === 'setup') {
    const dirVal = fitLine(rootDir, Math.max(10, innerWidth - 12))
    const statusPlain = 'missing .mercury manifest'
    const actionPlain = ' Enter  Initialize .mercury    Esc  Back'
    const entries = [
      {
        plain: `directory   ${dirVal}`,
        styled: `\x1b[38;2;115;130;142mdirectory   ${ANSI.cyan}${dirVal}${ANSI.reset}`,
      },
      {
        plain: `status      ${statusPlain}`,
        styled: `\x1b[38;2;115;130;142mstatus      \x1b[38;2;238;134;150m${statusPlain}${ANSI.reset}`,
      },
      { plain: '', styled: '' },
      {
        plain: actionPlain,
        styled: `\x1b[48;2;126;231;135m\x1b[38;2;0;0;0m${ANSI.bold} Enter ${ANSI.reset}${cardBg} ${ANSI.white}${ANSI.bold}Initialize .mercury${ANSI.reset}${cardBg}   \x1b[48;2;22;22;34m${ANSI.magenta} Esc ${ANSI.reset}${cardBg} ${ANSI.silver}Back${ANSI.reset}`,
      },
    ]
    drawCard(' ◆ setup workspace ', `\x1b[38;2;238;134;150m◆ ${ANSI.magenta}${ANSI.bold}setup workspace`, entries)
    buf += ANSI.syncEnd
    process.stdout.write(buf)
    return
  }

  if (subview === 'extension') {
    const steps = [
      ['1', 'Clone github.com/sanketpadhyal/Mercury'],
      ['2', 'Open chrome://extensions & enable Developer Mode'],
      ['3', 'Click "Load unpacked" -> select src/browser-extention'],
      ['4', 'Start Mercury & open ChatGPT / Claude / Gemini / Grok'],
    ]
    const entries = steps.map(([num, text]) => {
      const clipped = fitLine(text, Math.max(10, innerWidth - 5))
      return {
        plain: ` ${num}   ${clipped}`,
        styled: `\x1b[48;2;22;22;34m${ANSI.magenta} ${num} ${ANSI.reset}${cardBg}  ${ANSI.silver}${clipped}${ANSI.reset}`,
      }
    })
    entries.push({ plain: '', styled: '' })
    entries.push({
      plain: ' Enter / Esc  Return to commands',
      styled: `\x1b[48;2;126;231;135m\x1b[38;2;0;0;0m${ANSI.bold} Enter / Esc ${ANSI.reset}${cardBg} ${ANSI.white}Return to commands${ANSI.reset}`,
    })
    drawCard(' ◆ browser extension ', `\x1b[38;2;238;134;150m◆ ${ANSI.cyan}${ANSI.bold}browser extension`, entries)
    buf += ANSI.syncEnd
    process.stdout.write(buf)
    return
  }

  const options = initialized
    ? [
      { label: 'Start Server', hint: 'local MCP & HTTP bridge (auto-apply)' },
      { label: 'Start Server (--review)', hint: 'confirm [y/N] before edits' },
      { label: 'Download Extension', hint: 'connect ChatGPT / Gemini / Claude web' },
      { label: 'Exit', hint: 'quit mercury' },
    ]
    : [{ label: 'Setup Mercury', hint: 'initialize .mercury in this directory' }]

  const neededRowsForOptions = options.length + 2
  if (!initialized && row + 3 <= termRows - neededRowsForOptions) {
    const rawLines = wrapText(
      'Connect your codebase to ChatGPT or any Chatbot like Claude Grok with zero auth & live colored diffs streaming straight to your terminal.',
      innerWidth
    )
    const maxBodyLines = Math.max(1, termRows - row - neededRowsForOptions - 2)
    const styleBody = (str) =>
      str
        .replace(/ChatGPT or any Chatbot like Claude Grok|ChatGPT|Claude|Grok/g, (m) => `${ANSI.cyan}${m}${ANSI.silver}`)
        .replace('zero auth', `\x1b[38;2;238;134;150mzero auth${ANSI.silver}`)
        .replace('live colored diffs', `${ANSI.green}live colored diffs${ANSI.silver}`)

    const entries = rawLines.slice(0, maxBodyLines).map((line) => ({
      plain: line,
      styled: `${ANSI.silver}${styleBody(line)}${ANSI.reset}`,
    }))
    drawCard(' mercury · local mcp bridge ', `${ANSI.bold}${ANSI.white}mercury ${ANSI.green}· local mcp bridge`, entries)
    if (!compact && row <= termRows - neededRowsForOptions) {
      row++
    }
  }

  if (row <= termRows) {
    const ruleLen = Math.max(4, Math.min(44, textWidth - 11))
    const rule = `${'\x1b[38;2;46;58;50m'}${'─'.repeat(ruleLen)}`
    buf += `\x1b[${row};3H${ANSI.bgBlack}\x1b[38;2;238;134;150m◆ ${ANSI.magenta}${ANSI.bold}COMMANDS ${rule}${ANSI.reset}${ANSI.bgBlack}`
    row++
  }

  const pillWidth = Math.max(24, Math.min(72, textWidth))
  for (let i = 0; i < options.length; i++) {
    if (row > termRows) break
    const active = i === selectedIdx
    const rowBg = active ? '\x1b[48;2;14;32;22m' : ANSI.bgBlack
    const badge = active
      ? `\x1b[48;2;126;231;135m\x1b[38;2;0;0;0m${ANSI.bold} ${i + 1} ${ANSI.reset}${rowBg}`
      : `\x1b[48;2;22;22;34m${ANSI.magenta} ${i + 1} ${ANSI.reset}${rowBg}`
    const pointer = active ? `${ANSI.green}${ANSI.bold}▸ ` : '  '
    const labelText = ` ${options[i].label}`
    const hintText = ` · ${options[i].hint}`
    const prefixLen = 2 + 3 + labelText.length
    const availHint = Math.max(0, pillWidth - prefixLen - 1)
    const clippedHint = availHint > 6 ? fitLine(hintText, availHint) : ''
    const titleColor = active ? `${ANSI.bold}\x1b[38;2;255;255;255m` : ANSI.silver
    const hintColor = active ? '\x1b[38;2;148;216;176m' : '\x1b[38;2;104;116;128m'
    const usedLen = prefixLen + clippedHint.length
    const pad = active ? ' '.repeat(Math.max(0, pillWidth - usedLen)) : ''
    buf += `\x1b[${row};3H${rowBg}${pointer}${badge}${titleColor}${labelText}${hintColor}${clippedHint}${pad}${ANSI.reset}`
    row++
  }

  buf += ANSI.syncEnd
  process.stdout.write(buf)
}

function promptInteractiveMenu(rootDir) {
  return new Promise((resolve) => {
    let selected = 0
    let subview = 'menu'

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true)
    }
    if (process.stdout.isTTY) {
      process.stdout.write(ANSI.disableAltScroll + ANSI.enableMouse)
    }
    process.stdin.resume()
    process.stdin.setEncoding('utf8')

    renderHomeMenu(rootDir, selected, subview)

    const onResize = () => {
      renderHomeMenu(rootDir, selected, subview)
    }
    process.stdout.on('resize', onResize)

    const finish = (choice) => {
      process.stdout.off('resize', onResize)
      process.stdin.off('data', onData)
      if (process.stdout.isTTY) {
        process.stdout.write(ANSI.disableMouse)
      }
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false)
      }
      process.stdin.pause()
      resolve(choice)
    }

    const onData = async (key) => {
      if (key.startsWith('\u001b[<') || key.startsWith('\u001b[M')) {
        return
      }
      if (key === '\u0003' || key === 'q') {
        finish('exit')
        return
      }

      if (subview === 'setup') {
        if (key === '\r' || key === '\n') {
          await writeMercuryFile(rootDir)
          subview = 'menu'
          selected = 0
          renderHomeMenu(rootDir, selected, subview)
        } else if (key === '\u001b') {
          subview = 'menu'
          renderHomeMenu(rootDir, selected, subview)
        }
        return
      }

      if (subview === 'extension') {
        if (key === '\r' || key === '\n' || key === '\u001b') {
          subview = 'menu'
          renderHomeMenu(rootDir, selected, subview)
        }
        return
      }

      if (!hasMercuryFile(rootDir)) {
        if (key === '1' || key === '\r' || key === '\n') {
          subview = 'setup'
          renderHomeMenu(rootDir, selected, subview)
        }
        return
      }

      if (key === '\u001b[A' || key === 'k') {
        selected = (selected + 3) % 4
        renderHomeMenu(rootDir, selected, subview)
      } else if (key === '\u001b[B' || key === 'j') {
        selected = (selected + 1) % 4
        renderHomeMenu(rootDir, selected, subview)
      } else if (key === '1') {
        finish('start')
      } else if (key === '2') {
        finish('review')
      } else if (key === '3') {
        subview = 'extension'
        renderHomeMenu(rootDir, selected, subview)
      } else if (key === '4') {
        finish('exit')
      } else if (key === '\r' || key === '\n') {
        if (selected === 0) finish('start')
        else if (selected === 1) finish('review')
        else if (selected === 2) {
          subview = 'extension'
          renderHomeMenu(rootDir, selected, subview)
        } else finish('exit')
      }
    }

    process.stdin.on('data', onData)
  })
}

function renderServerHeader({ rootDir, localUrl, reviewMode, publicUrl }) {
  clearTerminalPureBlack()
  const { rows: termRows, cols: termCols } = getTerminalSize()
  const { cols: logoCols, rows: logoRows } = getLogoSize(termRows, termCols)
  const logoLines = renderLogoHalfBlocks(logoCols, logoRows)

  const inlineProto = supportsInlineImage()
  const inlineSeq = inlineProto ? getInlineLogoSequence(logoCols, logoRows, inlineProto) : ''
  let buf = ANSI.syncStart + ANSI.bgBlack
  if (inlineSeq) {
    buf += `\x1b[2;3H${inlineSeq}`
  } else {
    for (let i = 0; i < logoLines.length; i++) {
      if (2 + i <= termRows) {
        buf += `\x1b[${2 + i};3H${ANSI.bgBlack}${logoLines[i]}`
      }
    }
  }

  const infoCol = 3 + logoCols + 3
  const avail = Math.max(18, termCols - infoCol - 1)
  const infoLines = [
    `${ANSI.bold}${ANSI.white}mercury${ANSI.green}_${ANSI.reset}${ANSI.bgBlack} ${ANSI.dim}v${MERCURY_CONFIG.version}${ANSI.reset}`,
    `${ANSI.dim}workspace:${ANSI.reset}${ANSI.bgBlack} ${ANSI.white}${fitLine(rootDir, Math.max(10, avail - 11))}${ANSI.reset}`,
    `${ANSI.dim}mode:${ANSI.reset}${ANSI.bgBlack}      ${reviewMode ? `${ANSI.yellow}review [y/N]${ANSI.reset}` : `${ANSI.green}auto-apply${ANSI.reset}`}`,
    `${ANSI.dim}local mcp:${ANSI.reset}${ANSI.bgBlack} ${ANSI.cyan}${fitLine(localUrl, Math.max(10, avail - 11))}${ANSI.reset}`,
    publicUrl ? `${ANSI.dim}live link:${ANSI.reset}${ANSI.bgBlack} ${ANSI.green}${ANSI.bold}${fitLine(publicUrl, Math.max(10, avail - 11))}${ANSI.reset}` : '',
    `${ANSI.dim}${fitLine('Waiting for LLM activity... (Ctrl+C to stop)', avail)}${ANSI.reset}`,
  ].filter((line, idx) => idx !== 4 || Boolean(line))

  for (let i = 0; i < infoLines.length; i++) {
    if (2 + i <= termRows) {
      buf += `\x1b[${2 + i};${infoCol}H${ANSI.bgBlack}${infoLines[i]}\x1b[K`
    }
  }

  const logStartRow = Math.min(termRows, 2 + Math.max(logoLines.length, infoLines.length) + 1)
  buf += `\x1b[${logStartRow};1H${ANSI.bgBlack}${ANSI.syncEnd}`
  process.stdout.write(buf)
}

function parseArgs(argv) {
  const args = {
    port: MERCURY_CONFIG.defaultPort,
    dir: process.cwd(),
    review: false,
    noTunnel: false,
    startDirect: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-p' || arg === '--port') {
      const n = Number(argv[++i])
      if (!Number.isNaN(n) && n > 0) args.port = n
      args.startDirect = true
    } else if (arg === '-d' || arg === '--dir') {
      const d = argv[++i]
      if (d) args.dir = d
      args.startDirect = true
    } else if (arg === '-r' || arg === '--review') {
      args.review = true
      args.startDirect = true
    } else if (arg === '--no-tunnel') {
      args.noTunnel = true
      args.startDirect = true
    } else if (arg === '--start') {
      args.startDirect = true
    } else if (arg === '-v' || arg === '--version') {
      console.log(`${MERCURY_CONFIG.cli} v${MERCURY_CONFIG.version}`)
      process.exit(0)
    } else if (arg === '-h' || arg === '--help') {
      console.log(`\n${MERCURY_CONFIG.cli} v${MERCURY_CONFIG.version} — ${MERCURY_CONFIG.description}\n`)
      console.log(`Usage:\n  ${MERCURY_CONFIG.cli} [options]\n`)
      console.log('Options:')
      for (const f of MERCURY_CONFIG.flags) {
        console.log(`  ${f.flag.padEnd(22)} ${f.desc}`)
      }
      console.log('')
      process.exit(0)
    }
  }

  return args
}

function resolveSafe(rootDir, relPath) {
  const cleaned = String(relPath || '').replace(/^\/+/, '')
  const absPath = path.resolve(rootDir, cleaned)
  const rel = path.relative(rootDir, absPath)

  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Access denied: "${relPath}" is outside the workspace.`)
  }

  const posixRel = rel.split(path.sep).join('/')
  for (const re of BLOCKED_FILES) {
    if (re.test(posixRel) || re.test(path.basename(posixRel))) {
      throw new Error(`Access denied: "${posixRel}" is protected.`)
    }
  }

  return { absPath, rel: posixRel }
}

const fileIndexCache = new Map()

function invalidateFileCache(rootDir) {
  fileIndexCache.delete(rootDir)
}

async function listFiles(rootDir, subDir = '', maxFiles = 10000) {
  const cap = Math.min(25000, Math.max(1, Number(maxFiles) || 10000))
  if (!subDir) {
    const cached = fileIndexCache.get(rootDir)
    if (cached && Date.now() - cached.at < 3000 && cached.cap >= cap) {
      return cached.files.slice(0, cap)
    }
  }

  const start = subDir ? resolveSafe(rootDir, subDir).absPath : rootDir
  const shouldIgnore = await createIgnoreFilter(rootDir)
  const files = []
  const queue = [start]

  while (queue.length > 0 && files.length < cap) {
    const batch = queue.splice(0, 16)
    const dirResults = await Promise.all(
      batch.map(async (dir) => {
        try {
          const entries = await fs.readdir(dir, { withFileTypes: true })
          entries.sort((a, b) => a.name.localeCompare(b.name))
          return { dir, entries }
        } catch {
          return { dir, entries: [] }
        }
      })
    )

    for (const { dir, entries } of dirResults) {
      for (const entry of entries) {
        if (files.length >= cap) break
        const full = path.join(dir, entry.name)
        const relPosix = path.relative(rootDir, full).split(path.sep).join('/')
        if (shouldIgnore(relPosix, entry.isDirectory())) continue
        if (entry.isDirectory()) {
          queue.push(full)
        } else if (entry.isFile()) {
          files.push(relPosix)
        }
      }
    }
  }

  files.sort((a, b) => a.localeCompare(b))
  if (!subDir) {
    fileIndexCache.set(rootDir, { files, cap, at: Date.now() })
  }
  return files
}

async function readWorkspaceFile(rootDir, relPath, startLine = 1, endLine) {
  const { absPath, rel } = resolveSafe(rootDir, relPath)
  const raw = await fs.readFile(absPath, 'utf8')
  const lines = raw.split('\n')
  const start = Math.max(1, Number(startLine) || 1)
  const end = endLine ? Math.min(lines.length, Number(endLine)) : lines.length
  const numbered = lines
    .slice(start - 1, end)
    .map((line, i) => `${start + i}: ${line}`)
    .join('\n')
  return { path: rel, totalLines: lines.length, content: numbered }
}

async function searchCode(rootDir, query, isRegex = false, maxMatches = 80) {
  const files = await listFiles(rootDir, '', 5000)
  const matches = []
  const re = isRegex ? new RegExp(query, 'i') : null
  const needle = String(query).toLowerCase()

  for (let i = 0; i < files.length && matches.length < maxMatches; i += 20) {
    const batch = files.slice(i, i + 20)
    const hitsPerFile = await Promise.all(
      batch.map(async (file) => {
        try {
          const abs = path.join(rootDir, file)
          const stat = await fs.stat(abs)
          if (stat.size > 256 * 1024) return []
          const text = await fs.readFile(abs, 'utf8')
          if (text.includes('\0')) return []
          const lines = text.split('\n')
          const localHits = []
          for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
            const hit = re ? re.test(lines[lineIdx]) : lines[lineIdx].toLowerCase().includes(needle)
            if (hit) {
              localHits.push(`${file}:${lineIdx + 1}: ${lines[lineIdx].trimEnd()}`)
              if (localHits.length >= 25) break
            }
          }
          return localHits
        } catch {
          return []
        }
      })
    )
    for (const fileHits of hitsPerFile) {
      for (const h of fileHits) {
        matches.push(h)
        if (matches.length >= maxMatches) break
      }
      if (matches.length >= maxMatches) break
    }
  }
  return matches
}

function printSimpleDiff(relPath, before, after) {
  console.log(`\n${ANSI.bgBlack}${ANSI.bold}--- a/${relPath}${ANSI.reset}`)
  console.log(`${ANSI.bgBlack}${ANSI.bold}+++ b/${relPath}${ANSI.reset}`)
  const aLines = before.split('\n')
  const bLines = after.split('\n')
  const max = Math.max(aLines.length, bLines.length)
  for (let i = 0; i < max; i++) {
    const a = aLines[i]
    const b = bLines[i]
    if (a === b) continue
    if (a !== undefined) console.log(`${ANSI.bgBlack}${ANSI.red}- ${a}${ANSI.reset}`)
    if (b !== undefined) console.log(`${ANSI.bgBlack}${ANSI.green}+ ${b}${ANSI.reset}`)
  }
  console.log('')
}

function replaceWithFallback(content, search, replace) {
  if (content.includes(search)) {
    return content.replace(search, replace)
  }
  const normContent = content.replace(/\r\n/g, '\n')
  const normSearch = search.replace(/\r\n/g, '\n')
  if (normContent.includes(normSearch)) {
    return normContent.replace(normSearch, replace)
  }
  const contentLines = normContent.split('\n')
  const searchLines = normSearch.split('\n').map((l) => l.trimEnd())
  for (let i = 0; i <= contentLines.length - searchLines.length; i++) {
    let allMatch = true
    for (let j = 0; j < searchLines.length; j++) {
      if (contentLines[i + j].trimEnd() !== searchLines[j]) {
        allMatch = false
        break
      }
    }
    if (allMatch) {
      const before = contentLines.slice(0, i)
      const after = contentLines.slice(i + searchLines.length)
      return [...before, replace, ...after].join('\n')
    }
  }

  const trimmedSearch = searchLines.map((l) => l.trim())
  if (trimmedSearch.some((l) => l.length > 0)) {
    for (let i = 0; i <= contentLines.length - trimmedSearch.length; i++) {
      let allMatch = true
      for (let j = 0; j < trimmedSearch.length; j++) {
        if (contentLines[i + j].trim() !== trimmedSearch[j]) {
          allMatch = false
          break
        }
      }
      if (allMatch) {
        const before = contentLines.slice(0, i)
        const after = contentLines.slice(i + trimmedSearch.length)
        return [...before, replace, ...after].join('\n')
      }
    }
  }
  return null
}

async function applyEdit(rootDir, { path: relPath, edits, newContent }, reviewMode, undoStack) {
  const { absPath, rel } = resolveSafe(rootDir, relPath)
  let exists = true
  let original = ''
  try {
    original = await fs.readFile(absPath, 'utf8')
  } catch {
    exists = false
  }

  let updated = original
  if (newContent !== undefined) {
    updated = newContent
  } else if (Array.isArray(edits) && edits.length > 0) {
    if (!exists) throw new Error(`File "${rel}" does not exist. Provide "newContent" to create it.`)
    for (const edit of edits) {
      const next = replaceWithFallback(updated, String(edit.search), String(edit.replace))
      if (next === null) {
        throw new Error(`Search block not found in "${rel}": ${String(edit.search).slice(0, 80)}`)
      }
      updated = next
    }
  } else {
    throw new Error('Provide either "edits" or "newContent".')
  }

  if (original === updated) {
    return { applied: false, message: 'No changes detected.' }
  }

  printSimpleDiff(rel, original, updated)

  if (reviewMode) {
    const rl = readline.createInterface({ input, output })
    try {
      const answer = await rl.question(`${ANSI.yellow}Apply this edit to ${rel}? [y/N] ${ANSI.reset}`)
      if (answer.trim().toLowerCase() !== 'y') {
        log('⚠', ANSI.yellow, `Rejected edit to ${rel}`)
        return { applied: false, message: 'Edit rejected by user in CLI.' }
      }
    } finally {
      rl.close()
    }
  }

  await fs.mkdir(path.dirname(absPath), { recursive: true })
  await fs.writeFile(absPath, updated, 'utf8')
  invalidateFileCache(rootDir)
  if (Array.isArray(undoStack)) {
    undoStack.push({ path: rel, existedBefore: exists, previousContent: original })
    if (undoStack.length > 50) undoStack.shift()
  }
  const msg = exists ? `Updated ${rel}` : `Created ${rel}`
  log('✔', ANSI.green, msg)
  return { applied: true, message: msg }
}

async function undoLastEdit(rootDir, undoStack) {
  if (!undoStack || undoStack.length === 0) {
    return { undone: false, message: 'Nothing to undo.' }
  }
  const entry = undoStack.pop()
  const { absPath, rel } = resolveSafe(rootDir, entry.path)
  if (!entry.existedBefore) {
    await fs.rm(absPath, { force: true })
    invalidateFileCache(rootDir)
    log('↩', ANSI.yellow, `Removed ${rel} (undo)`)
    return { undone: true, path: rel, message: `Removed ${rel}` }
  }
  await fs.mkdir(path.dirname(absPath), { recursive: true })
  await fs.writeFile(absPath, entry.previousContent, 'utf8')
  invalidateFileCache(rootDir)
  log('↩', ANSI.yellow, `Reverted ${rel} (undo)`)
  return { undone: true, path: rel, message: `Reverted ${rel}` }
}

const TOOL_DEFINITIONS = [
  {
    name: 'list_files',
    description: MERCURY_CONFIG.tools[0].desc,
    inputSchema: {
      type: 'object',
      properties: {
        directory: { type: 'string' },
        maxFiles: { type: 'number' },
      },
    },
  },
  {
    name: 'read_file',
    description: MERCURY_CONFIG.tools[1].desc,
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string' },
        startLine: { type: 'number' },
        endLine: { type: 'number' },
      },
    },
  },
  {
    name: 'search_code',
    description: MERCURY_CONFIG.tools[2].desc,
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        isRegex: { type: 'boolean' },
      },
    },
  },
  {
    name: 'apply_edit',
    description: MERCURY_CONFIG.tools[3].desc,
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string' },
        llm: { type: 'string' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            required: ['search', 'replace'],
            properties: {
              search: { type: 'string' },
              replace: { type: 'string' },
            },
          },
        },
        newContent: { type: 'string' },
      },
    },
  },
  {
    name: 'get_shared_context',
    description: MERCURY_CONFIG.tools[4].desc,
    inputSchema: {
      type: 'object',
      properties: {
        llm: { type: 'string' },
        task: { type: 'string' },
        maxChars: { type: 'number' },
      },
    },
  },
  {
    name: 'save_shared_context',
    description: MERCURY_CONFIG.tools[5].desc,
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string' },
        decision: { type: 'string' },
        note: { type: 'string' },
        llm: { type: 'string' },
      },
    },
  },
  {
    name: 'undo_edit',
    description: MERCURY_CONFIG.tools[6].desc,
    inputSchema: {
      type: 'object',
      properties: {
        llm: { type: 'string' },
      },
    },
  },
]

async function buildLiveContext(rootDir, memory, targetLlm, maxChars = 180000) {
  const files = await listFiles(rootDir, '', 10000)
  const profile = await buildProjectProfile(rootDir, files)
  const memorySnapshot = await memory.getSnapshot()
  const allFilesContent = await readEntireDirectory({
    rootDir,
    files,
    memorySnapshot,
    maxTotalChars: Math.min(400000, Math.max(8000, Number(maxChars) || 180000)),
  })
  return {
    profile,
    files,
    memory: memorySnapshot,
    allFilesContent,
    prompt: buildHandoffPrompt({
      profile,
      files,
      memorySnapshot,
      targetLlm,
      allFilesContent,
    }),
  }
}

async function handleJsonRpc(rootDir, reviewMode, memory, undoStack, llmLabel, msg) {
  const { id, method, params } = msg ?? {}

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: MERCURY_CONFIG.cli, version: MERCURY_CONFIG.version },
      },
    }
  }

  if (method === 'notifications/initialized') {
    return null
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} }
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } }
  }

  if (method === 'tools/call') {
    const name = params?.name
    const args = params?.arguments ?? {}
    const actor = String(args.llm || llmLabel || 'llm').trim()
    const tag = `${ANSI.cyan}[${actor}]${ANSI.reset}${ANSI.bgBlack} `

    try {
      let text = ''
      if (name === 'list_files') {
        log('⚡', ANSI.magenta, `${tag}list_files ${args.directory ? `(${args.directory})` : '(root)'}`)
        const files = await listFiles(rootDir, args.directory, args.maxFiles)
        text = files.length > 0 ? files.join('\n') : 'No files found.'
      } else if (name === 'read_file') {
        log('⚡', ANSI.magenta, `${tag}read_file ${args.path}`)
        const res = await readWorkspaceFile(rootDir, args.path, args.startLine, args.endLine)
        await memory.recordRead({ path: res.path, llm: actor })
        text = `File: ${res.path} (${res.totalLines} lines)\n\n${res.content}`
      } else if (name === 'search_code') {
        log('⚡', ANSI.magenta, `${tag}search_code "${args.query}"`)
        const matches = await searchCode(rootDir, args.query, Boolean(args.isRegex))
        text = matches.length > 0 ? matches.join('\n') : `No matches for "${args.query}".`
      } else if (name === 'apply_edit') {
        log('⚡', ANSI.magenta, `${tag}apply_edit ${args.path}`)
        const res = await applyEdit(rootDir, args, reviewMode, undoStack)
        if (res.applied) {
          await memory.recordEdit({
            path: args.path,
            llm: actor,
            action: res.message.startsWith('Created') ? 'created' : 'updated',
          })
        }
        text = res.message
      } else if (name === 'get_shared_context') {
        log('⚡', ANSI.magenta, `${tag}get_shared_context`)
        const ctx = await buildLiveContext(rootDir, memory, actor, args.maxChars)
        text = ctx.prompt
      } else if (name === 'save_shared_context') {
        log('⚡', ANSI.magenta, `${tag}save_shared_context`)
        const updated = await memory.update({
          goal: args.goal,
          decision: args.decision,
          note: args.note,
          llm: actor,
        })
        text = JSON.stringify(updated, null, 2)
      } else if (name === 'undo_edit') {
        log('⚡', ANSI.magenta, `${tag}undo_edit`)
        const res = await undoLastEdit(rootDir, undoStack)
        if (res.undone) {
          await memory.recordEdit({ path: res.path, llm: actor, action: 'reverted' })
        }
        text = res.message
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }] },
      }
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      }
    }
  }

  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${method}` },
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    const maxBytes = 10 * 1024 * 1024
    req.on('data', (c) => {
      bytes += c.length
      if (bytes > maxBytes) {
        reject(new Error('Request payload exceeds 10MB limit'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim()
        resolve(raw ? JSON.parse(raw) : undefined)
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

async function startServer({ rootDir, port, reviewMode, noTunnel }) {
  const localUrl = `http://127.0.0.1:${port}${MERCURY_CONFIG.mcpPath}`
  const memory = createSharedMemory(rootDir)
  await memory.load()
  const sessionClients = new Map()
  const undoStack = []
  const sseClients = new Set()
  const shouldIgnore = await createIgnoreFilter(rootDir)
  let broadcastTimer = null

  const pushLiveSnapshot = async () => {
    if (sseClients.size === 0) return
    try {
      const [files, sharedContext] = await Promise.all([
        listFiles(rootDir, '', 10000),
        memory.getSnapshot(),
      ])
      const payload = `event: live\ndata: ${JSON.stringify({
        workspace: rootDir,
        files,
        sharedContext,
      })}\n\n`
      for (const client of sseClients) {
        try {
          client.write(payload)
        } catch {
          sseClients.delete(client)
        }
      }
    } catch {
      void 0
    }
  }

  const scheduleBroadcast = () => {
    if (broadcastTimer) clearTimeout(broadcastTimer)
    broadcastTimer = setTimeout(() => {
      void pushLiveSnapshot()
    }, 90)
  }

  let watcher = null
  try {
    watcher = fsSync.watch(rootDir, { recursive: true }, (_event, filename) => {
      if (filename) {
        const relPosix = String(filename).split(path.sep).join('/')
        if (relPosix !== '.mercury' && shouldIgnore(relPosix, false)) return
      }
      invalidateFileCache(rootDir)
      scheduleBroadcast()
    })
  } catch {
    watcher = null
  }

  const keepaliveTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': ping\n\n')
      } catch {
        sseClients.delete(client)
      }
    }
  }, 15000)

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, mcp-session-id, x-mercury-llm')
    res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')

    if (url.pathname === '/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      })
      sseClients.add(res)
      req.on('close', () => {
        sseClients.delete(res)
      })
      void pushLiveSnapshot()
      return
    }

    if (url.pathname === '/' && req.method === 'GET') {
      const snapshot = await memory.getSnapshot()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          name: MERCURY_CONFIG.cli,
          version: MERCURY_CONFIG.version,
          status: 'running',
          workspace: rootDir,
          mcpEndpoint: MERCURY_CONFIG.mcpPath,
          undoDepth: undoStack.length,
          sharedContext: snapshot,
        })
      )
      return
    }

    if (url.pathname === '/context' && req.method === 'GET') {
      const targetLlm = url.searchParams.get('llm') || 'llm'
      const maxChars = Number(url.searchParams.get('maxChars') || 180000)
      const ctx = await buildLiveContext(rootDir, memory, targetLlm, maxChars)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(ctx))
      return
    }

    if (url.pathname === '/context' && req.method === 'POST') {
      try {
        const body = await readJson(req)
        const updated = await memory.update(body || {})
        log('ℹ', ANSI.cyan, `[${updated.activeLlm}] updated shared context`)
        scheduleBroadcast()
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(updated))
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      }
      return
    }

    if (url.pathname === '/undo' && req.method === 'POST') {
      try {
        const body = await readJson(req)
        const actor = String(body?.llm || req.headers['x-mercury-llm'] || 'user')
        const undone = await undoLastEdit(rootDir, undoStack)
        if (undone.undone) {
          await memory.recordEdit({ path: undone.path, llm: actor, action: 'reverted' })
          scheduleBroadcast()
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(undone))
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      }
      return
    }

    if (url.pathname === '/apply-raw' && req.method === 'POST') {
      try {
        const body = await readJson(req)
        const actor = String(body?.llm || req.headers['x-mercury-llm'] || 'llm')
        const parsedEdits = parseLlmResponseEdits(String(body?.text || ''))
        const outcomes = []
        for (const spec of parsedEdits) {
          log('⚡', ANSI.magenta, `${ANSI.cyan}[${actor}]${ANSI.reset}${ANSI.bgBlack} apply_edit ${spec.path}`)
          const resEdit = await applyEdit(rootDir, spec, reviewMode, undoStack)
          if (resEdit.applied) {
            await memory.recordEdit({
              path: spec.path,
              llm: actor,
              action: resEdit.message.startsWith('Created') ? 'created' : 'updated',
            })
          }
          outcomes.push({ path: spec.path, ...resEdit })
        }
        scheduleBroadcast()
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ count: outcomes.length, outcomes }))
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      }
      return
    }

    if (url.pathname !== MERCURY_CONFIG.mcpPath) {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: `Not found. Use ${MERCURY_CONFIG.mcpPath}` }))
      return
    }

    if (req.method === 'POST') {
      try {
        const body = await readJson(req)
        const sid = String(req.headers['mcp-session-id'] || randomUUID())
        if (body?.method === 'initialize') {
          const clientName = body?.params?.clientInfo?.name || req.headers['x-mercury-llm'] || 'mcp-client'
          sessionClients.set(sid, String(clientName))
          res.setHeader('mcp-session-id', sid)
          log('ℹ', ANSI.cyan, `[${clientName}] connected (session ${sid.slice(0, 8)}...)`)
        }
        const sessionClient = sessionClients.get(sid) || req.headers['x-mercury-llm'] || 'mcp-client'
        const reply = await handleJsonRpc(rootDir, reviewMode, memory, undoStack, sessionClient, body)
        if (body?.method === 'tools/call') {
          scheduleBroadcast()
        }
        if (reply === null) {
          res.writeHead(202)
          res.end()
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(reply))
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      }
      return
    }

    res.writeHead(405, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Method not allowed' }))
  })

  await new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })

  let tunnelProc = null
  const shutdown = () => {
    clearInterval(keepaliveTimer)
    if (broadcastTimer) clearTimeout(broadcastTimer)
    if (watcher) watcher.close()
    for (const client of sseClients) {
      try {
        client.end()
      } catch {
        void 0
      }
    }
    if (process.stdout.isTTY) {
      process.stdout.write(ANSI.disableMouse + ANSI.restoreAltScroll + ANSI.showCursor + ANSI.exitAltScreen + ANSI.reset)
    } else {
      process.stdout.write(ANSI.reset + '\n')
    }
    if (tunnelProc) tunnelProc.kill()
    server.close(() => process.exit(0))
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  renderServerHeader({ rootDir, localUrl, reviewMode })

  if (noTunnel) return

  let publicUrl = null
  try {
    tunnelProc = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    publicUrl = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 4000)
      const onChunk = (chunk) => {
        const match = chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)
        if (match) {
          clearTimeout(timer)
          resolve(`${match[0]}${MERCURY_CONFIG.mcpPath}`)
        }
      }
      tunnelProc.stdout.on('data', onChunk)
      tunnelProc.stderr.on('data', onChunk)
      tunnelProc.on('error', () => {
        clearTimeout(timer)
        resolve(null)
      })
    })
  } catch {
    publicUrl = null
  }

  if (publicUrl) {
    log('✔', ANSI.green, `Live link: ${ANSI.bold}${publicUrl}${ANSI.reset}`)
  } else {
    log('⚠', ANSI.yellow, 'cloudflared not found on PATH — running locally (install: brew install cloudflared)')
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const rootDir = path.resolve(args.dir)
  const isTty = Boolean(process.stdout.isTTY)

  const cleanupTty = () => {
    if (isTty) {
      if (process.stdin.isTTY) {
        try {
          process.stdin.setRawMode(false)
        } catch {
          void 0
        }
      }
      process.stdout.write(ANSI.disableMouse + ANSI.restoreAltScroll + ANSI.showCursor + ANSI.exitAltScreen + ANSI.reset)
    }
  }

  const exitClean = () => {
    cleanupTty()
    process.exit(0)
  }

  process.once('SIGINT', exitClean)
  process.once('SIGTERM', exitClean)

  if (!isTty || args.startDirect) {
    if (isTty) {
      await detectInlineImageProtocol()
      await playSplashToTopLeft()
      process.stdout.write(ANSI.showCursor)
    }
    process.off('SIGINT', exitClean)
    process.off('SIGTERM', exitClean)
    await startServer({
      rootDir,
      port: args.port,
      reviewMode: args.review,
      noTunnel: args.noTunnel,
    })
    return
  }

  await detectInlineImageProtocol()
  await playSplashToTopLeft()
  const choice = await promptInteractiveMenu(rootDir)

  if (choice === 'exit') {
    cleanupTty()
    process.exit(0)
  }

  process.off('SIGINT', exitClean)
  process.off('SIGTERM', exitClean)
  process.stdout.write(ANSI.showCursor)
  await startServer({
    rootDir,
    port: args.port,
    reviewMode: choice === 'review' || args.review,
    noTunnel: args.noTunnel,
  })
}

main().catch((err) => {
  if (process.stdout.isTTY) {
    process.stdout.write(ANSI.showCursor + ANSI.exitAltScreen + ANSI.reset)
  }
  console.error(`${ANSI.red}Error:${ANSI.reset} ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
