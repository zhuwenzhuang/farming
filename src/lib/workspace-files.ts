import { unpackWorkspaceBlameLines, type WorkspaceBlameLine, type WorkspaceBlamePage } from '../../shared/workspace-blame'
import { appPath } from './base-path'
import type { WorkspaceRequest } from '../../shared/browser-protocol'
import {
  requestWorkspace,
  WorkspaceTransportError,
  workspaceInlineMessageLimit,
} from './workspace-request-client'
import type { WorkspaceFileDecorationEntry } from './workspace-file-decorations'

export interface WorkspaceFileEntry {
  name: string
  path: string
  type: 'directory' | 'file' | 'symlink' | 'other'
  size: number
  mtimeMs: number
  version?: string
  ignored?: boolean
  symbolicLink?: boolean
  external?: boolean
  readOnly?: boolean
  linkTarget?: string
  linkError?: 'broken' | 'outside-allowed-roots' | 'unavailable'
  gitStatus?: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'
  gitStatusLabel?: string
  descendantGitStatus?: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'
}

export interface WorkspaceFile {
  path: string
  content: string
  size: number
  mtimeMs: number
  sha1: string
  symbolicLink?: boolean
  external?: boolean
  readOnly?: boolean
  gitStatus?: WorkspaceFileEntry['gitStatus']
  gitStatusLabel?: string
  binary?: boolean
  preview?: (
    | { kind: 'image'; mediaType: string }
    | { kind: 'blend'; mediaType: string }
    | { kind: 'video'; mediaType: string }
    | { kind: 'audio'; mediaType: string }
    | { kind: 'pdf'; mediaType: string }
    | { kind: 'spreadsheet'; mediaType: string }
    | { kind: 'binary'; mediaType: string }
    | { kind: 'large-text'; mediaType: string; truncated?: boolean }
  )
  transfer?: { kind: 'http' }
}

export interface WorkspaceFileMove {
  sourcePath: string
  targetPath: string
  sourceDirectory: string
  targetDirectory: string
  sourceVersion?: string
  targetVersion?: string
}

export interface WorkspaceFileCreateResult {
  entry: WorkspaceFileEntry
  file?: WorkspaceFile
}

export interface WorkspaceFileDeleteResult {
  path: string
  parentDirectory: string
  type: WorkspaceFileEntry['type']
  version?: string
}

export type WorkspaceFileBlameLine = WorkspaceBlameLine

export interface WorkspaceIssueLinkRule {
  issueRegexp: string
  linkRegexp: string
}

export interface WorkspaceFileBlame {
  snapshotId?: string
  snapshotBytes?: number
  isGitRepo: boolean
  path: string
  commitUrlTemplate?: string
  authorUrlTemplate?: string
  issueLinkRules?: WorkspaceIssueLinkRule[]
  lines: WorkspaceFileBlameLine[]
}

export interface WorkspaceFileBlameCapability {
  isGitRepo: boolean
  path: string
  available: boolean
  reason?: string
}

export interface WorkspaceFileDiff {
  isGitRepo: boolean
  path: string
  patch: string
  truncated?: boolean
  originalContent?: string
  originalRevision?: string
  originalPath?: string
  modifiedContent?: string
  binary?: boolean
  untracked?: boolean
  deleted?: boolean
}

export interface WorkspaceFileChange {
  submodule?: boolean
  repositoryPath?: string
  repositoryFilePath?: string
  indexStatus?: string
  workingTreeStatus?: string
  path: string
  name: string
  type: WorkspaceFileEntry['type']
  gitStatus: NonNullable<WorkspaceFileEntry['gitStatus']>
  gitStatusLabel: string
  previousPath?: string
}

export interface WorkspaceChangesCompleteness {
  revision?: string
  trackedCount?: number
  untrackedCount?: number
  trackedTruncated?: boolean
  untrackedTruncated?: boolean
}

