import assert from 'node:assert/strict';
import path from 'node:path';
import { createInterface } from 'node:readline';

assert.deepEqual(process.argv.slice(2), ['acp']);
assert.equal(process.cwd(), process.env.FARMING_TEST_PROJECT_CWD);
const projected = process.env.FARMING_TEST_OPENCODE_PROJECT_CHILD === '1';
const input = createInterface({ input: process.stdin });
const send = (value: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`);
const answer = (id: number, result: unknown) => send({ id, result });
const notify = (method: string, params: object) => send({ method, params });
const update = (sessionId: string, value: object) => notify('session/update', { sessionId, update: value });
const choices = {
  type: 'object', properties: { q0: { type: 'string', title: 'Checkout report', enum: ['unit.log', 'compile.log'] } }, required: ['q0'],
};
const permissionOptions = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }];
const replies = new Map<string, (result: unknown) => void>();
let sessionCount = 0;

function ask(id: string, method: string, params: object, onReply: (result: unknown) => void) {
  replies.set(id, onReply);
  send({ id, method, params });
}

function runChildren(sessionId: string, promptId: number) {
  const childId = `${sessionId}-child`;
  const grandchildId = `${sessionId}-grandchild`;
  const toolCallId = `${grandchildId}:call_question`;
  const child = { rootSessionId: sessionId, childSessionId: childId, parentSessionId: sessionId, depth: 1, title: 'Research' };
  const grandchild = { rootSessionId: sessionId, childSessionId: grandchildId, parentSessionId: childId, depth: 2, title: 'Deeper' };
  const grandchildMeta = { 'opencode/child-session': { id: grandchildId, parentID: childId, depth: 2, title: 'Deeper' } };
  const childEvent = (lineage: typeof child, event: object) => notify('opencode/session/child_update', { ...lineage, ...event });
  const tool = { sessionUpdate: 'tool_call', toolCallId, kind: 'other', title: 'Deeper: Question', status: 'in_progress' };
  if (projected) {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Child started' },
      _meta: { 'opencode/child-session': { id: childId, parentID: sessionId, depth: 1, title: 'Research' } } });
    update(sessionId, { ...tool, _meta: grandchildMeta });
  } else {
    for (const lineage of [child, grandchild]) {
      childEvent(lineage, { type: 'status', status: 'created' });
      childEvent(lineage, { type: 'status', status: 'running' });
    }
    childEvent(grandchild, { type: 'update', update: { ...tool, _meta: grandchildMeta } });
    const taskCall = { sessionUpdate: 'tool_call', name: 'subagent', kind: 'think', title: 'Delegate', status: 'pending' };
    const taskResult = (toolCallId: string, sessionID: string) => ({ sessionUpdate: 'tool_call_update', toolCallId,
      status: 'completed', rawOutput: { metadata: { sessionID, status: 'running' } } });
    childEvent(child, { type: 'update', update: { ...taskCall, toolCallId: `${childId}:call_subagent` } });
    childEvent(child, { type: 'update', update: taskResult(`${childId}:call_subagent`, grandchildId) });
    update(sessionId, { ...taskCall, toolCallId: 'call_subagent' });
    update(sessionId, taskResult('call_subagent', childId));
    update(sessionId, { ...taskCall, toolCallId: 'unrelated_call' });
    update(sessionId, taskResult('unrelated_call', grandchildId));
    childEvent({ ...grandchild, parentSessionId: sessionId, depth: 1 }, { type: 'status', status: 'completed' });
    childEvent({ ...grandchild, rootSessionId: 'unknown-root' }, { type: 'status', status: 'failed' });
  }
  const form = { mode: 'form', sessionId, message: 'Which report needs review?', requestedSchema: choices };
  ask('form-first', 'elicitation/create', { ...form, ...(projected ? { toolCallId } : {}) }, response => {
    assert.deepEqual(response, { action: 'accept', content: { q0: 'unit.log' } });
    if (!projected) {
      childEvent(grandchild, { type: 'update', update: { sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Queued unit.log for review' } } });
    }
    ask('grandchild-permission', 'session/request_permission', {
      sessionId, toolCall: { ...tool, _meta: grandchildMeta }, options: permissionOptions,
    }, permission => {
      assert.deepEqual(permission, { outcome: { outcome: 'selected', optionId: 'once' } });
      ask('form-late', 'elicitation/create', { ...form, message: 'Include a second report?' }, lateResponse => {
        assert.deepEqual(lateResponse, { action: 'decline' });
        if (!projected) {
          childEvent(grandchild, { type: 'status', status: 'interrupted' });
          childEvent(child, { type: 'status', status: 'completed' });
        }
      });
    });
  });
  update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Parent finished' } });
  answer(promptId, { stopReason: 'end_turn' });
}

for await (const line of input) {
  const { id, method, params, result } = JSON.parse(line);
  switch (method) {
    case 'initialize':
      assert.equal(params.clientCapabilities._meta['opencode/child-session-updates'], true);
      assert.deepEqual(params.clientCapabilities.elicitation.form, {});
      answer(id, { protocolVersion: 1, agentInfo: { name: 'OpenCode', version: 'fixture' }, agentCapabilities: {}, authMethods: [] });
      break;
    case 'session/new': {
      const projectRoot = process.env.FARMING_TEST_PROJECT_CWD || '';
      const allowedCwds = [path.join(projectRoot, 'worktree'), path.join(projectRoot, 'other-worktree')];
      assert(allowedCwds.includes(params.cwd), `Unexpected session/new cwd: ${params.cwd}`);
      const slot = path.basename(params.cwd) === 'worktree' ? 'root' : path.basename(params.cwd);
      answer(id, { sessionId: `${path.basename(process.cwd())}-${slot}-${++sessionCount}` });
      break;
    }
    case 'session/prompt':
      if (params.prompt[0].text === 'Start nested background work') {
        runChildren(params.sessionId, id);
      } else {
        ask('other-form', 'elicitation/create', {
          mode: 'form', sessionId: params.sessionId, message: 'Which report needs review?', requestedSchema: choices,
        }, response => {
          assert.deepEqual(response, { action: 'accept', content: { q0: 'compile.log' } });
          answer(id, { stopReason: 'end_turn' });
        });
      }
      break;
    case 'session/close':
      answer(id, {});
      break;
    case undefined: {
      const handler = replies.get(id);
      assert(handler, `Unexpected ACP response ${id}`);
      replies.delete(id);
      handler(result);
      break;
    }
    default:
      throw new Error(`Unexpected ACP method ${method}`);
  }
}
