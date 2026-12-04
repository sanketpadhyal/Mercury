import fs from 'node:fs/promises'
import path from 'node:path'

const ENTRY_CANDIDATES = new Set([
  'package.json',
  'tsconfig.json',
  'index.html',
  'README.md',
  'src/main.tsx',
  'src/main.ts',
  'src/index.ts',
  'src/index.js',
  'src/App.tsx',
  'src/App.jsx',
  'bin/mercury.js',
  'main.py',
  'app.py',
  'go.mod',
  'Cargo.toml',
])

export async function buildProjectProfile(rootDir, files) {
  let projectName = path.basename(rootDir)
  const stack = new Set()

  try {
    const pkgRaw = await fs.readFile(path.join(rootDir, 'package.json'), 'utf8')
    const pkg = JSON.parse(pkgRaw)
    if (pkg.name) projectName = pkg.name
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
    if (deps.react) stack.add('React')
    if (deps.next) stack.add('Next.js')
    if (deps.vite) stack.add('Vite')
    if (deps.typescript) stack.add('TypeScript')
    if (deps.express) stack.add('Express')
    if (deps.tailwindcss) stack.add('Tailwind')
    if (stack.size === 0) stack.add('Node.js')
  } catch {
    void 0
  }

  if (files.some((f) => f.endsWith('.py'))) stack.add('Python')
  if (files.some((f) => f.endsWith('.go'))) stack.add('Go')
  if (files.some((f) => f.endsWith('.rs'))) stack.add('Rust')

  const entrypoints = files.filter((f) => ENTRY_CANDIDATES.has(f)).slice(0, 12)

  return {
    projectName,
    stack: Array.from(stack),
    entrypoints,
    totalFiles: files.length,
  }
}
