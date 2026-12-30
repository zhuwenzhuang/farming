import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import { appPath } from '@/lib/base-path'
import { isGlobalWorkspaceFilesAgentId } from '@/lib/global-workspace-files'
import type { useWebSocket } from './useWebSocket'

export type WatchWorkspaceFiles = ReturnType<typeof useWebSocket>['watchWorkspaceFiles']

interface MediaEntry {
  listeners: Set<() => void>
  version?: string
  revision: number
  timer?: ReturnType<typeof setTimeout>
}

// One registration per mounted Project, folded into the editor's socket lease.
// A gallery, thumbnail and player can all observe the same entry.
export function createWorkspaceMediaStore(watch: WatchWorkspaceFiles) {
  const roots = new Map<string, Map<string, MediaEntry>>()
  const registrations = new Map<string, ReturnType<WatchWorkspaceFiles>>()
  const pending = new Set<string>()

  function invalidate(entry: MediaEntry, version?: string) {
    if (version && entry.version === version) return
    entry.version = version
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.revision++
      entry.listeners.forEach(notify => notify())
    }, 180)
  }

  function sync(root: string, entries: Map<string, MediaEntry>) {
    if (pending.has(root)) return
    pending.add(root)
    queueMicrotask(() => {
      pending.delete(root)
      const registration = registrations.get(root)
      if (!entries.size) {
        registration?.close()
        registrations.delete(root)
        roots.delete(root)
        return
      }
      const paths = Array.from(entries.keys())
      if (registration) return registration.update(paths)
      registrations.set(root, watch(root, paths, event => {
        const entry = event.path && entries.get(event.path)
        if (entry && (event.type === 'add' || event.type === 'change' || event.type === 'unlink')) {
          invalidate(entry, event.mediaVersion)
        }
      }, (ready, reason, versions) => {
        for (const path of ready) {
          const entry = entries.get(path)
          const version = versions?.[path]
          if (!entry || !version) continue
          if (reason === 'reconnected' && entry.version !== undefined && entry.version !== version) invalidate(entry, version)
          else entry.version = version
        }
      }, true))
    })
  }

  return (root: string, path: string) => ({
    snapshot: () => roots.get(root)?.get(path)?.revision ?? 0,
    subscribe(notify: () => void) {
      const entries = roots.get(root) ?? new Map<string, MediaEntry>()
      roots.set(root, entries)
      let entry = entries.get(path)
      if (!entry) {
        entry = { listeners: new Set(), revision: 0 }
        entries.set(path, entry)
        sync(root, entries)
      }
      entry.listeners.add(notify)
      return () => {
        entry.listeners.delete(notify)
        if (entry.listeners.size) return
        clearTimeout(entry.timer)
        entries.delete(path)
        sync(root, entries)
      }
    },
  })
}

export const WorkspaceMediaContext = createContext<ReturnType<typeof createWorkspaceMediaStore> | null>(null)
const prefix = appPath('/api/files/raw?')
const idle = { snapshot: () => 0, subscribe: () => () => {} }

export function useWorkspaceMediaUrl(url: string) {
  const store = useContext(WorkspaceMediaContext)
  const binding = useMemo(() => {
    if (!store || !url.startsWith(prefix)) return idle
    const params = new URLSearchParams(url.slice(prefix.length))
    const root = params.get('rootId')
    const path = params.get('path')
    if (!root || !path || isGlobalWorkspaceFilesAgentId(root) || params.has('sha1') || params.has('exact')) return idle
    return store(root, path)
  }, [store, url])
  const revision = useSyncExternalStore(binding.subscribe, binding.snapshot, idle.snapshot)
  return revision ? `${url}&mediaRevision=${revision}` : url
}
