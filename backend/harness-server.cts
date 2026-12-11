'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import express from 'express';
import { z } from 'zod';
import { createKanbanGuideService, type KanbanGuideService } from './kanban-guides.cjs';
import { SessionArchiveStore } from './session-archive-store.cjs';
import { createSessionArchiveRouter } from './session-archive-router.cjs';
import { HarnessLoopStore } from './harness-loop-store.cjs';
import { createHarnessLoopRouter } from './harness-loop-router.cjs';
import { kanbanGuideScope, kanbanGuideUpdate } from '../shared/kanban-guides.js';
import { archiveParticipationOf } from '../shared/session-archive.js';

export interface HarnessScenarioConfig {
  id: string;
  label: string;
  description: string;
  guideRoot?: string;
  guideLayout?: 'kanban' | 'markdown-dir';
  defaultScope?: 'kanban' | 'general';
}

export interface HarnessScenariosFile {
  defaultScenario?: string;
  scenarios: HarnessScenarioConfig[];
}

export interface VerifiedProxyIdentity {
  id: string;
  name: string;
}

const scenarioEntrySchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/),
  label: z.string().min(1).max(128),
  description: z.string().max(512).default(''),
  guideRoot: z.string().max(1024).optional(),
  guideLayout: z.enum(['kanban', 'markdown-dir']).default('kanban'),
  defaultScope: kanbanGuideScope.optional(),
});

const scenariosFileSchema = z.object({
  defaultScenario: z.string().optional(),
  scenarios: z.array(scenarioEntrySchema).min(1).max(32),
});

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_SIGNED_BODY = 64 * 1024 * 1024;
const IDENTITY_HEADER = 'x-cleanroom-identity';

type HarnessRequest = express.Request & {
  authAccessMode?: 'owner' | 'read-only' | 'none';
  verifiedIdentity?: VerifiedProxyIdentity;
  _body?: boolean;
};

export function canonicalTarget(target: string): string {
  const qIndex = target.indexOf('?');
  if (qIndex === -1) return target;
  return qIndex === target.length - 1 ? target.slice(0, qIndex) : target;
}

export function verifySignedIdentityHeader(
  key: Buffer,
  headerValue: string,
  method: string,
  target: string,
  body: Buffer = Buffer.alloc(0),
  nowSeconds: number = Date.now() / 1000,
): VerifiedProxyIdentity {
  if (key.length === 0) {
    throw new Error('Harness identity signing key is empty');
  }
  if (!headerValue || headerValue.length > 4096) {
    throw new Error('Missing identity header');
  }
  const dot = headerValue.lastIndexOf('.');
  if (dot <= 0 || dot === headerValue.length - 1) {
    throw new Error('Malformed identity header');
  }
  const payload = headerValue.slice(0, dot);
  const signature = headerValue.slice(dot + 1);
  const expected = crypto.createHmac('sha256', key).update(payload, 'utf8').digest('hex');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid identity signature');
  }
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
    identity?: { id?: unknown; name?: unknown };
    time?: unknown;
    method?: unknown;
    target?: unknown;
    body_sha256?: unknown;
  };
  if (
    decoded.method !== method
    || canonicalTarget(String(decoded.target || '')) !== canonicalTarget(target)
    || typeof decoded.time !== 'number'
    || nowSeconds - decoded.time < -5
    || nowSeconds - decoded.time >= 30
  ) {
    throw new Error('Expired or mismatched identity');
  }
  if (!READ_METHODS.has(method)) {
    const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
    if (decoded.body_sha256 !== bodyHash) {
      throw new Error('Mismatched request body');
    }
  }
  const id = decoded.identity?.id;
  const name = decoded.identity?.name;
  if (typeof id !== 'string' || !id.startsWith('buc:') || typeof name !== 'string' || !name.trim()) {
    throw new Error('Invalid BUC identity');
  }
  return { id, name: name.trim() };
}

