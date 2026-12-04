import { summarizeDirectoryTree } from './context.js'

export const MERCURY_SKILLS = [
  {
    id: 'codebase-awareness',
    title: 'Codebase Awareness',
    instruction:
      'Inspect the shared workspace tree, directory summary, and relevant file slices before proposing edits. Respect .gitignore and never expose or modify .git or .env* files.',
  },
  {
    id: 'live-edit-protocol',
    title: 'Live Edit Protocol',
    instruction:
      'When using MCP tools, call apply_edit directly (prefer targeted search/replace edits for large files). When replying in web chat (ChatGPT, Claude, Gemini, Grok, DeepSeek), output either a JSON block { "path", "edits": [{ "search", "replace" }] } for surgical patches on large files or a fenced code block starting with "// path: relative/file/path.ext" with the COMPLETE file content.',
  },
  {
    id: 'cross-llm-continuity',
    title: 'Cross-LLM Continuity',
    instruction:
      'Always honor the shared goal, prior decisions, and recent edits listed below—even if they were created by a different LLM—so the user can switch models seamlessly without repeating context.',
  },
]

export function buildHandoffPrompt({
  profile,
  files,
  memorySnapshot,
  targetLlm = 'llm',
  task = '',
  relevantFiles = [],
}) {
  const sections = []

  sections.push(
    `[MERCURY LIVE WORKSPACE CONTEXT · target: ${targetLlm}]`,
    `Project: ${profile.projectName}`,
    `Stack: ${profile.stack.length > 0 ? profile.stack.join(', ') : 'General'}`,
    `Files (${profile.totalFiles}): ${profile.entrypoints.length > 0 ? `entrypoints -> ${profile.entrypoints.join(', ')}` : 'see tree'}`
  )

  if (task) {
    sections.push(`\nCurrent Task:\n- ${task}`)
  }

  if (memorySnapshot.goal) {
    sections.push(`\nShared Goal:\n- ${memorySnapshot.goal}`)
  }

  if (memorySnapshot.decisions.length > 0) {
    sections.push(
      '\nShared Decisions & Notes:\n' +
        memorySnapshot.decisions
          .slice(0, 8)
          .map((d) => `- [${d.llm}] ${d.text}`)
          .join('\n')
    )
  }

  if (memorySnapshot.recentEdits.length > 0) {
    sections.push(
      '\nRecent Live Edits (Who Changed What):\n' +
        memorySnapshot.recentEdits
          .slice(0, 10)
          .map((e) => `- [${e.llm}] ${e.action} ${e.path}`)
          .join('\n')
    )
  }

  if (memorySnapshot.recentFiles.length > 0) {
    sections.push(
      '\nRecently Inspected Files:\n' +
        memorySnapshot.recentFiles
          .slice(0, 10)
          .map((f) => `- [${f.llm}] ${f.path}`)
          .join('\n')
    )
  }

  sections.push(
    '\nWorkspace Map:\n```\n' + summarizeDirectoryTree(files) + '\n```'
  )

  if (relevantFiles.length > 0) {
    sections.push(
      '\nRelevant Code Context:\n' +
        relevantFiles
          .map(
            (f) =>
              `--- ${f.path} (${f.totalLines} lines) ---\n\`\`\`\n${f.content}\n\`\`\``
          )
          .join('\n\n')
    )
  }

  sections.push(
    '\nMercury Skills:\n' +
      MERCURY_SKILLS.map((s) => `- ${s.title}: ${s.instruction}`).join('\n')
  )

  return sections.join('\n')
}
