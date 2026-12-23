import type { AcpEntry } from './acp-session-state.cjs';
import { readAgyBackgroundTaskIds } from './agy-conversation-store.cjs';

type Task = { entry: AcpEntry; attempts: number; nextReadAt: number; nativeId?: string };
const DISCOVERY_DELAYS_MS = [100, 400, 1500, 5000, 30000];

type Stop = { observe: (entry: AcpEntry) => void; close: () => void };

// The provider owns both execution and cancellation. Discover the command's live
// identity, recheck it at dispatch, then require the kill receipt and original exit.
export class AgyBackgroundTaskControl {
  private readonly tasks = new Map<string, Task>();
  private readonly stops = new Set<Stop>();
  private readonly dispatched = new Set<string>();
  private reading = false;
  private timer?: NodeJS.Timeout;
  private scheduledAt = Infinity;

  private readonly context: () => { home: string; sessionId: string; open: boolean };
  private readonly changed: () => void;
  private readonly readIds: typeof readAgyBackgroundTaskIds;

  constructor(context: AgyBackgroundTaskControl['context'], changed: () => void, readIds = readAgyBackgroundTaskIds) {
    this.context = context;
    this.changed = changed;
    this.readIds = readIds;
  }

  observe(entry: AcpEntry, command: boolean) {
    for (const stop of this.stops) stop.observe(entry);
    const id = String(entry.id);
    if (!command || entry.status !== 'in_progress') {
      this.tasks.delete(id);
      if (entry.status === 'completed' || entry.status === 'failed' || entry.status === 'cancelled') {
        this.dispatched.delete(id);
      }
      return;
    }
    const existing = this.tasks.get(id);
    if (existing) {
      // Rebind to the canonical ACP tool entry when a live update supersedes a
      // hydrated placeholder while preserving discovered nativeId and Stop state.
      existing.entry = entry;
      return;
    }
    this.tasks.set(id, { entry, attempts: 0, nextReadAt: Date.now() + DISCOVERY_DELAYS_MS[0] });
    this.scheduleRead();
  }

  /** Remove a task from live handle tracking without synthesizing an ACP exit
   *  status that could falsely settle or reject an in-flight Stop confirmation. */
  forget(callId: string) {
    if (!callId) return;
    this.tasks.delete(callId);
  }

  private scheduleRead() {
    if (this.reading || !this.context().open) return;
    let earliest = Infinity;
    for (const task of this.tasks.values()) if (!task.nativeId) earliest = Math.min(earliest, task.nextReadAt);
    if (earliest >= this.scheduledAt) return;
    clearTimeout(this.timer);
    this.scheduledAt = earliest;
    this.timer = setTimeout(() => { void this.discover(); }, Math.max(0, earliest - Date.now())).unref();
  }

  private async discover() {
    this.scheduledAt = Infinity;
    this.reading = true;
    try {
      const { home, sessionId, open } = this.context();
      if (!open) return;
      const missing = [...this.tasks.entries()].filter(([, task]) => !task.nativeId && task.nextReadAt <= Date.now()).slice(0, 128);
      if (!missing.length) return;
      for (const [, task] of missing) {
        task.attempts = Math.min(task.attempts + 1, DISCOVERY_DELAYS_MS.length - 1);
        task.nextReadAt = Date.now() + DISCOVERY_DELAYS_MS[task.attempts];
      }
      const ids = await this.readIds(home, sessionId, missing.map(([id]) => id));
      if (!this.context().open || this.context().sessionId !== sessionId) return;
      let changed = false;
      for (const [id, task] of missing) {
        const nativeId = ids.get(id);
        if (nativeId && this.tasks.get(id) === task) {
          task.nativeId = nativeId;
          changed = true;
        }
      }
      if (changed) this.changed();
    } catch {
      // Identity discovery is advisory. A failed read cannot authorize Stop.
    } finally {
      this.reading = false;
      this.scheduleRead();
    }
  }