function readRawRequestBody(req: express.Request, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('Request body exceeds maximum size'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export interface StandaloneHarnessAppOptions {
  configDir: string;
  scenarios?: HarnessScenarioConfig[];
  defaultScenario?: string;
  identityKeyFile?: string;
  identityKey?: Buffer;
  defaultViewer?: string;
}

export interface StandaloneHarnessContext {
  app: express.Express;
  archiveStore: SessionArchiveStore;
  harnessLoopStore: HarnessLoopStore;
  scenarios: HarnessScenarioConfig[];
  defaultScenario: string;
  dispose: () => void;
}

export function loadScenariosConfig(scenariosFile?: string): { scenarios: HarnessScenarioConfig[]; defaultScenario: string } {
  if (!scenariosFile) {
    return {
      defaultScenario: 'general',
      scenarios: [
        {
          id: 'general',
          label: 'General',
          description: 'General development, review, and agent execution Harness.',
          guideLayout: 'kanban',
        },
      ],
    };
  }
  const resolvedPath = path.resolve(scenariosFile);
  const raw = JSON.parse(fs.readFileSync(resolvedPath, 'utf8')) as unknown;
  const parsed = scenariosFileSchema.parse(raw);
  const baseDir = path.dirname(resolvedPath);
  const scenarios: HarnessScenarioConfig[] = parsed.scenarios.map((entry) => ({
    ...entry,
    ...(entry.guideRoot
      ? { guideRoot: path.isAbsolute(entry.guideRoot) ? entry.guideRoot : path.resolve(baseDir, entry.guideRoot) }
      : {}),
  }));
  const defaultScenario = parsed.defaultScenario && scenarios.some(s => s.id === parsed.defaultScenario)
    ? parsed.defaultScenario
    : scenarios[0]!.id;
  return { scenarios, defaultScenario };
}

export function createStandaloneHarnessApp(options: StandaloneHarnessAppOptions): StandaloneHarnessContext {
  const configDir = path.resolve(options.configDir);
  const scenarios: HarnessScenarioConfig[] = options.scenarios && options.scenarios.length > 0
    ? options.scenarios
    : [{ id: 'general', label: 'General', description: 'General Harness', guideLayout: 'kanban' }];
  const defaultScenario = options.defaultScenario && scenarios.some(s => s.id === options.defaultScenario)
    ? options.defaultScenario
    : scenarios[0]!.id;

  const readIdentityKey = (): Buffer | null => {
    if (options.identityKey) return options.identityKey;
    if (options.identityKeyFile) return fs.readFileSync(options.identityKeyFile);
    return null;
  };

  const archiveStore = new SessionArchiveStore(configDir);
  const guideServices = new Map<string, KanbanGuideService>();
  for (const scenario of scenarios) {
    const overlayStorePath = path.join(configDir, 'harness-guides', `${scenario.id}-overlays.json`);
    guideServices.set(
      scenario.id,
      createKanbanGuideService(configDir, {
        ...(scenario.guideRoot ? { harnessRoot: scenario.guideRoot } : {}),
        overlayStorePath,
        layout: scenario.guideLayout || 'kanban',
        ...(scenario.defaultScope ? { defaultScope: scenario.defaultScope } : {}),
      }),
    );
  }

  const resolveGuideService = (scenarioId?: string): KanbanGuideService => {
    const key = scenarioId && guideServices.has(scenarioId) ? scenarioId : defaultScenario;
    return guideServices.get(key) || guideServices.values().next().value!;
  };

  const harnessLoopStore = new HarnessLoopStore(
    configDir,
    resolveGuideService(defaultScenario),
    archiveStore,
    resolveGuideService,
  );

  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, scenarios: scenarios.map(s => s.id) });
  });

  // Fail-closed proxy identity verification when an identity key is configured.
  app.use(async (req, res, next) => {
    const hReq = req as HarnessRequest;
    const key = readIdentityKey();
    if (!key) {
      hReq.authAccessMode = 'owner';
      const fallbackName = options.defaultViewer || 'default';
      hReq.verifiedIdentity = { id: `local:${fallbackName}`, name: fallbackName };
      next();
      return;
    }

    const headerVal = typeof req.headers[IDENTITY_HEADER] === 'string'
      ? req.headers[IDENTITY_HEADER]
      : '';
    try {
      const rawBody: Buffer = READ_METHODS.has(req.method)
        ? Buffer.alloc(0)
        : await readRawRequestBody(req, MAX_SIGNED_BODY);
      const verified = verifySignedIdentityHeader(key, headerVal, req.method, req.originalUrl, rawBody);
      hReq.verifiedIdentity = verified;
      hReq.authAccessMode = 'owner';
      if (!READ_METHODS.has(req.method)) {
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('application/json')) {
          hReq.body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
        } else {
          hReq.body = rawBody;
        }
        hReq._body = true;
      }
      next();
    } catch (caught) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(401).json({
        error: caught instanceof Error ? caught.message : 'Unauthorized',
      });
    }
  });

  const resolveViewer = (req: { verifiedIdentity?: VerifiedProxyIdentity }): string => {
    return req.verifiedIdentity?.name || options.defaultViewer || 'default';
  };

  app.get('/api/harness/scenarios', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const hReq = req as HarnessRequest;
      const viewer = resolveViewer(hReq);
      const [allArchives, allProposals, allCases, allRuns] = await Promise.all([
        archiveStore.listArchives({ viewer, limit: 5000 }),
        harnessLoopStore.listProposals({ viewer }),
        harnessLoopStore.listEvalCases('all', { viewer }),
        harnessLoopStore.listEvalRuns(200, { viewer }),
      ]);
      const items = await Promise.all(scenarios.map(async (scenario) => {
        const guides = await resolveGuideService(scenario.id).listGuides(viewer, 'all').catch(() => []);
        const scenarioTraces = allArchives.archives.filter(a => (a.scenario || 'default') === scenario.id);
        const traceCount = scenarioTraces.length;
        const humanTraceCount = scenarioTraces.filter(a => archiveParticipationOf(a) === 'human').length;
        const autonomousTraceCount = traceCount - humanTraceCount;
        const proposalCount = allProposals.filter(p => (p.scenario || 'default') === scenario.id).length;
        const evalCaseCount = allCases.filter(c => (c.scenario || 'default') === scenario.id).length;
        const evalRunCount = allRuns.filter(r => (r.scenario || 'default') === scenario.id).length;
        return {
          id: scenario.id,
          label: scenario.label,
          description: scenario.description,
          guideLayout: scenario.guideLayout || 'kanban',
          counts: {
            guides: guides.length,
            traces: traceCount,
            humanTraces: humanTraceCount,
            autonomousTraces: autonomousTraceCount,
            proposals: proposalCount,
            evalCases: evalCaseCount,
            evalRuns: evalRunCount,
          },
        };
      }));
      res.json({
        viewer: hReq.verifiedIdentity || { id: `local:${viewer}`, name: viewer },
        defaultScenario,
        scenarios: items,
      });
    } catch (caught) {
      res.status(500).json({ error: caught instanceof Error ? caught.message : String(caught) });
    }
  });

  const resolveScenarioRoot = (scenarioId?: string): { scenario: HarnessScenarioConfig; rootDir: string } => {
    const matched = scenarios.find(s => s.id === scenarioId) || scenarios.find(s => s.id === defaultScenario) || scenarios[0]!;
    const rootDir = matched.guideRoot
      ? path.resolve(matched.guideRoot)
      : path.resolve(__dirname, 'data', 'kanban', 'harness');
    return { scenario: matched, rootDir };
  };

  const IGNORED_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.pytest_cache', 'dist', 'build']);
  const MAX_HARNESS_FILES = 300;
  const MAX_HARNESS_FILE_BYTES = 512 * 1024;

  const listScenarioFiles = (rootDir: string): Array<{ path: string; name: string; dir: string; size: number; updatedAt: number }> => {
    if (!fs.existsSync(rootDir)) return [];
    const realRoot = fs.realpathSync(rootDir);
    const out: Array<{ path: string; name: string; dir: string; size: number; updatedAt: number }> = [];
    const walk = (dirPath: string, relPrefix: string, depth: number) => {
      if (depth > 5 || out.length >= MAX_HARNESS_FILES) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (out.length >= MAX_HARNESS_FILES) break;
        if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
        const full = path.join(dirPath, entry.name);
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(full, rel, depth + 1);
        } else if (entry.isFile()) {
          try {
            const realFull = fs.realpathSync(full);
            const relCheck = path.relative(realRoot, realFull);
            if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) continue;
            const st = fs.statSync(realFull);
            out.push({
              path: rel,
              name: entry.name,
              dir: relPrefix || '.',
              size: st.size,
              updatedAt: Math.round(st.mtimeMs),
            });
          } catch {
            // Skip unreadable entries
          }
        }
      }
    };
    walk(realRoot, '', 0);
    return out;
  };

  app.get('/api/harness/files', (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const scenarioId = typeof req.query.scenario === 'string' && req.query.scenario.trim()
        ? req.query.scenario.trim()
        : defaultScenario;
      const { scenario, rootDir } = resolveScenarioRoot(scenarioId);
      const files = listScenarioFiles(rootDir);
      res.json({ scenario: scenario.id, files });
    } catch (caught) {
      res.status(500).json({ error: caught instanceof Error ? caught.message : String(caught) });
    }
  });

  app.get('/api/harness/files/content', (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const scenarioId = typeof req.query.scenario === 'string' && req.query.scenario.trim()
        ? req.query.scenario.trim()
        : defaultScenario;
      const relPath = typeof req.query.path === 'string' ? req.query.path.trim().replace(/\\/g, '/') : '';
      if (!relPath || relPath.startsWith('/') || relPath.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
        res.status(400).json({ error: 'Invalid file path' });
        return;
      }
      const { scenario, rootDir } = resolveScenarioRoot(scenarioId);
      if (!fs.existsSync(rootDir)) {
        res.status(404).json({ error: 'Scenario directory not found' });
        return;
      }
      const realRoot = fs.realpathSync(rootDir);
      const candidate = path.resolve(realRoot, relPath);
      const relCheck = path.relative(realRoot, candidate);
      if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        res.status(403).json({ error: 'Path escapes scenario root' });
        return;
      }
      if (!fs.existsSync(candidate)) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      const realFile = fs.realpathSync(candidate);
      const realCheck = path.relative(realRoot, realFile);
      if (!realCheck || realCheck.startsWith('..') || path.isAbsolute(realCheck)) {
        res.status(403).json({ error: 'Symlink escapes scenario root' });
        return;
      }
      const st = fs.statSync(realFile);
      if (!st.isFile()) {
        res.status(400).json({ error: 'Not a file' });
        return;
      }
      if (st.size > MAX_HARNESS_FILE_BYTES) {
        res.status(413).json({ error: 'File exceeds 512 KB preview limit' });
        return;
      }
      const buf = fs.readFileSync(realFile);
      if (buf.subarray(0, 8192).includes(0)) {
        res.status(415).json({ error: 'Binary files cannot be previewed' });
        return;
      }
      res.json({
        scenario: scenario.id,
        path: relPath,
        size: st.size,
        updatedAt: Math.round(st.mtimeMs),
        content: buf.toString('utf8'),
      });
    } catch (caught) {
      res.status(500).json({ error: caught instanceof Error ? caught.message : String(caught) });
    }
  });

  app.get('/api/harness/guides', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const hReq = req as HarnessRequest;
      const viewer = resolveViewer(hReq);
      const scenarioId = typeof req.query.scenario === 'string' && req.query.scenario.trim()
        ? req.query.scenario.trim()
        : defaultScenario;
      const scope = typeof req.query.scope === 'string' && (req.query.scope === 'kanban' || req.query.scope === 'general')
        ? req.query.scope
        : 'all';
      const guides = await resolveGuideService(scenarioId).listGuides(viewer, scope);
      res.json({ owner: viewer, scenario: scenarioId, guides });
    } catch (caught) {
      const status = typeof (caught as { status?: unknown })?.status === 'number'
        ? (caught as { status: number }).status
        : 500;
      res.status(status).json({ error: caught instanceof Error ? caught.message : String(caught) });
    }
  });

  app.put('/api/harness/guides/:slug', express.json({ limit: '512kb' }), async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const hReq = req as HarnessRequest;
      const viewer = resolveViewer(hReq);
      const scenarioId = typeof req.query.scenario === 'string' && req.query.scenario.trim()
        ? req.query.scenario.trim()
        : defaultScenario;
      const rawBody = (req.body || {}) as Record<string, unknown>;
      const input = kanbanGuideUpdate.parse({ ...rawBody, owner: viewer });
      const saved = await resolveGuideService(scenarioId).saveGuideOverlay(String(req.params.slug || ''), input);
      res.json(saved);
    } catch (caught) {
      const status = caught instanceof z.ZodError
        ? 400
        : typeof (caught as { status?: unknown })?.status === 'number'
          ? (caught as { status: number }).status
          : 500;
      res.status(status).json({ error: caught instanceof Error ? caught.message : String(caught) });
    }
  });

  app.use('/api', createSessionArchiveRouter({
    authEnabled: () => Boolean(options.identityKey || options.identityKeyFile),
    store: archiveStore,
    resolveViewer: (req) => resolveViewer(req as HarnessRequest),
  }));

  app.use('/api/harness', createHarnessLoopRouter({
    authEnabled: () => Boolean(options.identityKey || options.identityKeyFile),
    store: harnessLoopStore,
    resolveViewer: (req) => resolveViewer(req as HarnessRequest),
  }));

  return {
    app,
    archiveStore,
    harnessLoopStore,
    scenarios,
    defaultScenario,
    dispose: () => {},
  };
}

