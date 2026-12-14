import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { writeClipboardText } from '@/lib/clipboard'
import { replaceInteractionHistoryState } from '@/lib/interaction-layer'
import { COMPACT_VIEWPORT_QUERY, isCompactViewport } from '@/lib/responsive-mode'
import { Fragment, memo, type ComponentPropsWithoutRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import java from 'highlight.js/lib/languages/java'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import protobuf from 'highlight.js/lib/languages/protobuf'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import {
  CheckGlyph,
  ChevronDownGlyph,
  ChevronRightGlyph,
  CloseGlyph,
  CopyGlyph,
  DiffSplitGlyph,
  DiffUnifiedGlyph,
  SettingsGlyph,
} from '@/components/IconGlyphs'
import { CodeSelect } from '@/components/CodeSelect'
import { MarkdownSurface } from '@/components/markdown/MarkdownSurface'
import { normalizeMarkdownPreviewSource } from '@/lib/markdown-preview-compatibility'
import { ReviewEndpointPicker } from './ReviewEndpointPicker'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { completeReviewFileDiffLoad, createReviewDiffQueue, failReviewFileDiffLoad } from '@/lib/review/effects'
import {
  REVIEW_SIZE_BAR_MAX_WIDTH,
  reviewAdjacentFilePath,
  reviewAdjacentUnreviewedFilePath,
  reviewDiffFilePaths,
  reviewFileListSections,
  reviewFileListStats,
  reviewFileRowModel,
  reviewSizeBarGeometry,
  type ReviewFileListStats,
  type ReviewFileRowAction,
} from '@/lib/review/file-list'
import { reviewFileContentFingerprint, reviewFileFingerprints } from '@/lib/review/file-info'
import { acpReviewCaptureRequestFromSearch, reviewSnapshotRequestFromLocation } from '@/lib/review/route-target'
import { createReviewStateFromSnapshot, reviewCatalogFromSnapshot, reviewCatalogWithFile, reviewCatalogWithUnmodifiedPaths, reviewSnapshotRequestKey, type ReviewComparison, type ReviewDiffSnapshotRequest } from '@/lib/review/snapshot'
import {
  commentsForFilePaths,
  createReviewState,
  DEFAULT_REVIEW_PREFERENCES,
  isReviewSpecialFilePath,
  normalizeReviewPreferences,
  normalizeStoredReviewPreferences,
  reviewCommentPathForSide,
  reviewCommentSideForUnifiedCell,
  reviewStateForPatchset,
  serializeReviewPreferences,
  transitionReviewState,
  type ReviewComment,
  type ReviewCommentRange,
  type ReviewCommentDraft,
  type ReviewCommentSide,
  type ReviewDiffCell,
  type ReviewDiffHunk,
  type ReviewDiffMode,
  type ReviewDiffRow,
  type ReviewCatalog,
  type ReviewFile,
  type ReviewFileDiff,
  type ReviewNote,
  type ReviewPreferences,
  type ReviewState,
} from '@/lib/review/state'
import { reviewRequestForSessionRevision, ReviewApiError, REVIEW_FIXTURE_ID, type ReviewComparisonSource, type ReviewComparisonSources, type ReviewContextRange, type ReviewSessionRevision } from '@/lib/review/api'
import { DEFAULT_FARMING_REVIEW_ADAPTER, type ReviewComparisonPreset, type ReviewDataAdapter, type ReviewEndpointChoice } from '@/lib/review/adapter'
import { ReviewLabelsContext, reviewLabelsFor, useReviewLabels, type ReviewLabels, type ReviewLocale } from '@/lib/review/labels'

import type { ReviewFileRowModel } from '@/lib/review/file-list'

export type ReviewInlineAnnotation = {
  comment: string
  line: number
  placement: 'before' | 'eol'
  side?: 'left' | 'right'
}

export type ReviewSurfaceProps = {
  adapter?: ReviewDataAdapter
  annotationsByFile?: Record<string, ReviewInlineAnnotation[]>
  appearance?: 'light' | 'dark' | 'paper'
  autoExpandMaxFiles?: number
  collapseInactiveComments?: boolean
  comparisonPresets?: ReviewComparisonPreset[]
  draftNamespace?: string
  embedded?: boolean
  emptyMessage?: string
  endpointOptions?: {
    base: ReviewEndpointChoice[]
    head: ReviewEndpointChoice[]
  }
  hideCommitMessage?: boolean
  initialComparisonId?: string
  initialComparisonLabel?: string
  initialRequest?: ReviewDiffSnapshotRequest | null
  locale?: ReviewLocale
  onComparisonChange?: (range: { base: string; head: string; presetId?: string }) => void
  portalContainer?: HTMLElement | null
  readOnlyComments?: boolean
  renderFileHeaderAction?: (file: ReviewFile) => ReactNode
  syncUrl?: boolean
  toolbarRightExtra?: ReactNode
}

type DiffMode = ReviewDiffMode
type IgnoreWhitespace = ReviewPreferences['ignoreWhitespace']
type CommentSide = ReviewCommentSide
type Patchset = 'Patchset 20' | 'Patchset 19'
type CommentTarget = {
  line: number
  path: string
  range?: ReviewCommentRange
  side: CommentSide
}
type SelectionActionTarget = CommentTarget & {
  filePath: string
  left: number
  placement: 'above' | 'below'
  top: number
}

type DiffPreferences = ReviewPreferences

type ContextGapDirection = 'above' | 'all' | 'below'
type ContextGapExpansion = {
  aboveRows: ReviewDiffRow[]
  belowRows: ReviewDiffRow[]
  error?: string
  pending?: ContextGapDirection
}

type ContextGapLocation = 'bottom' | 'middle' | 'top'

type ContextGapDescriptor = {
  availableRows: ReviewDiffRow[]
  baseAboveRows: ReviewDiffRow[]
  baseBelowRows: ReviewDiffRow[]
  expansion: ContextGapExpansion
  header: string
  hiddenLines: number
  key: string
  location: ContextGapLocation
  newHiddenStart: number
  oldHiddenStart: number
}

type ReviewFileSeed = Omit<ReviewFile, 'diff'>

function createDemoDiff(file: ReviewFileSeed): ReviewFileDiff {
  const language = diffLanguageForPath(file.path)
  const isPython = language === 'python'
  const createdName = basename(file.path).replace(/\W/g, '_')
  const context = (line: number, text: string): ReviewDiffRow => ({
    kind: 'context',
    left: { line, text },
    right: { line, text },
  })
  const commonContext = Array.from({ length: 128 }, (_, index) => {
    const line = index + 1
    const prefix = language === 'python' ? '#' : language === 'markdown' ? '<!--' : '//'
    const suffix = language === 'markdown' ? ' -->' : ''
    const label = line >= 29
      ? `unchanged review context ${line - 28}`
      : `unchanged review prelude ${line}`
    return context(line, `${line === 29 || line === 128 ? '\t' : ''}${prefix} ${label}${suffix}`)
  })

  if (file.kind === 'added') {
    const firstLine = isPython ? `${createdName} = create_review_snapshot()` : `export const ${createdName} = createReviewSnapshot()`
    const secondLine = isPython ? `__all__ = ["${createdName}"]` : `export default ${createdName}`
    return {
      hunks: [{
        header: `@@ -0,0 +1,2 @@ ${file.path}`,
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: 2,
        rows: [
          { kind: 'added', right: { line: 1, text: firstLine } },
          { kind: 'added', right: { line: 2, text: secondLine } },
        ],
      }],
    }
  }

  if (file.kind === 'deleted') {
    const firstLine = isPython ? 'def summarize_changes():' : 'export function summarizeChanges() {'
    const secondLine = isPython ? '    return "legacy summary"' : "  return 'legacy summary'"
    return {
      hunks: [{
        header: `@@ -1,2 +0,0 @@ ${file.path}`,
        oldStart: 1,
        oldLines: 2,
        newStart: 0,
        newLines: 0,
        rows: [
          { kind: 'deleted', left: { line: 1, text: firstLine } },
          { kind: 'deleted', left: { line: 2, text: secondLine } },
        ],
      }],
    }
  }

  const functionStart = isPython
    ? 'def create_change_set(input: ChangeInput) -> list[ReviewEntry]:'
    : 'export function createChangeSet(input: ChangeInput) {'
  const normalizeChanges = isPython ? '    return normalize_changes(input.files)' : '  return normalizeChanges(input.files)'
  const createReviewEntries = isPython ? '    return create_review_entries(input.files, input.base)' : '  return createReviewEntries(input.files, input.base)'
  const markReviewed = isPython ? 'def mark_reviewed(path: str) -> ReviewState:' : 'export function markReviewed(path: string) {'
  const reviewedResult = isPython ? '    return {"path": path, "reviewed_at": time.time()}' : '  return { path, reviewedAt: Date.now() }'
  const missingPath = isPython ? 'if not path:' : '  if (!path) return null'
  const snapshot = isPython ? '    return None' : '  const snapshot = readSnapshot(input.base)'
  const snapshotResult = isPython ? 'return {**snapshot, "files": input.files}' : '  return { ...snapshot, files: input.files }'
  const closing = isPython ? '' : '}'
  const whitespaceBefore = isPython ? '    return finalize_change_set(input)  ' : '  return finalizeChangeSet(input)  '

  return {
    hunks: [{
      commonContext,
      header: `@@ -129,7 +129,10 @@ ${file.path}`,
      oldStart: 129,
      oldLines: 7,
      newStart: 129,
      newLines: 10,
      rows: [
        context(129, functionStart),
        { kind: 'deleted', left: { line: 130, text: normalizeChanges } },
        { kind: 'added', right: { line: 130, text: createReviewEntries } },
        context(131, closing),
        { kind: 'added', right: { line: 133, text: markReviewed } },
        { kind: 'added', right: { line: 134, text: reviewedResult } },
        context(135, missingPath),
        context(136, snapshot),
        { kind: 'added', right: { line: 137, text: snapshotResult } },
        context(138, closing),
        { kind: 'deleted', left: { line: 139, text: whitespaceBefore }, whitespaceOnly: true },
        { kind: 'added', right: { line: 139, text: whitespaceBefore.trimEnd() }, whitespaceOnly: true },
      ],
    }],
  }
}

function withDemoDiff(file: ReviewFileSeed): ReviewFile {
  return { ...file, diff: createDemoDiff(file) }
}

const PATCHSET_FILE_SEEDS: Record<Patchset, ReviewFileSeed[]> = {
  'Patchset 20': [
  { path: 'clis/dataflow.py', kind: 'modified', added: 2, removed: 85 },
  { path: 'clis/diagnose.py', kind: 'modified', added: 8, removed: 11 },
  { path: 'clis/fetch_instance_log.py', kind: 'deleted', added: 0, removed: 573 },
  { path: 'clis/fetch_logview.py', kind: 'modified', added: 2, removed: 2 },
  { path: 'clis/fetch_meta_timeline.py', kind: 'modified', added: 0, removed: 2 },
  { path: 'clis/fetch_quota_snapshot.py', kind: 'deleted', added: 0, removed: 290 },
  { path: 'clis/hbo_plan_diagnose.py', kind: 'deleted', added: 0, removed: 119 },
  { path: 'clis/parse_logview.py', kind: 'modified', added: 6, removed: 2 },
  { path: 'clis/query_sls.py', kind: 'modified', added: 14, removed: 2 },
  { path: 'devclis/README.md', kind: 'added', added: 15, removed: 0 },
  { path: 'docs/cli/studio.md', kind: 'modified', added: 1, removed: 2 },
  {
    path: 'tests/review/change-set.spec.ts',
    kind: 'renamed',
    previousPath: 'tests/changes/change-summary.spec.ts',
    added: 28,
    removed: 6,
  },
  ],
  'Patchset 19': [
    { path: 'clis/dataflow.py', kind: 'modified', added: 1, removed: 52 },
    { path: 'clis/diagnose.py', kind: 'modified', added: 5, removed: 6 },
    { path: 'clis/fetch_instance_log.py', kind: 'deleted', added: 0, removed: 573 },
    { path: 'clis/fetch_logview.py', kind: 'modified', added: 1, removed: 2 },
    { path: 'clis/fetch_meta_timeline.py', kind: 'modified', added: 0, removed: 2 },
    { path: 'clis/hbo_plan_diagnose.py', kind: 'deleted', added: 0, removed: 119 },
    { path: 'clis/parse_logview.py', kind: 'modified', added: 4, removed: 2 },
    { path: 'clis/query_sls.py', kind: 'modified', added: 7, removed: 1 },
    { path: 'docs/cli/studio.md', kind: 'modified', added: 1, removed: 1 },
  ],
}

const PATCHSET_FILES = Object.fromEntries(
  Object.entries(PATCHSET_FILE_SEEDS).map(([patchset, files]) => [patchset, files.map(withDemoDiff)])
) as Record<Patchset, ReviewFile[]>

const WORKING_COPY_PATCHSET = 'Working copy'
const INVALID_REVIEW_PATCHSET = 'Review'

const DEFAULT_REVIEWED_PATHS: Record<Patchset, string[]> = {
  'Patchset 20': ['clis/dataflow.py', 'clis/fetch_instance_log.py'],
  'Patchset 19': ['clis/fetch_instance_log.py'],
}
const DEFAULT_DIFF_PREFERENCES: DiffPreferences = DEFAULT_REVIEW_PREFERENCES
const DIFF_PREFERENCES_STORAGE_KEY = 'farming.review.diff-preferences'

hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('python', python)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('java', java)
hljs.registerLanguage('protobuf', protobuf)
hljs.registerLanguage('json', json)
hljs.registerLanguage('yaml', yaml)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('xml', xml)

function readStoredDiffPreferences() {
  if (typeof window === 'undefined') return DEFAULT_DIFF_PREFERENCES
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(DIFF_PREFERENCES_STORAGE_KEY) || '{}')
    return normalizeStoredReviewPreferences(value)
  } catch {
    return DEFAULT_DIFF_PREFERENCES
  }
}

function initialReviewPatchset(request: ReviewDiffSnapshotRequest | null, fixtureMode = true) {
  if (!request) return fixtureMode ? 'Patchset 20' : INVALID_REVIEW_PATCHSET
  return request.source === 'git-range' ? request.head : WORKING_COPY_PATCHSET
}

function initialReviewBasePatchset(request: ReviewDiffSnapshotRequest | null, fixtureMode = true) {
  if (!request) return fixtureMode ? 'Base' : 'Base'
  return request.source === 'git-range' ? request.base : 'HEAD'
}

function initialReviewCatalog(request: ReviewDiffSnapshotRequest | null, fixtureMode = true): ReviewCatalog {
  if (!request) return fixtureMode ? PATCHSET_FILES : { [INVALID_REVIEW_PATCHSET]: [] }
  return { [initialReviewPatchset(request, fixtureMode)]: [] }
}

function reviewRequestIdentityKey(request: ReviewDiffSnapshotRequest | null) {
  if (!request) return ''
  return reviewSnapshotRequestKey({ ...request, limit: undefined, metadataOnly: true })
}

function createPageReviewState({
  catalog,
  comments,
  initialPatchset,
  basePatchset,
  initiallyExpand,
  reviewId,
}: {
  basePatchset: string
  catalog: ReviewCatalog
  comments: ReviewComment[]
  initialPatchset: string
  initiallyExpand: boolean
  reviewId?: string
}) {
  const state = createReviewState({
    catalog,
    comments,
    patchRange: { basePatchset, patchset: initialPatchset },
    preferences: readStoredDiffPreferences(),
    reviewId,
    reviewedPathsByPatchset: initialPatchset === 'Patchset 20' || initialPatchset === 'Patchset 19' ? DEFAULT_REVIEWED_PATHS : {},
  })
  if (!initiallyExpand) return state
  return {
    ...state,
    patchsets: Object.fromEntries(Object.keys(catalog).map(patchset => {
      const patchsetFiles = catalog[patchset] ?? []
      const initiallyExpandedPath = patchsetFiles[1]?.path ?? patchsetFiles[0]?.path
      return [patchset, {
        ...reviewStateForPatchset(state, patchset),
        expandedPaths: initiallyExpandedPath ? [initiallyExpandedPath] : [],
      }]
    })) as ReviewState['patchsets'],
  }
}

function basename(path: string) {
  const segments = path.split('/')
  return segments[segments.length - 1] || path
}

function ReviewPath({ path, previous = false, previousRowPath, copiedPath, onCopy, children }: {
  path: string
  previous?: boolean
  previousRowPath?: string
  copiedPath: string
  onCopy: (path: string) => void
  children?: ReactNode
}) {
  const { fileName, matchingFolders, newFolders } = reviewDiffFilePaths(path, previous ? undefined : previousRowPath)
  const hasDirectory = Boolean(matchingFolders || newFolders)
  return (
    <span className="review-file-path-line">
      <span className={previous ? 'review-file-previous-path' : 'review-file-name'} title={previous ? `Previous path: ${path}` : path} aria-label={path}>
        {hasDirectory && <span className="review-path-directory">
          <span className="review-path-matching">{newFolders ? matchingFolders : matchingFolders.slice(0, -1)}</span>
          <span className="review-path-new">{newFolders.slice(0, -1)}</span>
        </span>}
        <span className="review-path-tail">
          {hasDirectory && <span className={newFolders ? 'review-path-new' : 'review-path-matching'}>/</span>}
          <span className="review-path-basename">{fileName}</span>
        </span>
      </span>
      <button
        type="button"
        className={`review-copy-path-btn ${copiedPath === path ? 'copied' : ''}`}
        aria-label={`Copy path ${path}`}
        title={copiedPath === path ? 'Copied' : 'Copy file path'}
        onClick={() => onCopy(path)}
      >
        {copiedPath === path ? <CheckGlyph /> : <CopyGlyph />}
      </button>
      {children}
    </span>
  )
}

function commentTargetLabel(t: ReviewLabels, side: CommentSide | string | undefined, line: number, range?: ReviewCommentRange) {
  const name = side === 'right' ? t.targetPatchset : side === 'left' ? t.targetBase : t.targetFile
  if (!range) return t.targetLine(name, line)
  return range.start_line === range.end_line
    ? t.targetColumns(name, range.start_line, range.start_character + 1, range.end_character)
    : t.targetLines(name, range.start_line, range.end_line)
}

function comparisonLabel(id: string) {
  if (id === 'custom-range') return 'Custom comparison'
  if (id === 'unstaged') return 'Unstaged'
  if (id === 'staged') return 'Staged'
  if (id === 'working-copy') return 'Working copy'
  if (id === 'untracked') return 'Untracked'
  if (id === 'agent-changes') return 'Agent changes'
  return 'Changes'
}

