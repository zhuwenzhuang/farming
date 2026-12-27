export type AcpActivityKind =
  | 'thinking'
  | 'running'
  | 'reading'
  | 'searching'
  | 'editing'
  | 'plan'
  | 'fetching'
  | 'tool'
  | 'processing'

interface AcpActivityItem {
  type?: string
  kind?: string
  status?: string
  title?: string
  detail?: string
  completedSteps?: number
  totalSteps?: number
  currentStep?: string
  lastActivityAt?: number
}

function isActive(item: AcpActivityItem) {
  const status = String(item.status || '').trim().replace(/[_-]/g, '').toLowerCase()
  return ['running', 'inprogress', 'pending', 'started', 'active'].includes(status)
}

export function acpActivityKind(items: AcpActivityItem[]): AcpActivityKind {
  const latest = items[items.length - 1]
  const latestType = String(latest?.type || '').toLowerCase()
  if (latestType === 'thought') return 'thinking'

  let item = latest && isActive(latest) ? latest : undefined
  if (!item) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const candidate = items[index]
      if (candidate && String(candidate.type || '').toLowerCase() !== 'plan' && isActive(candidate)) {
        item = candidate
        break
      }
    }
  }
  if (!item) return 'processing'

  const type = String(item.type || '').toLowerCase()
  const kind = String(item.kind || '').toLowerCase()
  if (type === 'thought' || kind === 'think') return 'thinking'
  if (type === 'plan') return 'plan'
  if (type === 'patch' || ['edit', 'delete', 'move'].includes(kind)) return 'editing'
  if (kind === 'execute') return 'running'
  if (kind === 'read') return 'reading'
  if (kind === 'search') return 'searching'
  if (kind === 'fetch') return 'fetching'
  if (type === 'tool') return 'tool'
  return 'processing'
}

/** Summary only. The expandable transcript and permission prompts retain the exact command. */
export function farmingActivity(title: string): 'delegate' | 'review' | 'board' | 'title' | 'organize' | null {
  const command = /^\s*['"]?(?:["']?\$(?:FARMING_CLI_BIN_DIR|\{FARMING_CLI_BIN_DIR\})\/)?farming["']?\s+(spawn|children|kanban|title)\b/.exec(title)
  if (!command) return null
  if (/[;&]\s*["']?[^;&]*?farming["']?\s+(?:spawn|children|kanban|title)\b/.test(title)) return 'organize'
  if (command[1] === 'spawn') return 'delegate'
  if (command[1] === 'kanban') return 'board'
  if (command[1] === 'title') return 'title'
  return /\bchildren\s+(?:send|stop)\b/.test(title) ? 'organize' : 'review'
}

export function acpLiveToolActivity(
  items: AcpActivityItem[],
  labels: Record<AcpActivityKind, string>,
  operations?: Record<NonNullable<ReturnType<typeof farmingActivity>>, string>,
) {
  const activeItems = items.filter(item => (
    ['tool', 'patch', 'subagent'].includes(String(item.type || '').toLowerCase()) && isActive(item)
  ))
  const latest = activeItems[activeItems.length - 1]
  const lastActivityAt = activeItems.reduce((latestAt, item) => {
    const activityAt = Number(item.lastActivityAt)
    return Number.isFinite(activityAt) && activityAt > latestAt ? activityAt : latestAt
  }, 0)
  return {
    kind: latest ? acpActivityKind([latest]) : null,
    label: [...new Set(activeItems.map(item => {
      const activity = labels[acpActivityKind([item])]
      const title = String(item.title || '').trim().replace(/\s+/g, ' ')
      const action = item.kind === 'execute' && operations && farmingActivity(title)
      return action && operations ? operations[action] : title ? `${activity}: ${title}` : activity
    }))]
      .join(' · '),
    lastActivityAt: lastActivityAt || null,
  }
}

function truncateCodePoints(value: string, maxCharacters: number) {
  const limit = Math.max(0, Math.floor(maxCharacters))
  if (limit <= 0) return ''
  const characters = [...value]
  if (characters.length <= limit) return value
  if (limit === 1) return '…'
  return `${characters.slice(0, limit - 1).join('').trimEnd()}…`
}

function firstPlainThoughtSentence(line: string) {
  // Break on ASCII sentence punctuation only before whitespace or EOL so dotted
  // identifiers (such as filenames or version numbers) remain intact.
  const pattern = /[.!?](?=\s|$)|[。！？]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line)) !== null) {
    const end = match.index + match[0].length
    const candidate = line.slice(0, end).trim()
    if ([...candidate].length >= 16 || end >= line.length) return candidate
  }
  return line
}

export function acpThoughtSummary(detail: string, maxCharacters = 120) {
  const trimmed = String(detail || '').trimStart()
  if (!trimmed) return ''

  let label = ''
  if (trimmed.startsWith('**')) {
    const closing = trimmed.indexOf('**', 2)
    if (closing < 0) return ''
    label = trimmed.slice(2, closing).trim().replace(/\s+/g, ' ')
  } else {
    const firstLine = trimmed.split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean) || ''
    if (!firstLine) return ''
    const cleaned = firstLine
      .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
      .replace(/^(?:[>#]+|\d+[.)]|[-*+])\s+/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/^[\s*_`]+|[\s*_`]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!cleaned || cleaned.toLowerCase() === 'reasoning') return ''
    label = firstPlainThoughtSentence(cleaned)
  }

  if (!label || label.toLowerCase() === 'reasoning') return ''
  return truncateCodePoints(label, maxCharacters)
}

export function acpThoughtActivityLabel(items: AcpActivityItem[], maxCharacters = 120) {
  let detail = ''
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (String(item?.type || '').toLowerCase() !== 'thought') continue
    detail = String(item?.detail || '')
    break
  }
  return acpThoughtSummary(detail, maxCharacters)
}

export function acpRecentToolActivity(items: AcpActivityItem[]) {
  let item: AcpActivityItem | undefined
  for (const candidate of items) {
    if (!['tool', 'patch'].includes(candidate.type || '')
      || !['completed', 'failed', 'cancelled'].includes(candidate.status || '')
      || !candidate.title?.trim()) continue
    if (!item || (candidate.lastActivityAt || 0) >= (item.lastActivityAt || 0)) item = candidate
  }
  return item ? { title: item.title!.trim().replace(/\s+/g, ' '), lastActivityAt: item.lastActivityAt } : null
}

export function acpPlanProgress(items: AcpActivityItem[]) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (!item || String(item.type || '').toLowerCase() !== 'plan' || !isActive(item)) continue
    const completed = Number(item.completedSteps)
    const total = Number(item.totalSteps)
    if (!Number.isInteger(completed) || !Number.isInteger(total) || completed < 0 || total <= 0 || completed > total) {
      return null
    }
    return { completed, total }
  }
  return null
}

export function acpCompactPlanLabel(items: AcpActivityItem[], maxCharacters = 10) {
  const progress = acpPlanProgress(items)
  if (!progress) return ''
  const plan = [...items].reverse().find(item => (
    String(item.type || '').toLowerCase() === 'plan' && isActive(item)
  ))
  const currentStep = String(plan?.currentStep || '').trim().replace(/\s+/g, ' ')
  if (!currentStep) return ''

  const prefix = `${progress.completed}/${progress.total} `
  const available = Math.max(0, maxCharacters - [...prefix].length)
  if (available <= 0) return prefix.trim()
  const characters = [...currentStep]
  const step = characters.length <= available
    ? currentStep
    : `${characters.slice(0, Math.max(1, available - 1)).join('')}…`
  return `${prefix}${step}`
}
