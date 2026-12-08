export interface SessionCuration {
  tags: string[];
  note: string;
  curatedUpdatedAt?: number;
}

export interface SessionDisplayPatch {
  pinned?: boolean;
  tags?: string[];
  addTags?: string[];
  removeTags?: string[];
  note?: string;
  clearCuration?: boolean;
}

export interface SessionCurationRecord {
  sessionTags?: unknown;
  sessionNote?: unknown;
  curatedUpdatedAt?: unknown;
}

export function normalizeSessionTag(value: unknown): string {
  if (typeof value !== 'string' || /[\p{Cc},]/u.test(value)) {
    throw new Error('Tags must be strings without commas or control characters');
  }
  const tag = value.trim().toLowerCase().replace(/\s+/gu, '-');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}._:/-]*$/u.test(tag) || [...tag].length > 32) {
    throw new Error('Tags must contain 1–32 letters, numbers, or . _ : / - characters');
  }
  return tag;
}

export function normalizeSessionTags(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Tags must be an array');
  const tags = [...new Set(value.map(normalizeSessionTag))];
  if (tags.length > 16) throw new Error('A session may have at most 16 tags');
  return tags;
}

export function normalizeSessionNote(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0')) {
    throw new Error('Note must be a string without NUL characters');
  }
  const note = value.replace(/\r\n?/g, '\n').trim();
  if ([...note].length > 2000) throw new Error('Note must contain at most 2000 characters');
  return note;
}

export function parseSessionDisplayPatch(value: unknown): SessionDisplayPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('A session display or curation field is required');
  }
  const body = value as Record<string, unknown>;
  const patch: SessionDisplayPatch = {};
  for (const field of ['pinned', 'clearCuration'] as const) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'boolean') throw new Error(`${field} must be a boolean`);
      patch[field] = body[field];
    }
  }
  for (const field of ['tags', 'addTags', 'removeTags'] as const) {
    if (body[field] !== undefined) patch[field] = normalizeSessionTags(body[field]);
  }
  if (body.note !== undefined) patch.note = normalizeSessionNote(body.note);
  if (!Object.keys(patch).length) throw new Error('A session display or curation field is required');
  return patch;
}

export function sessionCuration(record?: SessionCurationRecord | null): SessionCuration {
  return {
    tags: Array.isArray(record?.sessionTags) ? record.sessionTags.filter((tag): tag is string => typeof tag === 'string') : [],
    note: typeof record?.sessionNote === 'string' ? record.sessionNote : '',
    ...(typeof record?.curatedUpdatedAt === 'number' ? { curatedUpdatedAt: record.curatedUpdatedAt } : {}),
  };
}

export function applySessionCurationPatch(current: SessionCuration, patch: SessionDisplayPatch): SessionCuration {
  const base = patch.clearCuration ? { tags: [], note: '' } : current;
  const removed = new Set(patch.removeTags || []);
  const tags = normalizeSessionTags([...(patch.tags ?? base.tags), ...(patch.addTags || [])].filter(tag => !removed.has(tag)));
  return { tags, note: patch.note ?? base.note };
}

export function availableSessionTags(sessions: readonly { tags?: string[] }[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const session of sessions) {
    for (const name of new Set(session.tags || [])) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((first, second) => second.count - first.count || first.name.localeCompare(second.name));
}
