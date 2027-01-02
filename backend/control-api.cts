import { acpLastAssistantText } from './acp-turn-summary.cjs';
import type { ArchiveAgentOptions } from './agent-manager-lifecycle-types.js';
import { terminalInputReady } from './terminal-status.cjs';
import type { AgentTaskProgressWire } from '../shared/agent-state-wire.js';
import type { ComposerSubmissionStatus } from '../shared/composer-submission.js';
import { prepareAgentHandoff } from './agent-handoff.cjs';
import type { LifecycleOperationResult } from './agent-manager-lifecycle-types.js';
import type { TerminalInput } from './agent-manager-engine-types.js';

const express = require('express');
const crypto = require('crypto');
import { runtimeKind } from './agent-runtime-binding.cjs';
const DEFAULT_INITIAL_INPUT_TIMEOUT_MS = 30000;
const COMPOSER_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,160}$/;
const STRUCTURED_INITIAL_INPUT_REQUEST_PREFIX = 'control-create-initial:';

interface ExpressRequest {
  body: Record<string, unknown>;
  get(name: string): string | undefined;
  params: Record<string, string>;
  query: Record<string, unknown>;
}

interface ExpressResponse {
  json(value: unknown): ExpressResponse;
  send(value: unknown): ExpressResponse;
  status(code: number): ExpressResponse;
  type(value: string): ExpressResponse;
}

type ExpressHandler = (
  request: ExpressRequest,
  response: ExpressResponse,
) => void | Promise<void>;

interface ExpressRouter {
  delete(path: string, handler: ExpressHandler): ExpressRouter;
  get(path: string, handler: ExpressHandler): ExpressRouter;
  post(path: string, handler: ExpressHandler): ExpressRouter;
  use(middleware: unknown): ExpressRouter;
}

interface ExpressFactory {
  Router(): ExpressRouter;
  json(options: { limit: string }): unknown;
}

interface TerminalStatus {
  cwd?: string;
  lastExitCode?: unknown;
  runningCommand?: string;
  source?: string;
  title?: string;
}

interface AgentRecord extends Record<string, unknown> {
  command?: string;
  cwd?: string | null;
  id: string;
  parentAgentId?: string;
  previewText?: string;
  runtimeEpoch?: string;
  sessionTitle?: string;
  startedAt?: unknown;
  status?: string;
  terminalBusy?: boolean | null;
  terminalInputReceived?: boolean;
  terminalStatus?: TerminalStatus;
}

interface AgentState {
  agents: AgentRecord[];
  mainAgentId?: string | null;
}

interface TerminalReadinessState {
  command?: string;
  cwd?: string | null;
  previewText: string;
  shellCommand: string;
  shellLastEvent: string;
  shellLastExitCode?: unknown;
  status?: string;
  terminalBusy: boolean | null;
  title: string;
}

interface TerminalReadinessOptions {
  expectedRuntimeEpoch?: unknown;
  expectedStartedAt?: unknown;
  timeoutMs?: unknown;
}

interface TerminalReadiness {
  expectedRuntimeEpoch: string;
  expectedStartedAt: number;
}

interface MutationResult {
  accepted?: boolean;
  cleared?: boolean;
  error?: string;
  reason?: string;
  sent?: boolean;
  status?: string;
}

interface CreateOutcome {
  body: Record<string, unknown>;
  status: number;
}

interface RecordedCreateResult extends LifecycleOperationResult {
  controlApi?: CreateOutcome;
}

interface CreateMetadata {
  createResult?: RecordedCreateResult;
  deduplicated?: boolean;
}

interface StartAgentOptions extends Record<string, unknown> {
  acpHistoryMode: 'load' | 'resume';
  agentRuntimeMode?: 'acp' | 'chat' | 'terminal';
  createInitialInputSignature: string;
  createRequestId: string;
  dangerouslySkipPermissions?: boolean;
  parentAgentId: string;
  providerSessionTitle: string;
  source: 'control-cli' | 'deployment-smoke';
  task: string;
  wantsMain: false;
}

interface KillRequest {
  completion: Promise<unknown>;
  result: MutationResult;
}

interface PersistCreateResult {
  error?: string;
}

interface ComposerMessageOptions {
  [key: string]: unknown;
  delivery?: 'prompt' | 'steer';
  requestId: string;
}