export interface WorkspaceFileChanges extends WorkspaceChangesCompleteness {
  repositories?: Array<WorkspaceChangesCompleteness & { path: string; uninitialized?: boolean; error?: string; truncated: boolean }>
  items: WorkspaceFileChange[]
  truncated: boolean
}

export interface WorkspaceGitWorktree {
  workspace: string
  head: string
  branch: string
  bare: boolean
  detached: boolean
  locked: boolean
  lockReason: string
  prunable: boolean
  pruneReason: string
  current: boolean
  main: boolean
}

export interface WorkspaceGitWorktrees {
  isGitRepo: boolean
  commonDir: string
  currentWorkspace: string
  mainWorkspace: string
  items: WorkspaceGitWorktree[]
}

export type WorkspaceGitBranchBlockedReason =
  | ''
  | 'not-git-repository'
  | 'not-main-worktree'
  | 'dirty-worktree'
  | 'no-switchable-branch'
  | 'active-agents'
  | 'pending-agent-starts'

export interface WorkspaceGitBranch {
  name: string
  head: string
  current: boolean
  checkedOutWorkspace: string
}

export interface WorkspaceGitBranches {
  isGitRepo: boolean
  workspace: string
  mainWorkspace: string
  currentBranch: string
  head: string
  dirtyCount: number
  canSwitch: boolean
  blockedReasonCode: WorkspaceGitBranchBlockedReason
  blockedReason: string
  blockingAgentIds: string[]
  items: WorkspaceGitBranch[]
  truncated: boolean
}

export interface WorkspaceGitBranchSwitchResult extends WorkspaceGitBranches {
  switched: boolean
  uncertain: boolean
  requestId: string
  previousBranch?: string
  previousHead?: string
  error?: string
}

export interface WorkspaceGitHistoryReference {
  id: string
  name: string
  category: 'head' | 'local-branch' | 'remote-branch' | 'tag' | 'reference'
}

export interface WorkspaceGitHistoryItem {
  id: string
  displayId: string
  parentIds: string[]
  subject: string
  message: string
  author: string
  authorEmail: string
  timestamp?: number
  references: WorkspaceGitHistoryReference[]
}

export interface WorkspaceGitHistory {
  isGitRepo: boolean
  branch: string
  head: string
  scope: 'current' | 'all'
  items: WorkspaceGitHistoryItem[]
  hasMore: boolean
  nextSkip: number | null
  nextCursor?: string | null
}

export interface WorkspaceGitHistoryChange {
  path: string
  previousPath?: string
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type-changed'
  statusLabel: string
}

export interface WorkspaceGitHistoryChanges {
  commit: string
  comparisonBase: string
  parent: string | null
  parentIds: string[]
  items: WorkspaceGitHistoryChange[]
  truncated: boolean
}

export interface WorkspaceFileLineChangesHunk {
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  heading: string
  patch: string
}

export interface WorkspaceFileLineChanges {
  isGitRepo: boolean
  path: string
  mode: 'working' | 'previous'
  lineNumber: number
  lookupLineNumber: number
  targetSide: 'working' | 'revision'
  available: boolean
  reason?: string
  patch: string
  hunk: WorkspaceFileLineChangesHunk | null
  truncated?: boolean
  commit?: {
    hash: string
    shortHash: string
    author: string
    authorTimeIso: string
    summary: string
  }
}

export interface WorkspaceFileSearchMatch {
  kind?: 'content' | 'path'
  entryType?: WorkspaceFileEntry['type']
  path: string
  lineNumber: number
  lines: string
  ranges: Array<{ start: number; end: number }>
}

export interface WorkspaceFileSearchResult {
  query: string
  path: string
  matches: WorkspaceFileSearchMatch[]
  truncated: boolean
  timeoutMs?: number
}


export class WorkspaceFileApiError extends Error {
  status: number
  details: unknown

