const assert = require('assert');
const { codeCopyForLanguage } = require('../../src/components/code/copy.ts');
const english = codeCopyForLanguage('en');
const chinese = codeCopyForLanguage('zh');
const {
  acpActionGroupLabel,
  acpProgressFlowEntries,
  isAcpProgressUpdate,
} = require('../../src/components/code/acp/acp-progress-timeline.ts');

assert.strictEqual(isAcpProgressUpdate({ type: 'progress' }), true);
assert.strictEqual(isAcpProgressUpdate({ type: 'tool' }), false);
assert.strictEqual(
  acpActionGroupLabel([
    { type: 'patch', kind: 'edit', status: 'completed' },
    { type: 'tool', kind: 'read', status: 'completed' },
    { type: 'tool', kind: 'read', status: 'completed' },
    { type: 'thought', status: 'completed' },
    { type: 'tool', kind: 'execute', status: 'completed' },
  ], english),
  'Edited a file, read files, ran a command',
);
assert.strictEqual(
  acpActionGroupLabel([{ type: 'thought', status: 'completed' }], english),
  'Reasoning',
);
assert.strictEqual(
  acpActionGroupLabel([{ type: 'tool', kind: 'execute', status: 'failed' }], english),
  'Ran a command',
);
assert.strictEqual(
  acpActionGroupLabel([
    { type: 'tool', kind: 'execute', status: 'completed' },
    { type: 'tool', kind: 'execute', status: 'failed' },
  ], english),
  'Ran commands',
);

assert.strictEqual(
  acpActionGroupLabel([{ type: 'command' }, { type: 'patch' }, { type: 'command' }], chinese),
  '执行 2 条命令，编辑文件 1 次',
);
assert.strictEqual(acpActionGroupLabel([{ type: 'thought' }], chinese), '推理');
assert.strictEqual(chinese.agentTranscriptWorkingFor(chinese.agentTranscriptDuration(1, 2)), '已运行 1 分 2 秒');
assert.strictEqual(chinese.agentTranscriptWorkedFor(chinese.agentTranscriptDuration(1, 0)), '用时 1 分');
assert.strictEqual(english.agentTranscriptWorkingFor(english.agentTranscriptDuration(0, 3)), 'Working for 3s');

assert.deepStrictEqual(
  acpProgressFlowEntries([
    { id: 'thought-a', type: 'thought' },
    { id: 'tool-a', type: 'tool', kind: 'read' },
    { id: 'comment-a', type: 'progress' },
    { id: 'answer-a', type: 'answer' },
    { id: 'thought-b', type: 'thought' },
    { id: 'tool-b', type: 'tool', kind: 'execute' },
    { id: 'error-a', type: 'error', status: 'failed' },
    { id: 'tool-d', type: 'tool', kind: 'search' },
    { id: 'steer-a', type: 'user-steer' },
    { id: 'comment-b', type: 'progress' },
    { id: 'plan-a', type: 'plan' },
    { id: 'tool-c', type: 'tool', kind: 'edit' },
  ]).map(entry => (
    entry.kind === 'group'
      ? { kind: entry.kind, id: entry.id, ids: entry.items.map(item => item.id) }
      : { kind: entry.kind, id: entry.item.id }
  )),
  [
    { kind: 'group', id: 'group:thought-a', ids: ['thought-a', 'tool-a'] },
    { kind: 'item', id: 'comment-a' },
    { kind: 'item', id: 'answer-a' },
    { kind: 'group', id: 'group:thought-b', ids: ['thought-b', 'tool-b'] },
    { kind: 'item', id: 'error-a' },
    { kind: 'group', id: 'group:tool-d', ids: ['tool-d'] },
    { kind: 'item', id: 'steer-a' },
    { kind: 'item', id: 'comment-b' },
    { kind: 'group', id: 'group:tool-c', ids: ['tool-c'] },
  ],
);

assert.deepStrictEqual(
  acpProgressFlowEntries([
    { id: 'read', type: 'tool', kind: 'read' },
    { id: 'incoming', type: 'peer-message' },
    { id: 'steer', type: 'user-steer' },
    { id: 'receipt', type: 'peer-receipt' },
    { id: 'test', type: 'tool', kind: 'execute' },
  ]).map(entry => entry.kind === 'item' ? entry.item.id : entry.items.map(item => item.id)),
  [['read'], 'incoming', 'steer', 'receipt', ['test']],
  'incoming messages and steering retain their place between tool groups',
);

assert.deepStrictEqual(
  acpProgressFlowEntries([
    { id: 'thought-0', type: 'thought' },
    { id: 'tool-0', type: 'tool', kind: 'execute' },
    { id: 'steer-1', type: 'user-steer' },
    { id: 'thought-1', type: 'thought' },
    { id: 'tool-1', type: 'tool', kind: 'read' },
    { id: 'thought-mid', type: 'thought' },
    { id: 'tool-mid', type: 'tool', kind: 'execute' },
    { id: 'thought-2', type: 'thought' },
    { id: 'tool-2', type: 'tool', kind: 'edit' },
    { id: 'steer-2', type: 'user-steer' },
    { id: 'tool-prev', type: 'tool', kind: 'execute' },
    { id: 'thought-3', type: 'thought' },
    { id: 'tool-3', type: 'tool', kind: 'read' },
    { id: 'steer-3', type: 'user-steer' },
    { id: 'thought-4', type: 'thought' },
    { id: 'tool-4', type: 'tool', kind: 'read' },
    { id: 'comment-3', type: 'progress' },
  ]).map(entry => (
    entry.kind === 'group'
      ? { kind: entry.kind, id: entry.id, ids: entry.items.map(item => item.id) }
      : { kind: entry.kind, id: entry.item.id }
  )),
  [
    { kind: 'group', id: 'group:thought-0', ids: ['thought-0', 'tool-0'] },
    { kind: 'item', id: 'steer-1' },
    { kind: 'item', id: 'thought-1' },
    { kind: 'group', id: 'group:tool-1', ids: ['tool-1', 'thought-mid', 'tool-mid'] },
    { kind: 'item', id: 'thought-2' },
    { kind: 'group', id: 'group:tool-2', ids: ['tool-2'] },
    { kind: 'item', id: 'steer-2' },
    { kind: 'group', id: 'group:tool-prev', ids: ['tool-prev'] },
    { kind: 'item', id: 'thought-3' },
    { kind: 'group', id: 'group:tool-3', ids: ['tool-3'] },
    { kind: 'item', id: 'steer-3' },
    { kind: 'group', id: 'group:thought-4', ids: ['thought-4', 'tool-4'] },
    { kind: 'item', id: 'comment-3' },
  ],
  'surfaces the first and latest thoughts in each post-steer segment that lacks prose progress while keeping exact chronological order',
);

assert.deepStrictEqual(
  acpProgressFlowEntries([
    { id: 'steer-1', type: 'user-steer' },
    { id: 'tool-prev', type: 'tool', kind: 'execute' },
    { id: 'thought-1', type: 'thought' },
    { id: 'thought-2', type: 'thought' },
  ]).map(entry => (
    entry.kind === 'group'
      ? { kind: entry.kind, id: entry.id, ids: entry.items.map(item => item.id) }
      : { kind: entry.kind, id: entry.item.id }
  )),
  [
    { kind: 'item', id: 'steer-1' },
    { kind: 'group', id: 'group:tool-prev', ids: ['tool-prev'] },
    { kind: 'item', id: 'thought-1' },
    { kind: 'item', id: 'thought-2' },
  ],
  'does not wrap trailing post-steer thoughts into a Reasoning-only group',
);

console.log('test-acp-progress-timeline passed');