interface AgentManager {
  agentReviewBlocked(agentId: string): boolean;
  waitForAgentReview(agentId: string): Promise<void>;
  composerSubmissionStatus?(agentId: string, requestId: string): Promise<ComposerSubmissionStatus>;
  archiveAgent(
    agentId: string,
    options: ArchiveAgentOptions,
  ): Promise<{ error?: string; archived?: boolean } | null>;
  updateAgentFlags(agentId: string, flags: Record<string, unknown>): Record<string, unknown>;
  getAcpTranscript(agentId: string, options: { maxTurns: number }): Promise<Record<string, unknown>>;
  agentSupportsTerminalInput?(agentId: string): boolean;
  clearAgentSessionBuffer(
    agentId: string,
    options: { expectedRuntimeEpoch: string },
  ): Promise<MutationResult> | MutationResult;
  getAgentSessionText(agentId: string): Promise<unknown> | unknown;
  getState(): AgentState;
  off?(event: 'update' | 'session-preview-update', listener: (event?: unknown) => void): void;
  on?(event: 'update' | 'session-preview-update', listener: (event?: unknown) => void): void;
  lifecycleJournalService: {
    recordCreateRequestResult(
      agentId: string,
      requestId: string,
      result: RecordedCreateResult,
    ): PersistCreateResult;
  };
  removeListener?(event: 'update' | 'session-preview-update', listener: (event?: unknown) => void): void;
  requestKillAgent(
    agentId: string,
    options: { recordHistory: boolean },
  ): Promise<KillRequest>;
  sendComposerMessage(
    agentId: string,
    input: string | Array<{ type: string; text: string; _meta?: Record<string, unknown> }>,
    options?: ComposerMessageOptions,
  ): Promise<unknown> | unknown;
  sendInput(
    agentId: string,
    input: TerminalInput,
    options: { expectedRuntimeEpoch: string },
  ): Promise<MutationResult | undefined> | MutationResult | undefined;
  setAgentAdaptiveTitle(
    agentId: string,
    title: string,
  ): Promise<Record<string, unknown>> | Record<string, unknown>;
  setAgentTaskProgress?(
    agentId: string,
    update: { clear: true } | { percent: number; message?: string },
    options?: { progressEpoch?: string },
  ): { agentId: string; taskProgress: AgentTaskProgressWire | null } | { error: string; status: number };
  startAgent(
    command: string,
    workspace: string | null,
    callback: (agentId?: string | null, error?: string | null, metadata?: CreateMetadata) => void,
    options: StartAgentOptions,
  ): unknown;
}

interface ControlRouterOptions {
  authenticateAgentToken?(token: string): Promise<{ agentId: string } | null>;
  delegate?(token: string, request: Record<string, unknown>): Promise<unknown>;
  mountProjectWorkspace(workspace: string, options?: { ephemeral?: boolean }): unknown;
  getProjectMembershipGeneration?(workspace: string): number;
  reconcileRemovedAgentProject?(
    workspace: string,
    options: { explicitRemoveProject: boolean; expectedGeneration?: number },
  ): boolean;
  allowConcurrentTestControl?: boolean;
  initialInputTimeoutMs?: unknown;
  notifyUpdate?: () => void;
}

interface CreateAdmission {
  promise: Promise<CreateOutcome>;
  signature: string;
}

interface ControlError extends Error {
  code: string;
}

const expressFactory = express as ExpressFactory;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function errorMessage(error: unknown, fallback: string): string {
  return isRecord(error) && typeof error.message === 'string' ? error.message : fallback;
}

function errorCode(error: unknown, fallback: string): string {
  return isRecord(error) && error.code ? String(error.code) : fallback;
}

function controlError(code: string, message: string): ControlError {
  return Object.assign(new Error(message), { code });
}

function isRequestedRuntimeMode(value: unknown): value is 'acp' | 'chat' | 'terminal' {
  return value === 'acp' || value === 'chat' || value === 'terminal';
}

function ensureTrailingNewline(value: unknown): string {
  const text = String(value || '');
  return text.endsWith('\r') || text.endsWith('\n') ? text : `${text}\r`;
}

function findAgent(state: AgentState, agentId: string): AgentRecord | null {
  return state.agents.find((agent) => agent.id === agentId) || null;
}

function normalizeTail(value: unknown, fallback = 4000): number {
  const tail = Number(value);
  if (!Number.isFinite(tail)) return fallback;
  return Math.max(0, Math.min(100000, Math.floor(tail)));
}

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!value || typeof value !== 'object') return value;
  return Object.keys(value).sort().reduce<Record<string, unknown>>((result, key) => {
    result[key] = stableJsonValue((value as Record<string, unknown>)[key]);
    return result;
  }, {});
}

function requestSignature(value: unknown): string {
  return crypto.createHash('sha256')
    .update(JSON.stringify(stableJsonValue(value)))
    .digest('hex');
}

function structuredInitialInputRequestId(createRequestId: string): string {
  if (COMPOSER_REQUEST_ID_PATTERN.test(createRequestId)) return createRequestId;
  if (createRequestId) {
    const digest = crypto.createHash('sha256').update(createRequestId).digest('hex');
    return `${STRUCTURED_INITIAL_INPUT_REQUEST_PREFIX}${digest}`;
  }
  return `${STRUCTURED_INITIAL_INPUT_REQUEST_PREFIX}${crypto.randomUUID()}`;
}

function terminalReadinessOptions(agent: AgentRecord): TerminalReadinessState {
  return {
    command: agent.command,
    cwd: agent.terminalStatus?.cwd || agent.cwd,
    status: agent.status === 'running' ? 'running' : agent.status,
    title: agent.terminalStatus?.title || agent.sessionTitle || '',
    previewText: agent.previewText || '',
    terminalBusy: typeof agent.terminalBusy === 'boolean' ? agent.terminalBusy : null,
    shellLastEvent: agent.terminalStatus?.source === 'shell-status-marker' ? 'finish' : '',
    shellLastExitCode: agent.terminalStatus?.lastExitCode,
    shellCommand: agent.terminalStatus?.runningCommand || '',
  };
}

