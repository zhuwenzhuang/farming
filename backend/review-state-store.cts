const fs = require('fs');
import { atomicWriteJson } from './atomic-json-store.cjs';
import * as storageLayout from './storage-layout.cjs';

const MAX_KEY_LENGTH = 200;
const MAX_PATH_LENGTH = 4096;
const MAX_COMMENT_ID_LENGTH = 256;
const MAX_COMMENT_BODY_LENGTH = 20000;
const MAX_NOTES_PER_PATCHSET = 400;
const MAX_NOTE_BEFORE_LENGTH = 2000;
const MAX_NOTE_EOL_LENGTH = 240;
const MAX_NOTE_META_LENGTH = 120;
const MAX_NOTE_SUMMARY_LENGTH = 300;
const DEFAULT_REVIEW_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const REVIEW_TOUCH_THROTTLE_MS = 6 * 60 * 60 * 1000;

type ReviewCommentSide = 'left' | 'right' | 'unified';
type ReviewCommentStatus = 'open' | 'resolved';
export type ReviewNoteSide = 'left' | 'right';
export type ReviewNotePlacement = 'before' | 'eol';

export interface ReviewNote {
  author?: string;
  body: string;
  id: string;
  line: number;
  path: string;
  placement: ReviewNotePlacement;
  side: ReviewNoteSide;
  source?: string;
  summary?: string;
  updatedAt?: string;
}

export interface ReviewNoteInput {
  author?: unknown;
  body?: unknown;
  comment?: unknown;
  id?: unknown;
  line?: unknown;
  path?: unknown;
  placement?: unknown;
  side?: unknown;
  source?: unknown;
  summary?: unknown;
  updatedAt?: unknown;
}

export interface ReviewCommentRange {
  end_character: number;
  end_line: number;
  start_character: number;
  start_line: number;
}

export interface ReviewComment {
  outdated?: boolean;
  body: string;
  id: string;
  line: number;
  patchset: string;
  path: string;
  range?: ReviewCommentRange;
  side: ReviewCommentSide;
  sourcePatchset?: string;
  status?: ReviewCommentStatus;
}

interface ReviewPatchsetState {
  comments: ReviewComment[];
  notes?: ReviewNote[];
  reviewedFileHashes?: Record<string, string>;
  reviewedPaths: string[];
  revision: number;
  unreviewedPaths?: string[];
}

interface ReviewStateEntry {
  lastAccessedAt?: string;
  patchsets: Record<string, ReviewPatchsetState>;
}

type ReviewStateMap = Record<string, ReviewStateEntry>;

interface ReviewState {
  reviews: ReviewStateMap;
}

interface ReviewStateStoreOptions {
  file?: string;
  now?: () => number;
  retentionMs?: number;
  seedReviews?: unknown;
  writeJson?: (file: string, value: unknown) => void;
}

interface ReviewCommentInput {
  outdated?: unknown;
  body?: unknown;
  id?: unknown;
  line?: unknown;
  patchset?: unknown;
  path?: unknown;
  range?: unknown;
  side?: unknown;
  sourcePatchset?: unknown;
  status?: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function ownValue<T>(object: Record<string, T> | null | undefined, key: string): T | undefined {
  return object && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

function isSafeKey(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_KEY_LENGTH
    && /^[A-Za-z0-9]/.test(value)
    && !/[\\\0\r\n\t]/.test(value);
}

function isSafeRepositoryPath(value: unknown): value is string {
  if (value === '/COMMIT_MSG' || value === '/MERGE_LIST') return true;
  if (typeof value !== 'string' || !value || value.length > MAX_PATH_LENGTH || value.includes('\0')) return false;
  if (value.startsWith('/') || value.startsWith('\\')) return false;
  return value.split(/[\\/]/).every(segment => segment && segment !== '.' && segment !== '..');
}

function uniquePaths(paths: unknown): string[] {
  if (!Array.isArray(paths)) return [];
  return [...new Set(paths.filter(isSafeRepositoryPath))];
}

function isSafeCommentId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_COMMENT_ID_LENGTH
    && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value);
}

