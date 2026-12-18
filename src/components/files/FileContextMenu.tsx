import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import type {
  WorkspaceFileContextMenuState as FileContextMenuState,
  WorkspaceFileOperationKind as FileOperationKind,
  WorkspaceFilePathKind,
} from '@/lib/workspace-file-operation-model'
import type { AgentLaunchOption } from '../code/agent-launch-options'
import { AgentLaunchSubmenu } from '../code/AgentLaunchSubmenu'
import type { CodeCopy } from '../code/copy'
import { useWorkspaceMenuKeyboard } from './useWorkspaceMenuKeyboard'

interface FileContextMenuProps {
  copy: CodeCopy
  agentLaunchOptions: AgentLaunchOption[]
  fileMenu: FileContextMenuState | null
  menuRef: RefObject<HTMLDivElement | null>
  onClose: () => void
  onCloseWithFocusRestore: () => void
  onCopyPath: (kind: WorkspaceFilePathKind) => void
  onCopyShareUrl: () => void
  onOpenNewAgent: () => void
  onRefreshTarget: () => void
  onStartAgent: (command: string) => void
  onStartOperation: (kind: FileOperationKind) => void
  readOnly?: boolean
}

export function FileContextMenu({
  copy,
  agentLaunchOptions,
  fileMenu,
  menuRef,
  onClose,
  onCloseWithFocusRestore,
  onCopyPath,
  onCopyShareUrl,
  onOpenNewAgent,
  onRefreshTarget,
  onStartAgent,
  onStartOperation,
  readOnly = false,
}: FileContextMenuProps) {
  const handleFileMenuKeyDown = useWorkspaceMenuKeyboard({
    menuOpen: Boolean(fileMenu),
    positionKey: fileMenu,
    menuRef,
    onClose,
    onCloseWithFocusRestore,
    focusFirstItem: fileMenu?.focusFirstItem === true,
  })

  if (!fileMenu) return null

  const targetReadOnly = fileMenu.item?.readOnly === true
  const createTargetReadOnly = fileMenu.createTarget?.readOnly === true
  const canCreateInTarget = !readOnly && !createTargetReadOnly
  const canChangeTargetEntry = !readOnly && (!targetReadOnly || fileMenu.item?.symbolicLink === true)

  // Viewport-positioned menus must escape the mobile drawer's transformed,
  // clipped surface. The same ref still owns dismissal and keyboard focus.
  return createPortal(
    <div
      ref={menuRef}
      className="code-menu-surface code-menu-list code-context-menu code-file-context-menu"
      data-testid="code-file-context-menu"
      style={{ left: fileMenu.x, top: fileMenu.y }}
      role="menu"
      onKeyDown={handleFileMenuKeyDown}
      onMouseDown={event => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {canCreateInTarget && (
        <>
          <button type="button" role="menuitem" onClick={() => onStartOperation('new-file')}>
            {copy.newFile}
          </button>
          <button type="button" role="menuitem" onClick={() => onStartOperation('new-folder')}>
            {copy.newFolder}
          </button>
          <div className="code-context-menu-separator" role="separator" />
          <AgentLaunchSubmenu
            label={copy.newAgent}
            options={agentLaunchOptions}
            testId="file-new-agent-submenu-trigger"
            submenuTestId="file-new-agent-submenu"
            onOpenDialog={onOpenNewAgent}
            onSelect={onStartAgent}
          />
          <div className="code-context-menu-separator" role="separator" />
        </>
      )}
      <button type="button" role="menuitem" onClick={onRefreshTarget}>
        {copy.refresh}
      </button>
      {fileMenu.item && (
        <>
          <div className="code-context-menu-separator" role="separator" />
          {canChangeTargetEntry && (
            <button type="button" role="menuitem" onClick={() => onStartOperation('rename')}>
              {copy.rename}
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => onCopyPath('relative')}>
            {copy.copyRelativePath}
          </button>
          <button type="button" role="menuitem" onClick={() => onCopyPath('absolute')}>
            {copy.copyAbsolutePath}
          </button>
          {(fileMenu.item.type === 'file' || fileMenu.item.type === 'directory') && (
            <button type="button" role="menuitem" onClick={onCopyShareUrl}>
              {copy.copyShareUrl}
            </button>
          )}
          {canChangeTargetEntry && (
            <>
              <div className="code-context-menu-separator" role="separator" />
              <button type="button" role="menuitem" className="danger" onClick={() => onStartOperation('delete')}>
                {copy.delete}
              </button>
            </>
          )}
        </>
      )}
    </div>,
    document.body,
  )
}
