import fs from 'node:fs/promises'
import path from 'node:path'

const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  '.mercury',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  '.turbo',
  '.cache',
  '.pytest_cache',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  'vendor',
  'coverage',
  'out',
])

const DEFAULT_IGNORED_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.exe',
  '.bin',
  '.dll',
  '.so',
  '.dylib',
  '.map',
])

const DEFAULT_IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db'])

function globToRegex(pattern) {
  let p = pattern.replace(/\\/g, '/')
  const anchored = p.startsWith('/')
  if (anchored) p = p.slice(1)
  const dirOnly = p.endsWith('/')
  if (dirOnly) p = p.slice(0, -1)

  const escaped = p
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')

  const prefix = anchored ? '^' : '(?:^|/)'
  const suffix = dirOnly ? '(?:/.*)?$' : '(?:/.*)?$'
  return new RegExp(`${prefix}${escaped}${suffix}`)
}

export async function createIgnoreFilter(rootDir) {
  const rules = []
  try {
    const raw = await fs.readFile(path.join(rootDir, '.gitignore'), 'utf8')
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const negated = line.startsWith('!')
      const body = negated ? line.slice(1).trim() : line
      if (!body) continue
      rules.push({ negated, regex: globToRegex(body) })
    }
  } catch {
    void 0
  }

  return (relPosix, isDir) => {
    const base = path.posix.basename(relPosix)
    if (isDir && DEFAULT_IGNORED_DIRS.has(base)) return true
    if (!isDir) {
      if (DEFAULT_IGNORED_FILES.has(base)) return true
      const ext = path.posix.extname(base).toLowerCase()
      if (DEFAULT_IGNORED_EXTS.has(ext)) return true
      if (base.endsWith('.min.js') || base.endsWith('.min.css')) return true
    }

    let ignored = false
    for (const rule of rules) {
      if (rule.regex.test(relPosix)) {
        ignored = !rule.negated
      }
    }
    return ignored
  }
}
