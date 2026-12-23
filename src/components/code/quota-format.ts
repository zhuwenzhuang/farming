import type { ProviderQuota, ProviderQuotaLimit } from '@/types/agent'

export function formatUsageWindow(minutes: number | null | undefined) {
  const value = Number(minutes)
  if (!Number.isFinite(value) || value <= 0) return 'Window'
  if (value === 10080) return 'Weekly'
  if (value % 1440 === 0) return `${value / 1440}d`
  if (value % 60 === 0) return `${value / 60}h`
  return `${value}m`
}

export function quotaWindows(account: ProviderQuota) {
  if (!account.available) return []
  return (account.limits ?? [account.primary, account.secondary]).filter(
    (item): item is ProviderQuotaLimit & { usedPercent: number } => item != null
      && typeof item.usedPercent === 'number' && item.usedPercent >= 0 && item.usedPercent <= 100,
  )
}

export function quotaLeft(used: number) {
  return `${Math.round(100 - used)}%`
}