function waitForTerminalInputReadiness(
  agentManager: AgentManager,
  agentId: string,
  options: TerminalReadinessOptions = {},
): Promise<TerminalReadiness> {
  const expectedStartedAt = Number(options.expectedStartedAt);
  const initialRuntimeEpoch = typeof options.expectedRuntimeEpoch === 'string'
    ? options.expectedRuntimeEpoch
    : '';
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
    ? Math.max(1, options.timeoutMs)
    : DEFAULT_INITIAL_INPUT_TIMEOUT_MS;

  return new Promise<TerminalReadiness>((resolve, reject) => {
    let settled = false;
    let expectedRuntimeEpoch = initialRuntimeEpoch;
    const removeReadinessListeners = () => {
      const remove = agentManager.off || agentManager.removeListener;
      remove?.call(agentManager, 'update', inspect);
      remove?.call(agentManager, 'session-preview-update', inspectPreview);
    };
    const finish = (error: ControlError | null, value?: TerminalReadiness) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      removeReadinessListeners();
      if (error) reject(error);
      else if (value) resolve(value);
    };
    const fail = (code: string, message: string) => {
      finish(controlError(code, message));
    };
    const inspect = () => {
      const agent = findAgent(agentManager.getState(), agentId);
      if (!agent) {
        fail('agent-removed', 'Agent disappeared before its initial Terminal task was delivered');
        return;
      }
      if (Number(agent.startedAt) !== expectedStartedAt) {
        fail('runtime-replaced', 'Agent runtime was replaced before its initial Terminal task was delivered');
        return;
      }
      if (agent.terminalInputReceived === true) {
        fail('terminal-already-used', 'Terminal received user input before its initial task was delivered');
        return;
      }
      if (agent.status === 'dead' || agent.status === 'stopped') {
        fail('runtime-exited', 'Agent exited before its initial Terminal task was delivered');
        return;
      }
      const runtimeEpoch = typeof agent.runtimeEpoch === 'string' ? agent.runtimeEpoch : '';
      if (!runtimeEpoch) return;
      if (expectedRuntimeEpoch && runtimeEpoch !== expectedRuntimeEpoch) {
        fail('runtime-replaced', 'Agent runtime changed before its initial Terminal task was delivered');
        return;
      }
      expectedRuntimeEpoch = runtimeEpoch;
      if (agent.status !== 'running' || !terminalInputReady(terminalReadinessOptions(agent))) return;
      finish(null, {
        expectedStartedAt,
        expectedRuntimeEpoch,
      });
    };
    const inspectPreview = (event?: unknown) => {
      // A native screen can become input-ready without an inventory/title
      // change. Its exact Agent projection is a startup trigger; the existing
      // authoritative runtime and input guards still decide admission.
      if (event && typeof event === 'object' && 'agentId' in event && event.agentId === agentId) inspect();
    };
    const timeout = setTimeout(() => {
      fail('initial-input-timeout', 'Terminal did not become ready for its initial task before the timeout');
    }, timeoutMs);
    timeout.unref?.();
    if (typeof agentManager.on === 'function') {
      agentManager.on('update', inspect);
      agentManager.on('session-preview-update', inspectPreview);
    }
    Promise.resolve().then(inspect);
  });
}

