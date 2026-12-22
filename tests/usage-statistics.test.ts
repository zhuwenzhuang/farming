/// <reference path="../backend/types/runtime-globals.d.ts" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AccountQuota } from '../backend/account-quota.cjs'
import { UsageMonitor, buildDailyUsage, buildUsageTimeline, collectOpenCodeDailyEvents } from '../backend/usage-monitor.cjs'
import type { UsageHistoryResult } from '../backend/usage-history-client.cjs'

const day = (now: number) => { const date = new Date(now); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}` }
function history(now: number, tokens = 100): UsageHistoryResult {
  return { source: 'fixture', sampledAt: now, cache: { scan_complete: true, errors: 0 }, providers: {
    codex: { available: true, fileCount: 1, quotaCandidates: [{ timestamp: now, rateLimits: { limit_id: 'codex', primary: { used_percent: 92, window_minutes: 10080 } } }],
      events: [{ timestamp: now - 1, sessionId: 'shared', totalTokens: tokens, inputTokens: tokens }] },
    claude: { available: true, fileCount: 1, quotaCandidates: [], events: [{ timestamp: now - 1, sessionId: 'claude', totalTokens: tokens, outputTokens: tokens }] },
  } }
}
const base = {
  codexHome: '/fixture/codex', claudeHome: '/fixture/claude', openCodeHome: '/fixture/opencode',
  commandRunner: async () => ({ stdout: 'Logged in' }),
  openCodeCommandRunner: async () => ({ stdout: '[]' }),
  codexQuotaReader: async () => ({ available: true, source: 'account fixture', sampledAt: 1,
    primary: { usedPercent: 49, windowMinutes: 10080, resetsAt: null } }),
}

test('summary uses one history observation for all providers; each account Home remains isolated', async () => {
  const now = new Date(2026, 8, 29, 12).getTime()
  let calls = 0
  const monitor = new UsageMonitor({ ...base, usageHistoryClient: { collect: async () => history(now, ++calls * 100) },
    getProviderHomes: () => ({ copilot: ['/fixture/copilot'], codex: [{ id: 'default', path: '/fixture/main' }, { id: 'proxy', path: '/fixture/proxy' }] }),
    codexQuotaReader: async home => ({ available: true, source: 'account fixture', sampledAt: now,
      primary: { usedPercent: home.endsWith('main') ? 49 : 10, windowMinutes: 10080, resetsAt: null } }),
  })
  const summary = await monitor.getUsageSummary({ now })
  assert.equal(calls, 1)
  assert.equal(summary.daily.summary.todayTokens, 200)
  assert.equal(summary.timeline.totalTokens, 200)
  const codex = summary.providers.find(provider => provider.provider === 'codex')!
  const quota = codex.quota as { accounts: Array<{ homeId: string; primary: { usedPercent: number } }> }
  assert.deepEqual(quota.accounts.map(row => [row.homeId, row.primary.usedPercent]), [['default',49],['proxy',10]])
  const detail = await monitor.getUsageDay(day(now), { now, live: true })
  assert.equal(detail.total.totalTokens, 200)
  assert.equal(detail.hours.reduce((sum, hour) => sum + hour.totalTokens, 0), 200)
  assert.equal((await monitor.getUsageSummary({ now: now + 16_000 })).daily.summary.todayTokens, 400)
})

test('one summary reports five account sources without inferring quota from local tokens or billing old agy CLIs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'farming-summary-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const homes = Object.fromEntries(['codex', 'claude', 'copilot', 'opencode', 'agy'].map(id =>
    [id, [{ id: 'isolated', path: join(root, id) }]]))
  for (const [dir] of Object.values(homes)) await mkdir(dir.path)
  await writeFile(join(root, 'claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fixture-private' } }))
  await writeFile(join(root, 'opencode', 'auth.json'), JSON.stringify({ 'opencode-go': { type: 'api', key: 'fixture-private' } }))
  await writeFile(join(root, 'copilot', 'config.json'), JSON.stringify({ lastLoggedInUser: { login: 'fixture' } }))
  let version = '1.2.11'
  const agyArgs: string[][] = []
  let denied = false
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://opencode.ai/')) return Response.json({ usage: { weekly: { percent: 16 } } })
    return denied ? new Response('fixture-private', { status: 401 }) : Response.json({ five_hour: { utilization: 0 } })
  })
  const now = Date.now()
  const monitor = new UsageMonitor({ ...base, configDir: root, getProviderHomes: () => homes,
    usageHistoryClient: { collect: async () => history(now) },
    commandRunner: async (cmd, args) => {
      if (cmd === 'gh') return { stdout: JSON.stringify({ login: 'fixture', quota_snapshots: {
        premium_interactions: { percent_remaining: 35 } } }) }
      if (cmd === 'claude') return { stdout: JSON.stringify({ loggedIn: true }) }
      if (cmd !== 'agy') return { stdout: 'Logged in' }
      if (args[0] === '--version') return { stdout: version }
      agyArgs.push(args)
      return { stdout: JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
        { name: 'Gemini', buckets: [{ window: '5h', remaining_fraction: 0.75 }, { disabled: true, window: 'weekly', remaining_fraction: 0 }] },
        { name: 'Other', buckets: [{ window: 'weekly', remaining_fraction: 0 }] },
      ] } } }) }
    },
  })
  const read = async () => {
    const summary = await monitor.getUsageSummary({ fresh: true, now })
    assert.ok(!JSON.stringify(summary).includes('fixture-private'))
    assert.equal(summary.daily.summary.todayTokens, 200)
    return Object.fromEntries(summary.providers.map(row => [String(row.provider),
      (row.quota as { accounts?: AccountQuota[] }).accounts?.[0]]))
  }
  const accounts = await read()
  assert.deepEqual(['codex', 'claude', 'copilot', 'opencode', 'agy'].map(id => accounts[id]?.headline?.usedPercent),
    [49, 0, 65, 16, 25])
  assert.equal(accounts.agy?.limits?.length, 2)
  assert.deepEqual(agyArgs[0].slice(0, 6), ['--gemini_dir', root, '--app_data_dir', 'agy', '-p', '/usage'])
  version = '1.1.10'
  denied = true
  const failed = await read()
  assert.equal(failed.claude?.reasonCode, 'authentication')
  assert.equal(failed.claude?.headline, undefined)
  assert.equal(failed.agy?.reasonCode, 'unsupported')
  assert.equal(agyArgs.length, 1)
})

test('noninteractive probes close stdin for print-mode quota commands', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'farming-probe-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const previous = process.env.PATH
  t.after(() => {
    if (previous === undefined) delete process.env.PATH
    else process.env.PATH = previous
  })
  const reply = { status: 'SUCCESS', command: { name: 'usage', data: {
    groups: [{ name: 'Gemini', buckets: [{ window: '5h', remaining_fraction: 0.25 }] }],
  } } }
  await writeFile(join(root, 'agy'), `#!/bin/sh