function formatBytes(value: number) {
  const absolute = Math.abs(value)
  if (absolute < 1024) return `${value} B`
  if (absolute < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`
  return `${(value / (1024 * 1024)).toFixed(1)} MiB`
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character))
}

function sliceCodepoints(value: string, start: number, end?: number) {
  return Array.from(value).slice(start, end).join('')
}

function ReviewStatus({
  action,
  pending,
  reviewed,
  onToggle,
}: {
  action: ReviewFileRowAction | null
  pending: boolean
  reviewed: boolean | null
  onToggle: () => void
}) {
  const t = useReviewLabels()
  return (
    <div className={`review-review-status ${reviewed ? 'reviewed' : ''} ${pending ? 'pending' : ''}`}>
      {action ? (
        <button
          type="button"
          aria-checked={reviewed === true}
          aria-label="Reviewed"
          data-action-visibility={action.visibility}
          disabled={action.disabled}
          role="switch"
          title={pending ? 'Saving review status' : action.ariaLabel}
          onClick={onToggle}
        >
          <span className="review-review-status-label">{pending ? t.saving : reviewed ? t.reviewedState : t.markReviewed}</span>
          <span className="review-review-status-compact" aria-hidden="true">
            {pending ? '…' : <CheckGlyph />}
          </span>
        </button>
      ) : (
        <span className="review-review-loading" title="Reviewed status loading">Loading…</span>
      )}
    </div>
  )
}

function ChangeBar({ file, stats }: { file: ReviewFile; stats: ReviewFileListStats }) {
  if (file.binary) return <span className="review-change-bar binary" aria-label="Binary file" />
  if (isReviewSpecialFilePath(file.path) || (stats.maxAdded === 0 && stats.maxDeleted === 0)) {
    return <span className="review-change-bar empty" aria-hidden="true" />
  }
  const geometry = reviewSizeBarGeometry(file, stats)
  return (
    <span className="review-change-bar" aria-label={`+${file.added} −${file.removed}`}>
      <svg width={REVIEW_SIZE_BAR_MAX_WIDTH} height="8" viewBox={`0 0 ${REVIEW_SIZE_BAR_MAX_WIDTH} 8`} aria-hidden="true">
        {geometry.deletionWidth > 0 ? (
          <rect className="deleted" x={geometry.deletionX} y="0" width={geometry.deletionWidth} height="8" rx="1" />
        ) : null}
        {geometry.additionWidth > 0 ? (
          <rect className="added" x={geometry.additionX} y="0" width={geometry.additionWidth} height="8" rx="1" />
        ) : null}
      </svg>
    </span>
  )
}

function FileStats({ file }: { file: ReviewFile }) {
  if (isReviewSpecialFilePath(file.path)) return <span className="review-file-stats" aria-hidden="true" />
  if (file.binary) {
    const sizeDelta = typeof file.sizeDelta === 'number' && Number.isInteger(file.sizeDelta)
      ? file.sizeDelta
      : null
    return (
      <span className="review-file-stats binary">
        {sizeDelta === null ? 'Binary' : formatBytes(sizeDelta)}
      </span>
    )
  }
  return (
    <span className="review-file-stats">
      <span className="removed">{file.removed ? `−${file.removed}` : ''}</span>
      <span className="added">{file.added ? `+${file.added}` : ''}</span>
    </span>
  )
}

export function diffLanguageForPath(path: string) {
  const normalizedPath = path.toLowerCase()
  if (normalizedPath.endsWith('.osql') || normalizedPath.endsWith('.odpsql')) return 'sql'
  if (normalizedPath.endsWith('.py')) return 'python'
  if (normalizedPath.endsWith('.md') || normalizedPath.endsWith('.mdx')) return 'markdown'
  if (/\.(c|cc|cpp|cxx|h|hh|hpp|hxx)$/.test(normalizedPath)) return 'cpp'
  if (normalizedPath.endsWith('.java')) return 'java'
  if (normalizedPath.endsWith('.proto')) return 'protobuf'
  if (normalizedPath.endsWith('.json')) return 'json'
  if (normalizedPath.endsWith('.yaml') || normalizedPath.endsWith('.yml')) return 'yaml'
  if (/\.(bash|sh|zsh)$/.test(normalizedPath)) return 'bash'
  if (/\.(html|htm|xml)$/.test(normalizedPath)) return 'xml'
  return 'typescript'
}

// Selection UI must not rewrite highlighted DOM nodes while the user selects them.
function commentPrefixForLanguage(language: string): string {
  if (language === 'python' || language === 'bash' || language === 'yaml') return '# '
  if (language === 'sql') return '-- '
  return '// '
}

function stripLeadingCommentPrefix(text: string): string {
  return text.replace(/^\s*(?:\/\/|#|--)\s?/, '')
}

function normalizeReviewNoteMarkdown(comment: string): string {
  const trimmed = comment.replace(/\r\n?/g, '\n').trim()
  return trimmed ? normalizeMarkdownPreviewSource(trimmed) : ''
}

function renderEolInlineMarkdownHtml(text: string): string {
  const tokenRe = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g
  let html = ''
  let lastIndex = 0
  for (let match = tokenRe.exec(text); match !== null; match = tokenRe.exec(text)) {
    if (match.index > lastIndex) html += escapeHtml(text.slice(lastIndex, match.index))
    if (match[1] !== undefined) {
      html += `<code class="review-ai-eol-code">${escapeHtml(match[1])}</code>`
    } else if (match[2] !== undefined) {
      html += `<strong>${escapeHtml(match[2])}</strong>`
    }
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) html += escapeHtml(text.slice(lastIndex))
  return html
}

const NOTE_MARKDOWN_COMPONENTS = {
  a: ({ href, children, ...props }: ComponentPropsWithoutRef<'a'>) => (
    <a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  ),
}

const CodeCell = memo(function CodeCell({
  eolComment,
  intraline,
  language,
  line,
  side,
  text,
  preferences,
}: {
  eolComment?: string
  intraline?: ReviewDiffCell['intraline']
  language: string
  line?: number
  side?: CommentSide
  text: string
  preferences: DiffPreferences
}) {
  const commentAttributes = line && side
    ? { 'data-review-line': line, 'data-review-side': side }
    : {}
  const trailingWhitespace = preferences.showTrailingWhitespace ? text.match(/[ \t]+$/)?.[0] : undefined
  const source = trailingWhitespace ? text.slice(0, -trailingWhitespace.length) : text
  const activeIntraline = preferences.intralineDifference ? intraline : undefined
  let html = activeIntraline?.length
    ? renderIntralineHtml(source, activeIntraline, language, preferences)
    : renderCodeHtml(source, language, preferences)
  if (preferences.showTabs) html = html.replace(/\t/g, '<span class="review-tab-marker">⇥</span>')
  if (trailingWhitespace) {
    html += `<span class="review-trailing-whitespace">${trailingWhitespace.replace(/[ \t]/g, '·')}</span>`
  }
  if (eolComment) {
    const prefix = commentPrefixForLanguage(language)
    const clean = stripLeadingCommentPrefix(eolComment.replace(/\s*\r?\n\s*/g, ' '))
    if (clean) {
      html += `<span class="review-ai-eol-comment" aria-hidden="true">  ${escapeHtml(prefix)}${renderEolInlineMarkdownHtml(clean)}</span>`
    }
  }
  return <code {...commentAttributes} data-review-text={text} dangerouslySetInnerHTML={{ __html: html }} />
})

function LineNumber({ line, side }: { line?: number; side: CommentSide }) {
  return line ? <button type="button" className="review-line-number" data-review-line={line} data-review-side={side} aria-label={`Comment on ${side === 'left' ? 'base' : 'patchset'} line ${line}`}>{line}</button> : <span className="review-line-number-blank" aria-hidden="true" />
}

function renderCodeHtml(text: string, language: string, preferences: DiffPreferences) {
  return preferences.syntaxHighlighting && text
    ? hljs.highlight(text, { language, ignoreIllegals: true }).value
    : escapeHtml(text)
}

function renderIntralineHtml(text: string, ranges: NonNullable<ReviewDiffCell['intraline']>, language: string, preferences: DiffPreferences) {
  let html = ''
  let cursor = 0
  const length = Array.from(text).length
  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(range.start, length))
    const end = Math.max(start, Math.min(range.end, length))
    html += renderCodeHtml(sliceCodepoints(text, cursor, start), language, preferences)
    if (end > start) {
      html += `<span class="review-intraline">${renderCodeHtml(sliceCodepoints(text, start, end), language, preferences)}</span>`
    }
    cursor = end
  }
  html += renderCodeHtml(sliceCodepoints(text, cursor), language, preferences)
  return html
}

function annotationIndentColumns(indent: string, tabSize: number): number {
  let cols = 0
  for (const ch of indent) cols += ch === '\t' ? tabSize : 1
  return Math.min(cols, 12)
}

function displayColumnsForLine(text: string, tabSize: number): number {
  let cols = 0
  for (const ch of text) {
    if (ch === '\t') {
      cols += tabSize - (cols % tabSize)
    } else {
      const cp = ch.codePointAt(0) ?? 0
      cols += (cp >= 0x1100 && (
        cp <= 0x115f || cp === 0x2329 || cp === 0x232a
        || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f)
        || (cp >= 0xac00 && cp <= 0xd7a3)
        || (cp >= 0xf900 && cp <= 0xfaff)
        || (cp >= 0xfe10 && cp <= 0xfe6f)
        || (cp >= 0xff00 && cp <= 0xff60)
        || (cp >= 0xffe0 && cp <= 0xffe6)
      )) ? 2 : 1
    }
  }
  return cols
}

function maxDiffDisplayColumns(
  file: ReviewFile,
  tabSize: number,
  expansions: Record<string, ContextGapExpansion>,
  expansionPrefix: string,
): number {
  let maxCols = 0
  const visitRows = (rows?: ReviewDiffRow[]) => {
    if (!rows) return
    for (const row of rows) {
      if (row.left?.text) maxCols = Math.max(maxCols, displayColumnsForLine(row.left.text, tabSize))
      if (row.right?.text) maxCols = Math.max(maxCols, displayColumnsForLine(row.right.text, tabSize))
    }
  }
  for (const hunk of file.diff.hunks) {
    visitRows(hunk.commonContext)
    visitRows(hunk.rows)
  }
  for (const [key, expansion] of Object.entries(expansions)) {
    if (!key.startsWith(expansionPrefix)) continue
    visitRows(expansion.aboveRows)
    visitRows(expansion.belowRows)
  }
  return Math.min(maxCols, 320)
}

function maxDiffLineNumberDigits(
  file: ReviewFile,
  expansions: Record<string, ContextGapExpansion>,
  expansionPrefix: string,
): number {
  let maxLine = 1
  const visitRows = (rows?: ReviewDiffRow[]) => {
    if (!rows) return
    for (const row of rows) {
      if (row.left?.line && row.left.line > maxLine) maxLine = row.left.line
      if (row.right?.line && row.right.line > maxLine) maxLine = row.right.line
    }
  }
  for (const hunk of file.diff.hunks) {
    if (hunk.oldStart + hunk.oldLines > maxLine) maxLine = hunk.oldStart + hunk.oldLines
    if (hunk.newStart + hunk.newLines > maxLine) maxLine = hunk.newStart + hunk.newLines
    visitRows(hunk.commonContext)
    visitRows(hunk.rows)
  }
  for (const [key, expansion] of Object.entries(expansions)) {
    if (!key.startsWith(expansionPrefix)) continue
    visitRows(expansion.aboveRows)
    visitRows(expansion.belowRows)
  }
  return String(maxLine).length
}

function nonWrappingDiffMinWidthPx(
  file: ReviewFile,
  mode: DiffMode,
  preferences: DiffPreferences,
  expansions: Record<string, ContextGapExpansion>,
  expansionPrefix: string,
  lineDigits: number,
): number {
  const contentCols = Math.max(
    preferences.lineLength,
    maxDiffDisplayColumns(file, preferences.tabSize, expansions, expansionPrefix),
  )
  const charPx = preferences.fontSize * 0.62
  const gutterPx = Math.max(54, Math.ceil(lineDigits * charPx + 18))
  const cellPx = Math.ceil(contentCols * charPx + 24)
  return mode === 'split' ? 2 * (gutterPx + cellPx) : gutterPx + 16 + cellPx
}

const ReviewNoteContent = memo(function ReviewNoteContent({
  comment,
  hangingCols,
  side,
}: {
  comment: string
  hangingCols: number
  side: 'left' | 'right' | 'unified'
}) {
  const labels = useReviewLabels()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  const markdown = useMemo(() => normalizeReviewNoteMarkdown(comment), [comment])
  const noteStyle = useMemo<CSSProperties | undefined>(
    () => (hangingCols > 0 ? ({ '--review-note-hanging': `${hangingCols}ch` } as CSSProperties) : undefined),
    [hangingCols],
  )
  const renderedMarkdown = useMemo(
    () => (markdown ? <MarkdownSurface components={NOTE_MARKDOWN_COMPONENTS}>{markdown}</MarkdownSurface> : null),
    [markdown],
  )

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  if (!renderedMarkdown) return null

  const handleCopy = () => {
    void writeClipboardText(comment.trim()).then(ok => {
      if (!ok) return
      setCopied(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        setCopied(false)
      }, 1400)
    })
  }

  return (
    <div className="review-ai-note-body">
      <div
        className="review-ai-note-code review-ai-note-markdown"
        data-review-note-side={side}
        style={noteStyle}
      >
        {renderedMarkdown}
      </div>
      <button
        type="button"
        className={`review-ai-note-copy-btn${copied ? ' copied' : ''}`}
        aria-label={copied ? labels.noteCopied : labels.copyNote}
        title={copied ? labels.noteCopied : labels.copyNote}
        onPointerDown={event => event.stopPropagation()}
        onMouseDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation()
          handleCopy()
        }}
      >
        {copied ? <CheckGlyph /> : <CopyGlyph />}
      </button>
    </div>
  )
})

function UnifiedAnnotationRows({
  comments,
  indent,
  tabSize,
}: {
  comments: string[]
  indent: string
  tabSize: number
}) {
  const items = comments.map(c => c.trim()).filter(Boolean)
  if (!items.length) return null
  const hangingCols = annotationIndentColumns(indent, tabSize)
  return (
    <>
      {items.map((comment, idx) => (
        <div key={idx} className="review-diff-row unified review-ai-note-row">
          <span className="review-line-number-blank review-ai-note-gutter" aria-hidden="true">{idx === 0 ? 'note' : ''}</span>
          <span className="review-diff-sign" aria-hidden="true" />
          <div className="review-diff-cell unified review-ai-note-cell" data-review-note-side="unified">
            <ReviewNoteContent comment={comment} hangingCols={hangingCols} side="unified" />
          </div>
        </div>
      ))}
    </>
  )
}

function SplitAnnotationRows({
  comments,
  indent,
  side,
  tabSize,
}: {
  comments: string[]
  indent: string
  side: 'left' | 'right'
  tabSize: number
}) {
  const items = comments.map(c => c.trim()).filter(Boolean)
  if (!items.length) return null
  const hangingCols = annotationIndentColumns(indent, tabSize)
  return (
    <>
      {items.map((comment, idx) => (
        <div key={idx} className="review-diff-row review-ai-note-row">
          <span className={`review-line-number-blank${side === 'left' ? ' review-ai-note-gutter' : ''}`} aria-hidden="true">
            {side === 'left' && idx === 0 ? 'note' : ''}
          </span>
          <div
            className={`review-diff-cell left${side === 'left' ? ' review-ai-note-cell' : ' blank'}`}
            data-review-note-side={side === 'left' ? 'left' : undefined}
          >
            {side === 'left'
              ? <ReviewNoteContent comment={comment} hangingCols={hangingCols} side="left" />
              : <span className="review-diff-blank" aria-hidden="true" />}
          </div>
          <span className={`review-line-number-blank${side === 'right' ? ' review-ai-note-gutter' : ''}`} aria-hidden="true">
            {side === 'right' && idx === 0 ? 'note' : ''}
          </span>
          <div
            className={`review-diff-cell right${side === 'right' ? ' review-ai-note-cell' : ' blank'}`}
            data-review-note-side={side === 'right' ? 'right' : undefined}
          >
            {side === 'right'
              ? <ReviewNoteContent comment={comment} hangingCols={hangingCols} side="right" />
              : <span className="review-diff-blank" aria-hidden="true" />}
          </div>
        </div>
      ))}
    </>
  )
}

function UnifiedRow({
  baseLine,
  eolComment,
  kind,
  intraline,
  language,
  line,
  side,
  text,
  preferences,
  renderAttachment,
}: {
  baseLine?: number
  eolComment?: string
  kind: 'added' | 'changed' | 'deleted' | 'context'
  intraline?: ReviewDiffCell['intraline']
  language: string
  line?: number
  side: CommentSide
  text: string
  preferences: DiffPreferences
  renderAttachment?: (line: number, sides: CommentSide[]) => ReactNode
}) {
  const displayLine = line ?? baseLine
  const displaySide: CommentSide = kind === 'deleted' ? 'left' : (line !== undefined ? side : 'left')
  const baseAttachment = baseLine && side !== 'left' ? renderAttachment?.(baseLine, ['left']) : null
  const lineAttachment = line ? renderAttachment?.(line, [side]) : null
  const hasAttachment = Boolean(baseAttachment || lineAttachment)
  return (
    <div className={`review-diff-row unified ${kind}${hasAttachment ? ' has-attachment' : ''}`}>
      <LineNumber line={displayLine} side={displaySide} />
      <span className="review-diff-sign" aria-hidden="true">{kind === 'added' ? '+' : kind === 'deleted' ? '−' : ''}</span>
      <div className="review-diff-cell unified">
        <CodeCell eolComment={eolComment} intraline={intraline} language={language} line={line} side={side} text={text} preferences={preferences} />
      </div>
      {hasAttachment ? (
        <div className="review-unified-attachments">
          {baseAttachment}
          {lineAttachment}
        </div>
      ) : null}
    </div>
  )
}

function SplitRow({
  kind,
  language,
  leftEolComment,
  leftLine,
  leftIntraline,
  leftText,
  rightEolComment,
  rightLine,
  rightIntraline,
  rightText,
  preferences,
  renderAttachment,
}: {
  kind: 'added' | 'changed' | 'deleted' | 'context'
  language: string
  leftEolComment?: string
  leftIntraline?: ReviewDiffCell['intraline']
  leftLine?: number
  leftText?: string
  rightEolComment?: string
  rightIntraline?: ReviewDiffCell['intraline']
  rightLine?: number
  rightText?: string
  preferences: DiffPreferences
  renderAttachment?: (line: number, sides: CommentSide[]) => ReactNode
}) {
  const leftBlank = leftLine === undefined
  const rightBlank = rightLine === undefined
  const leftAttachment = leftLine ? renderAttachment?.(leftLine, ['left']) : null
  const rightAttachment = rightLine ? renderAttachment?.(rightLine, ['right']) : null
  const hasAttachment = Boolean(leftAttachment || rightAttachment)
  return (
    <div className={`review-diff-row ${kind}${hasAttachment ? ' has-attachment' : ''}`}>
      <LineNumber line={leftLine} side="left" />
      <div className={`review-diff-cell left${leftBlank ? ' blank' : ''}`}>
        {!leftBlank ? <CodeCell eolComment={leftEolComment} intraline={leftIntraline} language={language} line={leftLine} side="left" text={leftText ?? ''} preferences={preferences} /> : <span className="review-diff-blank" aria-hidden="true" />}
        {leftAttachment}
      </div>
      <LineNumber line={rightLine} side="right" />
      <div className={`review-diff-cell right${rightBlank ? ' blank' : ''}`}>
        {!rightBlank ? <CodeCell eolComment={rightEolComment} intraline={rightIntraline} language={language} line={rightLine} side="right" text={rightText ?? ''} preferences={preferences} /> : <span className="review-diff-blank" aria-hidden="true" />}
        {rightAttachment}
      </div>
    </div>
  )
}

function splitOuterContext(rows: ReviewDiffRow[]) {
  const firstChange = rows.findIndex(row => row.kind !== 'context')
  if (firstChange < 0) return { body: rows, leading: [] as ReviewDiffRow[], trailing: [] as ReviewDiffRow[] }
  let lastChange = rows.length - 1
  while (lastChange > firstChange && rows[lastChange]?.kind === 'context') lastChange -= 1
  return {
    body: rows.slice(firstChange, lastChange + 1),
    leading: rows.slice(0, firstChange),
    trailing: rows.slice(lastChange + 1),
  }
}

function changedBoundaryLine(rows: ReviewDiffRow[], edge: 'first' | 'last', side: 'left' | 'right') {
  const changes = rows.filter(row => row.kind !== 'context' && row.kind !== 'skipped')
  const ordered = edge === 'first' ? changes : [...changes].reverse()
  const changedLine = ordered.find(row => row[side]?.line)?.[side]?.line
  if (changedLine !== undefined) return changedLine
  // A pure insertion/deletion has no changed cell on its opposite side.
  // Its boundary lies between the adjacent common lines on that side.
  const outer = splitOuterContext(rows)
  const before = outer.leading[outer.leading.length - 1]?.[side]?.line
  const after = outer.trailing[0]?.[side]?.line
  return edge === 'first'
    ? before !== undefined ? before + 1 : after
    : after !== undefined ? after - 1 : before
}

function embeddedCommonLinesBeforeHunk(hunks: ReviewDiffHunk[], index: number) {
  const currentRows = hunks[index]?.rows ?? []
  const previousRows = hunks[index - 1]?.rows ?? []
  const gaps = (['left', 'right'] as const).flatMap(side => {
    const currentLine = changedBoundaryLine(currentRows, 'first', side)
    if (!currentLine) return []
    const previousLine = changedBoundaryLine(previousRows, 'last', side)
    return [Math.max(0, currentLine - (previousLine ?? 0) - 1)]
  })
  return gaps.length ? Math.min(...gaps) : 0
}

function commonLinesBeforeHunk(hunks: ReviewDiffHunk[], index: number) {
  const current = hunks[index]
  if (!current) return 0
  const previous = hunks[index - 1]
  const oldPreviousEnd = previous ? previous.oldStart + previous.oldLines - 1 : 0
  const newPreviousEnd = previous ? previous.newStart + previous.newLines - 1 : 0
  return Math.max(0, Math.min(
    current.oldStart - oldPreviousEnd - 1,
    current.newStart - newPreviousEnd - 1,
  ))
}

function commonLinesAfterFile(file: ReviewFile, usesEmbeddedContext: boolean) {
  const lastHunk = file.diff.hunks[file.diff.hunks.length - 1]
  const leftLines = file.diff.leftMeta?.lines
  const rightLines = file.diff.rightMeta?.lines
  if (!lastHunk || !Number.isInteger(leftLines) || !Number.isInteger(rightLines)) return 0
  const lastLeft = (usesEmbeddedContext ? changedBoundaryLine(lastHunk.rows, 'last', 'left') : undefined)
    ?? lastHunk.oldStart + lastHunk.oldLines - 1
  const lastRight = (usesEmbeddedContext ? changedBoundaryLine(lastHunk.rows, 'last', 'right') : undefined)
    ?? lastHunk.newStart + lastHunk.newLines - 1
  return Math.max(0, Math.min((leftLines ?? 0) - lastLeft, (rightLines ?? 0) - lastRight))
}

function contextGapKey(prefix: string, path: string, hunks: ReviewDiffHunk[], index: number) {
  const previousHunk = hunks[index - 1]
  const currentHunk = hunks[index]
  const previous = previousHunk
    ? `${previousHunk.oldStart + previousHunk.oldLines - 1}:${previousHunk.newStart + previousHunk.newLines - 1}`
    : '0:0'
  const current = currentHunk ? `${currentHunk.oldStart}:${currentHunk.newStart}` : '0:0'
  return `${prefix}:${path}:${previous}>${current}`
}

function bottomContextGapKey(prefix: string, file: ReviewFile) {
  const lastHunk = file.diff.hunks[file.diff.hunks.length - 1]
  const previous = lastHunk
    ? `${lastHunk.oldStart + lastHunk.oldLines - 1}:${lastHunk.newStart + lastHunk.newLines - 1}`
    : '0:0'
  return `${prefix}:${file.path}:${previous}>eof:${file.diff.leftMeta?.lines ?? 0}:${file.diff.rightMeta?.lines ?? 0}`
}

function emptyContextGapExpansion(): ContextGapExpansion {
  return { aboveRows: [], belowRows: [] }
}

function contextGapBeforeHunk(
  contextKeyPrefix: string,
  contextGapExpansions: Record<string, ContextGapExpansion>,
  file: ReviewFile,
  hunkIndex: number,
  context: number,
): ContextGapDescriptor {
  const hunk = file.diff.hunks[hunkIndex]
  const previousHunk = file.diff.hunks[hunkIndex - 1]
  const outerContext = splitOuterContext(hunk?.rows ?? [])
  const previousOuterContext = previousHunk ? splitOuterContext(previousHunk.rows) : null
  const commonContext = [...(hunk?.commonContext ?? []), ...outerContext.leading]
  const usesEmbeddedContext = Boolean(commonContext.length || previousOuterContext?.trailing.length)
  const totalLines = usesEmbeddedContext
    ? embeddedCommonLinesBeforeHunk(file.diff.hunks, hunkIndex)
    : commonLinesBeforeHunk(file.diff.hunks, hunkIndex)
  const key = contextGapKey(contextKeyPrefix, file.path, file.diff.hunks, hunkIndex)
  const expansion = contextGapExpansions[key] ?? emptyContextGapExpansion()
  const baseAboveRows = previousOuterContext?.trailing.slice(0, hunkIndex > 0 ? Math.min(totalLines, context) : 0) ?? []
  const baseBelowCount = Math.min(Math.max(0, totalLines - baseAboveRows.length), context)
  const baseBelowRows = baseBelowCount > 0 ? commonContext.slice(-baseBelowCount) : []
  const hiddenLines = Math.max(0, totalLines
    - (usesEmbeddedContext ? baseAboveRows.length + baseBelowRows.length : 0)
    - expansion.aboveRows.length
    - expansion.belowRows.length)
  const previousLeft = usesEmbeddedContext
    ? changedBoundaryLine(previousHunk?.rows ?? [], 'last', 'left') ?? 0
    : previousHunk ? previousHunk.oldStart + previousHunk.oldLines - 1 : 0
  const previousRight = usesEmbeddedContext
    ? changedBoundaryLine(previousHunk?.rows ?? [], 'last', 'right') ?? 0
    : previousHunk ? previousHunk.newStart + previousHunk.newLines - 1 : 0
  const oldHiddenStart = previousLeft + (usesEmbeddedContext ? baseAboveRows.length : 0) + expansion.aboveRows.length + 1
  const newHiddenStart = previousRight + (usesEmbeddedContext ? baseAboveRows.length : 0) + expansion.aboveRows.length + 1
  const candidateRows = [...(previousOuterContext?.trailing ?? []), ...(hunk?.commonContext ?? []), ...outerContext.leading]
  return {
    availableRows: candidateRows.filter(row => {
      const oldLine = row.left?.line
      const newLine = row.right?.line
      return oldLine !== undefined && newLine !== undefined
        && oldLine >= oldHiddenStart && oldLine < oldHiddenStart + hiddenLines
        && newLine >= newHiddenStart && newLine < newHiddenStart + hiddenLines
    }),
    baseAboveRows,
    baseBelowRows,
    expansion,
    header: hunk?.header ?? '',
    hiddenLines,
    key,
    location: hunkIndex === 0 ? 'top' : 'middle',
    newHiddenStart,
    oldHiddenStart,
  }
}

function contextGapAfterFile(
  contextKeyPrefix: string,
  contextGapExpansions: Record<string, ContextGapExpansion>,
  file: ReviewFile,
  context: number,
): ContextGapDescriptor | null {
  const lastHunk = file.diff.hunks[file.diff.hunks.length - 1]
  if (!lastHunk) return null
  const key = bottomContextGapKey(contextKeyPrefix, file)
  const expansion = contextGapExpansions[key] ?? emptyContextGapExpansion()
  const trailingRows = splitOuterContext(lastHunk.rows).trailing
  const usesEmbeddedContext = trailingRows.length > 0
  const totalLines = commonLinesAfterFile(file, usesEmbeddedContext)
  const baseAboveRows = trailingRows.slice(0, Math.min(totalLines, context))
  const hiddenLines = Math.max(0, totalLines - baseAboveRows.length - expansion.aboveRows.length)
  const previousLeft = (usesEmbeddedContext ? changedBoundaryLine(lastHunk.rows, 'last', 'left') : undefined)
    ?? lastHunk.oldStart + lastHunk.oldLines - 1
  const previousRight = (usesEmbeddedContext ? changedBoundaryLine(lastHunk.rows, 'last', 'right') : undefined)
    ?? lastHunk.newStart + lastHunk.newLines - 1
  const oldHiddenStart = previousLeft + baseAboveRows.length + expansion.aboveRows.length + 1
  const newHiddenStart = previousRight + baseAboveRows.length + expansion.aboveRows.length + 1
  return {
    availableRows: trailingRows.filter(row => {
      const oldLine = row.left?.line
      const newLine = row.right?.line
      return oldLine !== undefined && newLine !== undefined
        && oldLine >= oldHiddenStart
        && newLine >= newHiddenStart
    }),
    baseAboveRows,
    baseBelowRows: [],
    expansion,
    header: '',
    hiddenLines,
    key,
    location: 'bottom',
    newHiddenStart,
    oldHiddenStart,
  }
}

function parseHunkSectionLabel(header: string) {
  const match = header.match(/^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@(.*)$/)
  return match?.[1]?.trim() ?? ''
}

function ContextGapControl({
  gap,
  onExpand,
}: {
  gap: ContextGapDescriptor
  onExpand: (direction: ContextGapDirection) => void
}) {
  const showPartial = gap.hiddenLines > 10
  const disabled = Boolean(gap.expansion.pending)
  const sectionLabel = parseHunkSectionLabel(gap.header)
  const t = useReviewLabels()
  return (
    <div className="review-diff-hunk interactive" role="group" aria-label={`${gap.hiddenLines} hidden common lines`}>
      <span className="review-context-controls">
        {showPartial && gap.location !== 'top' ? <button type="button" disabled={disabled} aria-label="Show 10 lines above" onClick={() => onExpand('above')}>+10↑</button> : null}
        <button type="button" disabled={disabled} aria-label={`Show all ${gap.hiddenLines} common lines`} title={sectionLabel || undefined} onClick={() => onExpand('all')}>{t.commonLines(gap.hiddenLines)}</button>
        {showPartial && gap.location !== 'bottom' ? <button type="button" disabled={disabled} aria-label="Show 10 lines below" onClick={() => onExpand('below')}>+10↓</button> : null}
      </span>
      {gap.expansion.error ? <span className="review-context-error" role="alert">{gap.expansion.error}</span> : null}
    </div>
  )
}

function DiffRows({
  annotations,
  contextKeyPrefix,
  contextGapExpansions,
  file,
  mode,
  preferences,
  renderAttachment,
  onExpandContext,
  onExpandSkippedContext,
}: {
  annotations?: ReviewInlineAnnotation[]
  contextKeyPrefix: string
  contextGapExpansions: Record<string, ContextGapExpansion>
  file: ReviewFile
  mode: DiffMode
  preferences: DiffPreferences
  renderAttachment: (line: number, sides: CommentSide[]) => ReactNode
  onExpandContext: (gap: ContextGapDescriptor, direction: ContextGapDirection, range: ReviewContextRange) => void
  onExpandSkippedContext: (gapKey: string, hunkIndex: number, context: number) => void
}) {
  const labels = useReviewLabels()
  const language = diffLanguageForPath(file.path)
  const annotationIndex = (() => {
    const before = new Map<string, string[]>()
    const eol = new Map<string, string[]>()
    for (const item of annotations ?? []) {
      if (!item || !Number.isInteger(item.line) || !item.comment?.trim()) continue
      const side = item.side === 'left' ? 'left' : 'right'
      const mapKey = `${side}:${item.line}`
      const target = item.placement === 'eol' ? eol : before
      const list = target.get(mapKey)
      if (list) list.push(item.comment)
      else target.set(mapKey, [item.comment])
    }
    return { before, eol }
  })()
  const eolFor = (side: 'left' | 'right', line?: number): string | undefined => {
    if (!line) return undefined
    const list = annotationIndex.eol.get(`${side}:${line}`)
    return list?.length ? list.join('；') : undefined
  }
  const beforeFor = (side: 'left' | 'right', line?: number): string[] => {
    if (!line) return []
    return annotationIndex.before.get(`${side}:${line}`) ?? []
  }
  const missingNewline = file.diff.hunks.reduce((result, hunk) => {
    for (const row of [...(hunk.commonContext ?? []), ...hunk.rows]) {
      if (row.left?.missingNewlineAtEnd) result.left = true
      if (row.right?.missingNewlineAtEnd) result.right = true
    }
    return result
  }, { left: false, right: false })
  const renderSkippedRow = (row: ReviewDiffRow, key: string, hunkIndex: number) => {
    const t = labels
    const skipped = Math.max(row.leftLines ?? 0, row.rightLines ?? 0)
    const gapKey = contextGapKey(contextKeyPrefix, file.path, file.diff.hunks, hunkIndex)
    const currentContext = preferences.context
    const step = Math.min(10, skipped)
    return <button type="button" key={key} className="review-skipped-row" onClick={() => onExpandSkippedContext(gapKey, hunkIndex, Math.min(10000, currentContext + step))}>{t.showMoreCommonLines(step, skipped)}</button>
  }
  const renderRows = (rows: ReviewDiffRow[], hunkIndex: number, section: 'change' | 'context') => {
    const visibleRows = preferences.ignoreWhitespace === 'NONE'
      ? rows
      : rows.filter(row => !row.whitespaceOnly)
    return (
      <>
        {visibleRows.map((row, index) => {
          const key = `${section}:${hunkIndex}:${row.left?.line ?? ''}:${row.right?.line ?? ''}:${index}`
          if (mode === 'unified') {
            if (row.kind === 'skipped') return renderSkippedRow(row, key, hunkIndex)
            if (row.kind === 'context') {
              const cell = row.right ?? row.left
              const noteSide: 'left' | 'right' = row.right ? 'right' : 'left'
              const beforeNotes = beforeFor(noteSide, cell?.line)
              const indent = (cell?.text ?? '').match(/^[ \t]*/)?.[0] ?? ''
              return <Fragment key={key}>
                {beforeNotes.length ? <UnifiedAnnotationRows comments={beforeNotes} indent={indent} tabSize={preferences.tabSize} /> : null}
                <UnifiedRow baseLine={row.left?.line} eolComment={eolFor(noteSide, cell?.line)} intraline={cell?.intraline} kind="context" language={language} line={cell?.line} side={reviewCommentSideForUnifiedCell('context', Boolean(row.right))} text={cell?.text ?? ''} preferences={preferences} renderAttachment={renderAttachment} />
              </Fragment>
            }
            if (row.kind === 'changed') {
              const rightBefore = beforeFor('right', row.right?.line)
              const rightIndent = (row.right?.text ?? '').match(/^[ \t]*/)?.[0] ?? ''
              return <Fragment key={key}>
                <UnifiedRow eolComment={eolFor('left', row.left?.line)} intraline={row.left?.intraline} kind="deleted" language={language} line={row.left?.line} side={reviewCommentSideForUnifiedCell('deleted', false)} text={row.left?.text ?? ''} preferences={preferences} renderAttachment={renderAttachment} />
                {rightBefore.length ? <UnifiedAnnotationRows comments={rightBefore} indent={rightIndent} tabSize={preferences.tabSize} /> : null}
                <UnifiedRow eolComment={eolFor('right', row.right?.line)} intraline={row.right?.intraline} kind="added" language={language} line={row.right?.line} side={reviewCommentSideForUnifiedCell('added', true)} text={row.right?.text ?? ''} preferences={preferences} renderAttachment={renderAttachment} />
              </Fragment>
            }
            if (row.left) {
              const leftBefore = beforeFor('left', row.left.line)
              const leftIndent = row.left.text.match(/^[ \t]*/)?.[0] ?? ''
              return <Fragment key={key}>
                {leftBefore.length ? <UnifiedAnnotationRows comments={leftBefore} indent={leftIndent} tabSize={preferences.tabSize} /> : null}
                <UnifiedRow eolComment={eolFor('left', row.left.line)} intraline={row.left.intraline} kind="deleted" language={language} line={row.left.line} side={reviewCommentSideForUnifiedCell('deleted', false)} text={row.left.text} preferences={preferences} renderAttachment={renderAttachment} />
              </Fragment>
            }
            const rightBefore = beforeFor('right', row.right?.line)
            const rightIndent = (row.right?.text ?? '').match(/^[ \t]*/)?.[0] ?? ''
            return <Fragment key={key}>
              {rightBefore.length ? <UnifiedAnnotationRows comments={rightBefore} indent={rightIndent} tabSize={preferences.tabSize} /> : null}
              <UnifiedRow eolComment={eolFor('right', row.right?.line)} intraline={row.right?.intraline} kind="added" language={language} line={row.right?.line} side={reviewCommentSideForUnifiedCell('added', Boolean(row.right))} text={row.right?.text ?? ''} preferences={preferences} renderAttachment={renderAttachment} />
            </Fragment>
          }
          if (row.kind === 'skipped') return renderSkippedRow(row, key, hunkIndex)
          const leftBefore = beforeFor('left', row.left?.line)
          const rightBefore = beforeFor('right', row.right?.line)
          const leftIndent = (row.left?.text ?? '').match(/^[ \t]*/)?.[0] ?? ''
          const rightIndent = (row.right?.text ?? '').match(/^[ \t]*/)?.[0] ?? ''
          return <Fragment key={key}>
            {leftBefore.length ? <SplitAnnotationRows comments={leftBefore} indent={leftIndent} side="left" tabSize={preferences.tabSize} /> : null}
            {rightBefore.length ? <SplitAnnotationRows comments={rightBefore} indent={rightIndent} side="right" tabSize={preferences.tabSize} /> : null}
            <SplitRow kind={row.kind} language={language} leftEolComment={eolFor('left', row.left?.line)} leftIntraline={row.left?.intraline} leftLine={row.left?.line} leftText={row.left?.text} rightEolComment={eolFor('right', row.right?.line)} rightIntraline={row.right?.intraline} rightLine={row.right?.line} rightText={row.right?.text} preferences={preferences} renderAttachment={renderAttachment} />
          </Fragment>
        })}
      </>
    )
  }

  const gapsBefore = file.diff.hunks.map((_, index) => contextGapBeforeHunk(contextKeyPrefix, contextGapExpansions, file, index, preferences.context))
  const bottomGap = contextGapAfterFile(contextKeyPrefix, contextGapExpansions, file, preferences.context)
  const allGaps = [...gapsBefore, ...(bottomGap ? [bottomGap] : [])]
  const autoExpandGaps = allGaps.filter(gap => gap.hiddenLines > 0 && gap.hiddenLines <= 3 && !gap.expansion.pending && !gap.expansion.error)
  const autoExpandSignature = autoExpandGaps.map(gap => `${gap.key}:${gap.hiddenLines}:${gap.oldHiddenStart}:${gap.newHiddenStart}`).join('|')
  const onExpandContextRef = useRef(onExpandContext)
  onExpandContextRef.current = onExpandContext
  // Read the gaps through a ref: autoExpandGaps is a fresh filtered array every
  // render, so the effect triggers on the stable signature and reads latest gaps.
  const autoExpandGapsRef = useRef(autoExpandGaps)
  autoExpandGapsRef.current = autoExpandGaps
  useEffect(() => {
    for (const gap of autoExpandGapsRef.current) {
      onExpandContextRef.current(gap, 'all', {
        lines: gap.hiddenLines,
        newStart: gap.newHiddenStart,
        oldStart: gap.oldHiddenStart,
      })
    }
  }, [autoExpandSignature])

  const expandGap = (gap: ContextGapDescriptor, direction: ContextGapDirection) => {
    const lines = direction === 'all' ? gap.hiddenLines : Math.min(10, gap.hiddenLines)
    const offset = direction === 'below' ? gap.hiddenLines - lines : 0
    onExpandContext(gap, direction, {
      lines,
      newStart: gap.newHiddenStart + offset,
      oldStart: gap.oldHiddenStart + offset,
    })
  }
  const renderGap = (gap: ContextGapDescriptor, hunkIndex: number) => {
    const showControl = gap.hiddenLines > 3 || Boolean(gap.expansion.error)
    return <>
      {renderRows(gap.baseAboveRows, hunkIndex, 'context')}
      {renderRows(gap.expansion.aboveRows, hunkIndex, 'context')}
      {showControl ? <ContextGapControl gap={gap} onExpand={direction => expandGap(gap, direction)} /> : null}
      {!showControl && gap.hiddenLines > 0 ? <div className="review-diff-hunk interactive loading" role="status"><span className="review-context-controls"><span>Loading {gap.hiddenLines} common {gap.hiddenLines === 1 ? 'line' : 'lines'}…</span></span></div> : null}
      {renderRows(gap.expansion.belowRows, hunkIndex, 'context')}
      {renderRows(gap.baseBelowRows, hunkIndex, 'context')}
    </>
  }

  return (
    <>
      {file.diff.hunks.map((hunk, index) => (
        <Fragment key={`${hunk.header}:${index}`}>
          {renderGap(gapsBefore[index]!, index)}
          <div tabIndex={-1} data-review-hunk={index}>{renderRows(splitOuterContext(hunk.rows).body, index, 'change')}</div>
        </Fragment>
      ))}
      {bottomGap ? renderGap(bottomGap, file.diff.hunks.length) : null}
      {missingNewline.left || missingNewline.right ? (
        <div className="review-newline-warning" role="note">
          {[
            missingNewline.left ? 'No newline at end of left file.' : '',
            missingNewline.right ? 'No newline at end of right file.' : '',
          ].filter(Boolean).join(' — ')}
        </div>
      ) : null}
    </>
  )
}

const EMPTY_CONTEXT_GAP_EXPANSIONS: Record<string, ContextGapExpansion> = {}
const EMPTY_COMMENT_THREADS: GroupedCommentThread[] = []

type ExpandedFileDiffCodeProps = {
  activeCommentTarget: CommentTarget | null
  annotations?: ReviewInlineAnnotation[]
  commentDraft: string
  commentMutationPending: boolean
  contextKeyPrefix: string
  file: ReviewFile
  fileContextGapExpansions: Record<string, ContextGapExpansion>
  fileThreads: GroupedCommentThread[]
  fitDiffToScreen: boolean
  hasSelectionOverlay: boolean
  hideInactiveThreads: boolean
  mode: DiffMode
  pendingSaveCommentId: string | null
  preferences: DiffPreferences
  readOnlyComments: boolean
  reviewSessionActive: boolean
  reviewView: 'final' | 'fixes'
  onCancelComment: () => void
  onExpandContext: (file: ReviewFile, gap: ContextGapDescriptor, direction: ContextGapDirection, range: ReviewContextRange) => void
  onExpandSkippedContext: (path: string, context: number) => void
  onRenderThreadCard: (thread: GroupedCommentThread, options?: { collapsed?: boolean; showDiffContext?: boolean }) => ReactNode
  onSaveComment: () => void
  onStartComment: (path: string, line: number, side: CommentSide, range?: ReviewCommentRange) => void
  onSyncSelectionOverlay: (file: ReviewFile, diffCode: HTMLElement) => void
  onUpdateCommentDraft: (body: string) => void
}

const ExpandedFileDiffCode = memo(function ExpandedFileDiffCode({
  activeCommentTarget,
  annotations,
  commentDraft,
  commentMutationPending,
  contextKeyPrefix,
  file,
  fileContextGapExpansions,
  fileThreads,
  fitDiffToScreen,
  hasSelectionOverlay,
  hideInactiveThreads,
  mode,
  pendingSaveCommentId,
  preferences,
  readOnlyComments: _readOnlyComments,
  reviewSessionActive,
  reviewView,
  onCancelComment,
  onExpandContext,
  onExpandSkippedContext,
  onRenderThreadCard,
  onSaveComment,
  onStartComment,
  onSyncSelectionOverlay,
  onUpdateCommentDraft,
}: ExpandedFileDiffCodeProps) {
  const expansionPrefix = `${contextKeyPrefix}:${file.path}:`
  const lineDigits = maxDiffLineNumberDigits(file, fileContextGapExpansions, expansionPrefix)
  const diffCodeStyle = {
    '--review-line-digits': lineDigits,
    fontSize: `${preferences.fontSize}px`,
    tabSize: preferences.tabSize,
    minWidth: fitDiffToScreen
      ? undefined
      : `${nonWrappingDiffMinWidthPx(file, mode, preferences, fileContextGapExpansions, expansionPrefix, lineDigits)}px`,
  } as CSSProperties
  const commentPathForSide = (side: CommentSide) => reviewCommentPathForSide(file, side)
  const renderLineAttachment = (line: number, sides: CommentSide[]) => {
    const activeTarget = activeCommentTarget
      && activeCommentTarget.path === commentPathForSide(activeCommentTarget.side)
      && activeCommentTarget.line === line
      && sides.includes(activeCommentTarget.side)
      ? activeCommentTarget
      : null
    const lineThreads = fileThreads.length === 0 ? EMPTY_COMMENT_THREADS : fileThreads.filter(thread => {
      const comment = thread.root
      return !(reviewSessionActive && reviewView === 'fixes' && comment.side === 'left')
        && !(pendingSaveCommentId && pendingSaveCommentId === comment.id)
        && !comment.outdated
        && comment.line === line
        && sides.includes(comment.side)
        && comment.path === commentPathForSide(comment.side)
    })
    if (!activeTarget && lineThreads.length === 0) return null
    return (
      <div className="review-line-attachment" data-review-comment-line={line}>
        {activeTarget ? (
          <CommentEditor
            disabled={commentMutationPending}
            draft={commentDraft}
            target={activeTarget}
            onCancel={onCancelComment}
            onDraftChange={onUpdateCommentDraft}
            onSave={onSaveComment}
          />
        ) : null}
        {lineThreads.map(thread => onRenderThreadCard(thread, {
          collapsed: hideInactiveThreads && thread.root.status === 'resolved',
          showDiffContext: false,
        }))}
      </div>
    )
  }
  return (
    <div
      className="review-diff-code"
      tabIndex={0}
      style={diffCodeStyle}
      onPointerDown={event => {
        if (event.button !== 0 || event.shiftKey) return
        const container = event.currentTarget
        const resolveSelectionDomain = (node: Node | null): string | undefined => {
          const codeCell = codeCellForSelectionNode(node, container)
          if (codeCell) return codeCell.dataset.reviewSide
          const noteCell = noteCellForSelectionNode(node, container)
          return noteCell?.dataset.reviewNoteSide ? `note-${noteCell.dataset.reviewNoteSide}` : undefined
        }
        const nextSide = resolveSelectionDomain(event.target as Node)
        if (!nextSide) {
          delete container.dataset.selectionSide
          return
        }
        const selection = window.getSelection()
        if (selection && !selection.isCollapsed) {
          const currentSide = resolveSelectionDomain(selection.anchorNode)
          if (currentSide && currentSide !== nextSide) {
            selection.removeAllRanges()
          }
        }
        container.dataset.selectionSide = nextSide
      }}
      onScroll={event => {
        if (hasSelectionOverlay) onSyncSelectionOverlay(file, event.currentTarget)
      }}
      onCopy={event => {
        if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
        const text = selectedDiffText(event.currentTarget, mode)
        if (text === null) return
        event.clipboardData.setData('text/plain', text)
        event.preventDefault()
      }}
      onKeyDown={event => {
        if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
        if (event.key !== 'c' || event.metaKey || event.ctrlKey || event.altKey) return
        const selected = commentRangeFromSelection(event.currentTarget)
        if (!selected) return
        event.preventDefault()
        onStartComment(commentPathForSide(selected.side), selected.line, selected.side, selected.range)
      }}
      onClick={event => {
        if (!(event.target instanceof Element)) return
        const codeCell = event.target.closest<HTMLElement>('.review-line-number')
        if (!codeCell) return
        const line = Number(codeCell.dataset.reviewLine)
        const side = codeCell.dataset.reviewSide
        if (!Number.isFinite(line) || (side !== 'left' && side !== 'right' && side !== 'unified')) return
        onStartComment(commentPathForSide(side), line, side)
      }}
      onMouseUp={event => onSyncSelectionOverlay(file, event.currentTarget)}
    >
      <DiffRows
        annotations={annotations}
        contextKeyPrefix={contextKeyPrefix}
        contextGapExpansions={fileContextGapExpansions}
        file={file}
        mode={mode}
        preferences={preferences}
        renderAttachment={renderLineAttachment}
        onExpandContext={(gap, direction, range) => onExpandContext(file, gap, direction, range)}
        onExpandSkippedContext={(_gapKey, _hunkIndex, context) => onExpandSkippedContext(file.path, context)}
      />
    </div>
  )
})

function DiffStatusMessage({ row, onRetry }: { row: ReviewFileRowModel; onRetry: () => void }) {
  if (row.diffLoadError) {
    return <div className="review-diff-message error" role="alert">Could not load diff: {row.diffLoadError} <button type="button" className="code-rich-content-retry" onClick={onRetry}>RETRY</button></div>
  }
  if (row.diffLoadPending) {
    return <div className="review-diff-message" role="status">Loading diff…</div>
  }
  if (row.diffStatus === 'binary') {
    return <div className="review-diff-message">Binary file changed</div>
  }
  if (row.diffStatus === 'too-expensive') {
    return <div className="review-diff-message">Diff too large to render</div>
  }
  if (row.diffStatus === 'not-loaded') {
    return <div className="review-diff-message">Diff not loaded yet</div>
  }
  return null
}

function CommentEditor({
  disabled,
  draft,
  target,
  onCancel,
  onDraftChange,
  onSave,
}: {
  disabled: boolean
  draft: string
  target: CommentTarget
  onCancel: () => void
  onDraftChange: (value: string) => void
  onSave: () => void
}) {
  const t = useReviewLabels()
  const targetLabel = commentTargetLabel(t, target.side, target.line, target.range)
  return (
    <form className="review-comment-editor" onSubmit={event => { event.preventDefault(); onSave() }}>
      <header>{targetLabel}</header>
      <textarea
        aria-label="Review comment"
        name="farming-review-comment"
        inputMode="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="done"
        data-lpignore="true"
        data-1p-ignore="true"
        data-bwignore="true"
        data-form-type="other"
        autoFocus
        maxLength={20000}
        disabled={disabled}
        placeholder={t.leaveComment}
        value={draft}
        onChange={event => onDraftChange(event.target.value)}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && !disabled && draft.trim()) {
            event.preventDefault()
            onSave()
          }
        }}
      />
      <footer>
        <button type="button" disabled={disabled} onClick={onCancel}>{t.discard}</button>
        <button type="submit" disabled={disabled || !draft.trim()}>{disabled ? t.saving : t.saveComment}</button>
      </footer>
    </form>
  )
}

type GroupedCommentThread = {
  replies: ReviewComment[]
  root: ReviewComment
}

function groupCommentThreads(comments: readonly ReviewComment[]): GroupedCommentThread[] {
  const byId = new Map<string, ReviewComment>()
  for (const comment of comments) byId.set(comment.id, comment)
  const rootIdFor = (comment: ReviewComment) => {
    const visited = new Set<string>([comment.id])
    let current = comment
    while (current.parentId && byId.has(current.parentId) && !visited.has(current.parentId)) {
      visited.add(current.parentId)
      current = byId.get(current.parentId)!
    }
    return current.id
  }
  const threadMap = new Map<string, GroupedCommentThread>()
  for (const comment of comments) {
    const rootId = rootIdFor(comment)
    if (comment.id === rootId) {
      if (!threadMap.has(rootId)) threadMap.set(rootId, { replies: [], root: comment })
    }
  }
  for (const comment of comments) {
    const rootId = rootIdFor(comment)
    if (comment.id === rootId) continue
    const thread = threadMap.get(rootId)
    if (thread) thread.replies.push(comment)
    else threadMap.set(comment.id, { replies: [], root: comment })
  }
  return Array.from(threadMap.values())
}

function formatCommentTime(value?: string, locale?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

function renderedLineSetForFile(
  file: ReviewFile,
  contextKeyPrefix: string,
  contextGapExpansions: Record<string, ContextGapExpansion>,
  preferences: Pick<DiffPreferences, 'context' | 'ignoreWhitespace'>,
) {
  const left = new Set<number>()
  const right = new Set<number>()
  const recordRows = (rows: readonly ReviewDiffRow[]) => {
    const visible = preferences.ignoreWhitespace === 'NONE'
      ? rows
      : rows.filter(row => !row.whitespaceOnly)
    for (const row of visible) {
      if (row.left) left.add(row.left.line)
      if (row.right) right.add(row.right.line)
    }
  }
  file.diff.hunks.forEach((hunk, hunkIndex) => {
    const gap = contextGapBeforeHunk(contextKeyPrefix, contextGapExpansions, file, hunkIndex, preferences.context)
    recordRows(gap.baseAboveRows)
    recordRows(gap.expansion.aboveRows)
    recordRows(gap.expansion.belowRows)
    recordRows(gap.baseBelowRows)
    recordRows(hunk.rows)
  })
  const bottomGap = contextGapAfterFile(contextKeyPrefix, contextGapExpansions, file, preferences.context)
  if (bottomGap) {
    recordRows(bottomGap.baseAboveRows)
    recordRows(bottomGap.expansion.aboveRows)
  }
  return { left, right }
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokenRe = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*/g
  let lastIndex = 0
  let key = 0
  for (let match = tokenRe.exec(text); match !== null; match = tokenRe.exec(text)) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    if (match[1] !== undefined && match[2]) {
      const alt = match[1] || 'badge'
      const url = match[2]
      const lowerUrl = url.toLowerCase()
      const tone = lowerUrl.endsWith('-red') || lowerUrl.includes('red')
        ? 'red'
        : lowerUrl.endsWith('-orange') || lowerUrl.endsWith('-yellow')
          ? 'orange'
          : lowerUrl.endsWith('-green') || lowerUrl.endsWith('-brightgreen')
            ? 'green'
            : ''
      nodes.push(<span key={`sh-${key++}`} className={`review-comment-shield ${tone}`}>{alt}</span>)
    } else if (match[3] && match[4]) {
      nodes.push(<a key={`lk-${key++}`} href={match[4]} target="_blank" rel="noopener noreferrer">{match[3]}</a>)
    } else if (match[5] !== undefined) {
      nodes.push(<code key={`cd-${key++}`}>{match[5]}</code>)
    } else if (match[6] !== undefined) {
      nodes.push(<strong key={`st-${key++}`}>{match[6]}</strong>)
    }
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

export function ReviewMarkdownBody({ body }: { body: string }) {
  return <CommentBody body={body} />
}

function CommentBody({ body }: { body: string }) {
  const parts: Array<{ content: string; kind: 'code' | 'text' }> = []
  const fenceRe = /```[^\n]*\n([\s\S]*?)```/g
  let cursor = 0
  for (let match = fenceRe.exec(body); match !== null; match = fenceRe.exec(body)) {
    if (match.index > cursor) parts.push({ kind: 'text', content: body.slice(cursor, match.index) })
    parts.push({ kind: 'code', content: match[1] ?? '' })
    cursor = match.index + match[0].length
  }
  if (cursor < body.length) parts.push({ kind: 'text', content: body.slice(cursor) })

  const blocks: ReactNode[] = []
  let key = 0
  for (const part of parts) {
    if (part.kind === 'code') {
      blocks.push(<pre key={`pre-${key++}`}><code>{part.content.replace(/\n$/, '')}</code></pre>)
      continue
    }
    const paragraphs = part.content.split(/\n{2,}/).map(chunk => chunk.trim()).filter(Boolean)
    for (const para of paragraphs) {
      const lines = para.split('\n')
      if (lines.every(line => /^\s*[-*]\s+/.test(line))) {
        blocks.push(
          <ul key={`ul-${key++}`}>
            {lines.map((line, idx) => (
              <li key={idx}>{renderInlineMarkdown(line.replace(/^\s*[-*]\s+/, ''))}</li>
            ))}
          </ul>,
        )
      } else {
        blocks.push(
          <p key={`p-${key++}`}>
            {lines.map((line, idx) => (
              <Fragment key={idx}>
                {idx > 0 ? '\n' : null}
                {renderInlineMarkdown(line)}
              </Fragment>
            ))}
          </p>,
        )
      }
    }
  }
  return <div className="review-comment-body">{blocks.length ? blocks : <p>{body}</p>}</div>
}

function CommentThread({
  collapsed = false,
  comment,
  disabled,
  readOnly = false,
  replies = [],
  showDiffContext,
  onAiAction,
  onDelete,
  onDeleteReply,
  onHoverChange,
  onJumpToSourcePatchset,
  onReply,
  onStatusChange,
}: {
  collapsed?: boolean
  comment: ReviewComment
  disabled: boolean
  readOnly?: boolean
  replies?: ReviewComment[]
  showDiffContext?: boolean
  onAiAction?: (action: 'adopt' | 'ignore' | 'reject') => Promise<void>
  onDelete?: () => void
  onDeleteReply?: (reply: ReviewComment) => void
  onHoverChange?: (hovering: boolean) => void
  onJumpToSourcePatchset?: (sha: string, target?: { commentId?: string; filePath?: string }) => void
  onReply?: (body: string) => Promise<void>
  onStatusChange?: (status: 'open' | 'resolved') => void
}) {
  const [isCollapsed, setIsCollapsed] = useState(collapsed)
  useEffect(() => {
    setIsCollapsed(collapsed)
  }, [collapsed])
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyText, setReplyText] = useState('')
  const [replyPending, setReplyPending] = useState(false)
  const [replyError, setReplyError] = useState('')
  const [aiPending, setAiPending] = useState(false)
  const t = useReviewLabels()
  const status = comment.status || 'open'
  const targetLabel = commentTargetLabel(t, comment.side, comment.line, comment.range)
  const timeText = formatCommentTime(comment.createdAt, t.timeLocale)
  const shouldShowDiffContext = (showDiffContext ?? Boolean(comment.outdated)) && Boolean(comment.diffContext)
  const canDeleteRoot = !readOnly && comment.canDelete !== false && Boolean(onDelete)
  const busy = disabled || replyPending || aiPending

  const submitReply = async () => {
    const trimmed = replyText.trim()
    if (!trimmed || !onReply || replyPending) return
    setReplyPending(true)
    setReplyError('')
    try {
      await onReply(trimmed)
      setReplyText('')
      setReplyOpen(false)
    } catch (error) {
      setReplyError(error instanceof Error ? error.message : 'Reply failed')
    } finally {
      setReplyPending(false)
    }
  }

  const triggerAiAction = async (action: 'adopt' | 'ignore' | 'reject') => {
    if (!onAiAction || aiPending) return
    setAiPending(true)
    setReplyError('')
    try {
      await onAiAction(action)
    } catch (error) {
      setReplyError(error instanceof Error ? error.message : 'Action failed')
    } finally {
      setAiPending(false)
    }
  }

  if (isCollapsed) {
    const firstLine = comment.body
      .split('\n')
      .map(line => line.trim())
      .find(Boolean) ?? ''
    const plainPreview = firstLine
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*`#]+/g, '')
      .trim()
    const preview = plainPreview.length > 96 ? `${plainPreview.slice(0, 96)}…` : plainPreview
    return (
      <article
        tabIndex={-1}
        data-comment-id={comment.id}
        className={`review-comment-thread is-collapsed ${status}${comment.outdated ? ' outdated' : ''}`}
        onMouseEnter={() => onHoverChange?.(true)}
        onMouseLeave={() => onHoverChange?.(false)}
      >
        <button
          type="button"
          className="review-comment-collapsed-toggle"
          aria-expanded="false"
          title={t.expandComment}
          onClick={() => setIsCollapsed(false)}
        >
          <ChevronRightGlyph />
          {comment.author ? <span className="review-comment-author">{comment.author}</span> : null}
          {comment.isAi ? <span className="review-comment-badge ai">AI</span> : null}
          {comment.sourcePatchset ? <span className="review-comment-badge">{comment.sourcePatchset}</span> : null}
          {comment.outdated ? <span className="review-comment-badge outdated">{t.outdated}</span> : null}
          {status === 'resolved' ? <span className="review-comment-badge resolved">{t.resolved}</span> : null}
          <span className="review-comment-collapsed-preview">{preview || targetLabel}</span>
          {replies.length > 0 ? <span className="review-comment-collapsed-count">+{replies.length}</span> : null}
        </button>
      </article>
    )
  }

  return (
    <article
      tabIndex={-1}
      data-comment-id={comment.id}
      className={`review-comment-thread ${status}${comment.outdated ? ' outdated' : ''}`}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
    >
      <header
        className="review-comment-header-collapsible"
        onClick={event => {
          if (event.target instanceof Element && event.target.closest('button, a')) return
          const selection = window.getSelection()
          if (selection && !selection.isCollapsed) return
          setIsCollapsed(true)
        }}
      >
        <span className="review-comment-meta">
          <button
            type="button"
            className="review-comment-collapse-btn"
            aria-expanded="true"
            aria-label={t.collapseComment}
            title={t.collapseComment}
            onClick={() => setIsCollapsed(true)}
          >
            <ChevronDownGlyph />
          </button>
          {comment.author ? (
            <>
              <span className="review-comment-author">{comment.author}</span>
              {comment.isAi ? <span className="review-comment-badge ai">AI</span> : null}
              {comment.sourcePatchset ? <span className="review-comment-badge">{comment.sourcePatchset}</span> : null}
              {comment.outdated ? <span className="review-comment-badge outdated">{t.outdated}</span> : null}
              {status === 'resolved' ? <span className="review-comment-badge resolved">{t.resolved}</span> : null}
              <span className="review-comment-location">{targetLabel}</span>
              {timeText ? <span className="review-comment-time">{timeText}</span> : null}
              {comment.outdated && comment.sourcePatchset && comment.sourcePatchsetSha && onJumpToSourcePatchset ? (
                <button
                  type="button"
                  className="review-comment-jump-ps"
                  title={`Compare ${comment.sourcePatchset} against current Patchset to view this comment inline`}
                  onClick={() => onJumpToSourcePatchset(comment.sourcePatchsetSha!, { commentId: comment.id, filePath: comment.path })}
                >
                  {t.viewIn(comment.sourcePatchset)}
                </button>
              ) : null}
            </>
          ) : (
            <span>{comment.outdated ? `${t.outdated} · ${targetLabel}` : targetLabel}</span>
          )}
        </span>
        {!readOnly ? (
          <span className="review-comment-actions">
            {comment.isAi && status !== 'resolved' && onAiAction ? (
              <>
                <button type="button" disabled={busy} onClick={() => void triggerAiAction('adopt')}>{t.adopt}</button>
                <button type="button" disabled={busy} onClick={() => void triggerAiAction('ignore')}>{t.ignore}</button>
                <button type="button" disabled={busy} onClick={() => void triggerAiAction('reject')}>{t.reject}</button>
              </>
            ) : null}
            {onReply ? (
              <button type="button" disabled={busy} onClick={() => { setReplyError(''); setReplyOpen(current => !current) }}>{t.reply}</button>
            ) : null}
            {onStatusChange ? (
              <button type="button" disabled={busy} onClick={() => onStatusChange(status === 'resolved' ? 'open' : 'resolved')}>{status === 'resolved' ? t.reopen : t.resolve}</button>
            ) : null}
            {canDeleteRoot ? (
              <button type="button" className="review-comment-delete-btn" aria-label={`Delete comment on line ${comment.line}`} disabled={busy} onClick={onDelete}><CloseGlyph /></button>
            ) : null}
          </span>
        ) : null}
      </header>
      {shouldShowDiffContext ? <pre className="review-comment-context">{comment.diffContext}</pre> : null}
      <CommentBody body={comment.body} />
      {replies.length > 0 ? (
        <div className="review-comment-replies">
          {replies.map(reply => {
            const replyTime = formatCommentTime(reply.createdAt, t.timeLocale)
            return (
              <div className="review-comment-reply" key={reply.id}>
                <div className="review-comment-reply-header">
                  <span className="review-comment-reply-meta">
                    {reply.author ? <span className="review-comment-author">{reply.author}</span> : null}
                    {reply.isAi ? <span className="review-comment-badge ai">AI</span> : null}
                    {replyTime ? <span className="review-comment-time">{replyTime}</span> : null}
                  </span>
                  {!readOnly && reply.canDelete === true && onDeleteReply ? (
                    <button
                      type="button"
                      className="review-comment-reply-delete"
                      aria-label="Delete reply"
                      disabled={busy}
                      onClick={() => onDeleteReply(reply)}
                    >
                      <CloseGlyph />
                    </button>
                  ) : null}
                </div>
                <CommentBody body={reply.body} />
              </div>
            )
          })}
        </div>
      ) : null}
      {replyOpen && onReply ? (
        <form className="review-reply-form" onSubmit={event => { event.preventDefault(); void submitReply() }}>
          <textarea
            aria-label="Reply to comment"
            autoFocus
            disabled={replyPending}
            maxLength={20000}
            placeholder={t.replyPlaceholder}
            value={replyText}
            onChange={event => setReplyText(event.target.value)}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && !replyPending && replyText.trim()) {
                event.preventDefault()
                void submitReply()
              } else if (event.key === 'Escape') {
                setReplyOpen(false)
              }
            }}
          />
          <footer>
            {replyError ? <span className="review-reply-form-error" role="alert">{replyError}</span> : null}
            <span className="review-reply-form-actions">
              <button type="button" disabled={replyPending} onClick={() => setReplyOpen(false)}>{t.cancel}</button>
              <button type="submit" disabled={replyPending || !replyText.trim()}>{replyPending ? t.sending : t.reply}</button>
            </span>
          </footer>
        </form>
      ) : null}
      {!replyOpen && replyError ? <div className="review-reply-form"><span className="review-reply-form-error" role="alert">{replyError}</span></div> : null}
    </article>
  )
}

