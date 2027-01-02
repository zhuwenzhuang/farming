import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isValidDelegationIcon, normalizeDelegationIcon } from '../shared/agent-state-wire.js';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';

const key = z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/);
const timestamp = z.number().int().nonnegative();
const text = z.string().trim().min(1).max(16384);
const reportText = z.string().trim().min(1).max(4096);
const storedIcon = z.string().refine(isValidDelegationIcon, 'Invalid delegation icon');
const commandIcon = z.string().refine(
  value => normalizeDelegationIcon(value) !== null,
  'Invalid delegation icon',
);
const identity = z.object({
  id: key, recordId: z.string().min(1), sessionKey: z.string().min(1).max(2048),
  project: z.string().max(4096).optional(), providerSessionId: z.string().max(2048).optional(),
});
const spawn = z.object({
  requestId: key, command: z.string().trim().min(1).max(2048), task: text,
  title: z.string().trim().max(100).optional(), workspace: z.string().max(4096).optional(),
  dangerouslySkipPermissions: z.boolean().optional(),
  icon: storedIcon.optional(),
});
const spawnCommand = spawn.extend({
  icon: commandIcon.optional(),
});
const owned = z.object({ agentId: key, revision: z.number().int().positive() });
const childReport = z.object({
  revision: z.number().int().positive(), createdAt: timestamp, text: reportText,
});
export const delegationCommand = z.discriminatedUnion('action', [
  spawnCommand.extend({ action: z.literal('spawn') }).strict(),
  z.object({ action: z.literal('list') }).strict(),
  owned.extend({ action: z.literal('accept'), through: timestamp }).strict(),
  owned.extend({ action: z.literal('send'), task: text }).strict(),
  owned.extend({ action: z.literal('stop') }).strict(),
  z.object({ action: z.literal('report'), text: reportText }).strict(),
]);

const item = spawn.extend({
  id: key, parent: identity, child: identity.optional(), root: key, batch: key,
  // Stable within a sibling group, including rework and recovery. Queued jobs don't reserve a slot.
  slot: z.number().int().nonnegative().optional(),
  depth: z.number().int().min(1).max(2), revision: z.number().int().positive(),
  intent: z.string().length(64), updatedAt: timestamp,
  phase: z.enum(['queued', 'starting', 'running', 'waiting', 'review', 'blocked', 'accepting', 'accepted', 'stopped']),
  notice: z.enum(['pending', 'sent', 'attention']).optional(),
  lastReminderAt: timestamp.optional(),
  result: z.string().max(4096).optional(), resultTruncated: z.boolean().optional(), error: z.string().max(1024).optional(),
  through: timestamp.optional(), turnHandle: z.string().optional(),
  releasePending: z.boolean().optional(),
  takenOver: z.boolean().optional(),
  // A revision received in flight runs in the same Session, after the old receipt settles.
  next: text.optional(),
  // Bounded one-way progress reports waiting for an idle direct parent.
  reports: z.array(childReport).max(8).optional(),
});
const delivery = z.object({
  target: identity, requestId: key, revision: z.number().int().positive().optional(),
  createdAt: timestamp, text,
  sender: identity.optional(),
  senderName: z.string().min(1).max(240).optional(),
  // A single review continuation can cover several sibling results.
  reviews: z.array(owned).max(128).optional(),
  // Marks a one-way progress report from a running child to its direct parent.
  report: z.literal(true).optional(),
});
const journal = z.object({
  version: z.literal(1), jobs: z.array(item).max(4096), runs: z.array(delivery).max(256),
});
export type DelegationCommand = z.infer<typeof delegationCommand>;
export type DelegationSession = z.infer<typeof identity>;
export type DelegationJob = z.infer<typeof item>;
export type DelegationReport = z.infer<typeof childReport>;
export type DelegationDelivery = z.infer<typeof delivery>;
export type DelegationState = z.infer<typeof journal>;

const limit = 16 * 1024 * 1024;
export function sameSession(a: DelegationSession | undefined, b: DelegationSession | undefined) {
  return Boolean(a && b && a.id === b.id && a.recordId === b.recordId && a.sessionKey === b.sessionKey);
}

/** One serialized writer per Config. No runtime side effect before its intent commits. */
export class DelegationStore {
  private readonly file: string;
  private chain: Promise<unknown> = Promise.resolve();
  private state: DelegationState = { version: 1, jobs: [], runs: [] };
  private readonly changed: (before: DelegationState, after: DelegationState) => void;

  constructor(configDir: string, changed: (before: DelegationState, after: DelegationState) => void) {
    this.file = path.join(configDir, 'agent-delegations.json');
    this.changed = changed;
  }

  async load() {
    let data: string;
    try {
      const file = await fs.open(this.file, 'r');
      try {
        if ((await file.stat()).size > limit) throw new Error('Delegation journal exceeds capacity');
        data = await file.readFile('utf8');
      } finally { await file.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const next = journal.parse(JSON.parse(data));
    const jobs = new Map(next.jobs.map(job => [job.id, job]));
    if (jobs.size !== next.jobs.length || new Set(next.runs.map(run => run.target.id)).size !== next.runs.length
      || next.jobs.some(job => job.id === job.parent.id || (job.child && job.child.id !== job.id)
        || (job.depth === 1 ? job.parent.id !== job.root : !sameSession(jobs.get(job.parent.id)?.child, job.parent)))
      || next.runs.some(run => {
        if (run.report) {
          const senderJob = run.sender ? jobs.get(run.sender.id) : undefined;
          return Boolean(run.reviews?.length) || !senderJob
            || !sameSession(senderJob.child, run.sender) || !sameSession(senderJob.parent, run.target);
        }
        return !run.reviews?.length && !sameSession(jobs.get(run.target.id)?.child, run.target);
      })) {
      throw new Error('Invalid delegation journal identities');
    }
    this.state = next;
  }

  get current(): DelegationState { return this.state; }
  async idle() { await this.chain; }

  write<T>(edit: (next: DelegationState) => T): Promise<T> {
    const operation = this.chain.then(async () => {
      const before = this.state;
      const next = structuredClone(before);
      const result = edit(next);
      const encoded = JSON.stringify(next);
      if (encoded === JSON.stringify(before)) return result;
      if (Buffer.byteLength(JSON.stringify(next, null, 2)) > limit) throw new Error('Delegation journal capacity reached');
      journal.parse(next);
      if (!await atomicWriteJsonAsync(this.file, next, { mode: 0o600 })) {
        throw new Error('Delegation state was not saved');
      }
      this.state = next;
      this.changed(before, next);
      return result;
    });
    this.chain = operation.catch(() => {});
    return operation;
  }
}
