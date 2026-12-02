import path from 'node:path';

// Release Codex suppresses the first WebSocket retry notification, even for a
// multi-day Retry-After. Inspect only the pinned client's indexed, turn-scoped
// diagnostic. A quiet turn on its own supplies no evidence of rate limiting.
export function readCodexQuotaRetry(home, threadId, turnId, now) {
  if (!home || !path.isAbsolute(home) || !threadId || !turnId) return null;
  let db;
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    db = new DatabaseSync(path.join(home, 'logs_2.sqlite'), { readOnly: true, timeout: 0 });
    const rows = db.prepare(`SELECT ts, ts_nanos, target, substr(feedback_log_body, -768) AS detail
      FROM logs INDEXED BY idx_logs_thread_id_ts WHERE thread_id = ?
      ORDER BY ts DESC, ts_nanos DESC, id DESC LIMIT 32`).all(threadId);
    for (const row of rows) {
      if (row.target !== 'codex_core::responses_retry') continue;
      const match = /stream disconnected - retrying sampling request \((\d+)\/(\d+) in ([\d.]+)s\)\.\.\. turn_id=([^ ]+) retries=\d+ max_retries=\d+ sampling_error=.*\b429 Too Many Requests\b/.exec(row.detail);
      if (!match || match[4] !== turnId) continue;
      const observedAt = row.ts * 1000 + Math.floor(row.ts_nanos / 1e6);
      const retryAt = Math.round(observedAt + Number(match[3]) * 1000);
      if (!Number.isSafeInteger(retryAt) || retryAt <= now || retryAt > 8.64e15) return null;
      return { observedAt, retryAt, attempt: match[1], maxAttempts: match[2] };
    }
  } catch {
    // Diagnostic storage is optional. Native progress and errors stay authoritative.
  } finally {
    db?.close();
  }
  return null;
}

export function watchCodexQuotaRetry(current, publish) {
  let progressedAt = Date.now();
  let publishedAt = 0;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || Date.now() - progressedAt < 15_000) return;
    const turn = current();
    if (!turn) return;
    const retry = readCodexQuotaRetry(turn.home, turn.threadId, turn.turnId, Date.now());
    if (!retry || retry.observedAt < progressedAt || retry.observedAt <= publishedAt) return;
    busy = true;
    try {
      await publish({
        turnId: turn.turnId, willRetry: true, message: 'Model request rate limited (HTTP 429)',
        additionalDetails: `Attempt ${retry.attempt}/${retry.maxAttempts}. Next attempt: ${new Date(retry.retryAt).toISOString()}`,
      });
      publishedAt = retry.observedAt;
    } catch {
      // A closing connection cannot accept status updates.
    } finally {
      busy = false;
    }
  }, 15_000);
  timer.unref();
  return { progress() { progressedAt = Date.now(); }, close() { clearInterval(timer); } };
}
