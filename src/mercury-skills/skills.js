export const MERCURY_SKILLS = [
  {
    id: 'full-codebase-context',
    title: 'Full Codebase Context',
    instruction:
      'You have the complete workspace directory and source files below. Read them carefully before editing.',
  },
  {
    id: 'surgical-edit-only',
    title: 'Surgical Edits Only',
    instruction:
      'NEVER regenerate or rewrite an entire existing file. For any existing file, ALWAYS output ONLY a JSON patch block with targeted search/replace snippets: ```json\n{\n  "path": "relative/file/path.ext",\n  "edits": [\n    { "search": "exact existing lines", "replace": "updated lines" }\n  ]\n}\n``` Only use "// path: relative/file/path.ext" with full code when creating a brand-new file that does not exist yet.',
  },
  {
    id: 'cross-llm-continuity',
    title: 'Cross-LLM Continuity',
    instruction:
      'Preserve and build upon the shared goal, decisions, and recent edits made by any prior LLM listed below.',
  },
]

export function buildHandoffPrompt({
  profile,
  files,
  memorySnapshot,
  targetLlm = 'llm',
  allFilesContent = [],
}) {
  const sections = []

  sections.push(
    `[MERCURY LIVE CODEBASE · target: ${targetLlm}]`,
    `Project: ${profile.projectName}`,
    `Stack: ${profile.stack.length > 0 ? profile.stack.join(', ') : 'General'}`,
    `Total Files: ${files.length}`
  )

  if (memorySnapshot.goal) {
    sections.push(`\nShared Goal:\n- ${memorySnapshot.goal}`)
  }

  if (memorySnapshot.decisions.length > 0) {
    sections.push(
      '\nShared Decisions:\n' +
        memorySnapshot.decisions
          .slice(0, 10)
          .map((d) => `- [${d.llm}] ${d.text}`)
          .join('\n')
    )
  }

  if (memorySnapshot.recentEdits.length > 0) {
    sections.push(
      '\nRecent Live Edits (Who Changed What):\n' +
        memorySnapshot.recentEdits
          .slice(0, 12)
          .map((e) => `- [${e.llm}] ${e.action} ${e.path}`)
          .join('\n')
    )
  }

  const treeFiles = files.length > 2500 ? files.slice(0, 2500) : files
  const treeNote = files.length > 2500 ? `\n... (${files.length - 2500} more files; use list_files or search_code)` : ''
  sections.push(
    '\nEntire Directory Tree:\n```\n' +
      (treeFiles.length > 0 ? treeFiles.join('\n') + treeNote : '(empty directory)') +
      '\n```'
  )

  if (allFilesContent.length > 0) {
    const omittedCount = Math.max(0, files.length - allFilesContent.length)
    const coverageNote =
      omittedCount > 0
        ? `\n(Packed ${allFilesContent.length} priority source files; ${omittedCount} remaining files accessible via read_file/search_code)\n`
        : '\n'
    sections.push(
      '\nEntire Project Source Code:' +
        coverageNote +
        allFilesContent
          .map((f) => `\`\`\`\n// path: ${f.path}\n${f.content}\n\`\`\``)
          .join('\n\n')
    )
  }

  sections.push(
    '\nMercury Rules:\n' +
      MERCURY_SKILLS.map((s) => `- ${s.title}: ${s.instruction}`).join('\n')
  )

  return sections.join('\n')
}