function normalizeCommentRange(value: unknown): ReviewCommentRange | null {
  if (!isObject(value)) return null;
  const range = {
    end_character: value.end_character,
    end_line: value.end_line,
    start_character: value.start_character,
    start_line: value.start_line,
  };
  if (
    typeof range.start_line !== 'number' || !Number.isInteger(range.start_line) || range.start_line < 1
    || typeof range.end_line !== 'number' || !Number.isInteger(range.end_line) || range.end_line < 1
    || typeof range.start_character !== 'number' || !Number.isInteger(range.start_character) || range.start_character < 0
    || typeof range.end_character !== 'number' || !Number.isInteger(range.end_character) || range.end_character < 0
    || (range.start_line > range.end_line)
    || (range.start_line === range.end_line && range.start_character >= range.end_character)
  ) return null;
  return {
    end_character: range.end_character,
    end_line: range.end_line,
    start_character: range.start_character,
    start_line: range.start_line,
  } as ReviewCommentRange;
}

function normalizeComment(value: unknown, patchset: string): ReviewComment | null {
  if (!isObject(value)) return null;
  const body = typeof value.body === 'string' ? value.body.trim() : '';
  if (
    !isSafeCommentId(value.id)
    || !isSafeRepositoryPath(value.path)
    || typeof value.line !== 'number'
    || !Number.isInteger(value.line)
    || value.line < 1
    || value.line > 100000000
    || !body
    || body.length > MAX_COMMENT_BODY_LENGTH
    || (value.side !== 'left' && value.side !== 'right' && value.side !== 'unified')
    || value.patchset !== patchset
  ) return null;
  const range = value.range === undefined ? undefined : normalizeCommentRange(value.range);
  if (value.range !== undefined && !range) return null;
  if (value.outdated !== undefined && typeof value.outdated !== 'boolean') return null;
  const outdated = value.outdated === true || value.status === 'outdated'
    || (value.outdated === undefined && isSafeKey(value.sourcePatchset));
  const status: ReviewCommentStatus | undefined = value.status === 'open'
    || value.status === 'resolved'
    ? value.status
    : value.status === 'outdated' ? 'open' : undefined;
  return {
    body,
    id: value.id,
    line: value.line,
    patchset,
    path: value.path,
    ...(range ? { range } : {}),
    side: value.side,
    ...(status ? { status } : {}),
    ...(outdated ? { outdated: true } : {}),
    ...(isSafeKey(value.sourcePatchset) ? { sourcePatchset: value.sourcePatchset } : {}),
  };
}

