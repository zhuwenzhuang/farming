const assert = require('assert');
const { AcpSessionState } = require('../acp-session-state.cjs');
const { projectAcpTranscript: acpSessionTranscript } = require('../../src/components/code/acp/acp-entry-projection.ts');
const {
  acpTranscriptEntries,
  acpTranscriptMedia,
  acpToolChanges,
  acpToolReviewChanges,
  acpTranscriptToolEntry,
  decodeAcpTranscriptMedia,
} = require('../acp-transcript.cjs');

const transcript = acpSessionTranscript({
  sessionId: 'session-1',
  updatedAt: '2026-07-12T12:00:00.000Z',
  state: 'idle',
  entries: [
    { id: 'user-1', type: 'message', role: 'user', content: [{ type: 'text', text: 'Fix it' }] },
    { id: 'progress-1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Inspecting files' }] },
    { id: 'thought-1', type: 'thought', role: 'assistant', content: [{ type: 'text', text: 'Inspecting' }] },
    {
      id: 'tool-1',
      type: 'tool',
      kind: 'execute',
      title: 'Run tests',
      status: 'completed',
      rawInput: { command: 'npm test' },
      content: [
        { type: 'content', content: { type: 'text', text: 'running' } },
        { type: 'diff', path: '/tmp/a.js', oldText: 'old', newText: 'new' },
        { type: 'terminal', terminalId: 'terminal-1' },
      ],
      rawOutput: 'ok',
      locations: [{ path: '/tmp/a.js', line: 3 }],
    },
    {
      id: 'plan-1',
      type: 'plan',
      plan: { type: 'items', entries: [{ content: 'Run tests', status: 'completed' }] },
    },
    { id: 'answer-1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
  ],
});

assert.strictEqual(transcript.version, 2);
assert.strictEqual(transcript.available, true);
assert.strictEqual(transcript.source, 'acp');
assert.strictEqual(transcript.turns.length, 1);
assert.strictEqual(transcript.turns[0].userMessage, 'Fix it');
assert.strictEqual(transcript.turns[0].finalMessage, 'Done');
assert.deepStrictEqual(transcript.turns[0].processItems.map(entry => entry.title), [
  'Progress update', 'Inspecting', 'Run tests',
]);
assert.strictEqual(transcript.turns[0].processItems[2].type, 'patch');
const [transcriptPatchChange] = transcript.turns[0].processItems[2].changes;
const { diff: transcriptPatchDiff, ...transcriptPatchSummary } = transcriptPatchChange;
assert.deepStrictEqual(transcriptPatchSummary, {
  added: 1,
  kind: 'updated',
  path: '/tmp/a.js',
  removed: 1,
});
assert.match(transcriptPatchDiff, /-old[\s\S]*\+new/);
assert.strictEqual(transcript.plan.completedSteps, 1);
assert.strictEqual(transcript.plan.totalSteps, 1);
assert.strictEqual(transcript.plan.currentStep, '');
assert.match(transcript.turns[0].processItems[2].detail, /^Updated \/tmp\/a\.js/);
assert.match(transcript.turns[0].processItems[2].detail, /Input\n[\s\S]*npm test/);
assert.match(transcript.turns[0].processItems[2].detail, /File: \/tmp\/a\.js/);
assert.match(transcript.turns[0].processItems[2].detail, /-old/);
assert.match(transcript.turns[0].processItems[2].detail, /\+new/);
assert.deepStrictEqual(transcript.turns[0].processItems[2].terminalIds, ['terminal-1']);
assert.doesNotMatch(transcript.turns[0].processItems[2].detail, /Terminal: terminal-1/);
assert.match(transcript.turns[0].processItems[2].detail, /Output\nok/);
assert.doesNotMatch(transcript.turns[0].processItems[2].detail, /Locations\n/);
assert.deepStrictEqual(transcript.turns[0].processItems[2].locations, [{
  path: '/tmp/a.js',
  lineNumber: 3,
}]);

const steeredTranscript = acpSessionTranscript({
  state: 'working',
  entries: [
    { id: 'steer-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Start broadly' }] },
    { id: 'steer-progress', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Inspecting broadly' }] },
    {
      id: 'steer-update',
      type: 'message',
      role: 'user',
      content: [
        { type: 'text', text: 'Focus on this image' },
        { type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' },
      ],
      _meta: { codex: { steer: true, turnId: 'turn-1' } },
    },
    { id: 'steer-answer', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Following the new direction' }] },
  ],
});
assert.strictEqual(steeredTranscript.turns.length, 1, 'a steer stays inside the active Codex turn');
const steerItem = steeredTranscript.turns[0].processItems.find(item => item.type === 'user-steer');
assert.strictEqual(steerItem.detail, 'Focus on this image');
assert.strictEqual(steerItem.images.length, 1);
assert.strictEqual(steeredTranscript.turns[0].status, 'inProgress');

const steeredAfterAnswerTranscript = acpSessionTranscript({
  state: 'working',
  entries: [
    { id: 'answer-steer-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Start' }] },
    {
      id: 'answer-before-steer',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Earlier answer' }],
      _meta: { codex: { phase: 'final_answer' } },
    },
    {
      id: 'steer-after-answer',
      type: 'message',
      role: 'user',
      content: [{ type: 'text', text: 'Continue instead' }],
      _meta: { codex: { steer: true, turnId: 'turn-2' } },
    },
  ],
});
assert.strictEqual(
  steeredAfterAnswerTranscript.turns[0].finalMessage,
  '',
  'a final answer superseded by a live steer must no longer remain in the answer position',
);
assert.strictEqual(
  steeredAfterAnswerTranscript.turns[0].processItems.find(item => item.title === 'Earlier answer').detail,
  'Earlier answer',
);

const mirroredCommandOutput = acpSessionTranscript({
  state: 'idle',
  entries: [
    { id: 'mirrored-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Count' }] },
    {
      id: 'mirrored-tool',
      type: 'tool',
      kind: 'execute',
      title: 'printf',
      status: 'completed',
      rawInput: { command: 'printf "1\\n2\\n"' },
      rawOutput: { stdout: '1\n2\n', stderr: '', interrupted: false },
      content: [{
        type: 'content',
        content: {
          type: 'text',
          text: JSON.stringify({ stdout: '1\n2\n', stderr: '', interrupted: false }, null, 2),
        },
      }],
    },
    { id: 'mirrored-answer', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
  ],
});
const mirroredDetail = mirroredCommandOutput.turns[0].processItems[0].detail;
assert.match(mirroredDetail, /Input\n[\s\S]*printf/);
assert.match(mirroredDetail, /Output\n1\n2/);
assert.strictEqual((mirroredDetail.match(/"stdout"/g) || []).length, 0);
assert.strictEqual((mirroredDetail.match(/Output\n/g) || []).length, 1);
const exactChanges = acpToolChanges({
  content: [{ type: 'diff', path: '/tmp/a.js', oldText: 'old', newText: 'new' }],
});
assert.deepStrictEqual(exactChanges.map(({ diff: _diff, ...change }) => change), [{
  added: 1,
  kind: 'updated',
  path: '/tmp/a.js',
  removed: 1,
}]);
assert.match(exactChanges[0].diff, /-old/);
assert.match(exactChanges[0].diff, /\+new/);
assert.deepStrictEqual(acpToolReviewChanges({
  content: [{ type: 'diff', path: '/tmp/a.js', oldText: 'old', newText: 'new', _meta: { kind: 'update' } }],
}), [{
  kind: 'updated',
  newText: 'new',
  oldText: 'old',
  path: '/tmp/a.js',
}]);