  constructor(message: string, status: number, details?: unknown) {
    super(message)
    this.name = 'WorkspaceFileApiError'
    this.status = status
    this.details = details
  }
}

export function isWorkspaceSnapshotStale(error: unknown): boolean {
  return error instanceof WorkspaceFileApiError && error.status === 409
    && typeof error.details === 'object' && error.details !== null
    && 'reason' in error.details && error.details.reason === 'snapshot-stale'
}

// Read-only callers explicitly opt in; mutations never use this helper.
export async function retryWorkspaceSnapshotRead<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try { return await read() } catch (error) {
    if (!isWorkspaceSnapshotStale(error) || signal?.aborted) throw error
    return read()
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as { error?: string; details?: unknown }
  if (!response.ok) {
    throw new WorkspaceFileApiError(body.error || `Workspace file request failed (${response.status})`, response.status, body.details)
  }
  return body as T
}

async function runWorkspaceRequest<T>(
  request: WorkspaceRequest,
  options: { mutation?: boolean; signal?: AbortSignal; timeoutMs?: number; priority?: 'interactive' | 'background' } = {},
): Promise<T> {
  try {
    return await requestWorkspace<T>(request, options)
  } catch (error) {
    if (error instanceof WorkspaceTransportError) {
      const structuredDetails = error.details && typeof error.details === 'object'
        ? error.details as Record<string, unknown>
        : null
      throw new WorkspaceFileApiError(error.message, error.status, {
        ...(structuredDetails ?? (error.details === undefined ? {} : { details: error.details })),
        code: error.code,
        uncertain: error.uncertain,
      })
    }
    throw error
  }
}

export function validateWorkspaceContext(rootId: string, entries: Array<{ path: string; kind: 'file' | 'directory' }>, signal?: AbortSignal) {
  return runWorkspaceRequest<{ valid: true }>({ operation: 'context-paths', rootId, entries }, { signal })
}

export interface WorkspaceTreePage {
  path: string
  items: WorkspaceFileEntry[]
  total?: number
  nextCursor?: string | null
}

export function fetchWorkspaceTreePage(rootId: string, directoryPath = '', options: { cursor?: string; signal?: AbortSignal } = {}) {
  return runWorkspaceRequest<WorkspaceTreePage>({ operation: 'tree', rootId, path: directoryPath,
    ...(options.cursor ? { cursor: options.cursor } : {}) }, { signal: options.signal })
}

export function releaseWorkspaceTree(rootId: string, directoryPath: string, cursor: string) {
  void runWorkspaceRequest({ operation: 'tree', rootId, path: directoryPath, cursor, release: true }).catch(() => {})
}

// A caller which stops at a page boundary owns the remaining cursor.
// A completed, failed or cancelled transfer releases its snapshot here.
async function readWorkspaceTreePages(
  rootId: string,
  directoryPath: string,
  maxPages: number,
  signal?: AbortSignal,
  startCursor?: string,
) {
  const items: WorkspaceFileEntry[] = []
  let cursor = startCursor
  let releaseCursor = cursor
  let resolvedPath = directoryPath
  let pages = 0
  try {
    do {
      signal?.throwIfAborted()
      const page = await fetchWorkspaceTreePage(rootId, directoryPath, { cursor, signal })
      resolvedPath = page.path
      items.push(...page.items)
      pages++
      cursor = page.nextCursor || undefined
      if (cursor) releaseCursor = cursor
    } while (cursor && pages < maxPages)
    signal?.throwIfAborted()
    if (cursor) releaseCursor = undefined
    return { path: resolvedPath, items, nextCursor: cursor }
  } finally {
    if (releaseCursor) releaseWorkspaceTree(rootId, directoryPath, releaseCursor)
  }
}

