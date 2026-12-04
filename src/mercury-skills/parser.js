export function parseLlmResponseEdits(text) {
  const results = []
  const fenceRegex = /```([^\n]*)\n([\s\S]*?)```/g
  let match

  const pushJsonSpec = (item) => {
    if (
      item &&
      typeof item.path === 'string' &&
      (Array.isArray(item.edits) || typeof item.newContent === 'string')
    ) {
      results.push({
        path: item.path,
        edits: item.edits,
        newContent: item.newContent,
      })
      return true
    }
    return false
  }

  while ((match = fenceRegex.exec(text)) !== null) {
    const info = (match[1] || '').trim()
    const body = match[2] || ''
    const trimmed = body.trim()
    if (!trimmed) continue

    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          let added = false
          for (const entry of parsed) {
            if (pushJsonSpec(entry)) added = true
          }
          if (added) continue
        } else if (pushJsonSpec(parsed)) {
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
