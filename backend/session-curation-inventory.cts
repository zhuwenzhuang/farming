import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { normalizeProvider, readPiSessionMetadata, resolvePiSessionSource } from './agent-session-history.cjs';
import { findDshSessionFileSync } from './dsh-session-store.cjs';
import { findCopilotSessionFileSync } from './copilot-session-store.cjs';
import { OfflineTranscriptError, readOfflineSessionTranscript } from './session-offline-transcript.cjs';

export async function exactCurationSessionExists(provider: string, sessionId: string, homePath: string): Promise<boolean> {
  if (!normalizeProvider(provider)) throw new Error('Unknown provider; metadata was not pruned');
  await fsp.access(homePath);
  if (provider === 'opencode') {
    try {
      await readOfflineSessionTranscript({ provider: 'opencode', sessionId, providerHomePath: homePath, providerHomeId: 'default', maxTurns: 1 });
      return true;
    } catch (caught) {
      if (caught instanceof OfflineTranscriptError && caught.status === 404 && caught.code === 'session_not_found') return false;
      throw caught;
    }
  }
  if (provider === 'agy') {
    for (const candidate of [path.join(homePath, 'conversations', `${sessionId}.db`), path.join(homePath, 'brain', sessionId)]) {
      try { await fsp.access(candidate); return true; }
      catch (caught) { if ((caught as NodeJS.ErrnoException).code !== 'ENOENT') throw caught; }
    }
    return false;
  }
  if (provider === 'dsh') {
    return findDshSessionFileSync(homePath, sessionId) !== null;
  }
  if (provider === 'copilot') {
    return findCopilotSessionFileSync(homePath, sessionId) !== null;
  }
  const piSource = provider === 'pi' ? await resolvePiSessionSource(homePath) : null;
  if (provider === 'pi' && !piSource) return false;
  const roots = provider === 'codex' ? ['sessions', 'archived_sessions'].map(root => path.join(homePath, root))
    : [piSource?.root || path.join(homePath, 'projects')];
  const deadline = Date.now() + 15_000;
  const pending = [...roots];
  while (pending.length) {
    if (Date.now() > deadline) throw new Error('Exact session scan timed out; metadata was not pruned');
    const directory = pending.pop();
    if (!directory) break;
    let entries;
    try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
    catch (caught) {
      if ((caught as NodeJS.ErrnoException).code === 'ENOENT' && roots.includes(directory)) continue;
      throw caught;
    }
    for (const entry of entries) {
      if (Date.now() > deadline) throw new Error('Exact session scan timed out; metadata was not pruned');
      if (entry.isDirectory()) pending.push(path.join(directory, entry.name));
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        if (provider === 'pi') {
          if ((await readPiSessionMetadata(path.join(directory, entry.name)))?.id === sessionId) return true;
        } else if (entry.name === `${sessionId}.jsonl` || (provider === 'codex' && entry.name.endsWith(`-${sessionId}.jsonl`))) return true;
      }
    }
  }
  return false;
}
