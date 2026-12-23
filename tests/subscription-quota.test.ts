import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { QuotaRequests, unavailable } from '../backend/account-quota.cjs'
import { claudeQuota, codexQuota, copilotQuota, openCodeQuota } from '../backend/subscription-quota.cjs'

async function tempHome(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'farming-quota-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

function mockQuota(t: TestContext, respond: (url: string, headers: Headers) => Response | Promise<Response>) {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url)
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal)
    return respond(url, new Headers(init.headers))
  })
  return calls
}

test('Claude isolates Homes and changed logins, shares reads and prioritizes general windows over model quotas', async t => {
  const home = await tempHome(t)
  const other = await tempHome(t)
  const login = (dir: string, accessToken: string) => writeFile(join(dir, '.credentials.json'),
    JSON.stringify({ claudeAiOauth: { accessToken } }))
  await login(home, 'test-a')
  await login(other, 'test-b')
  const calls = mockQuota(t, (url, headers) => {
    assert.equal(url, 'https://api.anthropic.com/api/oauth/usage')
    assert.equal(headers.get('anthropic-beta'), 'oauth-2025-04-20')
    return Response.json({
      five_hour: { utilization: 0, resets_at: '2099-01-01T00:00:00Z' },
      seven_day: { utilization: headers.get('authorization') === 'Bearer test-a' ? 45 : 88 },
      seven_day_sonnet: { utilization: 99 }, seven_day_opus: { utilization: -1 },
    })
  })
  const requests = new QuotaRequests()
  const [a, duplicate, b] = await Promise.all([home, home, other].map(dir => claudeQuota(dir, requests)))
  assert.equal(calls.length, 2)
  assert.deepEqual(a, duplicate)
  assert.deepEqual(a.limits?.map(w => w.usedPercent), [0, 45, 99])
  assert.equal(a.limits?.[0].resetsAt, Date.parse('2099-01-01T00:00:00Z'))
  assert.equal(a.headline?.usedPercent, 45)
  assert.equal(b.headline?.usedPercent, 88)
  assert.ok(!JSON.stringify(a).includes('test-a'))
  await login(home, 'test-b')
  assert.equal((await claudeQuota(home, requests)).headline?.usedPercent, 88)
  assert.equal(calls.length, 3)
  requests.invalidate()
  await claudeQuota(home, requests)
  assert.equal(calls.length, 4)
})

test('OpenCode Go rejects unrelated keys and malformed meters, honors Retry-After even on refresh', async t => {
  const home = await tempHome(t)
  const requests = new QuotaRequests()
  const auth = (key: string) => writeFile(join(home, 'auth.json'), JSON.stringify({ [key]: { type: 'api', key: 'go-demo' } }))
  const responses = [
    Response.json({ usage: { rolling: { percent: 4 }, weekly: { percent: 94 }, monthly: { percent: 40 } } }),
    Response.json({ usage: { weekly: { percent: null }, monthly: { percent: 101 } } }),
    new Response('private body', { status: 429, headers: { 'retry-after': '60' } }),
  ]
  const calls = mockQuota(t, (url, headers) => {
    assert.equal(url, 'https://opencode.ai/zen/go/v1/usage')
    assert.equal(headers.get('authorization'), 'Bearer go-demo')
    return responses.shift()!
  })
  await auth('opencode')
  assert.equal((await openCodeQuota(home, requests)).reasonCode, 'unsupported')
  assert.equal(calls.length, 0)
  await auth('opencode-go')
  const quota = await openCodeQuota(home, requests)
  assert.deepEqual(quota.limits?.map(w => w.windowMinutes), [300, 10080, 43200])
  assert.equal(quota.headline?.usedPercent, 94)
  requests.invalidate()
  assert.equal((await openCodeQuota(home, requests)).reasonCode, 'invalid-response')
  requests.invalidate()
  const limited = await openCodeQuota(home, requests)
  assert.equal(limited.reasonCode, 'rejected')
  assert.ok(limited.retryAt! > Date.now())
  assert.ok(!JSON.stringify(limited).includes('private body'))
  requests.invalidate()
  assert.deepEqual(await openCodeQuota(home, requests), limited)
  assert.equal(calls.length, 3)
})

