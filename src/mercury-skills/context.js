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

export async function readEntireDirectory({
  rootDir,
  files,
  memorySnapshot = {},
  maxTotalChars = 150000,
}) {
  const recentPaths = new Set([
    ...(memorySnapshot.recentEdits || []).map((e) => e.path),
    ...(memorySnapshot.recentFiles || []).map((f) => f.path),
  ])

  const ordered = [...files].sort((a, b) => {
    const aRecent = recentPaths.has(a) ? 0 : 1
    const bRecent = recentPaths.has(b) ? 0 : 1
    if (aRecent !== bRecent) return aRecent - bRecent
    return a.localeCompare(b)
  })

  const loaded = []
  let usedChars = 0

  for (const rel of ordered) {
    if (usedChars >= maxTotalChars) break
    const base = path.posix.basename(rel)
    if (SKIP_CONTENT_FILES.has(base)) continue

    try {
      const abs = path.join(rootDir, rel)
      const stat = await fs.stat(abs)
      if (!stat.isFile() || stat.size > 250 * 1024) continue
      const raw = await fs.readFile(abs, 'utf8')
      if (raw.includes('\0')) continue

      const remaining = maxTotalChars - usedChars
      const content = raw.length > remaining ? raw.slice(0, remaining) + '\n... [truncated]' : raw
      loaded.push({ path: rel, content, size: raw.length })
      usedChars += content.length
    } catch {
      void 0
    }
  }

  return loaded
}
