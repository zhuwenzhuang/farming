import {
  createAcpReviewSession,
  createReviewSession,
  deleteReviewComment,
  deleteReviewNotes,
  loadReviewComments,
  loadReviewComparisonSources,
  loadReviewDiffSnapshot,
  loadReviewFileContext,
  loadReviewFileDiff,
  loadReviewNotes,
  loadReviewedPatchsetState,
  loadReviewSession,
  refreshReviewSession,
  saveReviewComment,
  saveReviewNotes,
  saveReviewedFilesStatus,
  updateReviewCommentStatus,
  type ReviewComparisonSources,
  type ReviewContextRange,
  type ReviewContextRows,
  type ReviewedFileChange,
  type ReviewedPatchsetState,
  type ReviewSession,
  type ReviewSessionRevision,
} from './api'
import type { ReviewFileFingerprintRef } from './file-info'
import type { ReviewDiffSnapshot, ReviewDiffSnapshotRequest } from './snapshot'
import type { ReviewComment, ReviewFile, ReviewNote, ReviewNoteInput } from './state'

export type ReviewEndpointChoice = {
  badge?: string
  badgeTone?: 'latest' | 'rebase'
  baseRevision?: string
  detail?: string
  group?: string
  id: string
  isBase?: boolean
  label: string
  meta?: string
  revision: string
  shortLabel?: string
  /** Change size of this version relative to the previous one, rebase noise excluded. */
  stats?: { added: number; removed: number }
}

export type ReviewComparisonPreset = {
  base: string
  detail?: string
  head: string
  id: string
  label: string
}

export type ReviewDataAdapter = {
  createAcpReviewSession?: (agentId: string, itemIds: string[]) => Promise<ReviewSessionRevision>
  createReviewSession?: (
    target: { agentId: string } | { root: string },
    base: string,
    options?: { modifiedWithinDays?: number; paths?: string[]; scope?: 'tracked' | 'untracked' },
  ) => Promise<ReviewSessionRevision>
  deleteComment?: (reviewId: string, patchset: string, commentId: string) => Promise<ReviewComment[]>
  deleteNotes?: (reviewId: string, patchset: string, options?: { noteId?: string; path?: string }) => Promise<ReviewNote[]>
  loadComments: (reviewId: string, patchset: string, basePatchset?: string) => Promise<ReviewComment[]>
  loadComparisonSources?: (
    target: { agentId: string } | { root: string },
    options?: { signal?: AbortSignal },
  ) => Promise<ReviewComparisonSources>
  loadDiffSnapshot: (request: ReviewDiffSnapshotRequest) => Promise<ReviewDiffSnapshot>
  loadFileContext: (
    request: ReviewDiffSnapshotRequest,
    path: string,
    range: ReviewContextRange,
  ) => Promise<ReviewContextRows>
  loadFileDiff: (request: ReviewDiffSnapshotRequest, path: string) => Promise<ReviewFile>
  loadNotes?: (reviewId: string, patchset: string) => Promise<ReviewNote[]>
  loadReviewedPatchsetState: (
    reviewId: string,
    patchset: string,
    files?: readonly ReviewFileFingerprintRef[],
  ) => Promise<ReviewedPatchsetState>
  loadReviewSession?: (reviewId: string) => Promise<ReviewSession>
  refreshReviewSession?: (reviewId: string) => Promise<ReviewSessionRevision>
  replyToComment?: (reviewId: string, parentComment: ReviewComment, body: string) => Promise<ReviewComment>
  saveComment?: (
    reviewId: string,
    comment: ReviewComment,
    range?: { base?: string; head?: string },
  ) => Promise<ReviewComment>
  saveNotes?: (
    reviewId: string,
    patchset: string,
    payload: {
      author?: string
      mode?: 'replace' | 'merge'
      notes: ReviewNoteInput[]
      path?: string
      source?: string
      summary?: string
    },
  ) => Promise<ReviewNote[]>
  saveReviewedFilesStatus: (args: {
    changes: ReviewedFileChange[]
    files?: readonly ReviewFileFingerprintRef[]
    patchset: string
    reviewId: string
    revision: number
  }) => Promise<ReviewedPatchsetState>
  triageAiComment?: (
    reviewId: string,
    comment: ReviewComment,
    action: 'adopt' | 'ignore' | 'reject',
  ) => Promise<void>
  updateCommentStatus?: (
    reviewId: string,
    patchset: string,
    commentId: string,
    status: 'open' | 'resolved',
  ) => Promise<ReviewComment>
}

export function createFarmingReviewAdapter(): ReviewDataAdapter {
  return {
    createAcpReviewSession,
    createReviewSession,
    deleteComment: deleteReviewComment,
    deleteNotes: deleteReviewNotes,
    loadComments: loadReviewComments,
    loadComparisonSources: loadReviewComparisonSources,
    loadDiffSnapshot: loadReviewDiffSnapshot,
    loadFileContext: loadReviewFileContext,
    loadFileDiff: loadReviewFileDiff,
    loadNotes: loadReviewNotes,
    loadReviewedPatchsetState,
    loadReviewSession,
    refreshReviewSession,
    saveComment: saveReviewComment,
    saveNotes: saveReviewNotes,
    saveReviewedFilesStatus,
    updateCommentStatus: updateReviewCommentStatus,
  }
}

export const DEFAULT_FARMING_REVIEW_ADAPTER: ReviewDataAdapter = createFarmingReviewAdapter()
