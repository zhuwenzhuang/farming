const assert = require('assert');
const { farmingActivity, acpActivityKind, acpCompactPlanLabel, acpLiveToolActivity, acpRecentToolActivity, acpPlanProgress, acpThoughtActivityLabel, acpThoughtSummary } = require('../../src/components/code/acp/acp-activity-label.ts');
const { codeCopyForLanguage } = require('../../src/components/code/copy.ts');

assert.equal(farmingActivity('"$FARMING_CLI_BIN_DIR/farming" spawn --task "Draw the logo"'), 'delegate');
assert.equal(farmingActivity('farming children --json'), 'review');
assert.equal(farmingActivity('farming children send agent --revision 2 -- "change"'), 'organize');
assert.equal(farmingActivity('\'"$FARMING_CLI_BIN_DIR/farming" kanban show tv-arc | head -c 2300\''), 'board');
assert.equal(farmingActivity('farming title "Director"; farming kanban prime'), 'organize');
assert.equal(farmingActivity('echo farming spawn'), null);
assert.equal(farmingActivity('farming-tool children'), null);
assert.strictEqual(acpActivityKind([]), 'processing');
assert.equal(acpRecentToolActivity([]), null);
assert.equal(acpRecentToolActivity([{ type: 'tool', status: 'in_progress', title: 'not finished' }]), null);
assert.deepEqual(acpRecentToolActivity([
  { type: 'tool', status: 'completed', title: 'old' },
  { type: 'tool', status: 'failed', title: 'npm  test\n--unit', lastActivityAt: 1725000000000 },
]), { title: 'npm test --unit', lastActivityAt: 1725000000000 });
assert.deepEqual(acpRecentToolActivity([
  { type: 'tool', status: 'completed', title: 'slow tool finished last', lastActivityAt: 200 },
  { type: 'tool', status: 'completed', title: 'newer tool finished first', lastActivityAt: 100 },
]), { title: 'slow tool finished last', lastActivityAt: 200 });
assert.strictEqual(acpActivityKind([{ type: 'thought', status: 'completed' }]), 'thinking');
assert.strictEqual(acpActivityKind([{ type: 'tool', kind: 'execute', status: 'in_progress' }]), 'running');
assert.strictEqual(acpActivityKind([{ type: 'tool', kind: 'read', status: 'pending' }]), 'reading');
assert.strictEqual(acpActivityKind([{ type: 'tool', kind: 'search', status: 'running' }]), 'searching');
assert.strictEqual(acpActivityKind([{ type: 'patch', kind: 'edit', status: 'active' }]), 'editing');
assert.strictEqual(acpActivityKind([{ type: 'plan', status: 'running' }]), 'plan');
assert.strictEqual(acpActivityKind([{ type: 'thought', status: 'running' }]), 'thinking');
assert.strictEqual(
  acpActivityKind([
    { type: 'plan', status: 'running' },
    { type: 'tool', kind: 'read', status: 'completed' },
  ]),
  'processing',
);
assert.strictEqual(
  acpThoughtActivityLabel([{ type: 'thought', detail: '**Planning secure log and session inspection**\n\nChecking the transcript.' }]),
  'Planning secure log and session inspection',
);
assert.strictEqual(
  acpThoughtActivityLabel([
    { type: 'thought', detail: '**Older heading**' },
    { type: 'tool', kind: 'read', status: 'completed' },
    { type: 'thought', detail: '**Latest heading**' },
  ]),
  'Latest heading',
);
assert.strictEqual(
  acpThoughtActivityLabel([
    { type: 'thought', detail: '**Older heading**' },
    { type: 'thought', detail: '**Incomplete heading' },
  ]),
  '',
);
assert.strictEqual(
  acpThoughtActivityLabel([{ type: 'thought', detail: '**  Planning\n  secure\tinspection  **' }]),
  'Planning secure inspection',
);
assert.strictEqual(
  acpThoughtActivityLabel([{ type: 'thought', detail: 'Planning secure inspection' }]),
  'Planning secure inspection',
);
assert.strictEqual(
  acpThoughtActivityLabel([{
    type: 'thought',
    detail: 'Examining `JobSettings.java` around line 1430 alongside `reader_options.h` to trace flag flow. Next step checks unit tests.',
  }]),
  'Examining JobSettings.java around line 1430 alongside reader_options.h to trace flag flow.',
);
assert.strictEqual(
  acpThoughtActivityLabel([{
    type: 'thought',
    detail: 'Target module contains **fuxiTask.cpp** coupling. Previous search paths pointed elsewhere.',
  }]),
  'Target module contains fuxiTask.cpp coupling.',
);
assert.strictEqual(
  acpThoughtActivityLabel([{
    type: 'thought',
    detail: '已定位到开关透传链路，准备改由优化器外部注入。接着清理多余的快照结构。',
  }]),
  '已定位到开关透传链路，准备改由优化器外部注入。',
);
assert.strictEqual(
  acpThoughtActivityLabel([{
    type: 'thought',
    detail: '1. Inspect [planner](file:///tmp/planner.cpp) for redundant checks. Then remove dead branches.',
  }]),
  'Inspect planner for redundant checks.',
);
assert.strictEqual(
  acpThoughtActivityLabel([{ type: 'thought', detail: 'e.g. checking v1.5.11 flags. Then verify tests.' }]),
  'e.g. checking v1.5.11 flags.',
);
assert.strictEqual(
  acpThoughtActivityLabel([{ type: 'thought', detail: 'Reasoning' }]),
  '',
);
assert.strictEqual(
  acpThoughtSummary('**   **'),
  '',
);
assert.strictEqual(
  acpThoughtActivityLabel([{ type: 'thought', detail: '**123456789**' }], 6),
  '12345…',
);
assert.strictEqual(
  acpThoughtSummary('clip active runtimes quickly', 13),
  'clip active…',
);
assert.strictEqual(
  acpActivityKind([
    { type: 'plan', status: 'running' },
    { type: 'tool', kind: 'read', status: 'pending' },
  ]),
  'reading',
);
assert.deepStrictEqual(
  acpPlanProgress([{ type: 'plan', status: 'running', completedSteps: 2, totalSteps: 5 }]),
  { completed: 2, total: 5 },
);
assert.deepStrictEqual(
  acpPlanProgress([
    { type: 'plan', status: 'running', completedSteps: 2, totalSteps: 5 },
    { type: 'tool', kind: 'read', status: 'pending' },
  ]),
  { completed: 2, total: 5 },
);
assert.strictEqual(
  acpPlanProgress([{ type: 'plan', status: 'completed', completedSteps: 5, totalSteps: 5 }]),
  null,
);
assert.strictEqual(
  acpCompactPlanLabel([{ type: 'plan', status: 'running', completedSteps: 2, totalSteps: 5, currentStep: 'Update parser implementation' }]),
  '2/5 Updat…',
);
assert([...acpCompactPlanLabel([
  { type: 'plan', status: 'running', completedSteps: 2, totalSteps: 5, currentStep: '修改消息解析器' },
])].length <= 10);
assert.strictEqual(acpActivityKind([{ type: 'tool', kind: 'fetch', status: 'started' }]), 'fetching');
assert.strictEqual(acpActivityKind([{ type: 'tool', kind: 'other', status: 'pending' }]), 'tool');
assert.strictEqual(
  acpActivityKind([
    { type: 'tool', kind: 'execute', status: 'pending' },
    { type: 'thought', status: 'completed' },
  ]),
  'thinking',
);
assert.strictEqual(
  acpActivityKind([{ type: 'tool', kind: 'execute', status: 'completed' }]),
  'processing',
);
assert.strictEqual(
  acpActivityKind([
    { type: 'thought', status: 'completed' },
    { type: 'tool', kind: 'execute', status: 'completed' },
  ]),
  'processing',
);