const compactTool = acpTranscriptToolEntry({
  id: 'large-tool',
  type: 'tool',
  kind: 'execute',
  title: 'Large command',
  status: 'completed',
  lastActivityAt: 1_725_000_000_000,
  rawInput: { command: 'generate output' },
  rawOutput: { stdout: 'x'.repeat(128 * 1024) },
  locations: [{
    path: '/tmp/large.js',
    range: {
      start: { line: 4, column: 2 },
      end: { line: 6, column: 8 },
    },
  }],
  content: [{ type: 'diff', path: '/tmp/large.js', oldText: 'old', newText: 'new' }],
});
assert.strictEqual(compactTool.transcriptDetailTruncated, true);
assert.strictEqual(compactTool.lastActivityAt, 1_725_000_000_000);
assert.strictEqual(compactTool.transcriptChanges[0].path, '/tmp/large.js');
assert.match(compactTool.transcriptChanges[0].diff, /\+new/);
assert.deepStrictEqual(compactTool.locations, [{
  path: '/tmp/large.js',
  lineNumber: 4,
  column: 2,
  endLineNumber: 6,
  endColumn: 8,
}]);
assert(JSON.stringify(compactTool).length < 8 * 1024, 'the transcript envelope must not carry full tool output');
assert.strictEqual(Object.prototype.hasOwnProperty.call(compactTool, 'rawOutput'), false);

const compactTranscriptEntries = acpTranscriptEntries(Array.from({ length: 40 }, (_, index) => ({
  id: `bounded-tool-${index}`,
  type: 'tool',
  kind: 'execute',
  title: `Bounded command ${index}`,
  status: 'completed',
  rawOutput: { stdout: String(index).repeat(8 * 1024) },
})));
const inlineTranscriptDetailChars = compactTranscriptEntries.reduce(
  (total, entry) => total + String(entry.transcriptDetail || '').length,
  0
);
assert(
  inlineTranscriptDetailChars < 68 * 1024,
  'a transcript page must keep a bounded aggregate of inline tool detail'
);
assert.strictEqual(
  compactTranscriptEntries.at(-1).transcriptDetailTruncated,
  true,
  'an individually large newest tool still exposes exact detail through lazy loading'
);
assert.strictEqual(
  compactTranscriptEntries[0].transcriptDetail,
  '[Open to load full detail]',
  'older tool detail should become a compact lazy-loading envelope after the page budget is spent'
);

const oversizedPatchProjection = acpTranscriptEntries([{
  id: 'oversized-patch',
  type: 'tool',
  kind: 'edit',
  title: 'Edit a very large generated file',
  status: 'completed',
  rawOutput: { formatted_output: 'y'.repeat(3 * 1024 * 1024) },
  content: [{
    type: 'diff',
    path: 'generated.ts',
    oldText: 'before\n'.repeat(200_000),
    newText: 'after\n'.repeat(200_000),
  }],
}], { maxInlineToolDetailChars: 8 * 1024 })[0];
assert.strictEqual(oversizedPatchProjection.transcriptChanges[0].statsTruncated, true);
assert.strictEqual(oversizedPatchProjection.transcriptChanges[0].diff, undefined);
assert(JSON.stringify(oversizedPatchProjection).length < 16 * 1024);

const compactSubagentTool = acpTranscriptToolEntry({
  id: 'subagent-tool',
  type: 'tool',
  kind: 'other',
  title: 'Subagent',
  status: 'completed',
  _meta: {
    subagent_session_info: {
      session_id: 'child-session',
      replay: 'x'.repeat(128 * 1024),
    },
  },
});
assert.deepStrictEqual(compactSubagentTool._meta.subagent_session_info, {
  session_id: 'child-session',
});

const embeddedResourceText = 'Embedded ACP note';
const oversizedResourceText = 'resource detail '.repeat(8 * 1024);
const compactResourceTool = acpTranscriptToolEntry({
  id: 'resource-tool',
  type: 'tool',
  kind: 'read',
  title: 'Read embedded resources',
  status: 'completed',
  content: [
    {
      type: 'resource',
      resource: { name: 'acp-note.txt', uri: 'file:///acp-note.txt', mimeType: 'text/plain', text: embeddedResourceText },
    },
    {
      type: 'content',
      content: {
        type: 'resource',
        resource: { name: 'large.txt', uri: 'file:///large.txt', mimeType: 'text/plain', text: oversizedResourceText },
      },
    },
  ],
});
assert.strictEqual(compactResourceTool.content[0].resource.text, embeddedResourceText);
assert.strictEqual(compactResourceTool.content[1].content.resource.text.length, 4 * 1024);
assert.strictEqual(compactResourceTool.content[1].content.resource.textTruncated, true);
assert(!JSON.stringify(compactResourceTool).includes(oversizedResourceText), 'the transcript envelope must not carry full resource text');

const orderedProgressTranscript = acpSessionTranscript({
  state: 'working',
  entries: [
    { id: 'ordered-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Fix it' }] },
    { id: 'ordered-progress-1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'First finding' }] },
    { id: 'ordered-tool-1', type: 'tool', kind: 'read', title: 'Read source', status: 'completed' },
    { id: 'ordered-progress-2', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Second finding' }] },
    { id: 'ordered-tool-2', type: 'tool', kind: 'execute', title: 'Run tests', status: 'pending' },
  ],
});
assert.strictEqual(orderedProgressTranscript.turns[0].finalMessage, '');
assert.deepStrictEqual(
  orderedProgressTranscript.turns[0].processItems.map(entry => [entry.type, entry.detail || entry.title]),
  [
    ['progress', 'First finding'],
    ['tool', 'Read source'],
    ['progress', 'Second finding'],
    ['tool', 'Run tests'],
  ],
  'ACP commentary and actions must retain their protocol order',
);

