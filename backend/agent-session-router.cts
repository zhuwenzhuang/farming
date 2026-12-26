import {
  isSafeSessionId,
  normalizeProvider,
  paginateAgentSessions,
  searchAgentSessions,
} from './agent-session-history.cjs';
import type { AgentSession } from './agent-session-history.cjs';
const os = require('os') as typeof import('os');
import { mainPageAgentSessionFromKey, mainPageAgentSessionKey } from './main-page-session.cjs';
import {
  canonicalProviderSessionKey,
  historySessionProjectId,
  isOtherHistoryDirectory,
} from '../shared/provider-session-identity.js';
import { availableSessionTags, normalizeSessionTags, parseSessionDisplayPatch, sessionCuration, type SessionDisplayPatch } from '../shared/session-curation.js';
import { manageSessionTags } from './session-curation-service.cjs';
import type { Router as ExpressRouterLike } from 'express';

const express = require('express');

interface AgentSessionDisplayRecord {
  sessionTags?: string[];
  sessionNote?: string;
  curatedUpdatedAt?: number;
  displayPinned?: unknown;
  providerSessionKey?: unknown;
}

interface AgentSessionRouterSettings {
  projectNames: Record<string, string>;
  searchTimeoutMs: number;
}

type MainPageSessionRecordPatch = {
  provider: string;
  providerHomeId: string;
  providerSessionId: string;
  providerSessionKey: string;
};

interface AgentSessionRouterPort {
  // Success means Provider Archive and main-page membership removal committed
  // inside the same exact-Session admission.
  archiveSession(provider: string, sessionId: string, providerHomeId: string): Promise<{
    error?: string;
    status?: number;
  }>;
  // Success means Provider Unarchive and main-page membership restoration
  // committed inside the same exact-Session admission.
  unarchiveSession(
    provider: string,
    sessionId: string,
    providerHomeId: string,
    commitMainPageMembership: () => void,
  ): Promise<{
    error?: string;
    status?: number;
  }>;
  getMainPageSessionKeys(): string[];
  getSettings(): AgentSessionRouterSettings;
  invalidate(): void;
  listDisplayRecords(): readonly AgentSessionDisplayRecord[];
  listSessions(signal?: AbortSignal): Promise<AgentSession[]>;
  historyPage?(waitForRefresh: boolean): AgentSession[] | null;
  recentHistory?(): Promise<AgentSession[]>;
  publishStateMetadata(state: { mainPageSessionKeys: string[] }): void;
  rememberMainPageSessionKey(sessionKey: string, patch: MainPageSessionRecordPatch): void;
  removeMainPageSessionKeys(sessionKeys: readonly string[]): void;
  searchSessions?: (
    sessions: readonly AgentSession[],
    query: string,
    options: { limit: number; project?: string; projectNames: Record<string, string>; syncBudgetMs?: number },
  ) => Promise<{
    query: string;
    scope: string;
    sessions: AgentSession[];
    total: number;
  }>;
  setProviderSessionDisplayState(sessionKey: string, patch: SessionDisplayPatch): void;
  sessionExists?: (provider: string, sessionId: string, providerHomeId: string) => Promise<boolean>;
}

interface ExpressRequest {
  body?: Record<string, unknown>;
  params: Record<string, string>;
  query: Record<string, unknown>;
}

interface ExpressResponse {
  readonly writableEnded: boolean;
  once(event: 'close', listener: () => void): void;
  json(value: unknown): ExpressResponse;
  setHeader(name: string, value: string): void;
  status(code: number): ExpressResponse;
}

type ExpressHandler = (
  request: ExpressRequest,
  response: ExpressResponse,
) => void | Promise<void>;

type ExpressMiddleware = (
  request: ExpressRequest,
  response: ExpressResponse,
  next: (error?: unknown) => void,
) => void;

interface ExpressRouter {
  get(path: string, handler: ExpressHandler): ExpressRouter;
  patch(path: string, parser: ExpressMiddleware, handler: ExpressHandler): ExpressRouter;
  post(path: string, parser: ExpressMiddleware, handler: ExpressHandler): ExpressRouter;
}

interface ExpressFactory {
  Router(): ExpressRouter;
  json(): ExpressMiddleware;
}

interface AgentSessionRouterError extends Error {
  code?: string;
}

const expressFactory = express as ExpressFactory;

