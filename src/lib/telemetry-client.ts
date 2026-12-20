import type {
  TelemetryClientReport,
  TelemetryStatusSnapshot,
  TelemetrySurface,
} from '../../shared/telemetry'
import { appPath } from './base-path'

const TELEMETRY_REQUEST_TIMEOUT_MS = 8_000
const reportedSessionKeys = new Set<string>()

function parseTelemetryStatus(payload: unknown): TelemetryStatusSnapshot | null {
  if (!payload || typeof payload !== 'object') return null
  const candidate = (payload as { telemetry?: unknown }).telemetry
  if (!candidate || typeof candidate !== 'object') return null
  const value = candidate as Partial<TelemetryStatusSnapshot>
  if (
    typeof value.enabled !== 'boolean'
    || typeof value.preference !== 'boolean'
    || typeof value.reason !== 'string'
    || typeof value.overriddenByEnv !== 'boolean'
    || typeof value.hasBuildKey !== 'boolean'
    || (value.endpointRegion !== 'eu' && value.endpointRegion !== 'custom' && value.endpointRegion !== 'none')
    || typeof value.docsUrl !== 'string'
  ) {
    return null
  }
  return {
    enabled: value.enabled,
    preference: value.preference,
    reason: value.reason,
    overriddenByEnv: value.overriddenByEnv,
    hasBuildKey: value.hasBuildKey,
    endpointRegion: value.endpointRegion,
    docsUrl: value.docsUrl,
  }
}

export function detectCodeTelemetrySurface(): TelemetrySurface {
  if (typeof window === 'undefined') return 'code_web'
  if (window.farmingDesktop) return 'desktop_app'
  if (window.innerWidth <= 768) return 'code_mobile_web'
  return 'code_web'
}

export async function fetchTelemetryStatus(): Promise<TelemetryStatusSnapshot | null> {
  try {
    const response = await fetch(appPath('/api/telemetry/status'), {
      cache: 'no-store',
      signal: AbortSignal.timeout(TELEMETRY_REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return null
    return parseTelemetryStatus(await response.json())
  } catch {
    return null
  }
}

export function reportClientTelemetry(report: TelemetryClientReport): void {
  if (typeof window === 'undefined') return
  // KanbanRead owns per-navigation deduplication, including polling.
  if (report.kind !== 'kanban_view') {
    const dedupKey = report.kind === 'feature_used'
      ? `feature:${report.feature}`
      : `${report.kind}:${report.surface}`
    if (reportedSessionKeys.has(dedupKey)) return
    reportedSessionKeys.add(dedupKey)
  }
  void fetch(appPath('/api/telemetry/client-event'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
    signal: AbortSignal.timeout(TELEMETRY_REQUEST_TIMEOUT_MS),
  }).catch(() => {})
}