const completedOrderedProgressTranscript = acpSessionTranscript({
  entries: [
    { id: 'completed-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Fix it' }] },
    { id: 'completed-progress', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Found the cause' }] },
    { id: 'completed-tool', type: 'tool', kind: 'edit', title: 'Edit source', status: 'completed' },
    { id: 'completed-answer', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
  ],
});
assert.strictEqual(completedOrderedProgressTranscript.turns[0].finalMessage, 'Done');
assert.deepStrictEqual(
  completedOrderedProgressTranscript.turns[0].processItems.map(entry => entry.title),
  ['Progress update', 'Edit source'],
);

const phaseAwareTranscript = acpSessionTranscript({
  state: 'idle',
  entries: [
    { id: 'phase-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Explain it' }] },
    {
      id: 'phase-commentary', type: 'message', role: 'assistant',
      _meta: { codex: { phase: 'commentary' } },
      content: [{ type: 'text', text: 'Checking the protocol evidence.' }],
    },
    {
      id: 'phase-final', type: 'message', role: 'assistant',
      _meta: { codex: { phase: 'final_answer' } },
      content: [{ type: 'text', text: 'Visible rich final answer.' }],
    },
    { id: 'phase-trailing-thought', type: 'thought', role: 'assistant', content: [{ type: 'text', text: 'Trailing replay thought' }] },
  ],
});
assert.strictEqual(phaseAwareTranscript.turns[0].finalMessage, 'Visible rich final answer.');
assert.deepStrictEqual(
  phaseAwareTranscript.turns[0].processItems.map(entry => [entry.type, entry.detail]),
  [
    ['progress', 'Checking the protocol evidence.'],
    ['thought', 'Trailing replay thought'],
  ],
  'an explicit final answer must remain visible even when replay emits a later thought entry',
);

const interruptedCommentaryTranscript = acpSessionTranscript({
  state: 'idle',
  entries: [
    { id: 'interrupted-user-1', type: 'message', role: 'user', content: [{ type: 'text', text: 'Start investigating' }] },
    {
      id: 'interrupted-commentary', type: 'message', role: 'assistant',
      _meta: { codex: { phase: 'commentary' } },
      content: [{ type: 'text', text: 'I will inspect the failing path first.' }],
    },
    { id: 'interrupted-user-2', type: 'message', role: 'user', content: [{ type: 'text', text: 'One more symptom' }] },
    {
      id: 'interrupted-final', type: 'message', role: 'assistant',
      _meta: { codex: { phase: 'final_answer' } },
      content: [{ type: 'text', text: 'Fixed both symptoms.' }],
    },
  ],
});
assert.strictEqual(interruptedCommentaryTranscript.turns[0].finalMessage, '');
assert.deepStrictEqual(
  interruptedCommentaryTranscript.turns[0].processItems.map(entry => entry.detail),
  ['I will inspect the failing path first.'],
  'explicit Codex commentary must stay under Worked when the turn is interrupted before a final answer',
);
assert.strictEqual(interruptedCommentaryTranscript.turns[1].finalMessage, 'Fixed both symptoms.');

const liveTailProgressTranscript = acpSessionTranscript({
  state: 'working',
  entries: [
    { id: 'live-tail-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Investigate' }] },
    { id: 'live-tail-assistant', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'I found the first cause' }] },
  ],
});
assert.strictEqual(liveTailProgressTranscript.turns[0].finalMessage, '');
assert.strictEqual(liveTailProgressTranscript.turns[0].processItems[0].detail, 'I found the first cause');

const internalTranscript = acpSessionTranscript({
  sessionId: 'session-internal',
  entries: [
    { id: 'internal-user', type: 'message', role: 'user', internal: true, content: [{ type: 'text', text: '' }] },
    { id: 'internal-tool', type: 'tool', internal: true, title: 'Check CI', status: 'completed' },
    { id: 'internal-progress', type: 'message', role: 'assistant', internal: true, content: [{ type: 'text', text: 'Checking' }] },
    { id: 'notify', type: 'message', role: 'assistant', internal: true, content: [{ type: 'text', text: 'CI is green' }] },
    { id: 'human-user', type: 'message', role: 'user', internal: false, content: [{ type: 'text', text: 'Status?' }] },
    { id: 'human-tool', type: 'tool', internal: false, title: 'Read status', status: 'completed' },
    { id: 'human-answer', type: 'message', role: 'assistant', internal: false, content: [{ type: 'text', text: 'Done' }] },
  ],
});
assert.strictEqual(internalTranscript.turns.length, 2);
assert.strictEqual(internalTranscript.turns[0].userMessage, '');
assert.strictEqual(internalTranscript.turns[0].finalMessage, 'CI is green');
assert.strictEqual(internalTranscript.turns[0].processItems.length, 0);
assert.strictEqual(internalTranscript.turns[1].userMessage, 'Status?');
assert.strictEqual(internalTranscript.turns[1].processItems.length, 1);

const entryScopedContextTranscript = acpSessionTranscript({
  sessionId: 'session-entry-scoped-context',
  entries: [
    { id: 'visible-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Visible question' }] },
    {
      id: 'private-context',
      type: 'message',
      role: 'user',
      internal: true,
      internalScope: 'entry',
      content: [{ type: 'text', text: '' }],
      _meta: { codex: { steer: true, turnId: 'provider-turn' } },
    },
    {
      id: 'visible-answer',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Visible answer' }],
      _meta: { codex: { phase: 'final_answer' } },
    },
  ],
});
assert.strictEqual(entryScopedContextTranscript.turns.length, 1);
assert.strictEqual(entryScopedContextTranscript.turns[0].userMessage, 'Visible question');
assert.strictEqual(entryScopedContextTranscript.turns[0].finalMessage, 'Visible answer');
assert.strictEqual(entryScopedContextTranscript.turns[0].processItems.length, 0);

const prefixedEntryScopedContextTranscript = acpSessionTranscript({
  sessionId: 'session-prefixed-entry-scoped-context',
  entries: [
    {
      id: 'prefixed-private-context',
      type: 'message',
      role: 'user',
      internal: true,
      internalScope: 'entry',
      content: [{ type: 'text', text: '' }],
    },
    {
      id: 'prefixed-visible-user',
      type: 'message',
      role: 'user',
      content: [{ type: 'text', text: 'Visible after context' }],
      _meta: { codex: { steer: true, turnId: 'provider-turn' } },
    },
    { id: 'prefixed-visible-answer', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Still visible' }] },
  ],
});
assert.strictEqual(prefixedEntryScopedContextTranscript.turns.length, 1);
assert.strictEqual(prefixedEntryScopedContextTranscript.turns[0].userMessage, 'Visible after context');
assert.strictEqual(prefixedEntryScopedContextTranscript.turns[0].finalMessage, 'Still visible');

const paged = acpSessionTranscript({
  sessionId: 'session-paged',
  entries: Array.from({ length: 25 }, (_, index) => ([
    { id: `user-${index}`, type: 'message', role: 'user', content: [{ type: 'text', text: `question ${index}` }] },
    { id: `answer-${index}`, type: 'message', role: 'assistant', content: [{ type: 'text', text: `answer ${index}` }] },
  ])).flat(),
}, { maxTurns: 20 });
assert.strictEqual(paged.turns.length, 20);
assert.strictEqual(paged.turns[0].userMessage, 'question 5');
assert.strictEqual(paged.hasMoreBefore, true);

const largeOldText = `${'same\n'.repeat(20_000)}old\n${'tail\n'.repeat(20_000)}`;
const largeNewText = largeOldText.replace('\nold\n', '\nnew\n');
const compactDiffTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-large', type: 'message', role: 'user', content: [{ type: 'text', text: 'Change one line' }] },
    {
      id: 'tool-large',
      type: 'tool',
      title: 'Editing files',
      status: 'completed',
      content: [{ type: 'diff', path: '/tmp/large.txt', oldText: largeOldText, newText: largeNewText }],
    },
    { id: 'answer-large', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
  ],
});
assert.strictEqual(compactDiffTranscript.turns[0].processItems[0].type, 'patch');
assert(compactDiffTranscript.turns[0].processItems[0].detail.length < 10_000, 'a small edit must not resend both full files');

