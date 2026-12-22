import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_TELEMETRY_HOST,
  TELEMETRY_SCHEMA_VERSION,
  classifyTelemetryErrorCategory,
  normalizeTelemetryProvider,
  validateClientTelemetryReport,
  validateTelemetryCommonProps,
  validateTelemetryEventProps,
  type TelemetryBatchPayload,
} from '../../shared/telemetry';

const express = require('express');
const { readBuildTelemetryConfig } = require('../telemetry-build-config.cjs');
const { TelemetryService, resolveTelemetryConsent } = require('../telemetry-service.cjs');
const { createTelemetryRouter, resolveRequestAccessScope } = require('../telemetry-router.cjs');
const { createSettingsMutationRouter } = require('../settings-mutation-router.cjs');
const { ConfigManager } = require('../config-manager.cjs');

function makeTempConfigDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'farming-telemetry-test-'));
}

interface CapturedRequest {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: TelemetryBatchPayload;
}

async function startStubTelemetryServer(
  handler?: (req: CapturedRequest, res: http.ServerResponse) => void,
): Promise<{
  host: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
}> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const parsed = JSON.parse(raw) as TelemetryBatchPayload;
      const captured: CapturedRequest = {
        url: req.url || '',
        headers: req.headers,
        body: parsed,
      };
      requests.push(captured);
      if (handler) {
        handler(captured, res);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'Ok' }));
    });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert(address && typeof address === 'object');
  const host = `http://127.0.0.1:${address.port}`;
  return {
    host,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(err => (err ? reject(err) : resolve()));
    }),
  };
}

