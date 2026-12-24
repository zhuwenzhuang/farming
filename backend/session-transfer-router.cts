'use strict';

import {
  normalizeOfflineTranscriptProvider,
  OfflineTranscriptError,
  TranscriptUnchanged,
  readOfflineSessionTranscript,
  type OfflineTranscriptProvider,
} from './session-offline-transcript.cjs';
import {
  isSafeProviderHomeId,
  type TransferArtifactRole,
} from './session-transfer-adapters.cjs';
import {
  SessionTransferStore,
  TransferConflictError,
  type PullNegotiateRequest,
  type PushNegotiateRequest,
} from './session-transfer-store.cjs';

import type { Router as ExpressRouterLike } from 'express';
const express = require('express');

interface ExpressRequest {
  authAccessMode?: 'owner' | 'read-only' | 'none';
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
  params: Record<string, string>;
  query: Record<string, unknown>;
}

interface ExpressResponse {
  end(body?: Buffer | string): void;
  json(value: unknown): ExpressResponse;
  setHeader(name: string, value: string): void;
  status(code: number): ExpressResponse;
}

type ExpressMiddleware = (
  req: ExpressRequest,
  res: ExpressResponse,
  next: (error?: unknown) => void,
) => void;

type ExpressHandler = (req: ExpressRequest, res: ExpressResponse) => void | Promise<void>;