const activePlanTranscript = acpSessionTranscript({
  state: 'working',
  entries: [
    { id: 'user-plan', type: 'message', role: 'user', content: [{ type: 'text', text: 'Implement it' }] },
    {
      id: 'plan-active',
      type: 'plan',
      plan: { entries: [
        { content: 'Inspect code', status: 'completed' },
        { content: 'Update parser', status: 'in_progress' },
        { content: 'Run tests', status: 'pending' },
      ] },
    },
  ],
});
assert.strictEqual(activePlanTranscript.turns[0].processItems.length, 0);
assert.strictEqual(activePlanTranscript.plan.completedSteps, 1);
assert.strictEqual(activePlanTranscript.plan.totalSteps, 3);
assert.strictEqual(activePlanTranscript.plan.currentStep, 'Update parser');

const removedPlanTranscript = acpSessionTranscript({
  state: 'working',
  plan: null,
  entries: [
    { id: 'user-plan-removed', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
  ],
});
assert.strictEqual(removedPlanTranscript.plan, undefined);

const persistentPlanTranscript = acpSessionTranscript({
  state: 'working',
  plan: { entries: [{ content: 'Keep driving the next turn', status: 'in_progress' }] },
  entries: [
    { id: 'user-after-plan', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
  ],
});
assert.strictEqual(persistentPlanTranscript.plan.currentStep, 'Keep driving the next turn');
assert.strictEqual(persistentPlanTranscript.turns[0].processItems.length, 0);

const completedPlanTranscript = acpSessionTranscript({
  state: 'idle',
  plan: { entries: [
    { content: 'Inspect code', status: 'completed' },
    { content: 'Verify result', status: 'completed' },
  ] },
  entries: [
    { id: 'user-plan-completed', type: 'message', role: 'user', content: [{ type: 'text', text: 'Finish it' }] },
    { id: 'answer-plan-completed', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
  ],
});
assert.strictEqual(completedPlanTranscript.plan.status, 'completed');

const staleEndedPlanTranscript = acpSessionTranscript({
  state: 'idle',
  plan: { entries: [
    { content: 'Inspect code', status: 'completed' },
    { content: 'Verify result', status: 'in_progress' },
  ] },
  entries: [
    { id: 'user-stale-plan', type: 'message', role: 'user', content: [{ type: 'text', text: 'Finish it' }] },
    { id: 'answer-stale-plan', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
  ],
});
assert.strictEqual(staleEndedPlanTranscript.plan.status, 'running');
assert.strictEqual(staleEndedPlanTranscript.turns.at(-1).status, 'completed');

const largeToolTranscript = acpSessionTranscript({
  revision: 7,
  delta: true,
  hasMoreBefore: true,
  entries: [
    { id: 'user-large-tool', type: 'message', role: 'user', content: [{ type: 'text', text: 'Inspect output' }] },
    { id: 'tool-large-output', type: 'tool', title: 'Run command', status: 'completed', rawOutput: 'x'.repeat(100_000) },
  ],
});
assert.strictEqual(largeToolTranscript.revision, 7);
assert.strictEqual(largeToolTranscript.delta, true);
assert.strictEqual(largeToolTranscript.replaceFromTurnId, 'acp-turn-user-large-tool');
assert.strictEqual(largeToolTranscript.hasMoreBefore, true);
assert.strictEqual(largeToolTranscript.turns[0].processItems[0].detailTruncated, true);
assert(largeToolTranscript.turns[0].processItems[0].detail.length < 5_000);

const limitedTranscript = acpSessionTranscript({
  title: 'Limited run',
  state: 'error',
  error: 'Input exceeds the context window',
  errorKind: 'context',
  stopReason: 'max_tokens',
  entries: [
    { id: 'user-limited', type: 'message', role: 'user', content: [{ type: 'text', text: 'Long task' }] },
    { id: 'answer-limited', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Partial answer' }] },
  ],
});
assert.strictEqual(limitedTranscript.stopReason, 'max_tokens');
assert.strictEqual(limitedTranscript.title, 'Limited run');
assert.strictEqual(limitedTranscript.state, 'error');
assert.strictEqual(limitedTranscript.error, 'Input exceeds the context window');
assert.strictEqual(limitedTranscript.errorKind, 'context');
assert.strictEqual(
  limitedTranscript.turns[0].status,
  'interrupted',
  'a partial assistant result does not override an authoritative interrupted outcome',
);

const authenticationErrorTranscript = acpSessionTranscript({
  state: 'error',
  error: '401 Unauthorized: sign in required',
  errorKind: 'authentication',
  stopReason: 'error',
  entries: [
    { id: 'user-auth', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    { id: 'error-auth', type: 'error', kind: 'authentication', message: '401 Unauthorized: sign in required', status: 'failed' },
  ],
});
assert.strictEqual(authenticationErrorTranscript.turns[0].status, 'interrupted');
assert.deepStrictEqual(authenticationErrorTranscript.turns[0].processItems[0], {
  id: 'error-auth',
  type: 'error',
  kind: 'authentication',
  title: 'Authentication required',
  detail: '401 Unauthorized: sign in required',
  status: 'failed',
});

const duplicateProviderErrorText = 'stream disconnected before completion: request to http://example.invalid/v1/responses failed';
const duplicateProviderErrorTranscript = acpSessionTranscript({
  state: 'error',
  error: duplicateProviderErrorText,
  errorKind: 'network',
  stopReason: 'error',
  entries: [
    { id: 'user-provider-error', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    {
      id: 'answer-provider-error',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: duplicateProviderErrorText }],
      _meta: { codex: { phase: 'final_answer' } },
    },
    {
      id: 'error-provider-error',
      type: 'error',
      kind: 'network',
      message: `Internal error: ${duplicateProviderErrorText}`,
      status: 'failed',
    },
  ],
});
assert.strictEqual(
  duplicateProviderErrorTranscript.turns[0].finalMessage,
  '',
  'a provider failure already represented in Process must not be repeated as the final answer',
);
assert.strictEqual(duplicateProviderErrorTranscript.turns[0].processItems.length, 1);
assert.strictEqual(
  duplicateProviderErrorTranscript.turns[0].processItems[0].detail,
  `Internal error: ${duplicateProviderErrorText}`,
);

const partialAnswerBeforeProviderErrorTranscript = acpSessionTranscript({
  state: 'error',
  error: duplicateProviderErrorText,
  errorKind: 'network',
  stopReason: 'error',
  entries: [
    { id: 'user-partial-provider-error', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    {
      id: 'answer-partial-provider-error',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Partial result before the connection failed.' }],
      _meta: { codex: { phase: 'final_answer' } },
    },
    { id: 'error-after-partial-answer', type: 'error', kind: 'network', message: duplicateProviderErrorText, status: 'failed' },
  ],
});
assert.strictEqual(
  partialAnswerBeforeProviderErrorTranscript.turns[0].finalMessage,
  'Partial result before the connection failed.',
  'a distinct partial answer must remain visible beside the structured provider failure',
);

const structuredTranscript = acpSessionTranscript({
  entries: [
    {
      id: 'user-structured',
      type: 'message',
      role: 'user',
      turnStartedAt: 1783990800000,
      turnCompletedAt: 1783990803250,
      turnDurationMs: 3250,
      content: [{ type: 'text', text: 'Delegate it' }],
    },
    { id: 'compaction-structured', type: 'compaction', status: 'completed' },
    {
      id: 'subagent-structured',
      type: 'tool',
      title: 'Review implementation',
      status: 'completed',
      _meta: { subagent_session_info: { session_id: 'child-session' } },
    },
  ],
});
assert.strictEqual(structuredTranscript.turns[0].startedAt, 1783990800000);
assert.strictEqual(structuredTranscript.turns[0].completedAt, 1783990803250);
assert.strictEqual(structuredTranscript.turns[0].durationMs, 3250);
assert.deepStrictEqual(structuredTranscript.turns[0].processItems.map(item => item.type), ['compaction', 'subagent']);
assert.match(structuredTranscript.turns[0].processItems[1].detail, /child-session/);
assert.strictEqual(structuredTranscript.turns[0].processItems[1].subagentSessionId, 'child-session');

const projectedToolCompactionEntry = acpTranscriptToolEntry({
  id: 'tool-compaction',
  type: 'tool',
  title: 'Context compacting',
  status: 'in_progress',
  _meta: { contextCompaction: true },
});
assert.strictEqual(projectedToolCompactionEntry._meta.contextCompaction, true);
const projectedToolCompactionTranscript = acpSessionTranscript({
  state: 'working',
  entries: [
    { id: 'tool-compaction-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    projectedToolCompactionEntry,
  ],
});
assert.strictEqual(projectedToolCompactionTranscript.turns[0].processItems[0].type, 'compaction');
assert.strictEqual(projectedToolCompactionTranscript.turns[0].processItems[0].title, 'Compacting context');

const richContentTranscript = acpSessionTranscript({
  entries: [
    {
      id: 'user-rich',
      type: 'message',
      role: 'user',
      content: [
        { type: 'text', text: 'Inspect these resources' },
        { type: 'resource_link', name: 'Guide', uri: 'file:///tmp/guide.md' },
        { type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==' },
      ],
    },
    {
      id: 'tool-rich',
      type: 'tool',
      title: 'Open resources',
      status: 'completed',
      content: [
        { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' } },
        { type: 'content', content: { type: 'audio', mimeType: 'audio/mpeg', data: 'SUQz' } },
        { type: 'content', content: { type: 'resource', resource: { name: 'Result', uri: 'file:///tmp/result.txt', text: 'result text' } } },
      ],
    },
  ],
});
assert.strictEqual(richContentTranscript.turns[0].userFiles[0].name, 'Guide');
assert.strictEqual(richContentTranscript.turns[0].userFiles[0].resourceKind, 'link');
assert.match(richContentTranscript.turns[0].userAudios[0].url, /^data:audio\/wav;base64,/);
assert.match(richContentTranscript.turns[0].processItems[0].images[0].url, /^data:image\/png;base64,/);
assert.match(richContentTranscript.turns[0].processItems[0].audios[0].url, /^data:audio\/mpeg;base64,/);
assert.strictEqual(richContentTranscript.turns[0].processItems[0].files[0].content, 'result text');

const finalResourceTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-final-resource', type: 'message', role: 'user', content: [{ type: 'text', text: 'Show it' }] },
    {
      id: 'answer-final-resource',
      type: 'message',
      role: 'assistant',
      _meta: { codex: { phase: 'final_answer' } },
      content: [
        { type: 'text', text: 'Here it is.' },
        {
          type: 'resource_link', name: 'chart.html', uri: 'file:///home/example/.codex/visualizations/chart.html', mimeType: 'text/html',
          _meta: { farming: { presentation: 'inline-visualization', source: 'codex-host-directive', version: 1 } },
        },
      ],
    },
  ],
});
assert.strictEqual(finalResourceTranscript.turns[0].finalMessage, 'Here it is.');
assert.strictEqual(finalResourceTranscript.turns[0].resultFiles[0].name, 'chart.html');
assert.strictEqual(finalResourceTranscript.turns[0].resultFiles[0].mimeType, 'text/html');
assert.strictEqual(finalResourceTranscript.turns[0].resultFiles[0].presentation, 'inline-visualization');

const rawMcpMediaTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-mcp-media', type: 'message', role: 'user', content: [{ type: 'text', text: 'Inspect the browser' }] },
    {
      id: 'tool-mcp-media',
      type: 'tool',
      kind: 'execute',
      title: 'mcp.computer-use.get_app_state',
      status: 'completed',
      rawInput: { server: 'computer-use', tool: 'get_app_state' },
      rawOutput: {
        result: {
          content: [
            {
              type: 'text',
              text: '<app_specific_instructions>internal browser instructions</app_specific_instructions>\n<app_state>Visible browser state</app_state>',
            },
            { type: 'image', mimeType: 'image/jpeg', data: 'aGVsbG8=' },
          ],
        },
        error: null,
      },
    },
  ],
});
const rawMcpMediaItem = rawMcpMediaTranscript.turns[0].processItems[0];
assert.match(rawMcpMediaItem.images[0].url, /^data:image\/jpeg;base64,/);
assert.match(rawMcpMediaItem.detail, /Visible browser state/);
assert.doesNotMatch(rawMcpMediaItem.detail, /internal browser instructions/);
assert.doesNotMatch(rawMcpMediaItem.detail, /aGVsbG8=/);

const generatedMediaTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-generate', type: 'message', role: 'user', content: [{ type: 'text', text: 'Draw it' }] },
    {
      id: 'ig_generated-result',
      type: 'tool',
      title: 'Image generation',
      status: 'in_progress',
      content: [
        { type: 'content', content: { type: 'text', text: 'Revised prompt' } },
        { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' } },
      ],
      rawOutput: {
        status: 'generating',
        revisedPrompt: 'Revised prompt',
        result: 'aGVsbG8=',
        savedPath: '/tmp/generated_images/ig_generated-result.png',
      },
    },
  ],
});
assert.match(generatedMediaTranscript.turns[0].resultImages[0].url, /^data:image\/png;base64,/);
assert.strictEqual(generatedMediaTranscript.turns[0].processItems[0].images, undefined);
assert.strictEqual(generatedMediaTranscript.turns[0].finalMessage, '');

const explicitOutputImageTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-share-image', type: 'message', role: 'user', content: [{ type: 'text', text: 'Show me the screenshot' }] },
    {
      id: 'shared-screenshot',
      type: 'tool',
      title: 'Used exec',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' } }],
      rawOutput: [{ type: 'input_image', image_url: 'data:image/png;base64,aGVsbG8=' }],
    },
  ],
});
assert.match(explicitOutputImageTranscript.turns[0].resultImages[0].url, /^data:image\/png;base64,/);
assert.strictEqual(explicitOutputImageTranscript.turns[0].processItems[0].images, undefined);

const compactedTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-compacted', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    {
      id: 'answer-compacted',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: "*Context compacted to fit the model's context window.*\n\nActual answer" }],
    },
  ],
});
assert.strictEqual(compactedTranscript.turns[0].finalMessage, 'Actual answer');

const replayedCompactionTranscript = acpSessionTranscript({
  entries: [
    { id: 'user-replayed-compaction', type: 'message', role: 'user', content: [{ type: 'text', text: 'Reply' }] },
    {
      id: 'answer-replayed-compaction',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Actual answerContext compacted.' }],
    },
  ],
});
assert.strictEqual(replayedCompactionTranscript.turns[0].finalMessage, 'Actual answer');

const legacyHandoffTranscript = acpSessionTranscript({
  entries: [
    { id: 'legacy-handoff-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    {
      id: 'legacy-handoff-answer',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: '## Handoff Summary\n\n### Goal\nInternal replay state' }],
      _meta: { codex: { phase: 'final_answer' } },
    },
    {
      id: 'legacy-handoff-visible-answer',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Visible answer' }],
      _meta: { codex: { phase: 'final_answer' } },
    },
  ],
});
assert.strictEqual(
  legacyHandoffTranscript.turns[0].finalMessage,
  'Visible answer',
  'legacy persisted handoff envelopes must never become a user-visible answer',
);
assert.doesNotMatch(JSON.stringify(legacyHandoffTranscript), /Handoff Summary/);
const legacyHandoffOnlyTranscript = acpSessionTranscript({
  entries: [
    { id: 'legacy-handoff-only-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    {
      id: 'legacy-handoff-only-answer',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: '## Handoff Summary\n\nInternal replay state' }],
      _meta: { codex: { phase: 'final_answer' } },
    },
  ],
});
assert.strictEqual(legacyHandoffOnlyTranscript.turns[0].finalMessage, '');
const legacyBoldHandoffEntry = acpTranscriptEntries([{
  id: 'legacy-bold-handoff',
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text: '**Handoff Summary**\n\nInternal replay state' }],
}])[0];
assert.deepStrictEqual(legacyBoldHandoffEntry, {
  id: 'legacy-bold-handoff',
  type: 'compaction',
  status: 'completed',
  summary: '',
});
const legacyBoldHandoffTranscript = acpSessionTranscript({
  entries: [
    { id: 'legacy-bold-user', type: 'message', role: 'user', content: [{ type: 'text', text: 'Continue' }] },
    legacyBoldHandoffEntry,
  ],
});
assert.strictEqual(legacyBoldHandoffTranscript.turns[0].finalMessage, '');
assert.strictEqual(legacyBoldHandoffTranscript.turns[0].processItems[0].type, 'compaction');

