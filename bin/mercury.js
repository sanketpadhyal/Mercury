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
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
}

const DEFAULT_IGNORES = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.DS_Store'])
const BLOCKED_FILES = [/^\.git(\/|$)/, /^\.env($|\.)/i]
const LOGO_PATH = new URL('../src/assets/logo.png', import.meta.url)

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
  const bitDepth = buf[24]
  const colorType = buf[25]
  if (bitDepth !== 8 || colorType !== 6) {
    throw new Error('Unsupported PNG format for terminal logo')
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

function renderLogoHalfBlocks(cols = 26, rows = 12) {
  try {
    const img = decodePngRgba(LOGO_PATH)
    const pxHeight = rows * 2
    const lines = []

    const sample = (gx, gy) => {
      const sx = Math.min(img.width - 1, Math.floor((gx / cols) * img.width))
      const sy = Math.min(img.height - 1, Math.floor((gy / pxHeight) * img.height))
      const i = (sy * img.width + sx) * 4
      const alpha = img.data[i + 3] / 255
      const r = Math.round(img.data[i] * alpha)
      const g = Math.round(img.data[i + 1] * alpha)
      const b = Math.round(img.data[i + 2] * alpha)
      return [r, g, b]
    }

    for (let row = 0; row < rows; row++) {
      let line = ''
      const topY = row * 2
      const botY = row * 2 + 1
      for (let col = 0; col < cols; col++) {
        const [tr, tg, tb] = sample(col, topY)
        const [br, bg, bb] = sample(col, botY)
        line += `\x1b[38;2;${tr};${tg};${tb}m\x1b[48;2;${br};${bg};${bb}m▀`
      }
      lines.push(`${line}${ANSI.reset}${ANSI.bgBlack}`)
    }
    return lines
  } catch {
    return [
      `${ANSI.green}   ╭──────────╮   ${ANSI.reset}`,
      `${ANSI.green}  │  ◉    ◉  │ 💧 ${ANSI.reset}`,
      `${ANSI.green}  │  " ‿ "   │    ${ANSI.reset}`,
      `${ANSI.green}   ╰──────────╯   ${ANSI.reset}`,
    ]
  }
}

function clearTerminalPureBlack() {
  const rows = process.stdout.rows || 40
  const cols = process.stdout.columns || 100
  const blank = `${ANSI.bgBlack}${' '.repeat(cols)}${ANSI.reset}`
  let out = ANSI.bgBlack + ANSI.clearAll
  for (let r = 1; r <= rows; r++) {
    out += `\x1b[${r};1H${blank}`
  }
  out += '\x1b[H' + ANSI.bgBlack
  process.stdout.write(out)
}

async function playOpenAnimation({ rootDir, localUrl, reviewMode, publicUrl }) {
  const logoLines = renderLogoHalfBlocks(26, 12)
  const isTty = Boolean(process.stdout.isTTY)

  const infoLines = [
    '',
    `${ANSI.bold}${ANSI.white}mercury${ANSI.green}_${ANSI.reset}${ANSI.bgBlack} ${ANSI.dim}v${MERCURY_CONFIG.version}${ANSI.reset}`,
    `${ANSI.dim}your codebase, live for any MCP LLM${ANSI.reset}`,
    '',
    `${ANSI.green}^‿^${ANSI.reset}${ANSI.bgBlack} ${ANSI.white}ribbit! live socket ready${ANSI.reset}`,
    '',
    `${ANSI.dim}workspace:${ANSI.reset}${ANSI.bgBlack} ${ANSI.white}${rootDir}${ANSI.reset}`,
    `${ANSI.dim}mode:${ANSI.reset}${ANSI.bgBlack}      ${reviewMode ? `${ANSI.yellow}review [y/N]${ANSI.reset}` : `${ANSI.green}auto-apply${ANSI.reset}`}`,
    `${ANSI.dim}local mcp:${ANSI.reset}${ANSI.bgBlack} ${ANSI.cyan}${localUrl}${ANSI.reset}`,
    publicUrl
      ? `${ANSI.dim}live link:${ANSI.reset}${ANSI.bgBlack} ${ANSI.green}${ANSI.bold}${publicUrl}${ANSI.reset}`
      : `${ANSI.dim}storage:${ANSI.reset}${ANSI.bgBlack}   ${ANSI.green}none · zero auth · 100% local${ANSI.reset}`,
    '',
    `${ANSI.dim}Waiting for LLM activity... (Ctrl+C to stop)${ANSI.reset}`,
  ]

  const renderFrame = (startRow, visibleRows, typedTitleLen) => {
    const total = Math.max(logoLines.length, infoLines.length)
    let buf = ANSI.bgBlack
    for (let r = 1; r < startRow; r++) {
      buf += `\x1b[${r};1H${ANSI.bgBlack}\x1b[K`
    }
    for (let i = 0; i < total; i++) {
      const row = startRow + i
      const logoPart = i < visibleRows && i < logoLines.length
        ? `  ${logoLines[i]}   `
        : `  ${' '.repeat(26)}   `
      let infoPart = infoLines[i] ?? ''
      if (i === 1 && typedTitleLen !== undefined) {
        const slice = 'mercury_'.slice(0, typedTitleLen)
        infoPart = `${ANSI.bold}${ANSI.white}${slice}${ANSI.reset}${ANSI.bgBlack}`
      }
      buf += `\x1b[${row};1H${ANSI.bgBlack}${logoPart}${infoPart}\x1b[K`
    }
    for (let k = 0; k < 3; k++) {
      buf += `\x1b[${startRow + total + k};1H${ANSI.bgBlack}\x1b[K`
    }
    buf += `\x1b[${startRow + total + 1};1H${ANSI.bgBlack}`
    process.stdout.write(buf)
  }

  if (!isTty) {
    renderFrame(2, logoLines.length)
    return
  }

  process.stdout.write(ANSI.enterAltScreen + ANSI.hideCursor)
  clearTerminalPureBlack()

  try {
    for (let r = 2; r <= logoLines.length; r += 2) {
      renderFrame(2, r, Math.min(8, r))
      await sleep(36)
    }

    renderFrame(1, logoLines.length, 8)
    await sleep(110)
    renderFrame(3, logoLines.length, 8)
    await sleep(95)
    renderFrame(2, logoLines.length, 8)
    await sleep(70)
  } finally {
    process.stdout.write(ANSI.showCursor)
  }
}

function parseArgs(argv) {
  const args = {
    port: MERCURY_CONFIG.defaultPort,
    dir: process.cwd(),
    review: false,
    noTunnel: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-p' || arg === '--port') {
      const n = Number(argv[++i])
      if (!Number.isNaN(n) && n > 0) args.port = n
    } else if (arg === '-d' || arg === '--dir') {
      const d = argv[++i]
      if (d) args.dir = d
    } else if (arg === '-r' || arg === '--review') {
      args.review = true
    } else if (arg === '--no-tunnel') {
      args.noTunnel = true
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

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const rootDir = path.resolve(args.dir)
  const localUrl = `http://127.0.0.1:${args.port}${MERCURY_CONFIG.mcpPath}`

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
        const reply = await handleJsonRpc(rootDir, args.review, body)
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
    server.listen(args.port, '127.0.0.1', resolve)
  })

  let tunnelProc = null
  const shutdown = () => {
    if (process.stdout.isTTY) {
      process.stdout.write(ANSI.showCursor + ANSI.exitAltScreen + ANSI.reset)
    } else {
      process.stdout.write(ANSI.reset + '\n')
    }
    if (tunnelProc) tunnelProc.kill()
    server.close(() => process.exit(0))
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  await playOpenAnimation({ rootDir, localUrl, reviewMode: args.review })

  if (args.noTunnel) {
    return
  }

  let publicUrl = null
  try {
    tunnelProc = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${args.port}`], {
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

main().catch((err) => {
  if (process.stdout.isTTY) {
    process.stdout.write(ANSI.showCursor + ANSI.exitAltScreen + ANSI.reset)
  }
  console.error(`${ANSI.red}Error:${ANSI.reset} ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
