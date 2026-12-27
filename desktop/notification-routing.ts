export interface DesktopNotificationClickContext {
  agentId: string
  targetBackendId: string | null
  activeBackendId: string | null
  hasReadyWindow: boolean
  currentWindowUrl: string
  gatewayOrigin: string
}

export type DesktopNotificationClickDecision =
  | { kind: 'in-place'; agentId: string }
  | { kind: 'navigate'; url: string; switchBackendId: string | null }

export function isCodeRendererRoute(url: string, gatewayOrigin: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.origin === gatewayOrigin
      && !parsed.username
      && !parsed.password
      && (parsed.pathname === '/code' || parsed.pathname.startsWith('/code/'))
    )
  } catch {
    return false
  }
}

export function decideDesktopNotificationClick(
  context: DesktopNotificationClickContext,
): DesktopNotificationClickDecision {
  const agentId = String(context.agentId || '').trim()
  const needsBackendSwitch = Boolean(
    context.targetBackendId && context.targetBackendId !== context.activeBackendId,
  )
  if (
    !needsBackendSwitch
    && context.hasReadyWindow
    && isCodeRendererRoute(context.currentWindowUrl, context.gatewayOrigin)
  ) {
    return { kind: 'in-place', agentId }
  }
  const url = agentId
    ? `${context.gatewayOrigin}/code/?agent=${encodeURIComponent(agentId)}`
    : `${context.gatewayOrigin}/code/`
  return {
    kind: 'navigate',
    url,
    switchBackendId: needsBackendSwitch ? context.targetBackendId : null,
  }
}