const originalMediaData = 'b3JpZ2luYWwtaW1hZ2U=';
const originalMediaEntry = {
  id: 'media-entry',
  type: 'message',
  role: 'user',
  content: [{ type: 'image', mimeType: 'image/png', data: originalMediaData }],
};
const externalMediaEntry = acpTranscriptEntries([originalMediaEntry], {
  mediaPathPrefix: '/farming/api/agents/agent-1/acp-media',
})[0];
assert.strictEqual(externalMediaEntry.content[0].data, undefined);
assert.match(
  externalMediaEntry.content[0].url,
  /^\/farming\/api\/agents\/agent-1\/acp-media\/media-entry\/[a-f0-9]{64}$/,
  'opted-in transcript clients should receive immutable content-addressed media URLs'
);
const originalMediaId = externalMediaEntry.content[0].url.split('/').at(-1);
assert.deepStrictEqual(
  decodeAcpTranscriptMedia(originalMediaEntry.content[0]),
  {
    content: Buffer.from(originalMediaData, 'base64'),
    mimeType: 'image/png',
  },
  'the same validation boundary should govern transcript projection and media delivery'
);
assert.strictEqual(
  decodeAcpTranscriptMedia({
    type: 'image',
    mimeType: 'image/png',
    data: 'not-base64',
  }),
  null,
  'malformed media must fail closed before a response is emitted'
);
const reorderedMediaEntry = {
  ...originalMediaEntry,
  content: [
    { type: 'image', mimeType: 'image/png', data: 'bmV3LWltYWdl' },
    ...originalMediaEntry.content,
  ],
};
assert.strictEqual(
  acpTranscriptMedia(reorderedMediaEntry, originalMediaId).data,
  originalMediaData,
  'reordering or inserting media must not change which content an existing URL resolves to'
);
assert.strictEqual(
  acpTranscriptMedia({
    ...originalMediaEntry,
    content: [{ type: 'image', mimeType: 'image/png', data: 'cmVwbGFjZWQ=' }],
  }, originalMediaId),
  null,
  'a stale media URL must fail closed instead of resolving to different content'
);

