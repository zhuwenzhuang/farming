// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROJECT_ATTENTION_SCORE_MAX = void 0;
exports.projectWorkspaceFromAgentState = projectWorkspaceFromAgentState;
exports.sameProjectWorkspace = sameProjectWorkspace;
exports.agentIdleForBulkArchive = agentIdleForBulkArchive;
exports.agentTurnActiveFromState = agentTurnActiveFromState;
exports.agentUnreadVisible = agentUnreadVisible;
exports.PROJECT_ATTENTION_SCORE_MAX = 100;
function agentStateLike(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function sameOrDescendantPath(parent, candidate) {
    const normalizedParent = parent.replace(/\\/g, '/').replace(/\/+$/, '');
    const normalizedCandidate = candidate.replace(/\\/g, '/').replace(/\/+$/, '');
    return normalizedCandidate === normalizedParent
        || normalizedCandidate.startsWith(`${normalizedParent}/`);
}
function projectWorkspaceFromAgentState(value) {
    if (!agentStateLike(value))
        return '';
    const gitWorktree = agentStateLike(value.gitWorktree) ? value.gitWorktree : null;
    const projectWorkspace = String(value.projectWorkspace || '');
    const gitWorkspace = String(gitWorktree?.workspace || '');
    if (projectWorkspace && (!gitWorkspace || sameOrDescendantPath(gitWorkspace, projectWorkspace))) {
        return projectWorkspace;
    }
    return gitWorkspace || projectWorkspace || String(value.cwd || '');
}
function sameProjectWorkspace(a, b) {
    const left = projectWorkspaceFromAgentState(a).replace(/\\/g, '/').replace(/\/+$/, '');
    const right = projectWorkspaceFromAgentState(b).replace(/\\/g, '/').replace(/\/+$/, '');
    return left === right;
}
const BULK_ARCHIVE_SETTLED_ACP_STATES = new Set([
    'idle',
    'connected',
    'ready',
    'error',
    'closed',
    'stopped',
    'dead',
    'exited',
]);
function agentIdleForBulkArchive(value) {
    if (!agentStateLike(value))
        return false;
    if (value.status === 'pending')
        return false;
    if (value.followUp === true || value.pinned === true)
        return false;
    if (value.unread === true && value.attentionReason === 'manual-unread')
        return false;
    const delegation = agentStateLike(value.delegation) ? value.delegation : null;
    if (delegation && (Number(delegation.total) > 0 || delegation.takenOver === true))
        return false;
    const binding = agentStateLike(value.runtimeBinding) ? value.runtimeBinding : null;
    if (binding?.kind === 'acp') {
        if (!BULK_ARCHIVE_SETTLED_ACP_STATES.has(String(binding.state || '')))
            return false;
        const chatTurn = agentStateLike(value.chatTurn) ? value.chatTurn : null;
        if (chatTurn?.status === 'active'
            || chatTurn?.status === 'cancelling'
            || Boolean(chatTurn?.backgroundCommands))
            return false;
        if (Boolean(binding.pendingPermission)
            || Boolean(binding.pendingElicitation)
            || (Array.isArray(binding.pendingPermissions) && binding.pendingPermissions.length > 0)
            || (Array.isArray(binding.pendingElicitations) && binding.pendingElicitations.length > 0)
            || (Array.isArray(binding.activeElicitations) && binding.activeElicitations.length > 0)
            || Boolean(binding.detachedCommands)
            || Boolean(binding.scheduledTasks))
            return false;
        return true;
    }
    const observation = agentStateLike(value.runtimeObservation) ? value.runtimeObservation : null;
    const phase = String(observation?.phase || '');
    return phase === 'idle' || phase === 'exited';
}
function agentTurnActiveFromState(value) {
    if (!agentStateLike(value))
        return false;
    const observation = agentStateLike(value.runtimeObservation) ? value.runtimeObservation : null;
    const binding = agentStateLike(value.runtimeBinding) ? value.runtimeBinding : null;
    const phase = String(observation?.phase || '');
    return phase === 'working'
        || phase === 'waiting'
        || (phase === 'starting' && binding?.kind === 'terminal');
}
// Suppression only affects presentation. Waiting for a user decision stays actionable.
function agentUnreadVisible(value) {
    if (!agentStateLike(value) || value.unread !== true)
        return false;
    const phase = agentStateLike(value.runtimeObservation) ? value.runtimeObservation.phase : undefined;
    const work = agentStateLike(value.delegation) ? value.delegation : null;
    if (work && (work.parentId || work.total) && !work.needsAttention
        && value.attentionReason !== 'manual-unread' && phase !== 'waiting')
        return false;
    return phase !== 'working' && phase !== 'starting' && value.status !== 'pending';
}
