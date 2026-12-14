import type { ReviewComparisonPreset, ReviewEndpointChoice } from './adapter'
import type { ReviewLocale } from './labels'
import type { ReviewComment } from './state'

export type ReviewPatchsetSummary = {
  base_revision?: string
  commit_subject?: string
  head_revision: string
  number: number
  push_time?: string
  rebased?: boolean
  stats?: { added: number; removed: number }
}

export type ReviewCommitSummary = {
  author?: string
  authored_at?: string
  parent_ids?: string[]
  sha: string
  short_sha?: string
  title?: string
}

export type ReviewPatchsetSession = {
  commits?: readonly ReviewCommitSummary[]
  latest_head?: string
  latest_patchset_number?: number
  merge_base?: string
  patchsets?: readonly ReviewPatchsetSummary[]
  target_branch?: string
  user_review_state?: {
    last_reviewed_ps?: number | null
    last_reviewed_sha?: string | null
  }
}

export type ReviewUrlRangeSpec = {
  base: string
  hasAlias: boolean
  head: string
}

export type ResolvedReviewRange = {
  base: string
  fromUrl: boolean
  head: string
  presetId: string
  warning: string
}

export type PatchsetCommentCount = {
  ai: number
  open: number
  total: number
}

export function normalizeReviewRangeToken(raw: unknown, side?: 'base' | 'head'): string
export function readReviewUrlRange(searchInput: string | URLSearchParams | null | undefined): ReviewUrlRangeSpec
export function resolveReviewEndpoint(
  rawToken: unknown,
  session: ReviewPatchsetSession | null | undefined,
  side?: 'base' | 'head',
): string | null
export function formatReviewEndpointForUrl(
  revision: unknown,
  session: ReviewPatchsetSession | null | undefined,
  side?: 'base' | 'head',
): string
export function resolveInitialReviewRange(
  session: ReviewPatchsetSession | null | undefined,
  urlSpec?: Partial<ReviewUrlRangeSpec>,
  locale?: ReviewLocale,
): ResolvedReviewRange
export function countCommentsByPatchsetSha(
  comments: readonly Pick<ReviewComment, 'isAi' | 'parentId' | 'sourcePatchsetSha' | 'status'>[] | null | undefined,
): Map<string, PatchsetCommentCount>
export function buildPatchsetComparisonPresets(
  session: ReviewPatchsetSession | null | undefined,
  options?: {
    lastReviewedPs?: number | null
    lastReviewedSha?: string | null
    locale?: ReviewLocale
  },
): ReviewComparisonPreset[]
export function buildPatchsetEndpointOptions(
  session: ReviewPatchsetSession | null | undefined,
  options?: {
    commentCountBySha?: ReadonlyMap<string, PatchsetCommentCount>
    formatTimestamp?: (raw: string) => string
    locale?: ReviewLocale
  },
): { base: ReviewEndpointChoice[]; head: ReviewEndpointChoice[] } | undefined