const urlOnlyMedia = {
  id: 'url-only-media',
  type: 'message',
  role: 'assistant',
  content: [{ type: 'image', mimeType: 'image/png', url: 'https://example.invalid/existing.png' }],
};
assert.deepStrictEqual(
  acpTranscriptEntries([urlOnlyMedia], {
    mediaPathPrefix: '/farming/api/agents/agent-1/acp-media',
  })[0].content,
  urlOnlyMedia.content,
  'URL-only media should remain on its original provider URL'
);
assert.strictEqual(
  acpTranscriptEntries([originalMediaEntry])[0].content[0].data,
  originalMediaData,
  'legacy clients that do not opt in must keep inline media'
);
const unsupportedMedia = {
  id: 'unsupported-media',
  type: 'message',
  role: 'user',
  content: [{ type: 'image', mimeType: 'image/svg+xml', data: 'PHN2Zz48L3N2Zz4=' }],
};
const unsupportedProjection = acpTranscriptEntries([unsupportedMedia], {
  mediaPathPrefix: '/farming/api/agents/agent-1/acp-media',
})[0];
assert.strictEqual(
  unsupportedProjection.content[0].data,
  undefined,
  'an opted-in reader must not receive unsupported inline media bytes'
);
assert.strictEqual(unsupportedProjection.content[0].url, undefined);

const oversizedMediaData = 'A'.repeat((Math.ceil((25 * 1024 * 1024) / 3) * 4) + 4);
const invalidExternalMediaEntries = acpTranscriptEntries([
  {
    id: 'invalid-message-media',
    type: 'message',
    role: 'user',
    content: [
      { type: 'image', mimeType: 'image/png', data: oversizedMediaData },
      {
        type: 'content',
        content: { type: 'image', mimeType: 'image/svg+xml', data: 'PHN2Zz48L3N2Zz4=' },
      },
    ],
  },
  {
    id: 'invalid-tool-media',
    type: 'tool',
    kind: 'other',
    title: 'Invalid media result',
    status: 'completed',
    content: [
      { type: 'image', mimeType: 'image/svg+xml', data: 'PHN2Zz48L3N2Zz4=' },
      {
        type: 'content',
        content: { type: 'image', mimeType: 'image/png', data: oversizedMediaData },
      },
    ],
    rawOutput: {
      result: {
        content: [{ type: 'image', mimeType: 'image/png', data: oversizedMediaData }],
      },
    },
  },
], {
  mediaPathPrefix: '/farming/api/agents/agent-1/acp-media',
});
assert(
  !JSON.stringify(invalidExternalMediaEntries).includes('"data":'),
  'message, nested-content, direct-tool, and raw-tool media must all drop invalid inline bytes'
);

const externalToolMediaEntries = acpTranscriptEntries([
  {
    id: 'external-tool-media-user',
    type: 'message',
    role: 'user',
    content: [{ type: 'text', text: 'Show tool media' }],
  },
  {
    id: 'external-tool-media',
    type: 'tool',
    kind: 'other',
    title: 'Media result',
    status: 'completed',
    rawOutput: {
      result: {
        content: [{ type: 'image', mimeType: 'image/png', data: originalMediaData }],
      },
    },
  },
], {
  mediaPathPrefix: '/farming/api/agents/agent-1/acp-media',
});
const externalToolMediaTranscript = acpSessionTranscript({
  state: 'idle',
  entries: externalToolMediaEntries,
});
assert.strictEqual(externalToolMediaEntries[1].explicitOutputMedia, true);
assert.match(
  externalToolMediaTranscript.turns[0].resultImages[0].url,
  /^\/farming\/api\/agents\/agent-1\/acp-media\/external-tool-media\/[a-f0-9]{64}$/,
  'backend-projected raw tool media should render in the answer area by default'
);
assert.strictEqual(externalToolMediaTranscript.turns[0].processItems[0].images, undefined);

const explicitOutputMediaEntry = {
  id: 'explicit-output-media',
  type: 'tool',
  kind: 'other',
  title: 'Used exec',
  status: 'completed',
  rawOutput: [
    { type: 'input_text', text: 'Screenshot captured' },
    { type: 'input_image', image_url: `data:image/png;base64,${originalMediaData}` },
  ],
};
const projectedExplicitOutputEntries = acpTranscriptEntries([
  {
    id: 'explicit-output-media-user',
    type: 'message',
    role: 'user',
    content: [{ type: 'text', text: 'Show the screenshot' }],
  },
  explicitOutputMediaEntry,
], {
  mediaPathPrefix: '/farming/api/agents/agent-1/acp-media',
});
assert.strictEqual(projectedExplicitOutputEntries[1].explicitOutputMedia, true);
assert.match(
  projectedExplicitOutputEntries[1].content[0].url,
  /^\/farming\/api\/agents\/agent-1\/acp-media\/explicit-output-media\/[a-f0-9]{64}$/,
  'array-shaped input_image output should survive the compact transcript boundary'
);
const explicitOutputMediaId = projectedExplicitOutputEntries[1].content[0].url.split('/').at(-1);
assert.strictEqual(
  acpTranscriptMedia(explicitOutputMediaEntry, explicitOutputMediaId).data,
  originalMediaData,
  'the projected input_image URL should resolve through the authoritative media endpoint'
);
const projectedExplicitOutputTranscript = acpSessionTranscript({
  state: 'idle',
  entries: projectedExplicitOutputEntries,
});
assert.match(
  projectedExplicitOutputTranscript.turns[0].resultImages[0].url,
  /^\/farming\/api\/agents\/agent-1\/acp-media\/explicit-output-media\/[a-f0-9]{64}$/,
  'explicit tool output media should render in the answer area by default'
);
assert.strictEqual(projectedExplicitOutputTranscript.turns[0].processItems[0].images, undefined);

const autonomousWakeTranscript = acpSessionTranscript({
  state: 'idle',
  scheduledTaskCount: 1,
  nextWakeAt: 1_798_000_180_000,
  scheduledTasks: [{
    id: 'sched-1',
    kind: 'schedule',
    title: 'schedule',
    command: 'Check pipeline batch 3',
    wakeAt: 1_798_000_180_000,
    canStop: false,
  }],
  entries: [
    {
      id: 'user-sched',
      type: 'message',
      role: 'user',
      content: [{ type: 'text', text: 'Watch the pipeline' }],
      turnStartedAt: 1_798_000_000_000,
      turnCompletedAt: 1_798_000_012_000,
      turnDurationMs: 12_000,
      turnStopReason: 'end_turn',
    },
    {
      id: 'answer-sched',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Timer armed for 3 minutes.' }],
    },
    {
      id: 'auto-turn-1',
      type: 'autonomous_turn',
      trigger: 'schedule',
      turnStartedAt: 1_798_000_180_000,
      turnCompletedAt: 1_798_000_188_000,
      turnDurationMs: 8_000,
      turnStopReason: 'end_turn',
    },
    {
      id: 'auto-tool-1',
      type: 'tool',
      kind: 'execute',
      title: 'Check pipeline',
      status: 'completed',
      rawInput: { CommandLine: 'check-pipeline' },
    },
    {
      id: 'auto-answer-1',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Batch 3 completed.' }],
    },
  ],
});
assert.strictEqual(autonomousWakeTranscript.turns.length, 2, 'autonomous_turn must split a separate turn from the prior user turn');
assert.strictEqual(autonomousWakeTranscript.turns[0].autonomous, undefined);
assert.strictEqual(autonomousWakeTranscript.turns[0].finalMessage, 'Timer armed for 3 minutes.');
assert.strictEqual(autonomousWakeTranscript.turns[0].durationMs, 12_000);
assert.strictEqual(autonomousWakeTranscript.turns[1].autonomous, true);
assert.strictEqual(autonomousWakeTranscript.turns[1].autonomousTrigger, 'schedule');
assert.strictEqual(autonomousWakeTranscript.turns[1].finalMessage, 'Batch 3 completed.');
assert.strictEqual(autonomousWakeTranscript.turns[1].durationMs, 8_000);
assert.strictEqual(autonomousWakeTranscript.turns[1].processItems.length, 1);
assert.strictEqual(autonomousWakeTranscript.scheduledTaskCount, 1);
assert.strictEqual(autonomousWakeTranscript.nextWakeAt, 1_798_000_180_000);
assert.strictEqual(autonomousWakeTranscript.scheduledTasks?.length, 1);
assert.strictEqual(autonomousWakeTranscript.scheduledTasks?.[0]?.command, 'Check pipeline batch 3');