function codeCellForSelectionNode(node: Node | null, container: HTMLElement) {
  const element = node instanceof Element ? node : node?.parentElement
  const cell = element?.closest<HTMLElement>('code[data-review-line][data-review-side]') ?? null
  return cell && container.contains(cell) ? cell : null
}

function noteCellForSelectionNode(node: Node | null, container: HTMLElement) {
  const element = node instanceof Element ? node : node?.parentElement
  if (element?.closest('.review-ai-note-copy-btn')) return null
  const cell = element?.closest<HTMLElement>('.review-ai-note-cell[data-review-note-side]') ?? null
  return cell && container.contains(cell) ? cell : null
}

function characterOffsetInCell(cell: HTMLElement, node: Node, offset: number) {
  const range = document.createRange()
  range.selectNodeContents(cell)
  try {
    range.setEnd(node, offset)
  } catch {
    return 0
  }
  return range.toString().length
}

function selectedDiffText(container: HTMLElement, mode: DiffMode) {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null
  const range = selection.getRangeAt(0)
  const start = codeCellForSelectionNode(range.startContainer, container)
  const end = codeCellForSelectionNode(range.endContainer, container)
  if (!start || !end || (mode === 'split' && start.dataset.reviewSide !== end.dataset.reviewSide)) return null
  const cells = Array.from(container.querySelectorAll<HTMLElement>('code[data-review-line]'))
    .filter(cell => range.intersectsNode(cell) && (mode === 'unified' || cell.dataset.reviewSide === start.dataset.reviewSide))
  return cells.map(cell => {
    const text = cell.dataset.reviewText ?? ''
    const from = cell === start ? characterOffsetInCell(cell, range.startContainer, range.startOffset) : 0
    const to = cell === end ? characterOffsetInCell(cell, range.endContainer, range.endOffset) : text.length
    return text.slice(from, to)
  }).join('\n')
}

