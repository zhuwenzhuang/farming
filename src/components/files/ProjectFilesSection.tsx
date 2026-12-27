import { appNavigationPath } from '@/lib/base-path'
import { COMPACT_VIEWPORT_QUERY } from '@/lib/responsive-mode'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getBackendConnectionSnapshot } from '@/lib/backend-live-status'
import type { WorkspaceFileOpenTarget } from '@/lib/workspace-file-search'
import { parentDirectory, type WorkspaceFileTreeNode } from '@/lib/workspace-file-tree'
import {
  type WorkspaceFile,
  type WorkspaceFileChange,
  type WorkspaceFileDeleteResult,
  type WorkspaceFileMove,
} from '@/lib/workspace-files'
import { workspaceFileOpenTargetForChange } from '@/lib/workspace-open-files'
import type { WorkspaceFileResolveOptions } from '@/lib/workspace-file-model-manager'
import type { RequestOwnershipLease } from '@/lib/request-ownership'
import type { AgentLaunchOption } from '../code/agent-launch-options'
import type { CodeCopy } from '../code/copy'
import {
  loadCodeProjectFilesViewState,
  saveCodeProjectFilesViewState,
} from '../code/workspace-view-state'
import { FileChangesSection } from './FileChangesSection'
import { FileSectionBody } from './FileSectionBody'
import { FileSectionHeader, type FileSectionRefreshStatus } from './FileSectionHeader'
import { FileSectionOverlays } from './FileSectionOverlays'
import { GitHistorySection } from './GitHistorySection'
import {
  OpenEditorsSection,
  type OpenProjectFileSummary,
} from './OpenEditorsSection'
import { useProjectFilesSectionViewModel } from './useProjectFilesSectionViewModel'
import { useWorkspaceFileChanges } from './useWorkspaceFileChanges'
import { useWorkspaceFileFocus } from './useWorkspaceFileFocus'
import { useWorkspaceFileExplorer } from './useWorkspaceFileExplorer'
import { useWorkspaceFileMenuController } from './useWorkspaceFileMenuController'
import { useWorkspaceFileOpenController } from './useWorkspaceFileOpenController'
import { useWorkspaceFileOperationController } from './useWorkspaceFileOperationController'
import { useWorkspaceFileSearch } from './useWorkspaceFileSearch'
import { useWorkspaceFileSearchController } from './useWorkspaceFileSearchController'
import { useWorkspaceFileSectionController } from './useWorkspaceFileSectionController'
import { useWorkspaceFileTreeController } from './useWorkspaceFileTreeController'
import { useWorkspaceFileTreeKeyboard } from './useWorkspaceFileTreeKeyboard'

const FILES_REFRESH_MINIMUM_PENDING_MS = 350
const FILES_REFRESH_SUCCESS_VISIBLE_MS = 1400
const EMPTY_FILE_PATHS = new Set<string>()
const EMPTY_DIRECTORY_ERRORS: Array<{ path: string; message: string }> = []

function currentFileRowHeight() {
  // Virtual row positions and the rendered rows consume the same CSS metric.
  return Number.parseFloat(getComputedStyle(document.documentElement)
    .getPropertyValue('--code-sidebar-file-row-height'))
}

function useResponsiveFileRowHeight() {
  const [rowHeight, setRowHeight] = useState(currentFileRowHeight)
  useEffect(() => {
    const compactQuery = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    const syncRowHeight = () => setRowHeight(currentFileRowHeight())
    compactQuery.addEventListener('change', syncRowHeight)
    window.addEventListener('resize', syncRowHeight)
    return () => {
      compactQuery.removeEventListener('change', syncRowHeight)
      window.removeEventListener('resize', syncRowHeight)
    }
  }, [])
  return rowHeight
}