interface ExpressRouter {
  delete(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
  get(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
  post(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
  put(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
}

interface ExpressFactory {
  Router(): ExpressRouter;
  json(options?: { limit?: string }): ExpressMiddleware;
  raw(options?: { limit?: string; type?: string | string[] }): ExpressMiddleware;
}

const expressFactory = express as ExpressFactory;

export interface SessionTransferRouterOptions {
  observeHistory?: (provider: string, homeId: string, home: string, sessionId: string, cwd: string) => Promise<unknown>;
  getSessionCuration?: (provider: OfflineTranscriptProvider, sessionId: string, providerHomeId: string) => { tags: string[]; note: string };
  authEnabled: () => boolean;
  store: SessionTransferStore;
  resolveProviderHome: (provider: OfflineTranscriptProvider, providerHomeId: string) => {
    ok: boolean;
    providerHomeId: string;
    providerHomePath: string;
    error?: string;
    status?: number;
  };
}

function headerString(headers: Record<string, string | string[] | undefined>, name: string): string {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return typeof value === 'string' ? value.trim() : '';
}

function sendTransferError(res: ExpressResponse, caught: unknown): void {
  if (caught instanceof TransferConflictError) {
    res.status(caught.status).json({
      error: caught.message,
      reason: caught.reason,
      ...(caught.details ? { details: caught.details } : {}),
    });
    return;
  }
  const message = caught instanceof Error ? caught.message : String(caught);
  res.status(500).json({ error: message || 'Session transfer failed' });
}

export function createSessionTransferRouter(options: SessionTransferRouterOptions): ExpressRouterLike {
  const router = expressFactory.Router();

  // Positive owner-only authorization guard for ALL transfer routes (including GET pull-blob!).
  const requireOwner: ExpressMiddleware = (req, res, next) => {
    if (options.authEnabled() && req.authAccessMode !== 'owner') {
      res.status(403).json({ error: 'Session transfer requires owner access.' });
      return;
    }
    next();
  };

  // --- Offline Read-Only Transcript Preview (owner AND read-only shares allowed) ---
  router.get('/agent-sessions/:provider/:sessionId/transcript', async (req: ExpressRequest, res: ExpressResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    const provider = normalizeOfflineTranscriptProvider(req.params.provider);
    if (!provider) {
      res.status(501).json({
        error: `Offline transcript preview is not supported for provider "${req.params.provider}".`,
        code: 'unsupported_provider',
      });
      return;
    }
    const providerHomeId = typeof req.query.providerHomeId === 'string' && req.query.providerHomeId.trim()
      ? req.query.providerHomeId.trim()
      : 'default';
    if (!isSafeProviderHomeId(providerHomeId)) {
      res.status(400).json({ error: 'Invalid providerHomeId.' });
      return;
    }
    const resolved = options.resolveProviderHome(provider, providerHomeId);
    if (!resolved.ok) {
      res.status(resolved.status || 404).json({ error: resolved.error || 'Unknown provider home.' });
      return;
    }
    try {
      const result = await readOfflineSessionTranscript({
        provider,
        sessionId: String(req.params.sessionId || '').trim(),
        providerHomeId: resolved.providerHomeId,
        providerHomePath: resolved.providerHomePath,
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        knownRevision: typeof req.query.after === 'string' ? req.query.after : undefined,
        maxTurns: req.query.maxTurns !== undefined ? Number(req.query.maxTurns) : undefined,
      });
      const canObserve = req.query.observe === '1' && !req.query.cursor && result.workspace
        && (!options.authEnabled() || req.authAccessMode === 'owner');
      const observed = canObserve && options.observeHistory
        ? await options.observeHistory(provider, resolved.providerHomeId, resolved.providerHomePath,
          result.sessionId, result.workspace).catch(() => null) : null;
      res.json({ ...result, ...(observed ? { observed } : {}),
        ...(options.getSessionCuration?.(provider, String(req.params.sessionId).trim(), resolved.providerHomeId) || { tags: [], note: '' }) });
    } catch (caught) {
      if (caught instanceof TranscriptUnchanged) {
        res.status(204).end();
        return;
      }
      if (caught instanceof OfflineTranscriptError) {
        res.status(caught.status).json({ error: caught.message, code: caught.code });
        return;
      }
      const message = caught instanceof Error ? caught.message : String(caught);
      res.status(500).json({ error: message || 'Failed to read session transcript.' });
    }
  });

  // --- Push Transfer (owner only) ---
  router.post(
    '/agent-sessions/transfer/negotiate',
    requireOwner,
    expressFactory.json({ limit: '8mb' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const reply = await options.store.negotiatePush(req.body as PushNegotiateRequest);
        res.json(reply);
      } catch (caught) {
        sendTransferError(res, caught);
      }
    },
  );

  router.put(
    '/agent-sessions/transfer/:operationId/blob',
    requireOwner,
    expressFactory.raw({ limit: '64mb', type: '*/*' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const role = String(req.query.role || '').trim() as TransferArtifactRole;
        const kind = String(req.query.kind || '').trim() as 'whole' | 'append' | 'chunk';
        const chunkIndex = req.query.chunk !== undefined ? Number(req.query.chunk) : undefined;
        const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const contentEncoding = headerString(req.headers, 'x-farming-content-encoding')
          || headerString(req.headers, 'content-encoding');
        const reply = await options.store.writePushBlob({
          operationId: String(req.params.operationId || '').trim(),
          role,
          kind,
          chunkIndex,
          offset,
          body,
          contentEncoding: contentEncoding.toLowerCase(),
        });
        res.json(reply);
      } catch (caught) {
        sendTransferError(res, caught);
      }
    },
  );

  router.post(
    '/agent-sessions/transfer/:operationId/commit',
    requireOwner,
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const reply = await options.store.commitPush(String(req.params.operationId || '').trim());
        res.json(reply);
      } catch (caught) {
        sendTransferError(res, caught);
      }
    },
  );

  // --- Pull Transfer (owner only, including GET blob!) ---
  router.post(
    '/agent-sessions/transfer/pull-negotiate',
    requireOwner,
    expressFactory.json({ limit: '8mb' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const reply = await options.store.negotiatePull(req.body as PullNegotiateRequest);
        res.json(reply);
      } catch (caught) {
        sendTransferError(res, caught);
      }
    },
  );

  router.get(
    '/agent-sessions/transfer/pull/:pullId/blob',
    requireOwner,
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const role = String(req.query.role || '').trim() as TransferArtifactRole;
        const kind = String(req.query.kind || '').trim() as 'whole' | 'append' | 'chunk';
        const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
        const chunkIndex = req.query.chunk !== undefined ? Number(req.query.chunk) : undefined;
        const result = await options.store.readPullBlob({
          pullId: String(req.params.pullId || '').trim(),
          role,
          kind,
          offset,
          chunkIndex,
        });
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Farming-Content-Encoding', 'gzip');
        res.setHeader('X-Farming-Raw-Bytes', String(result.rawBytes));
        res.status(200).end(result.gzipped);
      } catch (caught) {
        sendTransferError(res, caught);
      }
    },
  );

  router.delete(
    '/agent-sessions/transfer/pull/:pullId',
    requireOwner,
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        await options.store.closePull(String(req.params.pullId || '').trim());
        res.json({ ok: true });
      } catch (caught) {
        sendTransferError(res, caught);
      }
    },
  );

  return router as unknown as ExpressRouterLike;
}
