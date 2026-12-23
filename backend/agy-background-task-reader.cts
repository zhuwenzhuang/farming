import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';

export interface AgyBackgroundTaskReaderInput {
  home: string;
  sessionId: string;
  toolCallIds: readonly string[];
}

function readNativeAgyTaskIds({ home, sessionId, toolCallIds }: AgyBackgroundTaskReaderInput): Map<string, string> {
  const result = new Map<string, string>();
  const dbPath = join(realpathSync(home), 'conversations', `${sessionId}.db`);
  if (realpathSync(dbPath) !== dbPath || !lstatSync(dbPath).isFile()) return result;
  const selected = new Set(toolCallIds);
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 25 });

  function readField(value: Uint8Array, field: number): Uint8Array | null {
    let cursor = 0;
    let found: Uint8Array | null = null;
    function varint(maxBytes: number): number {
      let result = 0;
      for (let offset = 0; cursor < value.length && offset < maxBytes; offset++) {
        const byte = value[cursor++];
        result += (byte & 0x7f) * 2 ** (7 * offset);
        if ((byte & 0x80) === 0) return result;
      }
      throw new Error('Invalid protobuf varint');
    }
    while (cursor < value.length) {
      const tag = varint(5);
      const number = tag >>> 3;
      const wire = tag & 7;
      if (!number || tag > 0xffffffff) throw new Error('Invalid protobuf tag');
      if (number === field && (wire !== 2 || found)) throw new Error('Ambiguous protobuf field');
      if (wire === 0) {
        varint(10);
        continue;
      }
      const size = wire === 2 ? varint(5) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      const end = cursor + size;
      if (size < 0 || end > value.length) throw new Error('Invalid protobuf field');
      if (number === field) found = value.subarray(cursor, end);
      cursor = end;
    }
    return found;
  }

  try {
    db.exec('PRAGMA query_only = ON; BEGIN');
    if (db.prepare('SELECT cascade_id FROM trajectory_meta WHERE cascade_id = ? LIMIT 1').get(sessionId)?.cascade_id !== sessionId) {
      return result;
    }
    // agy persists command execution as step type 132 and RUNNING as status 2.
    // Bound both the result count and blob sizes before copying from SQLite.
    const rows = db.prepare(`
      SELECT CASE WHEN length(metadata) <= 32768 THEN metadata END AS metadata,
             CASE WHEN length(task_details) <= 4096 THEN task_details END AS task_details
      FROM steps
      WHERE step_type = 132 AND status = 2 AND task_details IS NOT NULL
      LIMIT 129
    `).all();
    if (rows.length > 128) return result;
    const seenCalls = new Set<string>();
    const seenTasks = new Map<string, string>();
    for (const row of rows) {
      if (!(row.metadata instanceof Uint8Array) || !(row.task_details instanceof Uint8Array)) return new Map();
      const call = readField(row.metadata, 4);
      const id = call && readField(call, 1);
      const name = call && readField(call, 2);
      const task = readField(row.task_details, 1);
      if (!id || !name || !task) return new Map();
      const toolName = Buffer.from(name).toString();
      if (toolName !== 'run_command' && toolName !== 'schedule' && toolName !== 'run_workflow') continue;
      const callId = Buffer.from(id).toString();
      const taskId = Buffer.from(task).toString();
      const prefix = `${sessionId}/`;
      if (!taskId.startsWith(prefix) || !/^task-[0-9]+$/.test(taskId.slice(prefix.length))) return new Map();
      const previousOwner = seenTasks.get(taskId);
      if (previousOwner !== undefined) result.delete(previousOwner);
      if (seenCalls.has(callId)) result.delete(callId);
      else if (previousOwner === undefined && selected.has(callId)) result.set(callId, taskId);
      seenCalls.add(callId);
      seenTasks.set(taskId, callId);
    }
    return result;
  } finally {
    db.close();
  }
}

if (parentPort) {
  try {
    parentPort.postMessage(readNativeAgyTaskIds(workerData as AgyBackgroundTaskReaderInput));
  } catch {
    parentPort.postMessage(new Map());
  }
}
