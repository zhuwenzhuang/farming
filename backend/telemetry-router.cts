const express = require('express');
import {
  validateClientTelemetryReport,
  type KanbanView,
  type TelemetryAccessScope,
  type TelemetryFeature,
  type TelemetryStatusSnapshot,
  type TelemetrySurface,
} from '../shared/telemetry.js';

interface ExpressRequest {
  authAccessMode?: 'none' | 'owner' | 'read-only';
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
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

export interface TelemetryServicePort {
  getStatus(): TelemetryStatusSnapshot;
  recordKanbanAction(action: KanbanView, source: 'web'): void;
  recordClientConnected(input: {
    surface: TelemetrySurface;
    accessScope: TelemetryAccessScope;
  }): boolean;
  recordHumanInteraction(input: {
    surface: TelemetrySurface;
    accessScope: TelemetryAccessScope;
    triggerAction: 'workspace_nav' | 'review';
  }): boolean;
  recordFeatureUsed(input: {
    feature: TelemetryFeature;
    surface?: TelemetrySurface;
    accessScope?: TelemetryAccessScope;
    triggerAction?: 'workspace_nav' | 'review';
  }): boolean;
}

const expressFactory = express as ExpressFactory;

export function resolveRequestAccessScope(req: Pick<ExpressRequest, 'headers' | 'socket'>): TelemetryAccessScope {
  // Classify local vs remote solely by loopback check; never retain IP addresses or hostnames.
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    const first = forwarded.split(',')[0]?.trim().toLowerCase() || '';
    if (first && first !== '127.0.0.1' && first !== '::1' && first !== '::ffff:127.0.0.1') {
      return 'remote';
    }
  }
  const remoteAddress = String(req.socket?.remoteAddress || '').trim().toLowerCase();
  if (!remoteAddress || remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1') {
    return 'local';
  }
  return 'remote';
}

function createTelemetryRouter(telemetryService: TelemetryServicePort): ExpressRouter {
  const router = expressFactory.Router();

  router.get('/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ telemetry: telemetryService.getStatus() });
  });

  router.post('/client-event', expressFactory.json(), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.authAccessMode === 'read-only') {
      res.json({ ok: false });
      return;
    }
    const validation = validateClientTelemetryReport(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.reason });
      return;
    }
    const accessScope = resolveRequestAccessScope(req);
    const report = validation.value;
    if (report.kind === 'kanban_view') {
      telemetryService.recordKanbanAction(report.action, 'web');
    } else if (report.kind === 'client_connected') {
      telemetryService.recordClientConnected({
        surface: report.surface,
        accessScope,
      });
    } else if (report.kind === 'workspace_nav') {
      telemetryService.recordHumanInteraction({
        surface: report.surface,
        accessScope,
        triggerAction: 'workspace_nav',
      });
    } else if (report.kind === 'feature_used') {
      telemetryService.recordFeatureUsed({
        feature: report.feature,
        surface: report.surface,
        accessScope,
        triggerAction: report.feature === 'review' || report.feature === 'review_comment'
          ? 'review'
          : 'workspace_nav',
      });
    }
    res.json({ ok: true });
  });

  return router;
}

export { createTelemetryRouter };