export async function fetchWorkspaceTreeWindow(
  rootId: string,
  directoryPath: string,
  previous: { nextCursor: string; pages: number } | undefined,
  signal: AbortSignal,
) {
  const pages = (previous?.pages ?? 0) + 1
  try {
    const page = await readWorkspaceTreePages(rootId, directoryPath, 1, signal, previous?.nextCursor)
    return { ...page, pages, append: Boolean(previous) }
  } catch (error) {
    if (!previous || signal.aborted || !isWorkspaceSnapshotStale(error)) throw error
    // A mount change or expiry invalidates the entire listing. Rebuild only
    // through the requested page and commit that prefix atomically. A second
    // invalidation must reach the explicit Retry control.
    const fresh = await readWorkspaceTreePages(rootId, directoryPath, pages, signal)
    return { ...fresh, pages, append: false }
  }
}

export async function fetchWorkspaceTree(rootId: string, directoryPath = '', options: { signal?: AbortSignal } = {}) {
  const { path, items } = await readWorkspaceTreePages(rootId, directoryPath, Infinity, options.signal)
  return { path, items }
}

const MAX_WORKSPACE_TREE_DECORATION_ENTRIES = 4096
const WORKSPACE_REQUEST_ENVELOPE_RESERVE_BYTES = 4096