function caughtError(error: unknown): AgentSessionRouterError {
  if (error instanceof Error) return error as AgentSessionRouterError;
  const normalized = new Error(String(error)) as AgentSessionRouterError;
  if (error && typeof error === 'object') Object.assign(normalized, error);
  return normalized;
}

function providerSessionDisplayStates(
  records: readonly AgentSessionDisplayRecord[],
): Map<string, AgentSessionDisplayRecord> {
  const states = new Map<string, AgentSessionDisplayRecord>();
  for (const record of records) {
    if (typeof record.providerSessionKey === 'string' && record.providerSessionKey) {
      states.set(record.providerSessionKey, record);
    }
  }
  return states;
}

function applyProviderSessionDisplayStates(
  sessions: readonly AgentSession[],
  records: readonly AgentSessionDisplayRecord[],
): AgentSession[] {
  const displayStateByKey = providerSessionDisplayStates(records);
  return sessions.map(session => {
    const key = mainPageAgentSessionKey(session.provider, session.id, session.providerHomeId);
    const displayState = displayStateByKey.get(key);
    return {
      ...session,
      ...(typeof displayState?.displayPinned === 'boolean' ? { pinned: displayState.displayPinned } : {}),
      ...sessionCuration(displayState),
    };
  });
}

function withSearchTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('Agent search timed out') as AgentSessionRouterError;
      error.code = 'ETIMEDOUT';
      reject(error);
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function createAgentSessionRouter(service: AgentSessionRouterPort): ExpressRouterLike {
  const router = expressFactory.Router();

  // Only the History view opts in. Publish an early page while slower Homes
  // finish, then let its follow-up request join the same authoritative scan.
  async function historyList(mode: 'recent' | 'complete' | 'page', signal: AbortSignal) {
    if (mode !== 'recent') {
      const cached = service.historyPage?.(mode === 'complete');
      if (cached) return { sessions: cached, partial: false };
    }
    const scan = service.listSessions(signal);
    if (mode !== 'recent' || !service.recentHistory) return { sessions: await scan, partial: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        scan,
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 250); }),
      ]);
      if (result) return { sessions: result, partial: false };
      const rows = await service.recentHistory();
      return rows.length ? { sessions: rows, partial: true } : { sessions: await scan, partial: false };
    } finally {
      clearTimeout(timer);
    }
  }

  router.get('/agent-sessions', async (req, res) => {
    const reader = new AbortController();
    res.once('close', () => {
      // A normally completed partial page still needs the shared scan.
      if (!res.writableEnded) reader.abort();
    });
    try {
      res.setHeader('Cache-Control', 'no-store');
      const requestedLimit = Number(req.query.limit);
      const limit = Number.isFinite(requestedLimit) ? Math.max(0, Math.min(1000, requestedLimit)) : 60;
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : '';
      if (req.query.force === '1') service.invalidate();
      const mode = req.query.history;
      const history = (mode === 'recent' || (req.query.force !== '1' && (mode === 'complete' || mode === 'page')))
        ? await historyList(mode, reader.signal) : null;
      const rows = history?.sessions ?? await service.listSessions(reader.signal);
      if (reader.signal.aborted) return;
      const allSessions = applyProviderSessionDisplayStates(rows, service.listDisplayRecords());
      const projectMap = new Map<string, { updatedAt: number; count: number; other?: boolean }>();
      if (history && !cursor && !req.query.project) {
        const homeDir = os.homedir();
        for (const session of allSessions) {
          const id = historySessionProjectId(session);
          const ts = Date.parse(session.updatedAt || session.createdAt || '') || 0;
          const existing = projectMap.get(id);
          if (!existing) {
            const other = isOtherHistoryDirectory(id, homeDir);
            projectMap.set(id, { updatedAt: ts, count: 1, ...(other ? { other: true } : {}) });
          } else {
            existing.count += 1;
            if (ts > existing.updatedAt) existing.updatedAt = ts;
          }
        }
      }
      const availableTags = availableSessionTags(allSessions);
      let tags: string[];
      try {
        tags = normalizeSessionTags([req.query.tag, req.query.tags].flatMap(value => typeof value === 'string' && value ? value.split(',') : []));
      } catch (caught) {
        res.status(400).json({ error: caughtError(caught).message });
        return;
      }
      const requestedProject = typeof req.query.project === 'string' ? req.query.project : '';
      const sessions = allSessions.filter(session => (!requestedProject || historySessionProjectId(session) === requestedProject)
        && tags.every(tag => session.tags?.includes(tag))
        && (req.query.hasNote !== '1' || Boolean(session.note))
        && (req.query.curated !== '1' || Boolean(session.tags?.length || session.note)));
      const page = paginateAgentSessions(sessions, { limit: Math.max(1, limit), cursor });
      if (page.invalidCursor) {
        res.status(400).json({ error: 'Invalid Agent session cursor' });
        return;
      }
      res.json({
        sessions: page.sessions,
        ...(history?.partial ? { partial: true } : {}),
        ...(projectMap.size ? { projects: [...projectMap].map(([id, info]) => ({ id, ...info })) } : {}),
        availableTags,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        total: sessions.length,
      });
    } catch (caught) {
      if (reader.signal.aborted) return;
      const error = caughtError(caught);
      console.error('Failed to read agent sessions:', error);
      res.status(500).json({ error: error.message || 'Failed to read agent sessions' });
    }
  });

  router.get('/agent-sessions/search', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const requestedProject = typeof req.query.project === 'string' ? req.query.project : '';
      const requestedLimit = Number(req.query.limit);
      const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(1000, requestedLimit)) : 100;
      const settings = service.getSettings();
      if (req.query.force === '1') service.invalidate();
      const timeoutMs = Number(settings.searchTimeoutMs) || 10_000;
      const startedAt = Date.now();
      const cachedInventory = req.query.force !== '1' ? service.historyPage?.(false) ?? null : null;
      const inventory = cachedInventory ?? await withSearchTimeout(
        service.listSessions(),
        timeoutMs,
      );
      const decorated = applyProviderSessionDisplayStates(inventory, service.listDisplayRecords());
      const remainingMs = Math.max(250, timeoutMs - (Date.now() - startedAt));
      const result = service.searchSessions
        ? await withSearchTimeout(
            service.searchSessions(decorated, query, {
              limit,
              ...(requestedProject ? { project: requestedProject } : {}),
              projectNames: settings.projectNames,
              syncBudgetMs: Math.min(1_500, Math.max(250, Math.floor(remainingMs * 0.5))),
            }),
            remainingMs,
          )
        : searchAgentSessions(
            requestedProject
              ? decorated.filter(session => historySessionProjectId(session) === requestedProject)
              : decorated,
            query,
            {
              limit,
              projectNames: settings.projectNames,
            },
          );
      res.json({
        ...result,
        sessions: result.sessions,
      });
    } catch (caught) {
      const error = caughtError(caught);
      if (error?.code === 'ETIMEDOUT') {
        res.status(504).json({ error: error.message });
        return;
      }
      console.error('Failed to search agent sessions:', error);
      res.status(500).json({ error: error.message || 'Failed to search Agent sessions' });
    }
  });

  router.patch('/agent-sessions/:provider/:sessionId', expressFactory.json(), (req, res) => {
    const provider = normalizeProvider(req.params.provider);
    const sessionId = String(req.params.sessionId || '').trim();
    const providerHomeId = String(req.body?.providerHomeId || 'default').trim() || 'default';
    if (!provider || !isSafeSessionId(sessionId) || !/^[A-Za-z0-9._-]+$/.test(providerHomeId)) {
      res.status(400).json({ error: 'Invalid Agent session' });
      return;
    }
    const sessionKey = mainPageAgentSessionKey(provider, sessionId, providerHomeId);
    try {
      const patch = parseSessionDisplayPatch(req.body);
      service.setProviderSessionDisplayState(sessionKey, patch);
      const record = providerSessionDisplayStates(service.listDisplayRecords()).get(sessionKey);
      res.json({ sessionKey, pinned: patch.pinned ?? (typeof record?.displayPinned === 'boolean' ? record.displayPinned : false), ...sessionCuration(record) });
    } catch (caught) {
      res.status(400).json({ error: caughtError(caught).message });
    }
  });

  router.post('/agent-sessions/tags/manage', expressFactory.json(), async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await manageSessionTags(service, req.body || {}));
    } catch (caught) {
      res.status(400).json({ error: caughtError(caught).message });
    }
  });

  router.post('/agent-sessions/:provider/:sessionId/archive', expressFactory.json(), async (req, res) => {
    const provider = normalizeProvider(req.params.provider);
    const sessionId = String(req.params.sessionId || '').trim();
    const providerHomeId = String(req.body?.providerHomeId || 'default').trim() || 'default';
    if (!provider || !isSafeSessionId(sessionId) || !/^[A-Za-z0-9._-]+$/.test(providerHomeId)) {
      res.status(400).json({ error: 'Invalid Agent session' });
      return;
    }

    try {
      const archived = await service.archiveSession(provider, sessionId, providerHomeId);
      if (archived.error) {
        const status = Number(archived.status);
        res.status(Number.isInteger(status) && status >= 400 && status < 600 ? status : 409).json({
          error: archived.error,
        });
        return;
      }

      const sessionKey = mainPageAgentSessionKey(provider, sessionId, providerHomeId);
      const mainPageSessionKeys = service.getMainPageSessionKeys();
      service.invalidate();
      res.json({ success: true, sessionKey, mainPageSessionKeys });
      service.publishStateMetadata({ mainPageSessionKeys });
    } catch (caught) {
      const error = caughtError(caught);
      console.error('Failed to archive Agent session:', error);
      res.status(500).json({ error: error.message || 'Failed to archive Agent session' });
    }
  });

  router.post('/agent-sessions/:provider/:sessionId/unarchive', expressFactory.json(), async (req, res) => {
    const provider = normalizeProvider(req.params.provider);
    const sessionId = String(req.params.sessionId || '').trim();
    const providerHomeId = String(req.body?.providerHomeId || 'default').trim() || 'default';
    if (!provider || !isSafeSessionId(sessionId) || !/^[A-Za-z0-9._-]+$/.test(providerHomeId)) {
      res.status(400).json({ error: 'Invalid Agent session' });
      return;
    }

    try {
      const sessionKey = mainPageAgentSessionKey(provider, sessionId, providerHomeId);
      const unarchived = await service.unarchiveSession(provider, sessionId, providerHomeId, () => {
        service.rememberMainPageSessionKey(sessionKey, {
          provider,
          providerSessionId: sessionId,
          providerSessionKey: sessionKey,
          providerHomeId,
        });
      });
      if (unarchived.error) {
        const status = Number(unarchived.status);
        res.status(Number.isInteger(status) && status >= 400 && status < 600 ? status : 409).json({
          error: unarchived.error,
        });
        return;
      }

      const mainPageSessionKeys = service.getMainPageSessionKeys();
      service.invalidate();
      res.json({ success: true, sessionKey, mainPageSessionKeys });
      service.publishStateMetadata({ mainPageSessionKeys });
    } catch (caught) {
      const error = caughtError(caught);
      console.error('Failed to unarchive Agent session:', error);
      res.status(500).json({ error: error.message || 'Failed to unarchive Agent session' });
    }
  });

  router.post('/main-page-agent-sessions', expressFactory.json(), (req, res) => {
    const operation = typeof req.body?.operation === 'string' ? req.body.operation : '';
    const requestedKeys = Array.isArray(req.body?.sessionKeys) ? req.body.sessionKeys : [];
    // A client may still hold a pre-v2 spelling, so dedupe by the exact tuple
    // rather than by the received string.
    const sessionKeys = [...new Set(
      requestedKeys
        .map(key => canonicalProviderSessionKey(key))
        .filter(Boolean),
    )];
    if (
      !['add', 'remove'].includes(operation)
      || sessionKeys.length === 0
      || sessionKeys.length > 50
      || sessionKeys.some(key => !mainPageAgentSessionFromKey(key))
    ) {
      res.status(400).json({ error: 'A valid main-page Agent session mutation is required' });
      return;
    }

    if (operation === 'add') {
      [...sessionKeys].reverse().forEach(sessionKey => {
        const session = mainPageAgentSessionFromKey(sessionKey);
        if (!session) return;
        service.rememberMainPageSessionKey(sessionKey, {
          provider: session.provider,
          providerSessionId: session.sessionId,
          providerSessionKey: sessionKey,
          providerHomeId: session.providerHomeId || 'default',
        });
      });
    } else {
      service.removeMainPageSessionKeys(sessionKeys);
    }

    const mainPageSessionKeys = service.getMainPageSessionKeys();
    service.invalidate();
    res.json({ success: true, mainPageSessionKeys });
    service.publishStateMetadata({ mainPageSessionKeys });
  });

  return router as unknown as ExpressRouterLike;
}

export {
  createAgentSessionRouter,
  type AgentSessionRouterPort,
};