test('Codex falls back only for a saved ChatGPT account and preserves RPC authentication failures', async t => {
  const home = await tempHome(t)
  const requests = new QuotaRequests()
  const failure = async () => unavailable('RPC', 'transport', 'offline')
  const calls = mockQuota(t, (url, headers) => {
    assert.equal(url, 'https://chatgpt.com/backend-api/wham/usage')
    assert.equal(headers.get('chatgpt-account-id'), 'demo-account')
    assert.equal(headers.get('authorization'), 'Bearer demo-login')
    return Response.json({ rate_limit_reset_credits: { available_count: 2 }, rate_limit: {
      primary_window: { used_percent: 0, limit_window_seconds: 18000, reset_at: 2100000000 },
      secondary_window: { used_percent: 95, limit_window_seconds: 604800 },
    } })
  })
  const tokens = { access_token: 'demo-login', account_id: 'demo-account' }
  await writeFile(join(home, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', tokens }))
  assert.equal((await codexQuota(home, requests, failure)).source, 'RPC')
  await writeFile(join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens }))
  const rejected = await codexQuota(home, requests, async () => unavailable('RPC', 'authentication', 'login'))
  assert.equal(rejected.reasonCode, 'authentication')
  assert.equal(calls.length, 0)
  const result = await codexQuota(home, requests, failure)
  assert.equal(calls.length, 1)
  assert.deepEqual(result.primary, { usedPercent: 0, windowMinutes: 300, resetsAt: 2100000000000 })
  assert.equal(result.secondary?.usedPercent, 95)
  assert.equal(result.resetCreditsAvailable, 2)
  assert.equal(result.resetOffer, undefined)
  assert.ok(!JSON.stringify(result).includes('demo-'))
})

test('Copilot checks login and host, ignores unlimited or absent allowances and rejects stale snapshots', async t => {
  const home = await tempHome(t)
  const requests = new QuotaRequests()
  const config = (host: string) => writeFile(join(home, 'config.json'),
    JSON.stringify({ lastLoggedInUser: { host, login: 'Example' } }))
  const response = { login: 'example', quota_snapshots: {
    premium_interactions: { entitlement: 50, remaining: 35 },
    chat: { percent_remaining: 0 }, completions: { unlimited: true, percent_remaining: 0 },
  } }
  const run = async () => ({ stdout: JSON.stringify(response) })
  await config('enterprise.invalid')
  assert.equal((await copilotQuota(home, requests, run)).available, false)
  await config('github.com')
  const quota = await copilotQuota(home, requests, run)
  assert.deepEqual(quota.limits?.map(w => w.usedPercent), [30, 100])
  assert.equal(quota.headline?.usedPercent, 30)
  const mismatch = async () => ({ stdout: JSON.stringify({ ...response, login: 'another' }) })
  const cached = async (age: number, login: string, reset?: string) => {
    requests.invalidate()
    await writeFile(join(home, 'copilot-user-cache.json'), JSON.stringify({ copilotUserCache: {
      first: { retrievedAt: new Date(Date.now() - age).toISOString(), response: { ...response, login, quota_reset_date: reset } },
    } }))
    return copilotQuota(home, requests, mismatch)
  }
  assert.equal((await cached(60000, 'another')).available, false)
  assert.equal((await cached(960000, 'example')).available, false)
  assert.equal((await cached(1000, 'example', '2020-01-01')).available, false)
  assert.equal((await cached(1000, 'example')).source, 'Copilot CLI cache')
})

test('oversized, invalid and rejected responses stay unavailable and never expose response text', async t => {
  const home = await tempHome(t)
  await writeFile(join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'test-a' } }))
  const responses = [
    Response.json({ five_hour: { utilization: 30 }, padding: 'x'.repeat(1024 * 1024) }),
    new Response('private diagnostic'),
    new Response('private diagnostic', { status: 403 }),
    new Response('private diagnostic', { status: 503 }),
  ]
  mockQuota(t, () => responses.shift()!)
  for (const code of ['invalid-response', 'invalid-response', 'authentication', 'rejected']) {
    const result = await claudeQuota(home, new QuotaRequests())
    assert.equal(result.reasonCode, code)
    assert.equal(result.available, false)
    assert.equal(result.headline, undefined)
    assert.ok(!JSON.stringify(result).includes('private diagnostic'))
  }
})

test('late completion after invalidation cannot replace a fresh quota', async () => {
  const requests = new QuotaRequests()
  let release!: (value: ReturnType<typeof unavailable>) => void
  const pending = new Promise<ReturnType<typeof unavailable>>(resolve => { release = resolve })
  const old = requests.read('test', 'home', 'user', () => pending)
  requests.invalidate()
  const current = await requests.read('test', 'home', 'user', async () => unavailable('test', 'authentication', 'new'))
  release(unavailable('test', 'transport', 'old'))
  await old
  assert.equal(await requests.read('test', 'home', 'user', async () => assert.fail()), current)
})
