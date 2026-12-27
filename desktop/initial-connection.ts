import fs from 'node:fs'
import path from 'node:path'
import type { DesktopBackendProfile } from '../shared/desktop-contract.js'

export interface InitialDesktopBackendOperations {
  localBackendId: string
  getActiveBackendId: () => string | null
  getProfile: (backendId: string) => Pick<DesktopBackendProfile, 'id' | 'name'> | null
  setActiveBackendId: (backendId: string) => void
  connect: (backendId: string) => Promise<void>
  guard?: () => void
  onProgress?: (message: string) => void
}

export interface InitialDesktopBackendResult {
  activeBackendId: string
  fallbackError: Error | null
}

/**
 * Connects the local fallback backend first, then restores a previously active
 * remote backend when present. If the saved remote backend cannot be reached at
 * startup, Desktop falls back to the ready local backend while leaving the
 * remote profile in its connection-manager error state for manual retry.
 */
export async function connectInitialDesktopBackend(
  operations: InitialDesktopBackendOperations,
): Promise<InitialDesktopBackendResult> {
  const { localBackendId } = operations
  const savedBackendId = operations.getActiveBackendId()
  const desiredBackendId = savedBackendId && operations.getProfile(savedBackendId)
    ? savedBackendId
    : localBackendId

  await operations.connect(localBackendId)
  operations.guard?.()

  if (desiredBackendId === localBackendId) {
    operations.setActiveBackendId(localBackendId)
    return { activeBackendId: localBackendId, fallbackError: null }
  }

  const targetProfile = operations.getProfile(desiredBackendId)
  operations.onProgress?.(`Reconnecting to ${targetProfile?.name || 'saved remote backend'}…`)
  try {
    await operations.connect(desiredBackendId)
    operations.guard?.()
    operations.setActiveBackendId(desiredBackendId)
    return { activeBackendId: desiredBackendId, fallbackError: null }
  } catch (error) {
    operations.guard?.()
    operations.setActiveBackendId(localBackendId)
    return {
      activeBackendId: localBackendId,
      fallbackError: error instanceof Error ? error : new Error(String(error)),
    }
  }
}

export function resolveDesktopRendererDir(baseDir: string): string {
  const dedicated = path.join(baseDir, 'renderer')
  if (fs.existsSync(path.join(dedicated, 'index.html'))) return dedicated
  return path.resolve(baseDir, '..', 'dist')
}
