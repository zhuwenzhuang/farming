import type { MouseEvent, RefObject } from 'react'
import type * as monaco from 'monaco-editor'
import { LocalErrorBoundary, LocalRenderFault } from '@/components/LocalErrorBoundary'
import { ChevronRightGlyph, RefreshGlyph } from '@/components/IconGlyphs'
import {
  workspaceEditorModelKey,
  workspaceEditorSurfaceState,
  type WorkspaceEditorFileMode,
} from '@/lib/workspace-editor-model'
import type { OpenWorkspaceFile, WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'
import type { WorkspaceFileBlame } from '@/lib/workspace-files'
import type { CodeCopy } from '../code/copy'
import { FileEditorBlameDetail } from './FileEditorBlameDetail'
import { FileEditorDiffView } from './FileEditorDiffView'
import { FileEditorInlineBlameLayer } from './FileEditorInlineBlameLayer'
import { FileEditorLineChangesPanel } from './FileEditorLineChangesPanel'
import {
  FileEditorMarkdownPreview,
  type FileEditorMarkdownPreviewHandle,
} from './FileEditorMarkdownPreview'
import { FileEditorPreviewPanel } from './FileEditorPreviewPanel'
import type { FileEditorBlameOverlayState } from './useFileEditorBlameOverlayController'
import type { FileEditorDiffState } from './useFileEditorDiffController'
import type { FileEditorLineChangesState } from './useFileEditorLineChangesController'
import type { FileEditorModelStatus } from './useFileEditorMonacoController'
import { FileEditorTouchSource, useTouchFileSource } from './FileEditorTouchSource'

type FileEditorCursorPosition = {
  lineNumber: number
  column: number
}

type FileEditorBlameLine = WorkspaceFileBlame['lines'][number]

interface FileEditorSurfaceProps {
  allowHtmlInteraction: boolean
  allowArchiveDownload: boolean
  activeTabDomId: string
  blame: WorkspaceFileBlame | null
  blameAuthorProfileUrl: string
  blameCommitUrl: string
  blameDetailLine: FileEditorBlameLine | null
  blameOpen: boolean
  blameOverlay: FileEditorBlameOverlayState
  copy: CodeCopy
  cursorPosition: FileEditorCursorPosition
  diffState: FileEditorDiffState
  wordWrapEnabled: boolean
  editorMode: WorkspaceEditorFileMode
  editorHostRef: RefObject<HTMLDivElement | null>
  editorRef: RefObject<monaco.editor.IStandaloneCodeEditor | null>
  touchTextareaRef: RefObject<HTMLTextAreaElement | null>
  readOnly: boolean
  lineChanges: FileEditorLineChangesState | null
  modelStatus: FileEditorModelStatus
  markdownSplitOpen: boolean
  markdownPreviewOpen: boolean
  markdownPreviewRef: RefObject<FileEditorMarkdownPreviewHandle | null>
  markdownReadingScrollTop: number
  markdownWideLayout: boolean
  sourcePreviewOpen: boolean
  previewRefreshRevision: number
  openFile: OpenWorkspaceFile
  onClearBlameDetail: () => void
  onCloseLineChanges: () => void
  onCloseDiff: () => void
  onMarkdownReadingPositionChange: (scrollTop: number) => void
  onOpenFilePath: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  onShowBlameDetail: (line: FileEditorBlameLine) => void
  onBlameContextMenu: (event: MouseEvent, lineNumber: number) => void
  onQuoteSelection?: (text: string) => void
}

function filePreviewResetKey(openFile: OpenWorkspaceFile) {
  return [
    openFile.agentId,
    openFile.workspaceRoot,
    openFile.file.path,
    openFile.file.sha1 || '',
    String(openFile.revision),
  ].join('\u0000')
}

function FilePreviewRenderError({
  activeTabDomId,
  copy,
  onRetry,
}: {
  activeTabDomId: string
  copy: CodeCopy
  onRetry: () => void
}) {
  return (
    <section
      className="code-file-preview-panel"
      data-testid="code-file-preview-render-error"
      role="tabpanel"
      aria-labelledby={activeTabDomId}
      tabIndex={-1}
    >
      <div className="code-file-diff-state error" role="alert">
        <span>{copy.filesRefreshFailed}</span>
        <button
          type="button"
          className="code-file-editor-action reload"
          aria-label={copy.retry}
          title={copy.retry}
          onClick={onRetry}
        >
          <RefreshGlyph className="code-file-editor-action-svg" />
        </button>
      </div>
    </section>
  )
}

export function FileEditorSurface({
  allowHtmlInteraction,
  allowArchiveDownload,
  activeTabDomId,
  blame,
  blameAuthorProfileUrl,
  blameCommitUrl,
  blameDetailLine,
  blameOpen,
  blameOverlay,
  copy,
  onQuoteSelection,
  cursorPosition,
  diffState,
  wordWrapEnabled,
  editorMode,
  editorHostRef,
  editorRef,
  touchTextareaRef,
  readOnly,
  lineChanges,
  modelStatus,
  markdownSplitOpen,
  markdownPreviewOpen,
  markdownPreviewRef,
  markdownReadingScrollTop,
  markdownWideLayout,
  sourcePreviewOpen,
  previewRefreshRevision,
  openFile,
  onClearBlameDetail,
  onCloseLineChanges,
  onCloseDiff,
  onMarkdownReadingPositionChange,
  onOpenFilePath,
  onShowBlameDetail,
  onBlameContextMenu,
}: FileEditorSurfaceProps) {
  const touchSource = useTouchFileSource()
  const surface = workspaceEditorSurfaceState({
    diffOnly: editorMode.diffOnly,
    diffOpen: diffState.open,
    markdownSplitOpen,
    markdownPreviewOpen,
    sourcePreviewOpen,
    visualPreview: editorMode.visualPreview,
  })
  const hasEditorDiagnostics = modelStatus.errors > 0 || modelStatus.warnings > 0
  const showEditorStatusbar = hasEditorDiagnostics
    && (surface.showEditorOverlays || surface.showMarkdownPreview)
  const previewIdentity = `${openFile.agentId}:${openFile.file.path}`
  const previewResetKey = filePreviewResetKey(openFile)
  const visualPreviewVisible = surface.showSourcePreview || editorMode.visualPreview

  return (
    <>
      {surface.showDiffView && (
        <FileEditorDiffView
          openFile={openFile}
          diffState={diffState}
          wordWrapEnabled={wordWrapEnabled}
          copy={copy}
          onClose={onCloseDiff}
        />
      )}
      <div
        className={`code-file-editor-source-region ${surface.showMarkdownSplit ? 'markdown-split' : ''} ${surface.showMonaco || surface.showMarkdownSplit ? '' : 'hidden'}`.trim()}
        data-testid={surface.showMarkdownSplit ? 'code-file-markdown-split' : undefined}
      >
        <div
          id={touchSource ? undefined : 'code-file-editor-panel'}
          ref={editorHostRef}
          className={`code-file-monaco ${touchSource ? 'hidden' : ''}`}
          data-testid="code-file-monaco"
          role="tabpanel"
          aria-labelledby={activeTabDomId}
          tabIndex={-1}
        />
        {touchSource && <FileEditorTouchSource
          key={workspaceEditorModelKey(openFile)}
          value={openFile.draft}
          readOnly={readOnly}
          editorRef={editorRef}
          textareaRef={touchTextareaRef}
          label={copy.editorFor(openFile.file.path)}
          activeTabDomId={activeTabDomId}
          copy={copy}
          lineNumber={cursorPosition.lineNumber}
          ageLevels={blameOverlay.ageLevels}
          blameLine={blameOpen ? blame?.lines.find(line => line.lineNumber === cursorPosition.lineNumber) : undefined}
          onLineContextMenu={onBlameContextMenu}
          onShowBlameDetail={onShowBlameDetail}
        />}
        {surface.showMarkdownSplit && (
          <LocalErrorBoundary
            label="file Markdown split preview"
            resetKey={previewResetKey}
            fallback={(_error, retry) => (
              <FilePreviewRenderError activeTabDomId={activeTabDomId} copy={copy} onRetry={retry} />
            )}
          >
            <LocalRenderFault surface="file-preview" identity={`${previewIdentity}:markdown`}>
              <FileEditorMarkdownPreview
                ref={markdownPreviewRef}
                activeTabDomId={activeTabDomId}
                openFile={openFile}
                onOpenFilePath={onOpenFilePath}
                initialScrollTop={markdownReadingScrollTop}
                onScrollTopChange={onMarkdownReadingPositionChange}
                copy={copy}
                previewRefreshRevision={previewRefreshRevision}
                wideLayout={false}
              />
            </LocalRenderFault>
          </LocalErrorBoundary>
        )}
      </div>
      {surface.showDiffOnlyPreview && (
        <section
          className="code-file-preview-panel metadata"
          data-testid="code-file-preview-panel"
          role="tabpanel"
          aria-labelledby={activeTabDomId}
          tabIndex={-1}
        >
          <div className="code-file-diff-state">{copy.deletedFileDiffOnly}</div>
        </section>
      )}
      {surface.showMarkdownPreview && (
        <LocalErrorBoundary
          label="file Markdown preview"
          resetKey={previewResetKey}
          fallback={(_error, retry) => (
            <FilePreviewRenderError activeTabDomId={activeTabDomId} copy={copy} onRetry={retry} />
          )}
        >
          <LocalRenderFault surface="file-preview" identity={`${previewIdentity}:markdown`}>
            <FileEditorMarkdownPreview
              ref={markdownPreviewRef}
              activeTabDomId={activeTabDomId}
              openFile={openFile}
              onOpenFilePath={onOpenFilePath}
              initialScrollTop={markdownReadingScrollTop}
              onScrollTopChange={onMarkdownReadingPositionChange}
              copy={copy}
              previewRefreshRevision={previewRefreshRevision}
              wideLayout={markdownWideLayout}
            />
          </LocalRenderFault>
        </LocalErrorBoundary>
      )}
      {surface.showEditorOverlays && !touchSource && blameOpen && blame?.isGitRepo && (
        <FileEditorInlineBlameLayer
          ageLevels={blameOverlay.ageLevels}
          viewport={blameOverlay.viewport}
          left={blameOverlay.left}
          width={blameOverlay.width}
          rows={blameOverlay.rows}
          copy={copy}
          onShowDetail={onShowBlameDetail}
          onContextMenu={onBlameContextMenu}
        />
      )}
      <LocalErrorBoundary
        label="file visual preview"
        resetKey={`${previewResetKey}\u0000${visualPreviewVisible ? 'open' : 'closed'}`}
        fallback={(_error, retry) => (
          visualPreviewVisible
            ? <FilePreviewRenderError activeTabDomId={activeTabDomId} copy={copy} onRetry={retry} />
            : null
        )}
      >
        <LocalRenderFault
          enabled={visualPreviewVisible}
          surface="file-preview"
          identity={`${previewIdentity}:visual`}
        >
          <FileEditorPreviewPanel
            allowHtmlInteraction={allowHtmlInteraction}
            allowArchiveDownload={allowArchiveDownload}
            onOpenFilePath={onOpenFilePath}
            onQuoteSelection={onQuoteSelection}
            openFile={openFile}
            activeTabDomId={activeTabDomId}
            copy={copy}
            sourcePreviewOpen={surface.showSourcePreview}
            previewRefreshRevision={previewRefreshRevision}
            visible={visualPreviewVisible}
          />
        </LocalRenderFault>
      </LocalErrorBoundary>
      {surface.showEditorOverlays && blameOpen && blameDetailLine && (
        <FileEditorBlameDetail
          filePath={openFile.file.path}
          line={blameDetailLine}
          authorProfileUrl={blameAuthorProfileUrl}
          commitUrl={blameCommitUrl}
          issueLinkRules={blame?.issueLinkRules ?? []}
          copy={copy}
          onClose={onClearBlameDetail}
        />
      )}
      {surface.showEditorOverlays && lineChanges && (
        <FileEditorLineChangesPanel
          mode={lineChanges.mode}
          lineNumber={lineChanges.lineNumber}
          loading={lineChanges.loading}
          error={lineChanges.error}
          changes={lineChanges.changes}
          copy={copy}
          onClose={onCloseLineChanges}
        />
      )}
      {showEditorStatusbar && (
        <details key={previewIdentity} className="code-file-editor-problems" data-testid="code-file-editor-statusbar">
          <summary className="code-file-editor-statusbar">
            <span className="code-file-editor-statusbar-primary">
              <span className="code-file-editor-language" data-testid="code-file-editor-language" title={modelStatus.languageId}>
                {modelStatus.languageLabel}
              </span>
              <span className="code-file-editor-diagnostics" data-testid="code-file-editor-diagnostics">
                <ChevronRightGlyph className="code-file-problems-chevron" />
                {modelStatus.errors > 0 ? (
                  <span className="code-file-editor-problem error">{copy.editorErrorCount(modelStatus.errors)}</span>
                ) : null}
                {modelStatus.warnings > 0 ? (
                  <span className="code-file-editor-problem warning">{copy.editorWarningCount(modelStatus.warnings)}</span>
                ) : null}
              </span>
            </span>
            <span className="code-file-editor-cursor-position">{copy.cursorPosition(cursorPosition.lineNumber, cursorPosition.column)}</span>
          </summary>
          <ul>
            {modelStatus.problems.map((problem, index) => (
              <li key={index}>
                <strong>{copy.cursorPosition(problem.startLineNumber, problem.startColumn)}</strong>
                {' '}{problem.message}{problem.source ? ` (${problem.source})` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}
