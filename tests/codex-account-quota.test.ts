import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { normalizeAccountQuota, readCodexAccountQuota, resetCodexQuota } from '../backend/codex-account-quota.cjs'

test('Codex uses the reported credit count and only future available expirations', () => {
  const read = (rateLimitResetCredits: unknown) => normalizeAccountQuota({
    rateLimits: { primary: { usedPercent: 80, windowDurationMins: 300 } }, rateLimitResetCredits,
  }, 1000)
  for (const availableCount of [null, '2', -1, 0.1, NaN]) {
    assert.equal(read({ availableCount }).resetCreditsAvailable, undefined)
  }
  assert.equal(read({ availableCount: 0 }).resetCreditsAvailable, 0)
  const result = read({ availableCount: 6, credits: [
    { status: 'available', expiresAt: 7 }, { status: 'redeemed', expiresAt: 3 },
    { status: 'available', expiresAt: 4 }, { status: 'available', expiresAt: 1 },
  ] })
  assert.equal(result.resetCreditsAvailable, 6)
  assert.equal(result.resetCreditsExpireAt, 4000)
  const fallback = read({ available_count: 2, credits: [{ status: 'available', expires_at: '2030-01-01T00:00:00Z' }] })
  assert.equal(fallback.resetCreditsExpireAt, Date.UTC(2030, 0, 1))
  assert.equal(fallback.resetOffer, undefined)
})

test('a confirmed Codex reset rechecks Home, identity and credits and never replays a request', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'farming-reset-'))
  const executable = path.join(home, 'fake-codex')
  const log = path.join(home, 'mutations')
  const options = (mode = 'reset') => ({ executable, env: { MODE: mode }, timeoutMs: mode === 'hang' ? 700 : 4000 })
  try {
    await writeFile(log, '')
    await writeFile(executable, `#!/usr/bin/env node
const mode=process.env.MODE;
require('readline').createInterface({input:process.stdin}).on('line', line => {
  const {id,method,params}=JSON.parse(line);
  if(!id)return;
  let result={};
  if(method==='account/rateLimits/read')result={
    accountId:mode==='changed'?'another':'fixture',
    rateLimits:{primary:{usedPercent:95,windowDurationMins:300}},
    rateLimitResetCredits:{availableCount:mode==='zero'?0:mode==='fewer'?1:2}
  };
  if(method==='account/rateLimitResetCredit/consume'){
    require('fs').appendFileSync(process.env.CODEX_HOME+'/mutations', JSON.stringify(params)+'\\n');
    if(mode==='hang')return;
    result={outcome:mode};
  }
  console.log(JSON.stringify({id,result}));
});
`, { mode: 0o755 })
    assert.equal((await readCodexAccountQuota(home, options('zero'))).resetOffer, undefined)
    const issue = async () => {
      const quota = await readCodexAccountQuota(home, options())
      assert.ok(quota.resetOffer)
      assert.ok(!JSON.stringify(quota).includes('fixture'))
      return quota.resetOffer
    }
    const first = await issue()
    assert.equal(await issue(), first)
    assert.equal(await resetCodexQuota(home + '-other', first, options()), 'stale')
    assert.equal(await resetCodexQuota(home, first, options('changed')), 'stale')
    assert.equal(await resetCodexQuota(home, await issue(), options('fewer')), 'stale')
    const changed = await issue()
    await writeFile(path.join(home, 'auth.json'), JSON.stringify({ tokens: { account_id: 'other-login' } }))
    assert.equal(await resetCodexQuota(home, changed, options()), 'stale')
    assert.equal((await readCodexAccountQuota(home, options())).resetOffer, undefined)
    await writeFile(path.join(home, 'auth.json'), JSON.stringify({ tokens: { account_id: 'fixture' } }))
    assert.equal(await readFile(log, 'utf8'), '')
    const keys = []
    for (const mode of ['reset', 'alreadyRedeemed', 'nothingToReset', 'noCredit', 'hang']) {
      const key = await issue()
      keys.push({ idempotencyKey: key })
      const submit = () => resetCodexQuota(home, key, options(mode))
      assert.deepEqual(await Promise.all([submit(), submit()]), [mode === 'hang' ? 'unknown' : mode, 'stale'])
      assert.equal(await submit(), 'stale')
    }
    assert.deepEqual((await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)), keys)
  } finally { await rm(home, { recursive: true, force: true }) }
})

