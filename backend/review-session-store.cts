const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
import { atomicWriteJson } from './atomic-json-store.cjs';
import * as storageLayout from './storage-layout.cjs';

const REVIEW_ID_PATTERN = /^review-[a-f0-9]{32}$/;
const OBJECT_ID_PATTERN = /^[a-f0-9]{40,64}$/;
const DEFAULT_REVIEW_SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const REVIEW_SESSION_TOUCH_THROTTLE_MS = 6 * 60 * 60 * 1000;

type ReviewScope = 'tracked' | 'untracked';
type ReviewSource = 'working-copy' | 'acp';

export interface ReviewCaptureIdentity {
  root: string;
  base: string;
  source?: ReviewSource;
  scope?: ReviewScope;
  paths?: string[];
  modifiedWithinDays?: number;
}

export function reviewCaptureKey(input: ReviewCaptureIdentity): string {
  // Historical ACP captures always had explicit paths. Do not guess provenance
  // for legacy path-limited captures that could belong to either source.
  const source = input.source ?? (input.paths === undefined ? 'working-copy' : 'legacy');
  return JSON.stringify([input.root, input.base, source, input.scope ?? null,
    input.modifiedWithinDays ?? null, input.paths === undefined ? null : [...new Set(input.paths)].sort()]);
}

interface ReviewRevision {
  createdAt: string;
  number: number;
  previousTree?: string;
  tree: string;
}

interface ReviewSession {
  source?: ReviewSource;
  base: string;
  createdAt: string;
  id: string;
  lastAccessedAt?: string;
  modifiedWithinDays?: number;
  paths?: string[];
  revisions: ReviewRevision[];
  root: string;
  scope?: ReviewScope;
  updatedAt: string;
}

interface ReviewSessionState {
  sessions: Record<string, ReviewSession>;
}

interface ReviewSessionStoreOptions {
  file?: string;
  now?: () => number;
  retentionMs?: number;
  writeJson?: (file: string, value: unknown) => void;
}

interface CreateReviewSessionInput {
  source?: ReviewSource;
  base: string;
  createdAt?: string;
  id: string;
  modifiedWithinDays?: number;
  paths?: string[];
  root: string;
  scope?: ReviewScope;
  tree: string;
}

interface AppendReviewRevisionResult {
  added: boolean;
  session: ReviewSession;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function validRevision(value: unknown): value is ReviewRevision {
  return isObject(value)
    && typeof value.tree === 'string'
    && OBJECT_ID_PATTERN.test(value.tree)
    && typeof value.number === 'number'
    && Number.isInteger(value.number)
    && value.number > 0
    && typeof value.createdAt === 'string'
    && (value.previousTree === undefined
      || (typeof value.previousTree === 'string' && OBJECT_ID_PATTERN.test(value.previousTree)));
}

function validStoredPath(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 4096
    && !value.startsWith('/')
    && !value.includes('\0')
    && value.split(/[\\/]/).every(segment => segment && segment !== '.' && segment !== '..');
}

function validSession(value: unknown): value is ReviewSession {
  return isObject(value)
    && typeof value.id === 'string'
    && REVIEW_ID_PATTERN.test(value.id)
    && typeof value.root === 'string'
    && path.isAbsolute(value.root)
    && typeof value.base === 'string'
    && OBJECT_ID_PATTERN.test(value.base)
    && typeof value.createdAt === 'string'
    && typeof value.updatedAt === 'string'
    && (value.lastAccessedAt === undefined || typeof value.lastAccessedAt === 'string')
    && (value.source === undefined || value.source === 'working-copy' || value.source === 'acp')
    && (value.scope === undefined || value.scope === 'tracked' || value.scope === 'untracked')
    && (value.modifiedWithinDays === undefined || (
      typeof value.modifiedWithinDays === 'number'
      && Number.isInteger(value.modifiedWithinDays)
      && value.modifiedWithinDays >= 1
      && value.modifiedWithinDays <= 3650
    ))
    && (value.paths === undefined || (
      Array.isArray(value.paths)
      && value.paths.length <= 256
      && value.paths.every(validStoredPath)
    ))
    && Array.isArray(value.revisions)
    && value.revisions.length > 0
    && value.revisions.every(validRevision);
}

function normalizeState(value: unknown): ReviewSessionState {
  const sessions = isObject(value) && isObject(value.sessions)
    ? value.sessions
    : {};
  return {
    sessions: Object.fromEntries(Object.entries(sessions)
      .filter((entry): entry is [string, ReviewSession] => {
        const [id, session] = entry;
        return REVIEW_ID_PATTERN.test(id) && validSession(session) && session.id === id;
      })),
  };
}

class ReviewSessionStore {
  file: string;
  now: () => number;
  retentionMs: number;
  writeJson: (file: string, value: unknown) => void;
  state: ReviewSessionState | null;

  constructor(configDir: string, options: ReviewSessionStoreOptions = {}) {
    this.file = options.file || storageLayout.reviewSessionsFile(configDir);
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.retentionMs = typeof options.retentionMs === 'number' && Number.isFinite(options.retentionMs) && options.retentionMs > 0
      ? options.retentionMs
      : DEFAULT_REVIEW_SESSION_RETENTION_MS;
    this.writeJson = typeof options.writeJson === 'function'
      ? options.writeJson
      : (file, value) => atomicWriteJson(file, value, { trailingNewline: true });
    this.state = null;
  }