function commentRangeFromSelection(container: HTMLElement): { line: number; range: ReviewCommentRange; side: CommentSide } | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) return null
  const anchorCell = codeCellForSelectionNode(selection.anchorNode, container)
  const focusCell = codeCellForSelectionNode(selection.focusNode, container)
  if (!anchorCell || !focusCell) return null
  const anchorSide = anchorCell.dataset.reviewSide
  const focusSide = focusCell.dataset.reviewSide
  if (anchorSide !== focusSide || (anchorSide !== 'left' && anchorSide !== 'right' && anchorSide !== 'unified')) return null
  const anchorLine = Number(anchorCell.dataset.reviewLine)
  const focusLine = Number(focusCell.dataset.reviewLine)
  if (!Number.isInteger(anchorLine) || !Number.isInteger(focusLine)) return null
  const anchor = { character: characterOffsetInCell(anchorCell, selection.anchorNode, selection.anchorOffset), line: anchorLine }
  const focus = { character: characterOffsetInCell(focusCell, selection.focusNode, selection.focusOffset), line: focusLine }
  const anchorFirst = anchor.line < focus.line || (anchor.line === focus.line && anchor.character <= focus.character)
  const startCell = anchorFirst ? anchorCell : focusCell
  const start = anchorFirst ? anchor : focus
  let end = anchorFirst ? focus : anchor
  // Gerrit fixTripleClickSelection: triple-clicking a line places focus at col 0 of the next line.
  const startLineTextLength = (startCell.dataset.reviewText ?? startCell.textContent ?? '').length
  if (start.character === 0 && end.line === start.line + 1 && end.character === 0) {
    if (startLineTextLength > 0) {
      end = { character: startLineTextLength, line: start.line }
    } else {
      return null
    }
  } else if (end.line === start.line + 1 && end.character === 0 && start.character >= startLineTextLength) {
    return null
  }
  if (start.line === end.line && start.character === end.character) return null
  return {
    line: end.line,
    range: {
      end_character: end.character,
      end_line: end.line,
      start_character: start.character,
      start_line: start.line,
    },
    side: anchorSide,
  }
}

function textPosition(cell: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    const length = node.textContent?.length ?? 0
    if (offset <= length) return [node, offset]
    offset -= length
    node = walker.nextNode()
  }
  return [cell, cell.childNodes.length]
}

function measureSelectionOverlay(
  inlineDiff: HTMLElement,
  diffCode: HTMLElement,
  filePath: string,
  targetPath: string,
  selected: { line: number; range: ReviewCommentRange; side: CommentSide },
): SelectionActionTarget | null {
  const startCell = diffCode.querySelector<HTMLElement>(
    `code[data-review-line="${selected.range.start_line}"][data-review-side="${selected.side}"]`,
  )
  if (!startCell) return null
  const range = document.createRange()
  const startEndCharacter = selected.range.end_line === selected.range.start_line
    ? selected.range.end_character
    : (startCell.textContent?.length ?? selected.range.start_character)
  range.setStart(...textPosition(startCell, selected.range.start_character))
  range.setEnd(...textPosition(startCell, Math.max(selected.range.start_character, startEndCharacter)))
  let rangeRect = range.getBoundingClientRect()
  if (rangeRect.width === 0 && rangeRect.height === 0) {
    rangeRect = startCell.getBoundingClientRect()
  }
  if (rangeRect.width === 0 && rangeRect.height === 0) return null
  const inlineRect = inlineDiff.getBoundingClientRect()
  const codeRect = diffCode.getBoundingClientRect()
  const headerBottom = inlineDiff
    .closest('.review-file-change')
    ?.querySelector('.review-file-change-header')
    ?.getBoundingClientRect().bottom ?? inlineRect.top
  const tooltipHalfWidth = 82
  const tooltipHeightEstimate = 34
  const gap = 6
  const visibleLeft = Math.max(8, codeRect.left - inlineRect.left + 8)
  const visibleRight = Math.min(inlineRect.width - 8, codeRect.right - inlineRect.left - 8)
  const minCenter = visibleLeft + tooltipHalfWidth
  const maxCenter = visibleRight - tooltipHalfWidth
  const rawCenter = rangeRect.left + rangeRect.width / 2 - inlineRect.left
  const left = minCenter <= maxCenter
    ? Math.min(Math.max(rawCenter, minCenter), maxCenter)
    : (visibleLeft + visibleRight) / 2
  const placeBelow = selected.range.start_line <= 1
    || (rangeRect.top - tooltipHeightEstimate - gap < Math.max(inlineRect.top, headerBottom))
  const placement: 'above' | 'below' = placeBelow ? 'below' : 'above'
  const top = placement === 'below'
    ? rangeRect.bottom - inlineRect.top + gap
    : rangeRect.top - inlineRect.top - gap
  return {
    ...selected,
    filePath,
    left,
    path: targetPath,
    placement,
    top,
  }
}

const reviewSurfaceHighlights = new Map<symbol, { hover: Range[]; normal: Range[] }>()

function syncSharedReviewHighlights() {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return
  const normal: Range[] = []
  const hover: Range[] = []
  for (const entry of reviewSurfaceHighlights.values()) {
    normal.push(...entry.normal)
    hover.push(...entry.hover)
  }
  if (normal.length) CSS.highlights.set('review-comment-range', new Highlight(...normal))
  else CSS.highlights.delete('review-comment-range')
  if (hover.length) CSS.highlights.set('review-comment-range-hover', new Highlight(...hover))
  else CSS.highlights.delete('review-comment-range-hover')
}

function reviewDraftKey(reviewId: string, patchset: string, basePatchset?: string, namespace?: string) {
  const ns = namespace ? `:${namespace}` : ''
  const base = basePatchset ? `:${basePatchset}` : ''
  return `farming:review-draft${ns}:${reviewId}:${patchset}${base}`
}

function reviewScrollContainer(header: HTMLElement) {
  let element: Element | null = header
  while (element) {
    // With visible root overflow the body scrolls the document viewport.
    if (element === document.body && getComputedStyle(document.documentElement).overflowY === 'visible') break
    if (element instanceof HTMLElement && /^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)
      && element.scrollHeight > element.clientHeight) return element
    const root = element.getRootNode()
    element = element.assignedSlot ?? element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  }
  return document.scrollingElement
}

