import assert from 'assert';
import type { AgentRecord } from '../agent-manager-record-types.js';
import { AgentMainPageSessionIndex } from '../agent-main-page-session-index.cjs';
import { mainPageAgentSessionKey } from '../main-page-session.cjs';

function main() {
  const codexKey = mainPageAgentSessionKey('codex', 'session-1', 'default');
  const claudeKey = mainPageAgentSessionKey('claude', 'session-2', 'default');
  const agyKey = mainPageAgentSessionKey('agy', 'session-3', 'default');
  const forkedAgyKey = mainPageAgentSessionKey('agy', 'session-4', 'default');
  let keys = [codexKey, claudeKey, agyKey, forkedAgyKey];
  const removed: string[][] = [];
  const persisted: AgentRecord[] = [];
  let ownerAssertions = 0;
  let changeNotifications = 0;
  const config = {
    getMainPageSessionKeys: () => [...keys],
    rememberAgentSessionRecord(agent: AgentRecord) {
      keys = [agent.providerSessionKey || '', ...keys.filter(key => key !== agent.providerSessionKey)];
      return 'record-remembered';
    },
    removeMainPageSessionKeys(sessionKeys: string[]) {
      removed.push(sessionKeys);
      keys = keys.filter(key => !sessionKeys.includes(key));
    },
  };
  const index = new AgentMainPageSessionIndex({
    config,
    onChange() {
      changeNotifications += 1;
    },
    persistence: {
      assertRuntimeOwner() {
        ownerAssertions += 1;
      },
      persist(agent) {
        persisted.push(agent);
        return 'record-persisted';
      },
    },
  });

  assert.deepStrictEqual(index.list(), [codexKey, claudeKey, agyKey, forkedAgyKey]);
  const alreadyFirst: AgentRecord = {
    id: 'agent-codex',
    providerHomeId: 'default',
    providerSessionId: 'session-1',
    providerSessionKey: codexKey,
    providerSessionProvider: 'codex',
  };
  index.remember(alreadyFirst);
  assert.strictEqual(ownerAssertions, 1);
  assert.deepStrictEqual(persisted, [alreadyFirst]);
  assert.strictEqual(changeNotifications, 0, 'remembering a session already at index 0 must not fire onChange');

  const remembered: AgentRecord = {
    id: 'agent-claude',
    providerHomeId: 'default',
    providerSessionId: 'session-2',
    providerSessionKey: claudeKey,
    providerSessionProvider: 'claude',
  };
  index.remember(remembered);
  assert.strictEqual(remembered.agentRecordId, 'record-remembered');
  assert.strictEqual(index.list()[0], claudeKey);
  assert.strictEqual(changeNotifications, 1, 'remembering a new head session must fire onChange');

  assert.deepStrictEqual(index.removeAgents([{ id: 'legacy', providerSessionKey: codexKey }]), [codexKey]);
  assert.deepStrictEqual(removed, [[codexKey]]);
  assert.strictEqual(changeNotifications, 2, 'removing a tracked session must fire onChange');
  assert.deepStrictEqual(index.removeAgents([{ id: 'missing', providerSessionKey: codexKey }]), []);
  assert.strictEqual(changeNotifications, 2, 'removing an absent session must not fire onChange');

  assert.deepStrictEqual(
    index.removeAgents([{ id: 'forked-agy', source: 'agy-history-fork:session-4' }]),
    [],
    'a forked resume source must not remove the origin session from the main page',
  );
  assert.strictEqual(changeNotifications, 2);

  // Conflicting identity: authoritative providerSessionKey must win; never remove unrelated source session.
  assert.deepStrictEqual(
    index.removeAgents([{
      id: 'conflicting-identity',
      providerSessionKey: claudeKey,
      source: 'agy-history:session-3',
    }]),
    [claudeKey],
    'when authoritative providerSessionKey is present, conflicting agent.source must not remove another session',
  );
  assert.strictEqual(changeNotifications, 3);
  assert.deepStrictEqual(index.list(), [agyKey, forkedAgyKey]);

  assert.deepStrictEqual(
    index.removeAgents([{ id: 'resumed-agy', source: 'agy-history:session-3' }], { emitChange: false }),
    [agyKey],
    'a non-forked resumed source must remove its session key as fallback when providerSessionKey is absent',
  );
  assert.strictEqual(changeNotifications, 3, 'emitChange: false must suppress the standalone onChange callback');
  assert.deepStrictEqual(index.list(), [forkedAgyKey]);

  // Archived or archiving/deleting agents must never be re-added to main-page membership.
  const persistedBeforeGuard = persisted.length;
  index.remember({
    id: 'archived-agent',
    archived: true,
    providerHomeId: 'default',
    providerSessionId: 'session-1',
    providerSessionKey: codexKey,
    providerSessionProvider: 'codex',
  });
  index.remember({
    id: 'deleting-agent',
    providerHomeId: 'default',
    providerSessionId: 'session-2',
    providerSessionKey: claudeKey,
    providerSessionProvider: 'claude',
    lifecycleJournal: {
      sequence: 1,
      entries: [{
        id: 'op-delete',
        type: 'delete',
        state: 'pending',
        requestKey: 'req-delete',
        request: {},
        result: null,
        error: '',
        startedAt: 1,
        updatedAt: 1,
        finishedAt: null,
      }],
    },
  });
  assert.strictEqual(changeNotifications, 3);
  assert.strictEqual(persisted.length, persistedBeforeGuard);
  assert.deepStrictEqual(index.list(), [forkedAgyKey]);

  let fallbackKeys = [codexKey, claudeKey];
  const fallback = new AgentMainPageSessionIndex({
    config: {
      getSettings: () => ({ mainPageSessionKeys: [...fallbackKeys] }),
      updateSettings(patch) {
        fallbackKeys = patch.mainPageSessionKeys;
      },
    },
    persistence: {
      assertRuntimeOwner() {},
      persist: () => '',
    },
  });
  assert.deepStrictEqual(
    fallback.removeAgents([{ id: 'fallback', providerSessionKey: claudeKey }]),
    [claudeKey],
  );
  assert.deepStrictEqual(fallbackKeys, [codexKey]);

  let readOnlyChangeNotifications = 0;
  const readOnlyIndex = new AgentMainPageSessionIndex({
    config: {},
    onChange() {
      readOnlyChangeNotifications += 1;
    },
    persistence: {
      assertRuntimeOwner() {},
      persist: () => '',
    },
  });
  readOnlyIndex.remember(remembered);
  assert.strictEqual(
    readOnlyChangeNotifications,
    0,
    'remembering against a config without membership storage must not fire onChange',
  );

  console.log('Agent main-page session index tests passed');
}

main();
