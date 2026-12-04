export function parseLlmResponseEdits(text) {
  const results = []
  const fenceRegex = /```([^\n]*)\n([\s\S]*?)```/g
  let match

  while ((match = fenceRegex.exec(text)) !== null) {
    const info = (match[1] || '').trim()
    const body = match[2] || ''
    const trimmed = body.trim()
    if (!trimmed) continue

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (
          parsed &&
          typeof parsed.path === 'string' &&
          (Array.isArray(parsed.edits) || typeof parsed.newContent === 'string')
        ) {
          results.push({
            path: parsed.path,
            edits: parsed.edits,
            newContent: parsed.newContent,
          })
          continue
        }
      } catch {
        void 0
      }
    }

    const lines = body.split('\n')
    const firstLine = (lines[0] || '').trim()
    const pathComment = firstLine.match(
      /^(?:\/\/|#|\/\*|<!--)\s*(?:path|file)\s*:\s*([^\s*]+)(?:\s*\*\/|\s*-->)?$/i
    )
    if (pathComment) {
      results.push({
        path: pathComment[1],
        newContent: lines.slice(1).join('\n'),
      })
      continue
    }

    const infoPath = info.match(/^[^:\s]+:([^\s]+)$/)
    if (infoPath) {
      results.push({
        path: infoPath[1],
        newContent: body,
      })
    }
  }

  return results
}