export function workspaceTreeDecorationBatches(
  rootId: string,
  directoryPath: string,
  entryPaths: string[],
  maxRequestBytes = workspaceInlineMessageLimit() - WORKSPACE_REQUEST_ENVELOPE_RESERVE_BYTES,
) {
  const emptyRequest: WorkspaceRequest = {
    operation: 'tree-decorations',
    rootId,
    ...(directoryPath ? { path: directoryPath } : {}),
    entryPaths: [],
  }
  const encoder = new TextEncoder()
  const baseBytes = encoder.encode(JSON.stringify(emptyRequest)).byteLength - 2
  const batches: string[][] = []
  let batch: string[] = []
  let batchBytes = baseBytes + 2

  for (const entryPath of entryPaths) {
    const entryBytes = encoder.encode(JSON.stringify(entryPath)).byteLength + (batch.length > 0 ? 1 : 0)
    if (batch.length > 0 && (
      batch.length >= MAX_WORKSPACE_TREE_DECORATION_ENTRIES
      || batchBytes + entryBytes > maxRequestBytes
    )) {
      batches.push(batch)
      batch = []
      batchBytes = baseBytes + 2
    }
    const firstEntryBytes = encoder.encode(JSON.stringify(entryPath)).byteLength
    if (batchBytes + firstEntryBytes > maxRequestBytes) {
      throw new Error('Workspace tree decoration path exceeds the inline request limit')
    }
    batch.push(entryPath)
    batchBytes += firstEntryBytes + (batch.length > 1 ? 1 : 0)
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}

export async function fetchWorkspaceTreeDecorations(
  rootId: string,
  directoryPath: string,
  entryPaths: string[],
  options: { signal?: AbortSignal } = {},
) {
  const items: WorkspaceFileDecorationEntry[] = []
  for (const batch of workspaceTreeDecorationBatches(rootId, directoryPath, entryPaths)) {
    const result = await runWorkspaceRequest<{ path: string; items: WorkspaceFileDecorationEntry[] }>({
      operation: 'tree-decorations',
      rootId,
      ...(directoryPath ? { path: directoryPath } : {}),
      entryPaths: batch,
    }, { signal: options.signal })
    items.push(...result.items)
  }
  return { path: directoryPath, items }
}

export async function fetchWorkspaceFile(rootId: string, filePath: string, options: { signal?: AbortSignal; exactExternal?: boolean } = {}) {
  const file = await runWorkspaceRequest<WorkspaceFile>({
    operation: 'read-file',
    rootId,
    path: filePath,
    ...(options.exactExternal ? { exactExternal: true } : {}),
  }, { signal: options.signal })
  if (file.transfer?.kind !== 'http') return file
  const response = await fetch(rawWorkspaceFileUrl(rootId, filePath, file.sha1, {
    exactExternal: options.exactExternal,
    transfer: true,
  }), {
    cache: 'no-store',
    signal: options.signal,
  })
  if (!response.ok) {
    throw new WorkspaceFileApiError(`Workspace file transfer failed (${response.status})`, response.status)
  }
  return { ...file, content: await response.text(), transfer: undefined }
}

export function rawWorkspaceFileUrl(rootId: string, filePath: string, sha1?: string, options: { exactExternal?: boolean; transfer?: boolean; htmlPreview?: boolean; download?: boolean } = {}) {
  const params = new URLSearchParams({ rootId, path: filePath })
  if (sha1) params.set('sha1', sha1)
  if (options.exactExternal) params.set('exact', '1')
  if (options.transfer) params.set('transfer', '1')
  if (options.htmlPreview) params.set('htmlPreview', '1')
  if (options.download) params.set('download', '1')
  return appPath(`/api/files/raw?${params.toString()}`)
}

export interface WorkspaceHtmlPreviewSession {
  id: string
  kind: 'static'
  source?: string
  basePath?: string
  expiresAt: number
}

export async function createWorkspaceHtmlPreview(
  rootId: string,
  filePath: string,
  options: { signal?: AbortSignal; exactExternal?: boolean; visualization?: boolean; resourceRoot?: string } = {},
) {
  return runWorkspaceRequest<WorkspaceHtmlPreviewSession>({
    operation: 'create-preview',
    visualization: options.visualization,
    resourceRoot: options.resourceRoot,
    rootId,
    path: filePath,
    ...(options.exactExternal ? { exactExternal: true } : {}),
  }, { signal: options.signal })
}

export function workspaceHtmlPreviewUrl(previewId: string, scope: 'base' | 'root', resourcePath = '') {
  const pathPrefix = appPath(`/api/files/previews/${encodeURIComponent(previewId)}/${scope}/`)
  return resourcePath ? `${pathPrefix}${resourcePath.replace(/^\/+/, '')}` : pathPrefix
}

export async function deleteWorkspaceHtmlPreview(previewId: string) {
  await runWorkspaceRequest<{ deleted: boolean }>({ operation: 'delete-preview', previewId })
}

export async function saveWorkspaceFile(rootId: string, filePath: string, content: string, baseSha1: string, overwrite = false) {
  const request: WorkspaceRequest = {
    operation: 'save-file',
    rootId,
    path: filePath,
    content,
    baseSha1,
    overwrite,
  }
  if (new TextEncoder().encode(JSON.stringify(request)).byteLength < workspaceInlineMessageLimit() - 4096) {
    return runWorkspaceRequest<WorkspaceFile>(request, { mutation: true })
  }
  const response = await fetch(appPath('/api/files/file'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rootId,
      path: filePath,
      content,
      baseSha1,
      overwrite,
    }),
  })
  const body = await readJson<{ file: WorkspaceFile }>(response)
  return body.file
}

export async function moveWorkspaceEntry(rootId: string, sourcePath: string, targetDirectory: string, expectedVersion?: string) {
  return runWorkspaceRequest<WorkspaceFileMove>({
    operation: 'move-entry',
    rootId,
    sourcePath,
    targetDirectory,
    ...(expectedVersion ? { expectedVersion } : {}),
  }, { mutation: true })
}

export async function createWorkspaceEntry(
  rootId: string,
  parentPath: string,
  name: string,
  entryType: 'file' | 'directory',
  options: { signal?: AbortSignal } = {},
) {
  return runWorkspaceRequest<WorkspaceFileCreateResult>({
    operation: 'create-entry',
    rootId,
    parentPath,
    name,
    entryType,
  }, { mutation: true, signal: options.signal })
}