function stripLeadingCommentPrefix(line: string): string {
  return line.replace(/^\s*(?:\/\/|#|--)\s?/, '');
}

function normalizeNoteBody(raw: unknown, placement: ReviewNotePlacement): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const cleanedLines = trimmed
    .split(/\r?\n/)
    .map(ln => stripLeadingCommentPrefix(ln.trimEnd()))
    .filter((ln, idx, arr) => ln.trim().length > 0 || (idx > 0 && idx < arr.length - 1));
  const joined = cleanedLines.join('\n').trim();
  if (!joined) return '';
  if (placement === 'eol') {
    return joined.replace(/\s*\n\s*/g, '；').slice(0, MAX_NOTE_EOL_LENGTH);
  }
  return joined.slice(0, MAX_NOTE_BEFORE_LENGTH);
}

function normalizeNoteMeta(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().slice(0, maxLen);
  return cleaned || undefined;
}

function normalizeNote(
  value: unknown,
  defaults: { author?: string; path?: string; source?: string; summary?: string } = {},
): ReviewNote | null {
  if (!isObject(value)) return null;
  const rawPath = typeof value.path === 'string' && value.path.trim() ? value.path.trim() : defaults.path;
  if (!isSafeRepositoryPath(rawPath)) return null;
  const line = Number(value.line);
  if (!Number.isInteger(line) || line < 1) return null;
  const side: ReviewNoteSide = value.side === 'left' ? 'left' : 'right';
  const placement: ReviewNotePlacement = value.placement === 'eol' ? 'eol' : 'before';
  const body = normalizeNoteBody(value.body !== undefined ? value.body : value.comment, placement);
  if (!body) return null;
  const rawId = typeof value.id === 'string' && isSafeCommentId(value.id)
    ? value.id
    : `note:${rawPath}:${side}:${line}:${placement}`;
  const id = rawId.length <= MAX_COMMENT_ID_LENGTH
    ? rawId
    : `note:${side}:${line}:${placement}:${Buffer.from(rawPath).toString('base64url').slice(0, 64)}`;
  const source = normalizeNoteMeta(value.source, MAX_NOTE_META_LENGTH) || defaults.source;
  const author = normalizeNoteMeta(value.author, MAX_NOTE_META_LENGTH) || defaults.author;
  const summary = normalizeNoteMeta(value.summary, MAX_NOTE_SUMMARY_LENGTH) || defaults.summary;
  const updatedAt = normalizeNoteMeta(value.updatedAt, 64);
  return {
    id,
    path: rawPath,
    line,
    side,
    placement,
    body,
    ...(source ? { source } : {}),
    ...(author ? { author } : {}),
    ...(summary ? { summary } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function sortNotes(notes: ReviewNote[]): ReviewNote[] {
  return [...notes].sort((a, b) => (
    a.path.localeCompare(b.path)
    || a.line - b.line
    || (a.placement === b.placement ? 0 : a.placement === 'before' ? -1 : 1)
    || a.side.localeCompare(b.side)
  ));
}

function normalizeNotes(
  value: unknown,
  defaults: { author?: string; path?: string; source?: string; summary?: string } = {},
): ReviewNote[] {
  if (!Array.isArray(value)) return [];
  const byKey = new Map<string, ReviewNote>();
  for (const item of value) {
    const note = normalizeNote(item, defaults);
    if (!note) continue;
    const slotKey = `${note.path}\0${note.side}\0${note.line}\0${note.placement}`;
    byKey.set(slotKey, note);
    if (byKey.size >= MAX_NOTES_PER_PATCHSET) break;
  }
  return sortNotes([...byKey.values()]);
}

function normalizeComments(value: unknown, patchset: string): ReviewComment[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.reduce<ReviewComment[]>((comments, item) => {
    const comment = normalizeComment(item, patchset);
    if (!comment || seen.has(comment.id)) return comments;
    seen.add(comment.id);
    comments.push(comment);
    return comments;
  }, []);
}

function isSafeContentHash(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 160
    && /^[A-Za-z0-9][A-Za-z0-9:_-]*$/.test(value);
}

function normalizeReviewedFileHashes(value: unknown, reviewedPaths: readonly string[]): Record<string, string> {
  if (!isObject(value)) return {};
  const reviewedSet = new Set(reviewedPaths);
  const result: Record<string, string> = {};
  for (const [filePath, hash] of Object.entries(value)) {
    if (!isSafeRepositoryPath(filePath) || !reviewedSet.has(filePath) || !isSafeContentHash(hash)) continue;
    result[filePath] = hash;
  }
  return result;
}

function normalizePatchsets(value: unknown): Record<string, ReviewPatchsetState> {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([patchset]) => isSafeKey(patchset))
    .map(([patchset, entry]) => {
      const candidate = isObject(entry) ? entry : {};
      const revision = typeof candidate.revision === 'number'
        && Number.isInteger(candidate.revision)
        && candidate.revision >= 0
        ? candidate.revision
        : 0;
      const notes = normalizeNotes(candidate.notes);
      const reviewedPaths = uniquePaths(candidate.reviewedPaths);
      const reviewedSet = new Set(reviewedPaths);
      const unreviewedPaths = uniquePaths(candidate.unreviewedPaths).filter(filePath => !reviewedSet.has(filePath));
      const reviewedFileHashes = normalizeReviewedFileHashes(candidate.reviewedFileHashes, reviewedPaths);
      return [patchset, {
        comments: normalizeComments(candidate.comments, patchset),
        ...(notes.length > 0 ? { notes } : {}),
        ...(Object.keys(reviewedFileHashes).length > 0 ? { reviewedFileHashes } : {}),
        reviewedPaths,
        revision,
        ...(unreviewedPaths.length > 0 ? { unreviewedPaths } : {}),
      }];
    }));
}

function normalizeTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || Number.isNaN(Date.parse(trimmed))) return undefined;
  return trimmed;
}