for (const language of ['en', 'zh']) {
  const copy = codeCopyForLanguage(language);
  const labels = [
    copy.agentTranscriptWorking,
    copy.agentTranscriptThinking,
    copy.agentTranscriptRunning,
    copy.agentTranscriptReading,
    copy.agentTranscriptSearching,
    copy.agentTranscriptEditing,
    copy.agentTranscriptPlanActive,
    copy.agentTranscriptPlanProgress(2, 5),
    copy.agentTranscriptFetching,
    copy.agentTranscriptUsingTool,
  ];
  assert(labels.every(label => [...label].length <= 10), `${language} activity labels must be at most 10 characters`);

  const activityLabels = {
    thinking: copy.agentTranscriptThinking,
    running: copy.agentTranscriptRunning,
    reading: copy.agentTranscriptReading,
    searching: copy.agentTranscriptSearching,
    editing: copy.agentTranscriptEditing,
    plan: copy.agentTranscriptPlanActive,
    fetching: copy.agentTranscriptFetching,
    tool: copy.agentTranscriptUsingTool,
    processing: copy.agentTranscriptWorking,
  };
  assert.deepStrictEqual(
    acpLiveToolActivity([
      { type: 'tool', kind: 'execute', status: 'completed', title: 'old command' },
      { type: 'tool', kind: 'execute', status: 'in_progress', title: 'PORT=4187   npm test\n-- --runInBand', lastActivityAt: 1725000000000 },
    ], activityLabels),
    {
      kind: 'running',
      label: `${copy.agentTranscriptRunning}: PORT=4187 npm test -- --runInBand`,
      lastActivityAt: 1725000000000,
    },
  );
  assert.deepStrictEqual(
    acpLiveToolActivity([{ type: 'tool', kind: 'execute', status: 'completed', title: 'npm test' }], activityLabels),
    { kind: null, label: '', lastActivityAt: null },
  );
}

console.log('test-acp-activity-label passed');
