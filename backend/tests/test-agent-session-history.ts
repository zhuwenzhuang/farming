const assert = require('assert');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  buildAgentSessionResumeCommand,
  findAgentSession,
  hasTemporaryWorkspaceReference,
  isAgentManagedWorktree,
  isDefaultClaudeSessionTitle,
  isTemporaryWorkspace,
  isVisibleAgentSession,
  listAgentSessions,
  listAgySessions,
  listClaudeSessions,
  listCopilotSessions,
  listDshSessions,
  listOpenCodeSessions,
  listPiSessions,
  listQoderSessions,
  listQwenSessions,
  paginateAgentSessions,
  resolveCodexResumeModelProvider,
  searchAgentSessions,
} = require('../agent-session-history.cjs');

async function run() {
  const originalPiSessionDir = process.env.PI_CODING_AGENT_SESSION_DIR;
  delete process.env.PI_CODING_AGENT_SESSION_DIR;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-agent-session-history-'));
  try {
  const codexHome = path.join(root, 'codex');
  const codexAltHome = path.join(root, 'codex-alt');
  const claudeHome = path.join(root, 'claude');
  const piHome = path.join(root, 'pi');
  const piSessionsDir = path.join(root, 'pi-custom-sessions');
  const qoderHome = path.join(root, 'qoder');
  const qwenHome = path.join(root, 'qwen');
  const agyHome = path.join(root, 'agy');
  const dshHome = path.join(root, 'dsh');
  const copilotHome = path.join(root, 'copilot');
  const codexSessionsDir = path.join(codexHome, 'sessions', '2026', '06', '28');
  const codexAltSessionsDir = path.join(codexAltHome, 'sessions', '2026', '06', '28');
  const claudeProjectDir = path.join(claudeHome, 'projects', '-repo-claude');
  const claudeDuplicateProjectDir = path.join(claudeHome, 'projects', '-repo-claude-copy');
  const claudeTempProjectDir = path.join(claudeHome, 'projects', '-private-tmp-farming-test');
  const claudeWorktreeProjectDir = path.join(claudeHome, 'projects', '-codex-worktrees-farming-test');
  const qoderProjectDir = path.join(qoderHome, 'projects', '-repo-qoder');
  const qoderDuplicateProjectDir = path.join(qoderHome, 'projects', '-repo-qoder-copy');
  const qoderTempProjectDir = path.join(qoderHome, 'projects', '-private-tmp-farming-test');
  const qwenChatsDir = path.join(qwenHome, 'projects', '-repo-qwen', 'chats');
  const qwenArchiveDir = path.join(qwenChatsDir, 'archive');
  fs.mkdirSync(path.join(piHome, 'sessions', '--ignored-default--'), { recursive: true });
  fs.mkdirSync(piSessionsDir, { recursive: true });
  fs.mkdirSync(codexSessionsDir, { recursive: true });
  fs.mkdirSync(codexAltSessionsDir, { recursive: true });
  fs.mkdirSync(claudeProjectDir, { recursive: true });
  fs.mkdirSync(claudeDuplicateProjectDir, { recursive: true });
  fs.mkdirSync(claudeTempProjectDir, { recursive: true });
  fs.mkdirSync(claudeWorktreeProjectDir, { recursive: true });
  fs.mkdirSync(qoderProjectDir, { recursive: true });
  fs.mkdirSync(qoderDuplicateProjectDir, { recursive: true });
  fs.mkdirSync(qoderTempProjectDir, { recursive: true });
  fs.mkdirSync(qwenArchiveDir, { recursive: true });
  fs.mkdirSync(agyHome, { recursive: true });
  fs.mkdirSync(dshHome, { recursive: true });
  fs.mkdirSync(copilotHome, { recursive: true });

  const codexId = '019f0000-0000-7000-8000-000000000101';
  const tempCodexId = '019f0000-0000-7000-8000-000000000102';
  const tempIndexCodexId = '019f0000-0000-7000-8000-000000000103';
  const altCodexId = '019f0000-0000-7000-8000-000000000104';
  const claudeId = '11111111-2222-4333-8444-555555555555';
  const tempClaudeId = '11111111-2222-4333-8444-666666666666';
  const tempPromptClaudeId = '11111111-2222-4333-8444-777777777777';
  const defaultClaudeId = '11111111-2222-4333-8444-888888888888';
  const worktreeClaudeId = '11111111-2222-4333-8444-999999999999';
  const qoderId = '22222222-3333-4444-8555-666666666666';
  const piId = 'pi_custom-session.1';
  const tempQoderId = '22222222-3333-4444-8555-777777777777';
  const qwenId = '33333333-4444-4555-8666-777777777777';
  const promptOnlyQwenId = '33333333-4444-4555-8666-999999999999';
  const archivedQwenId = '33333333-4444-4555-8666-888888888888';
  const agyId = '44444444-5555-4666-8777-888888888888';
  const dshId = '55555555-6666-4777-8888-999999999999';
  const copilotId = '66666666-7777-4888-8999-aaaaaaaaaaaa';
  const openCodeId = 'ses_0b5c8bfdbffepm0O5sc1lPLtzK';
  const tempOpenCodeId = 'ses_0b86a0bb9ffe993SjI5ZfY2c0j';
  let openCodeListCalls = 0;
  const runOpenCodeSessionList = async () => {
    openCodeListCalls += 1;
    return JSON.stringify([
    {
      id: openCodeId,
      title: 'OpenCode title',
      directory: '/repo/opencode',
      created: 1782642000000,
      updated: 1782642900000,
    },
    {
      id: tempOpenCodeId,
      title: 'Temporary OpenCode title',
      directory: '/private/tmp/opencode-test',
      created: 1782642000000,
      updated: 1782643000000,
    },
    {
      id: openCodeId,
      title: 'Older copied OpenCode title',
      directory: '/repo/opencode',
      created: 1782641000000,
      updated: 1782642000000,
    },
    ]);
  };

  fs.writeFileSync(path.join(codexHome, 'session_index.jsonl'), [
    JSON.stringify({ id: codexId, thread_name: 'Codex title', updated_at: '2026-06-28T10:00:00.000Z' }),
    JSON.stringify({ id: tempCodexId, thread_name: 'Temp Codex title', updated_at: '2026-06-28T10:45:00.000Z' }),
    JSON.stringify({
      id: tempIndexCodexId,
      thread_name: 'Temp index Codex title',
      updated_at: '2026-06-28T10:46:00.000Z',
      cwd: '/tmp/codex-index-test',
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(codexSessionsDir, `rollout-2026-06-28T18-00-00-${codexId}.jsonl`), [
    JSON.stringify({
      timestamp: '2026-06-28T10:00:00.000Z',
      type: 'session_meta',
      payload: { id: codexId, cwd: '/repo/codex', source: 'cli', cli_version: '0.142.3' },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(codexSessionsDir, `rollout-2026-06-28T18-00-00-${tempCodexId}.jsonl`), [
    JSON.stringify({
      timestamp: '2026-06-28T10:45:00.000Z',
      type: 'session_meta',
      payload: { id: tempCodexId, cwd: '/private/tmp/codex-test', source: 'cli' },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(codexAltHome, 'session_index.jsonl'), [
    JSON.stringify({ id: altCodexId, thread_name: 'Alt Codex title', updated_at: '2026-06-28T11:00:00.000Z' }),
  ].join('\n'));
  fs.writeFileSync(path.join(codexAltSessionsDir, `rollout-2026-06-28T18-00-00-${altCodexId}.jsonl`), [
    JSON.stringify({
      timestamp: '2026-06-28T11:00:00.000Z',
      type: 'session_meta',
      payload: { id: altCodexId, cwd: '/repo/codex-alt', source: 'cli', cli_version: '0.142.5' },
    }),
  ].join('\n'));

  fs.writeFileSync(path.join(claudeHome, 'history.jsonl'), [
    JSON.stringify({
      sessionId: claudeId,
      display: 'Claude fallback title',
      project: '/repo/claude',
      timestamp: '2026-06-28T10:30:00.000Z',
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(claudeProjectDir, `${claudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: claudeId,
      cwd: '/repo/claude/packages/api',
      timestamp: '2026-06-28T10:30:00.000Z',
      entrypoint: 'cli',
      model: 'claude-fable-5',
      effort: 'high',
      schedule: {
        id: 'claude-followup',
        kind: 'heartbeat',
        name: 'Claude followup',
        status: 'ACTIVE',
        rrule: 'FREQ=HOURLY;INTERVAL=2',
      },
      message: { role: 'user', content: 'redacted' },
    }),
    JSON.stringify({
      type: 'ai-title',
      sessionId: claudeId,
      timestamp: '2026-06-28T10:30:01.000Z',
      aiTitle: 'Claude title',
    }),
    JSON.stringify({
      type: 'assistant',
      sessionId: claudeId,
      cwd: '/repo/claude/packages/api',
      timestamp: '2026-06-28T10:30:02.000Z',
      message: { role: 'assistant', content: [] },
    }),
  ].join('\n'));
  const claudeSubagentDir = path.join(claudeProjectDir, claudeId, 'subagents');
  fs.mkdirSync(claudeSubagentDir, { recursive: true });
  fs.writeFileSync(path.join(claudeSubagentDir, 'agent-aExplore.jsonl'), [
    JSON.stringify({
      type: 'user',
      sessionId: claudeId,
      cwd: '/repo/claude/packages/api',
      timestamp: '2026-06-28T10:45:30.000Z',
      entrypoint: 'cli',
      message: { role: 'user', content: 'Child-agent prompt that must not become another History row' },
    }),
  ].join('\n'));
  const duplicateClaudeSessionPath = path.join(claudeDuplicateProjectDir, `${claudeId}.jsonl`);
  fs.writeFileSync(duplicateClaudeSessionPath, [
    JSON.stringify({
      type: 'user',
      sessionId: claudeId,
      cwd: '/repo/claude/packages/api',
      timestamp: '2026-06-28T10:44:00.000Z',
      entrypoint: 'cli',
      message: { role: 'user', content: 'Copied root transcript with the same resume id' },
    }),
  ].join('\n'));
  fs.utimesSync(duplicateClaudeSessionPath, new Date('2026-06-28T10:44:00.000Z'), new Date('2026-06-28T10:44:00.000Z'));
  fs.writeFileSync(path.join(claudeTempProjectDir, `${tempClaudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: tempClaudeId,
      cwd: '/private/tmp/claude-test',
      timestamp: '2026-06-28T10:45:00.000Z',
      entrypoint: 'cli',
      message: { role: 'user', content: 'redacted' },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(claudeProjectDir, `${tempPromptClaudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: tempPromptClaudeId,
      cwd: '/repo/claude',
      timestamp: '2026-06-28T10:46:00.000Z',
      entrypoint: 'cli',
      message: { role: 'user', content: 'redacted' },
    }),
    JSON.stringify({
      type: 'ai-title',
      sessionId: tempPromptClaudeId,
      timestamp: '2026-06-28T10:46:01.000Z',
      aiTitle: 'Evaluate workspace /tmp/sql-insight-lite-eval3/workspace',
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(claudeProjectDir, `${defaultClaudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: defaultClaudeId,
      cwd: '/repo/claude',
      timestamp: '2026-06-28T10:47:00.000Z',
      entrypoint: 'cli',
      message: { role: 'user', content: 'redacted' },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(claudeWorktreeProjectDir, `${worktreeClaudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: worktreeClaudeId,
      cwd: '/Users/example/.codex/worktrees/sql-insight-volume-trace/mc_skills/prod_agent/sql/sql-insight',
      timestamp: '2026-06-28T10:48:00.000Z',
      entrypoint: 'cli',
      message: { role: 'user', content: 'redacted' },
    }),
    JSON.stringify({
      type: 'ai-title',
      sessionId: worktreeClaudeId,
      timestamp: '2026-06-28T10:48:01.000Z',
      aiTitle: 'Review worktree task',
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(qoderProjectDir, `${qoderId}.jsonl`), [
    JSON.stringify({
      type: 'runtime-config',
      sessionId: qoderId,
      timestamp: 1782642600000,
      model: 'auto',
      reasoningEffort: 'high',
      version: '1.0.40',
    }),
    JSON.stringify({
      type: 'user',
      sessionId: qoderId,
      cwd: '/repo/qoder/packages/api',
      timestamp: '2026-06-28T10:50:00.000Z',
      entrypoint: 'cli',
      message: 'Inspect qoder history',
    }),
    JSON.stringify({
      type: 'ai-title',
      sessionId: qoderId,
      timestamp: '2026-06-28T10:50:01.000Z',
      aiTitle: 'Qoder title',
    }),
    JSON.stringify({
      type: 'last-prompt',
      sessionId: qoderId,
      timestamp: '2026-06-28T10:50:02.000Z',
      lastPrompt: 'Inspect qoder history again',
    }),
  ].join('\n'));
  const duplicateQoderSessionPath = path.join(qoderDuplicateProjectDir, `${qoderId}.jsonl`);
  fs.writeFileSync(duplicateQoderSessionPath, [
    JSON.stringify({
      type: 'user',
      sessionId: qoderId,
      cwd: '/repo/qoder/packages/api',
      timestamp: '2026-06-28T10:49:00.000Z',
      message: 'Copied root transcript with the same resume id',
    }),
  ].join('\n'));
  fs.utimesSync(duplicateQoderSessionPath, new Date('2026-06-28T10:49:00.000Z'), new Date('2026-06-28T10:49:00.000Z'));
  const qoderSubagentDir = path.join(qoderProjectDir, qoderId, 'subagents');
  fs.mkdirSync(qoderSubagentDir, { recursive: true });
  fs.writeFileSync(path.join(qoderSubagentDir, 'agent-aExplore.jsonl'), [
    JSON.stringify({
      type: 'user',
      sessionId: qoderId,
      cwd: '/repo/qoder/packages/api',
      timestamp: '2026-06-28T10:50:03.000Z',
      message: 'Child-agent prompt that must not replace the parent history row',
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(qoderTempProjectDir, `${tempQoderId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: tempQoderId,
      cwd: '/private/tmp/qoder-test',
      timestamp: '2026-06-28T10:51:00.000Z',
      message: 'Temporary qoder task',
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(qwenChatsDir, `${qwenId}.jsonl`), [
    JSON.stringify({
      uuid: 'qwen-user-1',
      parentUuid: null,
      sessionId: qwenId,
      timestamp: '2026-06-28T10:52:00.000Z',
      type: 'user',
      cwd: '/repo/qwen/packages/cli',
      version: '0.21.1',
      message: { role: 'user', parts: [{ text: 'Inspect Qwen Code history' }] },
    }),
    JSON.stringify({
      uuid: 'qwen-assistant-1',
      parentUuid: 'qwen-user-1',
      sessionId: qwenId,
      timestamp: '2026-06-28T10:52:01.000Z',
      type: 'assistant',
      cwd: '/repo/qwen/packages/cli',
      version: '0.21.1',
      model: 'qwen3-coder-plus',
      message: { role: 'model', parts: [{ text: 'Done' }] },
    }),
    JSON.stringify({
      uuid: 'qwen-title-1',
      parentUuid: 'qwen-assistant-1',
      sessionId: qwenId,
      timestamp: '2026-06-28T10:52:02.000Z',
      type: 'system',
      subtype: 'custom_title',
      cwd: '/repo/qwen/packages/cli',
      version: '0.21.1',
      systemPayload: { customTitle: 'Qwen Code title', titleSource: 'manual' },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(qwenArchiveDir, `${archivedQwenId}.jsonl`), [
    JSON.stringify({
      uuid: 'qwen-archived-user',
      parentUuid: null,
      sessionId: archivedQwenId,
      timestamp: '2026-06-28T10:53:00.000Z',
      type: 'user',
      cwd: '/repo/qwen',
      version: '0.21.1',
      message: { role: 'user', parts: [{ text: 'Archived Qwen task' }] },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(qwenChatsDir, `${promptOnlyQwenId}.jsonl`), [
    JSON.stringify({
      uuid: 'qwen-prompt-only-user',
      parentUuid: null,
      sessionId: promptOnlyQwenId,
      timestamp: '2026-06-28T10:51:00.000Z',
      type: 'user',
      cwd: '/repo/qwen/packages/core',
      version: '0.21.1',
      message: { role: 'user', parts: [{ text: 'Prompt-only Qwen title' }] },
    }),
  ].join('\n'));

  fs.writeFileSync(path.join(piHome, 'settings.json'), JSON.stringify({ sessionDir: piSessionsDir }));
  fs.writeFileSync(path.join(piHome, 'sessions', '--ignored-default--', 'ignored.jsonl'), [
    JSON.stringify({
      type: 'session',
      version: 3,
      id: 'pi-ignored-default',
      timestamp: '2026-06-28T09:00:00.000Z',
      cwd: '/repo/pi-ignored',
    }),
    JSON.stringify({
      type: 'message',
      id: 'ignored01',
      parentId: null,
      timestamp: '2026-06-28T09:00:01.000Z',
      message: { role: 'user', content: 'Ignored default Pi session' },
    }),
  ].join('\n'));
  const piSessionPath = path.join(piSessionsDir, `2026-06-28T10-52-00-000Z_${piId}.jsonl`);
  fs.writeFileSync(piSessionPath, [
    JSON.stringify({
      type: 'session',
      version: 3,
      id: piId,
      timestamp: '2026-06-28T10:52:00.000Z',
      cwd: '/repo/pi/packages/agent',
    }),
    JSON.stringify({
      type: 'message',
      id: 'piuser01',
      parentId: null,
      timestamp: '2026-06-28T10:52:01.000Z',
      message: { role: 'user', content: [{ type: 'text', text: 'Inspect Pi history' }] },
    }),
    JSON.stringify({ type: 'custom', data: 'x'.repeat(512 * 1024) }),
    JSON.stringify({
      type: 'message',
      id: 'piassist',
      parentId: 'piuser01',
      timestamp: '2026-06-28T10:52:02.000Z',
      message: { role: 'assistant', model: 'gpt-5.6-sol', content: [] },
    }),
    JSON.stringify({
      type: 'model_change',
      id: 'pimodel1',
      parentId: 'piassist',
      timestamp: '2026-06-28T10:52:02.100Z',
      provider: 'openai',
      modelId: 'abandoned-branch-model',
    }),
    JSON.stringify({
      type: 'thinking_level_change',
      id: 'pithink1',
      parentId: 'pimodel1',
      timestamp: '2026-06-28T10:52:02.200Z',
      thinkingLevel: 'high',
    }),
    JSON.stringify({
      type: 'session',
      version: 3,
      id: 'pi-tail-forgery',
      timestamp: '2026-06-28T10:52:02.300Z',
      cwd: '/repo/pi-forged-tail',
    }),
    JSON.stringify({
      type: 'session_info',
      id: 'piinfo01',
      parentId: 'piassist',
      timestamp: '2026-06-28T10:52:03.000Z',
      name: 'Stale Pi history title',
    }),
    JSON.stringify({
      type: 'session_info',
      id: 'piinfo02',
      parentId: 'piinfo01',
      timestamp: '2026-06-28T10:52:03.100Z',
      name: '',
    }),
  ].join('\n'));
  fs.utimesSync(piSessionPath, new Date('2026-06-28T10:52:04.000Z'), new Date('2026-06-28T10:52:04.000Z'));
  fs.writeFileSync(path.join(piSessionsDir, 'invalid-entry-order.jsonl'), [
    JSON.stringify({
      type: 'message',
      id: 'invalid-user',
      parentId: null,
      timestamp: '2026-06-28T11:00:00.000Z',
      message: { role: 'user', content: 'A message before the header is invalid' },
    }),
    JSON.stringify({
      type: 'session',
      version: 3,
      id: 'pi-invalid-order',
      timestamp: '2026-06-28T11:00:01.000Z',
      cwd: '/repo/pi-invalid',
    }),
  ].join('\n'));

  assert.strictEqual(isTemporaryWorkspace('/private/tmp/claude-test'), true);
  assert.strictEqual(isTemporaryWorkspace('/tmp/codex-test'), true);
  assert.strictEqual(isTemporaryWorkspace('/var/folders/abc/workspace'), true);
  assert.strictEqual(isTemporaryWorkspace('/repo/codex'), false);
  assert.strictEqual(hasTemporaryWorkspaceReference('Evaluate workspace /tmp/sql-insight-lite-eval3/workspace'), true);
  assert.strictEqual(hasTemporaryWorkspaceReference('Normal project title'), false);
  assert.strictEqual(isDefaultClaudeSessionTitle('Claude session'), true);
  assert.strictEqual(isDefaultClaudeSessionTitle('Claude Code task'), false);
  assert.strictEqual(isAgentManagedWorktree('/Users/example/.codex/worktrees/foo/project'), true);
  assert.strictEqual(isAgentManagedWorktree('/Users/example/.claude/worktrees/foo'), true);
  assert.strictEqual(isAgentManagedWorktree('/Users/example/git/project'), false);
  assert.strictEqual(isVisibleAgentSession({ provider: 'claude', title: 'Claude session' }), false);
  assert.strictEqual(isVisibleAgentSession({ provider: 'qoder', title: 'Claude session' }), true);
  assert.strictEqual(isVisibleAgentSession({
    provider: 'claude',
    title: 'Real task',
    workspace: '/Users/example/.claude/worktrees/foo',
  }), false);
  assert.strictEqual(isVisibleAgentSession({
    provider: 'opencode',
    title: 'Real task',
    workspace: '/Users/example/.claude/worktrees/foo',
  }), true);


  const claudeSessions = await listClaudeSessions({ claudeHome, limit: 5 });
  assert.strictEqual(claudeSessions.length, 1);
  assert.strictEqual(claudeSessions[0].provider, 'claude');
  assert.strictEqual(claudeSessions[0].title, 'Claude title');
  assert.strictEqual(claudeSessions[0].workspace, '/repo/claude');
  assert.strictEqual(claudeSessions[0].cwd, '/repo/claude/packages/api');
  assert.strictEqual(claudeSessions[0].model, 'claude-fable-5');
  assert.strictEqual(claudeSessions[0].effort, 'high');
  assert.strictEqual(claudeSessions[0].schedule.id, 'claude-followup');
  assert.strictEqual(claudeSessions[0].schedule.label, 'Every 2 hours');

  const qoderSessions = await listQoderSessions({ qoderHome, limit: 5 });
  assert.strictEqual(qoderSessions.length, 1);
  assert.strictEqual(qoderSessions[0].provider, 'qoder');
  assert.strictEqual(qoderSessions[0].providerName, 'Qoder');
  assert.strictEqual(qoderSessions[0].title, 'Qoder title');
  assert.strictEqual(qoderSessions[0].workspace, '/repo/qoder/packages/api');
  assert.strictEqual(qoderSessions[0].model, 'auto');
  assert.strictEqual(qoderSessions[0].effort, 'high');
  assert.strictEqual(qoderSessions[0].cliVersion, '1.0.40');

  const qwenSessions = await listQwenSessions({ qwenHome, limit: 5 });
  assert.strictEqual(qwenSessions.length, 2);
  const titledQwenSession = qwenSessions.find(session => session.id === qwenId);
  assert.strictEqual(titledQwenSession.provider, 'qwen');
  assert.strictEqual(titledQwenSession.providerName, 'Qwen Code');
  assert.strictEqual(titledQwenSession.title, 'Qwen Code title');
  assert.strictEqual(titledQwenSession.workspace, '/repo/qwen/packages/cli');
  assert.strictEqual(titledQwenSession.model, 'qwen3-coder-plus');
  assert.strictEqual(titledQwenSession.cliVersion, '0.21.1');
  assert.deepStrictEqual(titledQwenSession.capabilities, ['resume']);
  assert.strictEqual(
    qwenSessions.find(session => session.id === promptOnlyQwenId).title,
    'Prompt-only Qwen title',
  );

  const originalOpen = fsp.open;
  const piReadLengths: number[] = [];
  fsp.open = (async (...args: Parameters<typeof fsp.open>) => {
    const handle = await originalOpen(...args);
    if (path.resolve(String(args[0])) !== path.resolve(piSessionPath)) return handle;
    const originalRead = handle.read.bind(handle);
    (handle as unknown as { read: (...readArgs: unknown[]) => Promise<unknown> }).read = async (...readArgs: unknown[]) => {
      if (typeof readArgs[2] === 'number') piReadLengths.push(readArgs[2]);
      return Reflect.apply(originalRead, handle, readArgs);
    };
    return handle;
  }) as typeof fsp.open;
  let piSessions;
  try {
    piSessions = await listPiSessions({ piHome, limit: 5 });
  } finally {
    fsp.open = originalOpen;
  }
  assert.strictEqual(piSessions.length, 1);
  assert.strictEqual(piSessions[0].provider, 'pi');
  assert.strictEqual(piSessions[0].providerName, 'Pi');
  assert.strictEqual(piSessions[0].id, piId);
  assert.strictEqual(piSessions[0].title, 'Inspect Pi history');
  assert.strictEqual(piSessions[0].workspace, '/repo/pi/packages/agent');
  assert.strictEqual(piSessions[0].model, undefined);
  assert.strictEqual(piSessions[0].effort, undefined);
  assert.strictEqual(piSessions[0].updatedAt, '2026-06-28T10:52:04.000Z');
  assert.deepStrictEqual(piSessions[0].capabilities, ['resume', 'fork']);
  assert(piReadLengths.length >= 2);
  assert(piReadLengths.every(length => length <= 256 * 1024), 'Pi History must bound every transcript read');

  fs.writeFileSync(path.join(piHome, 'settings.json'), JSON.stringify({ sessionDir: './relative-sessions' }));
  assert.deepStrictEqual(
    await listPiSessions({ piHome, limit: 5 }),
    [],
    'Relative Pi sessionDir values are workspace-relative and must not be guessed from the provider Home',
  );
  fs.writeFileSync(path.join(piHome, 'settings.json'), JSON.stringify({ sessionDir: piSessionsDir }));

  const agyTranscriptDir = path.join(agyHome, 'brain', agyId, '.system_generated', 'logs');
  fs.mkdirSync(agyTranscriptDir, { recursive: true });
  fs.writeFileSync(path.join(agyTranscriptDir, 'transcript.jsonl'), [
    JSON.stringify({
      step_index: 1,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: '2026-06-28T10:55:00.000Z',
      content: '<USER_REQUEST>\nInspect Antigravity history\n</USER_REQUEST>',
    }),
    JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-06-28T10:55:04.000Z',
      content: 'Inspected Antigravity history.',
      tool_calls: [{ id: 'tc-1', name: 'run_command', args: { Cwd: '/repo/agy', CommandLine: 'pwd' } }],
    }),
  ].join('\n') + '\n');
  const agySessions = await listAgySessions({ agyHome, limit: 5 });
  assert.strictEqual(agySessions.length, 1);
  assert.strictEqual(agySessions[0].provider, 'agy');
  assert.strictEqual(agySessions[0].providerName, 'Antigravity');
  assert.strictEqual(agySessions[0].id, agyId);
  assert.strictEqual(agySessions[0].title, 'Inspect Antigravity history');
  assert.strictEqual(agySessions[0].cwd, '/repo/agy');
  assert.deepStrictEqual(agySessions[0].capabilities, ['resume']);

  const dshSessionDir = path.join(dshHome, 'sessions', '--repo-dsh--', dshId);
  fs.mkdirSync(dshSessionDir, { recursive: true });
  fs.writeFileSync(path.join(dshSessionDir, 'session.v4.jsonl'), [
    JSON.stringify({ type: 'session', version: 4, id: dshId, cwd: '/repo/dsh', createdAt: 1782642500000 }),
    JSON.stringify({ type: 'user/message', id: 'u1', time: 1782642501000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Inspect DeepSeek Harness history' }] } }),
    JSON.stringify({ type: 'session/title', id: 't1', time: 1782642502000, data: { title: 'DeepSeek Harness history' } }),
  ].join('\n') + '\n');
  const dshSubagentDir = path.join(dshHome, 'sessions', '--repo-dsh--', 'dsh-subagent-1');
  fs.mkdirSync(dshSubagentDir, { recursive: true });
  fs.writeFileSync(path.join(dshSubagentDir, 'session.v4.jsonl'), JSON.stringify({
    type: 'session', version: 4, id: 'dsh-subagent-1', cwd: '/repo/dsh', origin: 'subagent', createdAt: 1782642503000,
  }) + '\n');
  const dshSessions = await listDshSessions({ dshHome, limit: 5 });
  assert.strictEqual(dshSessions.length, 1);
  assert.strictEqual(dshSessions[0].provider, 'dsh');
  assert.strictEqual(dshSessions[0].providerName, 'DeepSeek Harness');
  assert.strictEqual(dshSessions[0].id, dshId);
  assert.strictEqual(dshSessions[0].title, 'DeepSeek Harness history');
  assert.strictEqual(dshSessions[0].cwd, '/repo/dsh');
  assert.deepStrictEqual(dshSessions[0].capabilities, ['resume']);

  const copilotSessionDir = path.join(copilotHome, 'session-state', copilotId);
  fs.mkdirSync(copilotSessionDir, { recursive: true });
  fs.writeFileSync(path.join(copilotSessionDir, 'workspace.yaml'), [
    `id: ${copilotId}`,
    'cwd: /repo/copilot',
    'name: GitHub Copilot history',
    'created_at: 2026-06-28T10:15:00.000Z',
    'updated_at: 2026-06-28T10:16:00.000Z',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(copilotSessionDir, 'events.jsonl'), [
    JSON.stringify({ type: 'session.start', id: 'e1', timestamp: '2026-06-28T10:15:00.000Z', data: { sessionId: copilotId, copilotVersion: '1.0.129', context: { cwd: '/repo/copilot' } } }),
    JSON.stringify({ type: 'user.message', id: 'e2', timestamp: '2026-06-28T10:15:05.000Z', data: { content: 'Inspect GitHub Copilot history' } }),
    JSON.stringify({ type: 'assistant.message', id: 'e3', timestamp: '2026-06-28T10:16:00.000Z', data: { model: 'gpt-4.1', content: 'Looks clean' } }),
  ].join('\n') + '\n');
  const copilotSessions = await listCopilotSessions({ copilotHome, limit: 5 });
  assert.strictEqual(copilotSessions.length, 1);
  assert.strictEqual(copilotSessions[0].provider, 'copilot');
  assert.strictEqual(copilotSessions[0].providerName, 'GitHub Copilot');
  assert.strictEqual(copilotSessions[0].id, copilotId);
  assert.strictEqual(copilotSessions[0].title, 'GitHub Copilot history');
  assert.strictEqual(copilotSessions[0].cwd, '/repo/copilot');
  assert.strictEqual(copilotSessions[0].model, 'gpt-4.1');
  assert.deepStrictEqual(copilotSessions[0].capabilities, ['resume']);

  const openCodeSessions = await listOpenCodeSessions({ limit: 5, runOpenCodeSessionList });
  assert.strictEqual(openCodeSessions.length, 1);
  assert.strictEqual(openCodeSessions[0].provider, 'opencode');
  assert.strictEqual(openCodeSessions[0].providerName, 'OpenCode');
  assert.strictEqual(openCodeSessions[0].id, openCodeId);
  assert.strictEqual(openCodeSessions[0].title, 'OpenCode title');
  assert.strictEqual(openCodeSessions[0].cwd, '/repo/opencode');
  assert.strictEqual(openCodeSessions[0].source, 'opencode');

  const openCodeCallsBeforeUnifiedList = openCodeListCalls;
  const sessions = await listAgentSessions({
    claudeHome,
    piHome,
    qoderHome,
    qwenHome,
    agyHome,
    dshHome,
    copilotHome,
    limit: 20,
    providerLimit: 20,
    runOpenCodeSessionList,
    providerSessionBindings: [{
      provider: 'opencode',
      providerHomeId: 'work',
      providerHomePath: path.join(root, 'opencode-work'),
      providerSessionId: openCodeId,
    }],
    providerHomes: {
      codex: [
        { id: 'default', path: codexHome },
        { id: 'zwz', path: codexAltHome },
      ],
      claude: [{ id: 'default', path: claudeHome }],
      pi: [{ id: 'default', path: piHome }],
      qoder: [{ id: 'default', path: qoderHome }],
      qwen: [{ id: 'default', path: qwenHome }],
      agy: [{ id: 'default', path: agyHome }],
      dsh: [{ id: 'default', path: dshHome }],
      copilot: [{ id: 'default', path: copilotHome }],
      opencode: [
        { id: 'default', path: path.join(root, 'opencode') },
        { id: 'work', path: path.join(root, 'opencode-work') },
      ],
    },
  });
  assert(sessions.length >= 4);
  assert.strictEqual(sessions.some(session => session.id === tempCodexId), false);
  assert.strictEqual(sessions.some(session => session.id === tempIndexCodexId), false);
  assert.strictEqual(sessions.some(session => session.id === tempClaudeId), false);
  assert.strictEqual(sessions.some(session => session.id === tempPromptClaudeId), false);
  assert.strictEqual(sessions.some(session => session.id === defaultClaudeId), false);
  assert.strictEqual(sessions.some(session => session.id === worktreeClaudeId), false);
  assert.strictEqual(sessions.some(session => session.id === tempQoderId), false);
  assert.strictEqual(sessions.some(session => session.id === tempOpenCodeId), false);
  assert.strictEqual(openCodeListCalls, openCodeCallsBeforeUnifiedList + 1, 'OpenCode session history is global and should not be duplicated across config homes');
  assert.deepStrictEqual(new Set(sessions.map(session => session.provider)), new Set(['codex', 'claude', 'opencode', 'pi', 'qoder', 'qwen', 'agy', 'dsh', 'copilot']));
  assert.strictEqual(sessions.find(session => session.id === codexId).providerHomeId, 'default');
  assert.strictEqual(sessions.find(session => session.id === altCodexId).providerHomeId, 'zwz');
  assert.strictEqual(sessions.find(session => session.id === codexId).title, 'Codex title');
  assert.strictEqual(sessions.find(session => session.id === codexId).cliVersion, '0.142.3');
  assert.deepStrictEqual(sessions.find(session => session.id === codexId).capabilities, ['resume', 'fork']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'qoder').capabilities, ['resume', 'fork']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'qwen').capabilities, ['resume']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'agy').capabilities, ['resume']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'dsh').capabilities, ['resume']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'copilot').capabilities, ['resume']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'pi').capabilities, ['resume', 'fork']);
  assert.deepStrictEqual(sessions.find(session => session.provider === 'opencode').capabilities, ['resume', 'fork']);
  assert.strictEqual(sessions.find(session => session.provider === 'opencode').providerHomeId, 'work');
  assert.strictEqual(
    sessions.find(session => session.provider === 'opencode').providerHomePath,
    path.join(root, 'opencode-work'),
  );

  const foundClaude = await findAgentSession('claude', claudeId, { claudeHome, limit: 10, providerHomes: { claude: [{ id: 'default', path: claudeHome }] } });
  const foundPi = await findAgentSession('pi', piId, { piHome, limit: 10, providerHomes: { pi: [{ id: 'default', path: piHome }] } });
  const foundAgy = await findAgentSession('agy', agyId, { agyHome, limit: 10, providerHomes: { agy: [{ id: 'default', path: agyHome }] } });
  const foundDsh = await findAgentSession('dsh', dshId, { dshHome, limit: 10, providerHomes: { dsh: [{ id: 'default', path: dshHome }] } });
  const foundCopilot = await findAgentSession('copilot', copilotId, { copilotHome, limit: 10, providerHomes: { copilot: [{ id: 'default', path: copilotHome }] } });
  const foundAltCodex = await findAgentSession('codex', altCodexId, { limit: 10, providerHomeId: 'zwz', providerHomes: { codex: [{ id: 'default', path: codexHome }, { id: 'zwz', path: codexAltHome }] } });
  const foundOpenCode = await findAgentSession('opencode', openCodeId, {
    limit: 10,
    providerHomeId: 'work',
    runOpenCodeSessionList,
    providerHomes: { opencode: [{ id: 'default', path: path.join(root, 'opencode') }] },
    providerSessionBindings: [{
      provider: 'opencode',
      providerHomeId: 'work',
      providerHomePath: path.join(root, 'opencode-work'),
      providerSessionId: openCodeId,
    }],
  });
  assert.strictEqual(foundAltCodex.providerHomeId, 'zwz');
  const invalidOtherHome = path.join(root, 'unrelated-home-is-not-a-directory');
  fs.writeFileSync(invalidOtherHome, 'must not be scanned');
  const exactHomeOptions = { limit: 1, providerLimit: 1, scanLimit: 1, providerHomeId: 'zwz',
    providerHomes: { codex: [{ id: 'default', path: invalidOtherHome }, { id: 'zwz', path: codexAltHome }] } };
  assert.strictEqual((await findAgentSession('codex', altCodexId, exactHomeOptions))?.id, altCodexId,
    'exact lookup must not read another Home');
  assert.strictEqual(await findAgentSession('codex', altCodexId, { ...exactHomeOptions, providerHomeId: 'unknown' }), null,
    'an unknown Home must not fall back to default');
  assert.strictEqual(foundClaude.id, claudeId);
  assert.strictEqual(foundPi.id, piId);
  assert.strictEqual(foundAgy.id, agyId);
  assert.strictEqual(foundDsh.id, dshId);
  assert.strictEqual(foundCopilot.id, copilotId);
  assert.strictEqual(foundOpenCode.id, openCodeId);
  assert.strictEqual(foundOpenCode.providerHomeId, 'work');
  assert.strictEqual(buildAgentSessionResumeCommand('codex', codexId), `codex resume ${codexId}`);
  assert.strictEqual(
    buildAgentSessionResumeCommand('codex', codexId, { cwd: '/repo/codex with space' }),
    `codex resume -C '/repo/codex with space' ${codexId}`
  );
  assert.strictEqual(
    buildAgentSessionResumeCommand('codex', codexId, { modelProvider: 'current-provider', cwd: '/repo/codex with space' }),
    `codex resume -c 'model_provider="current-provider"' -C '/repo/codex with space' ${codexId}`
  );
  assert.strictEqual(buildAgentSessionResumeCommand('codex', codexId, { fork: true }), `codex fork ${codexId}`);
  assert.strictEqual(
    buildAgentSessionResumeCommand('codex', codexId, { fork: true, cwd: '/repo/codex with space' }),
    `codex fork -C '/repo/codex with space' ${codexId}`
  );
  assert.strictEqual(buildAgentSessionResumeCommand('claude', claudeId), `claude --resume ${claudeId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('claude', claudeId, { fork: true }), `claude --resume ${claudeId} --fork-session`);
  assert.strictEqual(buildAgentSessionResumeCommand('qoder', qoderId), `qodercli --resume ${qoderId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('qoder', qoderId, { fork: true }), `qodercli --resume ${qoderId} --fork-session`);
  assert.strictEqual(buildAgentSessionResumeCommand('qwen', qwenId), `qwen --resume ${qwenId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('qwen', qwenId, { fork: true }), '');
  assert.strictEqual(buildAgentSessionResumeCommand('agy', agyId), `agy --conversation ${agyId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('agy', agyId, { fork: true }), '');
  assert.strictEqual(buildAgentSessionResumeCommand('dsh', dshId), `dsh --resume ${dshId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('dsh', dshId, { fork: true }), '');
  assert.strictEqual(buildAgentSessionResumeCommand('copilot', copilotId), `copilot --resume ${copilotId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('copilot', copilotId, { fork: true }), '');
  assert.strictEqual(buildAgentSessionResumeCommand('opencode', openCodeId), `opencode --session ${openCodeId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('opencode', openCodeId, { fork: true }), `opencode --session ${openCodeId} --fork`);
  assert.strictEqual(buildAgentSessionResumeCommand('pi', piId), `pi --session ${piId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('pi', piId, { fork: true }), `pi --fork ${piId}`);
  assert.strictEqual(buildAgentSessionResumeCommand('pi', 'invalid:id'), '');
  assert.strictEqual(buildAgentSessionResumeCommand('codex', 'tmp_uuid_11111111-2222-4333-8444-555555555555'), '');
  assert.strictEqual(buildAgentSessionResumeCommand('unknown', claudeId), '');

  const missingConfigHome = path.join(root, 'missing-codex-config');
  assert.strictEqual(resolveCodexResumeModelProvider(missingConfigHome), 'openai');
  const configuredCodexHome = path.join(root, 'configured-codex-home');
  fs.mkdirSync(configuredCodexHome, { recursive: true });
  fs.writeFileSync(path.join(configuredCodexHome, 'config.toml'), [
    'profile = "work"',
    'model_provider = "top-level"',
    '',
    '[profiles.work]',
    'model_provider = "profile-provider"',
    '',
    '[model_providers.profile-provider]',
    'name = "Profile provider"',
    '',
  ].join('\n'));
  assert.strictEqual(resolveCodexResumeModelProvider(configuredCodexHome), 'profile-provider');
  assert.strictEqual(
    buildAgentSessionResumeCommand('codex', codexId, {
      providerHomePath: configuredCodexHome,
      cwd: '/repo/codex with space',
    }),
    `codex resume -c 'model_provider="profile-provider"' -C '/repo/codex with space' ${codexId}`
  );

  // Home configuration owns the provider on Chat/Terminal replacement. TOML
  // quoted keys and quoted profile table segments have the same identity as bare keys.
  for (const key of ['model_provider', '"model_provider"', "'model_provider'", '"model\\u005fprovider"', '"model\\U0000005fprovider"']) {
    fs.writeFileSync(path.join(configuredCodexHome, 'config.toml'), `"unrelated\\U0001F600" = "kept"\n${key} = "custom\\U0000002dprovider" # configured Home\n`);
    assert.strictEqual(resolveCodexResumeModelProvider(configuredCodexHome), 'custom-provider');
    for (const fork of [false, true]) {
      assert.strictEqual(buildAgentSessionResumeCommand('codex', codexId, {
        providerHomePath: configuredCodexHome, fork,
      }), `codex ${fork ? 'fork' : 'resume'} -c 'model_provider="custom-provider"' ${codexId}`,
      'quoted configuration must preserve the provider and exact Provider Session');
    }
  }
  for (const section of ['profiles.work', '"profiles"."work"', "'profiles' . 'work'", '"profiles" . "work"']) {
    fs.writeFileSync(path.join(configuredCodexHome, 'config.toml'), [
      '"profile" = "work"',
      "'model_provider' = 'top-level'",
      `[${section}]`,
      '"model_provider" = "profile-provider" # active profile wins',
      '[profiles.other]',
      'model_provider = "other-provider"',
    ].join('\n'));
    assert.strictEqual(resolveCodexResumeModelProvider(configuredCodexHome), 'profile-provider');
    assert.strictEqual(buildAgentSessionResumeCommand('codex', codexId, {
      providerHomePath: configuredCodexHome,
    }), `codex resume -c 'model_provider="profile-provider"' ${codexId}`);
  }
  fs.writeFileSync(path.join(configuredCodexHome, 'config.toml'), [
    'profile = "work]\\U0001F600"',
    '["profiles" . "work]\\U0001F600"] # quoted profile',
    'model_provider = "profile-provider"',
  ].join('\n'));
  assert.strictEqual(resolveCodexResumeModelProvider(configuredCodexHome), 'profile-provider');
  for (const invalid of ['"model_provider" = "unterminated', 'model_provider = false', 'model_provider = ""']) {
    fs.writeFileSync(path.join(configuredCodexHome, 'config.toml'), invalid);
    assert.throws(() => buildAgentSessionResumeCommand('codex', codexId, {
      providerHomePath: configuredCodexHome,
    }), /Cannot read Codex model_provider/,
    'invalid selected provider configuration must fail before launching a different provider');
  }
  fs.unlinkSync(path.join(configuredCodexHome, 'config.toml'));
  fs.mkdirSync(path.join(configuredCodexHome, 'config.toml'));
  assert.throws(() => resolveCodexResumeModelProvider(configuredCodexHome), /Cannot read Codex Home configuration/);
  fs.rmdirSync(path.join(configuredCodexHome, 'config.toml'));

  const pagedSessions = [
    { provider: 'codex', providerHomeId: 'default', id: 'page-3', updatedAt: '2026-06-28T12:03:00.000Z' },
    { provider: 'qoder', providerHomeId: 'default', id: 'page-2', updatedAt: '2026-06-28T12:02:00.000Z' },
    { provider: 'opencode', providerHomeId: 'default', id: 'page-1', updatedAt: '2026-06-28T12:01:00.000Z' },
  ];
  const firstPage = paginateAgentSessions(pagedSessions, { limit: 2 });
  assert.deepStrictEqual(firstPage.sessions.map(session => session.id), ['page-3', 'page-2']);
  assert.strictEqual(firstPage.hasMore, true);
  assert(firstPage.nextCursor);
  const secondPage = paginateAgentSessions(pagedSessions, { limit: 2, cursor: firstPage.nextCursor });
  assert.deepStrictEqual(secondPage.sessions.map(session => session.id), ['page-1']);
  assert.strictEqual(secondPage.hasMore, false);
  assert.strictEqual(secondPage.nextCursor, '');
  const insertedBeforeCursor = paginateAgentSessions([
    { provider: 'claude', providerHomeId: 'default', id: 'page-4', updatedAt: '2026-06-28T12:04:00.000Z' },
    ...pagedSessions,
  ], { limit: 2, cursor: firstPage.nextCursor });
  assert.deepStrictEqual(insertedBeforeCursor.sessions.map(session => session.id), ['page-1']);
  const duplicateIdentitySessions = [
    { provider: 'claude', providerHomeId: 'default', id: 'shared-page-id', updatedAt: '2026-06-28T12:04:00.000Z' },
    { provider: 'claude', providerHomeId: 'default', id: 'shared-page-id', updatedAt: '2026-06-28T12:03:00.000Z' },
    { provider: 'codex', providerHomeId: 'default', id: 'after-shared-id', updatedAt: '2026-06-28T12:02:00.000Z' },
  ];
  const duplicateIdentityFirstPage = paginateAgentSessions(duplicateIdentitySessions, { limit: 2 });
  const duplicateIdentitySecondPage = paginateAgentSessions(duplicateIdentitySessions, {
    limit: 2,
    cursor: duplicateIdentityFirstPage.nextCursor,
  });
  assert.deepStrictEqual(
    duplicateIdentitySecondPage.sessions.map(session => session.id),
    ['after-shared-id'],
    'Pagination must advance from the exact cursor revision even if malformed input repeats a resume id'
  );
  assert.strictEqual(paginateAgentSessions(pagedSessions, { cursor: 'not-a-cursor' }).invalidCursor, true);

  const searchableSessions = [
    ...Array.from({ length: 60 }, (_, index) => ({
      provider: 'codex',
      id: `recent-${index}`,
      title: `Recent session ${index}`,
      cwd: '/repo/recent',
    })),
    {
      provider: 'codex',
      id: 'older-alter-session',
      title: '检查SQLTask Alter clustered支持',
      cwd: '/repo/odps_src',
      model: 'hidden-model-name',
      source: 'hidden-source-name',
    },
  ];
  const titleSearch = searchAgentSessions(searchableSessions, 'aLtEr', { limit: 20 });
  assert.deepStrictEqual(titleSearch.sessions.map(session => session.id), ['older-alter-session']);
  assert.strictEqual(titleSearch.total, 1);
  assert.strictEqual(titleSearch.query, 'alter');
  assert.strictEqual(titleSearch.scope, 'id-title-project');
  assert.deepStrictEqual(
    searchAgentSessions(searchableSessions, 'ODPS_SRC', { limit: 20 }).sessions.map(session => session.id),
    ['older-alter-session']
  );
  assert.deepStrictEqual(
    searchAgentSessions(searchableSessions, 'compiler core', {
      limit: 20,
      projectNames: { '/repo/odps_src': 'Compiler Core' },
    }).sessions.map(session => session.id),
    ['older-alter-session']
  );
  assert.deepStrictEqual(searchAgentSessions(searchableSessions, 'hidden-model-name', { limit: 20 }).sessions, []);
  assert.deepStrictEqual(searchAgentSessions(searchableSessions, 'hidden-source-name', { limit: 20 }).sessions, []);
  assert.deepStrictEqual(
    searchAgentSessions(searchableSessions, 'older-alter-session', { limit: 20 }).sessions.map(session => session.id),
    ['older-alter-session']
  );
  assert.deepStrictEqual(searchAgentSessions(searchableSessions, '  ').sessions, []);
  assert.strictEqual(searchAgentSessions(searchableSessions, '  ').scope, 'id-title-project');

  const productionShapeRoot = path.join(root, 'claude-production-shape');
  const productionShapeProject = path.join(productionShapeRoot, 'projects', '-repo-production-shape');
  const productionShapeSessionCount = 135;
  const productionShapeChildCount = 20;
  fs.mkdirSync(productionShapeProject, { recursive: true });
  for (let sessionIndex = 0; sessionIndex < productionShapeSessionCount; sessionIndex += 1) {
    const suffix = String(sessionIndex + 1).padStart(12, '0');
    const sessionId = `33333333-4444-4555-8666-${suffix}`;
    fs.writeFileSync(path.join(productionShapeProject, `${sessionId}.jsonl`), [
      JSON.stringify({
        type: 'user',
        sessionId,
        cwd: '/repo/production-shape',
        timestamp: `2026-06-28T11:${String(sessionIndex % 60).padStart(2, '0')}:00.000Z`,
        message: { role: 'user', content: 'Production-shaped root session' },
      }),
      JSON.stringify({
        type: 'ai-title',
        sessionId,
        timestamp: `2026-06-28T11:${String(sessionIndex % 60).padStart(2, '0')}:01.000Z`,
        aiTitle: `Production-shaped session ${sessionIndex + 1}`,
      }),
    ].join('\n'));
    const subagentsDir = path.join(productionShapeProject, sessionId, 'subagents');
    fs.mkdirSync(subagentsDir, { recursive: true });
    for (let childIndex = 0; childIndex < productionShapeChildCount; childIndex += 1) {
      fs.writeFileSync(
        path.join(subagentsDir, `agent-${String(childIndex).padStart(2, '0')}.jsonl`),
        JSON.stringify({
          type: 'user',
          sessionId,
          cwd: '/repo/production-shape',
          timestamp: '2026-06-28T11:59:00.000Z',
          message: { role: 'user', content: 'Nested child transcript' },
        })
      );
    }
  }

  const originalReaddir = fsp.readdir;
  let productionShapeDirectoryReads = 0;
  fsp.readdir = async (...args) => {
    productionShapeDirectoryReads += 1;
    return originalReaddir(...args);
  };
  const productionShapeStartedAt = process.hrtime.bigint();
  let productionShapeSessions;
  try {
    productionShapeSessions = await listClaudeSessions({
      claudeHome: productionShapeRoot,
      limit: productionShapeSessionCount,
      scanLimit: 5000,
    });
  } finally {
    fsp.readdir = originalReaddir;
  }
  const productionShapeElapsedMs = Number(process.hrtime.bigint() - productionShapeStartedAt) / 1_000_000;
  assert.strictEqual(productionShapeSessions.length, productionShapeSessionCount);
  assert.strictEqual(
    productionShapeDirectoryReads,
    2,
    'History discovery should read only the projects root and direct project directory, never 135 child-session trees'
  );
  console.log(
    `  production-shaped History: ${productionShapeSessionCount} roots + `
      + `${productionShapeSessionCount * productionShapeChildCount} child transcripts, `
      + `${productionShapeDirectoryReads} directory reads in ${productionShapeElapsedMs.toFixed(1)}ms`
  );

  console.log('✓ Agent session history unifies Codex, Claude, OpenCode, Pi, Qoder, and Qwen Code metadata');
  } finally {
    if (originalPiSessionDir === undefined) delete process.env.PI_CODING_AGENT_SESSION_DIR;
    else process.env.PI_CODING_AGENT_SESSION_DIR = originalPiSessionDir;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
