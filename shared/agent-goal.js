// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeAgentGoal = normalizeAgentGoal;
exports.sameAgentGoal = sameAgentGoal;
function normalizeAgentGoal(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return null;
    const raw = value;
    if (typeof raw.objective !== 'string' || !raw.objective.trim()
        || typeof raw.status !== 'string' || !raw.status.trim())
        return null;
    const goal = { objective: raw.objective.trim(), status: raw.status.trim() };
    if (typeof raw.goalId === 'string' && raw.goalId)
        goal.goalId = raw.goalId;
    if (typeof raw.lastReason === 'string' && raw.lastReason.trim())
        goal.lastReason = raw.lastReason.trim();
    if (typeof raw.iterations === 'number' && Number.isSafeInteger(raw.iterations) && raw.iterations >= 0)
        goal.turnsUsed = raw.iterations;
    for (const key of ['createdAt', 'tokenBudget', 'tokensUsed', 'timeUsedSeconds', 'timeBudgetSeconds', 'revision', 'turnsUsed', 'turnBudget']) {
        if (typeof raw[key] === 'number' && Number.isFinite(raw[key]) && raw[key] >= 0)
            goal[key] = raw[key];
    }
    return goal;
}
function sameAgentGoal(left, right) {
    return Boolean(left && right && left.objective === right.objective && left.goalId === right.goalId && left.createdAt === right.createdAt);
}