export async function startStandaloneHarnessServer(options: StandaloneHarnessAppOptions & {
  host?: string;
  port?: number;
}): Promise<{ server: http.Server; port: number; context: StandaloneHarnessContext }> {
  const context = createStandaloneHarnessApp(options);
  await context.archiveStore.recoverInterruptedOperations();
  const host = options.host || '127.0.0.1';
  const port = options.port ?? 18195;
  const server = http.createServer(context.app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : port;
  return { server, port: boundPort, context };
}

export async function runHarnessServerCli(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      host: { type: 'string', default: '127.0.0.1' },
      port: { type: 'string', default: '18195' },
      'config-dir': { type: 'string' },
      'scenarios-file': { type: 'string' },
      'identity-key-file': { type: 'string' },
      'default-viewer': { type: 'string', default: 'default' },
    },
  });
  const configDir = values['config-dir'] || process.env.FARMING_HARNESS_CONFIG_DIR;
  if (!configDir) {
    throw new Error('--config-dir (or FARMING_HARNESS_CONFIG_DIR) is required');
  }
  const scenariosFile = values['scenarios-file'] || process.env.FARMING_HARNESS_SCENARIOS_FILE;
  const identityKeyFile = values['identity-key-file'] || process.env.FARMING_HARNESS_IDENTITY_KEY_FILE;
  const { scenarios, defaultScenario } = loadScenariosConfig(scenariosFile);
  const port = Number(values.port || process.env.FARMING_HARNESS_PORT || 18195);
  const host = values.host || '127.0.0.1';

  const started = await startStandaloneHarnessServer({
    host,
    port,
    configDir,
    scenarios,
    defaultScenario,
    identityKeyFile,
    defaultViewer: values['default-viewer'] || 'default',
  });
  process.stdout.write(JSON.stringify({
    status: 'listening',
    host,
    port: started.port,
    configDir: path.resolve(configDir),
    scenarios: started.context.scenarios.map(s => s.id),
    identityAuth: Boolean(identityKeyFile),
  }) + '\n');

  const shutdown = () => {
    started.server.close(() => {
      started.context.dispose();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  runHarnessServerCli(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