function normalizeReviews(value: unknown): ReviewStateMap {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([reviewId]) => isSafeKey(reviewId))
    .map(([reviewId, entry]) => {
      const candidate = isObject(entry) ? entry : {};
      const lastAccessedAt = normalizeTimestamp(candidate.lastAccessedAt);
      return [reviewId, {
        ...(lastAccessedAt ? { lastAccessedAt } : {}),
        patchsets: normalizePatchsets(candidate.patchsets),
      }];
    }));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class ReviewStateStore {
  file: string;
  now: () => number;
  retentionMs: number;
  seedReviews: ReviewStateMap;
  writeJson: (file: string, value: unknown) => void;
  state: ReviewState | null;

  constructor(configDir: string, options: ReviewStateStoreOptions = {}) {
    this.file = options.file || storageLayout.reviewStateFile(configDir);
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.retentionMs = typeof options.retentionMs === 'number' && Number.isFinite(options.retentionMs) && options.retentionMs > 0
      ? options.retentionMs
      : DEFAULT_REVIEW_RETENTION_MS;
    this.seedReviews = normalizeReviews(options.seedReviews);
    this.writeJson = typeof options.writeJson === 'function'
      ? options.writeJson
      : (file, value) => atomicWriteJson(file, value, { trailingNewline: true });
    this.state = null;
  }

  readState(): ReviewState {
    try {
      if (!fs.existsSync(this.file)) return { reviews: {} };
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { reviews: normalizeReviews(isObject(parsed) ? parsed.reviews : undefined) };
    } catch (error: unknown) {
      console.warn(
        'Failed to read Farming review state:',
        error instanceof Error ? error.message : error,
      );
      return { reviews: {} };
    }
  }

  ensureState(): ReviewState {
    if (!this.state) this.state = this.readState();
    return this.state;
  }

  initialPatchsetState(reviewId: string, patchset: string): ReviewPatchsetState {
    const review = ownValue(this.seedReviews, reviewId);
    const patchsets = review?.patchsets;
    return ownValue(patchsets, patchset) || { comments: [], reviewedPaths: [], revision: 0 };
  }

  getPatchsetState(reviewId: string, patchset: string): ReviewPatchsetState {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset)) throw new TypeError('reviewId and patchset are required');
    const state = this.ensureState();
    const review = ownValue(state.reviews, reviewId);
    const patchsets = review?.patchsets;
    const stored = ownValue(patchsets, patchset);
    return clone(stored || this.initialPatchsetState(reviewId, patchset));
  }

  getReviewedPathsForPatchset(
    reviewId: string,
    patchset: string,
    files?: ReadonlyArray<{ contentHash?: unknown; path?: unknown }>,
  ): { reviewedPaths: string[]; revision: number } {
    const current = this.getPatchsetState(reviewId, patchset);
    if (!Array.isArray(files) || files.length === 0) {
      return { reviewedPaths: current.reviewedPaths, revision: current.revision };
    }
    const validFiles: Array<{ contentHash: string; path: string }> = [];
    for (const item of files) {
      if (!item || !isSafeRepositoryPath(item.path) || !isSafeContentHash(item.contentHash)) continue;
      validFiles.push({ contentHash: item.contentHash, path: item.path });
    }
    if (validFiles.length === 0) {
      return { reviewedPaths: current.reviewedPaths, revision: current.revision };
    }
    const explicitReviewed = new Set(current.reviewedPaths);
    const explicitUnreviewed = new Set(current.unreviewedPaths || []);
    const inheritedHashesByPath = new Map<string, Set<string>>();
    const state = this.ensureState();
    const review = ownValue(state.reviews, reviewId) || ownValue(this.seedReviews, reviewId);
    if (review?.patchsets) {
      for (const patchsetState of Object.values(review.patchsets)) {
        if (!patchsetState?.reviewedFileHashes) continue;
        const reviewedSet = new Set(patchsetState.reviewedPaths || []);
        for (const [filePath, hash] of Object.entries(patchsetState.reviewedFileHashes)) {
          if (!reviewedSet.has(filePath) || !isSafeContentHash(hash)) continue;
          let hashes = inheritedHashesByPath.get(filePath);
          if (!hashes) {
            hashes = new Set<string>();
            inheritedHashesByPath.set(filePath, hashes);
          }
          hashes.add(hash);
        }
      }
    }
    const resolved = new Set(explicitReviewed);
    for (const { contentHash, path: filePath } of validFiles) {
      if (explicitReviewed.has(filePath) || explicitUnreviewed.has(filePath)) continue;
      if (inheritedHashesByPath.get(filePath)?.has(contentHash)) {
        resolved.add(filePath);
      }
    }
    return {
      reviewedPaths: [...resolved],
      revision: current.revision,
    };
  }

  setFileReviewedGerrit({
    contentHash,
    reviewId,
    patchset,
    path: filePath,
    reviewed,
  }: {
    contentHash?: unknown;
    reviewId: string;
    patchset: string;
    path: string;
    reviewed: boolean;
  }): { changed: boolean; state: ReviewPatchsetState } {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset) || !isSafeRepositoryPath(filePath) || typeof reviewed !== 'boolean') {
      throw new TypeError('invalid review status request');
    }
    const normalizedHash = isSafeContentHash(contentHash) ? contentHash : undefined;

    const current = this.getPatchsetState(reviewId, patchset);
    const reviewedPaths = new Set(current.reviewedPaths);
    const unreviewedPaths = new Set(current.unreviewedPaths || []);
    const reviewedFileHashes: Record<string, string> = { ...(current.reviewedFileHashes || {}) };
    const alreadyReviewed = reviewedPaths.has(filePath);
    const alreadyExplicitlyUnreviewed = unreviewedPaths.has(filePath);

    if (reviewed) {
      const hashChanged = normalizedHash !== undefined && reviewedFileHashes[filePath] !== normalizedHash;
      if (alreadyReviewed && !alreadyExplicitlyUnreviewed && !hashChanged) {
        return { changed: false, state: current };
      }
      reviewedPaths.add(filePath);
      unreviewedPaths.delete(filePath);
      if (normalizedHash) reviewedFileHashes[filePath] = normalizedHash;
    } else {
      const state = this.ensureState();
      const review = ownValue(state.reviews, reviewId) || ownValue(this.seedReviews, reviewId);
      const hasOtherPatchsetHash = Boolean(
        review?.patchsets && Object.entries(review.patchsets).some(([psKey, psState]) => (
          psKey !== patchset
          && Boolean(psState?.reviewedFileHashes?.[filePath])
          && (psState?.reviewedPaths || []).includes(filePath)
        )),
      );
      const needsExplicitUnreview = alreadyReviewed || normalizedHash !== undefined || hasOtherPatchsetHash;
      if (!alreadyReviewed && (!needsExplicitUnreview || alreadyExplicitlyUnreviewed)) {
        return { changed: false, state: current };
      }
      reviewedPaths.delete(filePath);
      delete reviewedFileHashes[filePath];
      if (needsExplicitUnreview) {
        unreviewedPaths.add(filePath);
      }
    }

    const next: ReviewPatchsetState = {
      comments: current.comments,
      ...(current.notes?.length ? { notes: current.notes } : {}),
      ...(Object.keys(reviewedFileHashes).length > 0 ? { reviewedFileHashes } : {}),
      reviewedPaths: [...reviewedPaths],
      revision: current.revision + 1,
      ...(unreviewedPaths.size > 0 ? { unreviewedPaths: [...unreviewedPaths] } : {}),
    };
    this.writePatchsetState(reviewId, patchset, next);
    return { changed: true, state: clone(next) };
  }

  getNotes(reviewId: string, patchset: string, filePath?: string): ReviewNote[] {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset)) throw new TypeError('reviewId and patchset are required');
    if (filePath !== undefined && filePath !== '' && !isSafeRepositoryPath(filePath)) {
      throw new TypeError('invalid file path');
    }
    const notes = this.getPatchsetState(reviewId, patchset).notes || [];
    return filePath ? notes.filter(note => note.path === filePath) : notes;
  }

  putNotes({
    reviewId,
    patchset,
    notes,
    mode = 'replace',
    path: targetPath,
    source,
    author,
    summary,
  }: {
    author?: unknown;
    mode?: unknown;
    notes: unknown;
    path?: unknown;
    patchset: string;
    reviewId: string;
    source?: unknown;
    summary?: unknown;
  }): ReviewNote[] {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset)) throw new TypeError('reviewId and patchset are required');
    if (!Array.isArray(notes)) throw new TypeError('notes must be an array');
    const resolvedMode = mode === undefined || mode === '' ? 'replace' : mode;
    if (resolvedMode !== 'replace' && resolvedMode !== 'merge') {
      throw new TypeError('mode must be replace or merge');
    }
    const defaultPath = typeof targetPath === 'string' && targetPath.trim() ? targetPath.trim() : undefined;
    if (defaultPath !== undefined && !isSafeRepositoryPath(defaultPath)) {
      throw new TypeError('invalid file path');
    }
    const nowIso = new Date().toISOString();
    const defaults = {
      author: normalizeNoteMeta(author, MAX_NOTE_META_LENGTH),
      path: defaultPath,
      source: normalizeNoteMeta(source, MAX_NOTE_META_LENGTH),
      summary: normalizeNoteMeta(summary, MAX_NOTE_SUMMARY_LENGTH),
    };
    const incoming = normalizeNotes(notes, defaults).map(note => ({
      ...note,
      updatedAt: note.updatedAt || nowIso,
    }));

    const current = this.getPatchsetState(reviewId, patchset);
    const existing = current.notes || [];
    let merged: ReviewNote[];
    if (resolvedMode === 'merge') {
      const bySlot = new Map<string, ReviewNote>();
      for (const item of existing) {
        bySlot.set(`${item.path}\0${item.side}\0${item.line}\0${item.placement}`, item);
      }
      for (const item of incoming) {
        bySlot.set(`${item.path}\0${item.side}\0${item.line}\0${item.placement}`, item);
      }
      merged = sortNotes([...bySlot.values()]).slice(0, MAX_NOTES_PER_PATCHSET);
    } else {
      const replacedPaths = new Set<string>(incoming.map(item => item.path));
      if (defaultPath) replacedPaths.add(defaultPath);
      const preserved = replacedPaths.size > 0
        ? existing.filter(item => !replacedPaths.has(item.path))
        : [];
      merged = sortNotes([...preserved, ...incoming]).slice(0, MAX_NOTES_PER_PATCHSET);
    }

    const next: ReviewPatchsetState = {
      comments: current.comments,
      ...(merged.length > 0 ? { notes: merged } : {}),
      reviewedPaths: current.reviewedPaths,
      revision: current.revision,
    };
    this.writePatchsetState(reviewId, patchset, next);
    return clone(merged);
  }

  deleteNotes({
    reviewId,
    patchset,
    path: filePath,
    noteId,
  }: {
    noteId?: unknown;
    path?: unknown;
    patchset: string;
    reviewId: string;
  }): ReviewNote[] {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset)) throw new TypeError('reviewId and patchset are required');
    const targetPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : undefined;
    if (targetPath !== undefined && !isSafeRepositoryPath(targetPath)) {
      throw new TypeError('invalid file path');
    }
    const targetId = typeof noteId === 'string' && noteId.trim() ? noteId.trim() : undefined;
    if (targetId !== undefined && !isSafeCommentId(targetId)) {
      throw new TypeError('invalid noteId');
    }
    const current = this.getPatchsetState(reviewId, patchset);
    const existing = current.notes || [];
    if (existing.length === 0) return [];
    const remaining = targetId
      ? existing.filter(note => note.id !== targetId)
      : targetPath
        ? existing.filter(note => note.path !== targetPath)
        : [];
    const next: ReviewPatchsetState = {
      comments: current.comments,
      ...(remaining.length > 0 ? { notes: remaining } : {}),
      reviewedPaths: current.reviewedPaths,
      revision: current.revision,
    };
    this.writePatchsetState(reviewId, patchset, next);
    return clone(remaining);
  }

  getComments(reviewId: string, patchset: string): ReviewComment[] {
    return this.getPatchsetState(reviewId, patchset).comments;
  }

  saveComment({
    reviewId,
    patchset,
    comment,
  }: {
    reviewId: string;
    patchset: string;
    comment: ReviewCommentInput;
  }): ReviewComment {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset)) throw new TypeError('reviewId and patchset are required');
    const normalizedComment = normalizeComment(comment, patchset);
    if (!normalizedComment) throw new TypeError('invalid review comment');

    const current = this.getPatchsetState(reviewId, patchset);
    const existing = current.comments.find(item => item.id === normalizedComment.id);
    if (existing) {
      if (JSON.stringify(existing) === JSON.stringify(normalizedComment)) return clone(existing);
      throw new TypeError('review comment id already exists');
    }
    const next = { ...current, comments: [...current.comments, normalizedComment] };
    this.writePatchsetState(reviewId, patchset, next);
    return clone(normalizedComment);
  }

  deleteComment({
    reviewId,
    patchset,
    commentId,
  }: {
    reviewId: string;
    patchset: string;
    commentId: string;
  }): ReviewComment[] {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset) || !isSafeCommentId(commentId)) {
      throw new TypeError('invalid review comment request');
    }
    const current = this.getPatchsetState(reviewId, patchset);
    if (!current.comments.some(comment => comment.id === commentId)) return clone(current.comments);
    const next = { ...current, comments: current.comments.filter(comment => comment.id !== commentId) };
    this.writePatchsetState(reviewId, patchset, next);
    return clone(next.comments);
  }

  updateCommentStatus({
    reviewId,
    patchset,
    commentId,
    status,
  }: {
    reviewId: string;
    patchset: string;
    commentId: string;
    status: unknown;
  }): ReviewComment {
    if (!isSafeKey(reviewId) || !isSafeKey(patchset) || !isSafeCommentId(commentId) || (status !== 'open' && status !== 'resolved')) {
      throw new TypeError('invalid review comment status request');
    }
    const current = this.getPatchsetState(reviewId, patchset);
    const existing = current.comments.find(comment => comment.id === commentId);
    if (!existing) throw new TypeError('review comment not found');
    if ((existing.status || 'open') === status) return clone(existing);
    const comment: ReviewComment = { ...existing, status };
    const next: ReviewPatchsetState = {
      ...current,
      comments: current.comments.map(item => item.id === commentId ? comment : item),
    };
    this.writePatchsetState(reviewId, patchset, next);
    return clone(comment);
  }

  inheritPatchset({
    reviewId,
    previousPatchset,
    nextPatchset,
    changedPaths,
    preservedAnchors = {},
    replaceExisting = false,
  }: {
    reviewId: string;
    previousPatchset: string;
    nextPatchset: string;
    changedPaths: unknown;
    preservedAnchors?: Record<string, Pick<ReviewComment, 'line' | 'range'>>;
    replaceExisting?: boolean;
  }): ReviewPatchsetState {
    if (!isSafeKey(reviewId) || !isSafeKey(previousPatchset) || !isSafeKey(nextPatchset) || !Array.isArray(changedPaths)) {
      throw new TypeError('invalid review patchset inheritance');
    }
    const state = this.ensureState();
    const review = ownValue(state.reviews, reviewId);
    const existing = review && ownValue(review.patchsets, nextPatchset);
    if (existing && !replaceExisting) return clone(existing);
    const previous = this.getPatchsetState(reviewId, previousPatchset);
    const changed = new Set(uniquePaths(changedPaths));
    const inheritedNotes = (previous.notes || []).filter(note => !changed.has(note.path));
    const inheritedReviewedPaths = previous.reviewedPaths.filter(filePath => !changed.has(filePath));
    const inheritedHashes: Record<string, string> = {};
    if (previous.reviewedFileHashes) {
      for (const filePath of inheritedReviewedPaths) {
        const hash = previous.reviewedFileHashes[filePath];
        if (hash) inheritedHashes[filePath] = hash;
      }
    }
    const next: ReviewPatchsetState = {
      comments: previous.comments.map((comment): ReviewComment => ({
        ...comment,
        patchset: nextPatchset,
        ...(preservedAnchors[comment.id] && !comment.outdated ? preservedAnchors[comment.id] : {}),
        status: comment.status || 'open',
        ...(comment.outdated || (changed.has(comment.path) && !preservedAnchors[comment.id])
          ? { sourcePatchset: comment.sourcePatchset || previousPatchset, outdated: true }
          : {}),
      })),
      ...(inheritedNotes.length > 0 ? { notes: inheritedNotes } : {}),
      ...(Object.keys(inheritedHashes).length > 0 ? { reviewedFileHashes: inheritedHashes } : {}),
      reviewedPaths: inheritedReviewedPaths,
      revision: 0,
    };
    this.writePatchsetState(reviewId, nextPatchset, next);
    return clone(next);
  }

  touchReview(reviewId: string): void {
    if (!isSafeKey(reviewId)) return;
    const currentState = this.ensureState();
    const review = ownValue(currentState.reviews, reviewId);
    if (!review) return;
    const nowMs = this.now();
    const prevMs = review.lastAccessedAt ? Date.parse(review.lastAccessedAt) : NaN;
    if (Number.isFinite(prevMs) && nowMs - prevMs < REVIEW_TOUCH_THROTTLE_MS) return;
    const nextState: ReviewState = {
      reviews: {
        ...currentState.reviews,
        [reviewId]: {
          ...review,
          lastAccessedAt: new Date(nowMs).toISOString(),
        },
      },
    };
    try {
      this.writeJson(this.file, nextState);
      this.state = nextState;
    } catch {
      // Touch updates are best-effort and must never fail read paths.
    }
  }

  deleteReview(reviewId: string): boolean {
    if (!isSafeKey(reviewId)) return false;
    const currentState = this.ensureState();
    if (!ownValue(currentState.reviews, reviewId)) return false;
    const remaining: ReviewStateMap = {};
    for (const [id, entry] of Object.entries(currentState.reviews)) {
      if (id !== reviewId) remaining[id] = entry;
    }
    const nextState: ReviewState = { reviews: remaining };
    this.writeJson(this.file, nextState);
    this.state = nextState;
    return true;
  }

  pruneExpired(maxIdleMs = this.retentionMs): string[] {
    if (!Number.isFinite(maxIdleMs) || maxIdleMs <= 0) return [];
    const currentState = this.ensureState();
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const cutoffMs = nowMs - maxIdleMs;
    const removed: string[] = [];
    const remaining: ReviewStateMap = {};
    let changed = false;

    for (const [reviewId, entry] of Object.entries(currentState.reviews)) {
      if (ownValue(this.seedReviews, reviewId)) {
        remaining[reviewId] = entry;
        continue;
      }
      if (!entry.lastAccessedAt) {
        // Legacy entries without lastAccessedAt get a full retention window from upgrade.
        remaining[reviewId] = { ...entry, lastAccessedAt: nowIso };
        changed = true;
        continue;
      }
      const lastMs = Date.parse(entry.lastAccessedAt);
      if (Number.isFinite(lastMs) && lastMs < cutoffMs) {
        removed.push(reviewId);
        changed = true;
      } else {
        remaining[reviewId] = entry;
      }
    }

    if (changed) {
      const nextState: ReviewState = { reviews: remaining };
      this.writeJson(this.file, nextState);
      this.state = nextState;
    }
    return removed;
  }

  writePatchsetState(
    reviewId: string,
    patchset: string,
    patchsetState: ReviewPatchsetState,
  ): void {
    const currentState = this.ensureState();
    const review = ownValue(currentState.reviews, reviewId) || { patchsets: {} };
    const nextState = {
      reviews: { ...currentState.reviews, [reviewId]: {
        ...review,
        lastAccessedAt: new Date(this.now()).toISOString(),
        patchsets: { ...review.patchsets, [patchset]: patchsetState },
      } },
    };
    this.writeJson(this.file, nextState);
    this.state = nextState;
  }
}

export {
  DEFAULT_REVIEW_RETENTION_MS,
  ReviewStateStore,
  isSafeKey,
  isSafeRepositoryPath,
};
