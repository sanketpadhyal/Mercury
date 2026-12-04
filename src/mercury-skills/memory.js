import fs from 'node:fs/promises'
import path from 'node:path'

function createEmptyState() {
  return {
    goal: '',
    activeLlm: 'local',
    decisions: [],
    recentFiles: [],
    recentEdits: [],
    lastUpdatedAt: null,
  }
}

export function createSharedMemory(rootDir) {
  let state = createEmptyState()
  let loaded = false

  const mercuryFile = path.join(rootDir, '.mercury')

  async function load() {
    if (loaded) return state
    loaded = true
    try {
      const raw = await fs.readFile(mercuryFile, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.sharedContext === 'object' && parsed.sharedContext) {
        state = {
          ...createEmptyState(),
          ...parsed.sharedContext,
        }
      }
    } catch {
      void 0
    }
    return state
  }

  async function persist() {
    try {
      const raw = await fs.readFile(mercuryFile, 'utf8')
      const parsed = JSON.parse(raw)
      parsed.sharedContext = state
      await fs.writeFile(mercuryFile, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
    } catch {
      void 0
    }
  }

  async function recordRead({ path: filePath, llm = 'llm' }) {
    await load()
    const cleanLlm = String(llm || 'llm').trim()
    state.activeLlm = cleanLlm
    state.lastUpdatedAt = new Date().toISOString()
    state.recentFiles = [
      { path: filePath, llm: cleanLlm, at: state.lastUpdatedAt },
      ...state.recentFiles.filter((item) => item.path !== filePath),
    ].slice(0, 25)
    await persist()
    return state
  }

  async function recordEdit({ path: filePath, llm = 'llm', action = 'updated' }) {
    await load()
    const cleanLlm = String(llm || 'llm').trim()
    state.activeLlm = cleanLlm
    state.lastUpdatedAt = new Date().toISOString()
    state.recentEdits = [
      { path: filePath, llm: cleanLlm, action, at: state.lastUpdatedAt },
      ...state.recentEdits,
    ].slice(0, 30)
    await persist()
    return state
  }

  async function update({ goal, decision, note, llm = 'user' }) {
    await load()
    const cleanLlm = String(llm || 'user').trim()
    state.activeLlm = cleanLlm
    state.lastUpdatedAt = new Date().toISOString()
    if (typeof goal === 'string' && goal.trim()) {
      state.goal = goal.trim()
    }
    const text = typeof decision === 'string' && decision.trim() ? decision.trim() : typeof note === 'string' && note.trim() ? note.trim() : ''
    if (text) {
      state.decisions = [{ llm: cleanLlm, text, at: state.lastUpdatedAt }, ...state.decisions].slice(0, 25)
    }
    await persist()
    return state
  }

  async function getSnapshot() {
    await load()
    return { ...state }
  }

  return {
    load,
    recordRead,
    recordEdit,
    update,
    getSnapshot,
  }
}
