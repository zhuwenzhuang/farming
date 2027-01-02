import type { ArchivedParticipant } from './kanban-router.cjs';
import type { AgentManager } from './agent-manager.cjs';
import type { AgentCommunicationCredentials } from './agent-communication-credentials.cjs';
import { AgentDelegationCoordinator, type DelegationAgent, type DeliveryResult } from './agent-delegation.cjs';
import { delegationCommand, sameSession, type DelegationDelivery, type DelegationJob } from './agent-delegation-store.cjs';
import { parseCommand } from './cli-agents.cjs';
import { getProviderAdapter, providerArgsContinueSession, providerForProgram, providerSupportsRuntime } from './provider-adapters.cjs';
import { runtimeBindingOf } from './agent-runtime-binding.cjs';
import type { AcpPeerMessage } from '../shared/acp-peer-message.js';

function message(run: DelegationDelivery) {
  const source: AcpPeerMessage = run.sender ? {
    version: 1, direction: 'incoming', senderAddress: 'agent:' + run.sender.id,
    ...(run.senderName && { senderSessionTitle: run.senderName }),
    senderAgentId: run.sender.id, senderSessionKey: run.sender.sessionKey, senderTaskId: run.requestId,
  } : { version: 1, direction: 'incoming', senderAddress: 'farming:children', senderName: 'Farming', senderTaskId: run.requestId };
  return {
    agentId: run.target.id, sessionKey: run.target.sessionKey, requestId: run.requestId, source, text: run.text,
  };
}

