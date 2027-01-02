import { createHash, randomUUID } from 'node:crypto';
import { normalizeDelegationIcon, type AgentDelegationWire } from '../shared/agent-state-wire.js';
import {
  DelegationStore, sameSession, type DelegationSession, type DelegationJob, type DelegationState,
  type DelegationCommand, type DelegationDelivery, type DelegationReport,
} from './agent-delegation-store.cjs';

const MAX_ACTIVE = 5;
const MAX_PENDING = 128;
const MAX_PENDING_REPORTS = 8;
const MAX_DELIVERY_TEXT = 16384;
const COALESCE_MS = 1100;
const REMINDER_MS = 10 * 60_000;
const RECOVERY_TIMEOUT_MS = 90_000;
const retention = 30 * 86400000;

export interface DelegationAgent extends DelegationSession {
  busy: boolean;
  through: number;
  turnHandle: string;
  attention: boolean;
  /** Undefined outside observable working turns. Zero until the first live output. */
  lastProgressAt?: number;
  runtimeState?: string;
  backgroundCommands?: number;
  pendingPermissions?: number;
  pendingElicitations?: number;
  scheduledTasks?: number;
  nextWakeAt?: number;
  supportsSteer?: boolean;
  canSteer?: boolean;
}
export interface DeliveryResult {
  outcome?: 'completed' | 'failed' | 'canceled';
  text: string;
  turnHandle?: string;
  through?: number;
}
export interface DelegationPorts {
  agent(id: string): DelegationAgent | null;
  senderName(id: string): string;
  launch(job: DelegationJob): Promise<DelegationSession>;
  execute(run: DelegationDelivery, current: () => boolean): Promise<DeliveryResult>;
  reconcile(run: DelegationDelivery): Promise<DeliveryResult | 'pending' | null>;
  cancel(run: DelegationDelivery): Promise<void>;
  abandon?(child: DelegationSession): Promise<void>;
  accept(job: DelegationJob): Promise<void>;
  release?(job: DelegationJob): Promise<void>;
  archived(job: DelegationJob): boolean;
  liveChild?(job: DelegationJob): boolean;
  changed(ids: string[]): void;
  error(error: unknown): void;
}

