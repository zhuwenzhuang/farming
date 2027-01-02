// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeDelegationIcon = normalizeDelegationIcon;
exports.isValidDelegationIcon = isValidDelegationIcon;
exports.isAgentStateWire = isAgentStateWire;
const chat_turn_state_js_1 = require("./chat-turn-state.js");
const SINGLE_RGI_EMOJI_RE = (() => {
    try {
        return new RegExp('^\\p{RGI_Emoji}$', 'v');
    }
    catch {
        return /^(?:[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?){0,7})$/u;
    }
})();
/**
 * Normalizes a delegated child icon option:
 * - `'auto'` -> `undefined` (explicit default slot icon)
 * - `'provider'` -> `'provider'`
 * - a single native RGI emoji (with optional VS16 upgrade for text-default pictographs) -> emoji string
 * - any other value -> `null` (invalid)
 */
function normalizeDelegationIcon(value) {
    if (typeof value !== 'string')
        return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 32 || /\s/.test(trimmed) || trimmed.includes('\uFE0E'))
        return null;
    const lower = trimmed.toLowerCase();
    if (lower === 'auto')
        return undefined;
    if (lower === 'provider')
        return 'provider';
    if (SINGLE_RGI_EMOJI_RE.test(trimmed))
        return trimmed;
    const first = trimmed.codePointAt(0);
    if (first !== undefined && first >= 0x2300 && SINGLE_RGI_EMOJI_RE.test(`${trimmed}\uFE0F`)) {
        return `${trimmed}\uFE0F`;
    }
    return null;
}
function isValidDelegationIcon(value) {
    return typeof value === 'string' && normalizeDelegationIcon(value) === value;
}
function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}
function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}
function goalSubmissionWire(value) {
    if (value === null)
        return true;
    const submission = record(value);
    const terminal = record(submission?.terminal);
    const acp = record(submission?.acp);
    return Boolean(submission
        && terminal
        && (terminal.kind === 'prompt'
            || (terminal.kind === 'command' && typeof terminal.prefix === 'string'))
        && acp?.kind === 'prompt');
}
function providerConversationForkCapabilityWire(value) {
    const capability = record(value);
    return Boolean(capability
        && typeof capability.supported === 'boolean'
        && (capability.strategy === null
            || capability.strategy === 'source-session'
            || capability.strategy === 'target-process')
        && Array.isArray(capability.worktreeModes)
        && capability.worktreeModes.every(mode => mode === 'same-worktree' || mode === 'new-worktree')
        && typeof capability.requiresRuntimeCapability === 'boolean'
        && (capability.supportsActiveTurn === undefined
            || typeof capability.supportsActiveTurn === 'boolean'));
}
function providerConversationForkWire(value) {
    const conversationFork = record(value);
    return Boolean(conversationFork
        && providerConversationForkCapabilityWire(conversationFork.terminal)
        && providerConversationForkCapabilityWire(conversationFork.acp));
}
function providerCapabilitiesWire(value) {
    const capabilities = record(value);
    return Boolean(capabilities
        && Array.isArray(capabilities.supportedRuntimes)
        && capabilities.supportedRuntimes.every(runtime => runtime === 'terminal' || runtime === 'acp')
        && typeof capabilities.runtimeSwitch === 'boolean'
        && (capabilities.contextWindow === undefined || typeof capabilities.contextWindow === 'boolean')
        && typeof capabilities.terminalProfile === 'boolean'
        && (capabilities.terminalReadingAnchor === undefined || typeof capabilities.terminalReadingAnchor === 'boolean')
        && (capabilities.terminalComposerInput === 'plain-text' || capabilities.terminalComposerInput === 'bracketed-paste')
        && typeof capabilities.slashCommandDiscovery === 'boolean'
        && typeof capabilities.goals === 'boolean'
        && goalSubmissionWire(capabilities.goalSubmission)
        && (capabilities.conversationFork === undefined
            || providerConversationForkWire(capabilities.conversationFork))
        && typeof capabilities.terminalSessionFork === 'boolean'
        && typeof capabilities.sessionFork === 'boolean'
        && (capabilities.chatRuntime === '' || capabilities.chatRuntime === 'acp')
        && typeof capabilities.supportsChat === 'boolean'
        && typeof capabilities.supportsSteer === 'boolean');
}
function runtimeBindingWire(value) {
    const binding = record(value);
    return Boolean(binding
        && (binding.kind === 'terminal'
            || (binding.kind === 'acp' && typeof binding.state === 'string')));
}
function runtimeObservationWire(value) {
    const observation = record(value);
    return Boolean(observation
        && ['codex', 'claude', 'shell', 'process', 'unknown'].includes(String(observation.kind || ''))
        && ['starting', 'working', 'waiting', 'idle', 'exited', 'unknown'].includes(String(observation.phase || ''))
        && ['authoritative', 'high', 'heuristic'].includes(String(observation.confidence || ''))
        && ['structured-runtime', 'shell-marker', 'terminal-observer'].includes(String(observation.source || ''))
        && typeof observation.observerVersion === 'string'
        && finiteNumber(observation.observedAt));
}
function validDelegation(value) {
    const state = record(value);
    return state && (state.parentId === undefined || (typeof state.parentId === 'string' && state.parentId.length > 0))
        && (state.stoppedParentId === undefined || (typeof state.stoppedParentId === 'string' && state.stoppedParentId.length > 0))
        && !(state.parentId !== undefined && state.stoppedParentId !== undefined)
        && (state.takenOver === undefined || typeof state.takenOver === 'boolean')
        && !(state.takenOver === true && state.stoppedParentId === undefined)
        && (state.slot === undefined || (Number.isSafeInteger(state.slot) && Number(state.slot) >= 0))
        && (state.icon === undefined || isValidDelegationIcon(state.icon))
        && !(state.icon !== undefined && state.parentId === undefined && state.stoppedParentId === undefined)
        && typeof state.needsAttention === 'boolean'
        && ['total', 'done', 'running', 'queued', 'review', 'blocked']
            .every(key => Number.isSafeInteger(state[key]) && Number(state[key]) >= 0);
}
function isAgentStateWire(value) {
    const agent = record(value);
    return Boolean(agent
        && typeof agent.id === 'string'
        && agent.id.length > 0
        && typeof agent.command === 'string'
        && typeof agent.cwd === 'string'
        && typeof agent.output === 'string'
        && (agent.delegation === undefined || validDelegation(agent.delegation))
        && (agent.followUp === undefined || typeof agent.followUp === 'boolean')
        && (agent.chatTurn == null || (0, chat_turn_state_js_1.isChatTurnState)(agent.chatTurn))
        && ['pending', 'running', 'stopped', 'dead'].includes(String(agent.status || ''))
        && typeof agent.isMain === 'boolean'
        && ['hot', 'warm', 'cool', 'cold'].includes(String(agent.activityLevel || ''))
        && finiteNumber(agent.lastActivity)
        && finiteNumber(agent.attentionScore)
        && typeof agent.isZombie === 'boolean'
        && providerCapabilitiesWire(agent.providerCapabilities)
        && runtimeBindingWire(agent.runtimeBinding)
        && runtimeObservationWire(agent.runtimeObservation));
}
