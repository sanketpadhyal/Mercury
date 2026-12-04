export const MERCURY_CONFIG = {
  cli: 'mercury',
  name: 'mercury',
  version: '0.1.0',
  description: 'Zero-config, open-source local MCP bridge for any LLM.',
  defaultPort: 3333,
  mcpPath: '/mcp',
  commands: [
    { id: 'default', label: 'mercury', cmd: 'mercury' },
    { id: 'review', label: '--review', cmd: 'mercury --review' },
    { id: 'port', label: '--port', cmd: 'mercury --port 3333' },
    { id: 'install', label: 'install', cmd: 'npm i -g mercury && mercury' },
  ],
  flags: [
    { flag: '-p, --port <num>', desc: 'Local port for MCP server (default: 3333)' },
    { flag: '-d, --dir <path>', desc: 'Target project directory (default: cwd)' },
    { flag: '-r, --review', desc: 'Prompt [y/N] in terminal before applying each edit' },
    { flag: '--no-tunnel', desc: 'Run localhost-only without opening a public tunnel' },
    { flag: '-h, --help', desc: 'Show CLI help and exit' },
  ],
  tools: [
    {
      name: 'list_files',
      sig: '(directory?, maxFiles?)',
      desc: 'Maps your project tree while respecting .gitignore and hiding .git & .env* secrets.',
    },
    {
      name: 'read_file',
      sig: '(path, startLine?, endLine?)',
      desc: 'Streams exact line-numbered file slices so any LLM can inspect code with precision.',
    },
    {
      name: 'search_code',
      sig: '(query, isRegex?)',
      desc: 'Searches text or regex across non-ignored workspace files without indexing databases.',
    },
    {
      name: 'apply_edit',
      sig: '(path, edits | newContent)',
      desc: 'Applies targeted patches locally and prints colored unified diffs live in your CLI.',
    },
    {
      name: 'get_shared_context',
      sig: '(llm?, task?, maxChars?)',
      desc: 'Returns project profile, smart relevant file slices, shared goal, decisions, and edits across all LLMs.',
    },
    {
      name: 'save_shared_context',
      sig: '(goal?, decision?, llm?)',
      desc: 'Saves shared goal or decisions so switching to another LLM preserves the same context.',
    },
    {
      name: 'undo_edit',
      sig: '(llm?)',
      desc: 'Reverts the last applied file edit cleanly using the session rollback stack.',
    },
  ],
}