export function attachAgentDelegation(configDir: string, manager: AgentManager, credentials: AgentCommunicationCredentials,
  releaseClaims?: (child: ArchivedParticipant) => Promise<void>) {
  function agent(id: string): DelegationAgent | null {
    const current = manager.agents.get(id);
    if (!current || current.status !== 'running' || current.archived || current.providerSessionTemporary
      || !current.providerSessionKey || !current.persistentSessionId || !manager.acpRuntime.hasBinding(id)) return null;
    const chat = runtimeBindingOf(current, 'acp');
    if (!chat) return null;
    const pendingPermissions = chat.pendingPermissions?.length || (chat.pendingPermission ? 1 : 0);
    const pendingElicitations = chat.pendingElicitations?.length || (chat.pendingElicitation ? 1 : 0);
    const nextWakeAt = typeof chat.nextWakeAt === 'number'
      && Number.isFinite(chat.nextWakeAt) && chat.nextWakeAt > 0
      ? chat.nextWakeAt : undefined;
    return {
      id, sessionKey: current.providerSessionKey, recordId: current.persistentSessionId,
      project: current.projectWorkspace || current.cwd, providerSessionId: current.providerSessionId,
      lastProgressAt: chat.state === 'working' && current.chatTurn?.status !== 'cancelling'
        && pendingPermissions === 0 && pendingElicitations === 0
        && !manager.lifecycleCoordinator.get(id) && !(nextWakeAt && nextWakeAt > Date.now())
        ? manager.acpRuntime.lastProgressAt(id) : undefined,
      runtimeState: chat.state || '',
      backgroundCommands: (current.chatTurn?.backgroundCommands ?? 0) + (chat.detachedCommands ?? 0),
      pendingPermissions,
      pendingElicitations,
      scheduledTasks: chat.scheduledTasks ?? 0,
      ...(nextWakeAt !== undefined ? { nextWakeAt } : {}),
      supportsSteer: chat.supportsSteer === true,
      canSteer: chat.canSteer === true,
      busy: chat.state !== 'idle' || current.chatTurn?.status === 'active' || current.chatTurn?.status === 'cancelling'
        || Boolean(manager.lifecycleCoordinator.get(id)) || manager.agentReviewBlocked(id)
        || manager.inputCoordinator.hasPending(id),
      attention: Boolean(current.pinned || current.followUp || (current.attentionReason === 'manual-unread' && current.unread)),
      through: Number(current.attentionSeq || 0), turnHandle: current.acpFinalizedTurnHandle || '',
    };
  }
  async function launch(job: DelegationJob) {
    const parent = manager.agents.get(job.parent.id);
    if (!parent || !sameSession(job.parent, agent(job.parent.id) || undefined)) throw new Error('Delegating Agent is unavailable');
    const provider = providerForProgram(parseCommand(job.command)[0]);
    let failure = '';
    const id = await manager.startAgent(job.command, job.workspace || parent.cwd || null, (_id, error) => {
      if (error) failure = error;
    }, {
      runtimeAgentId: job.id, createRequestId: 'create-' + job.id, wantsMain: false,
      parentAgentId: job.parent.id, task: job.task, source: 'control-cli', agentRuntimeMode: 'chat',
      ...(job.workspace ? {} : { projectWorkspace: parent.projectWorkspace || parent.cwd }),
      ...(provider === parent.providerSessionProvider ? { providerHomeId: parent.providerHomeId } : {}),
      customTitle: job.title || Array.from(job.task.split(/\r?\n/, 1)[0]).slice(0, 44).join(''),
      ...(typeof job.dangerouslySkipPermissions === 'boolean'
        ? { dangerouslySkipPermissions: job.dangerouslySkipPermissions }
        : {}),
    });
    const child = id === job.id && agent(job.id);
    if (!child) throw new Error(failure || 'Child did not establish a durable Chat session');
    return child;
  }
  async function settled(run: DelegationDelivery, result: DeliveryResult) {
    if (result.outcome === 'failed' || result.outcome === 'canceled' || !run.revision) return result;
    const id = run.target.id;
    const receipt = await manager.acpRuntime.getPromptOperation?.(id, run.requestId);
    await manager.waitForAgentReview(id);
    const live = agent(id);
    if (!live || !sameSession(live, run.target) || !receipt || receipt.status !== 'settled'
      || receipt.clientPromptId !== run.requestId || receipt.bindingEpoch !== manager.acpRuntime.bindingEpoch(id)
      || !receipt.turnHandle || receipt.turnHandle !== live.turnHandle) {
      return { outcome: 'failed' as const, text: 'No matching finalized turn. Inspect this child before continuing.' };
    }
    return { ...result, turnHandle: live.turnHandle, through: live.through };
  }
  const coordinator = new AgentDelegationCoordinator(configDir, {
    agent, launch,
    senderName: id => manager.resolveCommunicationAgent(id).name,
    abandon: async child => {
      const current = agent(child.id);
      if (!current || !sameSession(current, child) || current.busy || current.attention) return;
      if (manager.agents.get(child.id)?.providerSessionMaterialized !== false) return;
      const result = await manager.archiveAgent(child.id, { reason: 'delegation-unstarted' });
      if (result.error) throw new Error(result.error);
    },
    release: releaseClaims && (async job => {
      const child = job.child;
      if (child?.project && child.providerSessionId) {
        await releaseClaims({ id: child.id, providerSessionId: child.providerSessionId, project: child.project });
      }
    }),
    execute: async (run, current) => settled(run, await manager.executePeerMessage({
      ...message(run), guard: current,
    })),
    reconcile: async run => {
      const input = message(run);
      const result = await manager.reconcilePeerMessage(input);
      if (result) return settled(run, result);
      const receipt = await manager.acpRuntime.getPromptOperation?.(input.agentId, run.requestId);
      return receipt && ['provider-owned', 'queued', 'submitted'].includes(String(receipt.status)) ? 'pending' : null;
    },
    cancel: run => manager.cancelPeerMessage(message(run)),
    accept: async job => {
      const current = agent(job.id);
      if (!current || !sameSession(current, job.child) || current.busy || current.attention
        || current.turnHandle !== job.turnHandle || current.through !== job.through
        || manager.agents.get(job.id)?.chatTurn?.status !== 'completed') {
        throw new Error('Child has changed or needs human attention. Inspect its latest output.');
      }
      const read = manager.updateAgentFlags(job.id, { readAttentionSeq: job.through });
      if (read.error) throw new Error(String(read.error));
      const result = await manager.archiveAgent(job.id, { reason: 'delegation-accepted', reviewedAttentionSeq: job.through });
      if (!result.archived || result.error) throw new Error(result.error || 'Child archive was not confirmed');
    },
    archived: job => {
      const record = job.child && manager.configManager?.getAgentSessionRecordForProviderSessionKey(job.child.sessionKey);
      return Boolean(record && record.id === job.child?.recordId && record.archived);
    },
    liveChild: job => {
      if (!job.child) return false;
      const current = manager.agents.get(job.id);
      return Boolean(
        current
        && !current.archived
        && current.status !== 'stopped'
        && current.status !== 'dead'
        && current.persistentSessionId === job.child.recordId
        && current.providerSessionKey === job.child.sessionKey,
      );
    },
    changed: ids => {
      const agentIds = ids.filter(id => manager.agents.has(id));
      if (agentIds.length) {
        manager.reconcileDelegationTaskProgress(agentIds);
        manager.emitStateChange({ agentIds });
      }
    },
    error: error => console.warn('Agent delegation failed', error instanceof Error ? error.message : String(error)),
  }, manager.recoveryGate.wait());
  manager.delegation = coordinator;
  return async (token: string, body: Record<string, unknown>) => {
    const grant = await credentials.authenticate(token);
    if (!grant || grant.principal.kind !== 'agent') throw new Error('A local Farming Agent identity is required');
    const id = grant.principal.agentId;
    const isReport = body.action === 'report';
    if (isReport) {
      if (body.agentId !== id) throw new Error('Agent identity does not match the running Agent');
    } else if (body.parentAgentId !== id) {
      throw new Error('Parent identity does not match the running Agent');
    }
    const params: Record<string, unknown> = { ...body };
    if (isReport) delete params.agentId;
    else delete params.parentAgentId;
    if (params.action === 'spawn') {
      const caller = manager.agents.get(id);
      const command = params.command || getProviderAdapter(caller?.providerSessionProvider)?.commands[0];
      if (typeof command !== 'string') throw new Error('A Chat provider is required');
      const [program, ...args] = parseCommand(command);
      const provider = providerForProgram(program);
      if (!provider || !providerSupportsRuntime(provider, 'acp') || providerArgsContinueSession(provider, args)) {
        throw new Error('Delegation requires a fresh Chat provider. Use --independent for other commands.');
      }
      params.command = command;
    }
    const parsed = delegationCommand.safeParse(params);
    if (!parsed.success) {
      if (parsed.error.issues.some(issue => issue.path[0] === 'icon')) {
        throw new Error('Invalid --icon value. Use "provider", "auto", or a single emoji.');
      }
      throw new Error(isReport
        ? 'Invalid parent report. Check farming parent --help'
        : 'Invalid child request. Check farming children --help');
    }
    return coordinator.command(id, parsed.data);
  };
}