export function ReviewSurface(props: ReviewSurfaceProps = {}) {
  const adapter = props.adapter ?? DEFAULT_FARMING_REVIEW_ADAPTER
  const t = reviewLabelsFor(props.locale)
  const adapterRef = useRef(adapter)
  const prevAdapterRef = useRef(adapter)
  const adapterGenerationRef = useRef(0)
  if (prevAdapterRef.current !== adapter) {
    prevAdapterRef.current = adapter
    adapterGenerationRef.current += 1
  }
  adapterRef.current = adapter
  const surfaceIdRef = useRef<symbol>(Symbol('review-surface'))
  const embedded = Boolean(props.embedded)
  const syncUrl = props.syncUrl ?? !embedded
  const readOnlyComments = Boolean(props.readOnlyComments)
  const canCreateComments = !readOnlyComments && Boolean(adapter.saveComment)
  const draftNamespace = props.draftNamespace ?? ''
  const collapseInactiveComments = Boolean(props.collapseInactiveComments)
  const hasComparisonPresets = Array.isArray(props.comparisonPresets) && props.comparisonPresets.length > 0
  const rootRef = useRef<HTMLElement>(null)
  const commentLoadSeqRef = useRef(0)
  const lastNavTargetRef = useRef<{ comment?: HTMLElement | null; hunk?: HTMLElement | null }>({})
  const pendingFocusCommentRef = useRef<{ commentId?: string; filePath?: string } | null>(null)
  const [showInactiveComments, setShowInactiveComments] = useState(!collapseInactiveComments)
  useEffect(() => {
    setShowInactiveComments(!collapseInactiveComments)
  }, [collapseInactiveComments])
  const [compact, setCompact] = useState(isCompactViewport)
  useEffect(() => {
    const query = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    const sync = () => setCompact(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  const fixtureMode = !embedded && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('fixture') === '1'
  const [acpCaptureTarget] = useState(() => {
    if (embedded) return { requested: false, route: null }
    const search = typeof window === 'undefined' ? '' : window.location.search
    return {
      requested: new URLSearchParams(search).has('acpItem'),
      route: acpReviewCaptureRequestFromSearch(search),
    }
  })
  const acpCaptureRoute = acpCaptureTarget.route
  const [reviewRouteTarget] = useState(() => (
    embedded
      ? { request: props.initialRequest ?? null, error: undefined }
      : reviewSnapshotRequestFromLocation(typeof window === 'undefined' ? null : window.location)
  ))
  const captureRouteRequest = !embedded && !fixtureMode && !acpCaptureTarget.requested && reviewRouteTarget.request
    && (reviewRouteTarget.request.source === 'working-copy' || reviewRouteTarget.request.head === 'now')
    ? reviewRouteTarget.request
    : null
  const [reviewRequestBase, setReviewRequestBase] = useState<ReviewDiffSnapshotRequest | null>(() => (
    captureRouteRequest || acpCaptureTarget.requested ? null : reviewRouteTarget.request
  ))
  const [reviewSessionRevision, setReviewSessionRevision] = useState<ReviewSessionRevision | null>(null)
  const [sessionRevisions, setSessionRevisions] = useState<ReviewSessionRevision[]>([])
  const [snapshotPending, setSnapshotPending] = useState(false)
  const [snapshotRetry, setSnapshotRetry] = useState(0)
  const [stateRetry, setStateRetry] = useState(0)
  const [reviewView, setReviewView] = useState<'final' | 'fixes'>('final')
  const [capturePending, setCapturePending] = useState(Boolean(captureRouteRequest || acpCaptureRoute))
  const routeTargetError = acpCaptureTarget.requested
    ? !acpCaptureRoute
    : Boolean(reviewRouteTarget.error)
  const externalReview = !fixtureMode
  const workingCopy = reviewRequestBase?.source === 'working-copy'
  const gitRange = reviewRequestBase?.source === 'git-range'
  const [catalog, setCatalog] = useState<ReviewCatalog>(() => routeTargetError ? { [INVALID_REVIEW_PATCHSET]: [] } : initialReviewCatalog(reviewRequestBase, fixtureMode))
  const [reviewLoadError, setReviewLoadError] = useState(
    acpCaptureTarget.requested
      ? acpCaptureRoute ? '' : 'ACP review target is invalid'
      : (reviewRouteTarget.error ?? ''),
  )
  const [reviewComparison, setReviewComparison] = useState<ReviewComparison | null>(null)
  const [reviewState, setReviewState] = useState<ReviewState>(() => {
    const initialCatalog = routeTargetError ? { [INVALID_REVIEW_PATCHSET]: [] } : initialReviewCatalog(reviewRequestBase, fixtureMode)
    return createPageReviewState({
      basePatchset: routeTargetError ? 'Base' : initialReviewBasePatchset(reviewRequestBase, fixtureMode),
      catalog: initialCatalog,
      comments: [],
      initialPatchset: routeTargetError ? INVALID_REVIEW_PATCHSET : initialReviewPatchset(reviewRequestBase, fixtureMode),
      initiallyExpand: !externalReview,
      reviewId: externalReview ? undefined : REVIEW_FIXTURE_ID,
    })
  })
  const [enqueueDiff] = useState(() => createReviewDiffQueue())
  const mountedRef = useRef(true)
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])
  const uncertainCommentRef = useRef<string | null>(null)
  const reviewStateRef = useRef(reviewState)
  const catalogRef = useRef(catalog)
  const reviewRequestIdentityRef = useRef(reviewRequestIdentityKey(reviewRequestBase))
  catalogRef.current = catalog
  const replaceReviewRequest = (request: ReviewDiffSnapshotRequest | null) => {
    const nextIdentity = reviewRequestIdentityKey(request)
    if (nextIdentity !== reviewRequestIdentityRef.current) {
      reviewRequestIdentityRef.current = nextIdentity
      const nextCatalog = initialReviewCatalog(request, fixtureMode)
      const nextState = createPageReviewState({
        basePatchset: initialReviewBasePatchset(request, fixtureMode),
        catalog: nextCatalog,
        comments: [],
        initialPatchset: initialReviewPatchset(request, fixtureMode),
        initiallyExpand: !externalReview,
        reviewId: undefined,
      })
      nextState.diffMode = reviewStateRef.current.diffMode
      nextState.preferences = reviewStateRef.current.preferences
      reviewStateRef.current = nextState
      catalogRef.current = nextCatalog
      setReviewState(nextState)
      setCatalog(nextCatalog)
      setReviewComparison(null)
      setReviewLoadError('')
      setReviewStatusError('')
      setReviewCommentError('')
      setCommentsLoadState('loading')
      uncertainCommentRef.current = null
      setContextLoadPaths([])
      setContextGapExpansions({})
      setReviewingPath('')
      setSelectedPath('')
      if (scrollTailRef.current) scrollTailRef.current.style.height = '0px'
      reviewScrollerRef.current = null
      collapseAnchorRef.current = null
    }
    setReviewRequestBase(request)
  }
  const [draftPreferences, setDraftPreferences] = useState<DiffPreferences>(DEFAULT_DIFF_PREFERENCES)
  const replaceReviewRequestRef = useRef(replaceReviewRequest)
  replaceReviewRequestRef.current = replaceReviewRequest
  const [showPreferences, setShowPreferences] = useState(false)
  const preferencesTriggerRef = useRef<HTMLButtonElement | null>(null)
  const preferencesCancelRef = useRef<HTMLButtonElement | null>(null)
  const preferencesDialogRef = useModalFocusScope<HTMLElement>({
    dismissOnPointerOutside: true,
    open: showPreferences,
    initialFocusRef: preferencesCancelRef,
    returnFocusRef: preferencesTriggerRef,
    onEscape: () => setShowPreferences(false),
  })
  const [commitCopied, setCommitCopied] = useState(false)
  const [reviewStatusError, setReviewStatusError] = useState('')
  const [reviewCommentError, setReviewCommentError] = useState('')
  const [loadedNotes, setLoadedNotes] = useState<ReviewNote[]>([])
  const [showInlineNotes, setShowInlineNotes] = useState(true)
  const [commentsLoadState, setCommentsLoadState] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [reviewingPath, setReviewingPath] = useState('')
  const [selectedPath, setSelectedPath] = useState('')
  const collapseAnchorRef = useRef<{ header: HTMLElement; top: number; scroller: HTMLElement } | null>(null)
  const headerPointerDownRef = useRef<{ path: string; x: number; y: number; startedOnControl: boolean } | null>(null)
  const scrollTailRef = useRef<HTMLDivElement>(null)
  const reviewScrollerRef = useRef<HTMLElement | null>(null)
  const [contextLoadPaths, setContextLoadPaths] = useState<string[]>([])
  const [contextGapExpansions, setContextGapExpansions] = useState<Record<string, ContextGapExpansion>>({})
  const [selectedCommentTarget, setSelectedCommentTarget] = useState<SelectionActionTarget | null>(null)
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null)
  const [copiedPath, setCopiedPath] = useState('')
  const selectionActionRef = useRef<HTMLButtonElement>(null)
  const selectionChangeTimerRef = useRef<number | null>(null)
  const copiedPathTimerRef = useRef<number | null>(null)
  const [comparisonSources, setComparisonSources] = useState<ReviewComparisonSources | null>(null)
  const [comparisonSourceError, setComparisonSourceError] = useState('')
  const [comparisonSourcesPending, setComparisonSourcesPending] = useState(false)
  const [comparisonSourceId, setComparisonSourceId] = useState(() => (
    embedded ? (props.initialComparisonId ?? '') : (new URLSearchParams(window.location.search).get('comparison') || '')
  ))
  // Capture freezes a comparison; it does not turn workspace edits into an Agent turn.
  // Legacy last-turn links have no evidence of an Agent origin, so use Changes.
  const [capturedSourceId, setCapturedSourceId] = useState(() => {
    if (embedded) return props.initialComparisonId ?? 'changes'
    if (acpCaptureRoute) return 'agent-changes'
    const source = new URLSearchParams(window.location.search).get('comparison')
    if (source && source !== 'last-turn') return source
    const request = reviewRouteTarget.request
    if (request?.source === 'working-copy' && request.scope === 'untracked') return 'untracked'
    if (request?.source === 'working-copy' && request.scope === 'tracked') return 'changes'
    return request?.source === 'working-copy' ? 'working-copy' : 'changes'
  })
  const externalInitialRequestKey = embedded ? reviewRequestIdentityKey(props.initialRequest ?? null) : ''
  const initialRequestPropRef = useRef(props.initialRequest ?? null)
  initialRequestPropRef.current = props.initialRequest ?? null
  const autoExpandMaxFilesRef = useRef(props.autoExpandMaxFiles ?? 0)
  autoExpandMaxFilesRef.current = props.autoExpandMaxFiles ?? 0
  const initialRequestSyncMountRef = useRef(true)
  useEffect(() => {
    if (!embedded) return
    if (initialRequestSyncMountRef.current) {
      initialRequestSyncMountRef.current = false
      return
    }
    setComparisonSourceId(props.initialComparisonId ?? '')
    replaceReviewRequestRef.current(initialRequestPropRef.current)
  }, [embedded, externalInitialRequestKey, props.initialComparisonId])
  const initialCapturedSourceId = useRef(capturedSourceId).current
  const [showComparisonSources, setShowComparisonSources] = useState(false)
  const comparisonSourceRef = useRef<HTMLDivElement>(null)
  const reviewId = externalReview ? reviewState.reviewId ?? '' : REVIEW_FIXTURE_ID
  const patchset = reviewState.patchRange.patchset
  const basePatch = reviewState.patchRange.basePatchset
  const patchsetState = reviewStateForPatchset(reviewState, patchset)
  const expandedPaths = new Set(patchsetState.expandedPaths)
  const diffMode = reviewState.diffMode
  const reviewSessionActive = Boolean(
    reviewSessionRevision
    && reviewRequestBase?.source === 'git-range'
    && reviewRequestBase.reviewId === reviewSessionRevision.reviewId
    && reviewRequestBase.head === reviewSessionRevision.head
  )
  const reviewScope = reviewSessionActive ? reviewSessionRevision?.scope : (reviewRequestBase?.source === 'working-copy' ? reviewRequestBase.scope : undefined)
  const effectiveDiffMode: DiffMode = compact || reviewScope === 'untracked' ? 'unified' : diffMode
  useEffect(() => setSelectedCommentTarget(null), [reviewId, patchset, effectiveDiffMode, compact])
  const diffPreferences = reviewState.preferences
  const fitDiffToScreen = compact || diffPreferences.fitToScreen
  const reviewDiffRequest: ReviewDiffSnapshotRequest | null = reviewRequestBase
    ? { ...reviewRequestBase, context: diffPreferences.context, ignoreWhitespace: diffPreferences.ignoreWhitespace }
    : null
  const diffGenerationRef = useRef(0)
  const reviewDiffRequestRef = useRef(reviewDiffRequest)
  reviewDiffRequestRef.current = reviewDiffRequest
  const displayedComparison: ReviewComparison | null = reviewSessionActive
    ? {
        ...(reviewComparison ?? { workingTree: true }),
        head: undefined,
        workingTree: true,
      }
    : reviewComparison
  const commentTarget = reviewState.commentDraft
  const commentDraft = reviewState.commentDraft?.body ?? ''
  const files = catalog[patchset] ?? []
  const fileSections = reviewFileListSections(files)
  const displayFiles = fileSections.displayFiles
  const fileStats = reviewFileListStats(displayFiles)
  useEffect(() => setSelectedPath(''), [patchset])
  useEffect(() => {
    setSelectedPath(current => catalog[patchset]?.some(file => file.path === current) ? current : '')
  }, [catalog, patchset])
  const measuredFiles = displayFiles.filter(file => !isReviewSpecialFilePath(file.path))
  const totalAdded = measuredFiles.reduce((total, file) => total + file.added, 0)
  const totalRemoved = measuredFiles.reduce((total, file) => total + file.removed, 0)
  const hasBinaryDelta = measuredFiles.some(file => file.binary && typeof file.sizeDelta === 'number')
  const totalBinaryDelta = measuredFiles.reduce((total, file) => total + (file.binary && typeof file.sizeDelta === 'number' ? file.sizeDelta : 0), 0)
  const applyReviewAction = (action: Parameters<typeof transitionReviewState>[1]) => {
    const transition = transitionReviewState(reviewStateRef.current, action, catalogRef.current)
    if (transition.state === reviewStateRef.current) return
    reviewStateRef.current = transition.state
    setReviewState(transition.state)
    if (transition.state.reviewId && ['start-comment', 'update-comment-draft', 'cancel-comment', 'save-comment', 'commit-comment', 'restore-comments'].includes(action.type)) {
      try {
        const key = reviewDraftKey(
          transition.state.reviewId,
          transition.state.patchRange.patchset,
          transition.state.patchRange.basePatchset,
          draftNamespace,
        )
        if (transition.state.commentDraft) window.localStorage.setItem(key, JSON.stringify(transition.state.commentDraft))
        else window.localStorage.removeItem(key)
      } catch { setReviewCommentError('Draft is kept in this page, but browser storage is unavailable. Save before closing.') }
    }
    for (const effect of transition.effects) {
      const effectRequestIdentity = reviewRequestIdentityRef.current
      if (effect.type === 'load-file-diff') {
        const generation = diffGenerationRef.current
        const request = reviewDiffRequestRef.current
        if (!request) {
          applyReviewAction(failReviewFileDiffLoad(effect, 'review file diff source is unavailable'))
          continue
        }
        enqueueDiff(() => adapterRef.current.loadFileDiff(request, effect.path)
          .then(file => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity || diffGenerationRef.current !== generation) return
            const completed = completeReviewFileDiffLoad(catalogRef.current, effect, file, { reviewId: reviewStateRef.current.reviewId })
            catalogRef.current = completed.catalog
            setCatalog(completed.catalog)
            applyReviewAction(completed.action)
          })
          .catch(error => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity || diffGenerationRef.current !== generation) return
            applyReviewAction(failReviewFileDiffLoad(effect, error))
          }), () => mountedRef.current && reviewRequestIdentityRef.current === effectRequestIdentity && diffGenerationRef.current === generation)
      }
      if (effect.type === 'save-reviewed-status') {
        const effectReviewId = effect.reviewId ?? reviewId
        const patchsetCatalogFiles = catalogRef.current[effect.patchset] ?? []
        const fileByPath = new Map(patchsetCatalogFiles.map(file => [file.path, file]))
        const fileFingerprints = reviewFileFingerprints(patchsetCatalogFiles)
        const changesWithHashes = effect.changes.map(change => {
          const matchedFile = fileByPath.get(change.path)
          const contentHash = matchedFile ? reviewFileContentFingerprint(matchedFile) : undefined
          return contentHash ? { ...change, contentHash } : change
        })
        void adapterRef.current.saveReviewedFilesStatus({
          ...effect,
          changes: changesWithHashes,
          files: fileFingerprints,
          reviewId: effectReviewId,
        })
          .then(saved => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity) return
            applyReviewAction({
              patchset: effect.patchset,
              paths: effect.changes.map(change => change.path),
              reviewedPaths: saved.reviewedPaths,
              ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
              revision: saved.revision,
              type: 'commit-reviewed-status',
            })
          })
          .catch(async error => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity) return
            const restored = error instanceof ReviewApiError && error.state
              ? error.state
              : await adapterRef.current.loadReviewedPatchsetState(effectReviewId, effect.patchset, fileFingerprints).catch(() => null)
            if (reviewRequestIdentityRef.current !== effectRequestIdentity) return
            if (!restored) {
              applyReviewAction({ patchset: effect.patchset, reviewId: effect.reviewId, type: 'invalidate-reviewed-status' })
              setReviewStatusError('Reviewed save outcome is unknown. Reload review state before continuing.')
              return
            }
            applyReviewAction({
              patchset: effect.patchset,
              reviewedPaths: restored.reviewedPaths,
              ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
              revision: restored.revision,
              type: 'restore-reviewed-status',
            })
            setReviewStatusError(error instanceof Error ? `Could not save Reviewed: ${error.message}` : 'Could not save Reviewed status')
          })
      }
      if (effect.type === 'save-comment') {
        const effectReviewId = effect.reviewId ?? reviewId
        const effectBase = reviewStateRef.current.patchRange.basePatchset
        const effectAdapterGen = adapterGenerationRef.current
        const saveCommentFn = adapterRef.current.saveComment
        if (!saveCommentFn) {
          applyReviewAction({
            comments: reviewStateRef.current.comments.filter(item => item.patchset === effect.comment.patchset && item.id !== effect.comment.id),
            id: effect.comment.id,
            patchset: effect.comment.patchset,
            pendingType: 'save',
            ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
            type: 'restore-comments',
          })
          continue
        }
        void saveCommentFn(effectReviewId, effect.comment, { base: effectBase, head: effect.comment.patchset })
          .then(saved => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity || adapterGenerationRef.current !== effectAdapterGen) return
            const authoritativeComment: ReviewComment = saved && saved.id
              ? { ...effect.comment, ...saved, patchset: effect.comment.patchset }
              : effect.comment
            applyReviewAction({
              comment: authoritativeComment,
              id: effect.comment.id,
              patchset: effect.comment.patchset,
              pendingType: 'save',
              ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
              type: 'commit-comment',
            })
            if (saved && saved.id && saved.id !== effect.comment.id) {
              const seq = ++commentLoadSeqRef.current
              void adapterRef.current.loadComments(effectReviewId, effect.comment.patchset, effectBase)
                .then(comments => {
                  if (reviewRequestIdentityRef.current !== effectRequestIdentity || adapterGenerationRef.current !== effectAdapterGen || commentLoadSeqRef.current !== seq) return
                  applyReviewAction({ comments, patchset: effect.comment.patchset, reviewId: effectReviewId, type: 'hydrate-comments' })
                })
                .catch(() => {})
            }
          })
          .catch(async error => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity || adapterGenerationRef.current !== effectAdapterGen) return
            const comments = await adapterRef.current.loadComments(effectReviewId, effect.comment.patchset, effectBase).catch(() => null)
            if (!comments) {
              if (reviewRequestIdentityRef.current === effectRequestIdentity && adapterGenerationRef.current === effectAdapterGen) {
                uncertainCommentRef.current = effect.comment.id
                setReviewCommentError('Comment save outcome is unknown. Reload review state to reconcile; your draft is retained.')
              }
              return
            }
            if (reviewRequestIdentityRef.current !== effectRequestIdentity || adapterGenerationRef.current !== effectAdapterGen) return
            applyReviewAction({
              comments,
              id: effect.comment.id,
              patchset: effect.comment.patchset,
              pendingType: 'save',
              ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
              type: 'restore-comments',
            })
            setReviewCommentError(error instanceof Error ? `Could not save comment: ${error.message}` : 'Could not save comment')
          })
      }
      if (effect.type === 'delete-comment') {
        const effectReviewId = effect.reviewId ?? reviewId
        const effectBase = reviewStateRef.current.patchRange.basePatchset
        const deleteCommentFn = adapterRef.current.deleteComment
        if (!deleteCommentFn) continue
        void deleteCommentFn(effectReviewId, effect.comment.patchset, effect.comment.id)
          .then(() => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity) return
            applyReviewAction({
              id: effect.comment.id,
              patchset: effect.comment.patchset,
              pendingType: 'delete',
              ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
              type: 'commit-comment',
            })
          })
          .catch(async error => {
            if (reviewRequestIdentityRef.current !== effectRequestIdentity) return
            const comments = await adapterRef.current.loadComments(effectReviewId, effect.comment.patchset, effectBase)
              .catch(() => [...reviewStateRef.current.comments, effect.comment])
            if (reviewRequestIdentityRef.current !== effectRequestIdentity) return
            applyReviewAction({
              comments,
              id: effect.comment.id,
              patchset: effect.comment.patchset,
              pendingType: 'delete',
              ...(effect.reviewId ? { reviewId: effect.reviewId } : {}),
              type: 'restore-comments',
            })
            setReviewCommentError(error instanceof Error ? `Could not delete comment: ${error.message}` : 'Could not delete comment')
          })
      }
    }
  }

  // applyReviewAction is a fresh closure every render; the hydration effect below
  // reads it through a ref so it does not refetch on every render.
  const applyReviewActionRef = useRef(applyReviewAction)
  applyReviewActionRef.current = applyReviewAction

  useEffect(() => {
    if (embedded) return
    document.body.classList.add('review-body')
    return () => document.body.classList.remove('review-body')
  }, [embedded])

  useInteractionLayer({
    enabled: showComparisonSources,
    elements: () => [comparisonSourceRef.current],
    onDismiss: () => setShowComparisonSources(false),
    returnFocus: () => comparisonSourceRef.current?.querySelector('button'),
  })

  useInteractionLayer({
    enabled: Boolean(selectedCommentTarget),
    elements: () => [selectionActionRef.current],
    onDismiss: () => setSelectedCommentTarget(null),
  })

  useEffect(() => {
    if (!captureRouteRequest && !acpCaptureRoute) return
    const createAcp = adapterRef.current.createAcpReviewSession
    const createSession = adapterRef.current.createReviewSession
    if ((acpCaptureRoute && !createAcp) || (!acpCaptureRoute && !createSession)) return
    let active = true
    setCapturePending(true)
    const capture = acpCaptureRoute
      ? createAcp!(acpCaptureRoute.agentId, acpCaptureRoute.itemIds)
      : (() => {
          const request = captureRouteRequest!
          const target = 'root' in request && typeof request.root === 'string'
            ? { root: request.root }
            : { agentId: request.agentId }
          const base = request.source === 'git-range' ? request.base : 'HEAD'
          const captureOptions = request.source === 'working-copy'
            ? {
                modifiedWithinDays: request.modifiedWithinDays,
                paths: request.paths,
                scope: request.scope,
              }
            : undefined
          return createSession!(target, base, captureOptions)
        })()
    void capture
      .then(revision => {
        if (!active) return
        const request = reviewRequestForSessionRevision(revision, 'final')
        if (syncUrl) {
          const params = new URLSearchParams(window.location.search)
          params.delete('agentId')
          params.delete('acpItem')
          params.set('root', revision.root)
          params.set('base', request.base)
          params.set('head', request.head)
          params.set('reviewId', revision.reviewId)
          params.set('comparison', initialCapturedSourceId)
          replaceInteractionHistoryState(null, `${window.location.pathname}?${params.toString()}`)
        }
        setSessionRevisions([revision])
        setReviewSessionRevision(revision)
        setReviewView('final')
        setComparisonSourceId(initialCapturedSourceId)
        replaceReviewRequestRef.current(request)
        setReviewLoadError('')
      })
      .catch(error => {
        if (!active) return
        setReviewLoadError(error instanceof Error ? error.message : 'review capture failed')
      })
      .finally(() => { if (active) setCapturePending(false) })
    return () => { active = false }
  }, [acpCaptureRoute, captureRouteRequest, initialCapturedSourceId, syncUrl])

  useEffect(() => {
    if (reviewRequestBase?.source !== 'git-range' || !reviewRequestBase.reviewId || !adapterRef.current.loadReviewSession) return
    let active = true
    void adapterRef.current.loadReviewSession(reviewRequestBase.reviewId)
      .then(session => {
        if (!active) return
        setSessionRevisions(session.revisions)
        const revision = session.revisions.find(item => item.head === reviewRequestBase.head) ?? session
        setReviewSessionRevision(revision)
        setComparisonSourceId(current => current || capturedSourceId)
        setReviewView(reviewRequestBase.base === revision.fixesBase && revision.fixesBase !== revision.base ? 'fixes' : 'final')
      })
      .catch(() => {
        // The diff endpoint still reports a precise session/range error if this lookup fails.
      })
    return () => { active = false }
  }, [acpCaptureRoute, captureRouteRequest, capturedSourceId, reviewRequestBase])

  useEffect(() => {
    if (!reviewRequestBase) {
      setSnapshotPending(false)
      return
    }
    let active = true
    const requestIdentity = reviewRequestIdentityKey(reviewRequestBase)
    const adapterGen = adapterGenerationRef.current
    const preferences = readStoredDiffPreferences()
    setSnapshotPending(true)
    void adapterRef.current.loadDiffSnapshot({ ...reviewRequestBase, context: preferences.context, ignoreWhitespace: preferences.ignoreWhitespace, metadataOnly: true })
      .then(review => {
        if (review.truncated) throw new Error('Review file list exceeds its limit. Narrow the comparison before reviewing.')
        const loadedComments: ReviewComment[] = []
        if (!active || reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
        if (reviewRequestBase.source === 'git-range' && !review.basePatchset) throw new Error('Review base is unavailable')
        if (reviewRequestBase.source === 'git-range' && review.basePatchset
          && (reviewRequestBase.base !== review.basePatchset || reviewRequestBase.head !== review.patchset
            || !('root' in reviewRequestBase) || reviewRequestBase.root !== review.root)) {
          // Admit no catalog or review state under symbolic refs. Every later
          // file/context request and reopening uses these exact endpoints.
          const request: ReviewDiffSnapshotRequest = {
            source: 'git-range', root: review.root, base: review.basePatchset, head: review.patchset,
            ...(reviewRequestBase.reviewId ? { reviewId: reviewRequestBase.reviewId } : {}),
            metadataOnly: true,
          }
          if (syncUrl) {
            const params = new URLSearchParams(window.location.search)
            params.delete('agentId')
            params.set('root', review.root)
            params.set('base', review.basePatchset)
            params.set('head', review.patchset)
            replaceInteractionHistoryState(null, `${window.location.pathname}?${params}`)
          }
          replaceReviewRequestRef.current(request)
          return
        }
        const nextCatalog = reviewCatalogWithUnmodifiedPaths(
          reviewCatalogFromSnapshot(review),
          review.patchset,
          loadedComments.map(comment => comment.path),
        )
        const nextState = createReviewStateFromSnapshot({
          comments: loadedComments,
          preferences,
          snapshot: review,
        })
        reviewStateRef.current = nextState
        catalogRef.current = nextCatalog
        setReviewComparison(review.comparison ?? null)
        setCatalog(nextCatalog)
        setReviewState(nextState)
        const autoExpandLimit = autoExpandMaxFilesRef.current
        if (autoExpandLimit > 0 && review.files.length > 0 && review.files.length <= autoExpandLimit) {
          applyReviewActionRef.current({
            expanded: true,
            paths: review.files.map(file => file.path),
            type: 'set-all-files-expanded',
          })
        }
        // Retrying the same range also replaces local state. Rehydrate even
        // when its review and patchset identities have not changed.
        setStateRetry(value => value + 1)
        setReviewLoadError('')
      })
      .catch(error => {
        if (!active || reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
        setReviewLoadError(error instanceof Error ? error.message : 'review diff request failed')
      })
      .finally(() => { if (active) setSnapshotPending(false) })
    return () => { active = false }
  }, [adapter, reviewRequestBase, snapshotRetry, syncUrl])

  useEffect(() => {
    return () => {
      if (selectionChangeTimerRef.current !== null) window.clearTimeout(selectionChangeTimerRef.current)
      if (copiedPathTimerRef.current !== null) window.clearTimeout(copiedPathTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!canCreateComments) {
      setSelectedCommentTarget(null)
      return
    }
    const syncSelectionFromDocument = () => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) {
        setSelectedCommentTarget(null)
        return
      }
      const anchorEl = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode.parentElement
      const diffCode = anchorEl?.closest<HTMLElement>('.review-diff-code')
      const inlineDiff = diffCode?.closest<HTMLElement>('.review-inline-diff')
      const fileRow = inlineDiff?.closest<HTMLElement>('.review-file-change[data-file-path]')
      const filePath = fileRow?.dataset.filePath
      if (!diffCode || !inlineDiff || !filePath) {
        setSelectedCommentTarget(null)
        return
      }
      if (rootRef.current && !rootRef.current.contains(fileRow)) {
        setSelectedCommentTarget(null)
        return
      }
      const file = catalogRef.current[patchset]?.find(item => item.path === filePath)
      if (!file) {
        setSelectedCommentTarget(null)
        return
      }
      const selected = commentRangeFromSelection(diffCode)
      if (!selected) {
        setSelectedCommentTarget(null)
        return
      }
      setSelectedCommentTarget(measureSelectionOverlay(
        inlineDiff,
        diffCode,
        file.path,
        reviewCommentPathForSide(file, selected.side),
        selected,
      ))
    }
    const handleSelectionChange = () => {
      if (selectionChangeTimerRef.current !== null) window.clearTimeout(selectionChangeTimerRef.current)
      selectionChangeTimerRef.current = window.setTimeout(() => {
        selectionChangeTimerRef.current = null
        syncSelectionFromDocument()
      }, 15)
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    window.addEventListener('scroll', syncSelectionFromDocument, { passive: true })
    document.body.addEventListener('scroll', syncSelectionFromDocument, { passive: true })
    window.addEventListener('resize', syncSelectionFromDocument)
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange)
      window.removeEventListener('scroll', syncSelectionFromDocument)
      document.body.removeEventListener('scroll', syncSelectionFromDocument)
      window.removeEventListener('resize', syncSelectionFromDocument)
      if (selectionChangeTimerRef.current !== null) {
        window.clearTimeout(selectionChangeTimerRef.current)
        selectionChangeTimerRef.current = null
      }
    }
  }, [canCreateComments, patchset])

  useEffect(() => {
    const patchsetCatalogFiles = catalogRef.current[patchset]
    if (!reviewId || !patchsetCatalogFiles) return
    let active = true
    const requestIdentity = reviewRequestIdentityRef.current
    const adapterGen = adapterGenerationRef.current
    const commentSeq = ++commentLoadSeqRef.current
    const fileFingerprints = reviewFileFingerprints(patchsetCatalogFiles)
    void adapterRef.current.loadReviewedPatchsetState(reviewId, patchset, fileFingerprints)
      .then(saved => {
        if (!active || reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
        setReviewStatusError('')
        applyReviewActionRef.current({
          patchset,
          reviewedPaths: saved.reviewedPaths,
          reviewId,
          revision: saved.revision,
          type: 'hydrate-reviewed-status',
        })
      })
      .catch(error => { if (active) setReviewStatusError(`Could not load Reviewed: ${error instanceof Error ? error.message : 'request failed'}`) })
    setCommentsLoadState('loading')
    setLoadedNotes([])
    if (typeof adapterRef.current.loadNotes === 'function') {
      void adapterRef.current.loadNotes(reviewId, patchset)
        .then(notes => {
          if (!active || reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen || commentLoadSeqRef.current !== commentSeq) return
          setLoadedNotes(Array.isArray(notes) ? notes : [])
        })
        .catch(() => {
          if (active) setLoadedNotes([])
        })
    }
    const uncertainCommentAtRead = uncertainCommentRef.current
    void adapterRef.current.loadComments(reviewId, patchset, basePatch)
      .then(loadedComments => {
        if (!active || reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen || commentLoadSeqRef.current !== commentSeq) return
        setReviewCommentError('')
        setCommentsLoadState('loaded')
        const nextCatalog = reviewCatalogWithUnmodifiedPaths(catalogRef.current, patchset, loadedComments.map(comment => comment.path))
        if (nextCatalog !== catalogRef.current) {
          catalogRef.current = nextCatalog
          setCatalog(nextCatalog)
        }
        const pending = reviewStateForPatchset(reviewStateRef.current, patchset).pendingComment
        if (pending && pending.id === uncertainCommentAtRead) {
          applyReviewActionRef.current({ comments: loadedComments, patchset, reviewId, id: pending.id, pendingType: pending.type, type: 'restore-comments' })
          uncertainCommentRef.current = null
        }
        else applyReviewActionRef.current({ comments: loadedComments, patchset, reviewId, type: 'hydrate-comments' })
        const pendingFocus = pendingFocusCommentRef.current
        if (pendingFocus) {
          pendingFocusCommentRef.current = null
          const targetComment = pendingFocus.commentId
            ? loadedComments.find(item => item.id === pendingFocus.commentId)
            : undefined
          const targetFilePath = targetComment?.path || pendingFocus.filePath
          if (targetFilePath) {
            const matchedFile = nextCatalog[patchset]?.find(file => file.path === targetFilePath || file.previousPath === targetFilePath)
            if (matchedFile && !reviewStateForPatchset(reviewStateRef.current, patchset).expandedPaths.includes(matchedFile.path)) {
              applyReviewActionRef.current({ path: matchedFile.path, type: 'toggle-file-expanded' })
            }
          }
          if (pendingFocus.commentId) {
            window.setTimeout(() => {
              const queryRoot = rootRef.current ?? document
              const el = Array.from(queryRoot.querySelectorAll<HTMLElement>('.review-comment-thread'))
                .find(node => node.dataset.commentId === pendingFocus.commentId)
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' })
                el.focus({ preventScroll: true })
                lastNavTargetRef.current.comment = el
              }
            }, 120)
          }
        }
        if (canCreateComments && !reviewStateRef.current.commentDraft) {
          try {
            const draftKey = reviewDraftKey(reviewId, patchset, basePatch, draftNamespace)
            const raw: unknown = JSON.parse(window.localStorage.getItem(draftKey) || 'null')
            if (raw && typeof raw === 'object') {
              const draft = raw as ReviewCommentDraft
              if (loadedComments.some(comment => comment.id === draft.id)) {
                window.localStorage.removeItem(draftKey)
              } else if (draft.patchset === patchset && typeof draft.body === 'string' && typeof draft.path === 'string') {
                applyReviewActionRef.current({ ...draft, type: 'start-comment' })
                if (reviewStateRef.current.commentDraft) {
                  // The persisted id makes a retry use the same server-side identity.
                  applyReviewActionRef.current({ body: draft.body, type: 'update-comment-draft' })
                  const file = catalogRef.current[patchset]?.find(file => file.path === draft.path || file.previousPath === draft.path)
                  if (file && !reviewStateForPatchset(reviewStateRef.current, patchset).expandedPaths.includes(file.path)) applyReviewActionRef.current({ path: file.path, type: 'toggle-file-expanded' })
                }
              }
            }
          } catch { setReviewCommentError('Could not restore the locally saved comment draft.') }
        }
      })
      .catch(error => { if (active) { setCommentsLoadState('error'); setReviewCommentError(`Could not load comments: ${error instanceof Error ? error.message : 'request failed'}`) } })
    return () => { active = false }
  }, [adapter, basePatch, canCreateComments, draftNamespace, patchset, reviewId, stateRetry])

  useEffect(() => {
    if (!CSS.highlights || typeof Highlight === 'undefined') return
    const ranges: Range[] = []
    const hoverRanges: Range[] = []
    const pushRange = (row: HTMLElement, side: CommentSide, rangeSpec: ReviewCommentRange, target: Range[]) => {
      for (const cell of row.querySelectorAll<HTMLElement>('code[data-review-line]')) {
        const line = Number(cell.dataset.reviewLine)
        if (cell.dataset.reviewSide !== side || line < rangeSpec.start_line || line > rangeSpec.end_line) continue
        const range = document.createRange()
        range.setStart(...textPosition(cell, line === rangeSpec.start_line ? rangeSpec.start_character : 0))
        range.setEnd(...textPosition(cell, line === rangeSpec.end_line ? rangeSpec.end_character : cell.textContent?.length ?? 0))
        target.push(range)
      }
    }
    const queryRoot = rootRef.current ?? document
    for (const row of queryRoot.querySelectorAll<HTMLElement>('.review-file-change[data-file-path]')) {
      const file = catalog[patchset]?.find(file => file.path === row.dataset.filePath)
      if (!file) continue
      for (const comment of reviewState.comments) {
        if (!comment.range || comment.outdated || comment.patchset !== patchset
          || comment.path !== reviewCommentPathForSide(file, comment.side)
          || (reviewSessionActive && reviewView === 'fixes' && comment.side === 'left')) continue
        pushRange(row, comment.side, comment.range, comment.id === hoveredCommentId ? hoverRanges : ranges)
      }
      if (commentTarget?.range && commentTarget.path === reviewCommentPathForSide(file, commentTarget.side)) {
        pushRange(row, commentTarget.side, commentTarget.range, ranges)
      }
    }
    const sid = surfaceIdRef.current
    reviewSurfaceHighlights.set(sid, { hover: hoverRanges, normal: ranges })
    syncSharedReviewHighlights()
    return () => {
      reviewSurfaceHighlights.delete(sid)
      syncSharedReviewHighlights()
    }
  }, [catalog, patchset, reviewState.comments, commentTarget, hoveredCommentId, patchsetState.expandedPaths, diffPreferences, effectiveDiffMode, contextGapExpansions, reviewSessionActive, reviewView])

  const expandedPathsSignature = patchsetState.expandedPaths.join('\0')
  useLayoutEffect(() => {
    const anchor = collapseAnchorRef.current
    collapseAnchorRef.current = null
    const tail = scrollTailRef.current
    const scroller = anchor?.scroller ?? reviewScrollerRef.current
    if (!tail || !scroller) return
    if (anchor && !anchor.header.isConnected) return
    // Measure after collapse, before paint. This also handles a formerly sticky
    // header returning to its ordinary position far above the viewport.
    const scrollTop = scroller.scrollTop + (anchor ? anchor.header.getBoundingClientRect().top - anchor.top : 0)
    const viewportTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop
    const contentHeight = tail.getBoundingClientRect().top - viewportTop + scroller.scrollTop
    tail.style.height = `${Math.max(0, scrollTop + scroller.clientHeight - contentHeight)}px`
    scroller.scrollTop = scrollTop
  }, [expandedPathsSignature, catalog])
  useEffect(() => {
    const updateReviewingPath = () => {
      let nextPath = ''
      const queryRoot = rootRef.current ?? document
      for (const article of queryRoot.querySelectorAll<HTMLElement>('.review-file-change.expanded[data-file-path]')) {
        const header = article.querySelector<HTMLElement>('.review-file-change-header')
        if (!header) continue
        const articleRect = article.getBoundingClientRect()
        const headerRect = header.getBoundingClientRect()
        if (headerRect.top <= 1 && articleRect.bottom > headerRect.bottom) {
          nextPath = article.dataset.filePath ?? ''
        }
      }
      setReviewingPath(current => current === nextPath ? current : nextPath)
    }
    updateReviewingPath()
    window.addEventListener('scroll', updateReviewingPath, { passive: true })
    document.body.addEventListener('scroll', updateReviewingPath, { passive: true })
    window.addEventListener('resize', updateReviewingPath)
    return () => {
      window.removeEventListener('scroll', updateReviewingPath)
      document.body.removeEventListener('scroll', updateReviewingPath)
      window.removeEventListener('resize', updateReviewingPath)
    }
  }, [expandedPathsSignature, patchset])

  const reviewMutationPending = Boolean(patchsetState.pendingReview)
  const commentMutationPending = Boolean(patchsetState.pendingComment)
  const toggleReviewed = (path: string, reviewed: boolean) => {
    applyReviewAction({
      path,
      reviewed,
      type: 'set-file-reviewed',
    })
  }

  const selectPatchset = (nextPatchset: string) => {
    if (nextPatchset === patchset || guardDraft()) return
    if (scrollTailRef.current) scrollTailRef.current.style.height = '0px'
    reviewScrollerRef.current = null
    collapseAnchorRef.current = null
    applyReviewAction({ patchset: nextPatchset, type: 'select-patchset' })
  }

  const allVisibleExpanded = displayFiles.length > 0 && displayFiles.every(file => expandedPaths.has(file.path))
  const anyFileHasComments = displayFiles.some(file => commentsForFilePaths(reviewState, reviewFileRowModel(reviewState, file).commentPaths).length > 0)
  const toggleExpanded = (path: string, control: HTMLElement | null) => {
    if (reviewStateForPatchset(reviewStateRef.current, patchset).expandedPaths.includes(path)) {
      const header = control?.closest<HTMLElement>('.review-file-change-header')
      if (header) {
        const scroller = reviewScrollContainer(header)
        if (scroller instanceof HTMLElement) {
          reviewScrollerRef.current = scroller
          collapseAnchorRef.current = { header, scroller, top: header.getBoundingClientRect().top }
        }
      }
    }
    setSelectedPath(path)
    applyReviewAction({ path, type: 'toggle-file-expanded' })
  }

  const isIntentionalHeaderPathSelection = (
    filePath: string,
    headerEl: HTMLElement | null,
    event: ReactMouseEvent,
  ): boolean => {
    const down = headerPointerDownRef.current
    headerPointerDownRef.current = null
    // Keyboard activation (Enter / Space) on a button has detail === 0 and is never a drag selection.
    if (event.detail === 0) return false
    if (down && down.path === filePath && down.startedOnControl) return true
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return false
    // Selections outside THIS file header (e.g. inside an inline note, diff code, or another file)
    // must never swallow clicks on this row.
    if (!headerEl || !selection.anchorNode || !headerEl.contains(selection.anchorNode)) return false
    // Multi-click (e.g. double-clicking a filename token) intentionally selects text inside this header.
    if (event.detail > 1) return true
    if (down && down.path === filePath) {
      const travel = Math.hypot(event.clientX - down.x, event.clientY - down.y)
      const selectedLength = selection.toString().length
      if (travel >= 12 || (travel >= 8 && selectedLength >= 2)) return true
      // Sub-threshold trackpad jitter accidentally highlighted 1 character on the filename; clear it and toggle.
      selection.removeAllRanges()
      return false
    }
    // A stale selection already sitting in this header before a fresh click should not block toggling.
    selection.removeAllRanges()
    return false
  }

  const copyFilePath = (path: string) => {
    void writeClipboardText(path).then(copied => {
      if (!copied) return
      setCopiedPath(path)
      if (copiedPathTimerRef.current !== null) window.clearTimeout(copiedPathTimerRef.current)
      copiedPathTimerRef.current = window.setTimeout(() => {
        copiedPathTimerRef.current = null
        setCopiedPath('')
      }, 1200)
    })
  }

  const openPreferences = () => {
    setDraftPreferences(diffPreferences)
    setShowPreferences(true)
  }
  const savePreferences = () => {
    const previous = diffPreferences
    const next = normalizeReviewPreferences(draftPreferences)
    const diffShapeChanged = previous.context !== next.context
      || previous.ignoreWhitespace !== next.ignoreWhitespace
    applyReviewAction({ preferences: next, type: 'set-preferences' })
    try {
      window.localStorage.setItem(DIFF_PREFERENCES_STORAGE_KEY, JSON.stringify(serializeReviewPreferences(next)))
    } catch {
      // Keep the in-memory diff settings usable when browser storage is unavailable.
    }
    setShowPreferences(false)
    if (diffShapeChanged) setContextGapExpansions({})
    if (
      !externalReview || !reviewRequestBase
      || !diffShapeChanged
    ) return
    // Invalidate every cached shape, including collapsed files. The same loader
    // owns reloads, failures and retries; superseded results cannot reenter it.
    diffGenerationRef.current += 1
    reviewDiffRequestRef.current = { ...reviewRequestBase, context: next.context, ignoreWhitespace: next.ignoreWhitespace }
    setContextLoadPaths([])
    const nextCatalog = { ...catalogRef.current, [patchset]: files.map(file =>
      file.kind === 'unmodified' || file.binary || file.diffTooExpensive ? file
        : { ...file, diffLoaded: false, diff: { ...file.diff, hunks: [] } }) }
    catalogRef.current = nextCatalog
    setCatalog(nextCatalog)
    applyReviewAction({ type: 'invalidate-file-diffs' })
  }

  const copyCommit = () => {
    void writeClipboardText('34a15ae').then(copied => {
      if (!copied) return
      setCommitCopied(true)
      window.setTimeout(() => setCommitCopied(false), 1200)
    })
  }
  const expandRemoteContext = (path: string, context: number) => {
    const request = reviewDiffRequestRef.current
    if (!request || contextLoadPaths.includes(path)) return
    const requestIdentity = reviewRequestIdentityRef.current
    const generation = diffGenerationRef.current
    const targetPatchset = patchset
    setContextLoadPaths(current => [...current, path])
    void adapterRef.current.loadFileDiff({ ...request, context }, path)
      .then(file => {
        if (reviewRequestIdentityRef.current !== requestIdentity || diffGenerationRef.current !== generation) return
        const nextCatalog = reviewCatalogWithFile(catalogRef.current, targetPatchset, file)
        catalogRef.current = nextCatalog
        setCatalog(nextCatalog)
      })
      .catch(error => {
        if (reviewRequestIdentityRef.current !== requestIdentity || diffGenerationRef.current !== generation) return
        setReviewLoadError(error instanceof Error ? error.message : 'review context request failed')
      })
      .finally(() => {
        if (reviewRequestIdentityRef.current !== requestIdentity || diffGenerationRef.current !== generation) return
        setContextLoadPaths(current => current.filter(item => item !== path))
      })
  }
  const expandFileContext = (file: ReviewFile, gap: ContextGapDescriptor, direction: ContextGapDirection, range: ReviewContextRange) => {
    const request = reviewDiffRequestRef.current
    if (gap.expansion.pending || range.lines < 1) return
    const requestIdentity = reviewRequestIdentityRef.current
    const generation = diffGenerationRef.current
    const commitRows = (rows: ReviewDiffRow[]) => {
      if (reviewRequestIdentityRef.current !== requestIdentity || diffGenerationRef.current !== generation) return
      setContextGapExpansions(current => {
        const previous = current[gap.key] ?? emptyContextGapExpansion()
        return {
          ...current,
          [gap.key]: direction === 'below'
            ? { ...previous, belowRows: [...rows, ...previous.belowRows], error: undefined, pending: undefined }
            : { ...previous, aboveRows: [...previous.aboveRows, ...rows], error: undefined, pending: undefined },
        }
      })
    }
    const failRows = (error: unknown) => {
      if (reviewRequestIdentityRef.current !== requestIdentity || diffGenerationRef.current !== generation) return
      const message = error instanceof Error ? error.message : 'review context request failed'
      setContextGapExpansions(current => {
        const previous = current[gap.key] ?? emptyContextGapExpansion()
        return { ...current, [gap.key]: { ...previous, error: message, pending: undefined } }
      })
    }
    setContextGapExpansions(current => {
      const previous = current[gap.key] ?? emptyContextGapExpansion()
      return {
        ...current,
        [gap.key]: { ...previous, error: undefined, pending: direction },
      }
    })
    if (!request) {
      const rows = gap.availableRows.filter(row => {
        const oldLine = row.left?.line
        const newLine = row.right?.line
        return oldLine !== undefined && newLine !== undefined
          && oldLine >= range.oldStart && oldLine < range.oldStart + range.lines
          && newLine >= range.newStart && newLine < range.newStart + range.lines
      })
      if (rows.length === range.lines) commitRows(rows)
      else failRows(new Error('review context is unavailable'))
      return
    }
    void adapterRef.current.loadFileContext(request, file.path, range)
      .then(result => commitRows(result.rows))
      .catch(failRows)
  }
  const startComment = (path: string, line: number, side: CommentSide, range?: ReviewCommentRange) => {
    if (!canCreateComments || guardDraft()) return
    if (reviewSessionActive && reviewView === 'fixes' && side === 'left') {
      setReviewCommentError('Switch to Final change to comment on the original base. In this view, comment on the current revision on the right.')
      return
    }
    setSelectedCommentTarget(null)
    setReviewCommentError('')
    applyReviewAction({ line, path, range, side, type: 'start-comment' })
  }
  const guardDraft = () => {
    if (!reviewStateRef.current.commentDraft?.body.trim() && !reviewStateForPatchset(reviewStateRef.current, reviewStateRef.current.patchRange.patchset).pendingComment) return false
    setReviewCommentError('Save or discard the current comment before changing its location or comparison.')
    document.querySelector<HTMLTextAreaElement>('.review-comment-editor textarea')?.focus()
    return true
  }
  const saveComment = () => {
    if (!canCreateComments || !commentTarget || !commentDraft.trim()) return
    applyReviewAction({
      id: commentTarget.id ?? (typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `comment-${Date.now()}-${Math.random().toString(36).slice(2)}`),
      type: 'save-comment',
    })
  }
  const reloadAuthoritativeComments = (targetPatchset: string) => {
    if (!reviewId) return Promise.resolve()
    const requestIdentity = reviewRequestIdentityRef.current
    const adapterGen = adapterGenerationRef.current
    const currentBase = reviewStateRef.current.patchRange.basePatchset
    const seq = ++commentLoadSeqRef.current
    return adapterRef.current.loadComments(reviewId, targetPatchset, currentBase)
      .then(comments => {
        if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen || commentLoadSeqRef.current !== seq) return
        setReviewCommentError('')
        applyReviewAction({ comments, patchset: targetPatchset, reviewId, type: 'hydrate-comments' })
      })
  }
  const changeCommentStatus = (comment: ReviewComment, status: 'open' | 'resolved') => {
    if (readOnlyComments || !reviewId || !adapterRef.current.updateCommentStatus) return
    const requestIdentity = reviewRequestIdentityRef.current
    const adapterGen = adapterGenerationRef.current
    void adapterRef.current.updateCommentStatus(reviewId, comment.patchset, comment.id, status)
      .then(() => {
        if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
        applyReviewAction({ id: comment.id, patchset: comment.patchset, reviewId, status, type: 'set-comment-status' })
        void reloadAuthoritativeComments(comment.patchset).catch(error => {
          if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
          setReviewCommentError(`Status updated, but refresh failed: ${error instanceof Error ? error.message : 'reload required'}`)
        })
      })
      .catch(error => {
        if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
        setReviewCommentError(error instanceof Error ? error.message : 'review comment status failed')
      })
  }
  const replyToThread = async (parentComment: ReviewComment, body: string) => {
    if (readOnlyComments || !reviewId || !adapterRef.current.replyToComment) return
    const requestIdentity = reviewRequestIdentityRef.current
    const adapterGen = adapterGenerationRef.current
    const created = await adapterRef.current.replyToComment(reviewId, parentComment, body)
    if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
    if (created && created.id) {
      applyReviewAction({
        comment: {
          ...created,
          line: created.line || parentComment.line,
          parentId: created.parentId || parentComment.id,
          patchset: parentComment.patchset,
          path: created.path || parentComment.path,
          side: created.side || parentComment.side,
        },
        patchset: parentComment.patchset,
        reviewId,
        type: 'append-comment',
      })
    }
    void reloadAuthoritativeComments(parentComment.patchset).catch(error => {
      if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
      setReviewCommentError(`Reply saved, but refresh failed: ${error instanceof Error ? error.message : 'reload required'}`)
    })
  }
  const triageAiThread = async (comment: ReviewComment, action: 'adopt' | 'ignore' | 'reject') => {
    if (readOnlyComments || !reviewId || !adapterRef.current.triageAiComment) return
    const requestIdentity = reviewRequestIdentityRef.current
    const adapterGen = adapterGenerationRef.current
    await adapterRef.current.triageAiComment(reviewId, comment, action)
    if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
    applyReviewAction({ id: comment.id, patchset: comment.patchset, reviewId, status: 'resolved', type: 'set-comment-status' })
    void reloadAuthoritativeComments(comment.patchset).catch(error => {
      if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
      setReviewCommentError(`AI action saved, but refresh failed: ${error instanceof Error ? error.message : 'reload required'}`)
    })
  }
  const deleteReplyComment = (reply: ReviewComment) => {
    if (readOnlyComments || !reviewId || !adapterRef.current.deleteComment) return
    const requestIdentity = reviewRequestIdentityRef.current
    const adapterGen = adapterGenerationRef.current
    void adapterRef.current.deleteComment(reviewId, reply.patchset, reply.id)
      .then(() => reloadAuthoritativeComments(reply.patchset))
      .catch(error => {
        if (reviewRequestIdentityRef.current !== requestIdentity || adapterGenerationRef.current !== adapterGen) return
        setReviewCommentError(error instanceof Error ? error.message : 'Could not delete reply')
      })
  }
  const setSessionRequest = (revision: ReviewSessionRevision, view: 'final' | 'fixes', sourceId = capturedSourceId) => {
    if (guardDraft()) return
    const request = reviewRequestForSessionRevision(revision, view)
    if (syncUrl) {
      const params = new URLSearchParams(window.location.search)
      for (const key of ['agentId', 'acpItem', 'scope', 'path', 'modifiedWithinDays']) params.delete(key)
      params.set('root', revision.root)
      params.set('base', request.base)
      params.set('head', request.head)
      params.set('reviewId', revision.reviewId)
      params.set('comparison', sourceId)
      replaceInteractionHistoryState(null, `${window.location.pathname}?${params.toString()}`)
    }
    setSessionRevisions(current => [...current.filter(item => item.reviewId === revision.reviewId && item.head !== revision.head), revision].sort((a, b) => a.number - b.number))
    setReviewSessionRevision(revision)
    setReviewView(view)
    setCapturedSourceId(sourceId)
    setComparisonSourceId(sourceId)
    setShowComparisonSources(false)
    replaceReviewRequest(request)
  }
  const reviewWorkspaceTarget = (() => {
    if (reviewRequestBase && 'root' in reviewRequestBase && reviewRequestBase.root) return { root: reviewRequestBase.root }
    if (reviewRequestBase && 'agentId' in reviewRequestBase && reviewRequestBase.agentId) return { agentId: reviewRequestBase.agentId }
    if (reviewSessionRevision) return { root: reviewSessionRevision.root }
    if (comparisonSources) return { root: comparisonSources.root }
    return null
  })()
  const openComparisonSources = () => {
    const nextOpen = !showComparisonSources
    setShowComparisonSources(nextOpen)
    if (!nextOpen || hasComparisonPresets || comparisonSourcesPending || !reviewWorkspaceTarget || !adapterRef.current.loadComparisonSources) return
    setComparisonSources(null)
    setComparisonSourcesPending(true)
    setComparisonSourceError('')
    void adapterRef.current.loadComparisonSources(reviewWorkspaceTarget)
      .then(setComparisonSources)
      .catch(error => setComparisonSourceError(error instanceof Error ? error.message : 'Comparison sources could not be loaded'))
      .finally(() => setComparisonSourcesPending(false))
  }
  const selectComparisonPreset = (preset: ReviewComparisonPreset) => {
    if (!endpointRequest || guardDraft()) return
    const request: ReviewDiffSnapshotRequest = {
      base: preset.base,
      head: preset.head,
      metadataOnly: true,
      ...(endpointRequest.reviewId ? { reviewId: endpointRequest.reviewId } : {}),
      root: endpointRequest.root,
      source: 'git-range',
    }
    const baseOpts = props.endpointOptions?.base ?? []
    const headOpts = props.endpointOptions?.head ?? []
    const matchedBase = baseOpts.find(opt => opt.revision === preset.base)
    const matchedHead = headOpts.find(opt => opt.revision === preset.head)
    setSelectedEndpointIds({ base: matchedBase?.id ?? '', head: matchedHead?.id ?? '' })
    setBaseFollowsSemanticBase(Boolean(matchedBase?.isBase))
    setComparisonSourceId(preset.id)
    setShowComparisonSources(false)
    setReviewView('final')
    replaceReviewRequest(request)
    props.onComparisonChange?.({ base: preset.base, head: preset.head, presetId: preset.id })
  }
  const selectComparisonSource = (source: ReviewComparisonSource, root = comparisonSources?.root) => {
    if (!root || source.available === false || !source.base || !source.head || capturePending || guardDraft()) return
    if (source.head === 'now') {
      if (!adapterRef.current.createReviewSession) return
      setCapturePending(true)
      setReviewLoadError('')
      setShowComparisonSources(false)
      void adapterRef.current.createReviewSession({ root }, source.base)
        .then(revision => { setSessionRevisions([revision]); setSessionRequest(revision, 'final', source.id) })
        .catch(error => setReviewLoadError(error instanceof Error ? error.message : 'review capture failed'))
        .finally(() => setCapturePending(false))
      return
    }
    const request: ReviewDiffSnapshotRequest = {
      base: source.base,
      head: source.head,
      metadataOnly: true,
      ...(embedded && reviewRequestBase?.source === 'git-range' && reviewRequestBase.reviewId ? { reviewId: reviewRequestBase.reviewId } : {}),
      root,
      source: 'git-range',
    }
    if (syncUrl) {
      const params = new URLSearchParams(window.location.search)
      params.delete('agentId')
      params.delete('reviewId')
      params.delete('path')
      params.delete('scope')
      params.delete('modifiedWithinDays')
      params.set('root', root)
      params.set('base', source.base)
      params.set('head', source.head)
      params.set('comparison', source.id)
      replaceInteractionHistoryState(null, `${window.location.pathname}?${params.toString()}`)
    }
    setComparisonSourceId(source.id)
    setShowComparisonSources(false)
    setReviewView('final')
    replaceReviewRequest(request)
    props.onComparisonChange?.({ base: source.base, head: source.head, presetId: source.id })
  }
  const endpointRequest = reviewRequestBase?.source === 'git-range' && reviewRequestBase.root
    ? { ...reviewRequestBase, root: reviewRequestBase.root }
    : null
  const hasEndpointOptions = Boolean(props.endpointOptions?.base?.length || props.endpointOptions?.head?.length)
  const [selectedEndpointIds, setSelectedEndpointIds] = useState<{ base: string; head: string }>({ base: '', head: '' })
  const [baseFollowsSemanticBase, setBaseFollowsSemanticBase] = useState<boolean>(() => {
    const baseOpts = props.endpointOptions?.base ?? []
    const defaultBase = baseOpts.find(opt => opt.isBase)
    const initBase = reviewRequestBase?.source === 'git-range' ? reviewRequestBase.base : ''
    return Boolean(defaultBase && initBase && initBase === defaultBase.revision)
  })
  const resolvedSelectedOptionId = (side: 'base' | 'head') => {
    const options = props.endpointOptions?.[side] ?? []
    if (!options.length || !endpointRequest) return ''
    const rev = endpointRequest[side]
    const explicitId = selectedEndpointIds[side]
    if (explicitId) {
      const explicitOpt = options.find(opt => opt.id === explicitId)
      if (explicitOpt && (explicitOpt.revision === rev || (side === 'base' && explicitOpt.isBase && baseFollowsSemanticBase))) {
        return explicitOpt.id
      }
    }
    if (side === 'base' && baseFollowsSemanticBase) {
      const baseOpt = options.find(opt => opt.isBase)
      if (baseOpt) return baseOpt.id
    }
    return options.find(opt => opt.revision === rev)?.id ?? ''
  }
  const endpointLabel = (side: 'base' | 'head', compact = false) => {
    const revision = endpointRequest?.[side] ?? ''
    const options = props.endpointOptions?.[side] ?? []
    const selectedId = resolvedSelectedOptionId(side)
    const customOption = (selectedId ? options.find(option => option.id === selectedId) : undefined)
      ?? options.find(option => option.revision === revision)
    if (customOption) return compact ? (customOption.shortLabel || customOption.label) : customOption.label
    if (side === 'base' && hasEndpointOptions) {
      const headOptId = resolvedSelectedOptionId('head')
      const headChoice = (headOptId ? props.endpointOptions?.head?.find(o => o.id === headOptId) : undefined)
        ?? props.endpointOptions?.head?.find(option => option.revision === endpointRequest?.head)
      if (headChoice?.baseRevision && headChoice.baseRevision === revision) {
        const baseChoice = props.endpointOptions?.base?.find(option => option.isBase)
        return compact ? (baseChoice?.shortLabel || 'Base') : (baseChoice?.label || `Base · ${revision.slice(0, 8)}`)
      }
    }
    if (side === 'head' && reviewSessionActive && reviewSessionRevision) {
      const source = capturedSourceId === 'agent-changes' ? 'Agent changes' : 'working tree'
      return `Captured ${source} · Revision ${reviewSessionRevision.number} · ${revision.slice(0, 12)}`
    }
    const commit = reviewComparison?.[side]
    if (commit?.id === revision) return `${revision.slice(0, 12)} · ${commit.message.split('\n')[0]}`
    if ((side === 'head' && comparisonSourceId === 'staged') || (side === 'base' && comparisonSourceId === 'unstaged')) {
      return `Index snapshot · ${revision.slice(0, 12)}`
    }
    return compact ? revision.slice(0, 8) : `Revision · ${revision.slice(0, 12)}`
  }
  const selectEndpoint = (side: 'base' | 'head', revision: string, choice?: ReviewEndpointChoice) => {
    if (!endpointRequest) return
    if (!hasEndpointOptions) {
      // Standalone Farming pickers allow comparing identical revisions (e.g. A..A) without swapping the opposite side.
      if (revision === endpointRequest[side]) return
      selectComparisonSource({
        base: side === 'base' ? revision : endpointRequest.base,
        head: side === 'head' ? revision : endpointRequest.head,
        id: 'custom-range',
        label: 'Custom comparison',
      }, endpointRequest.root)
      return
    }
    const baseOptions = props.endpointOptions?.base ?? []
    const headOptions = props.endpointOptions?.head ?? []
    const defaultBaseOption = baseOptions.find(option => option.isBase) ?? baseOptions[0]
    const currentHeadId = resolvedSelectedOptionId('head')
    const currentBaseId = resolvedSelectedOptionId('base')
    const currentHeadOption = (currentHeadId ? headOptions.find(o => o.id === currentHeadId) : undefined)
      ?? headOptions.find(option => option.revision === endpointRequest.head)
    let nextBase = side === 'base' ? revision : endpointRequest.base
    let nextHead = side === 'head' ? revision : endpointRequest.head
    let nextBaseId = side === 'base' ? (choice?.id ?? baseOptions.find(o => o.revision === revision)?.id ?? '') : currentBaseId
    let nextHeadId = side === 'head' ? (choice?.id ?? headOptions.find(o => o.revision === revision)?.id ?? '') : currentHeadId
    let nextFollowsBase = baseFollowsSemanticBase

    if (side === 'head') {
      const nextHeadOption = choice ?? headOptions.find(option => option.revision === revision)
      if (choice && choice.id === currentHeadId && revision === endpointRequest.head) return
      const isDistinctCommitChoice = Boolean(choice && choice.group === 'Commits')
      if ((baseFollowsSemanticBase || isDistinctCommitChoice) && nextHeadOption?.baseRevision) {
        nextBase = nextHeadOption.baseRevision
        if (isDistinctCommitChoice) {
          nextFollowsBase = false
          nextBaseId = baseOptions.find(o => o.revision === nextBase && !o.isBase)?.id
            ?? baseOptions.find(o => o.revision === nextBase)?.id
            ?? ''
        } else {
          nextFollowsBase = true
          nextBaseId = defaultBaseOption?.id ?? ''
        }
      }
      if (nextBase === nextHead) {
        if (nextHeadOption?.baseRevision && nextHeadOption.baseRevision !== nextHead) {
          nextBase = nextHeadOption.baseRevision
          nextFollowsBase = !isDistinctCommitChoice
          nextBaseId = isDistinctCommitChoice
            ? (baseOptions.find(o => o.revision === nextBase)?.id ?? '')
            : (defaultBaseOption?.id ?? '')
        } else if (defaultBaseOption && defaultBaseOption.revision !== nextHead) {
          nextBase = defaultBaseOption.revision
          nextFollowsBase = true
          nextBaseId = defaultBaseOption.id
        } else if (endpointRequest.head !== nextHead) {
          nextBase = endpointRequest.head
          nextFollowsBase = false
          nextBaseId = baseOptions.find(o => o.revision === nextBase)?.id ?? ''
        }
      }
    } else {
      const pickedOption = choice ?? baseOptions.find(option => option.revision === revision)
      if (choice && choice.id === currentBaseId && revision === endpointRequest.base) return
      if (pickedOption?.isBase) {
        nextFollowsBase = true
        nextBaseId = pickedOption.id
        if (currentHeadOption?.baseRevision) nextBase = currentHeadOption.baseRevision
      } else {
        nextFollowsBase = false
      }
      if (nextBase === nextHead) {
        const alternateHead = headOptions.find(option => option.revision !== nextBase)
        if (alternateHead) {
          nextHead = alternateHead.revision
          nextHeadId = alternateHead.id
        } else if (endpointRequest.base !== nextBase) {
          nextHead = endpointRequest.base
          nextHeadId = headOptions.find(o => o.revision === nextHead)?.id ?? ''
        }
      }
    }

    setSelectedEndpointIds({ base: nextBaseId, head: nextHeadId })
    setBaseFollowsSemanticBase(nextFollowsBase)
    if (nextBase === endpointRequest.base && nextHead === endpointRequest.head) return
    const matchedPreset = props.comparisonPresets?.find(p => p.base === nextBase && p.head === nextHead)
    selectComparisonSource({
      base: nextBase,
      head: nextHead,
      id: matchedPreset?.id ?? 'custom-range',
      label: matchedPreset?.label ?? 'Custom comparison',
    }, endpointRequest.root)
  }
  const refreshCapturedReview = () => {
    if (!reviewSessionRevision || capturePending || guardDraft() || !adapterRef.current.refreshReviewSession) return
    setCapturePending(true)
    void adapterRef.current.refreshReviewSession(reviewSessionRevision.reviewId)
      .then(revision => {
        setSessionRequest(revision, revision.number > 1 ? 'fixes' : 'final')
        setReviewLoadError('')
      })
      .catch(error => setReviewLoadError(error instanceof Error ? error.message : 'review refresh failed'))
      .finally(() => setCapturePending(false))
  }
  const selectReviewView = (view: 'final' | 'fixes') => {
    if (!reviewSessionRevision || view === reviewView) return
    setSessionRequest(reviewSessionRevision, view)
  }
  const navigationPath = selectedPath || reviewingPath || displayFiles[0]?.path || ''
  const previousFile = reviewAdjacentFilePath(files, navigationPath, 'previous')
  const nextFile = reviewAdjacentFilePath(files, navigationPath, 'next')
  const nextUnreviewedFile = patchsetState.reviewedLoaded && reviewAdjacentUnreviewedFilePath(reviewState, files, navigationPath)
  const navigateFile = (direction: 'next' | 'previous', unreviewed = false) => {
    const current = selectedPath || reviewingPath || document.activeElement?.closest<HTMLElement>('[data-file-path]')?.dataset.filePath || displayFiles[0]?.path
    if (!current) return
    const path = unreviewed
      ? reviewAdjacentUnreviewedFilePath(reviewStateRef.current, files, current, direction)
      : reviewAdjacentFilePath(files, current, direction)
    if (!path) return
    if (!expandedPaths.has(path)) applyReviewAction({ path, type: 'toggle-file-expanded' })
    const queryRoot = rootRef.current ?? document
    const row = Array.from(queryRoot.querySelectorAll<HTMLElement>('.review-file-change')).find(row => row.dataset.filePath === path)
    row?.scrollIntoView({ block: 'start' })
    row?.querySelector<HTMLButtonElement>('.review-file-expand')?.focus({ preventScroll: true })
    setSelectedPath(path)
  }
  const navigateContent = (kind: 'hunk' | 'comment', direction: 'next' | 'previous') => {
    const queryRoot = rootRef.current ?? document
    const selector = kind === 'hunk' ? '[data-review-hunk]' : '.review-comment-thread'
    const allElements = Array.from(queryRoot.querySelectorAll<HTMLElement>(selector))
    const visible = allElements.filter(element => {
      if (element.closest('details:not([open])')) return false
      const rect = element.getBoundingClientRect()
      return rect.height > 0 && rect.width > 0
    })
    let target: HTMLElement | undefined
    if (visible.length > 0) {
      const activeEl = document.activeElement instanceof HTMLElement
        ? document.activeElement.closest<HTMLElement>(selector)
        : null
      const anchor = (activeEl && visible.includes(activeEl))
        ? activeEl
        : (lastNavTargetRef.current[kind] && visible.includes(lastNavTargetRef.current[kind]!)
            ? lastNavTargetRef.current[kind]!
            : null)
      if (anchor) {
        const idx = visible.indexOf(anchor)
        const nextIdx = direction === 'next'
          ? (idx + 1) % visible.length
          : (idx - 1 + visible.length) % visible.length
        target = visible[nextIdx]
      } else {
        target = direction === 'next'
          ? visible.find(element => element.getBoundingClientRect().top > 72) ?? visible[0]
          : [...visible].reverse().find(element => element.getBoundingClientRect().top < -4) ?? visible[visible.length - 1]
      }
    }
    if (!target && kind === 'comment') {
      const collapsedDisclosure = queryRoot.querySelector<HTMLDetailsElement>('.review-outdated-disclosure.unresolved:not([open]), .review-outdated-disclosure:not([open])')
      if (collapsedDisclosure) {
        collapsedDisclosure.open = true
        target = collapsedDisclosure.querySelector<HTMLElement>('.review-comment-thread') ?? collapsedDisclosure
      }
    }
    if (!target && kind === 'comment') {
      const commentedFile = displayFiles.find(file => (
        !expandedPaths.has(file.path)
        && commentsForFilePaths(reviewStateRef.current, reviewFileRowModel(reviewStateRef.current, file).commentPaths).length > 0
      ))
      if (commentedFile) {
        applyReviewAction({ path: commentedFile.path, type: 'toggle-file-expanded' })
        const row = Array.from(queryRoot.querySelectorAll<HTMLElement>('.review-file-change'))
          .find(item => item.dataset.filePath === commentedFile.path)
        row?.scrollIntoView({ block: 'start' })
      }
      return
    }
    if (target) {
      lastNavTargetRef.current[kind] = target
      target.scrollIntoView({ block: 'center', inline: 'nearest' })
      target.focus({ preventScroll: true })
    }
  }
  const workingCopyScope = reviewScope
  const filesLabel = workingCopyScope === 'tracked' ? 'Changes' : workingCopyScope === 'untracked' ? 'Untracked' : 'Files'
  const selectedPreset = hasComparisonPresets
    ? props.comparisonPresets?.find(preset => (
        preset.id === comparisonSourceId
        || (endpointRequest && preset.base === endpointRequest.base && preset.head === endpointRequest.head)
      )) ?? null
    : null
  const selectedComparisonSource = comparisonSources
    ? [comparisonSources.unstaged, comparisonSources.staged, ...comparisonSources.commits, ...comparisonSources.branches]
      .find(source => source.id === comparisonSourceId)
    : null
  const comparisonSourceLabel = selectedPreset
    ? selectedPreset.label
    : hasComparisonPresets
      ? (props.initialComparisonLabel ?? 'Custom range')
      : reviewSessionActive
        ? comparisonLabel(capturedSourceId)
        : selectedComparisonSource?.id.startsWith('commit:')
          ? `Commit · ${selectedComparisonSource.label}`
          : selectedComparisonSource?.id.startsWith('branch:')
            ? `Branch · ${selectedComparisonSource.label}`
            : selectedComparisonSource?.label
              ?? (comparisonSourceId ? comparisonLabel(comparisonSourceId) : workingCopy ? 'Working copy' : gitRange ? 'Changes' : filesLabel)
  const comparisonMessageTitle = comparisonSourceId === 'staged'
    ? 'Staged changes'
    : displayedComparison?.workingTree
      ? 'Workspace changes'
      : displayedComparison?.head?.message.split('\n')[0] || 'Commit details'
  const comparisonMessageLabel = displayedComparison?.head
    ? 'Commit message'
    : comparisonSourceId === 'staged'
      ? 'Index summary'
      : 'Change summary'
  const comparisonMessageFallback = comparisonSourceId === 'staged'
    ? 'Staged changes are stored in the Git index and do not have a commit author or commit message yet.'
    : 'Uncommitted workspace changes do not have a commit author or commit message yet.'
  const emptyReviewMessage = snapshotPending ? 'Loading review…' : capturePending
    ? 'Capturing an immutable workspace revision…'
    : !reviewRequestBase
      ? (props.emptyMessage ?? 'Open a real review with: farming review <git-dir> <base> <head|now>')
      : workingCopy
        ? workingCopyScope === 'tracked'
          ? 'No tracked changes in this workspace.'
          : workingCopyScope === 'untracked'
            ? `No untracked files modified in the last ${reviewRequestBase.modifiedWithinDays ?? 3} days.`
            : 'No uncommitted files in this workspace.'
        : 'No changed files in this range.'
  const reviewLoadLabel = routeTargetError ? 'Could not load review target' : gitRange ? 'Could not load git range' : 'Could not load working copy'
  const allCommentThreads = groupCommentThreads(reviewState.comments)
  const totalOpenThreadCount = allCommentThreads.filter(thread => !thread.root.status || thread.root.status === 'open').length
  const openOutdatedThreadCount = allCommentThreads.filter(thread => thread.root.outdated && (!thread.root.status || thread.root.status === 'open')).length
  const resolvedThreadCount = allCommentThreads.filter(thread => thread.root.status === 'resolved').length
  const inactiveThreadCount = openOutdatedThreadCount + resolvedThreadCount
  const hideInactiveThreads = collapseInactiveComments && !showInactiveComments
  const jumpToSourcePatchset = props.endpointOptions && endpointRequest
    ? (sha: string, target?: { commentId?: string; filePath?: string }) => {
        if (target) pendingFocusCommentRef.current = target
        selectEndpoint('base', sha)
      }
    : undefined

  const effectiveNotesByFile = useMemo(() => {
    const grouped: Record<string, ReviewInlineAnnotation[]> = {}
    if (props.annotationsByFile) {
      for (const [fpath, list] of Object.entries(props.annotationsByFile)) {
        if (Array.isArray(list) && list.length > 0) grouped[fpath] = [...list]
      }
    }
    for (const note of loadedNotes) {
      const item: ReviewInlineAnnotation = {
        comment: note.body,
        line: note.line,
        placement: note.placement,
        side: note.side,
      }
      if (!grouped[note.path]) grouped[note.path] = [item]
      else grouped[note.path]!.push(item)
    }
    return grouped
  }, [props.annotationsByFile, loadedNotes])
  const noteMetaByFile = useMemo(() => {
    const meta: Record<string, { count: number; sources: string[]; summary: string }> = {}
    for (const note of loadedNotes) {
      const cur = meta[note.path] ?? { count: 0, sources: [], summary: '' }
      cur.count += 1
      if (note.source && !cur.sources.includes(note.source)) cur.sources.push(note.source)
      if (!cur.summary && note.summary) cur.summary = note.summary
      meta[note.path] = cur
    }
    return meta
  }, [loadedNotes])
  const totalLoadedNoteCount = loadedNotes.length

  const contextGapSliceCacheRef = useRef<Record<string, Record<string, ContextGapExpansion>>>({})
  const contextGapExpansionsByFile = useMemo(() => {
    const prefix = `${reviewId}:${patchset}:`
    const grouped: Record<string, Record<string, ContextGapExpansion>> = {}
    for (const [key, value] of Object.entries(contextGapExpansions)) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      const suffixStart = rest.search(/:\d+:\d+>/)
      if (suffixStart <= 0) continue
      const filePath = rest.slice(0, suffixStart)
      if (!grouped[filePath]) grouped[filePath] = {}
      grouped[filePath]![key] = value
    }
    const previous = contextGapSliceCacheRef.current
    const stabilized: Record<string, Record<string, ContextGapExpansion>> = {}
    for (const [filePath, nextSlice] of Object.entries(grouped)) {
      const prevSlice = previous[filePath]
      if (prevSlice) {
        const nextKeys = Object.keys(nextSlice)
        const prevKeys = Object.keys(prevSlice)
        if (nextKeys.length === prevKeys.length && nextKeys.every(k => prevSlice[k] === nextSlice[k])) {
          stabilized[filePath] = prevSlice
          continue
        }
      }
      stabilized[filePath] = nextSlice
    }
    contextGapSliceCacheRef.current = stabilized
    return stabilized
  }, [contextGapExpansions, reviewId, patchset])

  const patchsetCommentsByPath = useMemo(() => {
    const byPath = new Map<string, ReviewComment[]>()
    for (const comment of reviewState.comments) {
      if (comment.patchset !== patchset) continue
      const list = byPath.get(comment.path)
      if (list) list.push(comment)
      else byPath.set(comment.path, [comment])
    }
    return byPath
  }, [reviewState.comments, patchset])
  const fileThreadsCacheRef = useRef<{
    source: Map<string, ReviewComment[]>
    entries: Map<string, { comments: ReviewComment[]; threads: GroupedCommentThread[] }>
  }>({ source: patchsetCommentsByPath, entries: new Map() })
  if (fileThreadsCacheRef.current.source !== patchsetCommentsByPath) {
    fileThreadsCacheRef.current = { source: patchsetCommentsByPath, entries: new Map() }
  }
  const getFileCommentsAndThreads = (commentPaths: readonly string[]) => {
    const cacheKey = commentPaths.join('\0')
    const cached = fileThreadsCacheRef.current.entries.get(cacheKey)
    if (cached) return cached
    let comments: ReviewComment[] = []
    for (const commentPath of commentPaths) {
      const matched = patchsetCommentsByPath.get(commentPath)
      if (!matched?.length) continue
      comments = comments.length === 0 ? matched : [...comments, ...matched]
    }
    const entry = comments.length === 0
      ? { comments, threads: EMPTY_COMMENT_THREADS }
      : { comments, threads: groupCommentThreads(comments) }
    fileThreadsCacheRef.current.entries.set(cacheKey, entry)
    return entry
  }

  const renderThreadCard = (thread: GroupedCommentThread, { collapsed = false, showDiffContext = false }: { collapsed?: boolean; showDiffContext?: boolean } = {}) => (
    <CommentThread
      collapsed={collapsed}
      comment={thread.root}
      disabled={commentMutationPending}
      key={thread.root.id}
      readOnly={readOnlyComments}
      replies={thread.replies}
      showDiffContext={showDiffContext}
      onAiAction={adapter.triageAiComment ? action => triageAiThread(thread.root, action) : undefined}
      onDelete={adapter.deleteComment ? () => applyReviewAction({ id: thread.root.id, type: 'delete-comment' }) : undefined}
      onDeleteReply={adapter.deleteComment ? reply => deleteReplyComment(reply) : undefined}
      onHoverChange={hovering => setHoveredCommentId(hovering ? thread.root.id : current => current === thread.root.id ? null : current)}
      onJumpToSourcePatchset={jumpToSourcePatchset}
      onReply={adapter.replyToComment ? body => replyToThread(thread.root, body) : undefined}
      onStatusChange={adapter.updateCommentStatus ? status => changeCommentStatus(thread.root, status) : undefined}
    />
  )
  const syncSelectionOverlayForFile = (file: ReviewFile, diffCode: HTMLElement) => {
    if (!canCreateComments) return
    const inlineDiff = diffCode.closest<HTMLElement>('.review-inline-diff')
    if (!inlineDiff) return
    const selected = commentRangeFromSelection(diffCode)
    if (!selected) {
      setSelectedCommentTarget(current => current?.filePath === file.path ? null : current)
      return
    }
    setSelectedCommentTarget(measureSelectionOverlay(
      inlineDiff,
      diffCode,
      file.path,
      reviewCommentPathForSide(file, selected.side),
      selected,
    ))
  }
  const diffCodeHandlersRef = useRef({
    applyReviewAction,
    expandFileContext,
    expandRemoteContext,
    renderThreadCard,
    saveComment,
    startComment,
    syncSelectionOverlayForFile,
  })
  diffCodeHandlersRef.current = {
    applyReviewAction,
    expandFileContext,
    expandRemoteContext,
    renderThreadCard,
    saveComment,
    startComment,
    syncSelectionOverlayForFile,
  }
  const stableCancelComment = useCallback(() => {
    diffCodeHandlersRef.current.applyReviewAction({ type: 'cancel-comment' })
  }, [])
  const stableExpandContext = useCallback((file: ReviewFile, gap: ContextGapDescriptor, direction: ContextGapDirection, range: ReviewContextRange) => {
    diffCodeHandlersRef.current.expandFileContext(file, gap, direction, range)
  }, [])
  const stableExpandSkippedContext = useCallback((path: string, context: number) => {
    diffCodeHandlersRef.current.expandRemoteContext(path, context)
  }, [])
  const stableRenderThreadCard = useCallback((thread: GroupedCommentThread, options?: { collapsed?: boolean; showDiffContext?: boolean }) => (
    diffCodeHandlersRef.current.renderThreadCard(thread, options)
  ), [])
  const stableSaveComment = useCallback(() => {
    diffCodeHandlersRef.current.saveComment()
  }, [])
  const stableStartComment = useCallback((path: string, line: number, side: CommentSide, range?: ReviewCommentRange) => {
    diffCodeHandlersRef.current.startComment(path, line, side, range)
  }, [])
  const stableSyncSelectionOverlay = useCallback((file: ReviewFile, diffCode: HTMLElement) => {
    diffCodeHandlersRef.current.syncSelectionOverlayForFile(file, diffCode)
  }, [])
  const stableUpdateCommentDraft = useCallback((body: string) => {
    diffCodeHandlersRef.current.applyReviewAction({ body, type: 'update-comment-draft' })
  }, [])

  return (
    <ReviewLabelsContext.Provider value={t}>
    <main
      ref={rootRef}
      className={embedded ? 'review-root embedded farming-theme-host' : 'review-root'}
      data-appearance={embedded ? (props.appearance ?? 'light') : undefined}
      data-testid="review-page"
      onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing
        || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'))) return
      const lowerKey = event.key.toLowerCase()
      if (event.key === ']') { event.preventDefault(); navigateFile('next'); return }
      if (event.key === '[') { event.preventDefault(); navigateFile('previous'); return }
      if (lowerKey === 'n' || lowerKey === 'p') {
        event.preventDefault()
        navigateContent(event.shiftKey ? 'comment' : 'hunk', lowerKey === 'n' ? 'next' : 'previous')
        return
      }
      if (event.shiftKey && lowerKey === 'i') {
        event.preventDefault()
        applyReviewAction({ expanded: !allVisibleExpanded, paths: displayFiles.map(file => file.path), type: 'set-all-files-expanded' })
        return
      }
      if (event.shiftKey) return
      if (lowerKey === 'r') {
        const activePath = selectedPath || reviewingPath || document.activeElement?.closest<HTMLElement>('[data-file-path]')?.dataset.filePath || displayFiles[0]?.path
        const targetFile = displayFiles.find(file => file.path === activePath)
        if (!targetFile) return
        const rowModel = reviewFileRowModel(reviewStateRef.current, targetFile, { mutationPending: reviewMutationPending })
        if (!rowModel.action || rowModel.action.disabled) return
        event.preventDefault()
        toggleReviewed(targetFile.path, rowModel.action.nextReviewed)
        return
      }
      if (lowerKey === 'o'
        || (event.key === 'Enter' && !(event.target instanceof HTMLElement && event.target.closest('button, a, summary')))) {
        const activePath = selectedPath || reviewingPath || document.activeElement?.closest<HTMLElement>('[data-file-path]')?.dataset.filePath || displayFiles[0]?.path
        if (!activePath) return
        const header = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('.review-file-change') ?? [])
          .find(row => row.dataset.filePath === activePath)
          ?.querySelector<HTMLElement>('.review-file-change-header') ?? null
        event.preventDefault()
        toggleExpanded(activePath, header)
      }
    }}>
      <section className="review-files" aria-label="Changed files">
        <header className="review-files-toolbar">
          <div className="review-patch-info">
            {hasEndpointOptions && endpointRequest ? (
              <div className="review-gerrit-range" role="group" aria-label="Patch set and commit comparison">
                <ReviewEndpointPicker
                  compact
                  disabled={capturePending}
                  label={endpointLabel('base', true)}
                  loadComparisonSourcesFn={adapter.loadComparisonSources}
                  nameLabel="Base (left)"
                  options={props.endpointOptions?.base}
                  otherRevision={endpointRequest.head}
                  revision={endpointRequest.base}
                  root={endpointRequest.root}
                  selectedId={resolvedSelectedOptionId('base')}
                  side="base"
                  onSelect={(revision, choice) => selectEndpoint('base', revision, choice)}
                />
                <span className="review-gerrit-arrow" aria-hidden="true">→</span>
                <ReviewEndpointPicker
                  compact
                  disabled={capturePending}
                  label={endpointLabel('head', true)}
                  loadComparisonSourcesFn={adapter.loadComparisonSources}
                  nameLabel="Patchset (right)"
                  options={props.endpointOptions?.head}
                  otherRevision={endpointRequest.base}
                  revision={endpointRequest.head}
                  root={endpointRequest.root}
                  selectedId={resolvedSelectedOptionId('head')}
                  side="head"
                  onSelect={(revision, choice) => selectEndpoint('head', revision, choice)}
                />
              </div>
            ) : (
              <div className="review-source-control" ref={comparisonSourceRef}>
                <button type="button" className="review-source-trigger" aria-expanded={showComparisonSources} disabled={capturePending} onClick={openComparisonSources}>
                  <strong>{comparisonSourceLabel}</strong><ChevronDownGlyph />
                </button>
                {showComparisonSources ? <div className="code-menu-surface code-menu-list review-source-menu" role="menu" aria-label="Compare changes from">
                  {hasComparisonPresets ? (
                    props.comparisonPresets!.map(preset => (
                      <button
                        type="button"
                        role="menuitemradio"
                        key={preset.id}
                        title={preset.detail ? `${preset.label}\n${preset.detail}` : preset.label}
                        aria-checked={selectedPreset?.id === preset.id}
                        onClick={() => selectComparisonPreset(preset)}
                      >
                        <span>{preset.label}</span>{selectedPreset?.id === preset.id ? <CheckGlyph /> : null}
                      </button>
                    ))
                  ) : (
                    <>
                      {comparisonSourcesPending ? <p>Loading comparisons…</p> : null}
                      {comparisonSourceError ? <p className="error">{comparisonSourceError}</p> : null}
                      {comparisonSources ? <>
                        {comparisonSources.staged.unavailableReason ? <p role="status">{comparisonSources.staged.unavailableReason}</p> : null}
                        <button type="button" role="menuitemradio" aria-checked={!reviewSessionActive && comparisonSourceId === 'unstaged'} disabled={!comparisonSources.unstaged.available} onClick={() => selectComparisonSource(comparisonSources.unstaged)}>
                          <span>Unstaged</span>{!reviewSessionActive && comparisonSourceId === 'unstaged' ? <CheckGlyph /> : null}
                        </button>
                        <button type="button" role="menuitemradio" aria-checked={comparisonSourceId === 'staged'} disabled={!comparisonSources.staged.available} onClick={() => selectComparisonSource(comparisonSources.staged)}>
                          <span>Staged</span>{comparisonSourceId === 'staged' ? <CheckGlyph /> : null}
                        </button>
                        <details className="review-source-submenu">
                          <summary>Commit <ChevronRightGlyph /></summary>
                          <div tabIndex={0} aria-label="Commit comparisons">{comparisonSources.commits.length ? comparisonSources.commits.map(source => (
                            <button type="button" role="menuitemradio" title={source.label} aria-checked={comparisonSourceId === source.id} key={source.id} onClick={() => selectComparisonSource(source)}>
                              <span>{source.label}</span>{comparisonSourceId === source.id ? <CheckGlyph /> : null}
                            </button>
                          )) : <p>No commits available</p>}</div>
                        </details>
                        <details className="review-source-submenu">
                          <summary>Branch <ChevronRightGlyph /></summary>
                          <div tabIndex={0} aria-label="Branch comparisons">{comparisonSources.branches.length ? comparisonSources.branches.map(source => (
                            <button type="button" role="menuitemradio" title={source.label} aria-checked={comparisonSourceId === source.id} key={source.id} onClick={() => selectComparisonSource(source)}>
                              <span>{source.label}</span>{comparisonSourceId === source.id ? <CheckGlyph /> : null}
                            </button>
                          )) : <p>No other branches</p>}</div>
                        </details>
                        {reviewSessionRevision ? <button type="button" role="menuitemradio" aria-checked={reviewSessionActive} onClick={() => setSessionRequest(reviewSessionRevision, reviewView)}>
                          <span>Captured · {comparisonLabel(capturedSourceId)}</span>{reviewSessionActive ? <CheckGlyph /> : null}
                        </button> : null}
                      </> : null}
                    </>
                  )}
                </div> : null}
              </div>
            )}
            {hasEndpointOptions && hasComparisonPresets && endpointRequest ? (
              <div className="review-quick-presets" role="group" aria-label="Quick comparison shortcuts">
                {props.comparisonPresets!
                  .map(preset => (
                    <button
                      type="button"
                      key={preset.id}
                      className="review-quick-preset-btn"
                      aria-pressed={preset.base === endpointRequest.base && preset.head === endpointRequest.head}
                      title={preset.detail ? `${preset.label}\n${preset.detail}` : preset.label}
                      disabled={capturePending}
                      onClick={() => selectComparisonPreset(preset)}
                    >
                      {preset.label}
                    </button>
                  ))}
              </div>
            ) : null}
            {!externalReview ? <>
              <CodeSelect
                density="toolbar"
                ariaLabel="Patch set"
                className="review-patch-select"
                value={patchset}
                options={[
                  { value: 'Patchset 20', label: 'Patchset 20' },
                  { value: 'Patchset 19', label: 'Patchset 19' },
                ]}
                onChange={selectPatchset}
              />
              <button type="button" className="review-commit" onClick={copyCommit} title="Copy commit">
                {commitCopied ? 'Copied' : '34a15ae'}<CopyGlyph />
              </button>
            </> : null}
            {reviewSessionActive && reviewSessionRevision ? <CodeSelect density="toolbar" disabled={capturePending} ariaLabel="Revision" value={reviewSessionRevision.head}
              options={(sessionRevisions.length ? sessionRevisions : [reviewSessionRevision]).map(revision => ({ value: revision.head, label: `Revision ${revision.number}` }))}
              onChange={head => { const revision = sessionRevisions.find(item => item.head === head); if (revision) setSessionRequest(revision, 'final') }} /> : null}
            <span className="review-total-stats"><b>+{totalAdded}</b><i>−{totalRemoved}</i></span>
          </div>
          <div className="review-files-actions">
            {reviewSessionActive && reviewSessionRevision ? <>
              {reviewSessionRevision.number > 1 ? <CodeSelect density="toolbar" disabled={capturePending} ariaLabel="Comparison view" value={reviewView}
                options={[{ value: 'final', label: 'Final change' }, { value: 'fixes', label: 'Fixes since review' }]}
                onChange={value => selectReviewView(value as 'final' | 'fixes')} /> : null}
              <button type="button" disabled={capturePending} onClick={refreshCapturedReview}>{capturePending ? t.capturing : t.refresh}</button>
              <span className="review-toolbar-separator" />
            </> : null}
            <button type="button" onClick={() => applyReviewAction({
              expanded: !allVisibleExpanded,
              paths: displayFiles.map(file => file.path),
              type: 'set-all-files-expanded',
            })}>{allVisibleExpanded ? t.collapseAll : t.expandAll}</button>
            {totalLoadedNoteCount > 0 ? (
              <>
                <span className="review-toolbar-separator" />
                <button
                  type="button"
                  className={`review-notes-toggle ${showInlineNotes ? 'active' : ''}`}
                  aria-pressed={showInlineNotes}
                  title={showInlineNotes ? t.notesHideTitle : t.notesShowTitle}
                  onClick={() => setShowInlineNotes(current => !current)}
                >
                  {showInlineNotes ? t.notesOn(totalLoadedNoteCount) : t.notesOff(totalLoadedNoteCount)}
                </button>
              </>
            ) : null}
            <span className="review-toolbar-separator" />
            {reviewScope !== 'untracked' && !compact ? <>
              <span>{t.diffView}</span>
              <button type="button" className={`review-icon-action ${diffMode === 'split' ? 'active' : ''}`} aria-pressed={diffMode === 'split'} aria-label={t.sideBySide} title={t.sideBySide} onClick={() => applyReviewAction({ mode: 'split', type: 'set-diff-mode' })}><DiffSplitGlyph /></button>
              <button type="button" className={`review-icon-action ${diffMode === 'unified' ? 'active' : ''}`} aria-pressed={diffMode === 'unified'} aria-label={t.unified} title={t.unified} onClick={() => applyReviewAction({ mode: 'unified', type: 'set-diff-mode' })}><DiffUnifiedGlyph /></button>
            </> : null}
            <button ref={preferencesTriggerRef} type="button" className="review-icon-action" aria-label={t.diffPreferences} title={t.diffPreferences} onClick={openPreferences}><SettingsGlyph /></button>
            {props.toolbarRightExtra ? (
              <>
                <span className="review-toolbar-separator" />
                {props.toolbarRightExtra}
              </>
            ) : null}
          </div>
        </header>
        {reviewStatusError || reviewCommentError ? <div className="review-review-error code-content-toolbar" role="status"><span>{reviewStatusError || reviewCommentError}</span><button type="button" className="code-content-toolbar-text" onClick={() => setStateRetry(value => value + 1)}>RELOAD REVIEW STATE</button></div> : null}
        {externalReview && endpointRequest && !hasEndpointOptions ? <div className="review-comparison-endpoints" aria-label="Comparison versions">
          <ReviewEndpointPicker disabled={capturePending} label={endpointLabel('base')} loadComparisonSourcesFn={adapter.loadComparisonSources} options={props.endpointOptions?.base} revision={endpointRequest.base} root={endpointRequest.root} side="base" onSelect={revision => selectEndpoint('base', revision)} />
          <span aria-hidden="true">→</span>
          <ReviewEndpointPicker disabled={capturePending} label={endpointLabel('head')} loadComparisonSourcesFn={adapter.loadComparisonSources} options={props.endpointOptions?.head} revision={endpointRequest.head} root={endpointRequest.root} side="head" onSelect={revision => selectEndpoint('head', revision)} />
        </div> : null}
        {externalReview && !props.hideCommitMessage && displayedComparison ? (
          <details className="review-commit-message">
            <summary>
              <span>{comparisonMessageLabel}</span>
              <strong>{comparisonMessageTitle}</strong>
              <ChevronRightGlyph />
            </summary>
            <div>
              {displayedComparison.head ? (
                <>
                  <p><span>Author</span><strong>{displayedComparison.head.authorName}</strong>{displayedComparison.head.authorEmail ? ` <${displayedComparison.head.authorEmail}>` : ''}</p>
                  {displayedComparison.head.authoredAt ? <p><span>Date</span>{new Date(displayedComparison.head.authoredAt).toLocaleString()}</p> : null}
                  <pre>{displayedComparison.head.message}</pre>
                </>
              ) : (
                <>
                  <p><span>Based on</span><strong>{displayedComparison.base?.message.split('\n')[0] || basePatch}</strong></p>
                  {displayedComparison.base ? <p><span>Base author</span>{displayedComparison.base.authorName}{displayedComparison.base.authorEmail ? ` <${displayedComparison.base.authorEmail}>` : ''}</p> : null}
                  <pre>{comparisonMessageFallback}</pre>
                </>
              )}
            </div>
          </details>
        ) : null}
        <div className="review-navigation code-content-toolbar" aria-label="Review navigation">
          <div className="review-progress">
            <span>
              {patchsetState.reviewedLoaded ? t.reviewedCount(patchsetState.reviewedPaths.length, files.length) : t.reviewedUnavailable}
              {' · '}
              {commentsLoadState === 'loaded'
                ? collapseInactiveComments
                  ? t.threadSummary(totalOpenThreadCount, openOutdatedThreadCount, resolvedThreadCount)
                  : t.unresolvedCount(reviewState.comments.filter(comment => !comment.status || comment.status === 'open').length)
                : commentsLoadState === 'loading' ? t.commentsLoading : t.commentsUnavailable}
            </span>
            {collapseInactiveComments && inactiveThreadCount > 0 ? (
              <button type="button" className="code-content-toolbar-text" onClick={() => setShowInactiveComments(current => !current)}>
                {showInactiveComments ? t.hideArchived : t.showAll(inactiveThreadCount)}
              </button>
            ) : null}
          </div>
          <button type="button" className="code-content-toolbar-text" disabled={!previousFile} onClick={() => navigateFile('previous')} title="Previous file ([)">{t.previousFile}</button>
          <button type="button" className="code-content-toolbar-text" disabled={!nextFile} onClick={() => navigateFile('next')} title="Next file (])">{t.nextFile}</button>
          <button type="button" className="code-content-toolbar-text" disabled={!nextUnreviewedFile} onClick={() => navigateFile('next', true)} title={nextUnreviewedFile ? 'Next unreviewed file' : 'All files reviewed'}>{t.nextUnreviewed}</button>
          <button type="button" className="code-content-toolbar-text" onClick={() => navigateContent('hunk', 'next')} title="Next change (n), previous (p)">{t.nextChange}</button>
          <button type="button" className="code-content-toolbar-text" disabled={!reviewState.comments.length} onClick={() => navigateContent('comment', 'next')} title={reviewState.comments.length ? 'Next comment' : 'No comments'}>{t.nextComment}</button>
          <CodeSelect className="review-navigation-select" density="toolbar" ariaLabel="Review navigation" value=""
            options={[
              { value: '', label: t.navigate, disabled: true },
              { value: 'previous', label: t.previousFile, disabled: !previousFile },
              { value: 'next', label: t.nextFile, disabled: !nextFile },
              { value: 'unreviewed', label: t.nextUnreviewed, disabled: !nextUnreviewedFile },
              { value: 'hunk', label: t.nextChange },
              { value: 'comment', label: t.nextComment, disabled: !reviewState.comments.length },
            ]}
            onChange={value => { if (value === 'previous' || value === 'next') navigateFile(value); else if (value === 'unreviewed') navigateFile('next', true); else if (value === 'hunk' || value === 'comment') navigateContent(value, 'next') }} />
        </div>
        <div className="review-files-list" data-has-comments={anyFileHasComments ? 'true' : undefined}>
          {reviewLoadError ? <p className="review-working-copy-message" role="alert">{reviewLoadLabel}: {reviewLoadError} {reviewRequestBase ? <button type="button" className="code-rich-content-retry" onClick={() => { if (!guardDraft()) setSnapshotRetry(value => value + 1) }}>RETRY</button> : null}</p> : null}
          {externalReview && !reviewLoadError && displayFiles.length === 0 ? <p className="review-working-copy-message" role="status">{emptyReviewMessage}</p> : null}
          {displayFiles.length > 0 ? (
            <div className="review-file-list-header" aria-hidden="true">
              <span className="review-file-col-status" />
              <span className="review-file-col-path">{t.fileColumn}</span>
              <span className="review-file-col-comments">{t.commentsColumn}</span>
              <span className="review-file-col-size">{t.sizeColumn}</span>
              <span className="review-file-col-stats">{t.deltaColumn}</span>
              <span className="review-file-col-reviewed">{t.reviewedColumn}</span>
              <span className="review-file-col-expand" />
            </div>
          ) : null}
          {displayFiles.map((file, fileIndex) => {
            const fileDiffMode = file.kind === 'added' && fitDiffToScreen ? 'unified' : effectiveDiffMode
            const isFirstUnmodified = fileSections.showUnmodifiedSeparator && fileIndex === fileSections.modifiedFiles.length
            const previousRowPath = fileIndex > 0 && !isFirstUnmodified ? displayFiles[fileIndex - 1]?.path : undefined
            const rowModel = reviewFileRowModel(reviewState, file, { mutationPending: reviewMutationPending })
            const { comments: fileComments, threads: fileThreads } = getFileCommentsAndThreads(rowModel.commentPaths)
            const fileContextGapExpansions = contextGapExpansionsByFile[file.path] ?? EMPTY_CONTEXT_GAP_EXPANSIONS
            const openCommentsCount = collapseInactiveComments
              ? fileThreads.filter(thread => !thread.root.status || thread.root.status === 'open').length
              : fileComments.filter(comment => !comment.status || comment.status === 'open').length
            const fileResolvedCount = fileThreads.filter(thread => thread.root.status === 'resolved').length
            const outdatedThreads = fileThreads.filter(thread => thread.root.outdated || (reviewSessionActive && reviewView === 'fixes' && thread.root.side === 'left'))
            const openOutdatedThreads = outdatedThreads.filter(thread => !thread.root.status || thread.root.status === 'open')
            const resolvedOutdatedThreads = outdatedThreads.filter(thread => thread.root.status === 'resolved')
            const renderedLines = fileThreads.length > 0 && (embedded || file.kind === 'unmodified')
              ? renderedLineSetForFile(file, `${reviewId}:${patchset}`, fileContextGapExpansions, diffPreferences)
              : null
            const commentPathForSide = (side: CommentSide) => reviewCommentPathForSide(file, side)
            const offHunkThreads = renderedLines
              ? fileThreads.filter(thread => {
                  const root = thread.root
                  if (root.outdated || (reviewSessionActive && reviewView === 'fixes' && root.side === 'left')) return false
                  if (commentMutationPending && patchsetState.pendingComment?.type === 'save' && patchsetState.pendingComment.id === root.id) return false
                  if (root.path !== commentPathForSide(root.side)) return false
                  if (root.side === 'left') return !renderedLines.left.has(root.line)
                  if (root.side === 'right') return !renderedLines.right.has(root.line)
                  return !renderedLines.right.has(root.line) && !renderedLines.left.has(root.line)
                })
              : []
            const offHunkActiveThreads = offHunkThreads.filter(thread => !thread.root.status || thread.root.status === 'open')
            const offHunkResolvedThreads = offHunkThreads.filter(thread => thread.root.status === 'resolved')
            const resolvedTopThreads = [...resolvedOutdatedThreads, ...offHunkResolvedThreads]
            const hasTopCollapsedSections = openOutdatedThreads.length > 0 || resolvedTopThreads.length > 0
            const commonOutdatedSource = (() => {
              const first = openOutdatedThreads.find(t => t.root.sourcePatchset && t.root.sourcePatchsetSha)
              if (!first) return null
              const ps = first.root.sourcePatchset!
              const sha = first.root.sourcePatchsetSha!
              if (openOutdatedThreads.every(t => !t.root.sourcePatchsetSha || t.root.sourcePatchsetSha === sha)) {
                return { ps, sha }
              }
              return null
            })()
            const activeFileCommentTarget = canCreateComments && commentTarget
              && commentTarget.path === commentPathForSide(commentTarget.side)
              ? commentTarget
              : null
            const pendingSaveCommentId = fileThreads.length > 0 && commentMutationPending && patchsetState.pendingComment?.type === 'save'
              ? patchsetState.pendingComment.id
              : null
            const statusTooltip = rowModel.changeLabel === 'M' ? 'Modified'
              : rowModel.changeLabel === 'A' ? 'Added'
                : rowModel.changeLabel === 'D' ? 'Deleted'
                  : rowModel.changeLabel === 'R' ? 'Renamed'
                    : rowModel.changeLabel === 'C' ? 'Copied'
                      : rowModel.changeLabel === 'U' ? 'Unmodified'
                        : rowModel.changeLabel
            return (
              <Fragment key={file.path}>
                {isFirstUnmodified ? (
                  <div className="review-unmodified-separator" role="separator">
                    <span>{t.unmodifiedWithComments}</span>
                  </div>
                ) : null}
                <article className={`review-file-change ${rowModel.expanded ? 'expanded' : ''} ${reviewingPath === file.path ? 'reviewing' : ''} ${selectedPath === file.path ? 'selected' : ''}`} data-testid="review-file-row" data-change-kind={file.kind} data-file-path={file.path}>
                  <header
                    className="review-file-change-header"
                    onFocusCapture={() => setSelectedPath(file.path)}
                    onPointerDownCapture={event => {
                      const targetEl = event.target instanceof Element ? event.target : null
                      const startedOnControl = Boolean(
                        targetEl?.closest('.review-copy-path-btn, .review-review-status button, .review-file-expand, a, input, select, textarea')
                        || (targetEl?.closest('button') && !targetEl.closest('.review-file-select'))
                      )
                      headerPointerDownRef.current = {
                        path: file.path,
                        x: event.clientX,
                        y: event.clientY,
                        startedOnControl,
                      }
                    }}
                    onClick={event => {
                      if (event.target !== event.currentTarget) return
                      if (isIntentionalHeaderPathSelection(file.path, event.currentTarget, event)) return
                      toggleExpanded(file.path, event.currentTarget)
                    }}
                    onCopy={event => {
                      const selection = window.getSelection()
                      if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return
                      const range = selection.getRangeAt(0)
                      const pathElements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.review-file-name, .review-file-previous-path'))
                        .filter(el => range.intersectsNode(el))
                      if (!pathElements.length) return
                      const copied = pathElements.map(el => {
                        const elementRange = document.createRange()
                        elementRange.selectNodeContents(el)
                        if (range.compareBoundaryPoints(Range.START_TO_START, elementRange) > 0) {
                          elementRange.setStart(range.startContainer, range.startOffset)
                        }
                        if (range.compareBoundaryPoints(Range.END_TO_END, elementRange) < 0) {
                          elementRange.setEnd(range.endContainer, range.endOffset)
                        }
                        return elementRange.toString()
                      }).filter(Boolean).join('\n')
                      if (!copied) return
                      event.clipboardData.setData('text/plain', copied)
                      event.preventDefault()
                    }}
                  >
                    <button
                      type="button"
                      className="review-file-select"
                      aria-label={file.path}
                      aria-current={selectedPath === file.path ? 'true' : undefined}
                      onClick={event => {
                        if (isIntentionalHeaderPathSelection(file.path, event.currentTarget.closest<HTMLElement>('.review-file-change-header'), event)) return
                        toggleExpanded(file.path, event.currentTarget)
                      }}
                    >
                      <span className="review-file-status" data-kind={file.kind} title={statusTooltip}>{rowModel.changeLabel}</span>
                    </button>
                    <div
                      className="review-file-paths"
                      onClick={event => {
                        if (event.target instanceof Element && event.target.closest('button, a')) return
                        if (isIntentionalHeaderPathSelection(file.path, event.currentTarget.closest<HTMLElement>('.review-file-change-header'), event)) return
                        toggleExpanded(file.path, event.currentTarget)
                      }}
                    >
                      <ReviewPath path={file.path} previousRowPath={previousRowPath} copiedPath={copiedPath} onCopy={copyFilePath}>
                        {file.rebased ? <span className="review-file-rebased" title={t.rebasedFileTitle}>Rebase</span> : null}
                        {file.oldMode && file.newMode && file.oldMode !== file.newMode ? <span className="review-file-metadata" title="File mode changed">{file.oldMode} → {file.newMode}</span> : null}
                        {noteMetaByFile[file.path] ? (
                          <span
                            className="review-file-notes-badge"
                            title={[
                              noteMetaByFile[file.path]!.sources.length ? `Source: ${noteMetaByFile[file.path]!.sources.join(', ')}` : '',
                              noteMetaByFile[file.path]!.summary,
                            ].filter(Boolean).join(' · ') || t.notesBadge(noteMetaByFile[file.path]!.count)}
                          >
                            {t.notesBadge(noteMetaByFile[file.path]!.count)}
                          </span>
                        ) : null}
                        {props.renderFileHeaderAction ? props.renderFileHeaderAction(file) : null}
                      </ReviewPath>
                      {file.previousPath ? <ReviewPath path={file.previousPath} previous copiedPath={copiedPath} onCopy={copyFilePath} /> : null}
                    </div>
                    <span className="review-file-comments-col" title={fileComments.length ? (collapseInactiveComments ? `${openCommentsCount} open${openOutdatedThreads.length ? ` (${openOutdatedThreads.length} outdated)` : ''}${fileResolvedCount ? ` · ${fileResolvedCount} resolved` : ''}` : `${openCommentsCount} unresolved · ${fileComments.length} comments`) : undefined}>
                      {fileComments.length ? (
                        <span className="review-file-metadata">
                          <span className="review-file-comments-full">
                            {collapseInactiveComments
                              ? t.fileOpenResolved(openCommentsCount, fileResolvedCount)
                              : t.fileOpenTotal(openCommentsCount, fileComments.length)}
                          </span>
                          <span className="review-file-comments-compact" aria-hidden="true">
                            {openCommentsCount ? t.fileOpenCount(openCommentsCount) : collapseInactiveComments ? t.fileThreadCount(fileThreads.length) : t.fileThreadCount(fileComments.length)}
                          </span>
                        </span>
                      ) : null}
                    </span>
                    <ChangeBar file={file} stats={fileStats} />
                    <FileStats file={file} />
                    <ReviewStatus action={rowModel.action} pending={rowModel.pending} reviewed={rowModel.reviewed} onToggle={() => {
                      if (!rowModel.action) return
                      toggleReviewed(file.path, rowModel.action.nextReviewed)
                    }} />
                    <button type="button" className="review-file-expand" aria-label={rowModel.expanded ? 'Collapse file diff' : 'Expand file diff'} onClick={event => toggleExpanded(file.path, event.currentTarget)}>{rowModel.expanded ? <ChevronDownGlyph /> : <ChevronRightGlyph />}</button>
                  </header>
                  {rowModel.expanded ? (
                    <section className={`review-inline-diff ${fileDiffMode} ${fitDiffToScreen ? 'fit-to-screen' : ''}`} aria-label={`Diff for ${file.path}`}>
                      {offHunkActiveThreads.length ? <div className="review-offhunk-comments">
                        <span className="review-offhunk-label">{t.outsideHunks(offHunkActiveThreads.length)}</span>
                        {offHunkActiveThreads.map(thread => renderThreadCard(thread, { showDiffContext: true }))}
                      </div> : null}
                      {hasTopCollapsedSections ? <div className={`review-outdated-comments${collapseInactiveComments ? '' : ' expanded-legacy'}`}>
                        {hideInactiveThreads ? (
                          <>
                            {openOutdatedThreads.length ? (
                              <div className="review-outdated-disclosure-bar">
                                <details className="review-outdated-disclosure unresolved">
                                  <summary>
                                    <ChevronRightGlyph />
                                    <span>
                                      {t.unresolvedOutdatedThreads(openOutdatedThreads.length)}
                                      {commonOutdatedSource ? ` (${commonOutdatedSource.ps})` : ''}
                                    </span>
                                  </summary>
                                  <div className="review-outdated-disclosure-list">
                                    {openOutdatedThreads.map(thread => renderThreadCard(thread, { collapsed: true, showDiffContext: true }))}
                                  </div>
                                </details>
                                {commonOutdatedSource && jumpToSourcePatchset ? (
                                  <button
                                    type="button"
                                    className="review-comment-jump-ps"
                                    onClick={() => jumpToSourcePatchset(commonOutdatedSource.sha, {
                                      commentId: openOutdatedThreads[0]?.root.id,
                                      filePath: file.path,
                                    })}
                                  >
                                    {t.viewIn(commonOutdatedSource.ps)}
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                            {resolvedTopThreads.length ? (
                              <details className="review-outdated-disclosure resolved">
                                <summary>
                                  <ChevronRightGlyph />
                                  <span>
                                    {t.resolvedThreads(resolvedTopThreads.length)}
                                  </span>
                                </summary>
                                <div className="review-outdated-disclosure-list">
                                  {resolvedTopThreads.map(thread => renderThreadCard(thread, { collapsed: true, showDiffContext: true }))}
                                </div>
                              </details>
                            ) : null}
                          </>
                        ) : (
                          <>
                            {reviewView === 'fixes' && outdatedThreads.some(thread => thread.root.side === 'left') ? <p>Comments on the original base (see Final change)</p> : null}
                            {[...openOutdatedThreads, ...resolvedTopThreads].map(thread => renderThreadCard(thread, { showDiffContext: true }))}
                          </>
                        )}
                      </div> : null}
                      {file.submoduleError ? <div className="review-diff-status" role="alert">{file.submoduleError}</div> : null}
                      {(file.previousPath || (file.oldMode && file.newMode && file.oldMode !== file.newMode)) ? (
                        <div className="review-diff-file-header">
                          {file.previousPath ? <span>Renamed from {file.previousPath}</span> : null}
                          {file.oldMode && file.newMode && file.oldMode !== file.newMode ? <span>File mode {file.oldMode} → {file.newMode}</span> : null}
                        </div>
                      ) : null}
                      {rowModel.diffStatus !== 'loaded' || rowModel.diffLoadPending || rowModel.diffLoadError ? (
                        <DiffStatusMessage row={rowModel} onRetry={() => applyReviewAction({ path: file.path, type: 'retry-file-diff' })} />
                      ) : (
                        <>
                          <ExpandedFileDiffCode
                            activeCommentTarget={activeFileCommentTarget}
                            annotations={showInlineNotes ? effectiveNotesByFile[file.path] : undefined}
                            commentDraft={activeFileCommentTarget ? commentDraft : ''}
                            commentMutationPending={fileThreads.length > 0 || activeFileCommentTarget !== null ? commentMutationPending : false}
                            contextKeyPrefix={`${reviewId}:${patchset}`}
                            file={file}
                            fileContextGapExpansions={fileContextGapExpansions}
                            fileThreads={fileThreads}
                            fitDiffToScreen={fitDiffToScreen}
                            hasSelectionOverlay={selectedCommentTarget?.filePath === file.path}
                            hideInactiveThreads={hideInactiveThreads}
                            mode={fileDiffMode}
                            pendingSaveCommentId={pendingSaveCommentId}
                            preferences={diffPreferences}
                            readOnlyComments={fileThreads.length > 0 ? readOnlyComments : false}
                            reviewSessionActive={reviewSessionActive}
                            reviewView={reviewView}
                            onCancelComment={stableCancelComment}
                            onExpandContext={stableExpandContext}
                            onExpandSkippedContext={stableExpandSkippedContext}
                            onRenderThreadCard={stableRenderThreadCard}
                            onSaveComment={stableSaveComment}
                            onStartComment={stableStartComment}
                            onSyncSelectionOverlay={stableSyncSelectionOverlay}
                            onUpdateCommentDraft={stableUpdateCommentDraft}
                          />
                          {selectedCommentTarget?.filePath === file.path ? (
                            <button
                              ref={selectionActionRef}
                              type="button"
                              className="review-selection-comment"
                              aria-label="Comment on selection"
                              data-placement={selectedCommentTarget.placement}
                              data-review-side={selectedCommentTarget.side}
                              style={{ left: `${selectedCommentTarget.left}px`, top: `${selectedCommentTarget.top}px` }}
                              onMouseDown={event => {
                                event.preventDefault()
                                event.stopPropagation()
                                startComment(selectedCommentTarget.path, selectedCommentTarget.line, selectedCommentTarget.side, selectedCommentTarget.range)
                              }}
                              onClick={event => {
                                event.preventDefault()
                                event.stopPropagation()
                                startComment(selectedCommentTarget.path, selectedCommentTarget.line, selectedCommentTarget.side, selectedCommentTarget.range)
                              }}
                            >
                              Press c to comment
                            </button>
                          ) : null}
                        </>
                      )}
                    </section>
                  ) : null}
                </article>
              </Fragment>
            )
          })}
          {displayFiles.length > 0 ? (
            <div className="review-files-totals" aria-label="Changed files summary">
              <span className="review-file-col-status" />
              <span className="review-file-col-path">{t.filesCount(measuredFiles.length)}</span>
              <span className="review-file-col-comments" />
              <span className="review-file-col-size" />
              <span className="review-file-stats">
                {totalRemoved || totalAdded || !hasBinaryDelta ? (
                  <>
                    <span className="removed">{totalRemoved ? `−${totalRemoved}` : ''}</span>
                    <span className="added">{totalAdded ? `+${totalAdded}` : ''}</span>
                  </>
                ) : (
                  <span className="binary">{totalBinaryDelta >= 0 ? `+${formatBytes(totalBinaryDelta)}` : formatBytes(totalBinaryDelta)}</span>
                )}
              </span>
              <span className="review-file-col-reviewed" />
              <span className="review-file-col-expand" />
            </div>
          ) : null}
        </div>
        <div ref={scrollTailRef} className="review-scroll-tail" aria-hidden="true" />
      </section>
      {showPreferences ? createPortal(
        <div className="review-preferences-backdrop" role="presentation">
          <section ref={preferencesDialogRef} className="review-preferences" role="dialog" aria-modal="true" aria-labelledby="review-preferences-title">
            <header><h2 id="review-preferences-title">{t.diffPreferencesTitle}</h2></header>
            <div className="review-preferences-form">
              <CodeSelect
                className="review-preferences-select"
                label={t.prefContext}
                value={String(draftPreferences.context)}
                options={[
                  { value: '3', label: t.prefContextLines(3) },
                  { value: '10', label: t.prefContextLines(10) },
                  { value: '25', label: t.prefContextLines(25) },
                  { value: '100', label: t.prefContextLines(100) },
                ]}
                onChange={value => setDraftPreferences(current => ({ ...current, context: Number(value) }))}
              />
              <label className="checkbox-row">{t.prefFitToScreen}<input aria-label={t.prefFitToScreen} type="checkbox" checked={compact || draftPreferences.fitToScreen} disabled={compact} onChange={event => setDraftPreferences(current => ({ ...current, fitToScreen: event.target.checked }))} /></label>
              <label>{t.prefDiffWidth}<input className="code-field" aria-label={t.prefDiffWidth} type="number" autoComplete="off" data-form-type="other" disabled={compact} min={40} max={240} value={draftPreferences.lineLength} onChange={event => setDraftPreferences(current => ({ ...current, lineLength: Number(event.target.value) || current.lineLength }))} /></label>
              <label>{t.prefTabWidth}<input className="code-field" aria-label={t.prefTabWidth} type="number" autoComplete="off" data-form-type="other" min={2} max={16} value={draftPreferences.tabSize} onChange={event => setDraftPreferences(current => ({ ...current, tabSize: Number(event.target.value) || current.tabSize }))} /></label>
              <label>{t.prefFontSize}<input className="code-field" aria-label={t.prefFontSize} type="number" autoComplete="off" data-form-type="other" min={10} max={20} value={draftPreferences.fontSize} onChange={event => setDraftPreferences(current => ({ ...current, fontSize: Number(event.target.value) || current.fontSize }))} /></label>
              <label className="checkbox-row">{t.prefAutoMarkReviewed}<input aria-label={t.prefAutoMarkReviewed} type="checkbox" checked={draftPreferences.autoMarkReviewed} onChange={event => setDraftPreferences(current => ({ ...current, autoMarkReviewed: event.target.checked }))} /></label>
              <label className="checkbox-row">{t.prefIntraline}<input aria-label={t.prefIntraline} type="checkbox" checked={draftPreferences.intralineDifference} onChange={event => setDraftPreferences(current => ({ ...current, intralineDifference: event.target.checked }))} /></label>
              <label className="checkbox-row">{t.prefShowTabs}<input aria-label={t.prefShowTabs} type="checkbox" checked={draftPreferences.showTabs} onChange={event => setDraftPreferences(current => ({ ...current, showTabs: event.target.checked }))} /></label>
              <label className="checkbox-row">{t.prefShowTrailingWhitespace}<input aria-label={t.prefShowTrailingWhitespace} type="checkbox" checked={draftPreferences.showTrailingWhitespace} onChange={event => setDraftPreferences(current => ({ ...current, showTrailingWhitespace: event.target.checked }))} /></label>
              <label className="checkbox-row">{t.prefSyntaxHighlighting}<input aria-label={t.prefSyntaxHighlighting} type="checkbox" checked={draftPreferences.syntaxHighlighting} onChange={event => setDraftPreferences(current => ({ ...current, syntaxHighlighting: event.target.checked }))} /></label>
              <CodeSelect
                className="review-preferences-select"
                label={t.prefIgnoreWhitespace}
                value={draftPreferences.ignoreWhitespace}
                options={[
                  { value: 'NONE', label: t.prefWhitespaceNone },
                  { value: 'TRAILING', label: t.prefWhitespaceTrailing },
                  { value: 'LEADING_AND_TRAILING', label: t.prefWhitespaceLeadingTrailing },
                  { value: 'ALL', label: t.prefWhitespaceAll },
                ]}
                onChange={value => setDraftPreferences(current => ({ ...current, ignoreWhitespace: value as IgnoreWhitespace }))}
              />
            </div>
            <footer className="code-dialog-actions"><button ref={preferencesCancelRef} type="button" onClick={() => setShowPreferences(false)}>{t.cancel}</button><button className="primary" type="button" onClick={savePreferences}>{t.save}</button></footer>
          </section>
        </div>, props.portalContainer ?? (embedded ? rootRef.current : null) ?? document.body,
      ) : null}
    </main>
    </ReviewLabelsContext.Provider>
  )
}

export function ReviewPage() {
  return <ReviewSurface />
}
