import fs from 'node:fs/promises'
import path from 'node:path'

const SKIP_CONTENT_FILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
  'go.sum',
])

const ENTRY_PRIORITY = new Set([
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

function fileRank(rel, recentPaths) {
  if (recentPaths.has(rel)) return 0
  if (ENTRY_PRIORITY.has(rel)) return 1
  if (!rel.includes('/')) return 2
  if (rel.startsWith('src/') || rel.startsWith('app/') || rel.startsWith('lib/') || rel.startsWith('bin/')) {
    return 3
  }
  return 4
}

export async function readEntireDirectory({
  rootDir,
  files,
  memorySnapshot = {},
  maxTotalChars = 180000,
}) {
  const recentPaths = new Set([
    ...(memorySnapshot.recentEdits || []).map((e) => e.path),
    ...(memorySnapshot.recentFiles || []).map((f) => f.path),
  ])

  const ordered = [...files]
    .filter((rel) => !SKIP_CONTENT_FILES.has(path.posix.basename(rel)))
    .sort((a, b) => fileRank(a, recentPaths) - fileRank(b, recentPaths) || a.localeCompare(b))

  const loaded = []
  let usedChars = 0
  const batchSize = 24
  const maxSingleFileBytes = 120 * 1024

  for (let i = 0; i < ordered.length; i += batchSize) {
    if (usedChars >= maxTotalChars) break
    const batch = ordered.slice(i, i + batchSize)
    const results = await Promise.all(
      batch.map(async (rel) => {
        try {
          const abs = path.join(rootDir, rel)
          const stat = await fs.stat(abs)
          if (!stat.isFile() || stat.size > maxSingleFileBytes) return null
          const raw = await fs.readFile(abs, 'utf8')
          if (raw.includes('\0')) return null
          return { path: rel, raw }
        } catch {
          return null
        }
      })
    )

    for (const item of results) {
      if (!item || usedChars >= maxTotalChars) continue
      const remaining = maxTotalChars - usedChars
      const content = item.raw.length > remaining ? item.raw.slice(0, remaining) + '\n... [truncated]' : item.raw
      loaded.push({ path: item.path, content, size: item.raw.length })
      usedChars += content.length
    }
  }

  return loaded
}
