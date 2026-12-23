const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { createUsageRouter } = require('../usage-router.cjs');
const {
  UsageMonitor,
  buildDailyUsage,
  buildUsageDayDetail,
  buildUsageTimeline,
  collectClaudeUsage,
  collectCodexUsage,
  collectOpenCodeDailyEvents,
  readClaudeAuthStatus,
  readCodexAuthStatus,
} = require('../usage-monitor.cjs');

type HttpServer = import('http').Server;

function serverPort(server: HttpServer): number {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP listener');
  return address.port;
}

async function verifyUsageRouterBehavior() {
  const calls: Array<[string, unknown?]> = [];
  let invalidations = 0;
  let failure: { operation: 'summary' | 'day'; error: Error } | null = null;
  const service = {
    async getUsageSummary(options) {
      calls.push(['summary', options]);
      if (failure?.operation === 'summary') throw failure.error;
      return { sampledAt: 123, totalTokens: 456 };
    },
    async getUsageDay(date, options) {
      calls.push(['day', { date, ...options }]);
      if (failure?.operation === 'day') throw failure.error;
      return { date, totalTokens: 78 };
    },
    invalidateDailyCache() {
      invalidations += 1;
    },
  };
  const app = express();
  app.use('/api/usage', createUsageRouter(service));
  const server = await new Promise<HttpServer>(resolve => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${serverPort(server)}/api/usage`;

  try {
    const regular = await fetch(baseUrl);
    assert.strictEqual(regular.status, 200);
    assert.deepStrictEqual(await regular.json(), {
      usage: { sampledAt: 123, totalTokens: 456 },
    });
    assert.deepStrictEqual(calls.at(-1), ['summary', {}]);
    assert.strictEqual(invalidations, 0);

    const live = await fetch(`${baseUrl}?live=1`);
    assert.strictEqual(live.status, 200);
    assert.deepStrictEqual(calls.at(-1), ['summary', { maxAgeMs: 15_000 }]);
    assert.strictEqual(invalidations, 0);

    const fresh = await fetch(`${baseUrl}?fresh=1&live=1`);
    assert.strictEqual(fresh.status, 200);
    assert.deepStrictEqual(calls.at(-1), ['summary', { force: true }]);
    assert.strictEqual(invalidations, 1);

    const day = await fetch(`${baseUrl}/day?date=%202026-08-08%20&fresh=1&live=1`);
    assert.strictEqual(day.status, 200);
    assert.deepStrictEqual(await day.json(), {
      detail: { date: '2026-08-08', totalTokens: 78 },
    });
    assert.deepStrictEqual(calls.at(-1), ['day', {
      date: '2026-08-08',
      fresh: true,
      live: true,
    }]);

    failure = { operation: 'summary', error: new Error('summary unavailable') };
    const summaryError = await fetch(baseUrl);
    assert.strictEqual(summaryError.status, 500);
    assert.deepStrictEqual(await summaryError.json(), { error: 'summary unavailable' });

    failure = { operation: 'summary', error: new Error('') };
    const summaryFallback = await fetch(baseUrl);
    assert.strictEqual(summaryFallback.status, 500);
    assert.deepStrictEqual(await summaryFallback.json(), { error: 'Failed to read usage information' });

    failure = { operation: 'day', error: new RangeError('date must be valid') };
    const invalidDate = await fetch(`${baseUrl}/day?date=2026-02-30`);
    assert.strictEqual(invalidDate.status, 400);
    assert.deepStrictEqual(await invalidDate.json(), { error: 'date must be valid' });

    failure = { operation: 'day', error: new Error('') };
    const dayFallback = await fetch(`${baseUrl}/day?date=2026-08-08`);
    assert.strictEqual(dayFallback.status, 500);
    assert.deepStrictEqual(await dayFallback.json(), { error: 'Failed to read usage day information' });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

async function run() {
  await verifyUsageRouterBehavior();

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-usage-monitor-'));
  const codexHome = path.join(root, 'codex');
  const secondCodexHome = path.join(root, 'codex-secondary');
  const claudeHome = path.join(root, 'claude');
  const openCodeHome = path.join(root, 'opencode');
  const qoderHome = path.join(root, 'qoder');
  const codexSessionDir = path.join(codexHome, 'sessions', '2026', '06', '28');
  const secondCodexSessionDir = path.join(secondCodexHome, 'sessions', '2026', '06', '28');
  const claudeProjectDir = path.join(claudeHome, 'projects', '-repo-usage');
  const now = Date.parse('2026-06-28T12:00:00.000Z');
  const windowMs = 5 * 60 * 1000;

  fs.mkdirSync(codexSessionDir, { recursive: true });
  fs.mkdirSync(secondCodexSessionDir, { recursive: true });
  fs.mkdirSync(claudeProjectDir, { recursive: true });

  fs.writeFileSync(path.join(codexSessionDir, 'rollout-usage.jsonl'), [
    JSON.stringify({
      timestamp: '2026-06-28T11:52:00.000Z',
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { total_tokens: 1000 },
          last_token_usage: { input_tokens: 800, output_tokens: 200, total_tokens: 1000 },
        },
        rate_limits: {
          limit_id: 'codex',
          primary: { used_percent: 12, window_minutes: 300, resets_at: 1782558828 },
        },
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-28T11:58:30.000Z',
      type: 'event_msg',
      payload: {
        type: 'agent_message',
        message: 'Completed the current turn.',
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-28T11:59:00.000Z',
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { input_tokens: 1400, output_tokens: 200, total_tokens: 1600 },
          last_token_usage: { input_tokens: 400, output_tokens: 200, total_tokens: 600 },
        },
        rate_limits: {
          limit_id: 'codex',
          primary: { used_percent: 44, window_minutes: 300, resets_at: 1782558828 },
          secondary: { used_percent: 9, window_minutes: 10080, resets_at: 1782952632 },
          plan_type: 'pro',
        },
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-28T11:59:30.000Z',
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { input_tokens: 1400, output_tokens: 200, total_tokens: 1600 },
          last_token_usage: { input_tokens: 400, output_tokens: 200, total_tokens: 600 },
        },
        rate_limits: {
          limit_id: 'codex',
          primary: { used_percent: 44, window_minutes: 300, resets_at: 1782558828 },
          secondary: { used_percent: 9, window_minutes: 10080, resets_at: 1782952632 },
          plan_type: 'pro',
        },
      },
    }),
    JSON.stringify({
      timestamp: '2026-06-28T11:59:45.000Z',
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {},
        rate_limits: {
          limit_id: 'codex_bengalfox',
          limit_name: 'GPT-5.3-Codex-Spark',
          primary: { used_percent: 0, window_minutes: 300, resets_at: 1782600000 },
          secondary: { used_percent: 0, window_minutes: 10080, resets_at: 1783000000 },
          plan_type: 'pro',
        },
      },
    }),
  ].join('\n'));

  fs.writeFileSync(path.join(claudeProjectDir, 'session.jsonl'), [
    JSON.stringify({
      type: 'assistant',
      timestamp: '2026-06-28T11:50:00.000Z',
      message: {
        role: 'assistant',
        usage: { input_tokens: 9999, output_tokens: 9999 },
      },
    }),
    JSON.stringify({
      type: 'assistant',
      timestamp: '2026-06-28T11:58:00.000Z',
      message: {
        role: 'assistant',
        usage: {
          input_tokens: 100,
          cache_creation_input_tokens: 30,
          cache_read_input_tokens: 20,
          output_tokens: 50,
        },
      },
    }),
  ].join('\n'));

  fs.writeFileSync(path.join(secondCodexSessionDir, 'rollout-secondary.jsonl'), JSON.stringify({
    timestamp: '2026-06-28T11:40:00.000Z',
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: { input_tokens: 40, output_tokens: 10, total_tokens: 50 },
        last_token_usage: { input_tokens: 40, output_tokens: 10, total_tokens: 50 },
      },
    },
  }));

  const codexUsage = await collectCodexUsage({
    codexHome,
    claudeHome,
    configDir: root,
    now,
    windowMs,
  });
  assert.strictEqual(codexUsage.quota.available, false, 'proxy/session log quotas must never masquerade as account quotas');
  assert.strictEqual(codexUsage.tokenUsage.totalTokens, 600);
  assert.strictEqual(codexUsage.tokenUsage.tokensPerMinute, 120);

  const claudeUsage = await collectClaudeUsage({
    codexHome,
    claudeHome,
    configDir: root,
    now,
    windowMs,
  });
  assert.strictEqual(claudeUsage.quota.available, false);
  assert.strictEqual(claudeUsage.tokenUsage.totalTokens, 200);
  assert.strictEqual(claudeUsage.tokenUsage.tokensPerMinute, 40);

  const timeline = buildUsageTimeline({
    codex: codexUsage.tokenEvents,
    claude: claudeUsage.tokenEvents,
  }, { now, windowMs: 60 * 60 * 1000, bucketCount: 30 });
  assert.strictEqual(timeline.points.length, 30);
  assert.strictEqual(timeline.bucketMs, 2 * 60 * 1000);
  assert.strictEqual(timeline.totalTokens, 21_798);
  assert.strictEqual(timeline.averageTokensPerMinute, 363.3);
  assert(timeline.peakTokensPerMinute > 0);
  assert(timeline.activeBucketCount >= 2);
  assert(timeline.points.some(point => point.providers.codex > 0));
  assert(timeline.points.some(point => point.providers.claude > 0));

  const localMidnight = new Date(now);
  localMidnight.setHours(0, 0, 0, 0);
  const daily = buildDailyUsage({
    codex: [{
      timestamp: localMidnight.getTime() - 60_000,
      totalTokens: 120,
      inputTokens: 70,
      outputTokens: 20,
      cacheReadTokens: 30,
    }],
    claude: [{
      timestamp: localMidnight.getTime() + 60_000,
      totalTokens: 200,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 20,
      cacheWriteTokens: 30,
    }],
  }, { now, days: 3 });
  assert.strictEqual(daily.points.length, 3);
  assert.strictEqual(daily.points[1].totalTokens, 120, 'token events before local midnight stay on the prior day');
  assert.strictEqual(daily.points[2].totalTokens, 200, 'token events after local midnight stay on the current day');
  assert.strictEqual(daily.points[2].providers.claude.totalTokens, 200);
  assert.strictEqual(daily.summary.sevenDayTokens, 320);

  const detailDate = '2026-06-28';
  const usageDay = buildUsageDayDetail({
    codex: [{
      timestamp: new Date(2026, 5, 28, 9, 15).getTime(),
      agentId: 'codex-agent-a',
      agentLabel: 'Codex Agent A',
      totalTokens: 180,
      inputTokens: 80,
      outputTokens: 20,
      cacheReadTokens: 80,
    }],
    claude: [{
      timestamp: new Date(2026, 5, 28, 9, 45).getTime(),
      agentId: 'claude-agent-b',
      agentLabel: 'Claude Agent B',
      totalTokens: 70,
      inputTokens: 30,
      outputTokens: 30,
      cacheWriteTokens: 10,
    }, {
      timestamp: new Date(2026, 5, 28, 17, 5).getTime(),
      agentId: 'claude-agent-b',
      agentLabel: 'Claude Agent B',
      totalTokens: 50,
      inputTokens: 25,
      outputTokens: 25,
    }],
  }, { date: detailDate });
  assert.strictEqual(usageDay.date, detailDate);
  assert.strictEqual(usageDay.hours.length, 24);
  assert.strictEqual(usageDay.hours[9].totalTokens, 250);
  assert.strictEqual(usageDay.hours[17].totalTokens, 50);
  assert.strictEqual(usageDay.hours[9].agents['codex:codex-agent-a'].totalTokens, 180);
  assert.strictEqual(usageDay.hours[9].agents['claude:claude-agent-b'].totalTokens, 70);
  assert.strictEqual(usageDay.agents.length, 2);
  assert.strictEqual(usageDay.agents[0].label, 'Codex Agent A');
  assert.strictEqual(usageDay.providers.codex.totalTokens, 180);
  assert.strictEqual(usageDay.providers.claude.totalTokens, 120);
  assert.strictEqual(usageDay.total.totalTokens, 300);
  assert.throws(
    () => buildUsageDayDetail({}, { date: '2026-02-30' }),
    /valid local date/,
  );

  const calls = [];
  const commandRunner = async (command, args) => {
    calls.push([command, args]);
    if (command === 'agy') {
      if (args[0] === '--version') return { stdout: '1.5.23' };
      assert.deepStrictEqual(args, ['--gemini_dir', root, '--app_data_dir', 'agy-home', 'usage', '--json']);
      return { stdout: JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
        { name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-10T00:00:00Z' }] },
        { name: 'Other models', buckets: [{ window: 'weekly', remaining_fraction: 0.75 }, { window: 'unknown' }] },
      ] } } }) };
    }
    if (command === 'codex') {
      return { stdout: 'Logged in using ChatGPT\n', stderr: '' };
    }
    if (command === 'claude') {
      return {
        stdout: JSON.stringify({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' }),
        stderr: '',
      };
    }
    throw new Error(`Unexpected command ${command}`);
  };

  const codexAuth = await readCodexAuthStatus(commandRunner);
  const claudeAuth = await readClaudeAuthStatus(commandRunner);
  assert.strictEqual(codexAuth.available, true);
  assert.strictEqual(codexAuth.status, 'Logged in using ChatGPT');
  assert.strictEqual(claudeAuth.loggedIn, true);
  assert.strictEqual(claudeAuth.authMethod, 'oauth_token');

  const openCodeCommandRunner = async (args) => {
    if (args[0] === 'session') {
      return {
        stdout: JSON.stringify([{
          id: 'ses_usage_test',
          created: now - 180_000,
          updated: now - 60_000,
        }]),
      };
    }
    if (args[0] === 'export') {
      return {
        stdout: JSON.stringify({
          messages: [{
            info: {
              role: 'assistant',
              time: { completed: now - 60_000 },
              tokens: {
                total: 300,
                input: 180,
                output: 40,
                reasoning: 10,
                cache: { read: 60, write: 10 },
              },
            },
          }],
        }),
      };
    }
    throw new Error(`Unexpected OpenCode command ${args.join(' ')}`);
  };

  const originalPath = process.env.PATH || '';
  const shadowBin = path.join(root, 'shadow-bin');
  const shadowRg = path.join(shadowBin, process.platform === 'win32' ? 'rg.cmd' : 'rg');
  fs.mkdirSync(shadowBin, { recursive: true });
  fs.writeFileSync(shadowRg, process.platform === 'win32' ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
  if (process.platform !== 'win32') fs.chmodSync(shadowRg, 0o755);
  process.env.PATH = `${shadowBin}${path.delimiter}${originalPath}`;

  const monitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    scanBudgetMs: 30_000,
    codexHome,
    claudeHome,
    openCodeHome,
    qoderHome,
    commandRunner,
    openCodeCommandRunner,
    getProviderHomes() {
      return {
        codex: [
          { id: 'default', path: codexHome },
          { id: 'secondary', path: secondCodexHome },
        ],
        claude: [{ id: 'default', path: claudeHome }],
        agy: [{ id: 'isolated', path: path.join(root, 'agy-home') }],
        opencode: [{ id: 'default', path: openCodeHome }],
        qoder: [{ id: 'default', path: qoderHome }],
      };
    },
    windowMs,
    agentManager: {
      getAgentUsageSnapshots() {
        return {
          windowMs,
          sampledAt: now,
          source: 'terminal-output-estimate',
          totalOutputBytes: 40,
          estimatedOutputTokens: 10,
          estimatedTokensPerMinute: 2,
          agents: [],
        };
      },
    },
    systemMonitor: {
      async getSystemStats() {
        return { cpu: 12, memory: { used: 10, total: 100, percentage: 10 } };
      },
    },
  });
  const summary = await monitor.getUsageSummary({ now });
  assert.strictEqual(summary.providers.length, 9);
  assert.strictEqual(summary.timeline.points.length, 24);
  assert.strictEqual(summary.timeline.windowMs, 24 * 60 * 60 * 1000);
  assert.strictEqual(summary.timeline.bucketMs, 60 * 60 * 1000);
  assert.strictEqual(summary.timeline.startAt % (60 * 60 * 1000), 0);
  assert.strictEqual(summary.timeline.endAt % (60 * 60 * 1000), 0);
  assert.strictEqual(summary.timeline.totalTokens, 22_148);
  assert.strictEqual(summary.liveTimeline.points.length, 60);
  assert.strictEqual(summary.liveTimeline.windowMs, 60 * 60 * 1000);
  assert.strictEqual(summary.liveTimeline.bucketMs, 60 * 1000);
  assert.strictEqual(summary.liveTimeline.startAt % (60 * 1000), 0);
  assert.strictEqual(summary.liveTimeline.endAt % (60 * 1000), 0);
  assert.strictEqual(summary.daily.points.length, 52 * 7);
  assert.strictEqual(summary.daily.syncing, false);
  assert.strictEqual(summary.daily.summary.todayTokens, 22_148);
  assert.strictEqual(summary.daily.points.at(-1).cacheReadTokens, 80);
  assert.strictEqual(summary.daily.points.at(-1).cacheWriteTokens, 40);
  assert.strictEqual(summary.daily.points.at(-1).providers.opencode.totalTokens, 300);
  assert.strictEqual(summary.daily.coverage.find(entry => entry.provider === 'codex').homeCount, 2);
  assert.strictEqual(summary.daily.coverage.find(entry => entry.provider === 'claude').providerName, 'Claude');
  assert.strictEqual(summary.daily.coverage.find(entry => entry.provider === 'qoder').available, false);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'opencode').tokenUsage.totalTokens, 300);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'opencode').tokenUsage.available, true);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'opencode').auth.available, true);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'qoder').tokenUsage.available, false);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'qwen').tokenUsage.available, false);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'pi').tokenUsage.available, false);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'agy').tokenUsage.available, false);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'dsh').tokenUsage.available, false);
  assert.strictEqual(summary.providers.find(entry => entry.provider === 'copilot').tokenUsage.available, false);
  const account = summary.providers.find(entry => entry.provider === 'agy').quota.accounts[0];
  assert.strictEqual(account.homeId, 'isolated');
  assert.deepStrictEqual(account.limits.map(limit => [limit.label, limit.usedPercent]), [
    ['Gemini Models · weekly', 100], ['Other models · weekly', 25],
  ]);
  assert.strictEqual(summary.agentUsage.estimatedTokensPerMinute, 2);
  assert.strictEqual(summary.systemStats.cpu, 12);
  const selectedDay = await monitor.getUsageDay(summary.daily.endDate, { now });
  assert.strictEqual(selectedDay.hours.length, 24);
  assert.strictEqual(selectedDay.total.totalTokens, summary.daily.summary.todayTokens);
  assert(selectedDay.agents.some(agent => agent.provider === 'codex' && agent.sessionId === 'rollout-usage'));
  assert(selectedDay.agents.some(agent => agent.provider === 'claude' && agent.sessionId === 'session'));

  const unavailableOpenCodeMonitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    scanBudgetMs: 30_000,
    codexHome,
    claudeHome,
    openCodeHome,
    qoderHome,
    commandRunner,
    async openCodeCommandRunner() {
      const error = new Error('Command not found') as NodeJS.ErrnoException;
      error.code = 'ENOENT';
      throw error;
    },
    windowMs,
  });
  const unavailableOpenCodeSummary = await unavailableOpenCodeMonitor.getUsageSummary({ now });
  const unavailableOpenCode = unavailableOpenCodeSummary.providers.find(entry => entry.provider === 'opencode');
  assert.strictEqual(unavailableOpenCode.auth.available, false);
  assert.strictEqual(unavailableOpenCode.tokenUsage.available, false);

  const failedExportOpenCodeMonitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    scanBudgetMs: 30_000,
    codexHome,
    claudeHome,
    openCodeHome,
    qoderHome,
    commandRunner,
    async openCodeCommandRunner(args) {
      if (args[0] === 'session') {
        return {
          stdout: JSON.stringify([{
            id: 'ses_export_failure_truthfulness',
            created: now - 180_000,
            updated: now - 60_001,
          }]),
        };
      }
      const error = new Error('OpenCode export failed after listing the session') as NodeJS.ErrnoException;
      error.code = 'EIO';
      throw error;
    },
    windowMs,
  });
  const failedExportSummary = await failedExportOpenCodeMonitor.getUsageSummary({ now });
  const failedExportProvider = failedExportSummary.providers.find(entry => entry.provider === 'opencode');
  assert.strictEqual(failedExportProvider.auth.available, false,
    'listing sessions without exporting every listed session is not exact coverage');
  assert.strictEqual(failedExportProvider.tokenUsage.available, false,
    'partial export coverage must not be rendered as an exact zero token rate');
  const failedExportCoverage = failedExportSummary.daily.coverage.find(entry => entry.provider === 'opencode');
  assert.strictEqual(failedExportCoverage.partial, true);
  assert.strictEqual(failedExportCoverage.sessionCount, 1);
  assert.strictEqual(failedExportCoverage.exportCount, 0);
  const truncatedOpenCode = await collectOpenCodeDailyEvents([openCodeHome], {
    now,
    cutoffMs: now - 24 * 60 * 60 * 1000,
    async openCodeCommandRunner(args) {
      if (args[0] === 'session' && args[1] === 'list') {
        return {
          stdout: JSON.stringify(Array.from({ length: 5_000 }, (_, index) => ({
            id: `old-${index}`,
            updated: now - 2 * 24 * 60 * 60 * 1000,
          }))),
          stderr: '',
        };
      }
      throw new Error(`Unexpected truncated OpenCode command ${args.join(' ')}`);
    },
  });
  assert.strictEqual(truncatedOpenCode.partial, true);
  assert.strictEqual(truncatedOpenCode.available, false);
  assert.match(truncatedOpenCode.reason, /5,000/);
  assert.strictEqual(selectedDay.providers.opencode.totalTokens, 300);
  const liveDay = await monitor.getUsageDay(summary.daily.endDate, { now, live: true });
  const cachedLiveDay = await monitor.getUsageDay(summary.daily.endDate, { now: now + 1_000, live: true });
  assert.strictEqual(cachedLiveDay.sampledAt, liveDay.sampledAt, 'day detail shares the coherent history snapshot');
  const refreshedLiveDay = await monitor.getUsageDay(summary.daily.endDate, { now: now + 5_000, live: true });
  assert.strictEqual(refreshedLiveDay.sampledAt, now + 5_000);
  let convergenceCollectCalls = 0;
  const convergenceMonitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    codexHome,
    claudeHome,
    usageHistoryClient: {
      async collect() {
        convergenceCollectCalls += 1;
        return {
          schemaVersion: 13,
          source: 'test complete history',
          sampledAt: now + 1,
          providers: {
            codex: { events: [], quotaCandidates: [], available: true, fileCount: 0 },
            claude: { events: [], quotaCandidates: [], available: true, fileCount: 0 },
          },
          cache: { scan_complete: true, errors: 0 },
        };
      },
    },
    async openCodeCommandRunner(args) {
      if (args[0] === 'session' && args[1] === 'list') return { stdout: '[]' };
      throw new Error(`Unexpected OpenCode command ${args.join(' ')}`);
    },
  });
  convergenceMonitor.dailyCache.value = { ...monitor.dailyCache.value, daily: { ...monitor.dailyCache.value.daily, syncing: true } };
  convergenceMonitor.dailyCache.fetchedAt = now;
  const convergedHistory = await convergenceMonitor.getDailyUsage({ now: now + 1 });
  assert.strictEqual(convergenceCollectCalls, 1,
    'a syncing monitor snapshot must re-read the history client instead of staying cached for five minutes');
  assert.strictEqual(convergedHistory.daily.syncing, false,
    'the next summary refresh must expose a completed background history scan');
  const syncingHistoryMonitor = new UsageMonitor({
    commandRunner,
    openCodeHome,
    getProviderHomes: () => ({ agy: [path.join(root, 'agy-home')], copilot: [path.join(root, 'copilot')] }),
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    codexHome,
    claudeHome,
    usageHistoryClient: {
      async collect() {
        return {
          schemaVersion: 13,
          source: 'test syncing history',
          sampledAt: now,
          providers: {
            codex: { events: [], quotaCandidates: [], available: true, partial: true, fileCount: 12 },
            claude: { events: [], quotaCandidates: [], available: true, partial: true, fileCount: 4 },
          },
          cache: { scan_complete: false, errors: 0 },
        };
      },
    },
    async openCodeCommandRunner(args) {
      if (args[0] === 'session' && args[1] === 'list') return { stdout: '[]' };
      throw new Error(`Unexpected OpenCode command ${args.join(' ')}`);
    },
  });
  const syncingSummary = await syncingHistoryMonitor.getUsageSummary({ now, fresh: true });
  assert.strictEqual(syncingSummary.daily.syncing, true);
  assert.strictEqual(syncingSummary.daily.partial, true,
    'syncing local-history providers with withheld events must mark daily history partial');
  const syncingCodexCoverage = syncingSummary.daily.coverage.find(entry => entry.provider === 'codex');
  assert.strictEqual(syncingCodexCoverage.partial, true);
  assert.match(String(syncingCodexCoverage.reason), /syncing/i);
  const syncingCodexProvider = syncingSummary.providers.find(entry => entry.provider === 'codex');
  assert.strictEqual(syncingCodexProvider.tokenUsage.available, false,
    'withheld syncing events must not masquerade as an exact zero token rate');
  assert.strictEqual(syncingCodexProvider.tokenUsage.partial, true);
  assert.strictEqual(syncingCodexProvider.tokenUsage.totalTokens, null);
  assert.strictEqual(syncingCodexProvider.tokenUsage.tokensPerMinute, null);
  const historicalDay = await monitor.getUsageDay(summary.daily.endDate, { now: now + 5_000, live: false });
  assert.notStrictEqual(historicalDay, refreshedLiveDay, 'non-live reads should stay on the heavy daily-history cache');
  const cachedSummary = await monitor.getUsageSummary({ now: now + 1_000 });
  assert.strictEqual(cachedSummary.daily, monitor.dailyCache.value.daily, 'summary and detail use the same cached history');
  const refreshedSummary = await monitor.getUsageSummary({ now: now + 2_000, fresh: true });
  assert.notStrictEqual(refreshedSummary.daily, summary.daily, 'an explicit fresh read should rebuild daily history');

  const healthyCodexOnlyMonitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    codexHome,
    claudeHome,
    openCodeHome,
    commandRunner,
    async openCodeCommandRunner(args) {
      if (args[0] === 'session' && args[1] === 'list') return { stdout: '[]', stderr: '' };
      throw new Error(`Unexpected OpenCode command ${args.join(' ')}`);
    },
    usageHistoryClient: {
      async collect() {
        return {
          schemaVersion: 13,
          source: 'test codex only',
          sampledAt: now,
          cache: { scan_complete: true, errors: 0 },
          providers: {
            codex: {
              available: true,
              partial: false,
              fileCount: 1,
              quotaCandidates: [],
              events: [{ timestamp: now - 1_000, totalTokens: 6_000, inputTokens: 6_000 }],
            },
            claude: {
              available: false,
              partial: false,
              fileCount: 0,
              quotaCandidates: [],
              events: [],
              reason: 'No local session files were found.',
            },
          },
        };
      },
    },
  });
  const healthyCodexOnlySummary = await healthyCodexOnlyMonitor.getUsageSummary({ now, fresh: true });
  assert.strictEqual(healthyCodexOnlySummary.daily.syncing, false);
  assert.strictEqual(healthyCodexOnlySummary.daily.partial, false,
    'unused local-history provider with zero files must not mark completed daily history partial');
  assert.strictEqual(
    healthyCodexOnlySummary.providers.find(entry => entry.provider === 'codex')?.tokenUsage.tokensPerMinute,
    1_200,
  );
  // Antigravity quota cache invalidates immediately when Home auth state changes and
  // does not poison subsequent reads when a summary deadline expires early.
  const agyCacheHome = path.join(root, 'agy-cache-home');
  fs.mkdirSync(agyCacheHome, { recursive: true });
  fs.writeFileSync(path.join(agyCacheHome, 'antigravity-oauth-token'), 'account-a');
  let agyQuotaReads = 0;
  let releaseFirstAgyProbe: (() => void) | null = null;
  const firstProbeGate = new Promise<void>(resolve => { releaseFirstAgyProbe = resolve; });
  let resolveFirstAgyProbe: (() => void) | null = null;
  const firstAgyProbeDone = new Promise<void>(resolve => { resolveFirstAgyProbe = resolve; });
  const agyCacheMonitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    scanBudgetMs: 30_000,
    codexHome,
    claudeHome,
    openCodeHome,
    quotaBudgetMs: 200,
    getProviderHomes: () => ({ agy: [{ id: 'default', path: agyCacheHome }] }),
    commandRunner: async (command, args) => {
      if (command === 'agy' && args[0] === '--version') return { stdout: '1.6.3\n', stderr: '' };
      if (command === 'agy' && args.includes('usage')) {
        agyQuotaReads += 1;
        const callNumber = agyQuotaReads;
        if (callNumber === 1) await firstProbeGate;
        const token = fs.existsSync(path.join(agyCacheHome, 'antigravity-oauth-token'))
          ? fs.readFileSync(path.join(agyCacheHome, 'antigravity-oauth-token'), 'utf8')
          : '';
        if (!token) throw new Error('not logged in');
        const remaining = token === 'account-a' ? 0.6 : 0.9;
        if (callNumber === 1) queueMicrotask(() => resolveFirstAgyProbe?.());
        return {
          stdout: JSON.stringify({
            status: 'SUCCESS',
            command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [{ id: 'gemini-pro', window: '5h', remaining_fraction: remaining, reset_time: new Date(Date.now() + 3_600_000).toISOString() }] }] } },
          }),
          stderr: '',
        };
      }
      return { stdout: '', stderr: '' };
    },
    usageHistoryClient: {
      async collect() {
        return { schemaVersion: 13, source: 'test', sampledAt: now, cache: { scan_complete: true, errors: 0 }, providers: {} };
      },
    },
  });
  const firstBudgetTimedOut = await agyCacheMonitor.getUsageSummary({ now });
  const firstAgyAccount = firstBudgetTimedOut.providers.find(p => p.provider === 'agy')?.quota?.accounts?.[0];
  assert.strictEqual(firstAgyAccount?.reasonCode, 'timeout');
  // Release and wait for the decoupled background probe to finish and commit its cache entry before reading again.
  releaseFirstAgyProbe?.();
  await firstAgyProbeDone;
  let secondAgyAccount = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const secondAgySummary = await agyCacheMonitor.getUsageSummary({ now });
    secondAgyAccount = secondAgySummary.providers.find(p => p.provider === 'agy')?.quota?.accounts?.[0] ?? null;
    if (secondAgyAccount?.available) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.strictEqual(secondAgyAccount?.available, true);
  assert.strictEqual(Math.round(secondAgyAccount?.headline?.usedPercent ?? -1), 40);
  assert.strictEqual(agyQuotaReads, 1, 'decoupled probe must complete and populate cache without extra CLI call');
  // Switching account token invalidates cache immediately without requiring explicit fresh refresh.
  fs.writeFileSync(path.join(agyCacheHome, 'antigravity-oauth-token'), 'account-b');
  const switchedAgySummary = await agyCacheMonitor.getUsageSummary({ now });
  const switchedAgyAccount = switchedAgySummary.providers.find(p => p.provider === 'agy')?.quota?.accounts?.[0];
  assert.strictEqual(switchedAgyAccount?.available, true);
  assert.strictEqual(Math.round(switchedAgyAccount?.headline?.usedPercent ?? -1), 10);
  assert.strictEqual(agyQuotaReads, 2, 'account switch inside same Home must invalidate cached quota');

  // If credentials change mid-flight during an AGY quota command, the sample must be discarded
  // as unavailable rather than cached under the pre-switch fingerprint.
  const raceHome = path.join(root, 'agy-race-home');
  fs.mkdirSync(raceHome, { recursive: true });
  fs.writeFileSync(path.join(raceHome, 'antigravity-oauth-token'), 'race-account-a');
  let raceQuotaCalls = 0;
  const agyRaceMonitor = new UsageMonitor({
    codexQuotaReader: async () => ({ available: false, source: 'test', sampledAt: now, reason: 'No account quota' }),
    configDir: root,
    scanBudgetMs: 30_000,
    codexHome,
    claudeHome,
    openCodeHome,
    quotaBudgetMs: 2_000,
    getProviderHomes: () => ({ agy: [{ id: 'default', path: raceHome }] }),
    commandRunner: async (command, args) => {
      if (command === 'agy' && args[0] === '--version') return { stdout: '1.6.3\n', stderr: '' };
      if (command === 'agy' && args.includes('usage')) {
        raceQuotaCalls += 1;
        if (raceQuotaCalls === 1) {
          fs.writeFileSync(path.join(raceHome, 'antigravity-oauth-token'), 'race-account-b');
        }
        return {
          stdout: JSON.stringify({
            status: 'SUCCESS',
            command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [{ id: 'gemini-pro', window: '5h', remaining_fraction: 0.9, reset_time: new Date(Date.now() + 3_600_000).toISOString() }] }] } },
          }),
          stderr: '',
        };
      }
      return { stdout: '', stderr: '' };
    },
    usageHistoryClient: {
      async collect() {
        return { schemaVersion: 13, source: 'test', sampledAt: now, cache: { scan_complete: true, errors: 0 }, providers: {} };
      },
    },
  });
  const midSwitchSummary = await agyRaceMonitor.getUsageSummary({ now });
  const midSwitchAccount = midSwitchSummary.providers.find(p => p.provider === 'agy')?.quota?.accounts?.[0];
  assert.strictEqual(midSwitchAccount?.available, false, 'mid-flight account switch must discard quota sample');
  assert.strictEqual(midSwitchAccount?.reasonCode, 'authentication');
  // Switching back to race-account-a must NOT serve the discarded sample from cache.
  fs.writeFileSync(path.join(raceHome, 'antigravity-oauth-token'), 'race-account-a');
  const afterSwitchBack = await agyRaceMonitor.getUsageSummary({ now });
  assert.strictEqual(afterSwitchBack.providers.find(p => p.provider === 'agy')?.quota?.accounts?.[0]?.available, true);
  assert.strictEqual(raceQuotaCalls, 2, 'discarded mid-switch sample must not poison cache for original identity');

  process.env.PATH = originalPath;

  for (const [, args] of calls) {
    assert(!args.includes('reset'), 'usage monitor must not call reset');
    assert(!args.includes('logout'), 'usage monitor must not call logout');
    assert(!args.includes('update'), 'usage monitor must not call update');
  }

  fs.rmSync(root, { recursive: true, force: true });
  console.log('✓ Usage monitor reads configured provider homes and truthful local token sources');
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