function createControlRouter(
  agentManager: AgentManager,
  options: ControlRouterOptions,
): ExpressRouter {
  const router = expressFactory.Router();
  const createRequestAdmissions = new Map<string, CreateAdmission>();
  const notifyUpdate = typeof options.notifyUpdate === 'function' ? options.notifyUpdate : () => {};
  const initialInputTimeoutMs = (
    typeof options.initialInputTimeoutMs === 'number'
    && Number.isFinite(options.initialInputTimeoutMs)
  )
    ? Math.max(1, options.initialInputTimeoutMs)
    : DEFAULT_INITIAL_INPUT_TIMEOUT_MS;

  async function runTerminalMutation(
    agentId: string,
    expectedRuntimeEpoch: string,
    operation: (
      input: { expectedRuntimeEpoch: string },
    ) => Promise<MutationResult | undefined> | MutationResult | undefined,
  ): Promise<MutationResult | undefined> {
    const current = findAgent(agentManager.getState(), agentId);
    if (!current || current.runtimeEpoch !== expectedRuntimeEpoch) {
      return { status: 'rejected', reason: 'runtime-epoch-mismatch' };
    }
    return operation({ expectedRuntimeEpoch });
  }

  router.use(expressFactory.json({ limit: '1mb' }));

  router.post('/children', async (req, res) => {
    if (!options.delegate) return void res.status(503).json({ error: 'Delegation is unavailable' });
    const token = req.get('X-Farming-Agent-Token');
    if (!token) return void res.status(403).json({ error: 'Run this command from a Farming Chat Agent' });
    try {
      const result = await options.delegate(token, req.body || {});
      res.json(result);
    } catch (error) {
      res.status(409).json({ error: errorMessage(error, 'Delegation was rejected') });
    }
  });

  router.post('/progress', async (req, res) => {
    if (!options.authenticateAgentToken || typeof agentManager.setAgentTaskProgress !== 'function') {
      return void res.status(503).json({ error: 'Agent progress reporting is unavailable' });
    }
    const token = String(req.get('X-Farming-Agent-Token') || '').trim();
    if (!token) {
      return void res.status(403).json({ error: 'Run this command from a Farming Agent session' });
    }
    let identity: { agentId: string } | null;
    try {
      identity = await options.authenticateAgentToken(token);
    } catch {
      return void res.status(503).json({ error: 'Agent identity verification is unavailable' });
    }
    if (!identity?.agentId) {
      return void res.status(403).json({ error: 'A valid local Farming Agent identity is required' });
    }
    const declaredAgentId = String(req.get('X-Farming-Agent-Id') || '').trim();
    if (declaredAgentId && declaredAgentId !== identity.agentId) {
      return void res.status(403).json({ error: 'Agent identity does not match the running Agent' });
    }
    const body = isRecord(req.body) ? req.body : null;
    if (!body) {
      return void res.status(400).json({ error: 'Invalid progress payload' });
    }
    const allowedKeys = new Set(['clear', 'percent', 'message']);
    const unsupportedKey = Object.keys(body).find(key => !allowedKeys.has(key));
    if (unsupportedKey) {
      return void res.status(400).json({ error: `Unsupported progress field: ${unsupportedKey}` });
    }
    const progressEpoch = String(req.get('X-Farming-Progress-Epoch') || '').trim();
    let update: { clear: true } | { percent: number; message?: string };
    if (body.clear !== undefined) {
      if (body.clear !== true || body.percent !== undefined || body.message !== undefined) {
        return void res.status(400).json({ error: 'clear must be true without percent or message' });
      }
      update = { clear: true };
    } else {
      update = {
        percent: body.percent as number,
        ...(body.message !== undefined ? { message: body.message as string } : {}),
      };
    }
    const result = agentManager.setAgentTaskProgress(identity.agentId, update, { progressEpoch });
    if ('error' in result) {
      return void res.status(result.status).json({ error: result.error });
    }
    res.json(result);
  });

  router.get('/agents', (req, res) => {
    const state = agentManager.getState();
    const parent = typeof req.query.parent === 'string' ? req.query.parent : '';
    const agents = parent
      ? state.agents.filter((agent) => agent.parentAgentId === parent)
      : state.agents;

    res.json({
      mainAgentId: state.mainAgentId,
      agents,
    });
  });

  router.post('/agents', (req, res) => {
    const body = req.body || {};
    const command = typeof body.command === 'string' ? body.command.trim() : '';
    let workspace = typeof body.workspace === 'string' ? body.workspace : null;
    const task = typeof body.task === 'string' ? body.task.trim() : '';
    let initialInput = typeof body.initialInput === 'string' ? body.initialInput : task;
    const createRequestId = typeof body.requestId === 'string' && body.requestId.trim()
      ? body.requestId
      : req.get('Idempotency-Key') || '';
    const controlRequestSignature = requestSignature(body);

    if (!command) {
      res.status(400).json({ error: 'command is required' });
      return;
    }

    if (body.projectWorkspace !== undefined && typeof body.projectWorkspace !== 'string') {
      res.status(400).json({ error: 'projectWorkspace must be a string' });
      return;
    }

    if (body.ephemeralProject !== undefined && typeof body.ephemeralProject !== 'boolean') {
      res.status(400).json({ error: 'ephemeralProject must be a boolean' });
      return;
    }
    const ephemeralProject = body.ephemeralProject === true;

    const pendingRequest = createRequestId
      ? createRequestAdmissions.get(createRequestId)
      : null;
    if (pendingRequest) {
      if (pendingRequest.signature !== controlRequestSignature) {
        res.status(409).json({
          error: `Create request ${createRequestId} is already in progress with different parameters`,
        });
        return;
      }
      void pendingRequest.promise.then(outcome => {
        res.status(outcome.status).json(outcome.body);
      });
      return;
    }

    let handoff: ReturnType<typeof prepareAgentHandoff> | undefined;
    if (body.handoffSourceSessionKey !== undefined) {
      if (!COMPOSER_REQUEST_ID_PATTERN.test(createRequestId) || typeof body.handoffSourceSessionKey !== 'string'
        || body.initialInput !== undefined || task) {
        res.status(400).json({ error: 'Handoff requires a requestId and source session key, without an initial task' });
        return;
      }
      try {
        const source = agentManager.getState().agents.find(agent => (
          agent.providerSessionKey === body.handoffSourceSessionKey
        ));
        handoff = prepareAgentHandoff(source, command);
        workspace = handoff.workspace;
        initialInput = handoff.initialInput;
      } catch (error) {
        res.status(400).json({ error: errorMessage(error, 'Handoff source is unavailable') });
        return;
      }
    }

    agentManager.startAgent(command, workspace, (agentId, error, metadata = {}) => {
      if (error) {
        res.status(400).json({ error });
        return;
      }

      if (!agentId) {
        res.status(500).json({ error: 'failed to start agent' });
        return;
      }

      if (metadata.deduplicated === true) {
        const recorded = metadata.createResult?.controlApi;
        if (recorded && Number.isInteger(recorded.status) && recorded.body) {
          res.status(recorded.status).json(recorded.body);
          return;
        }
        const admitted = createRequestId
          ? createRequestAdmissions.get(createRequestId)
          : null;
        if (admitted) {
          void admitted.promise.then(outcome => {
            res.status(outcome.status).json(outcome.body);
          });
          return;
        }
        res.status(409).json({
          error: 'Create succeeded, but the initial-input outcome is unknown; input was not replayed',
          code: 'create-result-unknown',
          agentId,
        });
        return;
      }

      const deliveryPromise = (async () => {
        const started = findAgent(agentManager.getState(), agentId);
        try {
          const projectWorkspace = typeof started?.projectWorkspace === 'string' && started.projectWorkspace
            ? started.projectWorkspace
            : started?.cwd || workspace || '';
          // Deployment probes are intentionally absent from the interactive inventory.
          if (started?.source !== 'deployment-smoke') {
            options.mountProjectWorkspace(projectWorkspace, ephemeralProject ? { ephemeral: true } : undefined);
          }
        } catch (mountError) {
          let rollbackError = '';
          try {
            const rollback = await agentManager.archiveAgent(agentId, {
              reason: 'project-mount-failed',
              recordHistory: false,
              requireEngineExit: true,
              scheduleProviderArchive: false,
            });
            if (rollback?.error) rollbackError = rollback.error;
          } catch (cleanupError) {
            rollbackError = errorMessage(cleanupError, String(cleanupError));
          }
          notifyUpdate();
          const message = errorMessage(mountError, 'Failed to create Project');
          return {
            status: 500,
            body: {
              error: rollbackError ? `${message}. Rollback failed: ${rollbackError}` : message,
              code: 'project-mount-failed',
              agentId,
              initialInputDelivered: false,
            },
          };
        }
        if (!initialInput) {
          notifyUpdate();
          return {
            status: 201,
            body: { agentId, initialInputDelivered: false },
          };
        }

        if (!started) throw Object.assign(new Error('Agent disappeared before initial input delivery'), {
          code: 'agent-removed',
        });
        const structuredRuntime = runtimeKind(started) !== 'terminal';
        if (structuredRuntime) {
          const message = handoff ? [{ type: 'text', text: initialInput, _meta: { farmingHandoff: handoff.context } }] : initialInput;
          const submission = await agentManager.sendComposerMessage(agentId, message, {
            requestId: structuredInitialInputRequestId(createRequestId),
            delivery: 'prompt',
          });
          if (isRecord(submission) && (
            submission.accepted === false
            || (typeof submission.error === 'string' && submission.error)
          )) {
            throw controlError(
              'initial-input-not-accepted',
              typeof submission.error === 'string' && submission.error
                ? submission.error
                : 'Initial Chat task was not accepted',
            );
          }
          notifyUpdate();
          return {
            status: 201,
            body: { agentId, initialInputDelivered: true, inputMode: 'structured' },
          };
        }

        const readiness = await waitForTerminalInputReadiness(agentManager, agentId, {
          expectedStartedAt: started.startedAt,
          expectedRuntimeEpoch: started.runtimeEpoch,
          timeoutMs: initialInputTimeoutMs,
        });
        const result = await runTerminalMutation(
          agentId,
          readiness.expectedRuntimeEpoch,
          async ({ expectedRuntimeEpoch }) => {
            const current = findAgent(agentManager.getState(), agentId);
            if (
              !current ||
              Number(current.startedAt) !== readiness.expectedStartedAt ||
              current.runtimeEpoch !== readiness.expectedRuntimeEpoch ||
              current.terminalInputReceived === true ||
              current.status !== 'running' ||
              !terminalInputReady(terminalReadinessOptions(current))
            ) {
              return { status: 'rejected', reason: 'startup-state-changed' };
            }
            // Match Composer delivery: the CLI must finish pasting the complete
            // task before interpreting Enter as submit (including multiline handoff).
            return agentManager.sendInput(agentId, [{ type: 'paste', text: initialInput }, '\r'], {
              expectedRuntimeEpoch,
            });
          },
        );
        if (!result || result.status === 'rejected' || result.status === 'input-rejected') {
          const reason = result?.reason || 'initial-input-rejected';
          throw Object.assign(new Error(`Initial Terminal task was not delivered: ${reason}`), { code: reason });
        }
        notifyUpdate();
        return {
          status: 201,
          body: { agentId, initialInputDelivered: true, inputMode: 'terminal' },
        };
      })().catch((deliveryError: unknown) => {
        const code = errorCode(deliveryError, 'initial-input-failed');
        const status = code === 'initial-input-timeout' ? 504 : 409;
        return {
          status,
          body: {
            error: errorMessage(deliveryError, 'Initial input delivery failed'),
            code,
            agentId,
            initialInputDelivered: false,
            ...(isRecord(deliveryError) && deliveryError.uncertain === true ? { uncertain: true } : {}),
          },
        };
      });
      const durableDeliveryPromise = deliveryPromise.then(outcome => {
        if (!createRequestId) return outcome;
        let persisted;
        try {
          persisted = agentManager.lifecycleJournalService.recordCreateRequestResult(
            agentId,
            createRequestId,
            { controlApi: outcome },
          );
        } catch (error) {
          persisted = { error: errorMessage(error, 'Create result persistence failed') };
        }
        if (persisted?.error) {
          return {
            status: 409,
            body: {
              error: `${persisted.error}; Create outcome was not persisted and initial input was not replayed`,
              code: 'create-result-not-durable',
              agentId,
              initialInputDelivered: outcome.body?.initialInputDelivered === true,
              createResultDurable: false,
            },
          };
        }
        return outcome;
      });
      if (createRequestId) {
        const admission = {
          signature: controlRequestSignature,
          promise: durableDeliveryPromise,
        };
        createRequestAdmissions.set(createRequestId, admission);
        void durableDeliveryPromise.finally(() => {
          if (createRequestAdmissions.get(createRequestId) === admission) {
            createRequestAdmissions.delete(createRequestId);
          }
        }).catch(() => {});
      }
      void durableDeliveryPromise.then(outcome => {
        res.status(outcome.status).json(outcome.body);
      });
    }, {
      wantsMain: false,
      parentAgentId: handoff?.parentAgentId || (typeof body.parentAgentId === 'string' ? body.parentAgentId : ''),
      ...(handoff
        ? { projectWorkspace: handoff.projectWorkspace, inheritTitleFromAgentId: handoff.parentAgentId }
        : typeof body.projectWorkspace === 'string' ? { projectWorkspace: body.projectWorkspace } : {}),
      ...(ephemeralProject ? { ephemeralProject: true } : {}),
      ...(typeof body.providerHomeId === 'string' ? { providerHomeId: body.providerHomeId } : {}),
      task,
      ...(typeof body.customTitle === 'string' ? { customTitle: body.customTitle } : {}),
      source: body.source === 'deployment-smoke' ? 'deployment-smoke' : 'control-cli',
      createRequestId,
      createInitialInputSignature: requestSignature(initialInput),
      agentRuntimeMode: isRequestedRuntimeMode(body.agentRuntimeMode)
        ? body.agentRuntimeMode
        : undefined,
      acpHistoryMode: body.acpHistoryMode === 'resume' ? 'resume' : 'load',
      providerSessionTitle: typeof body.providerSessionTitle === 'string' ? body.providerSessionTitle : '',
      ...(Array.isArray(body.additionalDirectories) ? { additionalDirectories: body.additionalDirectories } : {}),
      ...(Array.isArray(body.mcpServers) ? { mcpServers: body.mcpServers } : {}),
      ...(typeof body.dangerouslySkipPermissions === 'boolean'
        ? { dangerouslySkipPermissions: body.dangerouslySkipPermissions }
        : {}),
      ...(typeof body.codexApprovalMode === 'string' ? { codexApprovalMode: body.codexApprovalMode } : {}),
      ...(typeof body.claudePermissionMode === 'string' ? { claudePermissionMode: body.claudePermissionMode } : {}),
    });
  });

  router.get('/agents/:agentId/messages/:requestId', async (req, res) => {
    const { agentId, requestId } = req.params;
    if (!findAgent(agentManager.getState(), agentId)) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId)) {
      res.status(400).json({ error: 'invalid requestId' });
      return;
    }
    try {
      const status = await agentManager.composerSubmissionStatus?.(agentId, requestId);
      res.json({ agentId, requestId, ...(status ?? { phase: 'unknown', updatedAt: Date.now() }) });
    } catch {
      res.status(503).json({ agentId, requestId, phase: 'unknown', error: 'Message receipt lookup unavailable' });
    }
  });

  router.post('/agents/:agentId/messages', async (req, res) => {
    const agentId = req.params.agentId;
    if (!findAgent(agentManager.getState(), agentId)) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }

    const message = typeof req.body.message === 'string' ? req.body.message : '';
    if (!message.trim()) {
      res.status(400).json({ error: 'message is required' });
      return;
    }

    const requestId = (
      typeof req.body.requestId === 'string' && req.body.requestId.trim()
        ? req.body.requestId.trim()
        : req.get('Idempotency-Key') || ''
    );
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId)) {
      res.status(400).json({ error: 'a valid requestId or Idempotency-Key is required' });
      return;
    }

    const delivery = req.body.delivery === 'prompt' || req.body.delivery === 'steer'
      ? req.body.delivery
      : undefined;
    const expectedTurnId = req.body.expectedTurnId;
    if (expectedTurnId !== undefined && (delivery !== 'steer' || typeof expectedTurnId !== 'string' || !expectedTurnId.trim() || expectedTurnId.length > 512)) {
      res.status(400).json({ error: 'expectedTurnId requires a valid steering target' });
      return;
    }
    try {
      const result = await agentManager.sendComposerMessage(agentId, message, {
        requestId,
        ...(delivery ? { delivery } : {}),
        ...(expectedTurnId ? { expectedTurnId } : {}),
      });
      res.status(202).json({ accepted: true, agentId, requestId, result });
    } catch (error) {
      res.status(409).json({
        error: errorMessage(error, 'Agent message was not accepted'),
        requestId,
        uncertain: isRecord(error) && error.uncertain === true,
      });
    }
  });

  router.post('/agents/:agentId/input', async (req, res) => {
    const agentId = req.params.agentId;
    const state = agentManager.getState();
    if (!findAgent(state, agentId)) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }

    if (agentManager.agentSupportsTerminalInput?.(agentId) === false) {
      res.status(409).json({ error: 'raw input is only available for Terminal Agents' });
      return;
    }
    const currentAgent = findAgent(agentManager.getState(), agentId);
    const expectedRuntimeEpoch = typeof currentAgent?.runtimeEpoch === 'string'
      ? currentAgent.runtimeEpoch
      : '';
    if (!expectedRuntimeEpoch) {
      res.status(409).json({ error: 'terminal runtime is not ready' });
      return;
    }
    const input = typeof req.body.input === 'string' ? req.body.input : '';
    const result = await runTerminalMutation(agentId, expectedRuntimeEpoch, ({ expectedRuntimeEpoch: epoch }) => (
      agentManager.sendInput(agentId, input, { expectedRuntimeEpoch: epoch })
    ));
    if (!result || result.status === 'rejected' || result.status === 'input-rejected') {
      res.status(409).json({ error: result?.reason || 'terminal input rejected' });
      return;
    }
    res.json({ success: true });
  });

  router.post('/agents/:agentId/title', async (req, res) => {
    const agentId = req.params.agentId;
    const title = typeof req.body.title === 'string' ? req.body.title : '';
    const result = await agentManager.setAgentAdaptiveTitle(agentId, title);
    if (typeof result.error === 'string' && result.error) {
      const status = result.error.includes('not found')
        ? 404
        : result.retryable === true
          ? 500
          : /lifecycle change|shutting down/.test(result.error)
            ? 409
            : 400;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/agents/:agentId/clear', async (req, res) => {
    const agentId = req.params.agentId;
    const state = agentManager.getState();
    if (!findAgent(state, agentId)) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }

    if (agentManager.agentSupportsTerminalInput?.(agentId) === false) {
      res.status(409).json({ error: 'clear is only available for Terminal Agents' });
      return;
    }
    const currentAgent = findAgent(agentManager.getState(), agentId);
    const expectedRuntimeEpoch = typeof currentAgent?.runtimeEpoch === 'string'
      ? currentAgent.runtimeEpoch
      : '';
    if (!expectedRuntimeEpoch) {
      res.status(409).json({ error: 'terminal runtime is not ready' });
      return;
    }
    const result = await runTerminalMutation(agentId, expectedRuntimeEpoch, ({ expectedRuntimeEpoch: epoch }) => (
      agentManager.clearAgentSessionBuffer(agentId, { expectedRuntimeEpoch: epoch })
    ));
    if (!result || result.status === 'rejected' || result.cleared === false) {
      res.status(409).json({ error: result?.reason || result?.error || 'terminal clear rejected' });
      return;
    }
    notifyUpdate();
    res.json({ success: Boolean(result && result.cleared), ...result });
  });

  router.get('/agents/:agentId/output', async (req, res) => {
    const agentId = req.params.agentId;
    const state = agentManager.getState();
    let agent = findAgent(state, agentId);
    if (!agent) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }
    const epoch = agent.runtimeEpoch;
    try {
      const chatReceipt = req.query.json === '1' && runtimeKind(agent) === 'acp';
      if (chatReceipt && agentManager.agentReviewBlocked(agentId)) {
        await agentManager.waitForAgentReview(agentId);
        agent = findAgent(agentManager.getState(), agentId);
        if (!agent || agent.runtimeEpoch !== epoch || agentManager.agentReviewBlocked(agentId)) {
          return void res.status(409).json({ error: 'Chat turn is not committed. Check the Agent and read output again.' });
        }
      }
      const attentionSeq = Number(agent.attentionSeq || 0);
      const output = runtimeKind(agent) === 'acp'
        ? acpLastAssistantText((await agentManager.getAcpTranscript(agentId, { maxTurns: 1 })).transcript)
        : String(await agentManager.getAgentSessionText(agentId) || '');
      const tail = normalizeTail(req.query.tail);
      const text = tail > 0 ? output.slice(-tail) : output;
      if (req.query.json === '1') {
        const latest = findAgent(agentManager.getState(), agentId);
        if (!latest || latest.runtimeEpoch !== epoch || Number(latest.attentionSeq || 0) !== attentionSeq
          || (chatReceipt && agentManager.agentReviewBlocked(agentId))) {
          res.status(409).json({ error: 'Agent changed during read. Read output again.' });
          return;
        }
        res.json({ agentId, attentionSeq, output: text, truncated: text.length < output.length,
          runtimeObservation: latest.runtimeObservation, chatTurn: latest.chatTurn });
        return;
      }
      res.type('text/plain').send(text);
    } catch (error) {
      res.status(409).json({ error: errorMessage(error, 'Unable to read Agent output') });
    }
  });

  function reviewAgent(action: 'mark-read' | 'archive'): ExpressHandler {
    return async (req, res) => {
      const { agentId } = req.params;
      const state = agentManager.getState();
      const agent = findAgent(state, agentId);
      if (!agent) return void res.status(404).json({ error: 'Agent not found' });
      const { parentAgentId, through } = req.body || {};
      if (agent.isMain || state.mainAgentId === agentId || (parentAgentId !== undefined
        && (!parentAgentId || parentAgentId === agentId || parentAgentId !== agent.parentAgentId || agent.source !== 'control-cli'))) {
        return void res.status(403).json({ error: 'Only a directly delegated Agent can be handled by its parent' });
      }
      if (parentAgentId && isRecord(agent.delegation) && agent.delegation.parentId) {
        return void res.status(409).json({ error: 'Use farming children accept with the current revision and output sequence' });
      }
      const seq = Number(agent.attentionSeq || 0);
      if (through !== undefined && (!Number.isSafeInteger(through) || Number(through) < 0)) {
        return void res.status(400).json({ error: 'Invalid attention sequence' });
      }
      if (parentAgentId && through === undefined) {
        return void res.status(409).json({ error: 'Read output --json first and pass --through <attentionSeq>' });
      }
      const phase = isRecord(agent.runtimeObservation) ? agent.runtimeObservation.phase : '';
      const turn = isRecord(agent.chatTurn) ? agent.chatTurn : null;
      const exitCode = agent.terminalStatus?.lastExitCode;
      const incomplete = (runtimeKind(agent) === 'acp' && turn?.status !== 'completed')
        || (typeof exitCode === 'number' && exitCode !== 0);
      if ((runtimeKind(agent) === 'acp' && agentManager.agentReviewBlocked(agentId))
        || (through !== undefined && through !== seq) || (phase !== 'idle' && phase !== 'exited')
        || turn?.status === 'active' || turn?.status === 'cancelling'
        || (parentAgentId && (incomplete || (agent.attentionReason === 'manual-unread' && agent.unread)))) {
        return void res.status(409).json({ error: 'Agent is busy, incomplete, manually flagged or changed. Check its latest output.' });
      }
      if (action === 'mark-read') {
        const result = agentManager.updateAgentFlags(agentId, { readAttentionSeq: seq });
        res.status(result.error ? 409 : 200).json(result);
        return;
      }
      if (agent.unread || agent.pinned || agent.followUp || incomplete || (turn && turn.status !== 'completed')) {
        return void res.status(409).json({ error: 'Review unread, failed or flagged work before archiving' });
      }
      try {
        const result = await agentManager.archiveAgent(agentId, { reason: 'control-archive', reviewedAttentionSeq: seq });
        if (result?.error || result?.archived !== true) {
          return void res.status(409).json({ error: result?.error || 'Archive was not confirmed' });
        }
        res.json({ agentId, archived: true });
      } catch (error) {
        res.status(409).json({ error: errorMessage(error, 'Unable to archive Agent') });
      }
    };
  }

  router.post('/agents/:agentId/mark-read', reviewAgent('mark-read'));
  router.post('/agents/:agentId/archive', reviewAgent('archive'));

  router.delete('/agents/:agentId', async (req, res) => {
    const agentId = req.params.agentId;
    const recordHistory = req.query?.recordHistory !== '0';
    const rawRemoveProject = req.query?.removeProject;
    if (
      rawRemoveProject !== undefined
      && rawRemoveProject !== '0'
      && rawRemoveProject !== '1'
      && rawRemoveProject !== 'true'
      && rawRemoveProject !== 'false'
    ) {
      res.status(400).json({ error: 'removeProject must be one of 0, 1, true, or false' });
      return;
    }
    const explicitRemoveProject = rawRemoveProject === '1' || rawRemoveProject === 'true';
    const currentState = typeof agentManager.getState === 'function' ? agentManager.getState() : null;
    const targetBeforeKill = currentState ? findAgent(currentState, agentId) : null;
    const targetWorkspace = typeof targetBeforeKill?.projectWorkspace === 'string' && targetBeforeKill.projectWorkspace
      ? targetBeforeKill.projectWorkspace
      : (typeof targetBeforeKill?.cwd === 'string' ? targetBeforeKill.cwd : '');
    const expectedGeneration = targetWorkspace && typeof options.getProjectMembershipGeneration === 'function'
      ? options.getProjectMembershipGeneration(targetWorkspace)
      : undefined;
    const cleanupProject = (killResult: unknown): boolean => {
      if (!targetWorkspace || typeof options.reconcileRemovedAgentProject !== 'function') return false;
      if (isRecord(killResult) && typeof killResult.error === 'string' && killResult.error) return false;
      try {
        return options.reconcileRemovedAgentProject(targetWorkspace, {
          explicitRemoveProject,
          expectedGeneration,
        });
      } catch (cleanupError) {
        console.warn('Failed to reconcile Project after Agent delete:', errorMessage(cleanupError, String(cleanupError)));
        return false;
      }
    };
    let requested;
    try {
      requested = await agentManager.requestKillAgent(agentId, { recordHistory });
    } catch (error) {
      res.status(503).json({
        error: errorMessage(error, 'Agent lifecycle recovery is unavailable'),
        retryable: true,
      });
      return;
    }
    const result = requested.result;
    if (result?.error) {
      res.status(409).json({ error: result.error });
      return;
    }
    if (result?.accepted) {
      void requested.completion
        .then(completed => {
          cleanupProject(completed);
        })
        .finally(() => notifyUpdate())
        .catch(() => {});
      res.status(202).json({
        ...result,
        ...(explicitRemoveProject ? { projectCleanup: 'pending' } : {}),
      });
      return;
    }
    const projectRemoved = cleanupProject(result);
    notifyUpdate();
    res.json({
      success: true,
      agentId,
      ...result,
      ...(projectRemoved ? { projectRemoved: true } : {}),
      ...(explicitRemoveProject ? { projectCleanup: projectRemoved ? 'removed' : 'retained' } : {}),
    });
  });

  return router;
}

export {
  DEFAULT_INITIAL_INPUT_TIMEOUT_MS,
  createControlRouter,
  ensureTrailingNewline,
  waitForTerminalInputReadiness,
};
