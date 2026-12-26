import assert from 'node:assert/strict'
import test from 'node:test'
import { codexRecapPrompt, freshCodexSessionConfigured } from './e2e/internal/codex-startup-readiness'

test('fresh Codex waits for SessionConfigured help after the early idle Composer', () => {
  const header = '>_ OpenAI Codex (v0.163.0)\n  /workspace'
  const footer = '› Ask Codex to do anything\n\nGPT 6.0 Astra default · /workspace'
  const placeholder = `${header}\n\n${footer}`
  const configured = `${header}\n\nTo get started, describe a task or try one of these commands:\n\n/status - show current session configuration\n\n${footer}`
  const snapshots = [
    { rendered: '>_ OpenAI Codex (v0.163.0)\n loading', activity: 'unknown', ready: false },
    { rendered: placeholder, activity: 'idle', ready: false },
    { rendered: `• Model selection is disabled until startup completes.\n${placeholder}`, activity: 'idle', ready: false },
    { rendered: configured, activity: 'working', ready: false },
    { rendered: configured, activity: 'idle', ready: true },
    { rendered: configured.replace('/status - ', '/status — '), activity: 'idle', ready: true },
  ]
  for (const snapshot of snapshots) {
    assert.equal(freshCodexSessionConfigured(snapshot.rendered, snapshot.activity), snapshot.ready)
  }
  // Fresh Terminal identity remains temporary until a user turn completes;
  // this prerequisite intentionally needs no /status probe or provider ID.
  assert.equal(freshCodexSessionConfigured(configured.replace(/\n/g, '\r\n'), 'idle'), true)
})

test('Codex 0.178 waits for the full idle Agent home screen', () => {
  const header = '>_ OpenAI Codex (v0.178.0)\n  /workspace'
  const footer = '› Ask Codex to do anything\n\nGPT-6-Sol low · /workspace\n  ← for agents · ? for shortcuts'
  const home = `${header}\n   ⠈⠙⠛⠿⠿⠿⠿⠛⠉\n${footer}`
  assert.equal(freshCodexSessionConfigured(`${header}\n${footer}`, 'idle'), false)
  assert.equal(freshCodexSessionConfigured(home, 'working'), false)
  assert.equal(freshCodexSessionConfigured(home, 'idle'), true)
  assert.equal(freshCodexSessionConfigured(`Model selection is disabled until startup completes.\n${home}`, 'idle'), false)
})

test('Codex 0.180 weekly warning can replace the home logo only on a complete idle screen', () => {
  const header = '>_ OpenAI Codex (v0.180.0)\n  /workspace'
  const advisory = '⚠ Heads up, you have less than 25% of your weekly limit left. Run /status for a breakdown.'
  const quota = '  ⚠ weekly limit: 17% left · resets at 9:00 AM on 2 Jan · /status'
  const prompt = '› Ask Codex to do anything'
  const footer = '  ← for agents · ? for shortcuts      ⚠ 2 warnings · f2 to view'
  const overlay = 'Your 2026 Codex Recap\n› Watch now\nesc dismiss · type to continue'
  for (const [warning, status] of [
    [advisory, quota],
    [advisory.replace('25%', '5%'), quota.replace('17% left', 'only 2% left')],
  ] as const) {
    const rendered = [header, warning, status, prompt, '  GPT-6 Sol low · /workspace', footer].join('\n')
    assert.equal(freshCodexSessionConfigured(rendered, 'idle'), true)
    assert.equal(freshCodexSessionConfigured(rendered, 'working'), false)
    assert.equal(freshCodexSessionConfigured(rendered.replace(/\d+% left/, 'credits available'), 'idle'), false)
    for (const part of [header, warning, status, prompt, footer]) {
      assert.equal(freshCodexSessionConfigured(rendered.replace(part, ''), 'idle'), false)
    }
    assert.equal(freshCodexSessionConfigured(rendered + '\n' + overlay, 'idle'), false)
  }
})

test('Codex Recap must be dismissed before a fresh session is ready', () => {
  const prompt = 'Your 2026 Codex Recap\n› Watch now\n  Don’t ask again for 2026\n↑↓ choose · enter select · esc dismiss · type to continue'
  const home = '>_ OpenAI Codex (v0.180.0)\n⠈⠙⠛⠿⠿⠿⠿⠛⠉\n› Ask Codex to do anything\n  ← for agents · ? for shortcuts'
  assert.equal(codexRecapPrompt(prompt), true)
  assert.equal(codexRecapPrompt(prompt.replace('esc dismiss', '')), false)
  assert.equal(codexRecapPrompt(prompt.replace('› Watch now', 'Watch now')), false)
  assert.equal(freshCodexSessionConfigured(prompt + '\n' + home, 'idle'), false)
  assert.equal(freshCodexSessionConfigured(home, 'idle'), true)
})
