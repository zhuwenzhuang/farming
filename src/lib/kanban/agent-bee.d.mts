type AgentIdentity = { agent_id: string; display_name?: string | null; model?: string | null }
export function beeSvg(color?: number, mode?: string): string
export function beeBadgeAvatar(color?: number, mode?: string, provider?: string): string
export function agentModelShort(agent: AgentIdentity): string
export function agentDisplayName(agent: AgentIdentity): string
export function agentShortName(agent: AgentIdentity): string
export function normalizeProviderKey(raw?: string): string
export function providerLabel(raw?: string): string
export function providerIconSvg(raw?: string, size?: number): string
export function beeStatusBadge(mode?: string, zh?: boolean): string