const liveEmptyAutonomousWake = acpSessionTranscript({
  state: 'working',
  entries: [
    {
      id: 'user-prior',
      type: 'message',
      role: 'user',
      content: [{ type: 'text', text: 'Watch it' }],
      turnCompletedAt: 1_798_000_010_000,
      turnDurationMs: 10_000,
      turnStopReason: 'end_turn',
    },
    { id: 'answer-prior', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Armed.' }] },
    { id: 'auto-live', type: 'autonomous_turn', trigger: 'schedule', turnStartedAt: 1_798_000_190_000 },
  ],
});
assert.strictEqual(liveEmptyAutonomousWake.turns.length, 2, 'a live autonomous turn must remain visible before its first tool or chunk');
assert.strictEqual(liveEmptyAutonomousWake.turns[1].autonomous, true);
assert.strictEqual(liveEmptyAutonomousWake.turns[1].status, 'inProgress');

// An empty cancelled or failed autonomous wake must stay its own turn and must NOT corrupt the preceding completed turn.
for (const stopReason of ['cancelled', 'error']) {
  const emptySettledWake = acpSessionTranscript({
    state: stopReason === 'error' ? 'error' : 'idle',
    stopReason,
    entries: [
      {
        id: 'user-prior',
        type: 'message',
        role: 'user',
        content: [{ type: 'text', text: 'Watch it' }],
        turnCompletedAt: 1_798_000_010_000,
        turnDurationMs: 10_000,
        turnStopReason: 'end_turn',
      },
      { id: 'answer-prior', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Armed.' }] },
      {
        id: 'auto-empty',
        type: 'autonomous_turn',
        trigger: 'schedule',
        turnStartedAt: 1_798_000_190_000,
        turnCompletedAt: 1_798_000_192_000,
        turnDurationMs: 2_000,
        turnStopReason: stopReason,
      },
    ],
  });
  assert.strictEqual(emptySettledWake.turns.length, 2, `empty ${stopReason} autonomous turn must not vanish`);
  assert.strictEqual(emptySettledWake.turns[0].status, 'completed', 'preceding completed turn must stay completed');
  assert.strictEqual(emptySettledWake.turns[0].stopReason, 'end_turn');
  assert.strictEqual(emptySettledWake.turns[1].autonomous, true);
  assert.strictEqual(emptySettledWake.turns[1].status, 'interrupted');
}

// Completed autonomous turn boundaries survive authoritative history reload via checkpoint & replay details.
const liveReloadSource = new AcpSessionState({ provider: 'agy', sessionId: 'sess-reload', cwd: '/tmp' });
liveReloadSource.apply({ sessionId: 'sess-reload', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'prior' } } });
liveReloadSource.beginAutonomousTurn('wake-reload-1', 'schedule');
liveReloadSource.apply({ sessionId: 'sess-reload', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'followup' } } });
liveReloadSource.completePrompt('end_turn');
const replayedTarget = new AcpSessionState({ provider: 'agy', sessionId: 'sess-reload', cwd: '/tmp' });
replayedTarget.apply({ sessionId: 'sess-reload', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'prior' } } });
replayedTarget.apply({ sessionId: 'sess-reload', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'followup' } } });
replayedTarget.restoreTrustedInputMetadata(liveReloadSource.exportRecoveryCheckpoint());
replayedTarget.restoreReplayDetails(liveReloadSource.captureReplayDetails());
assert.deepStrictEqual(
  replayedTarget.entries.map(entry => entry.type),
  ['message', 'autonomous_turn', 'message'],
  'completed autonomous turn boundary must split coalesced replayed chunks idempotently',
);
assert.strictEqual(replayedTarget.entries[0]?.content?.[0]?.text, 'prior');
assert.strictEqual(replayedTarget.entries[2]?.content?.[0]?.text, 'followup');

// When an autonomous turn begins with assistant preamble text before a tool call,
// checkpoint recovery must restore the boundary before the text rather than moving it to the tool.
const preambleSource = new AcpSessionState({ provider: 'agy', sessionId: 'sess-preamble', cwd: '/tmp' });
preambleSource.apply({ sessionId: 'sess-preamble', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'prior' } } });
preambleSource.beginAutonomousTurn('wake-preamble-1', 'schedule');
preambleSource.apply({ sessionId: 'sess-preamble', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'checking' } } });
preambleSource.apply({ sessionId: 'sess-preamble', update: { sessionUpdate: 'tool_call', toolCallId: 'tool-after-text', title: 'Check', kind: 'execute', status: 'completed' } });
preambleSource.completePrompt('end_turn');
const preambleReplayed = new AcpSessionState({ provider: 'agy', sessionId: 'sess-preamble', cwd: '/tmp' });
preambleReplayed.apply({ sessionId: 'sess-preamble', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'prior' } } });
preambleReplayed.apply({ sessionId: 'sess-preamble', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'checking' } } });
preambleReplayed.apply({ sessionId: 'sess-preamble', update: { sessionUpdate: 'tool_call', toolCallId: 'tool-after-text', title: 'Check', kind: 'execute', status: 'completed' } });
preambleReplayed.restoreReplayDetails(preambleSource.captureReplayDetails());
assert.deepStrictEqual(
  preambleReplayed.entries.map(entry => entry.type),
  ['message', 'autonomous_turn', 'message', 'tool'],
  'autonomous boundary must remain before preamble assistant text even when a tool follows',
);
assert.strictEqual(preambleReplayed.entries[0]?.content?.[0]?.text, 'prior');
assert.strictEqual(preambleReplayed.entries[2]?.content?.[0]?.text, 'checking');

console.log('ACP transcript tests passed');