function open(job: DelegationJob) { return job.phase !== 'accepted' && job.phase !== 'stopped'; }
function executing(job: DelegationJob) { return job.phase === 'running' || job.phase === 'starting'; }
function detail(error: unknown) { return String(error instanceof Error ? error.message : error).slice(0, 1024); }
function identity(agent: DelegationSession): DelegationSession {
  return {
    id: agent.id, recordId: agent.recordId, sessionKey: agent.sessionKey,
    ...(agent.project && { project: agent.project }), ...(agent.providerSessionId && { providerSessionId: agent.providerSessionId }),
  };
}
function update(job: DelegationJob, phase: DelegationJob['phase'], error?: string) {
  job.phase = phase;
  job.updatedAt = Date.now();
  job.error = error?.slice(0, 1024);
  job.notice = phase === 'blocked' || phase === 'review' ? 'pending' : undefined;
  delete job.lastReminderAt;
  if (!open(job) || phase === 'queued' || phase === 'starting') delete job.reports;
  if (!open(job)) {
    // The intent digest still deduplicates retries. Retire the large prompt and result.
    job.task = job.requestId;
    delete job.next;
    delete job.result;
    delete job.resultTruncated;
  }
}
function hasChildren(state: DelegationState, id: string) {
  return state.jobs.some(job => job.parent.id === id && open(job));
}
function unblockStrandedLead(state: DelegationState, job: DelegationJob | undefined) {
  const lead = state.jobs.find(other => other.id === job?.parent.id);
  if (lead?.phase === 'waiting' && !hasChildren(state, lead.id)) {
    update(lead, 'blocked', 'The last child stopped before review. Continue this task or stop it.');
  }
}
function reserveSlot(state: DelegationState, job: DelegationJob) {
  if (job.slot !== undefined) return;
  const reserved = new Set(state.jobs
    .filter(other => open(other) && sameSession(job.parent, other.parent))
    .map(other => other.slot));
  let slot = 0;
  while (reserved.has(slot)) slot++;
  job.slot = slot;
}
function executingRevisionOf(state: DelegationState, job: DelegationJob) {
  if (job.phase !== 'running') return undefined;
  return state.runs.find(run => run.target.id === job.id && run.revision !== undefined)?.revision;
}
function queuedRevisionOf(job: DelegationJob) {
  return job.next !== undefined || job.phase === 'queued' || job.phase === 'starting'
    ? job.revision : undefined;
}
function describeRuntime(live: DelegationAgent) {
  return {
    ...(live.runtimeState ? { state: live.runtimeState } : {}),
    backgroundCommands: live.backgroundCommands || 0,
    pendingPermissions: live.pendingPermissions || 0,
    pendingElicitations: live.pendingElicitations || 0,
    scheduledTasks: live.scheduledTasks || 0,
    ...(live.nextWakeAt !== undefined ? { nextWakeAt: live.nextWakeAt } : {}),
  };
}
function describeCapabilities(live: DelegationAgent) {
  return {
    supportsSteer: live.supportsSteer === true,
    canSteer: live.canSteer === true,
  };
}
function treeCapacity(state: DelegationState, id: string) {
  const caller = state.jobs.find(job => job.id === id);
  const root = caller?.root || id;
  let active = 0;
  let review = 0;
  for (const job of state.jobs) {
    if (job.root !== root) continue;
    if (executing(job)) active++;
    if (job.phase === 'review' || job.phase === 'accepting') review++;
  }
  return {
    remainingDepth: 2 - (caller?.depth || 0),
    maxParallel: MAX_ACTIVE,
    availableSlots: Math.max(0, MAX_ACTIVE - active - review),
  };
}
function describe(job: DelegationJob, state: DelegationState, live?: DelegationAgent | null) {
  const executingRevision = executingRevisionOf(state, job);
  const queuedRevision = queuedRevisionOf(job);
  const pendingReports = (job.phase === 'review' || job.phase === 'blocked') && job.reports?.length
    ? job.reports.map(({ revision, createdAt, text }) => ({ revision, createdAt, text }))
    : undefined;
  return {
    agentId: job.id, requestId: job.requestId, title: job.title, status: job.phase, revision: job.revision,
    ...(job.icon ? { icon: job.icon } : {}),
    ...(executingRevision !== undefined ? { executingRevision } : {}),
    ...(queuedRevision !== undefined ? { queuedRevision } : {}),
    ...(job.through !== undefined && job.phase === 'review' ? { through: job.through } : {}),
    ...(job.result ? { result: job.result } : {}), ...(job.resultTruncated && { resultTruncated: true }),
    ...(pendingReports ? { reports: pendingReports } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(open(job) && live ? { runtime: describeRuntime(live), capabilities: describeCapabilities(live) } : {}),
  };
}
function listNextHint(
  items: Array<{ status: DelegationJob['phase']; runtime?: ReturnType<typeof describeRuntime> }>,
  waiting: boolean,
) {
  if (items.some(item => item.status === 'review' || item.status === 'blocked')) {
    return 'Verify results and deliverables, then run farming children accept, send, or stop.';
  }
  const waitingForHuman = items.some(item => (
    item.status !== 'accepted' && item.status !== 'stopped'
    && ((item.runtime?.pendingPermissions || 0) > 0 || (item.runtime?.pendingElicitations || 0) > 0)
  ));
  if (waitingForHuman) {
    return 'A child awaits human approval or reply. End this turn without polling.';
  }
  if (waiting) {
    return 'End this turn without polling; Farming will notify you on updates.';
  }
  return undefined;
}
function spawnNextHint(phase: DelegationJob['phase']) {
  if (phase === 'review' || phase === 'blocked') {
    return 'Run farming children --json to inspect this child.';
  }
  if (phase === 'accepted' || phase === 'stopped') return undefined;
  return 'End this turn without polling once you finish local work; Farming will notify you on updates.';
}
function sendNextHint(job: DelegationJob, executingRevision: number | undefined) {
  if (executingRevision !== undefined) {
    return `Queued revision ${job.revision} behind running revision ${executingRevision}; not yet dispatched. End this turn without polling.`;
  }
  return `Queued revision ${job.revision} for dispatch; not yet delivered. End this turn without polling.`;
}
function acceptNextHint(state: DelegationState, parent: DelegationSession, error?: string) {
  if (error) {
    return 'Repeat farming children accept with the same revision and through to retry board claim release.';
  }
  const remaining = state.jobs.filter(other => sameSession(other.parent, parent) && open(other));
  if (!remaining.length) return undefined;
  if (remaining.some(other => other.phase === 'review' || other.phase === 'blocked')) {
    return 'Run farming children --json to handle remaining updates.';
  }
  return 'End this turn without polling; Farming will notify you on updates.';
}
function members(state: DelegationState, rootId: string) {
  const ids = new Set([rootId]);
  for (let level = 0; level < 2; level++) {
    for (const job of state.jobs) if (ids.has(job.parent.id) && open(job)) ids.add(job.id);
  }
  return ids;
}

export class AgentDelegationCoordinator {
  private readonly store: DelegationStore;
  private readonly ports: DelegationPorts;
  private readonly ready: Promise<void>;
  private readonly projections = new Map<string, AgentDelegationWire>();
  private readonly takenOverIds = new Set<string>();
  private readonly inFlight = new Set<string>();
  // Once execution may have begun, only a receipt can settle the operation.
  private readonly reconcileOnly = new Set<string>();
  private readonly fences = new Map<string, number>();
  private readonly accepting = new Map<string, Promise<unknown>>();
  private timer?: NodeJS.Timeout;
  private due = 0;
  private disposed = false;
  private readonly recoveredAt = Date.now();

  constructor(configDir: string, ports: DelegationPorts, recovered: Promise<unknown>) {
    this.ports = ports;
    this.store = new DelegationStore(configDir, () => this.publish());
    this.ready = recovered.then(async () => {
      await this.store.load();
      for (const job of this.store.current.jobs) {
        if (job.takenOver) this.takenOverIds.add(job.id);
      }
      for (const run of this.store.current.runs) this.reconcileOnly.add(run.requestId);
      if (!this.store.current.jobs.length && !this.store.current.runs.length) return;
      await this.store.write(state => {
        for (const job of state.jobs) {
          if (open(job) && job.child) reserveSlot(state, job);
          if (job.phase === 'accepting') {
            if (ports.archived(job)) this.accepted(job);
            else if (job.takenOver) {
              update(job, 'stopped');
              unblockStrandedLead(state, job);
            } else update(job, 'blocked', 'Archive was interrupted. Check the saved session before continuing.');
          } else if (job.phase === 'starting') {
            const existing = ports.agent(job.id);
            if (existing) job.child = identity(existing);
            update(job, 'blocked', 'Creation was interrupted. Check the child before continuing.');
          }
        }
      });
      this.publish();
      for (const job of this.store.current.jobs) {
        if (job.phase === 'accepted' && job.releasePending) await this.release(job);
      }
      this.schedule();
    });
    void this.ready.catch(ports.error);
  }

  async whenReady() { await this.ready; await this.store.idle(); }
  dispose() { this.disposed = true; clearTimeout(this.timer); }
  projection(id: string) { return this.projections.get(id); }
  isManaged(id: string) { return this.store.current.jobs.some(job => open(job) && job.id === id); }
  isStoppedChild(id: string) {
    return this.store.current.jobs.some(job => job.id === id && this.isLiveStoppedChild(job));
  }
  hasStoppedChildren(id: string) {
    return this.store.current.jobs.some(job => job.parent.id === id && this.isLiveStoppedChild(job));
  }
  isTakenOver(id: string) {
    return this.takenOverIds.has(id)
      || this.store.current.jobs.some(job => job.id === id && job.takenOver === true);
  }
  async markTakenOver(id: string) {
    await this.ready;
    if (this.isManaged(id)) {
      await this.stop(id, true, undefined, { takenOver: true });
      return;
    }
    if (!this.isStoppedChild(id)) return;
    const alreadyMarked = this.takenOverIds.has(id);
    this.takenOverIds.add(id);
    if (!alreadyMarked) this.publish();
    try {
      await this.store.write(state => {
        const job = state.jobs.find(item => item.id === id);
        if (job) job.takenOver = true;
      });
    } catch (error) {
      if (!alreadyMarked) {
        this.takenOverIds.delete(id);
        this.publish();
      }
      throw error;
    }
  }
  forgetChild(id: string) {
    this.takenOverIds.delete(id);
    if (this.projections.get(id)?.stoppedParentId) {
      this.projections.delete(id);
    }
  }
  hasWork(id: string) {
    return this.isManaged(id) || hasChildren(this.store.current, id)
      || this.store.current.runs.some(run => run.target.id === id);
  }
  settled(id: string) {
    if (this.hasWork(id)) this.schedule(30);
  }

  private isLiveStoppedChild(job: DelegationJob) {
    if (job.phase !== 'stopped' || !job.child) return false;
    if (this.ports.liveChild) return this.ports.liveChild(job);
    return !this.ports.archived(job);
  }

  private publish() {
    const next = new Map<string, AgentDelegationWire>();
    const get = (id: string) => {
      let row = next.get(id);
      if (!row) {
        row = { total: 0, done: 0, running: 0, queued: 0, review: 0, blocked: 0, needsAttention: false };
        next.set(id, row);
      }
      return row;
    };
    const jobs = this.store.current.jobs;
    const batches = new Set(jobs.filter(open).map(job => job.batch));
    for (const job of jobs) {
      if (batches.has(job.batch)) {
        const parent = get(job.parent.id);
        parent.total++;
        if (!open(job)) {
          parent.done++;
        } else {
          if (job.phase === 'queued') parent.queued++;
          else if (job.phase === 'review' || job.phase === 'accepting') parent.review++;
          else if (job.phase === 'blocked') parent.blocked++;
          else parent.running++;
          if (job.notice === 'attention') parent.needsAttention = true;
          const child = get(job.id);
          child.parentId = job.parent.id;
          child.slot = job.slot;
          if (job.icon) child.icon = job.icon;
        }
      }
      if (this.isLiveStoppedChild(job)) {
        const child = get(job.id);
        child.stoppedParentId = job.parent.id;
        if (job.takenOver || this.takenOverIds.has(job.id)) child.takenOver = true;
        child.slot = job.slot;
        if (job.icon) child.icon = job.icon;
      }
    }
    const ids = new Set([...next.keys(), ...this.projections.keys()]);
    const changed = [...ids].filter(id => JSON.stringify(next.get(id)) !== JSON.stringify(this.projections.get(id)));
    this.projections.clear();
    for (const [id, row] of next) this.projections.set(id, row);
    if (changed.length && !this.disposed) this.ports.changed(changed);
  }

  private owner(id: string) {
    const agent = this.ports.agent(id);
    if (!agent || this.fences.has(id)) throw new Error('Delegation requires the original live Chat session');
    return agent;
  }

  async command(id: string, command: DelegationCommand) {
    await this.whenReady();
    const caller = identity(this.owner(id));
    if (command.action === 'report') {
      const result = await this.store.write(state => {
        if (!sameSession(this.owner(id), caller)) throw new Error('Child session changed');
        const job = state.jobs.find(item => item.id === id);
        if (!job || !open(job) || job.takenOver || this.takenOverIds.has(job.id)
          || job.phase !== 'running' || !sameSession(job.child, caller)) {
          throw new Error('Only an active delegated child can report to its direct parent');
        }
        const revision = executingRevisionOf(state, job);
        if (revision === undefined) {
          throw new Error('Only an active delegated child can report to its direct parent');
        }
        const parent = this.exact(job.parent);
        const parentJob = state.jobs.find(item => item.id === job.parent.id);
        if (!parent || (parentJob && (!open(parentJob) || parentJob.takenOver || this.takenOverIds.has(parentJob.id)))) {
          throw new Error('Original direct parent session is unavailable');
        }
        const pending = job.reports || [];
        if (pending.length >= MAX_PENDING_REPORTS) {
          throw new Error(`Parent already has ${MAX_PENDING_REPORTS} queued progress reports from this child. Continue working without sending more reports yet.`);
        }
        job.reports = [...pending, {
          revision,
          createdAt: Date.now(),
          text: command.text,
        }];
        const parentBusy = parent.busy || state.runs.some(run => run.target.id === parent.id)
          || Boolean(parentJob && parentJob.phase !== 'waiting');
        return {
          parentAgentId: job.parent.id,
          revision,
          status: 'queued' as const,
          queuedReports: job.reports.length,
          parentBusy,
          next: 'Continue your task without waiting for a parent reply.',
        };
      });
      this.schedule();
      return result;
    }
    const parent = caller;
    const children = this.store.current.jobs.filter(job => sameSession(job.parent, parent));
    if (command.action === 'list') {
      const state = this.store.current;
      const batch = children.at(-1)?.batch;
      const listed = children.filter(job => open(job) || job.batch === batch).map(job => {
        const since = this.quietSince(job);
        const live = open(job) && job.child ? this.exact(job.child) : null;
        return {
          ...describe(job, state, live),
          ...(since !== undefined && { quietForMs: Math.max(0, Date.now() - since) }),
        };
      });
      const waiting = children.some(job => open(job) && !job.notice);
      const capacity = treeCapacity(state, id);
      const next = listNextHint(listed, waiting);
      return {
        children: listed,
        waiting,
        ...capacity,
        ...(next ? { next } : {}),
      };
    }
    if (command.action === 'spawn') {
      const { action: _action, icon: rawIcon, ...rest } = command;
      const normalizedIcon = rawIcon === undefined ? undefined : normalizeDelegationIcon(rawIcon);
      if (normalizedIcon === null) {
        throw new Error('Invalid --icon value. Use "provider", "auto", or a single emoji.');
      }
      const params = {
        ...rest,
        ...(normalizedIcon !== undefined ? { icon: normalizedIcon } : {}),
      };
      const intent = createHash('sha256').update(JSON.stringify(params)).digest('hex');
      const result = await this.store.write(state => {
        if (!sameSession(this.owner(id), parent)) throw new Error('Parent session changed');
        const previous = state.jobs.find(job => job.requestId === command.requestId && sameSession(job.parent, parent));
        if (previous) {
          if (previous.intent !== intent) throw new Error('Delegation ID already used for a different request');
          const capacity = treeCapacity(state, id);
          const live = open(previous) && previous.child ? this.exact(previous.child) : null;
          const next = spawnNextHint(previous.phase);
          return {
            ...describe(previous, state, live),
            availableSlots: capacity.availableSlots,
            remainingDepth: capacity.remainingDepth,
            ...(next ? { next } : {}),
          };
        }
        const callerJob = state.jobs.find(job => job.id === id);
        if (callerJob && (!sameSession(callerJob.child, parent) || callerJob.phase !== 'running')) {
          throw new Error('Only an active, owned child may delegate further');
        }
        const depth = (callerJob?.depth || 0) + 1;
        if (depth > 2) throw new Error('Delegation depth reached. Finish locally or return the dependency to your parent.');
        const root = callerJob?.root || id;
        if (this.fences.has(root) || state.jobs.filter(job => job.root === root && open(job)).length >= MAX_PENDING) {
          throw new Error('Tree stopped or at capacity. Review the existing work first.');
        }
        // Keep closed siblings of active batches for progress. A long-lived root
        // must not keep every past batch indefinitely, or lose a retained child's parent.
        const retained = new Set(state.jobs.filter(job => open(job) || job.releasePending
          || this.isLiveStoppedChild(job)
          || job.updatedAt > Date.now() - retention).map(job => job.batch));
        const parents = new Set(state.jobs.filter(job => retained.has(job.batch)).map(job => job.parent.id));
        state.jobs = state.jobs.filter(job => retained.has(job.batch) || parents.has(job.id));
        const job: DelegationJob = {
          ...params, intent, parent, root, depth, revision: 1, id: 'agent-' + randomUUID(),
          batch: state.jobs.find(other => sameSession(other.parent, parent) && open(other))?.batch || randomUUID(),
          phase: 'queued', updatedAt: Date.now(),
        };
        state.jobs.push(job);
        const capacity = treeCapacity(state, id);
        const next = spawnNextHint(job.phase);
        return {
          ...describe(job, state),
          availableSlots: capacity.availableSlots,
          remainingDepth: capacity.remainingDepth,
          ...(next ? { next } : {}),
        };
      });
      this.schedule();
      return result;
    }
    const checked = (state: DelegationState) => {
      const job = state.jobs.find(other => other.id === command.agentId);
      if (!job || !sameSession(job.parent, parent) || !sameSession(this.owner(id), parent)) {
        throw new Error('Only a direct parent can manage its own work');
      }
      if (job.revision !== command.revision) throw new Error('Work changed. Check farming children before continuing.');
      return job;
    };
    if (command.action === 'stop') {
      const job = checked(this.store.current);
      await this.stop(job.id, false, command.revision);
      return describe(checked(this.store.current), this.store.current);
    }
    if (command.action === 'send') {
      const result = await this.store.write(state => {
        const job = checked(state);
        if (!open(job) || job.phase === 'accepting' || hasChildren(state, job.id)
          || (job.phase === 'blocked' && !job.child)) {
          throw new Error('Resolve open children or start a new task for this unavailable session');
        }
        const child = this.ports.agent(job.id);
        if (job.child && (!sameSession(job.child, child || undefined) || child?.attention)) {
          throw new Error('Child is unavailable or needs human attention');
        }
        job.revision++;
        job.through = undefined;
        job.turnHandle = undefined;
        delete job.result;
        delete job.resultTruncated;
        delete job.next;
        if (job.phase === 'running') {
          job.next = command.task;
          job.updatedAt = Date.now();
        } else {
          job.task = command.task;
          if (job.phase !== 'starting') update(job, 'queued');
        }
        const live = job.child ? this.exact(job.child) : null;
        const described = describe(job, state, live);
        return {
          ...described,
          delivery: 'queued' as const,
          next: sendNextHint(job, described.executingRevision),
        };
      });
      this.schedule();
      return result;
    }
    const accepting = await this.store.write(state => {
      const job = checked(state);
      if (job.phase === 'accepted' && job.through === command.through) return job;
      if (job.phase !== 'review' || job.through !== command.through || hasChildren(state, job.id)) {
        throw new Error('Review the current completed result and finish its children first');
      }
      update(job, 'accepting');
      return job;
    });
    if (accepting.phase === 'accepted') return this.release(accepting);
    const pendingAccept = (async () => {
      try {
        await this.ports.accept(accepting);
      } catch (error) {
        await this.store.write(state => {
          const job = state.jobs.find(other => other.id === accepting.id);
          if (job?.phase === 'accepting') {
            if (job.takenOver || this.takenOverIds.has(job.id)) {
              update(job, 'stopped');
              unblockStrandedLead(state, job);
            } else {
              update(job, 'review', detail(error));
              job.notice = 'attention';
            }
          }
        });
        throw error;
      }
      const result = await this.store.write(state => {
        const job = state.jobs.find(other => other.id === accepting.id)!;
        this.accepted(job);
        return job;
      });
      this.schedule();
      return result;
    })();
    this.accepting.set(accepting.id, pendingAccept);
    let result: DelegationJob;
    try {
      result = await pendingAccept;
    } finally {
      if (this.accepting.get(accepting.id) === pendingAccept) {
        this.accepting.delete(accepting.id);
      }
    }
    return this.release(result);
  }

  private accepted(job: DelegationJob) {
    update(job, 'accepted');
    job.releasePending = this.ports.release ? true : undefined;
  }

  private async release(job: DelegationJob) {
    if (!job.releasePending || !this.ports.release) {
      const next = acceptNextHint(this.store.current, job.parent, job.error);
      return { ...describe(job, this.store.current), ...(next ? { next } : {}) };
    }
    let failure: string | undefined;
    try { await this.ports.release(job); }
    catch (error) {
      failure = 'Archived. Board claim release failed. Repeat accept to retry. ' + detail(error);
      this.ports.error(error);
    }
    return this.store.write(state => {
      const current = state.jobs.find(item => item.id === job.id)!;
      if (current.releasePending) {
        current.error = failure?.slice(0, 1024);
        if (!failure) delete current.releasePending;
      }
      const next = acceptNextHint(state, current.parent, current.error);
      return { ...describe(current, state), ...(next ? { next } : {}) };
    });
  }

  /** Fence dispatch first. Never cancel an unrelated user prompt on a reused session. */
  async stop(id: string, explicitTarget = true, revision?: number, options?: { takenOver?: boolean }) {
    const alreadyTakenOver = this.takenOverIds.has(id);
    if (options?.takenOver) this.takenOverIds.add(id);
    const initial = members(this.store.current, id);
    for (const member of initial) this.fences.set(member, (this.fences.get(member) || 0) + 1);
    let committed = false;
    try {
      await this.ready;
      const runs = await this.store.write(state => {
        const ids = members(state, id);
        const rootJob = state.jobs.find(job => job.id === id);
        if (revision !== undefined && rootJob?.revision !== revision) throw new Error('Work changed before Stop');
        if (options?.takenOver && rootJob) rootJob.takenOver = true;
        for (const job of state.jobs) {
          if (ids.has(job.id) && open(job) && job.phase !== 'accepting') {
            update(job, 'stopped');
          }
        }
        // A human can take over an individual grandchild while its lead is idle.
        // In that case no final receipt will arrive to wake the lead.
        unblockStrandedLead(state, rootJob);
        const cancelled = state.runs.filter(run => ids.has(run.target.id));
        state.runs = state.runs.filter(run => !ids.has(run.target.id));
        return cancelled;
      });
      committed = true;
      if (options?.takenOver) {
        const inFlightAccepts = [...new Set([...initial, id])]
          .map(member => this.accepting.get(member))
          .filter((pending): pending is Promise<unknown> => Boolean(pending));
        if (inFlightAccepts.length) await Promise.allSettled(inFlightAccepts);
        if (this.isManaged(id)) {
          throw new Error('Delegation state did not settle after takeover');
        }
      }
      await Promise.all(runs.map(async run => {
        if (run.target.id === id && explicitTarget) return;
        try { await this.ports.cancel(run); }
        catch (error) {
          const receipt = await this.ports.reconcile(run).catch(() => null);
          if (!receipt || receipt === 'pending') {
            this.ports.error(error);
            throw new Error('Delegation stopped scheduling. Verify cancellation for ' + run.target.id, { cause: error });
          }
        }
      }));
    } catch (error) {
      if (!committed && options?.takenOver && !alreadyTakenOver) {
        this.takenOverIds.delete(id);
        this.publish();
      }
      throw error;
    } finally {
      for (const member of initial) {
        const remaining = this.fences.get(member)! - 1;
        if (remaining) this.fences.set(member, remaining);
        else this.fences.delete(member);
      }
      this.schedule();
    }
  }

  private schedule(delay = 0) {
    if (this.disposed) return;
    const now = Date.now();
    if (this.timer && this.due <= now + delay) {
      // A wall-clock jump can leave a monotonic timeout waiting past its deadline.
      if (this.due >= now) return;
      delay = 0;
    }
    clearTimeout(this.timer);
    this.due = now + delay;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick().catch(error => {
        this.ports.error(error);
        if (this.store.current.runs.length) this.schedule(5000);
      });
    }, delay);
    this.timer.unref?.();
  }

  private exact(session: DelegationSession) {
    const live = this.ports.agent(session.id);
    return live && sameSession(session, live) && !this.fences.has(session.id) ? live : null;
  }

  private quietSince(job: DelegationJob) {
    if (job.phase !== 'running' || !job.child) return;
    const progress = this.exact(job.child)?.lastProgressAt;
    if (progress !== undefined) return Math.max(job.updatedAt, progress);
  }

  private plan(state: DelegationState) {
    const launches: DelegationJob[] = [];
    const now = Date.now();
    const due = new Map<string, DelegationJob[]>();
    const quiet = new Map<string, number>();
    const used = new Map<string, number>();
    const review = new Map<string, number>();
    const reserve = (job: DelegationJob) => used.set(job.root, (used.get(job.root) || 0) + 1);
    for (const job of state.jobs) {
      if (executing(job)) reserve(job);
      if (job.phase === 'review' || job.phase === 'accepting') review.set(job.root, (review.get(job.root) || 0) + 1);
      if (job.phase === 'running') {
        const since = this.quietSince(job);
        if (since === undefined) continue;
        const remaining = Math.max(since, job.lastReminderAt || 0) + REMINDER_MS - now;
        if (remaining > 0) {
          this.schedule(Math.min(remaining, REMINDER_MS) + COALESCE_MS);
          continue;
        }
        quiet.set(job.id, now - since);
      } else if (job.notice !== 'pending') continue;
      const list = due.get(job.parent.id) || [];
      list.push(job);
      due.set(job.parent.id, list);
    }
    // Give results priority over fresh launches. Sleeping parents hold no worker slot.
    for (const [id, jobs] of due) {
      const first = jobs[0];
      const age = now - first.updatedAt;
      if (age < COALESCE_MS) { this.schedule(COALESCE_MS - age + 1); continue; }
      const parent = this.exact(first.parent);
      if (!parent) {
        if (now - this.recoveredAt < RECOVERY_TIMEOUT_MS) this.schedule(2000);
        else for (const job of jobs) if (job.notice === 'pending') job.notice = 'attention';
        continue;
      }
      if (state.runs.some(run => run.target.id === id)) continue;
      if (parent.busy) { this.schedule(3000); continue; }
      const own = state.jobs.find(job => job.id === id);
      if (own && (own.phase !== 'waiting' || (used.get(own.root) || 0) >= MAX_ACTIVE)) continue;
      const ready = jobs.filter(job => sameSession(job.parent, parent));
      const reminders = ready.filter(job => quiet.has(job.id));
      const run: DelegationDelivery = {
        target: identity(parent), requestId: (reminders.length ? 'progress-' : 'review-') + randomUUID(), createdAt: now,
        reviews: ready.map(job => ({ agentId: job.id, revision: job.revision })),
        text: reminders.length ? reminders.map(job =>
          job.id + ' — ' + Math.floor(quiet.get(job.id)! / 60_000) + ' min without visible progress').join('\n')
          : String(ready.length),
      };
      for (const job of ready) {
        if (job.phase === 'running') job.lastReminderAt = now;
        else job.notice = 'sent';
      }
      if (own) {
        run.revision = own.revision;
        update(own, 'running');
        reserve(own);
      }
      state.runs.push(run);
    }

    // Deliver queued one-way child progress reports after ready review/blocked wakes.
    // Reports on review/blocked jobs stay visible in farming children --json without duplicate wakes.
    for (const job of state.jobs) {
      if (!job.reports?.length) continue;
      if (job.phase === 'review' || job.phase === 'blocked') continue;
      if ((job.phase !== 'running' && job.phase !== 'waiting')
        || job.takenOver || this.takenOverIds.has(job.id) || !job.child) {
        delete job.reports;
        continue;
      }
      const expectedRevision = job.phase === 'running'
        ? executingRevisionOf(state, job)
        : job.revision;
      const validReports = expectedRevision === undefined
        ? []
        : job.reports.filter(entry => entry.revision === expectedRevision);
      if (!validReports.length) {
        delete job.reports;
        continue;
      }
      if (validReports.length !== job.reports.length) job.reports = validReports;
      const liveChild = this.exact(job.child);
      if (!liveChild) {
        if (now - this.recoveredAt < RECOVERY_TIMEOUT_MS) this.schedule(2000);
        else delete job.reports;
        continue;
      }
      const parentId = job.parent.id;
      if (due.has(parentId) || state.runs.some(run => run.target.id === parentId)) continue;
      const parent = this.exact(job.parent);
      if (!parent) {
        if (now - this.recoveredAt < RECOVERY_TIMEOUT_MS) this.schedule(2000);
        else delete job.reports;
        continue;
      }
      if (parent.busy) { this.schedule(3000); continue; }
      const own = state.jobs.find(item => item.id === parentId);
      if (own && (own.phase !== 'waiting' || (used.get(own.root) || 0) >= MAX_ACTIVE)) continue;
      const batch: DelegationReport[] = [];
      let length = 0;
      for (const entry of job.reports) {
        const nextLength = batch.length ? length + 2 + entry.text.length : entry.text.length;
        if (batch.length && nextLength > MAX_DELIVERY_TEXT) break;
        batch.push(entry);
        length = nextLength;
      }
      const remaining = job.reports.slice(batch.length);
      if (remaining.length) job.reports = remaining;
      else delete job.reports;
      const run: DelegationDelivery = {
        target: identity(parent),
        sender: identity(liveChild),
        senderName: this.ports.senderName(job.id).slice(0, 240),
        requestId: 'child-report:' + randomUUID(),
        report: true,
        createdAt: now,
        text: batch.map(entry => entry.text).join('\n\n'),
      };
      if (own) {
        run.revision = own.revision;
        update(own, 'running');
        reserve(own);
      }
      state.runs.push(run);
    }

    for (const job of state.jobs) {
      if (job.phase !== 'queued' || this.fences.has(job.id) || this.fences.has(job.root)) continue;
      const active = used.get(job.root) || 0;
      if (active >= MAX_ACTIVE || (!job.child && active + (review.get(job.root) || 0) >= MAX_ACTIVE)) continue;
      if (!this.exact(job.parent)) {
        if (now - this.recoveredAt < RECOVERY_TIMEOUT_MS) this.schedule(2000);
        else { update(job, 'blocked', 'Parent session is unavailable'); job.notice = 'attention'; }
        continue;
      }
      if (!job.child) {
        reserveSlot(state, job);
        update(job, 'starting');
        launches.push(job);
      } else {
        const live = this.exact(job.child);
        if (!live || live.attention) {
          update(job, 'blocked', 'Child session changed or needs human attention');
          this.schedule(COALESCE_MS);
          continue;
        }
        if (live.busy) { this.schedule(3000); continue; }
        this.assign(state, job, live);
      }
      reserve(job);
    }
    return launches;
  }

  private assign(state: DelegationState, job: DelegationJob, target: DelegationSession) {
    job.child = identity(target);
    update(job, 'running');
    state.runs.push({
      target: job.child, sender: job.parent, requestId: job.id + '.v' + job.revision,
      // The peer receipt hashes the source. Recovery must reuse this revision's name.
      senderName: this.ports.senderName(job.parent.id).slice(0, 240),
      revision: job.revision, createdAt: Date.now(), text: job.task,
    });
  }

  private async tick() {
    await this.ready;
    if (this.disposed) return;
    const launches = await this.store.write(state => this.plan(state));
    if (this.disposed) return;
    // Cover new runs and temporarily unobservable turns even when no receipt arrives.
    if (this.store.current.jobs.some(job => job.phase === 'running')) this.schedule(REMINDER_MS + COALESCE_MS);
    for (const job of launches) void this.launch(job).catch(this.ports.error);
    for (const run of this.store.current.runs) {
      if (this.inFlight.has(run.requestId)) continue;
      this.inFlight.add(run.requestId);
      const recover = this.reconcileOnly.has(run.requestId);
      this.reconcileOnly.add(run.requestId);
      void this.deliver(run, recover).catch(error => {
        this.ports.error(error);
        this.schedule(3000);
      }).finally(() => {
        this.inFlight.delete(run.requestId);
        if (!this.store.current.runs.some(item => item.requestId === run.requestId)) this.reconcileOnly.delete(run.requestId);
      });
    }
  }

  private async launch(job: DelegationJob) {
    let child: DelegationSession | undefined;
    let failure = '';
    try {
      if (!this.exact(job.parent) || this.fences.has(job.id)) throw new Error('Parent stopped before launch');
      child = await this.ports.launch(job);
    } catch (error) { failure = detail(error); }
    if (this.disposed) return;
    const assigned = await this.store.write(state => {
      const active = state.jobs.find(other => other.id === job.id);
      if (!active || active.phase !== 'starting') return;
      if (failure || !child || !this.exact(job.parent) || !this.exact(child)) {
        update(active, 'blocked', failure || 'Unable to verify a live child session');
        return;
      }
      this.assign(state, active, child);
      return true;
    });
    if (!assigned && child) await this.ports.abandon?.(child);
    this.schedule();
  }

  private async deliver(run: DelegationDelivery, recover: boolean) {
    const current = () => {
      if (this.disposed || !this.exact(run.target)
        || !this.store.current.runs.some(item => item.requestId === run.requestId)) return false;
      if (!run.sender) return true;
      if (!this.exact(run.sender)) return false;
      if (run.report) {
        const senderJob = this.store.current.jobs.find(item => item.id === run.sender!.id);
        if (!senderJob || (senderJob.phase !== 'running' && senderJob.phase !== 'waiting')
          || senderJob.takenOver || this.takenOverIds.has(senderJob.id)) return false;
      }
      return true;
    };
    if (run.report && !recover && !current()) {
      await this.store.write(state => {
        const index = state.runs.findIndex(other => other.requestId === run.requestId);
        if (index < 0) return;
        state.runs.splice(index, 1);
        const targetJob = state.jobs.find(other => other.id === run.target.id);
        if (!targetJob || targetJob.phase !== 'running') return;
        if (targetJob.next) {
          targetJob.task = targetJob.next;
          delete targetJob.next;
          update(targetJob, 'queued');
        } else if (hasChildren(state, targetJob.id)) {
          update(targetJob, 'waiting');
        } else {
          update(targetJob, 'blocked', 'The last child stopped before review. Continue this task or stop it.');
        }
      });
      this.schedule();
      return;
    }
    let result: DeliveryResult | 'pending' | null = null;
    try {
      if (!recover && current()) result = await this.ports.execute(run, current);
      else if (recover && current()) result = await this.ports.reconcile(run);
    } catch (error) {
      result = await this.ports.reconcile(run).catch(() => null);
      if (!result) result = { outcome: 'failed', text: detail(error) };
    }
    if (this.disposed) return;
    const awaitingReceipt = Date.now() - Math.max(this.recoveredAt, run.createdAt) < RECOVERY_TIMEOUT_MS;
    if (result === 'pending') {
      if (current() && (this.exact(run.target)?.busy || awaitingReceipt)) { this.schedule(2000); return; }
      result = null;
    }
    if (recover && !result && awaitingReceipt) { this.schedule(2000); return; }
    const outcome: DeliveryResult = result && typeof result !== 'string' ? result
      : { outcome: 'failed', text: 'Delivery is uncertain. Check the original session before sending more work.' };
    await this.store.write(state => {
      const index = state.runs.findIndex(other => other.requestId === run.requestId);
      if (index < 0) return;
      state.runs.splice(index, 1);
      const error = outcome.outcome === 'failed' || outcome.outcome === 'canceled'
        ? outcome.text || 'Task was interrupted' : '';
      for (const ref of run.reviews || []) {
        const reviewed = state.jobs.find(job => job.id === ref.agentId);
        if (reviewed?.revision === ref.revision && reviewed.notice === 'sent') {
          reviewed.notice = 'attention';
          if (error) reviewed.error = detail(error);
        }
      }
      const job = state.jobs.find(other => other.id === run.target.id);
      if (!job || job.phase !== 'running') return;
      if (job.reports?.length && run.revision !== undefined) {
        job.reports = job.reports.filter(entry => entry.revision === run.revision);
        if (!job.reports.length) delete job.reports;
      }
      if (error) {
        update(job, 'blocked', error);
        return;
      }
      if (job.next) {
        job.task = job.next;
        delete job.next;
        update(job, 'queued');
      } else if (hasChildren(state, job.id)) {
        update(job, 'waiting');
      } else if (job.revision !== run.revision || !outcome.turnHandle || outcome.through === undefined) {
        update(job, 'blocked', 'The current result cannot be verified against its exact turn');
      } else {
        job.result = outcome.text.slice(0, 4096);
        if (job.result.length < outcome.text.length) job.resultTruncated = true;
        job.through = outcome.through;
        job.turnHandle = outcome.turnHandle;
        update(job, 'review');
      }
    });
    this.schedule();
  }
}