interface ProjectFilesSectionProps {
  projectId: string
  projectWorkspace: string
  agentId: string | null
  agentLaunchOptions: AgentLaunchOption[]
  activeFilePath?: string
  activeFileRevealInTree?: boolean
  revealRequest?: { path: string; kind: 'directory' | 'file'; requestId: number }
  focusSearchRequest?: { requestId: number; query?: string }
  onConsumeRevealRequest: (requestId: number) => boolean
  onConsumeSearchFocusRequest: (requestId: number) => boolean
  editorDirtyFilePaths?: ReadonlySet<string>
  editorExternalChangedFilePaths?: ReadonlySet<string>
  openFiles?: OpenProjectFileSummary[]
  onOpenFile: (
    agentId: string,
    file: WorkspaceFile,
    target?: WorkspaceFileOpenTarget,
    signal?: AbortSignal,
    intentLease?: RequestOwnershipLease,
  ) => void | Promise<void>
  onResolveFile: (
    agentId: string,
    filePath: string,
    options?: WorkspaceFileResolveOptions,
  ) => Promise<WorkspaceFile>
  onBeginOpenFileIntent: () => RequestOwnershipLease
  onSelectOpenFile?: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => boolean
  onCloseOpenFile?: (agentId: string, filePath: string, workspaceRoot?: string) => void
  onNewAgent?: (workspace?: string, command?: string, returnFocusTarget?: HTMLElement | null) => void
  onStartAgent?: (command: string, workspace: string, options?: { projectWorkspace?: string }) => void
  onMoveEntries: (agentId: string, moves: WorkspaceFileMove[]) => void
  onDeleteEntries: (agentId: string, deletions: WorkspaceFileDeleteResult[]) => void
  onRefreshOpenFiles?: (filesId: string, workspaceRoot: string) => Promise<boolean>
  onFilesCollapsedChange?: (collapsed: boolean) => void
  refreshToken?: number
  readOnly?: boolean
  copy: CodeCopy
}

function safeDomIdPart(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'root'
}

function joinWorkspaceDirectory(workspaceRoot: string, relativeDirectory: string) {
  const root = workspaceRoot.replace(/\/+$/, '') || '/'
  const relative = relativeDirectory.replace(/^\/+|\/+$/g, '')
  if (!relative) return root
  return root === '/' ? `/${relative}` : `${root}/${relative}`
}

function filePathBasename(filePath: string) {
  return filePath.split('/').filter(Boolean).pop() || filePath
}

function useStableFilePathSet(paths: ReadonlySet<string>) {
  const stableRef = useRef(paths)
  if (
    stableRef.current.size !== paths.size
    || Array.from(paths).some(path => !stableRef.current.has(path))
  ) {
    stableRef.current = paths
  }
  return stableRef.current
}

function useStableEventCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
) {
  const callbackRef = useRef(callback)
  callbackRef.current = callback
  return useCallback((...args: Args) => callbackRef.current(...args), [])
}

function openEditorFileContextNode(file: OpenProjectFileSummary): WorkspaceFileTreeNode {
  return {
    id: file.path,
    name: filePathBasename(file.path),
    path: file.path,
    type: 'file',
    size: 0,
    mtimeMs: 0,
  }
}

