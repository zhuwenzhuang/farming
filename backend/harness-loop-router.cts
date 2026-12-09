'use strict';

import express from 'express';
import { z } from 'zod';
import { HarnessLoopError, HarnessLoopStore } from './harness-loop-store.cjs';
import {
  harnessIdSchema,
  harnessProposalCreateInput,
  sandboxEvalCaseCreateInput,
  sandboxEvalRunRequestSchema,
} from '../shared/harness-loop.js';

export interface HarnessLoopRouterOptions {
  authEnabled: () => boolean;
  allowHostEvaluation?: boolean;
  store: HarnessLoopStore;
  resolveViewer?: (req: express.Request) => string;
}

type AuthedRequest = express.Request & {
  authAccessMode?: 'owner' | 'read-only' | 'none';
};

function setNoStoreHeader(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.set('Cache-Control', 'no-store');
  next();
}

function handleHarnessLoopError(error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) {
  if (error instanceof HarnessLoopError) {
    res.status(error.status).json({ error: error.message });
  } else if (error instanceof z.ZodError) {
    res.status(400).json({ error: 'Invalid Harness Loop request: ' + (error.issues[0]?.message || 'validation failed') });
  } else {
    next(error);
  }
}

export function createHarnessLoopRouter(options: HarnessLoopRouterOptions): express.Router {
  const router = express.Router();
  router.use(setNoStoreHeader);

  const requireOwner: express.RequestHandler = (req, res, next) => {
    const authed = req as AuthedRequest;
    if (options.authEnabled() && authed.authAccessMode !== 'owner') {
      res.status(403).json({ error: 'Harness evolution operations require owner access.' });
      return;
    }
    next();
  };

  const viewerOf = (req: express.Request): string => {
    const resolved = options.resolveViewer?.(req)?.trim();
    return resolved || 'default';
  };

  router.get('/overview', requireOwner, async (req, res) => {
    const viewer = viewerOf(req);
    const owner = typeof req.query.owner === 'string' && req.query.owner.trim() ? req.query.owner.trim() : viewer;
    const scenario = typeof req.query.scenario === 'string' && req.query.scenario.trim() ? req.query.scenario.trim() : undefined;
    res.json(await options.store.getOverview(owner, { scenario, viewer }));
  });

  router.get('/proposals', requireOwner, async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const scope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
    const scenario = typeof req.query.scenario === 'string' ? req.query.scenario : undefined;
    res.json({ proposals: await options.store.listProposals({ status, scope, scenario, viewer: viewerOf(req) }) });
  });

  router.post('/proposals', requireOwner, express.json({ limit: '512kb' }), async (req, res) => {
    const resolvedViewer = options.resolveViewer?.(req)?.trim();
    const raw = (req.body || {}) as Record<string, unknown>;
    const input = harnessProposalCreateInput.parse(resolvedViewer ? { ...raw, owner: resolvedViewer } : raw);
    const created = await options.store.createProposal(input);
    res.status(201).json(created);
  });

  router.get('/proposals/:id', requireOwner, async (req, res) => {
    const id = harnessIdSchema.parse(req.params.id);
    const found = await options.store.getProposal(id, viewerOf(req));
    if (!found) {
      res.status(404).json({ error: 'Proposal not found.' });
      return;
    }
    res.json(found);
  });

  router.post('/proposals/:id/apply', requireOwner, express.json({ limit: '64kb' }), async (req, res) => {
    const id = harnessIdSchema.parse(req.params.id);
    const body = z.object({ note: z.string().max(2048).default(''), updatedBy: z.string().max(128).default('user') }).parse(req.body || {});
    res.json(await options.store.applyProposal(id, body.note, body.updatedBy, viewerOf(req)));
  });

  router.post('/proposals/:id/reject', requireOwner, express.json({ limit: '64kb' }), async (req, res) => {
    const id = harnessIdSchema.parse(req.params.id);
    const body = z.object({ note: z.string().max(2048).default('') }).parse(req.body || {});
    res.json(await options.store.rejectProposal(id, body.note, viewerOf(req)));
  });

  router.get('/eval/cases', requireOwner, async (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
    const scenario = typeof req.query.scenario === 'string' ? req.query.scenario : undefined;
    res.json({ cases: await options.store.listEvalCases(scope, { scenario, viewer: viewerOf(req) }) });
  });

  router.post('/eval/cases', requireOwner, express.json({ limit: '2mb' }), async (req, res) => {
    const resolvedViewer = options.resolveViewer?.(req)?.trim();
    const raw = (req.body || {}) as Record<string, unknown>;
    const input = sandboxEvalCaseCreateInput.parse(resolvedViewer ? { ...raw, owner: resolvedViewer } : raw);
    const created = await options.store.addEvalCase(input);
    res.status(201).json(created);
  });

  router.delete('/eval/cases/:id', requireOwner, async (req, res) => {
    const id = harnessIdSchema.parse(req.params.id);
    const removed = await options.store.deleteEvalCase(id, viewerOf(req));
    if (!removed) {
      res.status(404).json({ error: 'Eval case not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/eval/runs', requireOwner, async (req, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const scenario = typeof req.query.scenario === 'string' ? req.query.scenario : undefined;
    res.json({ runs: await options.store.listEvalRuns(Number.isFinite(limit) ? limit : 50, { scenario, viewer: viewerOf(req) }) });
  });

  router.post('/eval/runs', requireOwner, express.json({ limit: '256kb' }), async (req, res) => {
    if (!options.allowHostEvaluation || !options.authEnabled()) {
      res.status(403).json({ error: 'Host evaluation is disabled. Use an authenticated, dedicated Farming installation configured for trusted evaluations.' });
      return;
    }
    const input = sandboxEvalRunRequestSchema.parse(req.body || {});
    const result = await options.store.runEvaluation(input, viewerOf(req));
    res.status(201).json(result);
  });

  router.get('/eval/runs/:id', requireOwner, async (req, res) => {
    const id = harnessIdSchema.parse(req.params.id);
    const found = await options.store.getEvalRun(id, viewerOf(req));
    if (!found) {
      res.status(404).json({ error: 'Eval run not found.' });
      return;
    }
    res.json(found);
  });

  router.use(handleHarnessLoopError);
  return router;
}
