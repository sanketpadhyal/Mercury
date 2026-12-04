#!/usr/bin/env node
import http from 'node:http'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import readline from 'node:readline/promises'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { stdin as input, stdout as output } from 'node:process'
import { MERCURY_CONFIG } from '../src/config.js'

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[38;2;126;231;135m',
  yellow: '\x1b[33m',
  cyan: '\x1b[38;2;121;192;255m',
  magenta: '\x1b[38;2;210;168;255m',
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

const DEFAULT_IGNORES = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.DS_Store'])
const BLOCKED_FILES = [/^\.git(\/|$)/, /^\.env($|\.)/i]
const LOGO_PATH = new URL('../src/assets/logo.png', import.meta.url)

function getTerminalSize() {
  return {
    rows: Math.max(12, process.stdout.rows || 24),
    cols: Math.max(40, process.stdout.columns || 80),
  }
}

function getLogoSize(termRows, termCols) {
  if (termRows <= 16 || termCols < 56) return { cols: 12, rows: 5 }
  if (termRows <= 24 || termCols < 88) return { cols: 16, rows: 7 }
  return { cols: 22, rows: 10 }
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

function decodePngRgba(fileUrl) {
  const buf = fsSync.readFileSync(fileUrl)
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  if (buf[24] !== 8 || buf[25] !== 6) {
    throw new Error('Unsupported PNG format')
  }

  const idatChunks = []
  let offset = 8
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    if (type === 'IDAT') idatChunks.push(buf.subarray(offset + 8, offset + 8 + len))
    if (type === 'IEND') break
    offset += 12 + len
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks))
  const bpp = 4
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)

  const paeth = (a, b, c) => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }

  let pos = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++]
    const rowStart = y * stride
    for (let x = 0; x < stride; x++) {
      const val = raw[pos++]
      const a = x >= bpp ? out[rowStart + x - bpp] : 0
      const b = y > 0 ? out[rowStart - stride + x] : 0
      const c = y > 0 && x >= bpp ? out[rowStart - stride + x - bpp] : 0
      let decoded = val
      if (filter === 1) decoded = (val + a) & 0xff
      else if (filter === 2) decoded = (val + b) & 0xff
      else if (filter === 3) decoded = (val + ((a + b) >> 1)) & 0xff
      else if (filter === 4) decoded = (val + paeth(a, b, c)) & 0xff
      out[rowStart + x] = decoded
    }
  }

  return { width, height, data: out }
}