export function ProjectFilesSection({
  projectId,
  projectWorkspace,
  agentId,
  agentLaunchOptions,
  activeFilePath,
  activeFileRevealInTree,
  revealRequest,
  focusSearchRequest,
  onConsumeRevealRequest,
  onConsumeSearchFocusRequest,
  editorDirtyFilePaths = EMPTY_FILE_PATHS,
  editorExternalChangedFilePaths = EMPTY_FILE_PATHS,
  openFiles = [],
  onOpenFile,
  onResolveFile,
  onBeginOpenFileIntent,
  onSelectOpenFile,
  onCloseOpenFile,
  onNewAgent,
  onStartAgent,
  onMoveEntries,
  onDeleteEntries,
  onRefreshOpenFiles,
  onFilesCollapsedChange,
  refreshToken = 0,
  readOnly = false,
  copy,
}: ProjectFilesSectionProps) {
  const fileRowHeight = useResponsiveFileRowHeight()
  const stableEditorDirtyFilePaths = useStableFilePathSet(editorDirtyFilePaths)
  const stableEditorExternalChangedFilePaths = useStableFilePathSet(editorExternalChangedFilePaths)
  const {
    decorations,
    directories,
    treeData,
    openDirectoryPaths,
    visibleTreeRowCount,
    hydrateRestoredDirectories,
    loadRootDirectory,
    loadDirectory,
    ensureDirectoryLoaded,
    isDirectoryLoaded,
    loadMissingDirectories,
    moveOpenDirectories,
    refreshDirectories,
    hydrateCompactDirectoryChains,
    isDirectoryOpen,
    setDirectoryOpen,
    openDirectoriesInLayout,
  } = useWorkspaceFileExplorer(agentId, projectId)

  const fileOperationActiveRef = useRef(false)
  const filesSectionRef = useRef<HTMLDivElement | null>(null)
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null)
  const fileSearchTriggerRef = useRef<HTMLButtonElement | null>(null)
  const fileSearchResultsRef = useRef<HTMLDivElement | null>(null)
  const lastAutoRevealedActivePathRef = useRef<string | null>(null)
  const failedRefreshAreasRef = useRef<Set<number> | null>(null)
  const filesRefreshInFlightRef = useRef(false)
  const filesRefreshRequestRef = useRef(0)
  const filesRefreshResetTimerRef = useRef<number | null>(null)
  const [filesRefreshStatus, setFilesRefreshStatus] = useState<FileSectionRefreshStatus>('idle')
  const [filesRefreshError, setFilesRefreshError] = useState<string | null>(null)
  const fileSearch = useWorkspaceFileSearch(agentId, projectWorkspace)
  const fileSearchListboxId = `code-file-search-results-${safeDomIdPart(projectId)}`

  const {
    treeRef,
    treeViewportRef,
    lastFocusedFilePathRef,
    treeHeight,
    handleTreeToggle,
    refreshTreeLayout,
    rememberFocusedTreeNode,
    rememberSelectedTreeNodes,
    renderFileTreeRow,
    setTreePathOpen,
    toggleTreePathOpen,
  } = useWorkspaceFileTreeController({
    rowHeight: fileRowHeight,
    visibleTreeRowCount,
    openDirectoryPaths,
    treeData,
    hydrateCompactDirectoryChains,
    isDirectoryOpen,
    setDirectoryOpen,
    refreshDirectory: loadDirectory,
  })

  const {
    cancelPendingFileFocus,
    focusFileSearchInput,
    focusFileTreePath,
    focusFileTreeTarget,
    locatedFilePath,
    revealExplorerPath,
    revealFilePath,
  } = useWorkspaceFileFocus({
    treeRef,
    treeViewportRef,
    fileSearchInputRef,
    fileOperationActiveRef,
    onOpenFileSearch: fileSearch.open,
    lastFocusedFilePathRef,
    treeData,
    isDirectoryLoaded,
    loadMissingDirectories,
    openDirectoriesInLayout,
    refreshTreeLayout,
  })

  const clearFileSearch = fileSearch.clear
  const setFileSearchQuery = fileSearch.setQuery
  const resolveProjectFile = useCallback((filesId: string, filePath: string, options?: WorkspaceFileResolveOptions) => (
    onResolveFile(filesId, filePath, {
      ...options,
      workspaceRoot: projectWorkspace,
    })
  ), [onResolveFile, projectWorkspace])
  const refreshMissingFileParent = useCallback((filePath: string) => (
    loadDirectory(parentDirectory(filePath))
  ), [loadDirectory])

  const {
    openFileError,
    openFilePendingPath,
    openFilePath,
    setOpenFileError,
  } = useWorkspaceFileOpenController({
    agentId,
    onClearSearch: clearFileSearch,
    onResolveFile: resolveProjectFile,
    onOpenFile,
    onBeginOpenFileIntent,
    onSelectOpenFile,
    onMissingFile: refreshMissingFileParent,
  })

  const fileChanges = useWorkspaceFileChanges(readOnly ? null : agentId, openFiles)
  const repositoryPathNames = fileChanges.repositories?.map(repository => repository.path).filter(Boolean) ?? []
  const repositoryPathsKey = repositoryPathNames.join('\0')
  const repositoryPaths = useMemo(() => new Set(repositoryPathsKey ? repositoryPathsKey.split('\0') : []), [repositoryPathsKey])
  const uninitializedRepositoryPathNames = fileChanges.repositories?.filter(repository => repository.uninitialized).map(repository => repository.path).filter(Boolean) ?? []
  const uninitializedRepositoryPathsKey = uninitializedRepositoryPathNames.join('\0')
  const uninitializedRepositoryPaths = useMemo(
    () => new Set(uninitializedRepositoryPathsKey ? uninitializedRepositoryPathsKey.split('\0') : []),
    [uninitializedRepositoryPathsKey],
  )
  // The hook returns a fresh object each render, so hold the stable callback itself
  // instead of depending on `fileChanges` and rebuilding callbacks every render.
  const refreshFileChanges = fileChanges.refreshChanges
  const [changesCollapsed, setChangesCollapsed] = useState(() => (
    loadCodeProjectFilesViewState(projectId).changesCollapsed ?? true
  ))

  const refreshProjectFiles = useCallback(() => {
    if (filesRefreshInFlightRef.current) return false
    filesRefreshInFlightRef.current = true
    const requestId = filesRefreshRequestRef.current + 1
    filesRefreshRequestRef.current = requestId
    if (filesRefreshResetTimerRef.current !== null) {
      window.clearTimeout(filesRefreshResetTimerRef.current)
      filesRefreshResetTimerRef.current = null
    }
    setFilesRefreshStatus('refreshing')
    setFilesRefreshError(null)
    setOpenFileError(null)
    const loadedDirectoryPaths = ['', ...openDirectoryPaths]
    const minimumPending = new Promise<void>(resolve => {
      window.setTimeout(resolve, FILES_REFRESH_MINIMUM_PENDING_MS)
    })
    void (async () => {
      const retryAreas = failedRefreshAreasRef.current
      if (!retryAreas) void refreshFileChanges()
      const results = await Promise.allSettled([
        !retryAreas || retryAreas.has(0) ? refreshDirectories(loadedDirectoryPaths) : Promise.resolve(true),
        (!retryAreas || retryAreas.has(1)) && agentId && onRefreshOpenFiles
          ? onRefreshOpenFiles(agentId, projectWorkspace)
          : Promise.resolve(true),
      ])
      await minimumPending
      const areas = [copy.files, copy.openEditors]
      const failures = results.flatMap((result, index) => result.status === 'rejected'
        ? [`${areas[index]}: ${result.reason instanceof Error ? result.reason.message : copy.filesRefreshFailed}`]
        : result.value ? [] : [areas[index]!])
      const refreshed = failures.length === 0

      if (filesRefreshRequestRef.current !== requestId) return
      filesRefreshInFlightRef.current = false
      failedRefreshAreasRef.current = refreshed ? null : new Set(results.flatMap((result, index) => result.status === 'rejected' || !result.value ? [index] : []))
      setFilesRefreshError(refreshed ? null : failures.join('; '))
      setFilesRefreshStatus(
        refreshed
          ? 'success'
          : getBackendConnectionSnapshot().connected ? 'error' : 'idle',
      )
      if (!refreshed) return
      filesRefreshResetTimerRef.current = window.setTimeout(() => {
        if (filesRefreshRequestRef.current === requestId) {
          setFilesRefreshStatus('idle')
        }
        filesRefreshResetTimerRef.current = null
      }, FILES_REFRESH_SUCCESS_VISIBLE_MS)
    })()
    return true
  }, [agentId, copy.files, copy.filesRefreshFailed, copy.openEditors, onRefreshOpenFiles, openDirectoryPaths, projectWorkspace, refreshDirectories, refreshFileChanges, setOpenFileError])

  const externalRefreshTokenRef = useRef(0)
  useEffect(() => {
    if (!refreshToken || refreshToken === externalRefreshTokenRef.current) return
    if (filesRefreshStatus === 'refreshing') return
    if (refreshProjectFiles()) externalRefreshTokenRef.current = refreshToken
  }, [filesRefreshStatus, refreshProjectFiles, refreshToken])

  useEffect(() => {
    filesRefreshRequestRef.current += 1
    filesRefreshInFlightRef.current = false
    failedRefreshAreasRef.current = null
    if (filesRefreshResetTimerRef.current !== null) {
      window.clearTimeout(filesRefreshResetTimerRef.current)
      filesRefreshResetTimerRef.current = null
    }
    setFilesRefreshStatus('idle')
    setFilesRefreshError(null)
  }, [agentId, projectId])

  useEffect(() => () => {
    filesRefreshRequestRef.current += 1
    if (filesRefreshResetTimerRef.current !== null) {
      window.clearTimeout(filesRefreshResetTimerRef.current)
    }
  }, [])

  useEffect(() => {
    saveCodeProjectFilesViewState(projectId, { changesCollapsed })
  }, [changesCollapsed, projectId])

  const toggleChangesCollapsed = useCallback(() => {
    setChangesCollapsed(current => !current)
  }, [])

  const openFileChange = useCallback((change: WorkspaceFileChange) => {
    if (change.type === 'directory') {
      const root = change.repositoryPath ? `${projectWorkspace}/${change.repositoryPath}` : projectWorkspace
      const params = new URLSearchParams({ root, scope: 'tracked' })
      window.open(appNavigationPath(`/review?${params}`), '_blank', 'noopener,noreferrer')
      return
    }
    void openFilePath(change.path, {
      ...workspaceFileOpenTargetForChange(change),
      transient: true,
    })
  }, [openFilePath, projectWorkspace])

  const {
    fileOperation,
    fileOperationInputRef,
    clearFileOperation,
    closeFileOperation,
    rememberFileOperationName,
    startFileOperation: startFileOperationController,
    submitFileOperation,
    updateFileOperationName,
  } = useWorkspaceFileOperationController({
    agentId,
    fileOperationActiveRef,
    ensureDirectoryLoaded,
    focusFileTreePath,
    onDeleteEntries,
    onMoveEntries,
    onOpenFile,
    onWorkspaceChange: fileChanges.refreshChanges,
    openDirectoriesInLayout,
    moveOpenDirectories,
    refreshDirectories,
    setOpenFileError,
  })

  const {
    fileMenu,
    fileMenuRef,
    clearFileMenu,
    closeFileMenuWithFocusRestore,
    closeFileMenuWithoutFocus,
    copyFileMenuPath,
    copyFileMenuShareUrl,
    fileMenuTargetDirectory,
    openFileContextMenu,
    refreshFileMenuTarget,
    startFileMenuOperation,
  } = useWorkspaceFileMenuController({
    agentId,
    agentLaunchOptionCount: agentLaunchOptions.length,
    cancelPendingFileFocus,
    clearFileOperation,
    focusFileTreeTarget,
    projectWorkspace,
    refreshDirectories,
    shareLinkFailed: copy.shareLinkFailed,
    setOpenFileError,
    startFileOperation: startFileOperationController,
  })

  const updateFileSearchQuery = useCallback((query: string) => {
    setOpenFileError(null)
    setFileSearchQuery(query)
  }, [setFileSearchQuery, setOpenFileError])

  const fileMenuLaunchWorkspace = useCallback(() => (
    joinWorkspaceDirectory(projectWorkspace, fileMenuTargetDirectory())
  ), [fileMenuTargetDirectory, projectWorkspace])

  const openNewAgentFromFileMenu = useCallback(() => {
    if (!onNewAgent) return
    closeFileMenuWithoutFocus()
    onNewAgent(projectWorkspace)
  }, [closeFileMenuWithoutFocus, onNewAgent, projectWorkspace])

  const startAgentFromFileMenu = useCallback((command: string) => {
    if (!onStartAgent) return
    const workspace = fileMenuLaunchWorkspace()
    closeFileMenuWithoutFocus()
    onStartAgent(command, workspace, workspace === projectWorkspace ? undefined : { projectWorkspace })
  }, [closeFileMenuWithoutFocus, fileMenuLaunchWorkspace, onStartAgent, projectWorkspace])

  const openEditorContextMenu = useCallback((x: number, y: number, file: OpenProjectFileSummary) => {
    openFileContextMenu(x, y, openEditorFileContextNode(file))
  }, [openFileContextMenu])

  useEffect(() => {
    if (revealRequest?.kind !== 'file' || revealRequest.path !== activeFilePath) return
    lastAutoRevealedActivePathRef.current = activeFilePath
  }, [activeFilePath, revealRequest])

  const {
    filesCollapsed,
    openEditorsCollapsed,
    toggleFilesCollapsed,
    toggleOpenEditorsCollapsed,
  } = useWorkspaceFileSectionController({
    agentId,
    workspaceKey: projectId,
    cancelPendingFileFocus,
    clearFileMenu,
    clearFileOperation,
    clearFileSearch,
    focusFileSearchInput,
    focusSearchRequest,
    onConsumeRevealRequest,
    onConsumeSearchFocusRequest,
    loadRootDirectory,
    openFilesCount: openFiles.length,
    refreshTreeLayout,
    revealExplorerPath,
    revealRequest,
    // Appending a page keeps the root available. A root reload here would
    // release the cursor still in use by the virtualized pagination row.
    rootDirectoryLoaded: Boolean(directories[''] && (!directories[''].loading || directories[''].nextCursor)),
    setFileSearchQuery,
    setOpenFileError,
    treeData,
  })

  useEffect(() => {
    onFilesCollapsedChange?.(filesCollapsed)
  }, [filesCollapsed, onFilesCollapsedChange])

  useEffect(() => {
    if (filesCollapsed) return
    hydrateRestoredDirectories()
  }, [filesCollapsed, hydrateRestoredDirectories])
  useLayoutEffect(() => {
    const projectGroup = filesSectionRef.current?.closest<HTMLElement>('.code-project-group')
    if (!projectGroup) return

    const openEditors = projectGroup.querySelector<HTMLElement>('[data-testid="code-open-editors"]')
    const publishHeight = () => {
      if (!openEditors) {
        projectGroup.style.setProperty('--code-open-editors-sticky-height', '0px')
        return
      }
      const style = getComputedStyle(openEditors)
      const visibleHeight = Math.max(
        0,
        openEditors.getBoundingClientRect().height - Number.parseFloat(style.paddingBottom || '0'),
      )
      const marginHeight = Number.parseFloat(style.marginTop || '0') + Number.parseFloat(style.marginBottom || '0')
      projectGroup.style.setProperty(
        '--code-open-editors-sticky-height',
        `${Math.ceil(visibleHeight + marginHeight)}px`,
      )
    }

    publishHeight()
    const observer = openEditors && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(publishHeight)
      : null
    if (openEditors) observer?.observe(openEditors)
    return () => {
      observer?.disconnect()
      projectGroup.style.setProperty('--code-open-editors-sticky-height', '0px')
    }
  }, [openEditorsCollapsed, openFiles.length, projectId])

  useEffect(() => {
    if (!activeFilePath || filesCollapsed || !directories['']) return
    if (activeFileRevealInTree !== true) {
      lastAutoRevealedActivePathRef.current = activeFilePath
      return
    }
    // A successful tree operation already owns selection and focus for this
    // path. Its bounded reveal must not be superseded by the passive active-tab
    // reveal that runs after the moved open-file state renders.
    if (lastFocusedFilePathRef.current === activeFilePath) {
      lastAutoRevealedActivePathRef.current = activeFilePath
      return
    }
    if (lastAutoRevealedActivePathRef.current === activeFilePath) return
    lastAutoRevealedActivePathRef.current = activeFilePath
    void revealFilePath(activeFilePath)
  }, [activeFilePath, activeFileRevealInTree, directories, filesCollapsed, lastFocusedFilePathRef, revealFilePath])

  const {
    activeOptionId: activeSearchOptionId,
    handleFileSearchKeyDown,
    openFileJumpQuery,
    openFileSearchMatch,
  } = useWorkspaceFileSearchController({
    fileMenuOpen: Boolean(fileMenu),
    fileOperationActive: Boolean(fileOperation),
    fileSearch,
    fileSearchInputRef,
    fileSearchResultsRef,
    fileSearchTriggerRef,
    filesCollapsed,
    onCancelPendingFileFocus: cancelPendingFileFocus,
    listboxId: fileSearchListboxId,
    onOpenFilePath: openFilePath,
    onRevealDirectoryPath: directoryPath => revealExplorerPath(directoryPath, 'directory'),
  })

  const { handleTreeKeyDownCapture } = useWorkspaceFileTreeKeyboard({
    treeRef,
    treeViewportRef,
    lastFocusedFilePathRef,
    openDirectoryPaths,
    cancelPendingFileFocus,
    focusFileSearchInput,
    focusFileTreePath,
    focusFileTreeTarget,
    openFileContextMenu,
    openFilePath,
    setDirectoryOpen: setTreePathOpen,
    startFileOperation: startFileMenuOperation,
    toggleDirectoryOpen: toggleTreePathOpen,
  })

  const stableHandleTreeKeyDownCapture = useStableEventCallback(handleTreeKeyDownCapture)
  const stableOpenFilePath = useStableEventCallback(openFilePath)
  const stableSubmitFileOperation = useStableEventCallback(submitFileOperation)
  const directoryErrors = useMemo(() => {
    const errors = Object.entries(directories).flatMap(([path, directory]) => (
      directory.error && (!path || openDirectoryPaths.has(path))
        ? [{ path, message: directory.error }]
        : []
    ))
    return errors.length ? errors : EMPTY_DIRECTORY_ERRORS
  }, [directories, openDirectoryPaths])

  const viewModel = useProjectFilesSectionViewModel({
    activeFilePath,
    activeSearchOptionId,
    agentId: agentId ?? '',
    agentLaunchOptions,
    copy,
    decorations,
    editorDirtyFilePaths: stableEditorDirtyFilePaths,
    editorExternalChangedFilePaths: stableEditorExternalChangedFilePaths,
    fileMenu,
    fileMenuRef,
    fileOperation,
    fileOperationInputRef,
    fileSearch,
    fileSearchInputRef,
    fileSearchListboxId,
    fileSearchResultsRef,
    filesCollapsed,
    handleFileSearchKeyDown,
    handleTreeKeyDownCapture: stableHandleTreeKeyDownCapture,
    lastFocusedFilePathRef,
    locatedFilePath,
    openDirectoryPaths,
    openEditorsCollapsed,
    openFileError,
    openFilePendingPath,
    projectId,
    renderFileTreeRow,
    directoryErrors,
    rootDirectoryHasItems: Boolean(directories['']?.items.length),
    rootDirectoryLoading: Boolean(directories['']?.loading),
    rowHeight: fileRowHeight,
    readOnly,
    treeData,
    treeHeight,
    treeRef,
    treeViewportRef,
    visibleTreeRowCount,
    onCancelPendingFileFocus: cancelPendingFileFocus,
    onCloseFileMenuWithFocusRestore: closeFileMenuWithFocusRestore,
    onCloseFileMenuWithoutFocus: closeFileMenuWithoutFocus,
    onCloseFileOperation: closeFileOperation,
    onCloseOpenFile,
    onCopyFileMenuPath: copyFileMenuPath,
    onCopyFileMenuShareUrl: copyFileMenuShareUrl,
    onFocusFileTreeTarget: focusFileTreeTarget,
    onOpenFileContextMenu: openFileContextMenu,
    onOpenFileJumpQuery: openFileJumpQuery,
    onOpenFilePath: stableOpenFilePath,
    onOpenFileSearchMatch: openFileSearchMatch,
    onOpenNewAgentFromFileMenu: openNewAgentFromFileMenu,
    onRefreshFileMenuTarget: refreshFileMenuTarget,
    onRememberFileOperationName: rememberFileOperationName,
    onSearchQueryChange: updateFileSearchQuery,
    onSelectOpenFile,
    onSelectSearchMatchIndex: fileSearch.selectMatchIndex,
    onLoadDirectoryPage: loadDirectory,
    onToggleDirectory: toggleTreePathOpen,
    onStartAgentFromFileMenu: startAgentFromFileMenu,
    onStartFileMenuOperation: startFileMenuOperation,
    onSubmitFileOperation: stableSubmitFileOperation,
    onToggleFilesCollapsed: toggleFilesCollapsed,
    onToggleOpenEditorsCollapsed: toggleOpenEditorsCollapsed,
    onToggleTreeNode: handleTreeToggle,
    onTreeFocus: rememberFocusedTreeNode,
    onTreeSelect: rememberSelectedTreeNodes,
    onUpdateFileOperationName: updateFileOperationName,
  })

  if (!agentId) {
    return null
  }

  return (
    <>
      <OpenEditorsSection
        {...viewModel.openEditors}
        files={openFiles}
        onOpenFileContextMenu={openEditorContextMenu}
      />
      <div
        ref={filesSectionRef}
        className={`code-files-section ${filesCollapsed ? 'collapsed' : ''}`}
        data-testid="code-files-section"
        data-project-id={projectId}
      >
        <FileSectionHeader
          {...viewModel.sectionHeader}
          searchOpen={fileSearch.isOpen}
          searchTriggerRef={fileSearchTriggerRef}
          onOpenSearch={fileSearch.open}
          onCloseSearch={fileSearch.clear}
          treeData={treeData}
          openDirectoryPaths={openDirectoryPaths}
          treeViewportRef={treeViewportRef}
          rowHeight={fileRowHeight}
          refreshStatus={filesRefreshStatus}
          refreshError={filesRefreshStatus === 'error' ? [
            filesRefreshError,
            ...Object.entries(directories).flatMap(([path, directory]) => directory.error ? [`${path || '/'}: ${directory.error}`] : []),
          ].filter(Boolean).join('\n') : undefined}
          onRefreshFiles={refreshProjectFiles}
        />
        {!filesCollapsed && (
          <>
            {!readOnly && (
              <FileChangesSection
                activeFilePath={activeFilePath}
                projectWorkspace={projectWorkspace}
                changes={fileChanges}
                collapsed={changesCollapsed}
                copy={copy}
                projectId={projectId}
                refreshing={fileChanges.loading}
                onOpenChange={openFileChange}
                onToggleCollapsed={toggleChangesCollapsed}
              />
            )}
            {!readOnly && (
              <GitHistorySection
                repositories={fileChanges.repositories}
                agentId={agentId}
                copy={copy}
                projectId={projectId}
                projectWorkspace={projectWorkspace}
                refreshToken={refreshToken}
              />
            )}
            <FileSectionBody {...viewModel.sectionBody} tree={{ ...viewModel.sectionBody.tree, repositoryPaths, uninitializedRepositoryPaths }} />
          </>
        )}
      </div>
      {filesCollapsed && (
        <FileSectionOverlays
          agentId={agentId}
          copy={copy}
          agentLaunchOptions={agentLaunchOptions}
          fileMenu={fileMenu}
          fileOperation={fileOperation}
          fileMenuRef={fileMenuRef}
          fileOperationInputRef={fileOperationInputRef}
          onCloseFileMenu={closeFileMenuWithoutFocus}
          onCloseFileMenuWithFocusRestore={closeFileMenuWithFocusRestore}
          onCloseFileOperation={closeFileOperation}
          onCopyFileMenuPath={copyFileMenuPath}
          onCopyFileMenuShareUrl={copyFileMenuShareUrl}
          onOpenNewAgent={openNewAgentFromFileMenu}
          onRefreshFileMenuTarget={refreshFileMenuTarget}
          onRememberFileOperationName={rememberFileOperationName}
          onStartAgent={startAgentFromFileMenu}
          onStartFileMenuOperation={startFileMenuOperation}
          onSubmitFileOperation={submitFileOperation}
          onUpdateFileOperationName={updateFileOperationName}
          readOnly={readOnly}
        />
      )}
    </>
  )
}