export async function renameWorkspaceEntry(
  rootId: string,
  filePath: string,
  name: string,
  expectedVersion?: string,
  options: { signal?: AbortSignal } = {},
) {
  return runWorkspaceRequest<WorkspaceFileMove>({
    operation: 'rename-entry',
    rootId,
    path: filePath,
    name,
    ...(expectedVersion ? { expectedVersion } : {}),
  }, { mutation: true, signal: options.signal })
}

export async function deleteWorkspaceEntry(
  rootId: string,
  filePath: string,
  expectedVersion?: string,
  options: { signal?: AbortSignal } = {},
) {
  return runWorkspaceRequest<WorkspaceFileDeleteResult>({
    operation: 'delete-entry',
    rootId,
    path: filePath,
    ...(expectedVersion ? { expectedVersion } : {}),
  }, { mutation: true, signal: options.signal })
}

export async function fetchWorkspaceBlame(rootId: string, filePath: string, revision?: string, signal?: AbortSignal, previous?: WorkspaceFileBlame): Promise<WorkspaceFileBlame> {
  const boundedSignal = AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])])
  return retryWorkspaceSnapshotRead(async () => {
    const lines: WorkspaceFileBlameLine[] = []
    let cursor: string | undefined
    let total: number | undefined
    do {
      const page = await runWorkspaceRequest<WorkspaceBlamePage | { unchanged: string }>({
        operation: 'blame', rootId, path: filePath, ...(revision ? { revision } : {}), ...(cursor ? { cursor } : {}),
        ...(!cursor && previous?.snapshotId ? { ifSnapshot: previous.snapshotId } : {}),
      }, { signal: boundedSignal })
      if ('unchanged' in page) {
        if (!cursor && previous?.snapshotId && page.unchanged === previous.snapshotId) return previous
        throw new Error('Invalid blame snapshot confirmation')
      }
      const pageLines = unpackWorkspaceBlameLines(page)
      if (!Number.isSafeInteger(page.total) || page.total < 0 || (total !== undefined && total !== page.total)
        || (page.nextCursor && (!pageLines.length || page.nextCursor === cursor))) throw new Error('Invalid blame page')
      total = page.total
      for (const line of pageLines) lines.push(line)
      if (lines.length > total) throw new Error('Invalid blame page length')
      cursor = page.nextCursor ?? undefined
      if (!cursor) {
        if (lines.length !== total) throw new Error('Incomplete blame snapshot')
        const { path, isGitRepo, snapshotId, snapshotBytes, commitUrlTemplate, authorUrlTemplate, issueLinkRules } = page
        return { path, isGitRepo, snapshotId, snapshotBytes, commitUrlTemplate, authorUrlTemplate, issueLinkRules, lines }
      }
    } while (!boundedSignal.aborted)
    throw boundedSignal.reason
  }, boundedSignal)
}

export async function fetchWorkspaceBlameCapability(rootId: string, filePath: string, revision?: string) {
  return runWorkspaceRequest<WorkspaceFileBlameCapability>({ operation: 'blame-capability', rootId, path: filePath, ...(revision ? { revision } : {}) })
}

export async function fetchWorkspaceDiff(rootId: string, filePath: string, signal?: AbortSignal) {
  return runWorkspaceRequest<WorkspaceFileDiff>({ operation: 'diff', rootId, path: filePath }, { signal })
}

