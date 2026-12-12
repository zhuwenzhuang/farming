const express = require('express');
import type { StarPromptStarResult, StarPromptStatus } from '../shared/star-prompt.js';

interface ExpressRequest {
  authAccessMode?: 'none' | 'owner' | 'read-only';
  query: Record<string, unknown>;
}

interface ExpressResponse {
  json(value: unknown): ExpressResponse;
  setHeader(name: string, value: string): void;
  status(code: number): ExpressResponse;
}

type ExpressHandler = (
  request: ExpressRequest,
  response: ExpressResponse,
) => void | Promise<void>;

interface ExpressRouter {
  get(path: string, handler: ExpressHandler): ExpressRouter;
  post(path: string, middleware: unknown, handler: ExpressHandler): ExpressRouter;
}

interface ExpressFactory {
  Router(): ExpressRouter;
  json(): unknown;
}

export interface StarPromptServicePort {
  defer(): StarPromptStatus;
  decline(): StarPromptStatus;
  getStatus(options?: { probe?: boolean; readOnly?: boolean }): Promise<StarPromptStatus>;
  accept(): StarPromptStatus;
  starWithGh(): Promise<StarPromptStarResult>;
}

const expressFactory = express as ExpressFactory;

function caughtError(error: unknown): Error {
  if (error instanceof Error) return error;
  const normalized = new Error(String(error));
  if (error && typeof error === 'object') Object.assign(normalized, error);
  return normalized;
}

function createStarPromptRouter(starPromptService: StarPromptServicePort): ExpressRouter {
  const router = expressFactory.Router();

  router.get('/', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const readOnly = req.authAccessMode === 'read-only';
      const probe = !readOnly && req.query.probe === '1';
      const status = await starPromptService.getStatus({ probe, readOnly });
      res.json({ starPrompt: status });
    } catch (caught) {
      const error = caughtError(caught);
      res.status(500).json({ error: error.message || 'Failed to read GitHub star status' });
    }
  });

  router.post('/star', expressFactory.json(), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.authAccessMode === 'read-only') {
      res.status(403).json({ error: 'GitHub star requires owner access' });
      return;
    }
    try {
      const result = await starPromptService.starWithGh();
      res.json(result);
    } catch (caught) {
      const error = caughtError(caught);
      res.status(500).json({ error: error.message || 'Failed to star repository' });
    }
  });

  router.post('/defer', expressFactory.json(), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.authAccessMode === 'read-only') {
      res.status(403).json({ error: 'Star prompt actions require owner access' });
      return;
    }
    const status = starPromptService.defer();
    res.json({ starPrompt: status });
  });

  router.post('/dismiss', expressFactory.json(), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.authAccessMode === 'read-only') {
      res.status(403).json({ error: 'Star prompt actions require owner access' });
      return;
    }
    const status = starPromptService.decline();
    res.json({ starPrompt: status });
  });

  router.post('/accept', expressFactory.json(), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.authAccessMode === 'read-only') {
      res.status(403).json({ error: 'Star prompt actions require owner access' });
      return;
    }
    const status = starPromptService.accept();
    res.json({ starPrompt: status });
  });

  return router;
}

export { createStarPromptRouter };
