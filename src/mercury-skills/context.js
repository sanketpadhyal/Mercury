import fs from 'node:fs/promises'
import path from 'node:path'

const LOW_PRIORITY_FILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
  'go.sum',
])

const ENTRY_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'vite.config.js',
  'next.config.js',
  'next.config.mjs',
  'index.html',
  'README.md',
  'src/App.tsx',
  'src/main.tsx',
  'src/index.ts',
  'src/index.js',
  'bin/mercury.js',
])

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'into',
  'make',
  'add',
  'fix',
  'update',
  'change',
  'show',
  'give',
  'code',
  'file',
  'files',
  'project',
])

function tokenizeTask(task) {
  if (!task || typeof task !== 'string') return []
  return Array.from(
    new Set(
      task
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    )
  ).slice(0, 12)
}

export function summarizeDirectoryTree(files, maxDirectLines = 180) {
  if (files.length <= maxDirectLines) {
    return files.join('\n')
  }

  const rootFiles = []
  const folderCounts = new Map()

  for (const file of files) {
    const parts = file.split('/')
    if (parts.length === 1) {
      rootFiles.push(file)
      continue
    }
    const key = parts.length >= 3 ? `${parts[0]}/${parts[1]}/` : `${parts[0]}/`
    folderCounts.set(key, (folderCounts.get(key) || 0) + 1)
  }

  const folderLines = Array.from(folderCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60)
    .map(([dir, count]) => `${dir} (${count} files)`)

  const sampleFiles = files
    .filter((f) => ENTRY_FILES.has(f) || f.split('/').length <= 2)
    .slice(0, 60)

  return [
    ...rootFiles.slice(0, 30),
    '',
    'Directory Summary:',
    ...folderLines,
    '',
    'Key Paths:',
    ...sampleFiles,
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n')
}

export async function selectRelevantFiles({
  rootDir,
  files,
  task = '',
  memorySnapshot = {},
  maxFiles = 8,
  maxChars = 24000,
}) {
  const keywords = tokenizeTask(`${task} ${memorySnapshot.goal || ''}`)
  const recentEditPaths = new Set((memorySnapshot.recentEdits || []).map((e) => e.path))
  const recentReadPaths = new Set((memorySnapshot.recentFiles || []).map((f) => f.path))

  const candidates = []
  for (const rel of files) {
    const base = path.posix.basename(rel)
    if (LOW_PRIORITY_FILES.has(base)) continue

    let score = 0
    const lower = rel.toLowerCase()
    for (const kw of keywords) {
      if (lower.includes(kw)) score += 14
    }
    if (recentEditPaths.has(rel)) score += 10
    if (recentReadPaths.has(rel)) score += 7
    if (ENTRY_FILES.has(rel)) score += 5
    if (rel.startsWith('src/') || rel.startsWith('app/') || rel.startsWith('bin/')) score += 2

    candidates.push({ path: rel, score })
  }

  candidates.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))

  const probePool = keywords.length > 0 ? candidates.slice(0, 80) : candidates.slice(0, maxFiles)
  const enriched = []

  for (const item of probePool) {
    try {
      const abs = path.join(rootDir, item.path)
      const stat = await fs.stat(abs)
      if (!stat.isFile() || stat.size > 200 * 1024) continue
      const raw = await fs.readFile(abs, 'utf8')
      if (raw.includes('\0')) continue

      let score = item.score
      if (keywords.length > 0) {
        const lowerBody = raw.slice(0, 20000).toLowerCase()
        for (const kw of keywords) {
          if (lowerBody.includes(kw)) score += 5
        }
      }
      enriched.push({ path: item.path, raw, score })
    } catch {
      void 0
    }
  }

  enriched.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))

  const selected = []
  let usedChars = 0
  const perFileCap = Math.min(6000, Math.floor(maxChars / 2))

  for (const item of enriched) {
    if (selected.length >= maxFiles || usedChars >= maxChars) break
    const remaining = maxChars - usedChars
    const cap = Math.min(perFileCap, remaining)
    if (cap < 200) break

    const lines = item.raw.split('\n')
    const numbered = lines.map((line, i) => `${i + 1}: ${line}`).join('\n')
    const truncated = numbered.length > cap
    const content = truncated
      ? numbered.slice(0, cap) + `\n... [truncated at ${cap} chars; total ${lines.length} lines]`
      : numbered

    selected.push({
      path: item.path,
      totalLines: lines.length,
      score: item.score,
      truncated,
      content,
    })
    usedChars += content.length
  }

  return selected
}