  ensureState(): ReviewSessionState {
    if (this.state) return this.state;
    try {
      this.state = fs.existsSync(this.file)
        ? normalizeState(JSON.parse(fs.readFileSync(this.file, 'utf8')))
        : { sessions: {} };
    } catch (error: unknown) {
      console.warn(
        'Failed to read Farming review sessions:',
        error instanceof Error ? error.message : error,
      );
      this.state = { sessions: {} };
    }
    return this.state;
  }

  newId(): string {
    return `review-${crypto.randomUUID().replace(/-/g, '')}`;
  }

  get(reviewId: string): ReviewSession | null {
    if (!REVIEW_ID_PATTERN.test(reviewId)) return null;
    const session = this.ensureState().sessions[reviewId];
    return session ? clone(session) : null;
  }

  findForCapture(identity: ReviewCaptureIdentity, tree?: string): ReviewSession | null {
    const key = reviewCaptureKey(identity);
    const session = Object.values(this.ensureState().sessions)
      .filter(candidate => reviewCaptureKey(candidate) === key
        && (tree === undefined || candidate.revisions.some(revision => revision.tree === tree)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))[0];
    return session ? clone(session) : null;
  }

  create({
    id,
    root,
    base,
    tree,
    scope,
    modifiedWithinDays,
    paths,
    source,
    createdAt = new Date(this.now()).toISOString(),
  }: CreateReviewSessionInput): ReviewSession {
    if (!REVIEW_ID_PATTERN.test(id) || !path.isAbsolute(root) || !OBJECT_ID_PATTERN.test(base) || !OBJECT_ID_PATTERN.test(tree)) {
      throw new TypeError('invalid review session');
    }
    const currentState = this.ensureState();
    if (currentState.sessions[id]) throw new TypeError('review session already exists');
    const session = {
      base,
      createdAt,
      id,
      lastAccessedAt: createdAt,
      revisions: [{ createdAt, number: 1, tree }],
      root,
      ...(source ? { source } : {}),
      ...(scope === 'tracked' || scope === 'untracked' ? { scope } : {}),
      ...(Number.isInteger(modifiedWithinDays) ? { modifiedWithinDays } : {}),
      ...(Array.isArray(paths) ? { paths: [...paths] } : {}),
      updatedAt: createdAt,
    };
    const nextState = {
      sessions: { ...currentState.sessions, [id]: session },
    };
    this.writeJson(this.file, nextState);
    this.state = nextState;
    return clone(session);
  }

  appendRevision(
    reviewId: string,
    tree: string,
    createdAt = new Date(this.now()).toISOString(),
  ): AppendReviewRevisionResult {
    if (!OBJECT_ID_PATTERN.test(tree)) throw new TypeError('invalid review revision');
    const currentState = this.ensureState();
    const currentSession = currentState.sessions[reviewId];
    if (!currentSession) throw new TypeError('review session not found');
    const previous = currentSession.revisions[currentSession.revisions.length - 1];
    if (previous.tree === tree) return { added: false, session: clone(currentSession) };
    const nextSession = {
      ...currentSession,
      lastAccessedAt: createdAt,
      revisions: [...currentSession.revisions, {
        createdAt,
        number: previous.number + 1,
        previousTree: previous.tree,
        tree,
      }],
      updatedAt: createdAt,
    };
    const nextState = {
      sessions: { ...currentState.sessions, [reviewId]: nextSession },
    };
    this.writeJson(this.file, nextState);
    this.state = nextState;
    return { added: true, session: clone(nextSession) };
  }

  touch(reviewId: string): void {
    if (!REVIEW_ID_PATTERN.test(reviewId)) return;
    const currentState = this.ensureState();
    const currentSession = currentState.sessions[reviewId];
    if (!currentSession) return;
    const nowMs = this.now();
    const prevStr = currentSession.lastAccessedAt || currentSession.updatedAt || currentSession.createdAt;
    const prevMs = Date.parse(prevStr);
    if (Number.isFinite(prevMs) && nowMs - prevMs < REVIEW_SESSION_TOUCH_THROTTLE_MS) return;
    const nextState: ReviewSessionState = {
      sessions: {
        ...currentState.sessions,
        [reviewId]: {
          ...currentSession,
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

  pruneExpired(maxIdleMs = this.retentionMs): ReviewSession[] {
    if (!Number.isFinite(maxIdleMs) || maxIdleMs <= 0) return [];
    const currentState = this.ensureState();
    const cutoffMs = this.now() - maxIdleMs;
    const removed: ReviewSession[] = [];
    const remaining: Record<string, ReviewSession> = {};

    for (const [id, session] of Object.entries(currentState.sessions)) {
      const lastActivity = session.lastAccessedAt || session.updatedAt || session.createdAt;
      const lastMs = Date.parse(lastActivity);
      if (Number.isFinite(lastMs) && lastMs < cutoffMs) {
        removed.push(clone(session));
      } else {
        remaining[id] = session;
      }
    }

    if (removed.length > 0) {
      const nextState: ReviewSessionState = { sessions: remaining };
      this.writeJson(this.file, nextState);
      this.state = nextState;
    }
    return removed;
  }
}

export {
  DEFAULT_REVIEW_SESSION_RETENTION_MS,
  OBJECT_ID_PATTERN,
  REVIEW_ID_PATTERN,
  ReviewSessionStore,
};
