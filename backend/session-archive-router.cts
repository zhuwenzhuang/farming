'use strict';

import type { Router as ExpressRouterLike } from 'express';
import {
  SessionArchiveStore,
  type ArchivePushNegotiateRequest,
} from './session-archive-store.cjs';
import { TransferConflictError } from './session-transfer-store.cjs';
import type { TransferArtifactRole } from './session-transfer-adapters.cjs';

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
  patch(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
  post(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
  put(path: string, ...handlers: Array<ExpressMiddleware | ExpressHandler>): ExpressRouter;
}

interface ExpressFactory {
  Router(): ExpressRouter;
  json(options?: { limit?: string }): ExpressMiddleware;
  raw(options?: { limit?: string; type?: string | string[] }): ExpressMiddleware;
}

const expressFactory = express as ExpressFactory;

export interface SessionArchiveRouterOptions {
  authEnabled: () => boolean;
  store: SessionArchiveStore;
  resolveViewer?: (req: ExpressRequest) => string;
}

function headerString(headers: Record<string, string | string[] | undefined>, name: string): string {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return typeof value === 'string' ? value.trim() : '';
}

function sendArchiveError(res: ExpressResponse, caught: unknown): void {
  if (caught instanceof TransferConflictError) {
    res.status(caught.status).json({
      error: caught.message,
      reason: caught.reason,
      ...(caught.details ? { details: caught.details } : {}),
    });
    return;
  }
  const message = caught instanceof Error ? caught.message : String(caught);
  const status = /invalid|must be|at most|required/i.test(message) ? 400 : 500;
  res.status(status).json({ error: message || 'Session archive request failed' });
}

function queryTags(query: Record<string, unknown>): string[] {
  const values: string[] = [];
  for (const key of ['tag', 'tags']) {
    const raw = query[key];
    if (typeof raw === 'string') {
      values.push(...raw.split(',').map(s => s.trim()).filter(Boolean));
    } else if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string') values.push(...item.split(',').map(s => s.trim()).filter(Boolean));
      }
    }
  }
  return values;
}

export function createSessionArchiveRouter(options: SessionArchiveRouterOptions): ExpressRouterLike {
  const router = expressFactory.Router();

  const requireOwner: ExpressMiddleware = (req, res, next) => {
    if (options.authEnabled() && req.authAccessMode !== 'owner') {
      res.status(403).json({ error: 'Session archive operations require owner access.' });
      return;
    }
    next();
  };

  const viewerOf = (req: ExpressRequest): string => {
    const resolved = options.resolveViewer?.(req)?.trim();
    return resolved || 'default';
  };

  router.post(
    '/session-archives/negotiate',
    requireOwner,
    expressFactory.json({ limit: '8mb' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const body = (req.body || {}) as ArchivePushNegotiateRequest;
        const resolvedViewer = options.resolveViewer?.(req)?.trim();
        const effectiveReq: ArchivePushNegotiateRequest = resolvedViewer
          ? { ...body, owner: resolvedViewer }
          : body;
        const reply = await options.store.negotiatePush(effectiveReq);
        res.json(reply);
      } catch (caught) {
        sendArchiveError(res, caught);
      }
    },
  );

  router.put(
    '/session-archives/:operationId/blob',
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
          viewer: options.resolveViewer ? viewerOf(req) : undefined,
        });
        res.json(reply);
      } catch (caught) {
        sendArchiveError(res, caught);
      }
    },
  );

  router.post(
    '/session-archives/:operationId/commit',
    requireOwner,
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const reply = await options.store.commitPush(
          String(req.params.operationId || '').trim(),
          options.resolveViewer ? viewerOf(req) : undefined,
        );
        res.json(reply);
      } catch (caught) {
        sendArchiveError(res, caught);
      }
    },
  );

  router.get('/session-archives', requireOwner, async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const sinceRaw = typeof req.query.sinceMs === 'string' ? Number(req.query.sinceMs) : undefined;
      const offsetRaw = typeof req.query.offset === 'string' ? Number(req.query.offset) : undefined;
      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const sortRaw = typeof req.query.sort === 'string' ? req.query.sort : undefined;
      const sort = sortRaw === 'updated' || sortRaw === 'created' || sortRaw === 'size' || sortRaw === 'turns' ? sortRaw : undefined;
      const visRaw = typeof req.query.visibility === 'string' ? req.query.visibility : undefined;
      const visibility = visRaw === 'private' || visRaw === 'shared' || visRaw === 'all' ? visRaw : undefined;
      const partRaw = typeof req.query.participation === 'string' ? req.query.participation : undefined;
      const participation = partRaw === 'human' || partRaw === 'autonomous' || partRaw === 'all' ? partRaw : undefined;
      const reply = await options.store.listArchives({
        viewer: viewerOf(req),
        owner: typeof req.query.owner === 'string' ? req.query.owner : undefined,
        visibility,
        scenario: typeof req.query.scenario === 'string' ? req.query.scenario : undefined,
        participation,
        provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
        sourceHost: typeof req.query.sourceHost === 'string' ? req.query.sourceHost : undefined,
        workspace: typeof req.query.workspace === 'string' ? req.query.workspace : undefined,
        tags: queryTags(req.query),
        hasNote: req.query.hasNote === '1' || req.query.hasNote === 'true',
        curated: req.query.curated === '1' || req.query.curated === 'true',
        uncurated: req.query.uncurated === '1' || req.query.uncurated === 'true',
        sinceMs: Number.isFinite(sinceRaw) ? sinceRaw : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        sort,
        offset: Number.isFinite(offsetRaw) ? offsetRaw : undefined,
        limit: Number.isFinite(limitRaw) ? limitRaw : undefined,
      });
      res.json(reply);
    } catch (caught) {
      sendArchiveError(res, caught);
    }
  });

  router.get('/session-archives/:archiveId', requireOwner, async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const includePreview = req.query.preview !== '0' && req.query.preview !== 'false';
      const detail = await options.store.getArchive(String(req.params.archiveId || '').trim(), {
        includePreview,
        includeRawDir: true,
        viewer: viewerOf(req),
      });
      if (!detail) {
        res.status(404).json({ error: 'Session archive not found.' });
        return;
      }
      res.json(detail);
    } catch (caught) {
      sendArchiveError(res, caught);
    }
  });

  router.get('/session-archives/:archiveId/files/:role', requireOwner, async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const file = await options.store.readRawFile(
        String(req.params.archiveId || '').trim(),
        String(req.params.role || '').trim(),
        viewerOf(req),
      );
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Farming-Raw-Bytes', String(file.size));
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.status(200).end(file.buffer);
    } catch (caught) {
      sendArchiveError(res, caught);
    }
  });

  router.patch(
    '/session-archives/:archiveId/curation',
    requireOwner,
    expressFactory.json({ limit: '64kb' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const updated = await options.store.updateCuration(
          String(req.params.archiveId || '').trim(),
          req.body,
          viewerOf(req),
        );
        res.json({ archive: updated });
      } catch (caught) {
        sendArchiveError(res, caught);
      }
    },
  );

  router.delete('/session-archives/:archiveId', requireOwner, async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const deleted = await options.store.deleteArchive(String(req.params.archiveId || '').trim(), viewerOf(req));
      if (!deleted) {
        res.status(404).json({ error: 'Session archive not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (caught) {
      sendArchiveError(res, caught);
    }
  });

  return router as unknown as ExpressRouterLike;
}
