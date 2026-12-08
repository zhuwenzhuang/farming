import { availableSessionTags, normalizeSessionTag, sessionCuration, type SessionCurationRecord, type SessionDisplayPatch } from '../shared/session-curation.js';
import { canonicalProviderSessionKey, decodeProviderSessionKey, encodeProviderSessionKey } from '../shared/provider-session-identity.js';

export interface CurationStorePort {
  listDisplayRecords(): readonly (SessionCurationRecord & { providerSessionKey?: unknown })[];
  listSessions(): Promise<readonly { tags?: string[]; provider?: string; providerHomeId?: string; id?: string }[]>;
  setProviderSessionDisplayState(sessionKey: string, patch: SessionDisplayPatch): void;
  sessionExists?: (provider: string, sessionId: string, providerHomeId: string) => Promise<boolean>;
}

export async function manageSessionTags(service: CurationStorePort, body: Record<string, unknown>): Promise<unknown> {
  if (body.action === 'list') {
    const records = new Map(service.listDisplayRecords().map(record => [canonicalProviderSessionKey(record.providerSessionKey), record]));
    const sessions = await service.listSessions();
    return { tags: availableSessionTags(sessions.map(session => ({ tags: sessionCuration(records.get(canonicalProviderSessionKeyFromSession(session))).tags }))) };
  }
  if (body.action === 'rename' || body.action === 'delete') {
    const from = normalizeSessionTag(body.action === 'rename' ? body.from : body.tag);
    const to = body.action === 'rename' ? normalizeSessionTag(body.to) : '';
    let updated = 0;
    for (const record of service.listDisplayRecords()) {
      const key = canonicalProviderSessionKey(record.providerSessionKey);
      const { tags } = sessionCuration(record);
      if (!key || !tags.includes(from) || from === to) continue;
      service.setProviderSessionDisplayState(key, { tags: tags.flatMap(tag => tag === from ? (to ? [to] : []) : [tag]) });
      updated++;
    }
    return body.action === 'rename' ? { updated, from, to } : { updated, tag: from };
  }
  if (body.action === 'prune') {
    if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') throw new Error('dryRun must be a boolean');
    if (!service.sessionExists) throw new Error('Exact session inventory is unavailable; metadata was not pruned');
    const orphaned: Array<{ sessionKey: string; provider: string; providerHomeId: string; sessionId: string; tags: string[]; note: string }> = [];
    for (const record of service.listDisplayRecords()) {
      const identity = decodeProviderSessionKey(record.providerSessionKey);
      const curation = sessionCuration(record);
      if (!identity || (!curation.tags.length && !curation.note)) continue;
      if (!await service.sessionExists(identity.provider, identity.sessionId, identity.providerHomeId)) {
        orphaned.push({ sessionKey: canonicalProviderSessionKey(record.providerSessionKey), ...identity, tags: curation.tags, note: curation.note });
      }
    }
    if (!body.dryRun) {
      for (const item of orphaned) service.setProviderSessionDisplayState(item.sessionKey, { clearCuration: true });
    }
    return { dryRun: body.dryRun === true, orphaned, pruned: body.dryRun ? 0 : orphaned.length };
  }
  throw new Error('Expected tags action: list, rename, delete, or prune');
}

function canonicalProviderSessionKeyFromSession(session: { provider?: string; providerHomeId?: string; id?: string }): string {
  return encodeProviderSessionKey(session.provider || '', session.id || '', session.providerHomeId || 'default');
}
