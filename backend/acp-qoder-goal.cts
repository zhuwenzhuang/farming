import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeAgentGoal, type AgentGoal } from '../shared/agent-goal.js';
import { isSafeProviderSessionId } from './provider-session-id.cjs';

// Qoder CLI 1.1.89 has no goal metadata on session/update. Its /goal
// command commits the goal even when the interactive view cannot be opened
// over ACP. Read the exact session's provider-owned record, never write it.
// null = absent. undefined = cannot establish the state or ownership.
export async function readQoderGoal(home: string, cwd: string, sessionId: string): Promise<AgentGoal | null | undefined> {
  if (!home || !cwd || !isSafeProviderSessionId(sessionId)) return;
  try {
    const workspace = await fs.realpath(cwd);
    const project = workspace.replace(/[^A-Za-z0-9-]/g, '-');
    if (!project || project.length > 255) return;
    const file = path.join(home, 'projects', project, 'goals', sessionId + '.json');
    try {
      if (await fs.realpath(file) !== file) return;
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 256 * 1024) return;
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!value?.id || (value.ownerSessionId && value.ownerSessionId !== sessionId)
        || !['active', 'paused', 'complete'].includes(value.status)) return;
      return normalizeAgentGoal({ ...value, goalId: value.id, turnBudget: value.maxTurns }) ?? undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    }
  } catch { /* Unavailable provider home or workspace. */ }
}

export const qoderGoalObjective = (value: string) => value.trim().replace(/\s+/g, ' ');
