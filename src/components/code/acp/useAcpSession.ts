import { useAcpRevisionInterest } from '@/lib/acp-revision-interest'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { appPath } from '@/lib/base-path'
import { RequestOwnershipFence } from '@/lib/request-ownership'
import type { AcpSessionSnapshot } from './types'
import {
  getAcpSessionStateSnapshot,
  subscribeAcpSessionState,
  updateAcpSessionState,
} from './acp-session-state-pool'

type AcpConfigChange = {
  configId: string
  value: string | boolean
}

type AcpAppliedConfigOption = {
  configId: string
  appliedConfigId?: string
  value: string | boolean | null
  status: 'applied' | 'clamped' | 'omitted'
}

const PATCH_TIMEOUT_MS = 95_000

function isReasoningConfigId(configId: string, option?: AcpSessionSnapshot['configOptions'][number]) {
  return /(reasoning|thought)/i.test(`${configId} ${option?.name || ''} ${option?.category || ''}`)
}

function configChangesFromPatch(patch: Record<string, unknown>): AcpConfigChange[] {
  const changes = Array.isArray(patch.configOptions)
    ? patch.configOptions
    : typeof patch.configId === 'string' && (typeof patch.value === 'string' || typeof patch.value === 'boolean')
      ? [{ configId: patch.configId, value: patch.value }]
      : []
  return changes.flatMap(change => (
    change
    && typeof change === 'object'
    && 'configId' in change
    && typeof change.configId === 'string'
    && 'value' in change
    && (typeof change.value === 'string' || typeof change.value === 'boolean')
      ? [{ configId: change.configId, value: change.value }]
      : []
  ))
}

function configChangesConfirmed(
  configOptions: AcpSessionSnapshot['configOptions'] | undefined,
  changes: AcpConfigChange[],
  appliedConfigOptions?: AcpAppliedConfigOption[],
) {
  if (changes.length === 0) return true
  if (!configOptions) return false
  const appliedById = Array.isArray(appliedConfigOptions)
    ? new Map(appliedConfigOptions.map(entry => [entry.configId, entry] as const))
    : null
  return changes.every(change => {
    const direct = configOptions.find(option => option.id === change.configId)
    if (direct && typeof direct.currentValue === typeof change.value && direct.currentValue === change.value) {
      return true
    }
    const resolved = appliedById?.get(change.configId)
    if (!resolved) return false
    if (!isReasoningConfigId(change.configId, direct)) {
      return resolved.status === 'applied'
        && Boolean(direct)
        && typeof direct!.currentValue === typeof change.value
        && direct!.currentValue === change.value
    }
    if (resolved.status === 'omitted') {
      return !configOptions.some(option => isReasoningConfigId(option.id, option))
    }
    const targetId = resolved.appliedConfigId || change.configId
    const settled = configOptions.find(option => option.id === targetId)
    return (resolved.status === 'applied' || resolved.status === 'clamped')
      && Boolean(settled)
      && typeof settled!.currentValue === typeof resolved.value
      && settled!.currentValue === resolved.value
  })
}

function optimisticConfigSession(
  session: AcpSessionSnapshot | null,
  patch: Record<string, unknown>,
) {
  if (!session) return session
  const changes = configChangesFromPatch(patch)
  if (changes.length === 0) return session
  const values = new Map(changes.map(change => [change.configId, change.value] as const))
  if (values.size === 0) return session
  return {
    ...session,
    configOptions: session.configOptions.map(option => {
      const value = values.get(option.id)
      if (value === undefined || typeof value !== typeof option.currentValue) return option
      return { ...option, currentValue: value } as typeof option
    }),
  }
}

function optimisticDeferredSession(session: AcpSessionSnapshot) {
  const configured = optimisticConfigSession(session, {
    configOptions: session.deferredConfigOptions || [],
  }) || session
  if (!session.deferredModeId) return configured
  return {
    ...configured,
    currentModeId: session.deferredModeId,
    modes: configured.modes
      ? { ...configured.modes, currentModeId: session.deferredModeId }
      : configured.modes,
  }
}

