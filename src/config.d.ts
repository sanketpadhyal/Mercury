export interface MercuryCommandOption {
  id: string
  label: string
  cmd: string
}

export interface MercuryFlagOption {
  flag: string
  desc: string
}

export interface MercuryToolInfo {
  name: string
  sig: string
  desc: string
}

export interface MercuryConfig {
  cli: string
  name: string
  version: string
  description: string
  defaultPort: number
  mcpPath: string
  commands: MercuryCommandOption[]
  flags: MercuryFlagOption[]
  tools: MercuryToolInfo[]
}

export declare const MERCURY_CONFIG: MercuryConfig