async function runTests(): Promise<void> {
  // 1. Source/local build gate defaults to writeKey = null and EU host
  {
    const buildConfig = readBuildTelemetryConfig();
    assert.equal(buildConfig.writeKey, null, 'Local source build must compile without a telemetry write key');
    assert.equal(buildConfig.host, DEFAULT_TELEMETRY_HOST);
  }

  // 2. Consent precedence and non-destructive env/CI overrides
  {
    const withKey = {
      writeKey: 'phc_test_build_key',
      host: DEFAULT_TELEMETRY_HOST,
      installMethod: 'npm' as const,
    };
    const withoutKey = {
      writeKey: null,
      host: DEFAULT_TELEMETRY_HOST,
      installMethod: 'unknown' as const,
    };

    const noKey = resolveTelemetryConsent({
      buildConfig: withoutKey,
      env: {},
      settings: {},
    });
    assert.equal(noKey.enabled, false);
    assert.equal(noKey.reason, 'no_build_key');

    const inCi = resolveTelemetryConsent({
      buildConfig: withKey,
      env: { CI: 'true' },
      settings: { telemetryEnabled: true },
    });
    assert.equal(inCi.enabled, false);
    assert.equal(inCi.reason, 'ci_or_test');
    assert.equal(inCi.preference, true, 'CI override must not erase persisted preference');

    // FARMING_TELEMETRY_ALLOW_IN_TEST must NEVER enable public endpoints in CI
    const ciPublicBypassAttempt = resolveTelemetryConsent({
      buildConfig: withKey,
      env: {
        CI: 'true',
        FARMING_TELEMETRY_ALLOW_IN_TEST: '1',
        FARMING_TELEMETRY_HOST: 'https://eu.i.posthog.com',
        FARMING_TELEMETRY_WRITE_KEY: 'phc_public',
      },
      settings: {},
    });
    assert.equal(ciPublicBypassAttempt.enabled, false);
    assert.equal(ciPublicBypassAttempt.reason, 'ci_or_test');

    // Loopback test override works when explicitly opted in
    const ciLoopbackAllowed = resolveTelemetryConsent({
      buildConfig: withoutKey,
      env: {
        CI: 'true',
        FARMING_TELEMETRY_ALLOW_IN_TEST: '1',
        FARMING_TELEMETRY_HOST: 'http://127.0.0.1:43111',
        FARMING_TELEMETRY_WRITE_KEY: 'phc_local_test',
      },
      settings: {},
    });
    assert.equal(ciLoopbackAllowed.enabled, true);
    assert.equal(ciLoopbackAllowed.reason, 'default_enabled');

    const dnt = resolveTelemetryConsent({
      buildConfig: withKey,
      env: { DO_NOT_TRACK: '1' },
      settings: { telemetryEnabled: true },
    });
    assert.equal(dnt.enabled, false);
    assert.equal(dnt.reason, 'env_override');
    assert.equal(dnt.overriddenByEnv, true);
    assert.equal(dnt.preference, true);

    const explicitDisable = resolveTelemetryConsent({
      buildConfig: withKey,
      env: { FARMING_TELEMETRY_DISABLED: 'true' },
      settings: {},
    });
    assert.equal(explicitDisable.enabled, false);
    assert.equal(explicitDisable.reason, 'env_override');

    const optOut = resolveTelemetryConsent({
      buildConfig: withKey,
      env: {},
      settings: { telemetryEnabled: false },
    });
    assert.equal(optOut.enabled, false);
    assert.equal(optOut.reason, 'user_opt_out');

    const defaultEnabled = resolveTelemetryConsent({
      buildConfig: withKey,
      env: {},
      settings: {},
    });
    assert.equal(defaultEnabled.enabled, true);
    assert.equal(defaultEnabled.reason, 'default_enabled');
    assert.equal(defaultEnabled.endpointRegion, 'eu');
  }

  // 3. Fail-closed schema validation and privacy scrubbers
  {
    assert.equal(validateTelemetryEventProps('unknown_event', {}).ok, false);
    assert.equal(
      validateTelemetryEventProps('feature_used', { feature: 'review', repoPath: '/Users/secret/project' }).ok,
      false,
      'Extra keys must be rejected fail-closed',
    );
    assert.equal(
      validateTelemetryEventProps('agent_start_failed', {
        provider: 'codex',
        mode: 'acp_chat',
        launch_kind: 'resume',
        failure_stage: 'initialize',
        error_category: 'Error: ENOENT /Users/alice/.secret',
        error_code: 'unknown',
      }).ok,
      false,
      'Free-form error text must be rejected',
    );
    assert.equal(validateTelemetryEventProps('agent_start_failed', {
      provider: 'codex', mode: 'acp_chat', launch_kind: 'resume', failure_stage: 'initialize',
      error_category: 'timeout', error_code: 'ETIMEDOUT /private/path',
    }).ok, false);
    assert.equal(
      validateTelemetryCommonProps({
        $geoip_disable: false,
        $process_person_profile: false,
        schema_version: TELEMETRY_SCHEMA_VERSION,
        app_version: '2.2.107',
        install_method: 'npm',
        os_platform: 'darwin',
        os_arch: 'arm64',
        node_major: 22,
        ui_locale: 'zh',
      }).ok,
      false,
      '$geoip_disable must always be true',
    );
    assert.equal(
      validateTelemetryCommonProps({
        $geoip_disable: true,
        $process_person_profile: true,
        schema_version: TELEMETRY_SCHEMA_VERSION,
        app_version: '2.2.107',
        install_method: 'npm',
        os_platform: 'darwin',
        os_arch: 'arm64',
        node_major: 22,
        ui_locale: 'zh',
      }).ok,
      false,
      '$process_person_profile must always be false',
    );
    assert.equal(classifyTelemetryErrorCategory('spawn /Users/alice/bin/codex ENOENT'), 'cli_not_found');
    assert.equal(classifyTelemetryErrorCategory('401 Unauthorized: token sk-secret-123'), 'auth_missing');
    assert.equal(classifyTelemetryErrorCategory('ACP initialize handshake rejected'), 'acp_handshake');
    assert.equal(classifyTelemetryErrorCategory('ACP executable is not executable: /private/tool'), 'executable_invalid');
    assert.equal(classifyTelemetryErrorCategory('ACP session/new returned an invalid session id'), 'session_failed');
    assert.equal(classifyTelemetryErrorCategory('ACP protocol version mismatch'), 'protocol_mismatch');
    assert.equal(classifyTelemetryErrorCategory('unclassified ACP failure'), 'unknown');
    assert.equal(classifyTelemetryErrorCategory('timed out after 32000 ms'), 'timeout');
    assert.equal(classifyTelemetryErrorCategory({ code: -32000 }), 'auth_missing');
    assert.equal(classifyTelemetryErrorCategory('initialization failed', 'initialize', 'EACCES'), 'executable_invalid');
    assert.equal(classifyTelemetryErrorCategory('host error', 'host', 'ACP_RUNTIME_HOST_PROTOCOL_MISMATCH'), 'protocol_mismatch');
    assert.equal(classifyTelemetryErrorCategory('ACP session/load timed out', 'session_load'), 'timeout');
    assert.equal(normalizeTelemetryProvider('codex resume demo'), 'codex');
    assert.equal(normalizeTelemetryProvider('pi --session demo'), 'pi');
    assert.equal(validateClientTelemetryReport({ kind: 'kanban_view', action: 'created' }).ok, false);
    assert.equal(validateClientTelemetryReport({ kind: 'kanban_view', action: 'board_opened', id: 'secret' }).ok, false);
    assert.equal(validateTelemetryEventProps('kanban_action', { action: 'moved', source: 'web', actor: 'secret' }).ok, false);
    assert.equal(validateTelemetryEventProps('kanban_action', { action: 'card_viewed', source: 'api' }).ok, false);
    assert.equal(classifyTelemetryErrorCategory('request timed out after 10000ms'), 'timeout');
    assert.equal(classifyTelemetryErrorCategory('random internal failure'), 'unknown');
    assert.equal(normalizeTelemetryProvider('claude-code'), 'claude');
    assert.equal(normalizeTelemetryProvider('agy'), 'antigravity');
    assert.equal(normalizeTelemetryProvider('dsh'), 'dsh');
    assert.equal(normalizeTelemetryProvider('deepseek-harness'), 'dsh');
    assert.equal(normalizeTelemetryProvider('copilot'), 'copilot');
    assert.equal(normalizeTelemetryProvider('github-copilot'), 'copilot');
    assert.equal(normalizeTelemetryProvider('zsh'), 'shell');
    assert.equal(normalizeTelemetryProvider('/private/custom-cli'), 'other');
    assert.equal(validateClientTelemetryReport({ kind: 'feature_used', feature: 'review', extra: 1 }).ok, false);
    assert.equal(validateClientTelemetryReport({ kind: 'daemon_started' }).ok, false);
  }

  // 4. End-to-end delivery over real loopback HTTP /batch/, deduplication across restart, privacy notice, and ID reset
  {
    const configDir = makeTempConfigDir();
    const stub = await startStubTelemetryServer();
    try {
      let currentTime = new Date(2026, 11, 12, 10, 0, 0).getTime();
      const settings: { language: string; telemetryEnabled?: boolean } = { language: 'zh' };

      const makeService = () => new TelemetryService({
        allowInTest: true,
        appVersion: '2.2.107',
        buildConfig: {
          writeKey: 'phc_stub_write_key',
          host: stub.host,
          installMethod: 'npm',
        },
        configDir,
        env: {},
        flushIntervalMs: 60_000,
        getSettings: () => settings,
        now: () => currentTime,
        platform: 'linux',
        arch: 'x64',
        nodeMajor: 22,
      });

      const service1 = makeService();
      const firstNotice = service1.consumeFirstLaunchNotice();
      assert.equal(firstNotice.shouldPrint, true);
      assert(firstNotice.lines.join('\n').includes('隐私'));
      assert.equal(service1.consumeFirstLaunchNotice().shouldPrint, false, 'Notice must print only once');

      assert.equal(service1.recordDaemonStarted({
        hasProjects: true,
        configuredProviderCount: 2,
        isDesktopManaged: false,
      }), true);
      await service1.flush();

      assert.equal(service1.recordClientConnected({ surface: 'code_web', accessScope: 'remote' }), true);
      assert.equal(service1.recordClientConnected({ surface: 'code_web', accessScope: 'remote' }), false, 'Same-day duplicate must be suppressed');
      assert.equal(service1.recordAgentStarted({
        provider: 'codex',
        mode: 'acp',
        launchKind: 'new',
        surface: 'code_web',
        accessScope: 'remote',
      }), true);
      assert.equal(service1.recordHumanInteraction({
        surface: 'code_web',
        accessScope: 'remote',
        triggerAction: 'agent_prompt',
      }), false, 'daily_active already recorded today by agent_start');
      assert.equal(service1.recordAgentTurnCompleted({
        provider: 'codex',
        mode: 'acp',
        outcome: 'completed',
        durationMs: 25_000,
      }), true);
      assert.equal(service1.recordFeatureUsed({ feature: 'review' }), true);
      assert.equal(service1.recordFeatureUsed({ feature: 'review' }), false, 'Same-day feature duplicate must be suppressed');
      await service1.flush();

      const allEvents = stub.requests.flatMap(request => request.body.batch);
      assert.deepEqual(
        allEvents.map(event => event.event),
        ['daemon_started', 'client_connected', 'agent_started', 'daily_active', 'agent_turn_completed', 'feature_used'],
      );
      for (const req of stub.requests) {
        assert.equal(req.url, '/batch/');
        assert.equal(req.body.api_key, 'phc_stub_write_key');
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers.authorization, undefined);
      }
      for (const event of allEvents) {
        assert.equal(event.properties.$geoip_disable, true);
        assert.equal(event.properties.$process_person_profile, false);
        assert.equal(event.properties.schema_version, 2);
        assert.equal(event.properties.app_version, '2.2.107');
        assert.equal(event.properties.install_method, 'npm');
      }
      const firstInstallId = allEvents[0]!.distinct_id;
      const evDaemon = allEvents[0]!;
      assert.equal(evDaemon.event, 'daemon_started');
      assert.equal(evDaemon.properties.is_first_launch, true);
      const evAgent = allEvents[2]!;
      assert.equal(evAgent.event, 'agent_started');
      assert.equal(evAgent.properties.is_first_agent, true);
      const evDaily = allEvents[3]!;
      assert.equal(evDaily.event, 'daily_active');
      assert.equal(evDaily.properties.days_since_first_launch_bucket, 'd0');
      const evTurn = allEvents[4]!;
      assert.equal(evTurn.event, 'agent_turn_completed');
      assert.equal(evTurn.properties.duration_bucket, '10s_1m');

      // Restart on the same calendar day: is_first_launch=false, daily_active still deduplicated
      const service2 = makeService();
      assert.equal(service2.consumeFirstLaunchNotice().shouldPrint, false);
      assert.equal(service2.recordDaemonStarted({
        hasProjects: true,
        configuredProviderCount: 2,
        isDesktopManaged: false,
      }), true);
      assert.equal(service2.recordHumanInteraction({
        surface: 'code_mobile_web',
        accessScope: 'remote',
        triggerAction: 'terminal_input',
      }), false);
      await service2.flush();
      const restartDaemon = stub.requests.at(-1)!.body.batch[0]!;
      assert.equal(restartDaemon.event, 'daemon_started');
      assert.equal(restartDaemon.properties.is_first_launch, false);
      assert.equal(restartDaemon.distinct_id, firstInstallId);

      // Next calendar day: daily_active fires again with d1_3
      currentTime += 24 * 60 * 60 * 1000;
      assert.equal(service2.recordHumanInteraction({
        surface: 'code_mobile_web',
        accessScope: 'remote',
        triggerAction: 'terminal_input',
      }), true);
      await service2.flush();
      const day1Active = stub.requests.at(-1)!.body.batch[0]!;
      assert.equal(day1Active.event, 'daily_active');
      assert.equal(day1Active.properties.days_since_first_launch_bucket, 'd1_3');
      assert.equal(day1Active.properties.trigger_surface, 'code_mobile_web');

      // Opt-out clears queue and emits ZERO packets (no opt-out event)
      const beforeOptOutCount = stub.requests.length;
      service2.recordFeatureUsed({ feature: 'harness' });
      assert.equal(service2.getQueuedCountForTest(), 1);
      settings.telemetryEnabled = false;
      service2.syncConsent();
      assert.equal(service2.getQueuedCountForTest(), 0);
      assert.equal(service2.getRuntimeStateForTest(), 'disabled');
      await service2.flush();
      assert.equal(stub.requests.length, beforeOptOutCount, 'Opt-out must not send any telemetry packet');
    } finally {
      await stub.close();
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 5. Backoff on 500, drop on 400, process-lifetime disable on 401, queue cap, and rate caps
  {
    const configDir = makeTempConfigDir();
    try {
      let nextStatus = 500;
      let fetchCalls = 0;
      let now = 1_750_000_000_000;

      const service = new TelemetryService({
        allowInTest: true,
        appVersion: '2.2.107',
        buildConfig: {
          writeKey: 'phc_stub',
          host: 'http://127.0.0.1:1',
          installMethod: 'npm',
        },
        configDir,
        env: {},
        flushIntervalMs: 60_000,
        getSettings: () => ({ language: 'en' }),
        now: () => now,
        fetchFn: async () => {
          fetchCalls += 1;
          return { ok: nextStatus >= 200 && nextStatus < 300, status: nextStatus };
        },
      });

      service.recordAgentTurnCompleted({ provider: 'codex', mode: 'acp', outcome: 'completed', durationMs: 5_000 });
      await service.flush();
      assert.equal(fetchCalls, 1);
      assert.equal(service.getRuntimeStateForTest(), 'backing_off');
      assert.equal(service.getQueuedCountForTest(), 1, 'Retryable 500 must retain event in bounded queue');

      // Token bucket caps per-event bursts at 10 per minute
      let accepted = 0;
      for (let i = 0; i < 15; i += 1) {
        if (service.beginAgentStart({ command: 'codex', workspace: null, home: 'default', mode: 'terminal', resume: false })({ error: 'timeout' })) {
          accepted += 1;
        }
      }
      assert.equal(accepted, 10, 'Per-event token bucket must cap burst at 10/min');

      // HTTP 400 drops poison-pill batch cleanly
      const badReqService = new TelemetryService({
        allowInTest: true,
        appVersion: '2.2.107',
        buildConfig: { writeKey: 'phc_stub', host: 'http://127.0.0.1:1', installMethod: 'npm' },
        configDir,
        env: {},
        flushIntervalMs: 60_000,
        getSettings: () => ({ language: 'en' }),
        now: () => now,
        fetchFn: async () => ({ ok: false, status: 400 }),
      });
      badReqService.recordAgentTurnCompleted({ provider: 'claude', mode: 'acp', outcome: 'failed', durationMs: 2_000 });
      await badReqService.flush();
      assert.equal(badReqService.getQueuedCountForTest(), 0, 'HTTP 400 batch must be dropped');

      // HTTP 401 disables telemetry for process lifetime
      const unauthService = new TelemetryService({
        allowInTest: true,
        appVersion: '2.2.107',
        buildConfig: { writeKey: 'phc_bad', host: 'http://127.0.0.1:1', installMethod: 'npm' },
        configDir,
        env: {},
        flushIntervalMs: 60_000,
        getSettings: () => ({ language: 'en' }),
        now: () => now,
        fetchFn: async () => ({ ok: false, status: 401 }),
      });
      unauthService.recordAgentTurnCompleted({ provider: 'claude', mode: 'acp', outcome: 'completed', durationMs: 2_000 });
      await unauthService.flush();
      assert.equal(unauthService.getRuntimeStateForTest(), 'disabled');
      assert.equal(unauthService.getStatus().enabled, false);
      assert.equal(unauthService.recordAgentTurnCompleted({ provider: 'claude', mode: 'acp', outcome: 'completed', durationMs: 2_000 }), false);

      // Keep timer state deterministic before cleanup
      nextStatus = 200;
      now += 60_000;
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 6. Router, Settings mutation validation, read-only guards, and access scope classification
  {
    assert.equal(resolveRequestAccessScope({ socket: { remoteAddress: '127.0.0.1' } }), 'local');
    assert.equal(resolveRequestAccessScope({ socket: { remoteAddress: '::ffff:127.0.0.1' } }), 'local');
    assert.equal(resolveRequestAccessScope({ socket: { remoteAddress: '10.0.0.5' } }), 'remote');
    assert.equal(
      resolveRequestAccessScope({
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'x-forwarded-for': '203.0.113.10, 127.0.0.1' },
      }),
      'remote',
    );

    const configDir = makeTempConfigDir();
    const configManager = new ConfigManager({ configDir });
    configManager.init();
    const service = new TelemetryService({
      allowInTest: true,
      appVersion: '2.2.107',
      buildConfig: { writeKey: 'phc_router_test', host: DEFAULT_TELEMETRY_HOST, installMethod: 'npm' },
      configDir,
      env: {},
      flushIntervalMs: 60_000,
      getSettings: () => configManager.getSettings(),
      fetchFn: async () => ({ ok: true, status: 200 }),
    });

    const app = express();
    let currentAccessMode: 'owner' | 'read-only' = 'owner';
    app.use((req: { authAccessMode?: string }, _res: unknown, next: () => void) => {
      req.authAccessMode = currentAccessMode;
      next();
    });
    app.use('/api/telemetry', createTelemetryRouter(service));
    const mutations: string[] = [];
    const { createKanbanRouter } = require('../kanban-router.cjs');
    app.use('/api/kanban', createKanbanRouter(configDir, undefined, undefined,
      (action: string, source: string) => mutations.push(source + '/' + action)));
    app.use('/api/settings', createSettingsMutationRouter({
      getSettings: () => configManager.getSettings(),
      invalidateAgentExtensionInventory: () => {},
      invalidateAgentSessionInventory: () => {},
      normalizeAgentHomes: (value: unknown) => configManager.normalizeAgentHomes(value),
      onTelemetryPreferenceChanged: () => { service.syncConsent(); },
      probeBrowser: async () => ({ available: false, reason: 'test' }),
      probeBrowserAvailability: async () => false,
      probeComputer: async () => ({ available: false, reason: 'test' }),
      publishSettingsMetadata: () => {},
      refreshBrowserCapability: async () => {},
      refreshComputerCapability: async () => {},
      resetAllComputerContainers: async () => {},
      stopAllBrowsers: async () => {},
      stopAllComputers: async () => {},
      stopAllLanguageServers: async () => {},
      updateSettings: (patch: Record<string, unknown>) => configManager.updateSettings(patch),
    }));

    const server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const invalidSettings = await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telemetryEnabled: 'yes' }),
      });
      assert.equal(invalidSettings.status, 400);

      const disableRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telemetryEnabled: false }),
      });
      assert.equal(disableRes.status, 200);

      const statusRes = await fetch(`${baseUrl}/api/telemetry/status`);
      assert.equal(statusRes.status, 200);
      const statusJson = await statusRes.json() as { telemetry: { enabled: boolean; reason: string } };
      assert.equal(statusJson.telemetry.enabled, false);
      assert.equal(statusJson.telemetry.reason, 'user_opt_out');

      // Re-enable and send a valid + invalid client event
      await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telemetryEnabled: true }),
      });
      const badClientEvent = await fetch(`${baseUrl}/api/telemetry/client-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'feature_used', feature: 'review', secretPath: '/etc/passwd' }),
      });
      assert.equal(badClientEvent.status, 400);

      const okClientEvent = await fetch(`${baseUrl}/api/telemetry/client-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'client_connected', surface: 'code_web' }),
      });
      assert.equal(okClientEvent.status, 200);
      assert.equal(service.getQueuedCountForTest(), 1);

      // Read-only access cannot record client events
      currentAccessMode = 'read-only';
      const readOnlyEvent = await fetch(`${baseUrl}/api/telemetry/client-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'feature_used', feature: 'kanban' }),
      });
      assert.equal(readOnlyEvent.status, 200);
      assert.equal(service.getQueuedCountForTest(), 1, 'Read-only viewer must never record telemetry');
      const postView = (action: string) => fetch(`${baseUrl}/api/telemetry/client-event`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'kanban_view', action }),
      });
      await postView('board_opened');
      assert.equal(service.getQueuedCountForTest(), 1);
      currentAccessMode = 'owner';
      assert.equal((await postView('claimed')).status, 400);
      await postView('board_opened');
      await postView('card_viewed');
      assert.equal(service.getQueuedCountForTest(), 4, 'two views plus a single daily feature event');
      await service.flush();
      const write = async (route: string, body: unknown, method = 'POST') => {
        const response = await fetch(baseUrl + '/api/kanban/' + route, {
          method, headers: { 'Content-Type': 'application/json', ...(method === 'PUT' ? { 'X-Farming-Kanban-Client': 'web' } : {}) },
          body: JSON.stringify(body),
        });
        return response.status;
      };
      const card = { expected_version: 0, item: { id: 'PRIVATE', title: 'Secret', column: 'backlog' } };
      assert.equal(await write('items/PRIVATE', card, 'PUT'), 201);
      assert.equal(await write('items/PRIVATE', card, 'PUT'), 409);
      await fetch(baseUrl + '/api/kanban/board');
      await fetch(baseUrl + '/api/kanban/items/PRIVATE');
      assert.deepEqual(mutations, ['web/created']);
      const action = (expected_version: number, op: string, extra: Record<string, string>) =>
        write('items/PRIVATE/actions', { expected_version, action: { op, actor: 'user', reason: 'private', ...extra } });
      assert.equal(await write('claim', { op: 'claim', actor: 'user' }), 200);
      assert.equal(await action(1, 'move', { column: 'review' }), 409);
      assert.equal(await action(2, 'stage', { stage: 'implement' }), 200);
      assert.equal(await action(3, 'stage', { stage: 'verify' }), 200);
      assert.equal(await action(4, 'move', { column: 'review' }), 200);
      assert.equal(await action(5, 'close', { outcome: 'resolved' }), 200);
      assert.equal(await action(6, 'reopen', { column: 'backlog' }), 200);
      assert.equal(await action(7, 'close', { outcome: 'cancelled' }), 200);
      assert.deepEqual(mutations, ['web/created', 'api/claimed', 'api/stage_changed', 'api/stage_changed',
        'api/moved', 'api/completed', 'api/reopened', 'api/closed']);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // Correlate only subsequent attempts with the same local launch context.
  {
    const configDir = makeTempConfigDir();
    const stub = await startStubTelemetryServer();
    try {
      let time = Date.now();
      const settings = { telemetryEnabled: true };
      const service = new TelemetryService({
        allowInTest: true, configDir, env: {}, appVersion: '2.2.109', now: () => time,
        getSettings: () => settings, buildConfig: { host: stub.host, writeKey: 'phc_stub', installMethod: 'npm' },
      });
      const attempt = (overrides = {}) => service.beginAgentStart({
        command: 'env X=private "/private/path/codex" resume private-session',
        workspace: '/private/project', home: 'private-home', mode: 'chat', resume: false, ...overrides,
      });
      const overlap = attempt();
      attempt()({ error: 'private error detail', stage: 'session_load', code: '-32600', sessionIssue: 'session_external_writer' });
      attempt()({ error: 'private error detail', stage: 'session_load', code: 'private error code', sessionIssue: 'private issue' });
      overlap({});
      attempt({ workspace: '/different' })({});
      attempt({ home: 'other' })({});
      attempt({ mode: 'terminal' })({});
      attempt({ command: 'codex' })({});
      time += 75_000;
      attempt()({ error: 'private error', stage: 'initialize', code: 'ETIMEDOUT' });
      const retry = attempt();
      const duplicate = attempt();
      retry({});
      retry({});
      duplicate({});
      attempt()({ error: 'private error', stage: 'spawn' });
      time += 31 * 60_000;
      attempt()({});
      attempt()({ error: 'private error', stage: 'configure' });
      await service.flush();
      settings.telemetryEnabled = false;
      service.syncConsent();
      settings.telemetryEnabled = true;
      attempt()({});
      await service.flush();
      const events = stub.requests.flatMap(request => request.body.batch);
      assert(!JSON.stringify(events).includes('private'));
      const recovered = events.filter(event => event.event === 'agent_start_recovered');
      assert.equal(recovered.length, 1);
      const props = recovered[0]!.properties;
      assert.equal(props.provider, 'codex');
      assert.equal(props.launch_kind, 'resume');
      assert.equal(props.failure_stage, 'session_load');
      assert.equal(props.error_category, 'session_external_writer');
      assert.equal(props.error_code, '-32600');
      assert(events.some(e => e.event === 'agent_start_failed' && e.properties.error_category === 'session_failed'
        && e.properties.error_code === 'unknown'));
      assert.equal(props.duration_bucket, '1m_5m');
      assert(events.some(e => e.event === 'agent_started' && e.properties.launch_kind === 'new'));
      assert(events.some(e => e.event === 'agent_start_failed' && e.properties.error_category === 'timeout'
        && e.properties.error_code === 'ETIMEDOUT' && e.properties.failure_stage === 'initialize'));
    } finally {
      await stub.close();
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }
  console.log('Telemetry tests passed.');
}

runTests().catch(error => {
  console.error(error);
  process.exit(1);
});
