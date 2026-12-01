import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';

export const kanbanViewerPreference = z.object({ muted: z.boolean(), version: z.number().int().nonnegative() });
export const kanbanViewerPreferenceUpdate = z.object({
  muted: z.boolean(), expected_version: z.number().int().nonnegative(),
}).strict();
const preferenceStore = z.record(z.string(), z.record(z.string(), kanbanViewerPreference));
type Preference = z.output<typeof kanbanViewerPreference>;

export class KanbanPreferenceConflict extends Error {}

export class KanbanViewerPreferences {
  private readonly file: string;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(configDir: string) { this.file = path.join(configDir, 'kanban', 'viewer-preferences.json'); }

  private async readStore(): Promise<z.output<typeof preferenceStore>> {
    try { return preferenceStore.parse(JSON.parse(await readFile(this.file, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  }

  async read(scope: string): Promise<Record<string, Preference>> {
    return (await this.readStore())[scope] || {};
  }

  async set(scope: string, itemId: string, update: z.output<typeof kanbanViewerPreferenceUpdate>): Promise<Preference> {
    const input = kanbanViewerPreferenceUpdate.parse(update);
    const pending = this.writes.then(async () => {
      const store = await this.readStore();
      const reader = store[scope] || {};
      const current = reader[itemId];
      if ((current?.version || 0) !== input.expected_version)
        throw new KanbanPreferenceConflict('Kanban reader preference changed. Read the current preference before updating.');
      if (!current && Object.keys(reader).length >= 5000)
        throw new KanbanPreferenceConflict('A Kanban reader supports at most 5000 card preferences.');
      const next = { muted: input.muted, version: (current?.version || 0) + 1 };
      reader[itemId] = next;
      store[scope] = reader;
      await atomicWriteJsonAsync(this.file, store, { mode: 0o600 });
      return next;
    });
    this.writes = pending.catch(() => undefined);
    return pending;
  }
}
