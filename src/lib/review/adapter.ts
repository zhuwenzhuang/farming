import {
  createAcpReviewSession,
  createReviewSession,
  deleteReviewComment,
  loadReviewComments,
  loadReviewComparisonSources,
  loadReviewDiffSnapshot,
  loadReviewFileContext,
  loadReviewFileDiff,
  loadReviewedPatchsetState,
  loadReviewSession,
  refreshReviewSession,
  saveReviewComment,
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
import type { ReviewDiffSnapshot, ReviewDiffSnapshotRequest } from './snapshot'
import type { ReviewComment, ReviewFile } from './state'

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
  loadReviewedPatchsetState: (reviewId: string, patchset: string) => Promise<ReviewedPatchsetState>
  loadReviewSession?: (reviewId: string) => Promise<ReviewSession>
  refreshReviewSession?: (reviewId: string) => Promise<ReviewSessionRevision>
  replyToComment?: (reviewId: string, parentComment: ReviewComment, body: string) => Promise<ReviewComment>
  saveComment?: (
    reviewId: string,
    comment: ReviewComment,
    range?: { base?: string; head?: string },
  ) => Promise<ReviewComment>
  saveReviewedFilesStatus: (args: {
    changes: ReviewedFileChange[]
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
    loadComments: loadReviewComments,
    loadComparisonSources: loadReviewComparisonSources,
    loadDiffSnapshot: loadReviewDiffSnapshot,
    loadFileContext: loadReviewFileContext,
    loadFileDiff: loadReviewFileDiff,
    loadReviewedPatchsetState,
    loadReviewSession,
    refreshReviewSession,
    saveComment: saveReviewComment,
    saveReviewedFilesStatus,
    updateCommentStatus: updateReviewCommentStatus,
  }
}

export const DEFAULT_FARMING_REVIEW_ADAPTER: ReviewDataAdapter = createFarmingReviewAdapter()