export function useAcpSession(agentId: string, active: boolean, refreshSignal: string) {
  useAcpRevisionInterest(agentId, active)
  const state = useSyncExternalStore(
    useCallback(listener => subscribeAcpSessionState(agentId, listener), [agentId]),
    useCallback(() => getAcpSessionStateSnapshot(agentId), [agentId]),
    useCallback(() => getAcpSessionStateSnapshot(agentId), [agentId]),
  )
  const { session, confirmedConfigOptions, error } = state
  const [updatingId, setUpdatingId] = useState('')
  const [pendingConfigChanges, setPendingConfigChanges] = useState<AcpConfigChange[]>([])
  const [authenticatingId, setAuthenticatingId] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const [validatedScope, setValidatedScope] = useState('')
  // Chat revisions request a fresh session read, but they do not change which
  // Agent owns the already validated controls. Treating the refresh signal as
  // identity made every streamed update revoke the model picker until its GET
  // completed. Agent changes still invalidate the cached controls immediately.
  const validationScope = agentId
  const authoritative = active && validatedScope === validationScope
  const sessionRef = useRef<AcpSessionSnapshot | null>(session)
  const confirmedConfigRef = useRef<AcpSessionSnapshot['configOptions'] | null>(confirmedConfigOptions)
  const refreshOwnershipRef = useRef(new RequestOwnershipFence(agentId))
  const mutationOwnershipRef = useRef(new RequestOwnershipFence(agentId))
  const accountMutationOwnershipRef = useRef(new RequestOwnershipFence(agentId))
  const mutationRef = useRef<{ agentId: string; id: string; sequence: number } | null>(null)
  const mutationSequenceRef = useRef(0)
  const mutationAbortRef = useRef<AbortController | null>(null)
  const refreshAfterMutationRef = useRef(false)
  const accountMutationRef = useRef<{ agentId: string; sequence: number } | null>(null)
  const accountMutationSequenceRef = useRef(0)

  for (const ownership of [
    refreshOwnershipRef.current,
    mutationOwnershipRef.current,
    accountMutationOwnershipRef.current,
  ]) {
    ownership.setScope(agentId)
    ownership.setActive(active)
  }

  useEffect(() => {
    sessionRef.current = session
    confirmedConfigRef.current = confirmedConfigOptions
  }, [session, confirmedConfigOptions])

  const setSession = useCallback((
    value: AcpSessionSnapshot | null | ((current: AcpSessionSnapshot | null) => AcpSessionSnapshot | null),
    options?: { confirmedConfigOptions?: AcpSessionSnapshot['configOptions'] | null },
  ) => {
    updateAcpSessionState(agentId, current => {
      const nextSession = typeof value === 'function' ? value(current.session) : value
      const nextConfirmed = options && Object.prototype.hasOwnProperty.call(options, 'confirmedConfigOptions')
        ? (options.confirmedConfigOptions ?? null)
        : current.confirmedConfigOptions
      sessionRef.current = nextSession
      confirmedConfigRef.current = nextConfirmed
      if (nextSession === current.session && nextConfirmed === current.confirmedConfigOptions) return current
      return { ...current, session: nextSession, confirmedConfigOptions: nextConfirmed }
    })
  }, [agentId])

  const setError = useCallback((nextError: string) => {
    updateAcpSessionState(agentId, current => (
      nextError === current.error ? current : { ...current, error: nextError }
    ))
  }, [agentId])

  const refreshInFlightRef = useRef(false)
  const refreshQueuedRef = useRef(false)
  const refreshAbortRef = useRef<AbortController | null>(null)

  const refresh = useCallback(async (options?: { force?: boolean; preserveError?: boolean }) => {
    if (!agentId || !active) return
    if (mutationRef.current) {
      refreshAfterMutationRef.current = true
      return
    }
    if (!options?.force && refreshInFlightRef.current) {
      refreshQueuedRef.current = true
      return
    }
    refreshInFlightRef.current = true
    refreshQueuedRef.current = false
    const requestMutationSequence = mutationSequenceRef.current
    const lease = refreshOwnershipRef.current.begin()
    const signal = refreshAbortRef.current?.signal
    try {
      const response = await fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-session?includeEntries=0`), signal ? { signal } : undefined)
      const body = await response.json().catch(() => null) as { session?: AcpSessionSnapshot | null; pending?: boolean; error?: string } | null
      if (response.status === 202 && body?.pending === true && body.session === null) {
        if (!lease.isCurrent() || mutationRef.current || mutationSequenceRef.current !== requestMutationSequence) {
          if (lease.isCurrent() && mutationRef.current) refreshAfterMutationRef.current = true
          return
        }
        setSession(null, { confirmedConfigOptions: null })
        setError('')
        setValidatedScope('')
        return
      }
      if (!response.ok || !body?.session) throw new Error(body?.error || `Failed to read ACP session (${response.status})`)
      if (
        !lease.isCurrent()
        || mutationRef.current
        || mutationSequenceRef.current !== requestMutationSequence
      ) {
        if (lease.isCurrent() && mutationRef.current) refreshAfterMutationRef.current = true
        return
      }
      const confirmedOptions = body.session.configOptions
      const nextSession = optimisticDeferredSession(body.session)
      sessionRef.current = nextSession
      confirmedConfigRef.current = confirmedOptions
      setSession(nextSession, { confirmedConfigOptions: confirmedOptions })
      if (!options?.preserveError) setError('')
      setValidatedScope(validationScope)
    } catch (nextError) {
      if (nextError instanceof DOMException && nextError.name === 'AbortError') return
      if (
        !lease.isCurrent()
        || mutationRef.current
        || mutationSequenceRef.current !== requestMutationSequence
      ) {
        if (lease.isCurrent() && mutationRef.current) refreshAfterMutationRef.current = true
        return
      }
      setValidatedScope('')
      setError(nextError instanceof Error ? nextError.message : 'Failed to read ACP session')
    } finally {
      if (lease.isCurrent()) {
        refreshInFlightRef.current = false
        if (refreshQueuedRef.current) {
          refreshQueuedRef.current = false
          void refresh()
        }
      }
    }
  }, [active, agentId, setError, setSession, validationScope])

  useEffect(() => {
    const controller = new AbortController()
    const refreshOwnership = refreshOwnershipRef.current
    const mutationOwnership = mutationOwnershipRef.current
    const accountMutationOwnership = accountMutationOwnershipRef.current
    refreshAbortRef.current = controller
    refreshInFlightRef.current = false
    refreshQueuedRef.current = false
    refreshAfterMutationRef.current = false
    refreshOwnership.invalidate()
    mutationOwnership.invalidate()
    mutationAbortRef.current?.abort()
    mutationAbortRef.current = null
    mutationSequenceRef.current += 1
    mutationRef.current = null
    accountMutationOwnership.invalidate()
    accountMutationSequenceRef.current += 1
    accountMutationRef.current = null
    setUpdatingId('')
    setPendingConfigChanges([])
    setAuthenticatingId('')
    setLoggingOut(false)
    if (!active) setValidatedScope('')
    return () => {
      controller.abort()
      if (refreshAbortRef.current === controller) refreshAbortRef.current = null
      refreshOwnership.invalidate()
      mutationOwnership.invalidate()
      mutationAbortRef.current?.abort()
      mutationAbortRef.current = null
      mutationSequenceRef.current += 1
      mutationRef.current = null
      accountMutationOwnership.invalidate()
      accountMutationSequenceRef.current += 1
      accountMutationRef.current = null
      refreshInFlightRef.current = false
      refreshQueuedRef.current = false
      refreshAfterMutationRef.current = false
    }
  }, [active, agentId])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshSignal])

  useEffect(() => {
    // Read the state field directly so the effect depends on it rather than the
    // whole authTerminal object, avoiding needless interval restarts.
    const authState = session?.authTerminal?.state
    if (!authState || !['running', 'completed'].includes(authState)) return undefined
    const timer = window.setInterval(() => { void refresh() }, 500)
    return () => window.clearInterval(timer)
  }, [refresh, session?.authTerminal?.state, session?.authTerminal?.terminalId])

  const patchSession = useCallback(async (id: string, patch: Record<string, unknown>) => {
    if (!agentId || !authoritative || mutationRef.current) return false
    const requestAgentId = agentId
    const lease = mutationOwnershipRef.current.begin()
    const sequence = ++mutationSequenceRef.current
    mutationRef.current = { agentId: requestAgentId, id, sequence }
    const rollbackSession = sessionRef.current
    const rollbackSessionId = rollbackSession?.sessionId || ''
    const optimisticSession = optimisticConfigSession(rollbackSession, patch)
    const configChanges = configChangesFromPatch(patch)
    if (optimisticSession !== rollbackSession) {
      sessionRef.current = optimisticSession
      setSession(optimisticSession)
    }
    setPendingConfigChanges(configChanges)
    setUpdatingId(id)
    const controller = new AbortController()
    mutationAbortRef.current = controller
    const timeoutId = window.setTimeout(() => controller.abort(), PATCH_TIMEOUT_MS)
    let reconcileAfterSettle = false
    let preserveErrorOnReconcile = false
    try {
      const response = await fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-session`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
        signal: controller.signal,
      })
      const body = await response.json().catch(() => null) as {
        sessionId?: string
        modeId?: string
        deferred?: boolean
        configOptions?: AcpSessionSnapshot['configOptions']
        appliedConfigOptions?: AcpAppliedConfigOption[]
        deferredConfigOptions?: AcpSessionSnapshot['deferredConfigOptions']
        deferredModeId?: string
        homeDefaultsWarning?: string
        error?: string
      } | null
      if (!response.ok) throw new Error(body?.error || `Failed to update ACP session (${response.status})`)
      if (body?.deferred !== true && !configChangesConfirmed(body?.configOptions, configChanges, body?.appliedConfigOptions)) {
        throw new Error('ACP Agent did not confirm the requested configuration')
      }
      if (!lease.isCurrent() || mutationRef.current?.sequence !== sequence) {
        return false
      }
      if (body?.sessionId && rollbackSessionId && body.sessionId !== rollbackSessionId) {
        reconcileAfterSettle = true
        return false
      }
      const nextConfirmedConfig = body?.configOptions && body.deferred !== true
        ? body.configOptions
        : confirmedConfigRef.current
      setSession(current => {
        if (!current) return current
        const updatedBase: AcpSessionSnapshot = {
          ...current,
          ...(body?.modeId ? {
            currentModeId: body.modeId,
            modes: current.modes ? { ...current.modes, currentModeId: body.modeId } : current.modes,
          } : {}),
          ...(body?.configOptions && body.deferred !== true ? {
            configOptions: body.configOptions,
            deferredConfigOptions: body.deferredConfigOptions || [],
          } : {}),
          ...(body?.deferred === true && body?.deferredConfigOptions ? { deferredConfigOptions: body.deferredConfigOptions } : {}),
          ...(typeof body?.deferredModeId === 'string' ? { deferredModeId: body.deferredModeId } : {}),
        }
        const next = body?.deferred === true ? optimisticDeferredSession(updatedBase) : updatedBase
        sessionRef.current = next
        return next
      }, body?.configOptions && body.deferred !== true ? { confirmedConfigOptions: nextConfirmedConfig } : undefined)
      setError(body?.homeDefaultsWarning || '')
      return true
    } catch (nextError) {
      reconcileAfterSettle = true
      preserveErrorOnReconcile = true
      if (
        rollbackSession
        && lease.isCurrent()
        && mutationRef.current?.sequence === sequence
      ) {
        sessionRef.current = rollbackSession
        setSession(rollbackSession)
      }
      if (
        lease.isCurrent()
        && mutationRef.current?.sequence === sequence
      ) {
        const message = nextError instanceof DOMException && nextError.name === 'AbortError'
          ? 'ACP session update timed out'
          : (nextError instanceof Error ? nextError.message : 'Failed to update ACP session')
        setError(message)
      }
      return false
    } finally {
      window.clearTimeout(timeoutId)
      if (mutationAbortRef.current === controller) mutationAbortRef.current = null
      if (mutationRef.current?.sequence === sequence) {
        // Advance sequence on settle so any GET initiated before or during this
        // PATCH cannot overwrite the confirmed result.
        mutationSequenceRef.current += 1
        mutationRef.current = null
        setUpdatingId('')
        setPendingConfigChanges([])
        const needsRefresh = refreshAfterMutationRef.current || reconcileAfterSettle
        refreshAfterMutationRef.current = false
        if (needsRefresh && lease.isCurrent()) {
          void refresh({ preserveError: preserveErrorOnReconcile })
        }
      }
    }
  }, [agentId, authoritative, refresh, setError, setSession])

  const setMode = useCallback(
    (modeId: string) => patchSession('mode', { modeId }),
    [patchSession],
  )
  const setConfigOption = useCallback(
    (configId: string, value: string | boolean) => patchSession(configId, { configId, value }),
    [patchSession],
  )
  const setConfigOptions = useCallback(
    (changes: Array<{ configId: string; value: string | boolean }>) => patchSession(
      changes.map(change => change.configId).join(':'),
      { configOptions: changes },
    ),
    [patchSession],
  )

  const authenticate = useCallback(async (methodId: string) => {
    if (!agentId || !authoritative || accountMutationRef.current) return false
    const requestAgentId = agentId
    const lease = accountMutationOwnershipRef.current.begin()
    const sequence = ++accountMutationSequenceRef.current
    accountMutationRef.current = { agentId: requestAgentId, sequence }
    setAuthenticatingId(methodId)
    try {
      const response = await fetch(appPath(`/api/agents/${encodeURIComponent(requestAgentId)}/acp-session/authenticate`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ methodId }),
      })
      const body = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(body?.error || `Failed to authenticate ACP Agent (${response.status})`)
      if (
        !lease.isCurrent()
        || accountMutationRef.current?.sequence !== sequence
      ) return false
      setError('')
      await refresh({ force: true })
      return lease.isCurrent()
        && accountMutationRef.current?.sequence === sequence
    } catch (nextError) {
      if (
        lease.isCurrent()
        && accountMutationRef.current?.sequence === sequence
      ) setError(nextError instanceof Error ? nextError.message : 'Failed to authenticate ACP Agent')
      return false
    } finally {
      if (accountMutationRef.current?.sequence === sequence) {
        accountMutationRef.current = null
        setAuthenticatingId('')
      }
    }
  }, [agentId, authoritative, refresh, setError])

  const logout = useCallback(async () => {
    if (!agentId || !authoritative || accountMutationRef.current) return false
    const requestAgentId = agentId
    const lease = accountMutationOwnershipRef.current.begin()
    const sequence = ++accountMutationSequenceRef.current
    accountMutationRef.current = { agentId: requestAgentId, sequence }
    setLoggingOut(true)
    try {
      const response = await fetch(appPath(`/api/agents/${encodeURIComponent(requestAgentId)}/acp-session/logout`), {
        method: 'POST',
      })
      const body = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(body?.error || `Failed to log out ACP Agent (${response.status})`)
      if (
        !lease.isCurrent()
        || accountMutationRef.current?.sequence !== sequence
      ) return false
      setError('')
      await refresh({ force: true })
      return lease.isCurrent()
        && accountMutationRef.current?.sequence === sequence
    } catch (nextError) {
      if (
        lease.isCurrent()
        && accountMutationRef.current?.sequence === sequence
      ) setError(nextError instanceof Error ? nextError.message : 'Failed to log out ACP Agent')
      return false
    } finally {
      if (accountMutationRef.current?.sequence === sequence) {
        accountMutationRef.current = null
        setLoggingOut(false)
      }
    }
  }, [agentId, authoritative, refresh, setError])

  return {
    session,
    confirmedConfigOptions: confirmedConfigOptions ?? session?.configOptions ?? null,
    pendingConfigChanges,
    error,
    updatingId,
    authenticatingId,
    loggingOut,
    authoritative,
    configDeferred: authoritative && Boolean(session?.deferredConfigOptions?.length || session?.deferredModeId),
    configOptionsDeferred: authoritative && Boolean(session?.deferredConfigOptions?.length),
    modeDeferred: authoritative && Boolean(session?.deferredModeId),
    setMode,
    setConfigOption,
    setConfigOptions,
    authenticate,
    logout,
  }
}
