import { replaceComposerText } from './composer-document-editor'
import { composerDocumentText, literalComposerDocument } from '../../../shared/composer-document.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Agent } from '@/types/agent'
import { existingComposerStateUpdateKey } from './agent-composer-state-key'
import {
  composerStateAliasKeysForAgent,
  composerStateKeyForAgent,
  createDefaultAgentComposerState,
  mergeAgentComposerStates,
  type AgentComposerState,
} from './composer-state'
import {
  acpComposerStateAliasKeysForAgent,
  acpComposerStateKeyForAgent,
} from './acp/acp-composer-state'
import {
  loadAgentComposerCheckpoint,
  nextAgentComposerCheckpointTimestamp,
  saveAgentComposerCheckpoint,
} from './composer-persistence'

type PermissionSwitchReplacement = {
  originalAgentId: string
  replacementAgentId: string
  transitionFromAgentId?: string
} | null

interface UseAgentComposerStateOptions {
  agents: Agent[]
  permissionSwitchingAgentId?: string | null
  permissionSwitchReplacement: PermissionSwitchReplacement
  onDiscardAttachment: (attachment: AgentComposerState['attachments'][number]) => void
}

export function useAgentComposerState({
  agents,
  permissionSwitchingAgentId,
  permissionSwitchReplacement,
  onDiscardAttachment,
}: UseAgentComposerStateOptions) {
  const initialCheckpointRef = useRef<ReturnType<typeof loadAgentComposerCheckpoint> | null>(null)
  if (initialCheckpointRef.current === null) {
    initialCheckpointRef.current = loadAgentComposerCheckpoint()
  }
  const [composerByAgentKey, setComposerByAgentKey] = useState<Record<string, AgentComposerState>>(
    initialCheckpointRef.current.states,
  )
  const composerStateUpdatedAtRef = useRef(initialCheckpointRef.current.updatedAtByKey)
  const composerStateDeletedAtRef = useRef(new Map<string, number>())
  const composerByAgentKeyRef = useRef(composerByAgentKey)
  // Input transactions own the current draft immediately. React rendering may
  // lag behind pagehide, so persistence must not depend on the last render.
  const commitComposerState = useCallback((update: (current: Record<string, AgentComposerState>) => Record<string, AgentComposerState>) => {
    const current = composerByAgentKeyRef.current
    const next = update(current)
    if (next === current) return
    composerByAgentKeyRef.current = next
    setComposerByAgentKey(next)
  }, [])

  const nextCheckpointTimestamp = useCallback((composerKey: string) => (
    nextAgentComposerCheckpointTimestamp(
      composerKey,
      composerStateUpdatedAtRef.current,
      composerStateDeletedAtRef.current,
    )
  ), [])

  const persistComposerCheckpoint = useCallback(() => {
    saveAgentComposerCheckpoint(
      composerByAgentKeyRef.current,
      composerStateUpdatedAtRef.current,
      composerStateDeletedAtRef.current,
    )
  }, [])

  useEffect(() => {
    const timeout = window.setTimeout(persistComposerCheckpoint, 250)
    return () => window.clearTimeout(timeout)
  }, [composerByAgentKey, persistComposerCheckpoint])

  useEffect(() => {
    window.addEventListener('pagehide', persistComposerCheckpoint)
    return () => window.removeEventListener('pagehide', persistComposerCheckpoint)
  }, [persistComposerCheckpoint])

  useLayoutEffect(() => {
    const retainedComposerKeys = new Set(
      agents
        .filter(agent => !agent.archived && agent.status !== 'dead' && agent.status !== 'stopped')
        .flatMap(agent => [composerStateKeyForAgent(agent), acpComposerStateKeyForAgent(agent)])
        .filter(Boolean)
    )
    if (permissionSwitchingAgentId) {
      retainedComposerKeys.add(permissionSwitchingAgentId)
      retainedComposerKeys.add(`acp:${permissionSwitchingAgentId}`)
    }
    commitComposerState(current => {
      let next = current
      let changed = false
      const mutable = () => {
        if (next === current) next = { ...current }
        changed = true
        return next
      }

      if (permissionSwitchReplacement) {
        const replacementAgent = agents.find(agent => (
          agent.id === permissionSwitchReplacement.replacementAgentId
        ))
        const sourceAgentIds = Array.from(new Set([
          permissionSwitchReplacement.originalAgentId,
          permissionSwitchReplacement.transitionFromAgentId,
          ...(replacementAgent?.restartedFromAgentIds ?? []),
          replacementAgent?.restartedFromAgentId,
        ].filter((agentId): agentId is string => (
          Boolean(agentId)
          && agentId !== permissionSwitchReplacement.replacementAgentId
        ))))
        const moveReplacementState = (sourceKey: string, replacementKey: string) => {
          if (sourceKey === replacementKey) return
          const sourceState = next[sourceKey]
          if (!sourceState) return
          const nextStateByKey = mutable()
          const replacementState = nextStateByKey[replacementKey]
          nextStateByKey[replacementKey] = replacementState
            ? mergeAgentComposerStates(replacementState, sourceState)
            : sourceState
          composerStateUpdatedAtRef.current.set(replacementKey, Math.max(
            nextCheckpointTimestamp(replacementKey),
            (composerStateUpdatedAtRef.current.get(sourceKey) || 0) + 1,
          ))
          composerStateDeletedAtRef.current.delete(replacementKey)
          composerStateDeletedAtRef.current.set(sourceKey, nextCheckpointTimestamp(sourceKey))
          composerStateUpdatedAtRef.current.delete(sourceKey)
          delete nextStateByKey[sourceKey]
        }
        const replacementTerminalKey = replacementAgent
          ? composerStateKeyForAgent(replacementAgent)
          : permissionSwitchReplacement.replacementAgentId
        const replacementAcpKey = replacementAgent
          ? acpComposerStateKeyForAgent(replacementAgent)
          : `acp:${permissionSwitchReplacement.replacementAgentId}`
        sourceAgentIds.forEach(sourceAgentId => {
          moveReplacementState(sourceAgentId, replacementTerminalKey)
          moveReplacementState(`acp:${sourceAgentId}`, replacementAcpKey)
        })
      }

      agents.forEach(agent => {
        const canonicalKey = composerStateKeyForAgent(agent)
        if (!canonicalKey) return
        composerStateAliasKeysForAgent(agent).forEach(aliasKey => {
          if (aliasKey === canonicalKey) return
          const aliasState = next[aliasKey]
          if (!aliasState) return
          const nextStateByKey = mutable()
          nextStateByKey[canonicalKey] = nextStateByKey[canonicalKey]
            ? mergeAgentComposerStates(nextStateByKey[canonicalKey], aliasState)
            : aliasState
          composerStateUpdatedAtRef.current.set(canonicalKey, Math.max(
            nextCheckpointTimestamp(canonicalKey),
            (composerStateUpdatedAtRef.current.get(aliasKey) || 0) + 1,
          ))
          composerStateDeletedAtRef.current.delete(canonicalKey)
          composerStateDeletedAtRef.current.set(aliasKey, nextCheckpointTimestamp(aliasKey))
          composerStateUpdatedAtRef.current.delete(aliasKey)
          delete nextStateByKey[aliasKey]
        })
        const acpCanonicalKey = acpComposerStateKeyForAgent(agent)
        acpComposerStateAliasKeysForAgent(agent).forEach(aliasKey => {
          if (aliasKey === acpCanonicalKey) return
          const aliasState = next[aliasKey]
          if (!aliasState) return
          const nextStateByKey = mutable()
          nextStateByKey[acpCanonicalKey] = nextStateByKey[acpCanonicalKey]
            ? mergeAgentComposerStates(nextStateByKey[acpCanonicalKey], aliasState)
            : aliasState
          composerStateUpdatedAtRef.current.set(acpCanonicalKey, Math.max(
            nextCheckpointTimestamp(acpCanonicalKey),
            (composerStateUpdatedAtRef.current.get(aliasKey) || 0) + 1,
          ))
          composerStateDeletedAtRef.current.delete(acpCanonicalKey)
          composerStateDeletedAtRef.current.set(aliasKey, nextCheckpointTimestamp(aliasKey))
          composerStateUpdatedAtRef.current.delete(aliasKey)
          delete nextStateByKey[aliasKey]
        })
      })

      Object.entries(next).forEach(([composerKey, state]) => {
        if (retainedComposerKeys.has(composerKey)) return
        // Agent replacement is delivered as several authoritative updates. A
        // chained restart can therefore make every member of the lineage
        // briefly absent from `agents`. User-owned Composer state must survive
        // that transport gap; a later lineage-bearing Agent will canonicalize
        // the preserved key. Empty UI-only state is still safe to discard.
        if (
          state.draft
          || Boolean(state.selection && (state.selection.mode || state.selection.model || state.selection.effort))
          || (state.contextReferences?.length ?? 0) > 0
          || state.attachments.length > 0
          || state.mode !== 'default'
          || state.history.entries.length > 0
          || (state.pendingFollowUp?.messages.length ?? 0) > 0
          || (state.submissions?.length ?? 0) > 0
        ) {
          return
        }
        const nextStateByKey = mutable()
        state.attachments.forEach(onDiscardAttachment)
        composerStateDeletedAtRef.current.set(composerKey, nextCheckpointTimestamp(composerKey))
        composerStateUpdatedAtRef.current.delete(composerKey)
        delete nextStateByKey[composerKey]
      })
      return changed ? next : current
    })
  }, [agents, commitComposerState, nextCheckpointTimestamp, onDiscardAttachment, permissionSwitchingAgentId, permissionSwitchReplacement])

  const canonicalKeyByAlias = useMemo(() => {
    const map = new Map<string, string>()
    for (const agent of agents) {
      const terminalCanonicalKey = composerStateKeyForAgent(agent)
      if (terminalCanonicalKey) {
        if (!map.has(terminalCanonicalKey)) map.set(terminalCanonicalKey, terminalCanonicalKey)
        for (const aliasKey of composerStateAliasKeysForAgent(agent)) {
          if (!map.has(aliasKey)) map.set(aliasKey, terminalCanonicalKey)
        }
      }
      const acpCanonicalKey = acpComposerStateKeyForAgent(agent)
      if (acpCanonicalKey) {
        if (!map.has(acpCanonicalKey)) map.set(acpCanonicalKey, acpCanonicalKey)
        for (const aliasKey of acpComposerStateAliasKeysForAgent(agent)) {
          if (!map.has(aliasKey)) map.set(aliasKey, acpCanonicalKey)
        }
      }
    }
    return map
  }, [agents])

  const resolveComposerStateKey = useCallback((composerKey: string) => {
    if (!composerKey) return ''
    return canonicalKeyByAlias.get(composerKey) ?? composerKey
  }, [canonicalKeyByAlias])

  const updateComposerStateForKey = useCallback((composerKey: string, updater: (state: AgentComposerState) => AgentComposerState) => {
    commitComposerState(current => {
      const canonicalKey = resolveComposerStateKey(composerKey)
      if (!canonicalKey) return current
      const previous = current[canonicalKey] ?? createDefaultAgentComposerState()
      const updated = updater(previous)
      const draftChanged = updated.draft !== previous.draft || updated.draftDocument !== previous.draftDocument
      const nextState = draftChanged && updated.draftDocument && composerDocumentText(updated.draftDocument) !== updated.draft
        ? { ...updated, draftDocument: updated.draft ? replaceComposerText(updated.draftDocument, updated.draft) : undefined }
        : updated
      if (nextState === previous) return current
      composerStateUpdatedAtRef.current.set(canonicalKey, nextCheckpointTimestamp(canonicalKey))
      composerStateDeletedAtRef.current.delete(canonicalKey)
      return { ...current, [canonicalKey]: nextState }
    })
  }, [commitComposerState, nextCheckpointTimestamp, resolveComposerStateKey])

  const updateExistingComposerStateForKey = useCallback((composerKey: string, updater: (state: AgentComposerState) => AgentComposerState) => {
    commitComposerState(current => {
      const canonicalKey = resolveComposerStateKey(composerKey)
      if (!canonicalKey) return current
      const updateKey = existingComposerStateUpdateKey(current, canonicalKey, composerKey)
      const previous = current[updateKey]
      if (!previous) return current
      const updated = updater(previous)
      const draftChanged = updated.draft !== previous.draft || updated.draftDocument !== previous.draftDocument
      const nextState = draftChanged && updated.draftDocument && composerDocumentText(updated.draftDocument) !== updated.draft
        ? { ...updated, draftDocument: updated.draft ? replaceComposerText(updated.draftDocument, updated.draft) : undefined }
        : updated
      if (nextState === previous) return current
      composerStateUpdatedAtRef.current.set(updateKey, nextCheckpointTimestamp(updateKey))
      composerStateDeletedAtRef.current.delete(updateKey)
      return { ...current, [updateKey]: nextState }
    })
  }, [commitComposerState, nextCheckpointTimestamp, resolveComposerStateKey])

  return {
    composerByAgentKey,
    updateComposerStateForKey,
    updateExistingComposerStateForKey,
    moveComposerState: useCallback((sourceKey: string, targetKey: string) => {
      commitComposerState(current => {
        const source = current[sourceKey]
        if (!source || sourceKey === targetKey) return current
        const target = current[targetKey]
        const merged = target ? mergeAgentComposerStates(target, source) : source
        if (target?.draft && source.draft && target.draft !== source.draft) {
          merged.draftDocument = { version: 1, doc: { type: 'doc', content: [
            ...(source.draftDocument || literalComposerDocument(source.draft)).doc.content || [],
            ...(target.draftDocument || literalComposerDocument(target.draft)).doc.content || [],
          ] } }
          merged.draft = composerDocumentText(merged.draftDocument)
        }
        const next = { ...current, [targetKey]: merged }
        delete next[sourceKey]
        composerStateUpdatedAtRef.current.set(targetKey, nextCheckpointTimestamp(targetKey))
        composerStateDeletedAtRef.current.set(sourceKey, nextCheckpointTimestamp(sourceKey))
        composerStateUpdatedAtRef.current.delete(sourceKey)
        return next
      })
    }, [commitComposerState, nextCheckpointTimestamp]),
  }
}
