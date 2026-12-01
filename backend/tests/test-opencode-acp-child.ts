import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AcpRuntime, resolveAcpLaunch } from '../acp-runtime.cts';

async function until<T>(read: () => T | undefined | null | false, label: string): Promise<T> {
  const deadline = Date.now() + 5000;
  do {
    const result = read();
    if (result) return result;
    await delay(10);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

function pendingInteraction(value: unknown) {
  if (value == null) return null;
  assert(typeof value === 'object');
  assert('requestId' in value && typeof value.requestId === 'string');
  assert('sessionId' in value && typeof value.sessionId === 'string');
  assert('origin' in value && typeof value.origin === 'string');
  const message = 'message' in value && typeof value.message === 'string' ? value.message : undefined;
  return { requestId: value.requestId, sessionId: value.sessionId, origin: value.origin, message };
}

async function run(projected: boolean) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'farming-opencode-acp-child-')));
  const workspace = path.join(root, 'worktree');
  const otherWorkspace = path.join(root, 'other-worktree');
  const otherProject = path.join(root, 'other-project');
  for (const directory of [workspace, otherWorkspace, path.join(otherProject, 'worktree')]) fs.mkdirSync(directory, { recursive: true });
  const runtime = new AcpRuntime({
    requestTimeoutMs: 5000,
    resolveLaunch: (provider, options) => {
      const launch = resolveAcpLaunch(provider, options);
      return { ...launch, command: process.execPath,
        args: ['--import', path.resolve('node_modules/tsx/dist/loader.mjs'), path.join(__dirname, 'fixtures/opencode-child-acp.mts'), ...launch.args],
        version: 'opencode-acp-child-fixture' };
    },
  });
  try {
    const prepare = (agentId: string, cwd: string, projectWorkspace: string) => runtime.prepareAgent({ agentId, provider: 'opencode', cwd,
      projectWorkspace, providerHomePath: root, env: { ...process.env,
        FARMING_TEST_PROJECT_CWD: projectWorkspace,
        FARMING_TEST_OPENCODE_PROJECT_CHILD: projected ? '1' : '0' } });
    const parent = await prepare('parent', workspace, root);
    const other = await prepare('other', otherWorkspace, root);
    const inOtherProject = await prepare('other-project', path.join(otherProject, 'worktree'), otherProject);
    assert.notEqual(parent.sessionId, other.sessionId);
    assert(inOtherProject.sessionId.startsWith('other-project-root-1'), 'another Project has its own OpenCode process');
    const read = () => runtime.getSession('parent');
    const turnStatus = () => {
      const turn = read().chatTurn;
      return turn && typeof turn === 'object' && 'status' in turn ? turn.status : undefined;
    };
    const parentQuestion = () => pendingInteraction(read().pendingElicitation);
    const otherQuestion = () => pendingInteraction(runtime.getSession('other').pendingElicitation);
    const childId = `${parent.sessionId}-child`;
    const grandchildId = `${parent.sessionId}-grandchild`;
    const child = () => runtime.getSubagentTranscriptSession('parent', childId);
    const grandchild = () => runtime.getSubagentTranscriptSession('parent', grandchildId);
    const prompt = (agentId: string, text: string) => runtime.submitMessage(agentId, [{ type: 'text', text }], { delivery: 'prompt' });

    const running = prompt('parent', 'Start nested background work');
    void running.catch(() => {});
    const question = await until(parentQuestion, 'parent question');
    await until(() => turnStatus() === 'completed', 'foreground completion before answer');
    assert.equal((await running).stopReason, 'end_turn');
    assert.equal(parentQuestion()?.requestId, question.requestId);
    assert.equal(question.sessionId, projected ? grandchildId : parent.sessionId);
    assert.equal(question.origin, projected ? 'subagent' : 'agent');
    assert.equal(runtime.getSubagentTranscriptSession('other', grandchildId), null);
    assert.deepEqual((await runtime.listSubagents('parent')).children.map(item => item.sessionId), [childId]);
    assert.equal(grandchild()?.canCancel, false);
    assert.equal(grandchild()?.state, projected ? 'waiting-for-input' : 'working');
    assert(!JSON.stringify(read().entries).includes('Deeper: Question'), 'child tool stays in its own transcript');
    if (!projected) {
      assert.equal(read().entries.find(entry => entry.id === 'call_subagent')?._meta?.subagent_session_info?.session_id, childId);
      assert.equal(child()?.entries.find(entry => entry.id === `${childId}:call_subagent`)?._meta?.subagent_session_info?.session_id, grandchildId);
      assert.equal(read().entries.find(entry => entry.id === 'unrelated_call')?._meta?.subagent_session_info, undefined,
        'a tool cannot claim a descendant it did not launch');
    }

    const otherTurn = prompt('other', 'Ask an identically titled question');
    void otherTurn.catch(() => {});
    const distinctQuestion = await until(otherQuestion, 'other root question');
    assert.equal(distinctQuestion.message, question.message);
    assert.notEqual(distinctQuestion.requestId, question.requestId);
    assert.throws(() => runtime.respondElicitation('other', question.requestId, 'accept', { q0: 'unit.log' }), /no longer pending/);
    runtime.respondElicitation('other', distinctQuestion.requestId, 'accept', { q0: 'compile.log' });
    assert.equal((await otherTurn).stopReason, 'end_turn');
    assert.equal(parentQuestion()?.requestId, question.requestId, 'answering in the other checkout must leave this question open');
    assert.equal(read().entries.some(entry => entry.id === distinctQuestion.requestId), false);
    runtime.respondElicitation('parent', question.requestId, 'accept', { q0: 'unit.log' });
    assert.throws(() => runtime.respondElicitation('parent', question.requestId, 'accept', { q0: 'unit.log' }), /no longer pending/);

    const permission = await until(() => pendingInteraction(read().pendingPermission), 'nested child permission after the foreground');
    assert.equal(permission.origin, 'subagent');
    assert.equal(permission.sessionId, grandchildId);
    assert.equal(grandchild()?.state, 'waiting-for-permission');
    runtime.respondPermission('parent', permission.requestId, 'once');
    const late = await until(parentQuestion, 'question after the foreground');
    assert.equal(late.sessionId, parent.sessionId, 'without structured evidence the question retains its wire Session');
    runtime.respondElicitation('parent', late.requestId, 'decline', undefined);
    assert.equal(turnStatus(), 'completed');
    assert.equal(read().entries.find(entry => entry.id === question.requestId)?.status, 'answered');
    assert.equal(read().entries.find(entry => entry.id === late.requestId)?.status, 'skipped');
    if (!projected) {
      await until(() => grandchild()?.state === 'idle' && child()?.state === 'idle', 'background children completion');
      assert.equal(grandchild()?.stopReason, 'cancelled');
      assert(JSON.stringify(grandchild()).includes('Queued unit.log for review'));
      assert(!JSON.stringify(read().entries).includes('Queued unit.log for review'));
    }
  } finally {
    await runtime.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  await run(false);
  await run(true);
  console.log('OpenCode ACP child lifecycle and request routing tests passed');
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