function renderLogoHalfBlocks(cols, rows) {
  try {
    const img = decodePngRgba(LOGO_PATH)
    const sw = 120
    const sh = 112
    const mask = new Uint8Array(sw * sh)
    const grid = new Uint8Array(sw * sh * 3)

    let minX = sw
    let minY = sh
    let maxX = 0
    let maxY = 0

    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const sx = Math.min(img.width - 1, Math.floor((x / sw) * img.width))
        const sy = Math.min(img.height - 1, Math.floor((y / sh) * img.height))
        const si = (sy * img.width + sx) * 4
        const di = (y * sw + x) * 3
        const a = img.data[si + 3] / 255
        const r = Math.round(img.data[si] * a)
        const g = Math.round(img.data[si + 1] * a)
        const b = Math.round(img.data[si + 2] * a)
        grid[di] = r
        grid[di + 1] = g
        grid[di + 2] = b
        const isTransparent = img.data[si + 3] < 40
        const isCardWhite = r > 225 && g > 230 && b > 225
        if (isTransparent || isCardWhite) {
          mask[y * sw + x] = 1
        } else {
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }

    const bg = new Uint8Array(sw * sh)
    const queue = []
    for (let x = 0; x < sw; x++) {
      if (mask[x]) { bg[x] = 1; queue.push(x) }
      const bot = (sh - 1) * sw + x
      if (mask[bot]) { bg[bot] = 1; queue.push(bot) }
    }
    for (let y = 0; y < sh; y++) {
      const left = y * sw
      const right = y * sw + (sw - 1)
      if (mask[left] && !bg[left]) { bg[left] = 1; queue.push(left) }
      if (mask[right] && !bg[right]) { bg[right] = 1; queue.push(right) }
    }

    for (let head = 0; head < queue.length; head++) {
      const idx = queue[head]
      const x = idx % sw
      const y = (idx - x) / sw
      const neighbors = [
        x > 0 ? idx - 1 : -1,
        x + 1 < sw ? idx + 1 : -1,
        y > 0 ? idx - sw : -1,
        y + 1 < sh ? idx + sw : -1,
      ]
      for (const n of neighbors) {
        if (n >= 0 && !bg[n] && mask[n]) {
          bg[n] = 1
          queue.push(n)
        }
      }
    }

    for (let y = 0; y <= 46; y++) {
      for (let x = 87; x < sw; x++) {
        const idx = y * sw + x
        const di = idx * 3
        const isGreen = grid[di + 1] > grid[di] + 20 && grid[di + 1] > grid[di + 2] + 20
        if (!isGreen && (y < 36 || x > 94)) bg[idx] = 1
      }
    }

    minX = sw
    minY = sh
    maxX = 0
    maxY = 0
    for (let y = 5; y < sh - 5; y++) {
      for (let x = 5; x < sw - 5; x++) {
        if (!bg[y * sw + x]) {
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }

    const hasDrop = cols >= 16
    const cropX = Math.max(0, minX - 1)
    const cropY = Math.max(0, minY - (hasDrop ? 6 : 2))
    const cropW = Math.max(1, maxX - minX + (hasDrop ? 16 : 4))
    const cropH = Math.max(1, maxY - minY + (hasDrop ? 8 : 4))
    const pxHeight = rows * 2

    const palette = {
      B: [42, 56, 46],
      S: [176, 194, 212],
      W: [248, 252, 255],
    }
    const dropMap = new Map()
    if (hasDrop) {
      const cx = cols - 3
      const dropShape = cols >= 20
        ? [
            [cx, 0, 'B'],
            [cx - 1, 1, 'B'], [cx, 1, 'S'], [cx + 1, 1, 'B'],
            [cx - 2, 2, 'B'], [cx - 1, 2, 'S'], [cx, 2, 'S'], [cx + 1, 2, 'S'], [cx + 2, 2, 'B'],
            [cx - 2, 3, 'B'], [cx - 1, 3, 'W'], [cx, 3, 'S'], [cx + 1, 3, 'S'], [cx + 2, 3, 'B'],
            [cx - 1, 4, 'B'], [cx, 4, 'B'], [cx + 1, 4, 'B'],
          ]
        : [
            [cx, 0, 'S'],
            [cx - 1, 1, 'S'], [cx, 1, 'W'], [cx + 1, 1, 'S'],
            [cx - 1, 2, 'S'], [cx, 2, 'S'], [cx + 1, 2, 'S'],
          ]
      for (const [dx, dy, key] of dropShape) {
        if (dx >= 0 && dx < cols && dy >= 0 && dy < pxHeight) {
          dropMap.set(`${dx},${dy}`, palette[key])
        }
      }
    }

    const sampleCrisp = (gx, gy) => {
      const dropPixel = dropMap.get(`${gx},${gy}`)
      if (dropPixel) return dropPixel

      const x0 = Math.floor(cropX + (gx / cols) * cropW)
      const x1 = Math.max(x0 + 1, Math.floor(cropX + ((gx + 1) / cols) * cropW))
      const y0 = Math.floor(cropY + (gy / pxHeight) * cropH)
      const y1 = Math.max(y0 + 1, Math.floor(cropY + ((gy + 1) / pxHeight) * cropH))

      const fg = []
      let total = 0
      for (let y = y0; y < Math.min(sh, y1); y++) {
        for (let x = x0; x < Math.min(sw, x1); x++) {
          total++
          const pIdx = y * sw + x
          if (bg[pIdx]) continue
          const di = pIdx * 3
          fg.push([grid[di], grid[di + 1], grid[di + 2]])
        }
      }

      if (fg.length < total * 0.35) return [0, 0, 0]

      const pink = fg.filter(([r, g]) => r > 190 && g < 165)
      if (pink.length >= fg.length * 0.22) return [236, 132, 148]

      const white = fg.filter(([r, g, b]) => r > 220 && g > 220 && b > 220)
      if (white.length >= fg.length * 0.35) return [250, 252, 250]

      const dark = fg.filter(([r, g, b]) => r < 70 && g < 80 && b < 70)
      if (dark.length >= fg.length * 0.3) return [36, 50, 38]

      let rs = 0
      let gs = 0
      let bs = 0
      for (const [r, g, b] of fg) {
        rs += r
        gs += g
        bs += b
      }
      return [Math.round(rs / fg.length), Math.round(gs / fg.length), Math.round(bs / fg.length)]
    }

    const lines = []
    for (let row = 0; row < rows; row++) {
      let line = ''
      const topY = row * 2
      const botY = row * 2 + 1
      for (let col = 0; col < cols; col++) {
        const [tr, tg, tb] = sampleCrisp(col, topY)
        const [br, bgc, bb] = sampleCrisp(col, botY)
        line += `\x1b[38;2;${tr};${tg};${tb}m\x1b[48;2;${br};${bgc};${bb}m▀`
      }
      lines.push(`${line}${ANSI.reset}${ANSI.bgBlack}`)
    }
    return lines
  } catch {
    return [
      `${ANSI.green}   ╭──────────╮   ${ANSI.reset}`,
      `${ANSI.green}  │  ◉    ◉  │    ${ANSI.reset}`,
      `${ANSI.green}  │  ╰────╯  │    ${ANSI.reset}`,
      `${ANSI.green}   ╰──────────╯   ${ANSI.reset}`,
    ]
  }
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
  for (let i = 0; i < logoLines.length; i++) {
    if (startRow + i <= termRows) {
      buf += `\x1b[${startRow + i};3H${ANSI.bgBlack}${logoLines[i]}`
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

  if (subview === 'setup') {
    const setupLines = [
      `${ANSI.green}${ANSI.bold}SETUP MERCURY${ANSI.reset}`,
      `${ANSI.white}${fitLine(`Workspace: ${rootDir}`, textWidth)}${ANSI.reset}`,
      `${ANSI.white}${fitLine('No .mercury file found in this directory.', textWidth)}${ANSI.reset}`,
      `${ANSI.dim}${fitLine('Press Enter to create .mercury & continue (Esc to go back)', textWidth)}${ANSI.reset}`,
    ]
    for (const line of setupLines) {
      if (row > termRows) break
      buf += `\x1b[${row};3H${ANSI.bgBlack}${line}`
      row++
    }
    buf += ANSI.syncEnd
    process.stdout.write(buf)
    return
  }

  if (subview === 'extension') {
    const extLines = [
      `${ANSI.green}${ANSI.bold}DOWNLOAD EXTENSION (Chrome / Chromium)${ANSI.reset}`,
      `${ANSI.white}${fitLine('1. Clone: https://github.com/sanketpadhyal/Mercury', textWidth)}${ANSI.reset}`,
      `${ANSI.white}${fitLine('2. Open chrome://extensions & enable Developer Mode', textWidth)}${ANSI.reset}`,
      `${ANSI.white}${fitLine('3. Click "Load unpacked" -> select extension folder', textWidth)}${ANSI.reset}`,
      `${ANSI.white}${fitLine('4. Start Mercury Server and open ChatGPT / Gemini / Claude', textWidth)}${ANSI.reset}`,
      `${ANSI.dim}${fitLine('Press Enter or Esc to return...', textWidth)}${ANSI.reset}`,
    ]
    for (const line of extLines) {
      if (row > termRows) break
      buf += `\x1b[${row};3H${ANSI.bgBlack}${line}`
      row++
    }
    buf += ANSI.syncEnd
    process.stdout.write(buf)
    return
  }

  const aboutText =
    'Mercury is an open-source CLI that connects your local codebase to ChatGPT or any LLM with real-time context and live colored diffs in your terminal.'
  const aboutLines = wrapText(aboutText, textWidth)
  const options = initialized
    ? [
        { label: 'Start Server', hint: 'local MCP & HTTP bridge (auto-apply)' },
        { label: 'Start Server (--review)', hint: 'confirm [y/N] before edits' },
        { label: 'Download Extension', hint: 'connect ChatGPT / Gemini / Claude web' },
        { label: 'Exit', hint: 'quit mercury' },
      ]
    : [{ label: 'Setup Mercury', hint: 'initialize .mercury in this directory' }]

  const neededRowsForOptions = options.length + 2
  const maxAboutLines = Math.max(1, termRows - row - neededRowsForOptions)

  if (row <= termRows - neededRowsForOptions) {
    buf += `\x1b[${row};3H${ANSI.bgBlack}${ANSI.cyan}${ANSI.bold}ABOUT US${ANSI.reset}${ANSI.bgBlack}`
    row++
    for (const line of aboutLines.slice(0, maxAboutLines)) {
      if (row > termRows - neededRowsForOptions) break
      buf += `\x1b[${row};3H${ANSI.bgBlack}${ANSI.white}${line}${ANSI.reset}`
      row++
    }
    if (!compact && row <= termRows - neededRowsForOptions) {
      row++
    }
  }

  if (row <= termRows) {
    buf += `\x1b[${row};3H${ANSI.bgBlack}${ANSI.cyan}${ANSI.bold}OPTIONS${ANSI.reset}${ANSI.bgBlack}`
    row++
  }

  for (let i = 0; i < options.length; i++) {
    if (row > termRows) break
    const active = i === selectedIdx
    const prefixPlain = active ? '› ' : '  '
    const labelPlain = `[${i + 1}] ${options[i].label}`
    const hintPlain = ` — ${options[i].hint}`
    const prefix = active ? `${ANSI.green}${ANSI.bold}› ` : `${ANSI.dim}  `
    const title = active ? `${ANSI.green}${ANSI.bold}${labelPlain}` : `${ANSI.white}${labelPlain}`
    const remaining = termCols - 4 - prefixPlain.length - labelPlain.length
    const hint = remaining > 10 ? `${ANSI.dim}${fitLine(hintPlain, remaining)}${ANSI.reset}` : ANSI.reset
    buf += `\x1b[${row};3H${ANSI.bgBlack}${prefix}${title}${hint}`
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

  let buf = ANSI.syncStart + ANSI.bgBlack
  for (let i = 0; i < logoLines.length; i++) {
    if (2 + i <= termRows) {
      buf += `\x1b[${2 + i};3H${ANSI.bgBlack}${logoLines[i]}`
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

async function listFiles(rootDir, subDir = '', maxFiles = 500) {
  const start = subDir ? resolveSafe(rootDir, subDir).absPath : rootDir
  const files = []

  async function walk(dir) {
    if (files.length >= maxFiles) return
    const entries = await fs.readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= maxFiles) break
      if (DEFAULT_IGNORES.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile()) {
        files.push(path.relative(rootDir, full).split(path.sep).join('/'))
      }
    }
  }

  await walk(start)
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
  const files = await listFiles(rootDir, '', 1000)
  const matches = []
  const re = isRegex ? new RegExp(query, 'i') : null
  const needle = String(query).toLowerCase()

  for (const file of files) {
    if (matches.length >= maxMatches) break
    try {
      const abs = path.join(rootDir, file)
      const stat = await fs.stat(abs)
      if (stat.size > 512 * 1024) continue
      const text = await fs.readFile(abs, 'utf8')
      if (text.includes('\0')) continue
      const lines = text.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const hit = re ? re.test(lines[i]) : lines[i].toLowerCase().includes(needle)
        if (hit) {
          matches.push(`${file}:${i + 1}: ${lines[i].trimEnd()}`)
          if (matches.length >= maxMatches) break
        }
      }
    } catch {
      void 0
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

async function applyEdit(rootDir, { path: relPath, edits, newContent }, reviewMode) {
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
      if (!updated.includes(edit.search)) {
        throw new Error(`Search block not found in "${rel}": ${String(edit.search).slice(0, 80)}`)
      }
      updated = updated.replace(edit.search, edit.replace)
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
  const msg = exists ? `Updated ${rel}` : `Created ${rel}`
  log('✔', ANSI.green, msg)
  return { applied: true, message: msg }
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
]

async function handleJsonRpc(rootDir, reviewMode, msg) {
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

    try {
      let text = ''
      if (name === 'list_files') {
        log('⚡', ANSI.magenta, `list_files ${args.directory ? `(${args.directory})` : '(root)'}`)
        const files = await listFiles(rootDir, args.directory, args.maxFiles)
        text = files.length > 0 ? files.join('\n') : 'No files found.'
      } else if (name === 'read_file') {
        log('⚡', ANSI.magenta, `read_file ${args.path}`)
        const res = await readWorkspaceFile(rootDir, args.path, args.startLine, args.endLine)
        text = `File: ${res.path} (${res.totalLines} lines)\n\n${res.content}`
      } else if (name === 'search_code') {
        log('⚡', ANSI.magenta, `search_code "${args.query}"`)
        const matches = await searchCode(rootDir, args.query, Boolean(args.isRegex))
        text = matches.length > 0 ? matches.join('\n') : `No matches for "${args.query}".`
      } else if (name === 'apply_edit') {
        log('⚡', ANSI.magenta, `apply_edit ${args.path}`)
        const res = await applyEdit(rootDir, args, reviewMode)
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
    req.on('data', (c) => chunks.push(c))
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

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, mcp-session-id')
    res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')

    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          name: MERCURY_CONFIG.cli,
          version: MERCURY_CONFIG.version,
          status: 'running',
          workspace: rootDir,
          mcpEndpoint: MERCURY_CONFIG.mcpPath,
        })
      )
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
        const sid = req.headers['mcp-session-id'] || randomUUID()
        if (body?.method === 'initialize') {
          res.setHeader('mcp-session-id', sid)
          log('ℹ', ANSI.cyan, `LLM client connected (session ${String(sid).slice(0, 8)}...)`)
        }
        const reply = await handleJsonRpc(rootDir, reviewMode, body)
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