  close() {
    clearTimeout(this.timer);
    for (const stop of this.stops) stop.close();
    this.tasks.clear();
    this.dispatched.clear();
  }

  descriptor(entry: AcpEntry) {
    const nativeId = this.nativeId(entry);
    if (!nativeId) return undefined;
    return {
      id: 'native-task:' + nativeId,
      taskReference: nativeId.slice(nativeId.lastIndexOf('/') + 1),
      stopMode: 'agent' as const,
      canStop: this.available(entry),
    };
  }

  private nativeId(entry: AcpEntry) {
    const task = this.tasks.get(String(entry.id));
    return task?.entry === entry ? task.nativeId : undefined;
  }

  entryFor(nativeId: string) {
    for (const task of this.tasks.values()) if (task.nativeId === nativeId) return task.entry;
    return undefined;
  }

  available(entry: AcpEntry) {
    const callId = String(entry.id);
    const task = this.tasks.get(callId);
    return task?.entry === entry && Boolean(task.nativeId) && !this.dispatched.has(callId);
  }

  async stop(entry: AcpEntry, dispatch: (text: string, beforeDispatch: () => void) => Promise<unknown>, timeoutMs: number) {
    const { home, sessionId } = this.context();
    const callId = String(entry.id);
    const expected = this.tasks.get(callId)?.nativeId;
    const ids = await this.readIds(home, sessionId, [callId]);
    const currentTask = this.tasks.get(callId);
    if (!expected || ids.get(callId) !== expected || !currentTask || !this.available(currentTask.entry) || !this.context().open) {
      throw new Error('The selected Antigravity task is no longer available');
    }
    let receipt = false;
    let exited = false;
    let observe!: (update: AcpEntry) => void;
    let close!: () => void;
    let timer!: ReturnType<typeof setTimeout>;
    const confirmation = new Promise<void>((resolve, reject) => {
      close = () => reject(new Error('Session closed before the stop was confirmed'));
      timer = setTimeout(() => reject(new Error('Antigravity did not confirm the selected task stopped; outcome unknown')), timeoutMs);
      observe = update => {
        if (update === entry || (update.type === 'tool' && String(update.id) === callId)) {
          if (update.status === 'completed') reject(new Error('The command finished before its stop was confirmed'));
          exited ||= update.status === 'failed' || update.status === 'cancelled';
        } else {
          const input = update.rawInput as { Action?: unknown; TaskId?: unknown } | undefined;
          if (input?.Action === 'kill' && input.TaskId === expected && !update._meta?.is_mcp_tool_call) {
            if (update.status === 'failed' || update.status === 'cancelled') {
              this.dispatched.delete(callId);
              reject(new Error('Antigravity could not stop the selected task'));
            }
            receipt ||= update.status === 'completed';
          }
        }
        if (receipt && exited) resolve();
      };
    });
    const stop = { observe, close };
    this.stops.add(stop);
    const beforeDispatch = () => {
      const taskNow = this.tasks.get(callId);
      if (!this.stops.has(stop) || !taskNow || !this.available(taskNow.entry) || !this.context().open) {
        throw new Error('The selected Antigravity task is no longer available');
      }
      this.dispatched.add(callId);
      this.changed();
    };
    try {
      // Acceptance of a chat message alone is insufficient. A successful
      // provider reply has no bearing on the two confirmations above.
      const request = dispatch(`Use manage_task with Action "kill" and TaskId ${JSON.stringify(expected)}. Stop only this task. Do not run shell commands or stop any other task.`, beforeDispatch);
      await Promise.race([confirmation, request.then(() => confirmation)]);
      if (!this.context().open) throw new Error('Session closed before the stop was confirmed');
      return { stopped: true };
    } finally {
      clearTimeout(timer);
      this.stops.delete(stop);
      if (this.context().open) this.changed();
    }
  }
}
