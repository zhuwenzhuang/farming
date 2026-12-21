export type ComposerAgentKind = 'codex' | 'claude' | 'shell' | 'agent' | null

const AGENT_KIND_BY_EXECUTABLE: Readonly<Record<string, Exclude<ComposerAgentKind, null>>> = {
  codex: 'codex',
  claude: 'claude',
  bash: 'shell',
  zsh: 'shell',
  sh: 'shell',
  fish: 'shell',
  pwsh: 'shell',
  powershell: 'shell',
  cmd: 'shell',
}

const AGENT_KIND_BY_PROVIDER: Readonly<Record<string, Exclude<ComposerAgentKind, null>>> = {
  codex: 'codex',
  claude: 'claude',
}

const PROVIDER_ID_BY_EXECUTABLE: Readonly<Record<string, string>> = {
  codex: 'codex',
  claude: 'claude',
  pi: 'pi',
  opencode: 'opencode',
  qoder: 'qoder',
  qodercli: 'qoder',
  qwen: 'qwen',
  agy: 'agy',
  antigravity: 'agy',
  dsh: 'dsh',
  deepseek: 'dsh',
  'deepseek-harness': 'dsh',
  copilot: 'copilot',
  'github-copilot': 'copilot',
}

function executableBasename(command?: string): string {
  const trimmed = (command || '').trim()
  if (!trimmed) return ''
  let executable = ''
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const quote = trimmed.charAt(0)
    const end = trimmed.indexOf(quote, 1)
    executable = end > 1 ? trimmed.slice(1, end) : trimmed.slice(1)
  } else {
    const winExecutableMatch = trimmed.match(/^[A-Za-z]:[\\/].*?\.(?:exe|cmd|bat|com)(?=\s|$)/i)
    if (winExecutableMatch) {
      executable = winExecutableMatch[0]
    } else {
      executable = trimmed
        .split(/\s+/)
        .find(token => token !== 'env' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) || ''
    }
  }
  const cleaned = executable.replace(/^["']|["']$/g, '')
  const rawBase = cleaned.split(/[\\/]/).pop() || ''
  return rawBase.replace(/\.(?:exe|cmd|bat|com)$/i, '')
}

export function agentKindForCommand(command?: string): ComposerAgentKind {
  const basename = executableBasename(command)
  return AGENT_KIND_BY_EXECUTABLE[basename.toLowerCase()] || (basename ? 'agent' : null)
}

export function agentKindForProvider(provider?: string): ComposerAgentKind {
  return AGENT_KIND_BY_PROVIDER[(provider || '').trim().toLowerCase()] || null
}

export function providerIdForCommand(command?: string): string {
  const basename = executableBasename(command).toLowerCase()
  return PROVIDER_ID_BY_EXECUTABLE[basename] || ''
}

export function providerIdForAgent(
  agent: { command?: string; providerSessionProvider?: string } | null | undefined,
  kind?: ComposerAgentKind,
): string {
  if (!agent || kind === 'shell') return ''
  const sessionProvider = (agent.providerSessionProvider || '').trim().toLowerCase()
  if (sessionProvider) return sessionProvider
  const commandProvider = providerIdForCommand(agent.command)
  if (commandProvider) return commandProvider
  if (kind === 'codex' || kind === 'claude') return kind
  return ''
}
