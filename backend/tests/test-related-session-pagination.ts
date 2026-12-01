import { projectAcpTranscript } from '../../src/components/code/acp/acp-entry-projection';
import assert from 'node:assert/strict';
import { AcpSessionState } from '../acp-session-state.cts';
import { relatedSessionStatusLabel, relatedSessionIndicator, relatedSessionHasStatus } from '../../src/components/code/related-session-status';
import { codeCopyForLanguage } from '../../src/components/code/copy';

const state = new AcpSessionState({ provider: 'codex', sessionId: 'child' });
function append(index: number) {
  state.apply({ sessionId: 'child', update: { sessionUpdate: 'user_message_chunk', messageId: `user-${index}`, content: { type: 'text', text: `Question ${index}` } } });
  state.apply({ sessionId: 'child', update: { sessionUpdate: 'agent_message_chunk', messageId: `answer-${index}`, content: { type: 'text', text: `Answer ${index}` } } });
}
for (let i = 0; i < 260; i++) append(i);
const seen = new Set<string>();
let cursor = '';
let pages = 0;
do {
  const page = state.transcriptSlice({ maxTurns: 24, cursor });
  const questions = page.entries.filter(entry => entry.role === 'user');
  assert(questions.length <= 24);
  for (const question of questions) {
    assert(!seen.has(String(question.id)), 'pages must not repeat turns');
    seen.add(String(question.id));
  }
  cursor = page.nextCursor || '';
  if (++pages === 1) append(260); // New live output must not move an older-page boundary.
} while (cursor);
assert.equal(seen.size, 260);
assert(seen.has('user-0'));
assert.throws(() => state.transcriptSlice({ cursor: 'missing', maxTurns: 24 }), /cursor/);
assert.equal(state.transcriptSlice({ maxTurns: 1 }).entries[0]?.id, 'user-260');
for (const language of ['en', 'zh'] as const) {
  const copy = codeCopyForLanguage(language);
  assert.equal(relatedSessionStatusLabel('idle', copy), relatedSessionStatusLabel('completed', copy));
  assert.notEqual(relatedSessionStatusLabel('unknown', copy), '');
  assert.notEqual(relatedSessionStatusLabel('idle', copy, 'cancelled'), relatedSessionStatusLabel('idle', copy));
}

const copy = codeCopyForLanguage('en');
assert.equal(relatedSessionIndicator('child', 'running', copy).turnActive, true);
assert.equal(relatedSessionIndicator('child', 'running', copy).lifecycleStatus, 'running');
assert.equal(relatedSessionIndicator('child', 'completed', copy).statusIndicatorVisible, false);
assert.equal(relatedSessionIndicator('child', 'waiting-for-input', copy).lifecycleStatus, 'pending');
assert.equal(relatedSessionIndicator('child', 'failed', copy).failureMessage, 'Failed');
for (const [state, stopReason] of [
  ['paused', ''], ['interrupted', ''], ['cancelled', ''], ['canceled', ''],
  ['idle', 'cancelled'], ['idle', 'canceled'], ['idle', 'stopped'], ['interrupting', ''],
]) {
  const indicator = relatedSessionIndicator('child', state, copy, stopReason);
  assert.equal(indicator.commandTitle, 'Paused');
  assert.equal(indicator.lifecycleStatus, 'stopped');
  assert.equal(indicator.failureMessage, '');
  assert.equal(indicator.statusIndicatorVisible, true);
}
assert.equal(relatedSessionIndicator('child', 'idle', copy, 'failed').failureMessage, 'Failed');
for (const unavailable of ['unknown', '', 'ALIVE', 'future-provider-state']) {
  assert.equal(relatedSessionHasStatus(unavailable), false);
  assert.equal(relatedSessionIndicator('child', unavailable, copy).statusIndicatorVisible, false);
}
for (const available of ['pendingInit', 'connecting', 'working', 'waiting-for-permission', 'waiting-for-input', 'idle', 'completed', 'failed', 'interrupted', 'closed']) {
  assert.equal(relatedSessionHasStatus(available), true);
}
assert.equal(relatedSessionHasStatus('unknown', 'cancelled'), true);
assert.equal(relatedSessionHasStatus('unknown', '', 'Provider failure'), true);

// A historical window's trailing Turn remains partial: its page boundary is
// neither completion evidence nor the Session's current activity/stop boundary.
const latest = state.transcriptSlice({ maxTurns: 1 });
const historical = state.transcriptSlice({ maxTurns: 2, cursor: latest.nextCursor });
assert.equal(historical.includesLatest, false);
for (const sessionState of ['working', 'idle', 'error']) {
  const projected = projectAcpTranscript({ ...historical, state: sessionState });
  assert.equal(projected.turns[0]?.status, 'completed', 'the next prompt proves the preceding Turn boundary');
  const trailing = projected.turns.at(-1);
  assert.equal(trailing?.status, 'partial');
  assert.equal(trailing?.finalMessage, '', 'a historical answer must not become the final result at a page boundary');
  assert(trailing?.processItems.some(item => item.detail === 'Answer 259'));
}
assert.equal(projectAcpTranscript({ ...latest, state: 'working' }).turns.at(-1)?.status, 'inProgress');
console.log('related session paging and status tests passed');