if [ "$1" = "--version" ]; then echo '1.2.11'; exit 0; fi
[ "$5" = "-p" ] && [ "$6" = "/usage" ] || exit 2
cat >/dev/null
echo '${JSON.stringify(reply)}'
`, { mode: 0o755 })
  process.env.PATH = `${root}:/bin:/usr/bin`
  const now = Date.now()
  const monitor = new UsageMonitor({ ...base, configDir: root, commandRunner: undefined, quotaBudgetMs: 2000,
    getProviderHomes: () => ({ agy: [join(root, 'agy-home')], copilot: [join(root, 'copilot')] }),
    usageHistoryClient: { collect: async () => history(now) },
  })
  const summary = await monitor.getUsageSummary({ now })
  const quota = summary.providers.find(p => p.provider === 'agy')!.quota as { accounts: AccountQuota[] }
  assert.equal(quota.accounts[0].headline?.usedPercent, 75)
})

test('a hung Home cannot block later accounts or overwrite the summary after its deadline', async () => {
  const now = Date.now()
  let release!: (value: AccountQuota) => void
  const blocked = new Promise<AccountQuota>(resolve => { release = resolve })
  const monitor = new UsageMonitor({ ...base, quotaBudgetMs: 100,
    getProviderHomes: () => ({ codex: ['/fixture/a', '/fixture/b', '/fixture/c'], copilot: ['/fixture/copilot'] }),
    usageHistoryClient: { collect: async () => history(now) },
    codexQuotaReader: async home => home.endsWith('a') ? blocked : base.codexQuotaReader(),
  })
  const summary = await monitor.getUsageSummary({ now })
  const { accounts } = summary.providers.find(p => p.provider === 'codex')!.quota as { accounts: AccountQuota[] }
  assert.deepEqual(accounts.map(item => item.reasonCode ?? item.headline?.usedPercent), ['timeout', 49, 49])
  release(await base.codexQuotaReader())
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(accounts[0].available, false)
})

test('cache crosses midnight, Home changes and invalidation without retaining an old observation', async () => {
  let now = new Date(2026, 8, 29, 23, 59, 59).getTime()
  let home = '/fixture/a'; let calls = 0
  const monitor = new UsageMonitor({ ...base, getProviderHomes: () => ({ codex: [home] }),
    usageHistoryClient: { collect: async () => history(now, ++calls) } })
  await monitor.getDailyUsage({ now }); now += 2000
  assert.equal((await monitor.getDailyUsage({ now })).daily.endDate, day(now))
  assert.equal(calls, 2)
  home = '/fixture/b'; await monitor.getDailyUsage({ now }); assert.equal(calls, 3)
  let completeHome!: (value: UsageHistoryResult) => void
  monitor.ccStatisticsClient = { collect: () => new Promise(resolve => { completeHome = resolve }) }
  home = '/fixture/c'
  const changedHome = monitor.getDailyUsage({ now })
  const concurrentHome = monitor.getDailyUsage({ now })
  completeHome(history(now, 12))
  assert.equal((await changedHome).daily.summary.todayTokens, 24)
  assert.equal((await concurrentHome).daily.summary.todayTokens, 24)
  let release!: (value: UsageHistoryResult) => void
  monitor.ccStatisticsClient = { collect: () => new Promise(resolve => { release = resolve }) }
  const pending = monitor.getDailyUsage({ now, force: true })
  monitor.invalidateDailyCache(); release(history(now, 999)); await pending
  monitor.ccStatisticsClient = { collect: async () => history(now, 7) }
  assert.equal((await monitor.getDailyUsage({ now })).daily.summary.todayTokens, 14)
})

test('scan failures remain incomplete, recover promptly, and future records never enter totals', async () => {
  const now = new Date(2026, 8, 29, 12).getTime()
  const monitor = new UsageMonitor({ ...base, usageHistoryClient: { collect: async () => { throw new Error('scan unavailable') } } })
  const failed = await monitor.getUsageDay(day(now), { now, live: true })
  assert.equal(failed.partial, true)
  monitor.ccStatisticsClient = { collect: async () => history(now, 9) }
  assert.equal((await monitor.getUsageDay(day(now), { now: now + 1, live: true })).total.totalTokens, 18)
  const events = { codex: [{ timestamp: now + 1000, totalTokens: 999 }, { timestamp: now - 1, totalTokens: 8 }] }
  assert.equal(buildDailyUsage(events, { now, days: 1 }).summary.todayTokens, 8)
  assert.equal(buildUsageTimeline(events, { now, alignToBucket: true }).totalTokens, 8)
})

test('cached OpenCode source events become visible when their timestamp enters the observation window', async () => {
  const now = new Date(2026, 8, 29, 12).getTime()
  let exports = 0
  const openCodeCommandRunner = async (args: string[]) => {
    if (args[0] === 'session') return { stdout: JSON.stringify([{ id: 'future-cache-fixture', updated: now + 1000 }]) }
    exports += 1
    return { stdout: JSON.stringify({ messages: [{ info: { role: 'assistant', time: { completed: now + 1000 }, tokens: { input: 10, output: 4 } } }] }) }
  }
  const homes = ['/fixture/opencode-future-cache']
  assert.equal((await collectOpenCodeDailyEvents(homes, { now, openCodeCommandRunner })).events.length, 0)
  assert.equal((await collectOpenCodeDailyEvents(homes, { now: now + 2000, openCodeCommandRunner })).events[0]?.totalTokens, 14)
  assert.equal(exports, 1)
})