test('only the authoritative codex bucket supplies quota; null is not zero usage', () => {
  const limit = (usedPercent: unknown) => ({ limitId: 'codex', primary: { usedPercent, windowDurationMins: 10080, resetsAt: 2000000000 } })
  assert.equal(normalizeAccountQuota({ rateLimits: limit(92), rateLimitsByLimitId: { codex: limit(49) } }, 1).primary?.usedPercent, 49)
  for (const value of [null, undefined, '', false, -1, 101, NaN]) assert.equal(normalizeAccountQuota({ rateLimits: limit(value) }, 1).available, false)
  assert.equal(normalizeAccountQuota({ rateLimits: limit(0) }, 1).primary?.usedPercent, 0)
  assert.equal(normalizeAccountQuota({ rateLimits: limit(92), rateLimitsByLimitId: { other: limit(9) } }, 1).available, false)
})

test('account reads use exact Home, issue no turns, and clean processes on success/failure/deadline', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'farming-account-quota-'))
  const executable = path.join(dir, 'fake-codex')
  const log = path.join(dir, 'requests.jsonl')
  try {
    await writeFile(executable, `#!/usr/bin/env node
const fs=require('fs');const readline=require('readline');
fs.writeFileSync(process.env.TEST_QUOTA_PID,String(process.pid));
if(JSON.stringify(process.argv.slice(2))!==JSON.stringify(['--no-daemon','app-server']))process.exit(2);
readline.createInterface({input:process.stdin}).on('line',line=>{
 const request=JSON.parse(line);fs.appendFileSync(process.env.TEST_QUOTA_LOG,JSON.stringify({method:request.method,home:process.env.CODEX_HOME})+'\\n');
 if(!request.id || process.env.TEST_QUOTA_MODE==='hang')return;
 if(process.env.TEST_QUOTA_MODE==='oversize'){process.stdout.write('x'.repeat(2*1024*1024));return;}
 let result={};
 if(request.method==='account/read')result={account:null,requiresOpenaiAuth:false};
 if(request.method==='account/rateLimits/read' && process.env.TEST_QUOTA_MODE==='api'){process.stdout.write(JSON.stringify({id:request.id,error:{code:-32600,message:'ChatGPT authentication required'}})+'\\n');return;}
 if(request.method==='account/rateLimits/read')result={rateLimits:{primary:{usedPercent:49,windowDurationMins:10080}}};
 process.stdout.write(JSON.stringify({id:request.id,result})+'\\n');
});
`, { mode: 0o755 })
    for (const mode of ['success', 'api', 'hang', 'oversize', 'cancel']) {
      const pidFile = path.join(dir, `${mode}.pid`)
      const abort = new AbortController()
      const cancel = mode === 'cancel' ? setInterval(async () => {
        if (await readFile(pidFile, 'utf8').catch(() => '')) abort.abort()
      }, 10) : undefined
      const result = await readCodexAccountQuota(path.join(dir, 'selected-home'), { executable, timeoutMs: mode === 'hang' ? 250 : 3000,
        signal: abort.signal, env: { TEST_QUOTA_LOG: log, TEST_QUOTA_PID: pidFile,
          TEST_QUOTA_MODE: mode === 'cancel' ? 'hang' : mode } }).finally(() => clearInterval(cancel))
      if (mode === 'cancel') assert.ok(abort.signal.aborted)
      assert.equal(result.available, mode === 'success')
      if (mode === 'api') assert.equal(result.reasonCode, 'authentication')
      if (mode === 'hang' || mode === 'cancel') assert.equal(result.reasonCode, 'timeout')
      if (mode === 'oversize') assert.equal(result.reasonCode, 'invalid-response')
      if (mode === 'success') assert.equal(result.primary?.usedPercent, 49)
      const pid = Number(await readFile(pidFile, 'utf8'))
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    }
    const requests = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { method: string; home: string })
    assert.ok(requests.every(row => row.home === path.join(dir, 'selected-home')))
    assert.ok(requests.every(row => ['initialize', 'initialized', 'account/rateLimits/read'].includes(row.method)))
    assert.equal((await readCodexAccountQuota(dir, { executable: path.join(dir, 'missing'), timeoutMs: 100 })).available, false)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