export async function fetchWorkspaceChanges(rootId: string, options: { inventory?: boolean; limit?: number; signal?: AbortSignal; priority?: 'interactive' | 'background' } = {}) {
  return runWorkspaceRequest<WorkspaceFileChanges>({
    operation: 'changes',
    rootId,
    ...(options.inventory ? { inventory: true } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
  }, { signal: options.signal, priority: options.priority })
}

export interface WorkspaceChangePage {
  items: WorkspaceFileChange[]
  total: number
  revision: string
  nextCursor: string | null
}

export function fetchWorkspaceChangePage(rootId: string, repositoryPath: string, scope: 'tracked' | 'untracked', cursor?: string, signal?: AbortSignal) {
  return runWorkspaceRequest<WorkspaceChangePage>({ operation: 'changes', rootId, repositoryPath, scope, cursor, limit: 100 }, { signal })
}

export async function fetchWorkspaceGitWorktrees(rootId: string, options: { signal?: AbortSignal } = {}) {
  return runWorkspaceRequest<WorkspaceGitWorktrees>({ operation: 'worktrees', rootId }, { signal: options.signal })
}

export async function fetchWorkspaceGitBranches(rootId: string, options: { signal?: AbortSignal } = {}) {
  return runWorkspaceRequest<WorkspaceGitBranches>({ operation: 'branches', rootId }, { signal: options.signal })
}

export async function switchWorkspaceGitBranch(
  rootId: string,
  branch: string,
  expectedBranch: string,
  expectedHead: string,
  requestId: string,
  options: { signal?: AbortSignal } = {},
) {
  return runWorkspaceRequest<WorkspaceGitBranchSwitchResult>({
    operation: 'switch-branch',
    rootId,
    branch,
    expectedBranch,
    expectedHead,
    operationId: requestId,
  }, { mutation: true, signal: options.signal })
}

export async function fetchWorkspaceGitHistory(rootId: string, options: { repositoryPath?: string; limit?: number; skip?: number; cursor?: string; scope?: WorkspaceGitHistory['scope']; signal?: AbortSignal } = {}) {
  return runWorkspaceRequest<WorkspaceGitHistory>({
    operation: 'history',
    rootId,
    ...(options.repositoryPath ? { repositoryPath: options.repositoryPath } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
    ...(options.skip ? { skip: options.skip } : {}),
    ...(options.cursor ? { cursor: options.cursor } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
  }, { signal: options.signal })
}

export async function fetchWorkspaceGitHistoryChanges(
  rootId: string,
  commit: string,
  options: { repositoryPath?: string; parent?: string; limit?: number; signal?: AbortSignal } = {},
) {
  return runWorkspaceRequest<WorkspaceGitHistoryChanges>({
    operation: 'history-changes',
    rootId,
    ...(options.repositoryPath ? { repositoryPath: options.repositoryPath } : {}),
    commit,
    ...(options.parent ? { parent: options.parent } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
  }, { signal: options.signal })
}

export async function fetchWorkspaceLineChanges(rootId: string, filePath: string, lineNumber: number, mode: WorkspaceFileLineChanges['mode']) {
  return runWorkspaceRequest<WorkspaceFileLineChanges>({
    operation: 'line-changes', rootId, path: filePath, lineNumber, mode,
  })
}

export function resolveWorkspaceLinkPath(rootId: string, path: string, options: { exactExternal?: boolean; signal?: AbortSignal } = {}) {
  return runWorkspaceRequest<{ path: string; kind: 'file' | 'directory' }>({
    operation: 'resolve-path', rootId, path, ...(options.exactExternal ? { exactExternal: true } : {}),
  }, { signal: options.signal })
}

export async function searchWorkspaceFiles(
  rootId: string,
  query: string,
  options: {
    includeIgnored?: boolean
    path?: string
    limit?: number
    scope?: 'all' | 'file-path' | 'entries' | 'content'
    matchCase?: boolean
    wholeWord?: boolean
    regex?: boolean
    signal?: AbortSignal
  } = {},
) {
  return runWorkspaceRequest<WorkspaceFileSearchResult>({
    operation: 'search',
    rootId,
    query,
    ...(options.includeIgnored ? { includeIgnored: true } : {}),
    ...(options.path ? { path: options.path } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.matchCase ? { matchCase: true } : {}),
    ...(options.wholeWord ? { wholeWord: true } : {}),
    ...(options.regex ? { regex: true } : {}),
  }, { signal: options.signal })
}

export function renewWorkspaceHtmlPreview(previewId: string) {
  return runWorkspaceRequest<{ expiresAt: number }>({ operation: 'renew-preview', previewId })
}
