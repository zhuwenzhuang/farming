// Generated from TypeScript. Do not edit.
"use strict";
/// <reference path="./app.types.d.ts" />
/// <reference path="./app-terminal.types.d.ts" />
/// <reference path="./app-history.types.d.ts" />
/// <reference path="./app-protocol.types.d.ts" />
/// <reference path="../../../src/types/terminal-replay.d.ts" />
function isDirectionKey(key) {
    return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}
let ws = null;
let wsReconnectTimer = null;
let state = null;
let agentStateGeneration = '';
let agentStateSequence = -1;
let agentStateResyncPending = false;
let agentStateSnapshotAgents = [];
let agentStateSnapshotDeadlineTimer = null;
let agentStateSnapshotCursor = null;
const acpSessionRevisionCursors = new Map();
let focusedAgentId = null;
let keyMap = {};
let agents = [];
let waitingForAgent = false;
let workspaceDirectoryPrompt = null;
let selectedAgentIndex = null;
let terminal = null;
let fitAddon = null;
let availableThemes = [];
let currentTheme = 'terminal';
let themeSettings = {};
let currentSessionSkin = null;
let currentSessionTitle = 'Agent Session';
let sessionClient = null;
let globalSettings = {
    workspace: '',
    workspaceHistory: [],
    defaultLaunchAgent: '',
    dangerouslySkipAgentPermissionsByDefault: false,
    crtSkinEffectsEnabled: true,
    crtDynamicHeatEnabled: false,
    crtContentFontSize: 14,
    crtTerminalFontSize: 15
};
let crtContentFontSizeSaveTimer = null;
let workspaceHistorySelection = -1;
let workspaceHistoryExpanded = false;
let pendingMainAgentLaunch = false;
let pendingAgentLaunchPrefill = null;
let crtNavigationKey = '';
let crtMainView = 'agents';
let didApplyAgentDeeplink = false;
let crtAgentDeeplinkFallbackPending = false;
let historyAgentSessions = [];
let historyLoading = false;
let historyError = '';
let historyActionPendingKey = '';
let pendingProviderSessionOpenAgentId = '';
let historyPage = 0;
let historyPageSize = 1;
let searchQuery = '';
let searchAgentSessions = [];
let searchLoading = false;
let searchError = '';
let searchSelectionIndex = 0;
let searchRequestSequence = 0;
let searchDebounceTimer = null;
let searchAbortController = null;
let searchActionPendingKey = '';
let crtAgentPage = 0;
let crtAgentPageSize = 1;
let crtAgentPageColumns = 1;
let crtAgentPageResizeFrame = null;
let dashboardRenderDeferred = false;
let lastCrtDashboardSignature = '';
let crtPreviewRenderTimer = null;
let crtPreviewRenderFrame = null;
const pendingCrtPreviewRenders = new Map();
const crtStructuredPreviewCache = new Map();
const crtStructuredPreviewTimers = new Map();
const crtStructuredPreviewReadQueue = [];
let crtStructuredPreviewReadsInFlight = 0;
let sessionRuntime = null;
let structuredSessionPoller = null;
let structuredSessionLoading = false;
let structuredSessionGeneration = 0;
let structuredSessionRenderedAt = '';
let structuredSessionSnapshot = null;
let structuredSessionControlsLoading = false;
let structuredSessionControlsRevision = '';
let structuredComposerMenu = '';
let structuredComposerMenuOpenerId = '';
let structuredComposerMenuFocusPending = false;
let structuredComposerConfigId = '';
let structuredComposerAttachments = [];
const structuredComposerHistory = new Map();
const structuredComposerPendingFollowUps = new Map();
const structuredComposerRequestIds = new Map();
let structuredComposerHistoryIndex = -1;
let structuredComposerCompositionEndAt = 0;
let structuredComposerRestoreFocusAfterInterrupt = false;
let runtimeSwitchPending = false;
let pendingRuntimeSwitchAgentId = '';
let pendingRuntimeSwitchMode = '';
let runtimeSwitchRequestSequence = 0;
let crtTerminalReplication = null;
const crtTerminalFenceReconciliationInFlight = new Set();
const globalSettingsSaveRevisions = new Map();
let globalSettingsSaveTail = Promise.resolve();
const terminalPreviewSnapshots = new Map();
const crtBrandPulseTimers = new Map();
const SESSION_LINK_LIMIT = 6;
// Replaced from shared/browser-protocol.ts by build-classic-browser-runtime.ts.
const CRT_PROTOCOL_VERSION = 23;
const CRT_AGENT_STATE_SNAPSHOT_PAGE_DEADLINE_MS = 30_000;
const CRT_PREVIEW_RENDER_INTERVAL_MS = 1000;
const CRT_STRUCTURED_PREVIEW_REFRESH_MS = 240;
const CRT_STRUCTURED_PREVIEW_MAX_CONCURRENT_READS = 2;
const CRT_STRUCTURED_PREVIEW_RETRY_DELAYS_MS = [750, 2_000, 5_000];
const CRT_AGENT_CARD_MIN_WIDTH = 200;
const CRT_AGENT_CARD_MIN_HEIGHT = 160;
const CRT_AGENT_GRID_GAP = 15;
const CRT_AGENT_GRID_PADDING = 20;
const CRT_SEARCH_DEBOUNCE_MS = 180;
const CRT_SEARCH_RESULT_LIMIT = 100;
const CRT_TERMINAL_CHECKPOINT_REQUEST_TIMEOUT_MS = 5_000;
const CRT_TERMINAL_CHECKPOINT_SCROLLBACK_STEPS = [200, 500, 1_000, 2_000, 5_000];
const CRT_SETTINGS_REQUEST_TIMEOUT_MS = 15_000;
const CRT_TERMINAL_RESIZE_SETTLE_MS = 250;
const CRT_TERMINAL_MIN_COLS = 40;
const CRT_TERMINAL_MIN_ROWS = 10;
function requireCrtAgentStateBridge() {
    const bridge = typeof window === 'undefined' ? null : window.FarmingAgentState;
    if (!bridge)
        throw new Error('Farming Agent state bridge is unavailable');
    return bridge;
}
function isCrtAgentStateMessageCandidate(value) {
    return value !== null
        && typeof value === 'object'
        && ('type' in value)
        && (value.type === 'state' || value.type === 'state-delta');
}
const CRT_AGENT_DISPLAY_NAMES = {
    agy: 'Antigravity',
    antigravity: 'Antigravity',
    dsh: 'DeepSeek Harness',
    deepseek: 'DeepSeek Harness',
    'deepseek-harness': 'DeepSeek Harness',
    copilot: 'GitHub Copilot',
    'github-copilot': 'GitHub Copilot',
    qwen: 'Qwen Code',
    pi: 'Pi',
    codex: 'Codex',
    opencode: 'OpenCode',
    qoder: 'Qoder',
    qodercli: 'Qoder',
    aider: 'Aider',
    'github-copilot-cli': 'GitHub Copilot CLI',
    claude: 'Claude Code',
    'amazon-q': 'Amazon Q',
    bash: 'bash',
    zsh: 'zsh'
};
const CRT_TITLE_STATUS_PREFIX_PATTERN = /^[\s*＊✳✱✲✶·•◇✋✦⏲\u2800-\u28FF]+/u;
const CRT_QODER_RUNTIME_TITLE_PATTERN = /^[◇✋✦⏲]/u;
const RUNTIME_PATHS = typeof window !== 'undefined' ? window.FarmingRuntimePaths : null;
const TERMINAL_REPLAY = (typeof window !== 'undefined' ? window.FarmingTerminalReplay : null);
const TERMINAL_ATTACHMENT_COORDINATOR = (typeof window !== 'undefined' ? window.FarmingTerminalAttachmentCoordinator : null);
function requiredRuntimePaths() {
    if (!RUNTIME_PATHS) {
        throw new Error('FarmingRuntimePaths must load before the CRT application');
    }
    return RUNTIME_PATHS;
}
function farmingApiPath(path) {
    return requiredRuntimePaths().apiPath(path);
}
function farmingWebSocketUrl() {
    return requiredRuntimePaths().webSocketUrl();
}
function findDirectionalNavigationIndex(rects, currentIndex, key, wrap = false) {
    if (!Array.isArray(rects) || rects.length === 0)
        return -1;
    if (currentIndex < 0 || currentIndex >= rects.length)
        return 0;
    const current = rects[currentIndex];
    const currentX = (current.left + current.right) / 2;
    const currentY = (current.top + current.bottom) / 2;
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
    const direction = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    rects.forEach((rect, index) => {
        if (index === currentIndex)
            return;
        const x = (rect.left + rect.right) / 2;
        const y = (rect.top + rect.bottom) / 2;
        const primaryDelta = horizontal ? x - currentX : y - currentY;
        if (primaryDelta * direction <= 1)
            return;
        const crossDelta = horizontal ? Math.abs(y - currentY) : Math.abs(x - currentX);
        const score = Math.abs(primaryDelta) + crossDelta * 2;
        if (score < bestScore) {
            bestScore = score;
            bestIndex = index;
        }
    });
    if (bestIndex >= 0 || !wrap || rects.length < 2)
        return bestIndex;
    const centers = rects.map((rect) => ({
        x: (rect.left + rect.right) / 2,
        y: (rect.top + rect.bottom) / 2,
    }));
    const primaryValues = centers.map((center) => horizontal ? center.x : center.y);
    if (Math.max(...primaryValues) - Math.min(...primaryValues) <= 1)
        return -1;
    const wrapEdge = direction > 0 ? Math.min(...primaryValues) : Math.max(...primaryValues);
    centers.forEach((center, index) => {
        if (index === currentIndex)
            return;
        const primary = horizontal ? center.x : center.y;
        const crossDelta = horizontal ? Math.abs(center.y - currentY) : Math.abs(center.x - currentX);
        const score = Math.abs(primary - wrapEdge) * 1000 + crossDelta;
        if (score < bestScore) {
            bestScore = score;
            bestIndex = index;
        }
    });
    return bestIndex;
}
function calculateCrtAgentPageLayout(availableWidth, availableHeight, itemCount) {
    const width = Math.max(0, Number(availableWidth) || 0);
    const height = Math.max(0, Number(availableHeight) || 0);
    const innerWidth = Math.max(0, width - CRT_AGENT_GRID_PADDING * 2);
    const innerHeight = Math.max(0, height - CRT_AGENT_GRID_PADDING * 2);
    const maxColumns = Math.max(1, Math.floor((innerWidth + CRT_AGENT_GRID_GAP) / (CRT_AGENT_CARD_MIN_WIDTH + CRT_AGENT_GRID_GAP)));
    const maxRows = Math.max(1, Math.floor((innerHeight + CRT_AGENT_GRID_GAP) / (CRT_AGENT_CARD_MIN_HEIGHT + CRT_AGENT_GRID_GAP)));
    const count = Math.max(0, Math.floor(Number(itemCount) || 0));
    const preferred = count <= 4
        ? { columns: 2, rows: 2 }
        : count <= 6
            ? { columns: 3, rows: 2 }
            : { columns: 3, rows: 3 };
    const columns = Math.min(preferred.columns, maxColumns);
    const rows = Math.min(preferred.rows, maxRows);
    return { columns, rows, pageSize: columns * rows };
}
function getCrtAgentPage(items, page, pageSize) {
    const source = Array.isArray(items) ? items : [];
    const size = Math.max(1, Math.floor(Number(pageSize) || 1));
    const totalPages = Math.max(1, Math.ceil(source.length / size));
    const currentPage = Math.max(0, Math.min(totalPages - 1, Math.floor(Number(page) || 0)));
    const start = currentPage * size;
    return {
        items: source.slice(start, start + size),
        page: currentPage,
        pageSize: size,
        totalItems: source.length,
        totalPages,
        start,
    };
}
function getCrtAgentVerticalPageTarget({ itemIndex, totalItems, pageSize, columns, key }) {
    const rawIndex = Number(itemIndex);
    const total = Math.max(0, Math.floor(Number(totalItems) || 0));
    const size = Math.max(1, Math.floor(Number(pageSize) || 1));
    const columnCount = Math.max(1, Math.floor(Number(columns) || 1));
    if (!Number.isFinite(rawIndex))
        return -1;
    const index = Math.floor(rawIndex);
    if (index < 0 || index >= total || (key !== 'ArrowUp' && key !== 'ArrowDown'))
        return -1;
    const page = Math.floor(index / size);
    const pageStart = page * size;
    const localIndex = index - pageStart;
    const pageItemCount = Math.min(size, total - pageStart);
    const row = Math.floor(localIndex / columnCount);
    const column = localIndex % columnCount;
    if (key === 'ArrowDown') {
        const lastRow = Math.ceil(pageItemCount / columnCount) - 1;
        const nextStart = pageStart + size;
        if (row !== lastRow || nextStart >= total)
            return -1;
        const nextCount = Math.min(size, total - nextStart);
        return nextStart + Math.min(column, nextCount - 1);
    }
    if (row !== 0 || page === 0)
        return -1;
    const previousStart = pageStart - size;
    const previousCount = Math.min(size, total - previousStart);
    const previousLastRowStart = Math.floor((previousCount - 1) / columnCount) * columnCount;
    const previousLastRowCount = previousCount - previousLastRowStart;
    return previousStart + previousLastRowStart + Math.min(column, previousLastRowCount - 1);
}
function findDefaultNewAgentIndex(agentOptions, preferredAgentName) {
    if (!Array.isArray(agentOptions) || agentOptions.length === 0)
        return -1;
    const preferredName = String(preferredAgentName || '').trim().toLowerCase();
    if (!preferredName)
        return 0;
    const preferredIndex = agentOptions.findIndex((agent) => (String(agent && agent.name || '').trim().toLowerCase() === preferredName));
    return preferredIndex >= 0 ? preferredIndex : 0;
}
// Mirrors shared/provider-session-identity.ts. CRT is bundled as a classic
// script and cannot import shared modules; test-provider-session-identity-codec
// asserts byte-identical output against the shared codec.
const CRT_PROVIDER_SESSION_V2_MARKER = '~2~';
const CRT_PROVIDER_RE = /^[a-z][a-z0-9_-]*$/;
const CRT_PROVIDER_HOME_ID_RE = /^[A-Za-z0-9._-]+$/;
function crtEncodeProviderSessionSegment(value) {
    return value.replace(/%/g, '%25').replace(/~/g, '%7E');
}
function crtDecodeProviderSessionSegment(segment) {
    const decoded = segment
        .replace(/%(25|7E)/g, (_match, code) => (code === '25' ? '%' : '~'))
        .trim();
    if (!decoded)
        return null;
    return crtEncodeProviderSessionSegment(decoded) === segment ? decoded : null;
}
function crtProviderSessionPayload(providerHomeId, sessionId) {
    return `${CRT_PROVIDER_SESSION_V2_MARKER}${crtEncodeProviderSessionSegment(providerHomeId)}`
        + `~${crtEncodeProviderSessionSegment(sessionId)}`;
}
function crtDecodeProviderSessionPayload(payload) {
    if (payload.startsWith(CRT_PROVIDER_SESSION_V2_MARKER)) {
        const segments = payload.slice(CRT_PROVIDER_SESSION_V2_MARKER.length).split('~');
        if (segments.length !== 2)
            return null;
        const providerHomeId = crtDecodeProviderSessionSegment(segments[0]);
        const sessionId = crtDecodeProviderSessionSegment(segments[1]);
        if (!providerHomeId || !sessionId)
            return null;
        if (!CRT_PROVIDER_HOME_ID_RE.test(providerHomeId))
            return null;
        return { providerHomeId, sessionId };
    }
    const homeMatch = /^home:([A-Za-z0-9._-]+):(.+)$/.exec(payload);
    const providerHomeId = homeMatch ? homeMatch[1] : 'default';
    const sessionId = String((homeMatch ? homeMatch[2] : payload) || '').trim();
    return sessionId ? { providerHomeId, sessionId } : null;
}
function crtAgentSessionKey(session) {
    const provider = String(session && session.provider || '').trim().toLowerCase();
    const sessionId = String(session && session.id || '').trim();
    const providerHomeId = String(session && session.providerHomeId || 'default').trim() || 'default';
    if (!sessionId || !CRT_PROVIDER_RE.test(provider) || !CRT_PROVIDER_HOME_ID_RE.test(providerHomeId))
        return '';
    return `agent-session:${provider}:${crtProviderSessionPayload(providerHomeId, sessionId)}`;
}
function crtCanonicalAgentSessionKey(key) {
    const match = /^agent-session:([^:]+):(.+)$/.exec(String(key || '').trim());
    if (!match)
        return '';
    const provider = String(match[1] || '').trim().toLowerCase();
    const payload = crtDecodeProviderSessionPayload(String(match[2] || '').trim());
    if (!provider || !payload)
        return '';
    return crtAgentSessionKey({ provider, id: payload.sessionId, providerHomeId: payload.providerHomeId });
}
// Explicit non-claim parser: it exposes the origin tuple a forked resume started
// from, for display only. Anything keyed by session must use the claim helper.
function crtResumedSessionFromSource(source) {
    const match = /^([a-z][a-z0-9_-]*)-history(-fork)?:(.+)$/.exec(String(source || ''));
    if (!match)
        return null;
    const payload = crtDecodeProviderSessionPayload(String(match[3] || '').trim());
    if (!payload)
        return null;
    return {
        provider: match[1],
        providerHomeId: payload.providerHomeId,
        sessionId: payload.sessionId,
        forked: match[2] === '-fork'
    };
}
// A fork starts a new Provider Session, so a fork source claims nothing.
function crtClaimedSessionFromSource(source) {
    const resumed = crtResumedSessionFromSource(source);
    if (!resumed || resumed.forked)
        return null;
    return {
        provider: resumed.provider,
        providerHomeId: resumed.providerHomeId,
        sessionId: resumed.sessionId
    };
}
function crtClaimedAgentSessionKey(agent) {
    const boundKey = crtCanonicalAgentSessionKey(agent.providerSessionKey);
    if (boundKey)
        return boundKey;
    const claimed = crtClaimedSessionFromSource(agent.source);
    return claimed ? crtAgentSessionKey({
        provider: claimed.provider,
        id: claimed.sessionId,
        providerHomeId: claimed.providerHomeId
    }) : '';
}
function crtHistoryItemResumeSession(item) {
    if (!item)
        return null;
    if (item.kind === 'session') {
        const provider = String(item.session.provider || '').trim().toLowerCase();
        const sessionId = String(item.session.id || '').trim();
        if (!provider || !sessionId)
            return null;
        return {
            provider,
            sessionId,
            providerHomeId: item.session.providerHomeId || 'default'
        };
    }
    if (item.kind === 'agent') {
        const provider = String(item.agent.providerSessionProvider || '').trim().toLowerCase();
        const sessionId = String(item.agent.providerSessionId || '').trim();
        if (provider && sessionId && item.agent.providerSessionTemporary !== true) {
            return {
                provider,
                sessionId,
                providerHomeId: item.agent.providerHomeId || 'default'
            };
        }
        return crtClaimedSessionFromSource(item.agent.source);
    }
    return crtClaimedSessionFromSource(item.entry.source);
}
function crtHistoryTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    const parsed = Date.parse(String(value || ''));
    return Number.isFinite(parsed) ? parsed : 0;
}
function crtHistoryItemUpdatedAt(item) {
    if (item.kind === 'session') {
        return Math.max(crtHistoryTimestamp(item.session.updatedAt), crtHistoryTimestamp(item.session.createdAt));
    }
    const source = item.kind === 'agent' ? item.agent : item.entry;
    return Math.max(source.archivedAt || 0, source.lastActivity || 0, source.startedAt || 0);
}
function crtHistoryItemResumeKey(item) {
    const resumed = crtHistoryItemResumeSession(item);
    return resumed
        ? `resume:${crtAgentSessionKey({ provider: resumed.provider, id: resumed.sessionId, providerHomeId: resumed.providerHomeId })}`
        : '';
}
function crtHistoryItemPriority(item) {
    if (item.kind === 'session')
        return 30;
    if (item.kind === 'agent')
        return 20;
    return 10;
}
function shouldReplaceCrtHistoryItem(current, candidate) {
    if (candidate.updatedAt !== current.updatedAt)
        return candidate.updatedAt > current.updatedAt;
    return crtHistoryItemPriority(candidate) > crtHistoryItemPriority(current);
}
function crtHistorySessionDisplayKey(item) {
    if (item.kind !== 'session')
        return '';
    const title = String(item.session.title || '').trim().toLowerCase();
    const workspace = String(item.session.workspace || item.session.cwd || '').trim().toLowerCase();
    const provider = String(item.session.provider || '').trim().toLowerCase();
    const home = String(item.session.providerHomeId || 'default').trim().toLowerCase();
    return title.length > 4 && workspace ? `${provider}:${home}:${workspace}:${title}` : '';
}
function buildCrtHistoryItems({ taskHistory = [], agents: agentRecords = [], sessions = [], mainPageSessionKeys = [] } = {}) {
    const liveAgents = agentRecords.filter((agent) => (agent.isMain !== true
        && isCrtLiveAgent(agent)));
    const claimedSessionKeys = new Set(liveAgents
        .map((agent) => crtClaimedAgentSessionKey(agent))
        .filter(Boolean));
    const mainPageKeys = new Set((Array.isArray(mainPageSessionKeys) ? mainPageSessionKeys : [])
        .map((key) => crtCanonicalAgentSessionKey(key))
        .filter(Boolean));
    const historySessions = sessions.filter((session) => {
        const key = crtAgentSessionKey(session);
        if (!key || claimedSessionKeys.has(key))
            return false;
        return session.archived === true || !mainPageKeys.has(key);
    });
    const historyCandidates = [
        ...taskHistory.map((entry) => ({ kind: 'run', historyKey: `run:${entry.id}`, entry })),
        ...agentRecords
            .filter((agent) => agent.isMain !== true && agent.archived === true)
            .map((agent) => ({ kind: 'agent', historyKey: `agent:${agent.id}`, agent })),
        ...historySessions.map((session) => ({ kind: 'session', historyKey: crtAgentSessionKey(session), session }))
    ];
    const candidates = historyCandidates.map((item) => ({
        ...item,
        updatedAt: crtHistoryItemUpdatedAt(item),
    }));
    const retained = [];
    const resumable = new Map();
    candidates.forEach((item) => {
        const resumeKey = crtHistoryItemResumeKey(item);
        if (!resumeKey) {
            retained.push(item);
            return;
        }
        const current = resumable.get(resumeKey);
        if (!current || shouldReplaceCrtHistoryItem(current, item))
            resumable.set(resumeKey, item);
    });
    const exactDedupe = [...retained, ...resumable.values()];
    const visualSessions = new Map();
    exactDedupe.forEach((item) => {
        const displayKey = crtHistorySessionDisplayKey(item);
        if (!displayKey)
            return;
        const current = visualSessions.get(displayKey);
        if (!current || shouldReplaceCrtHistoryItem(current, item))
            visualSessions.set(displayKey, item);
    });
    return exactDedupe
        .filter((item) => {
        const displayKey = crtHistorySessionDisplayKey(item);
        return !displayKey || visualSessions.get(displayKey) === item;
    })
        .sort((left, right) => right.updatedAt - left.updatedAt);
}
function buildCrtSearchResults({ query = '', agents: agentRecords = [], sessions = [], mainAgentId = '', projectNames = {} } = {}) {
    const normalizedQuery = String(query || '').trim().toLowerCase();
    if (!normalizedQuery)
        return [];
    const liveAgents = agentRecords.filter((agent) => (agent
        && agent.id !== mainAgentId
        && agent.isMain !== true
        && isCrtLiveAgent(agent)));
    const claimedSessionKeys = new Set(liveAgents
        .map((agent) => crtClaimedAgentSessionKey(agent))
        .filter(Boolean));
    const includesQuery = (values) => values.some((value) => (String(value || '').toLowerCase().includes(normalizedQuery)));
    const matchingAgents = liveAgents.filter((agent) => includesQuery([
        getCrtAgentTitle(agent),
        getCrtProjectName(agent, projectNames),
        agent.projectWorkspace,
        agent.cwd,
        agent.task,
        agent.command,
        agent.providerSessionTitle,
        agent.sessionTitle,
    ])).map((agent) => ({
        kind: 'agent',
        searchKey: `agent:${agent.id}`,
        agent,
    }));
    const matchingSessions = sessions.filter((session) => {
        const key = crtAgentSessionKey(session);
        if (!key || claimedSessionKeys.has(key))
            return false;
        const workspace = session.workspace || session.cwd || '';
        return includesQuery([
            session.title,
            session.providerName,
            session.provider,
            workspace,
            getCrtProjectName({ projectWorkspace: workspace }, projectNames),
        ]);
    }).map((session) => ({
        kind: 'session',
        searchKey: crtAgentSessionKey(session),
        session,
    }));
    return [...matchingAgents, ...matchingSessions];
}
function getCrtNavigationScope() {
    const sessionModal = document.getElementById('session-modal');
    if (sessionModal && sessionModal.classList.contains('active'))
        return sessionModal;
    const aboutModal = document.getElementById('crt-about-modal');
    if (aboutModal && aboutModal.classList.contains('active'))
        return aboutModal;
    const settingsModal = document.getElementById('settings-modal');
    if (settingsModal && settingsModal.classList.contains('active'))
        return settingsModal;
    const inputDialog = document.getElementById('input-dialog');
    if (inputDialog && inputDialog.classList.contains('active'))
        return inputDialog;
    const billingArea = document.getElementById('billing-area');
    if (billingArea && !billingArea.classList.contains('hidden'))
        return billingArea;
    const searchArea = document.getElementById('search-area');
    if (searchArea && !searchArea.classList.contains('hidden'))
        return searchArea;
    const historyArea = document.getElementById('history-area');
    if (historyArea && !historyArea.classList.contains('hidden'))
        return historyArea;
    return document.querySelector('.main-container');
}
function getCrtNavigationItems() {
    const scope = getCrtNavigationScope();
    if (!scope)
        return [];
    return Array.from(scope.querySelectorAll('[data-crt-nav-key]')).filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    });
}
function clearCrtNavigationSelection({ forget = true } = {}) {
    document.querySelectorAll('.crt-nav-selected').forEach((element) => {
        element.classList.remove('crt-nav-selected');
    });
    if (forget)
        crtNavigationKey = '';
}
function setCrtNavigationSelection(element) {
    if (!element)
        return false;
    clearCrtNavigationSelection({ forget: false });
    crtNavigationKey = element.dataset.crtNavKey || '';
    element.classList.add('crt-nav-selected');
    if (typeof element.focus === 'function')
        element.focus({ preventScroll: true });
    const scrollTarget = element.closest('#settings-modal .settings-panel') || element;
    if (typeof scrollTarget.scrollIntoView === 'function') {
        scrollTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return true;
}
function restoreCrtNavigationSelection() {
    if (!crtNavigationKey)
        return false;
    const element = getCrtNavigationItems().find((candidate) => candidate.dataset.crtNavKey === crtNavigationKey);
    return element ? setCrtNavigationSelection(element) : false;
}
function moveCrtNavigationSelection(key) {
    const scope = getCrtNavigationScope();
    const items = getCrtNavigationItems();
    if (!items.length)
        return false;
    const currentIndex = items.findIndex((element) => (element.classList.contains('crt-nav-selected') || element.dataset.crtNavKey === crtNavigationKey));
    if (currentIndex < 0) {
        const defaultItem = items.find((element) => element.dataset.crtNavDefault === 'true') || items[0];
        return setCrtNavigationSelection(defaultItem);
    }
    const rects = items.map((element) => element.getBoundingClientRect());
    const wrap = Boolean(scope && (scope.id === 'input-dialog'
        || scope.classList.contains('main-container')));
    const nextIndex = findDirectionalNavigationIndex(rects, currentIndex, key, wrap);
    return nextIndex >= 0 ? setCrtNavigationSelection(items[nextIndex]) : false;
}
function activateCrtNavigationSelection() {
    const item = getCrtNavigationItems().find((element) => element.classList.contains('crt-nav-selected'));
    if (!item)
        return false;
    if (item.matches('input, textarea, select')) {
        item.focus();
        return true;
    }
    item.click();
    return true;
}
let sessionSearchMatches = [];
let sessionSearchIndex = -1;
const MAX_WORKSPACE_HISTORY = 5;
const TERMINAL_THEME = {
    background: '#000d06',
    foreground: '#0ccc68',
    cursor: '#55f59b',
    cursorAccent: '#001409',
    selectionBackground: 'rgba(12, 204, 104, 0.3)',
    black: '#000000',
    red: '#087a42',
    green: '#0ccc68',
    yellow: '#45dc8c',
    blue: '#09683a',
    magenta: '#16a95f',
    cyan: '#2bd47e',
    white: '#87eeb1',
    brightBlack: '#07532f',
    brightRed: '#12a95e',
    brightGreen: '#55f59b',
    brightYellow: '#79f5ad',
    brightBlue: '#18a763',
    brightMagenta: '#4bdd91',
    brightCyan: '#70efaa',
    brightWhite: '#c5f8d9'
};
const TERMINAL_FONT_FAMILY = typeof window !== 'undefined' && window.FarmingTerminalBridge
    ? window.FarmingTerminalBridge.DEFAULT_FONT_FAMILY
    : '"JetBrains Mono", "SF Mono", Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Sarasa Mono SC", "PingFang SC", "Hiragino Sans GB", "Noto Sans Mono CJK SC", "Microsoft YaHei UI", monospace';
const DEFAULT_TERMINAL_FONT_SIZE = 15;
const DEFAULT_CONTENT_FONT_SIZE = 14;
const MIN_CONTENT_FONT_SIZE = 10;
const MAX_CONTENT_FONT_SIZE = 20;
const MIN_TERMINAL_FONT_SIZE = 10;
const MAX_TERMINAL_FONT_SIZE = 20;
const TERMINAL_SCROLLBACK = 5000;
const FARMING_CODE_THEME = {
    id: 'farming-code',
    displayName: 'Farming Code',
    description: 'Modern workspace for coding, files, review, and agent supervision'
};
const SESSION_MODAL_BRIDGE = (() => {
    if (typeof window !== 'undefined' && window.FarmingSessionModalBridge) {
        return window.FarmingSessionModalBridge;
    }
    if (typeof require === 'function') {
        try {
            return require('./session-modal-bridge.js');
        }
        catch {
            return null;
        }
    }
    return null;
})();
function isBrowserShortcut(event) {
    const pressed = event.key.toLowerCase();
    const isMac = navigator.platform.toLowerCase().includes('mac');
    const primary = isMac ? event.metaKey : event.ctrlKey;
    const wrongPrimary = isMac ? event.ctrlKey : event.metaKey;
    if (wrongPrimary || !primary) {
        if (!isMac && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && pressed === 'f4') {
            return true;
        }
        return false;
    }
    const noModifiers = !event.shiftKey && !event.altKey;
    const withShift = event.shiftKey && !event.altKey;
    const withAlt = event.altKey && !event.shiftKey;
    const baseKeys = isMac ? ['t', 'n', 'w', 'q', 'h', 'm', ','] : ['t', 'n', 'w', 'h'];
    const shiftKeys = isMac ? ['t', 'n', 'a', 'z', ']', '[', 'j', 'c'] : ['t', 'n', 'j', 'c'];
    const altKeys = isMac ? ['w'] : [];
    if (noModifiers && (baseKeys.includes(pressed) || /^[0-9]$/.test(event.key) || ['c', 'x', 'v'].includes(pressed))) {
        return true;
    }
    if (withShift && shiftKeys.includes(pressed)) {
        return true;
    }
    if (withAlt && altKeys.includes(pressed)) {
        return true;
    }
    return false;
}
function isPrimaryModifierPressed(event) {
    const isMac = navigator.platform.toLowerCase().includes('mac');
    return isMac ? event.metaKey : event.ctrlKey;
}
function isCopyShortcut(event) {
    return isPrimaryModifierPressed(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c';
}
function isPasteShortcut(event) {
    return isPrimaryModifierPressed(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v';
}
function disposeTerminal() {
    if (terminal) {
        terminal.dispose();
        terminal = null;
    }
    fitAddon = null;
}
function focusSessionTerminal() {
    if (terminal && typeof terminal.focus === 'function') {
        terminal.focus();
    }
}
function getDocumentSelectionText() {
    const selection = window.getSelection();
    return selection ? selection.toString() : '';
}
function getTerminalSelectionText() {
    if (!terminal || typeof terminal.getSelection !== 'function') {
        return '';
    }
    return normalizeTerminalSelectionText(terminal);
}
function normalizeTerminalSelectionText(terminalInstance) {
    const selection = terminalInstance && typeof terminalInstance.getSelection === 'function'
        ? terminalInstance.getSelection() || ''
        : '';
    const position = terminalInstance && typeof terminalInstance.getSelectionPosition === 'function'
        ? terminalInstance.getSelectionPosition()
        : null;
    const buffer = terminalInstance && terminalInstance.buffer ? terminalInstance.buffer.active : null;
    if (!position || !buffer || typeof buffer.getLine !== 'function') {
        return selection;
    }
    const rebuiltSelection = rebuildTerminalSelectionFromBuffer(position, buffer);
    if (rebuiltSelection !== null) {
        return rebuiltSelection;
    }
    if (!selection.includes('\n')) {
        return selection;
    }
    const ordered = getOrderedSelectionPosition(position);
    const startRow = ordered.start.y;
    return selection.split('\n').reduce((text, part, index) => {
        if (index === 0) {
            return part;
        }
        const currentLine = buffer.getLine(startRow + index);
        const separator = currentLine && currentLine.isWrapped ? '' : '\n';
        return `${text}${separator}${part}`;
    }, '');
}
function getOrderedSelectionPosition(position) {
    const start = { ...position.start };
    const end = { ...position.end };
    if (start.y > end.y || (start.y === end.y && start.x > end.x)) {
        return { start: end, end: start };
    }
    return { start, end };
}
function readTerminalLineSelectionText(line, startCol, endCol) {
    if (!line || typeof line.getCell !== 'function') {
        return null;
    }
    let text = '';
    const maxCol = Math.max(startCol, endCol);
    for (let col = Math.max(0, startCol); col <= maxCol; col += 1) {
        const cell = line.getCell(col);
        if (!cell)
            continue;
        if (typeof cell.getChars === 'function') {
            text += cell.getChars();
            continue;
        }
        const code = typeof cell.getCode === 'function' ? cell.getCode() : 0;
        if (code > 0) {
            text += String.fromCodePoint(code);
        }
    }
    return text.trimEnd();
}
function rebuildTerminalSelectionFromBuffer(position, buffer) {
    const ordered = getOrderedSelectionPosition(position);
    const rows = [];
    for (let row = ordered.start.y; row <= ordered.end.y; row += 1) {
        const line = buffer.getLine(row);
        const startCol = row === ordered.start.y ? ordered.start.x : 0;
        const fallbackEndCol = line ? line.length - 1 : ordered.end.x;
        const endCol = row === ordered.end.y ? ordered.end.x : fallbackEndCol;
        const text = readTerminalLineSelectionText(line, startCol, endCol);
        if (text === null) {
            return null;
        }
        const separator = row === ordered.start.y ? '' : line && line.isWrapped ? '' : '\n';
        rows.push(`${separator}${text}`);
    }
    return rows.join('');
}
function hasAnySelection() {
    return Boolean(getTerminalSelectionText() || getDocumentSelectionText());
}
function setClipboardText(event, text) {
    if (!event || !event.clipboardData || !text) {
        return false;
    }
    event.clipboardData.setData('text/plain', text);
    return true;
}
async function copyTerminalSelection() {
    const text = getTerminalSelectionText() || getDocumentSelectionText();
    if (!text) {
        return false;
    }
    if (fallbackCopyText(text)) {
        focusSessionTerminal();
        return true;
    }
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    }
    catch (error) {
        console.warn('Clipboard API copy failed, falling back:', error);
    }
    return false;
}
function fallbackCopyText(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    let copied = false;
    try {
        copied = document.execCommand('copy');
    }
    catch {
        copied = false;
    }
    textarea.remove();
    return copied;
}
function isCurrentCrtSession(agentId, sessionToken = null) {
    if (!agentId || focusedAgentId !== agentId)
        return false;
    const runtime = getSessionRuntime();
    return sessionToken === null || !runtime || runtime.isCurrentSession(agentId, sessionToken);
}
async function pasteTerminalText(text, agentId = focusedAgentId, sessionToken = null) {
    if (!text || !isCurrentCrtSession(agentId, sessionToken)) {
        return false;
    }
    const normalized = text.replace(/\r\n/g, '\n');
    if (terminal && typeof terminal.paste === 'function') {
        terminal.paste(normalized);
    }
    else {
        sendTerminalInput(normalized);
    }
    focusSessionTerminal();
    return true;
}
function isCrtNativeTerminalPasteTarget(target) {
    return Boolean(target
        && 'closest' in target
        && typeof target.closest === 'function'
        && target.closest('#terminal-output .xterm'));
}
async function pasteFromClipboard() {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
        return false;
    }
    const agentId = focusedAgentId;
    const runtime = getSessionRuntime();
    const sessionToken = runtime ? runtime.getSessionToken() : 0;
    if (!agentId)
        return false;
    try {
        const text = await navigator.clipboard.readText();
        return pasteTerminalText(text, agentId, sessionToken);
    }
    catch (error) {
        console.warn('Clipboard API paste failed:', error);
        return false;
    }
}
function getSessionClient() {
    if (!window.FarmingSessionBridge || !window.FarmingSessionBridge.createClient) {
        return null;
    }
    if (!sessionClient) {
        sessionClient = window.FarmingSessionBridge.createClient({
            getSocket: () => ws
        });
    }
    return sessionClient;
}
function normalizeCrtTerminalFontSize(value) {
    const fontSize = Number(value);
    if (!Number.isFinite(fontSize))
        return DEFAULT_TERMINAL_FONT_SIZE;
    return Math.min(MAX_TERMINAL_FONT_SIZE, Math.max(MIN_TERMINAL_FONT_SIZE, Math.round(fontSize)));
}
function normalizeCrtContentFontSize(value) {
    const fontSize = Number(value);
    if (!Number.isFinite(fontSize))
        return DEFAULT_CONTENT_FONT_SIZE;
    return Math.min(MAX_CONTENT_FONT_SIZE, Math.max(MIN_CONTENT_FONT_SIZE, Math.round(fontSize)));
}
function getCrtTerminalFontSize() {
    return normalizeCrtTerminalFontSize(normalizeCrtContentFontSize(globalSettings.crtContentFontSize) + 1);
}
async function createTerminalInstance(options = {}) {
    if (window.FarmingTerminalBridge && window.FarmingTerminalBridge.createInstance) {
        return window.FarmingTerminalBridge.createInstance({
            theme: {
                ...(currentSessionSkin && currentSessionSkin.terminalTheme
                    ? currentSessionSkin.terminalTheme
                    : TERMINAL_THEME),
                background: TERMINAL_THEME.background
            },
            fontSize: getCrtTerminalFontSize(),
            fontFamily: TERMINAL_FONT_FAMILY,
            cursorBlink: false,
            requireWebgl: true,
            onWebglContextLoss: () => {
                showCrtWebglFailure(new Error('The xterm WebGL context was lost. Close and reopen this terminal to restore it.'));
            },
            disableStdin: options.disableStdin === true,
            scrollback: TERMINAL_SCROLLBACK
        });
    }
    return null;
}
function isStoppedCrtSessionStatus(status) {
    return status === 'stopped' || status === 'dead';
}
function hasRetainedCrtTerminalCheckpoint(sessionView) {
    if (!sessionView)
        return false;
    const cols = Number(sessionView.previewCols ?? sessionView.cols);
    const rows = Number(sessionView.previewRows ?? sessionView.rows);
    return Boolean(typeof sessionView.runtimeEpoch === 'string'
        && sessionView.runtimeEpoch.trim().length > 0
        && typeof sessionView.outputSeq === 'number'
        && Number.isFinite(sessionView.outputSeq)
        && sessionView.outputSeq >= 0
        && typeof sessionView.stateRevision === 'number'
        && Number.isFinite(sessionView.stateRevision)
        && sessionView.stateRevision >= 0
        && Number.isFinite(cols)
        && cols > 0
        && Number.isFinite(rows)
        && rows > 0);
}
function classifyCrtTerminalCheckpointResponse(sessionView, fallbackStatus) {
    const fallback = typeof fallbackStatus === 'object' && fallbackStatus !== null && 'status' in fallbackStatus
        ? fallbackStatus.status
        : fallbackStatus;
    const status = (sessionView && 'status' in sessionView ? sessionView.status : undefined) || fallback || 'running';
    if (isStoppedCrtSessionStatus(status)) {
        return hasRetainedCrtTerminalCheckpoint(sessionView)
            ? 'stopped-checkpoint'
            : 'stopped-without-checkpoint';
    }
    return 'live-checkpoint';
}
function crtTerminalFailureDetail(agentOrStatus, actionText = '') {
    const status = typeof agentOrStatus === 'string'
        ? agentOrStatus
        : agentOrStatus?.status;
    const running = status === 'running' || status === 'pending';
    const prefix = running ? 'The Agent is still running.' : 'The Agent has stopped.';
    return actionText ? `${prefix} ${actionText}` : prefix;
}
function clearCrtTerminalNotices() {
    const terminalContainer = document.getElementById('terminal-output');
    if (!terminalContainer)
        return;
    terminalContainer.querySelector('.crt-webgl-error')?.remove();
    terminalContainer.querySelector('.crt-terminal-stopped')?.remove();
}
function showCrtTerminalStoppedNotice(sessionView, options = {}) {
    const terminalContainer = document.getElementById('terminal-output');
    if (!terminalContainer)
        return;
    clearCrtTerminalNotices();
    const hasScreen = options.hasScreen === true;
    const panel = document.createElement('div');
    panel.className = hasScreen ? 'crt-terminal-stopped has-screen' : 'crt-terminal-stopped';
    panel.dataset.testid = 'crt-terminal-stopped';
    const title = document.createElement('strong');
    title.textContent = sessionView?.status === 'dead' ? 'AGENT SESSION ENDED' : 'AGENT SESSION STOPPED';
    const message = document.createElement('span');
    message.textContent = hasScreen
        ? 'Showing retained terminal output in read-only mode.'
        : 'This Agent has stopped and has no retained terminal screen.';
    const detail = document.createElement('small');
    detail.textContent = 'Terminal is read-only. Close this session or resume it from History.';
    panel.append(title, message, detail);
    terminalContainer.appendChild(panel);
}
function showCrtTerminalFailure(titleText, error, detailText) {
    const terminalContainer = document.getElementById('terminal-output');
    if (!terminalContainer)
        return;
    clearCrtTerminalNotices();
    const panel = document.createElement('div');
    panel.className = 'crt-webgl-error';
    const title = document.createElement('strong');
    title.textContent = titleText;
    const message = document.createElement('span');
    message.textContent = error instanceof Error && error.message
        ? error.message
        : String(error || 'Terminal unavailable');
    const detail = document.createElement('small');
    detail.textContent = detailText;
    panel.append(title, message, detail);
    terminalContainer.appendChild(panel);
}
function showCrtWebglFailure(error) {
    const agent = state?.agents.find((candidate) => candidate.id === focusedAgentId);
    showCrtTerminalFailure('CRT WEBGL ERROR', error, crtTerminalFailureDetail(agent, 'Close and reopen this terminal after WebGL is available.'));
}
function showCrtProtocolMismatchNotice(titleText, messageText) {
    const existingPanel = document.getElementById('crt-protocol-notice');
    const panel = existingPanel || document.createElement('div');
    if (!existingPanel) {
        panel.id = 'crt-protocol-notice';
        panel.className = 'crt-protocol-notice';
        document.body.appendChild(panel);
    }
    panel.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = titleText;
    const message = document.createElement('span');
    message.textContent = messageText;
    panel.append(title, message);
}
function shouldUseLiveSessionText(agent) {
    return Boolean(agent && agent.sessionSource === 'live-text');
}
function getAgentDisplayText(agent) {
    if (!agent)
        return '';
    const text = stripAnsi(agent.previewText || agent.output || '');
    const decorativeLine = /^[\s▀▄─━═░▒▓█│┃┄┅┈┉┌┐└┘├┤┬┴┼╭╮╰╯]+$/u;
    const terminalChrome = /(?:Type your message or @path\/to\/file|\? for shortcuts|YOLO Shift\+Tab|Auto Model · ctx|Enjoy Off-Peak Discount|Try \/(?:effort|context-window))/i;
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !decorativeLine.test(line) && !terminalChrome.test(line))
        .join('\n');
}
function crtPreviewColor(index) {
    const ansi16 = [
        '#000000', '#cd3131', '#0dbc79', '#e5e510',
        '#2472c8', '#bc3fbc', '#11a8cd', '#c8c8c8',
        '#666666', '#f14c4c', '#23d18b', '#f5f543',
        '#3b8eea', '#d670d6', '#29b8db', '#ffffff'
    ];
    if (typeof index !== 'number' || !Number.isFinite(index) || index < 0)
        return '';
    if (index < ansi16.length)
        return ansi16[index];
    if (index <= 231) {
        const offset = index - 16;
        const levels = [0, 95, 135, 175, 215, 255];
        return `rgb(${levels[Math.floor(offset / 36)]}, ${levels[Math.floor((offset % 36) / 6)]}, ${levels[offset % 6]})`;
    }
    if (index <= 255) {
        const level = 8 + (index - 232) * 10;
        return `rgb(${level}, ${level}, ${level})`;
    }
    return `rgb(${(index >> 16) & 0xff}, ${(index >> 8) & 0xff}, ${index & 0xff})`;
}
function getCrtPreviewCellStyle(cell) {
    const attrs = cell && cell.attributes || 0;
    let color = crtPreviewColor(cell && cell.fg);
    let backgroundColor = crtPreviewColor(cell && cell.bg);
    if (attrs & 0x10) {
        [color, backgroundColor] = [backgroundColor || '#000000', color || '#0ccc68'];
    }
    return {
        color,
        backgroundColor,
        fontWeight: attrs & 0x01 ? 'bold' : '',
        fontStyle: attrs & 0x02 ? 'italic' : '',
        textDecoration: [attrs & 0x04 ? 'underline' : '', attrs & 0x40 ? 'line-through' : ''].filter(Boolean).join(' '),
        opacity: attrs & 0x20 ? '0' : (attrs & 0x08 ? '0.65' : '')
    };
}
function getCrtTerminalSnapshotRows(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.cells))
        return [];
    let lastMeaningfulRow = -1;
    snapshot.cells.forEach((cells, rowIndex) => {
        if (!Array.isArray(cells))
            return;
        const meaningful = cells.some((cell) => {
            if (!cell || cell.width === 0)
                return false;
            const attributes = cell.attributes || 0;
            const hasBackground = typeof cell.bg === 'number' && Number.isFinite(cell.bg) && cell.bg >= 0;
            return String(cell.char || '').trim() !== '' || hasBackground || Boolean(attributes & 0x10);
        });
        if (meaningful)
            lastMeaningfulRow = rowIndex;
    });
    const cursorRow = snapshot.cursorVisible === true && typeof snapshot.cursorY === 'number' && Number.isInteger(snapshot.cursorY)
        ? Math.min(snapshot.cells.length - 1, Math.max(0, snapshot.cursorY))
        : -1;
    const lastVisibleRow = Math.max(lastMeaningfulRow, cursorRow);
    return lastVisibleRow >= 0 ? snapshot.cells.slice(0, lastVisibleRow + 1) : [];
}
function renderCrtTerminalSnapshot(container, snapshot) {
    if (!container)
        return false;
    const rows = getCrtTerminalSnapshotRows(snapshot);
    if (rows.length === 0)
        return false;
    container.classList.add('terminal-snapshot');
    rows.forEach((cells) => {
        const row = document.createElement('div');
        row.className = 'terminal-snapshot-row';
        let currentSpan = null;
        let currentStyleKey = '';
        cells.forEach((cell) => {
            if (!cell || cell.width === 0)
                return;
            const style = getCrtPreviewCellStyle(cell);
            const styleKey = JSON.stringify(style);
            if (!currentSpan || styleKey !== currentStyleKey) {
                currentSpan = document.createElement('span');
                Object.assign(currentSpan.style, style);
                row.appendChild(currentSpan);
                currentStyleKey = styleKey;
            }
            currentSpan.appendChild(document.createTextNode(cell.char || ' '));
        });
        container.appendChild(row);
    });
    return true;
}
function crtStructuredPreviewStatus(agent, cached) {
    if (cached && cached.error && !cached.preview)
        return 'PREVIEW OFFLINE';
    if ((!cached || !cached.preview) && (!cached || cached.loading))
        return 'SYNCING';
    const status = String(structuredRuntimeStatus(agent) || 'idle').toUpperCase().replaceAll('-', ' ');
    if (status === 'WAITING FOR PERMISSION')
        return 'PERMISSION NEEDED';
    if (status === 'WAITING FOR INPUT')
        return 'INPUT NEEDED';
    return status;
}
function appendCrtStructuredPreviewLine(container, role, label, text) {
    if (!text)
        return;
    const line = document.createElement('div');
    line.className = `agent-chat-preview-line ${role}`;
    line.dataset.previewRole = role;
    const roleLabel = document.createElement('span');
    roleLabel.className = 'agent-chat-preview-role';
    roleLabel.textContent = label || '';
    const content = document.createElement('span');
    content.className = 'agent-chat-preview-text';
    content.textContent = text;
    line.append(roleLabel, content);
    container.appendChild(line);
}
function renderCrtStructuredPreview(output, agent) {
    output.classList.add('structured-preview');
    const cached = crtStructuredPreviewCache.get(agent.id) || null;
    const preview = cached && cached.preview;
    const runtimeStatus = String(structuredRuntimeStatus(agent) || '').toLowerCase();
    const active = ['connecting', 'working', 'waiting-for-permission', 'waiting-for-input', 'interrupting']
        .includes(runtimeStatus);
    const panel = document.createElement('div');
    panel.className = `agent-chat-preview${active ? ' active' : ''}`;
    panel.dataset.previewKind = 'chat';
    const meta = document.createElement('div');
    meta.className = 'agent-chat-preview-meta';
    const channel = document.createElement('span');
    channel.textContent = `CHAT / ${structuredRuntimeKind(agent)}`;
    const stateLabel = document.createElement('span');
    stateLabel.className = 'agent-chat-preview-state';
    const signal = document.createElement('i');
    signal.setAttribute('aria-hidden', 'true');
    const stateText = document.createElement('span');
    stateText.textContent = crtStructuredPreviewStatus(agent, cached);
    stateLabel.append(signal, stateText);
    meta.append(channel, stateLabel);
    panel.appendChild(meta);
    const trail = document.createElement('div');
    trail.className = 'agent-chat-preview-trail';
    panel.appendChild(trail);
    if (preview) {
        const messageLines = Array.isArray(preview.messageLines) && preview.messageLines.length > 0
            ? preview.messageLines
            : [
                { role: 'user', label: 'YOU', text: preview.userText },
                { role: 'assistant', label: 'AGENT', text: preview.assistantText },
            ];
        messageLines.forEach((line) => {
            appendCrtStructuredPreviewLine(trail, line.role, line.label, line.text);
        });
        if (active && preview.activityText && preview.activityText !== preview.assistantText) {
            appendCrtStructuredPreviewLine(trail, 'activity', 'NOW', preview.activityText);
        }
    }
    if (!trail.querySelector('.agent-chat-preview-line')) {
        const empty = document.createElement('div');
        empty.className = 'agent-chat-preview-empty';
        empty.textContent = cached && cached.error
            ? 'Conversation preview unavailable'
            : active ? 'Establishing conversation stream…' : 'Ready for the first message';
        trail.appendChild(empty);
    }
    output.replaceChildren(panel);
    scheduleCrtStructuredPreviewRefresh(agent);
}
function renderCrtAgentOutput(output, agent, { main = false } = {}) {
    output.classList.remove('structured-preview');
    if (isStructuredRuntimeAgent(agent)) {
        renderCrtStructuredPreview(output, agent);
        return;
    }
    const outputTail = document.createElement('div');
    outputTail.className = 'agent-output-tail';
    const cleanOutput = getAgentDisplayText(agent);
    if (!renderCrtTerminalSnapshot(outputTail, agent.previewSnapshot)) {
        outputTail.textContent = main
            ? cleanOutput.slice(-150) || 'No output yet...'
            : cleanOutput || 'No output yet...';
    }
    output.replaceChildren(outputTail);
}
function crtDashboardStateSignature(value) {
    if (!value || !Array.isArray(value.agents))
        return '';
    return JSON.stringify([
        value.mainAgentId || '',
        value.agents.map((agent) => [
            agent.id,
            agent.status,
            agent.activityLevel,
            agent.command,
            agent.customTitle,
            agent.adaptiveTitle,
            agent.providerSessionTitle,
            agent.sessionTitle,
            agent.cwd,
            agent.projectWorkspace,
            agent.unread === true,
            agent.pinned === true,
            agent.projectOrder,
            agent.pinnedOrder,
            agent.runtimeBinding?.kind || 'terminal',
        ]),
    ]);
}
function isCrtSessionOpen() {
    return typeof document !== 'undefined' && document.body.classList.contains('session-open');
}
function renderCrtDashboardIfNeeded(force = false) {
    if (!state)
        return false;
    if (!force && isCrtSessionOpen()) {
        dashboardRenderDeferred = true;
        return false;
    }
    const signature = crtDashboardStateSignature(state);
    if (!force && signature === lastCrtDashboardSignature)
        return false;
    dashboardRenderDeferred = false;
    renderState();
    return true;
}
function scheduleCrtRenderedStructuredPreviews() {
    if (typeof document === 'undefined' || !state)
        return;
    const currentState = state;
    document.querySelectorAll('#map-area .agent-block[data-agent-id], #main-agent-block[data-agent-id]')
        .forEach((block) => {
        const agent = currentState.agents.find((candidate) => candidate.id === block.dataset.agentId);
        if (agent)
            scheduleCrtStructuredPreviewRefresh(agent);
    });
}
function updateCrtAgentPreviewCard(agent) {
    if (typeof document === 'undefined' || !isCrtLiveAgent(agent))
        return false;
    const block = Array.from(document.querySelectorAll('[data-agent-id]'))
        .find((candidate) => candidate.dataset.agentId === agent.id);
    if (!block)
        return false;
    const isMain = block.id === 'main-agent-block';
    const header = block.querySelector('.agent-header');
    const status = block.querySelector('.agent-status');
    const output = block.querySelector('.agent-output');
    if (!header || !status || !output)
        return false;
    header.textContent = getCrtAgentTitle(agent);
    if (isMain) {
        status.textContent = `${agent.status} | ${agent.activityLevel}`;
    }
    else {
        const selected = block.classList.contains('crt-nav-selected');
        const activityClass = globalSettings.crtDynamicHeatEnabled === true ? agent.activityLevel : '';
        block.className = `agent-block ${activityClass} ${agent.status} ${isCrtAgentWorking(agent) ? 'working' : ''} ${agent.unread === true ? 'unread' : ''}`;
        if (selected)
            block.classList.add('crt-nav-selected');
        const projectName = getCrtProjectName(agent);
        status.textContent = [agent.status, agent.activityLevel, projectName].filter(Boolean).join(' | ');
    }
    renderCrtAgentOutput(output, agent, { main: isMain });
    lastCrtDashboardSignature = crtDashboardStateSignature(state);
    return true;
}
function flushCrtPreviewCardRenders() {
    const pending = Array.from(pendingCrtPreviewRenders.values());
    pendingCrtPreviewRenders.clear();
    if (pending.length === 0)
        return;
    if (isCrtSessionOpen()) {
        dashboardRenderDeferred = true;
        return;
    }
    pending.forEach(({ agent, previewChanged }) => {
        const currentState = state;
        const currentAgent = currentState && currentState.agents.find((candidate) => candidate.id === agent.id);
        if (!isCrtLiveAgent(currentAgent))
            return;
        // updateCrtAgentPreviewCard prepares a detached preview tree and swaps it
        // into the existing card atomically. Keeping that card stable avoids the
        // flash caused by rebuilding or overlaying every sampled frame.
        if (!updateCrtAgentPreviewCard(currentAgent)) {
            if (currentAgent.id !== currentState?.mainAgentId && !isCrtAgentOnCurrentPage(currentAgent.id)) {
                if (previewChanged)
                    pulseCrtBrandForAgent(agent.id);
                return;
            }
            renderCrtDashboardIfNeeded(true);
            return;
        }
    });
}
function flushCrtPreviewCardRendersOnFrame() {
    crtPreviewRenderTimer = null;
    if (crtPreviewRenderFrame !== null)
        return;
    crtPreviewRenderFrame = requestAnimationFrame(() => {
        crtPreviewRenderFrame = null;
        flushCrtPreviewCardRenders();
    });
}
function scheduleCrtPreviewCardRender(agent, previewChanged = false) {
    if (!isCrtLiveAgent(agent))
        return;
    const existing = pendingCrtPreviewRenders.get(agent.id);
    pendingCrtPreviewRenders.set(agent.id, {
        agent,
        previewChanged: Boolean(previewChanged || (existing && existing.previewChanged)),
    });
    if (!crtPreviewRenderTimer && crtPreviewRenderFrame === null) {
        crtPreviewRenderTimer = setTimeout(flushCrtPreviewCardRendersOnFrame, CRT_PREVIEW_RENDER_INTERVAL_MS);
    }
}
function crtCommandProgram(command) {
    const tokens = String(command || '').trim().split(/\s+/).filter(Boolean);
    let index = tokens[0] === 'env' ? 1 : 0;
    while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index]))
        index += 1;
    const executable = tokens[index] || '';
    return executable.split('/').pop() || '';
}
function crtAgentDisplayName(command) {
    const program = crtCommandProgram(command);
    return CRT_AGENT_DISPLAY_NAMES[program] || program || 'Agent';
}
function crtWorkspaceBasenames(agent) {
    return [agent && agent.cwd, agent && agent.projectWorkspace]
        .filter((value) => typeof value === 'string' && Boolean(value.trim()))
        .map((value) => value.replace(/[/\\]+$/, '').split(/[/\\]/).filter(Boolean).pop() || '')
        .filter(Boolean)
        .map((value) => value.toLowerCase());
}
function getCrtProjectName(agent, projectNames = globalSettings && globalSettings.projectNames) {
    const workspace = normalizeWorkspaceValue(agent && (agent.projectWorkspace || agent.cwd) || '');
    if (!workspace)
        return '';
    const workspaceKey = workspace.replace(/[/\\]+$/, '') || workspace;
    if (projectNames && typeof projectNames === 'object') {
        const configuredEntry = Object.entries(projectNames).find(([candidate]) => (normalizeWorkspaceValue(candidate).replace(/[/\\]+$/, '') || candidate) === workspaceKey);
        const configuredName = configuredEntry && typeof configuredEntry[1] === 'string'
            ? configuredEntry[1].trim()
            : '';
        if (configuredName)
            return configuredName;
    }
    return workspaceKey.split(/[/\\]/).filter(Boolean).pop() || workspace;
}
function crtTitleComparisonKey(title) {
    return String(title || '')
        .trim()
        .replace(/^[\s*＊✳✱✲✶·•:.◇✋✦⏲\u2800-\u28FF]+/u, '')
        .replace(/\s+/g, ' ')
        .toLowerCase();
}
function meaningfulCrtSessionTitle(title, agent) {
    const text = typeof title === 'string' ? title.trim() : '';
    if (!text)
        return '';
    const program = crtCommandProgram(agent && agent.command).toLowerCase();
    const displayName = crtAgentDisplayName(agent && agent.command).toLowerCase();
    if ((program === 'qoder' || program === 'qodercli') && CRT_QODER_RUNTIME_TITLE_PATTERN.test(text)) {
        return '';
    }
    const normalized = crtTitleComparisonKey(text);
    const genericTitles = new Set([
        program,
        displayName,
        `${program} session`,
        `${displayName} session`,
        'main agent',
        'farming'
    ].filter(Boolean));
    if (genericTitles.has(normalized) || crtWorkspaceBasenames(agent).includes(normalized)) {
        return '';
    }
    return text.replace(CRT_TITLE_STATUS_PREFIX_PATTERN, '').trim() || text;
}
function getCrtAgentTitle(agent) {
    if (!agent)
        return 'Agent';
    const customTitle = typeof agent.customTitle === 'string' ? agent.customTitle.trim() : '';
    if (customTitle)
        return customTitle;
    if (agent.isMain)
        return 'Main Agent';
    const adaptiveTitle = meaningfulCrtSessionTitle(agent.adaptiveTitle, agent);
    if (adaptiveTitle)
        return adaptiveTitle;
    if (/^[a-z]+-history(?:-fork)?:/.test(agent.source || '')) {
        const providerTitle = meaningfulCrtSessionTitle(agent.providerSessionTitle, agent);
        if (providerTitle)
            return providerTitle;
        const sessionTitle = meaningfulCrtSessionTitle(agent.sessionTitle, agent);
        if (sessionTitle)
            return sessionTitle;
        const taskTitle = meaningfulCrtSessionTitle(agent.task, agent);
        if (taskTitle)
            return taskTitle;
    }
    else if (agent.runtimeBinding?.kind !== 'acp') {
        const providerTitle = meaningfulCrtSessionTitle(agent.providerSessionTitle, agent);
        if (providerTitle)
            return providerTitle;
        const sessionTitle = meaningfulCrtSessionTitle(agent.sessionTitle, agent);
        if (sessionTitle)
            return sessionTitle;
    }
    return crtAgentDisplayName(agent.command);
}
function isCrtAgentWorking(agent) {
    if (!agent)
        return false;
    if (agent.status === 'pending')
        return true;
    if (agent.status !== 'running')
        return false;
    const terminalStatus = typeof agent.terminalStatus === 'object' && agent.terminalStatus !== null
        ? agent.terminalStatus
        : null;
    const activity = terminalStatus && terminalStatus.activity;
    if (activity === 'busy')
        return true;
    if (activity === 'idle' || activity === 'exited')
        return false;
    if (terminalStatus && terminalStatus.busy === true)
        return true;
    const runtime = agent.runtimeBinding || { kind: 'terminal' };
    if (runtime.kind === 'acp' &&
        ['working', 'waiting-for-permission', 'waiting-for-input', 'interrupting'].includes(runtime.state || '')) {
        return true;
    }
    return agent.terminalBusy === true;
}
function getCrtAgentReadPatch(agent) {
    if (!agent || agent.unread !== true)
        return null;
    const attentionSeq = Number.isFinite(agent.attentionSeq) ? Math.max(0, Number(agent.attentionSeq)) : 0;
    const readAttentionSeq = Number.isFinite(agent.readAttentionSeq) ? Math.max(0, Number(agent.readAttentionSeq)) : 0;
    return attentionSeq > readAttentionSeq
        ? { readAttentionSeq: attentionSeq }
        : { unread: false };
}
async function markCrtAgentReadIfNeeded(agent) {
    const patch = getCrtAgentReadPatch(agent);
    if (!patch)
        return;
    try {
        const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agent.id)}`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch)
        });
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        agent.unread = false;
        if (typeof patch.readAttentionSeq === 'number') {
            agent.readAttentionSeq = patch.readAttentionSeq;
        }
        renderCrtDashboardIfNeeded();
    }
    catch (error) {
        console.warn('Failed to mark CRT agent as read:', error instanceof Error ? error.message : error);
    }
}
function getCrtBrandPaneKey(agentId, currentState) {
    if (!agentId || !currentState || !Array.isArray(currentState.agents))
        return null;
    const agent = currentState.agents.find((candidate) => candidate.id === agentId);
    if (!agent)
        return null;
    if (agent.id === currentState.mainAgentId || agent.isMain)
        return 'main';
    const workers = currentState.agents.filter((candidate) => candidate.id !== currentState.mainAgentId && !candidate.isMain);
    const workerIndex = workers.findIndex((candidate) => candidate.id === agentId);
    if (workerIndex < 0)
        return null;
    return workerIndex % 2 === 0 ? 'worker-a' : 'worker-b';
}
function isCrtBrandAgentLive(agent) {
    return Boolean(agent && (agent.status === 'running' || agent.status === 'pending'));
}
function updateCrtBrandState(currentState) {
    const brand = document.getElementById('crt-brand-lockup');
    if (!brand || !currentState || !Array.isArray(currentState.agents))
        return;
    const paneLive = {
        main: false,
        'worker-a': false,
        'worker-b': false,
    };
    currentState.agents.forEach((agent) => {
        const paneKey = getCrtBrandPaneKey(agent.id, currentState);
        if (paneKey && isCrtBrandAgentLive(agent))
            paneLive[paneKey] = true;
    });
    Object.entries(paneLive).forEach(([paneKey, live]) => {
        brand.dataset[`${paneKey.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase())}Live`] = String(live);
        const pane = brand.querySelector(`[data-brand-pane="${paneKey}"]`);
        if (pane)
            pane.classList.toggle('is-live', live);
    });
}
function pulseCrtBrandForAgent(agentId) {
    const paneKey = getCrtBrandPaneKey(agentId, state);
    const brand = document.getElementById('crt-brand-lockup');
    const pane = paneKey && brand && brand.querySelector(`[data-brand-pane="${paneKey}"]`);
    if (!pane)
        return;
    const previousTimer = crtBrandPulseTimers.get(paneKey);
    if (previousTimer)
        clearTimeout(previousTimer);
    pane.classList.remove('is-signaling');
    void pane.getBoundingClientRect();
    pane.classList.add('is-signaling');
    crtBrandPulseTimers.set(paneKey, setTimeout(() => {
        pane.classList.remove('is-signaling');
        crtBrandPulseTimers.delete(paneKey);
    }, 600));
}
function normalizeSessionLink(rawUrl) {
    if (typeof rawUrl !== 'string') {
        return '';
    }
    let trimmed = rawUrl.trim();
    const trailingPunctuation = new Set(['.', ',', ';', '!', '?', '\u3002', '\uff0c', '\uff1b', '\uff01', '\uff1f']);
    while (trimmed.length > 0) {
        const lastChar = trimmed[trimmed.length - 1];
        if (trailingPunctuation.has(lastChar)) {
            trimmed = trimmed.slice(0, -1);
            continue;
        }
        if (lastChar === ')' || lastChar === ']') {
            const openChar = lastChar === ')' ? '(' : '[';
            const closeChar = lastChar;
            const openCount = (trimmed.match(new RegExp(`\\${openChar}`, 'g')) || []).length;
            const closeCount = (trimmed.match(new RegExp(`\\${closeChar}`, 'g')) || []).length;
            if (closeCount > openCount) {
                trimmed = trimmed.slice(0, -1);
                continue;
            }
        }
        break;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
        return '';
    }
    try {
        return new URL(trimmed).toString();
    }
    catch {
        return '';
    }
}
function extractSessionLinks(text, limit = SESSION_LINK_LIMIT) {
    if (typeof text !== 'string' || !text) {
        return [];
    }
    const matches = text.match(/https?:\/\/[^\s<>"']+/gi) || [];
    const seen = new Set();
    const links = [];
    matches.forEach((match) => {
        const normalized = normalizeSessionLink(match);
        if (!normalized || seen.has(normalized)) {
            return;
        }
        seen.add(normalized);
        links.push(normalized);
    });
    return links.slice(-limit);
}
function formatSelectionStatus(selectionPosition, selectionText = '') {
    if (!selectionPosition || !selectionPosition.start || !selectionPosition.end) {
        return 'No selection';
    }
    const charCount = typeof selectionText === 'string' ? selectionText.length : 0;
    const start = `${selectionPosition.start.y + 1}:${selectionPosition.start.x + 1}`;
    const end = `${selectionPosition.end.y + 1}:${selectionPosition.end.x + 1}`;
    return `Sel ${start} -> ${end}${charCount ? ` • ${charCount} chars` : ''}`;
}
function deriveSessionSearchMatchesFromLines(lines, query) {
    const normalizedQuery = typeof query === 'string' ? query.trim().toLowerCase() : '';
    if (!normalizedQuery) {
        return [];
    }
    const matches = [];
    lines.forEach((lineText, lineIndex) => {
        const normalizedLine = String(lineText || '').toLowerCase();
        let searchStart = 0;
        while (searchStart < normalizedLine.length) {
            const matchIndex = normalizedLine.indexOf(normalizedQuery, searchStart);
            if (matchIndex === -1) {
                break;
            }
            matches.push({
                line: lineIndex,
                startColumn: matchIndex,
                length: normalizedQuery.length,
                preview: String(lineText || '').trim(),
            });
            searchStart = matchIndex + Math.max(1, normalizedQuery.length);
        }
    });
    return matches;
}
function buildTerminalLineProjection(line) {
    if (!line || typeof line.length !== 'number' || typeof line.getCell !== 'function') {
        return { text: '', offsetToCell: [0] };
    }
    let text = '';
    const offsetToCell = [0];
    for (let column = 0; column < line.length; column += 1) {
        const cell = line.getCell(column);
        if (!cell) {
            continue;
        }
        const chars = typeof cell.getChars === 'function'
            ? cell.getChars()
            : (typeof cell.getCodepoint === 'function' && cell.getCodepoint() > 0
                ? String.fromCodePoint(cell.getCodepoint())
                : '');
        if (!chars) {
            continue;
        }
        const startOffset = text.length;
        text += chars;
        for (let offset = startOffset; offset < text.length; offset += 1) {
            offsetToCell[offset] = column;
        }
    }
    offsetToCell[text.length] = line.length;
    return { text, offsetToCell };
}
const CRT_READING_ANCHOR_LINE_COUNT = 3;
function crtReadingAnchorApi() {
    return window.FarmingReadingAnchors || null;
}
function crtManagesTerminalReadingAnchor(agentId) {
    return state?.agents.find((agent) => agent.id === agentId)
        ?.providerCapabilities?.terminalReadingAnchor !== false;
}
function crtTerminalVisibleBufferBase(currentTerminal) {
    if (!currentTerminal)
        return 0;
    if (typeof currentTerminal.getVisibleBufferBase === 'function') {
        return Math.max(0, Number(currentTerminal.getVisibleBufferBase()) || 0);
    }
    return Math.max(0, Number(currentTerminal.buffer && currentTerminal.buffer.active && currentTerminal.buffer.active.viewportY) || 0);
}
function crtLogicalTerminalLineAtRow(currentTerminal, row) {
    const buffer = currentTerminal && currentTerminal.buffer && currentTerminal.buffer.active;
    if (!buffer || typeof buffer.getLine !== 'function' || !Number.isFinite(row) || row < 0)
        return null;
    let startRow = row;
    while (startRow > 0 && buffer.getLine(startRow)?.isWrapped)
        startRow -= 1;
    let endRow = row;
    while (buffer.getLine(endRow + 1)?.isWrapped)
        endRow += 1;
    const lines = [];
    for (let index = startRow; index <= endRow; index += 1) {
        lines.push(buildTerminalLineProjection(buffer.getLine(index)).text.trimEnd());
    }
    return { startRow, endRow, text: lines.join('') };
}
function saveCrtTerminalReadingAnchor(agentId, currentTerminal = terminal) {
    const api = crtReadingAnchorApi();
    if (!api || !agentId || !currentTerminal)
        return;
    const key = api.agentKey(agentId, 'terminal');
    if (!crtManagesTerminalReadingAnchor(agentId)) {
        api.remove(key);
        return;
    }
    const buffer = currentTerminal.buffer && currentTerminal.buffer.active;
    const base = crtTerminalVisibleBufferBase(currentTerminal);
    const maxRow = Math.max(0, Number(buffer && buffer.length) || 0);
    if (!buffer || base >= maxRow - Math.max(1, Number(currentTerminal.rows) || 1)) {
        api.remove(key);
        return;
    }
    const firstLine = crtLogicalTerminalLineAtRow(currentTerminal, base);
    if (!firstLine)
        return;
    const lines = [];
    let row = firstLine.startRow;
    for (let index = 0; index < CRT_READING_ANCHOR_LINE_COUNT; index += 1) {
        const line = crtLogicalTerminalLineAtRow(currentTerminal, row);
        if (!line)
            break;
        lines.push(line.text);
        row = line.endRow + 1;
    }
    if (!lines.length)
        return;
    api.save({
        version: 1,
        surface: 'terminal',
        resource: { kind: 'agent', id: agentId },
        locator: { kind: 'terminal-lines', id: api.fingerprint(lines), lineCount: lines.length },
        position: { unit: 'row', value: Math.max(0, base - firstLine.startRow) },
    });
}
function restoreCrtTerminalReadingAnchor(agentId, currentTerminal = terminal) {
    const api = crtReadingAnchorApi();
    if (!api || !agentId || !currentTerminal)
        return false;
    const key = api.agentKey(agentId, 'terminal');
    if (!crtManagesTerminalReadingAnchor(agentId)) {
        api.remove(key);
        return false;
    }
    const anchor = api.read(key);
    if (!anchor || anchor.surface !== 'terminal')
        return false;
    const buffer = currentTerminal.buffer && currentTerminal.buffer.active;
    const lineCount = Math.max(1, Number(anchor.locator && anchor.locator.lineCount) || 1);
    const lastRow = Math.max(0, Number(buffer && buffer.length) || 0);
    let closest = null;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (let row = 0; row <= lastRow;) {
        const firstLine = crtLogicalTerminalLineAtRow(currentTerminal, row);
        if (!firstLine) {
            row += 1;
            continue;
        }
        const lines = [firstLine.text];
        let nextRow = firstLine.endRow + 1;
        for (let index = 1; index < lineCount; index += 1) {
            const line = crtLogicalTerminalLineAtRow(currentTerminal, nextRow);
            if (!line)
                break;
            lines.push(line.text);
            nextRow = line.endRow + 1;
        }
        if (lines.length === lineCount && api.fingerprint(lines) === anchor.locator.id) {
            const distance = Math.abs(firstLine.startRow - crtTerminalVisibleBufferBase(currentTerminal));
            if (distance < closestDistance) {
                closest = firstLine;
                closestDistance = distance;
            }
        }
        row = Math.max(row + 1, firstLine.endRow + 1);
    }
    if (!closest || typeof currentTerminal.scrollToLine !== 'function') {
        api.remove(key);
        currentTerminal.scrollToBottom?.();
        return false;
    }
    currentTerminal.scrollToLine(Math.min(closest.endRow, closest.startRow + Math.max(0, Number(anchor.position.value) || 0)));
    return true;
}
function saveCrtStructuredReadingAnchor(agentId) {
    const api = crtReadingAnchorApi();
    const container = document.getElementById('terminal-output');
    if (!api || !agentId || !container)
        return;
    const key = api.agentKey(agentId, 'chat');
    if (container.scrollHeight - container.scrollTop - container.clientHeight < 80) {
        api.remove(key);
        return;
    }
    const containerRect = container.getBoundingClientRect();
    const turn = Array.from(container.querySelectorAll('[data-reading-anchor-id]'))
        .find((candidate) => candidate.getBoundingClientRect().bottom > containerRect.top);
    if (!turn)
        return;
    const turnRect = turn.getBoundingClientRect();
    api.save({
        version: 1,
        surface: 'chat',
        resource: { kind: 'agent', id: agentId },
        locator: { kind: 'message', id: turn.dataset.readingAnchorId },
        position: { unit: 'fraction', value: Math.max(0, Math.min(1, (containerRect.top - turnRect.top) / Math.max(1, turnRect.height))) },
    });
}
function restoreCrtStructuredReadingAnchor(agentId) {
    const api = crtReadingAnchorApi();
    const container = document.getElementById('terminal-output');
    if (!api || !agentId || !container)
        return false;
    const key = api.agentKey(agentId, 'chat');
    const anchor = api.read(key);
    if (!anchor || anchor.surface !== 'chat')
        return false;
    const target = container.querySelector(`[data-reading-anchor-id="${CSS.escape(anchor.locator.id)}"]`);
    if (!target) {
        api.remove(key);
        container.scrollTop = container.scrollHeight;
        return false;
    }
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    container.scrollTop += targetRect.top + targetRect.height * anchor.position.value - containerRect.top;
    return true;
}
function collectWrappedLinkContext(buffer, row) {
    if (!buffer || typeof buffer.getLine !== 'function') {
        return null;
    }
    let startRow = row;
    while (startRow > 0) {
        const previousLine = buffer.getLine(startRow - 1);
        if (!previousLine || !previousLine.isWrapped) {
            break;
        }
        startRow -= 1;
    }
    const segments = [];
    let currentRow = startRow;
    while (true) {
        const line = buffer.getLine(currentRow);
        if (!line) {
            break;
        }
        const projection = buildTerminalLineProjection(line);
        segments.push({
            row: currentRow,
            text: projection.text,
            offsetToCell: projection.offsetToCell,
        });
        if (!line.isWrapped) {
            break;
        }
        currentRow += 1;
    }
    if (!segments.length) {
        return null;
    }
    let mergedText = '';
    const segmentOffsets = [];
    segments.forEach((segment) => {
        segmentOffsets.push(mergedText.length);
        mergedText += segment.text;
    });
    return { mergedText, segments, segmentOffsets };
}
function mapMergedOffsetToTerminalPosition(context, offset) {
    const clampedOffset = Math.max(0, Math.min(offset, context.mergedText.length));
    for (let index = context.segments.length - 1; index >= 0; index -= 1) {
        const segment = context.segments[index];
        const segmentStart = context.segmentOffsets[index];
        if (clampedOffset >= segmentStart) {
            const localOffset = Math.min(clampedOffset - segmentStart, segment.text.length);
            const cell = segment.offsetToCell[localOffset] ?? segment.offsetToCell[segment.offsetToCell.length - 1] ?? 0;
            return { x: cell, y: segment.row };
        }
    }
    return { x: 0, y: context.segments[0].row };
}
function createTerminalUrlLinkProvider(terminalInstance) {
    return {
        provideLinks(row, callback) {
            const buffer = terminalInstance.buffer.active;
            const context = collectWrappedLinkContext(buffer, row);
            if (!context || !context.mergedText) {
                callback(undefined);
                return;
            }
            const links = [];
            const matches = context.mergedText.matchAll(/https?:\/\/[^\s<>"']+/gi);
            for (const match of matches) {
                const normalized = normalizeSessionLink(match[0]);
                if (!normalized) {
                    continue;
                }
                const startOffset = match.index;
                const endOffset = startOffset + normalized.length;
                const start = mapMergedOffsetToTerminalPosition(context, startOffset);
                const end = mapMergedOffsetToTerminalPosition(context, endOffset);
                if (row < start.y || row > end.y) {
                    continue;
                }
                links.push({
                    text: normalized,
                    range: { start, end },
                    activate: () => {
                        window.open(normalized, '_blank', 'noopener,noreferrer');
                    },
                });
            }
            callback(links.length ? links : undefined);
        },
    };
}
function registerTerminalLinks(terminalInstance) {
    if (!terminalInstance || typeof terminalInstance.registerLinkProvider !== 'function') {
        return;
    }
    terminalInstance.registerLinkProvider(createTerminalUrlLinkProvider(terminalInstance));
}
function getTerminalBufferLines(terminalInstance) {
    const buffer = terminalInstance && terminalInstance.buffer ? terminalInstance.buffer.active : null;
    if (!buffer || typeof buffer.length !== 'number' || typeof buffer.getLine !== 'function') {
        return [];
    }
    const lines = [];
    for (let row = 0; row < buffer.length; row += 1) {
        const line = buffer.getLine(row);
        lines.push(line && typeof line.translateToString === 'function' ? line.translateToString(false) : '');
    }
    return lines;
}
function updateSessionTitleDisplay(title = currentSessionTitle) {
    currentSessionTitle = title || 'Agent Session';
    const titleNode = document.getElementById('session-title');
    if (titleNode) {
        titleNode.textContent = currentSessionTitle;
    }
}
function updateSessionSelectionStatus() {
    const statusNode = document.getElementById('session-selection-status');
    if (!statusNode) {
        return;
    }
    const selectionPosition = terminal && typeof terminal.getSelectionPosition === 'function'
        ? terminal.getSelectionPosition()
        : undefined;
    const selectionText = terminal && typeof terminal.getSelection === 'function'
        ? terminal.getSelection()
        : '';
    const statusText = formatSelectionStatus(selectionPosition, selectionText);
    statusNode.textContent = statusText;
    statusNode.classList.toggle('is-empty', statusText === 'No selection');
}
function updateSessionSearchStatus(text = 'No search') {
    const statusNode = document.getElementById('session-search-status');
    if (!statusNode) {
        return;
    }
    statusNode.textContent = text;
    statusNode.classList.toggle('is-empty', text === 'No search' || text === 'No matches');
}
function applyCurrentSearchMatch({ selectLine = false } = {}) {
    if (!terminal || sessionSearchIndex < 0 || sessionSearchIndex >= sessionSearchMatches.length) {
        updateSessionSearchStatus(sessionSearchMatches.length ? 'No active match' : 'No matches');
        return;
    }
    const match = sessionSearchMatches[sessionSearchIndex];
    terminal.scrollToLine(match.line);
    if (selectLine && typeof terminal.selectLines === 'function') {
        terminal.selectLines(match.line, match.line);
    }
    else if (typeof terminal.select === 'function') {
        terminal.select(match.startColumn, match.line, Math.max(1, match.length));
    }
    updateSessionSearchStatus(`Match ${sessionSearchIndex + 1}/${sessionSearchMatches.length} • L${match.line + 1}`);
    updateSessionSelectionStatus();
}
function refreshSessionSearchMatches({ preserveIndex = false } = {}) {
    const searchInput = document.getElementById('session-search-input');
    const query = searchInput ? searchInput.value : '';
    sessionSearchMatches = deriveSessionSearchMatchesFromLines(getTerminalBufferLines(terminal), query);
    if (!sessionSearchMatches.length) {
        sessionSearchIndex = -1;
        if (terminal && typeof terminal.clearSelection === 'function') {
            terminal.clearSelection();
        }
        updateSessionSearchStatus(query.trim() ? 'No matches' : 'No search');
        updateSessionSelectionStatus();
        return;
    }
    sessionSearchIndex = preserveIndex && sessionSearchIndex >= 0
        ? Math.min(sessionSearchIndex, sessionSearchMatches.length - 1)
        : 0;
    applyCurrentSearchMatch();
}
function navigateSessionSearchMatch(direction) {
    if (!sessionSearchMatches.length) {
        refreshSessionSearchMatches();
        return;
    }
    sessionSearchIndex = (sessionSearchIndex + direction + sessionSearchMatches.length) % sessionSearchMatches.length;
    applyCurrentSearchMatch();
}
function setupSessionSearchControls() {
    const searchInput = document.getElementById('session-search-input');
    const prevButton = document.getElementById('session-search-prev');
    const nextButton = document.getElementById('session-search-next');
    const lineButton = document.getElementById('session-search-line');
    if (!searchInput || searchInput.dataset.bound === 'true') {
        return;
    }
    searchInput.dataset.bound = 'true';
    searchInput.addEventListener('input', () => {
        refreshSessionSearchMatches();
    });
    searchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            navigateSessionSearchMatch(event.shiftKey ? -1 : 1);
        }
    });
    prevButton.addEventListener('click', () => navigateSessionSearchMatch(-1));
    nextButton.addEventListener('click', () => navigateSessionSearchMatch(1));
    lineButton.addEventListener('click', () => applyCurrentSearchMatch({ selectLine: true }));
}
function resetSessionUiState() {
    sessionSearchMatches = [];
    sessionSearchIndex = -1;
    const searchInput = document.getElementById('session-search-input');
    if (searchInput) {
        searchInput.value = '';
    }
    updateSessionSearchStatus('No search');
    updateSessionSelectionStatus();
}
function refreshSessionTerminalUi({ preserveSearchIndex = false } = {}) {
    const searchInput = document.getElementById('session-search-input');
    if (searchInput && searchInput.value.trim()) {
        refreshSessionSearchMatches({ preserveIndex: preserveSearchIndex });
        return;
    }
    updateSessionSearchStatus('No search');
    updateSessionSelectionStatus();
}
function deriveSessionTextPatch(fullText, previousLength = 0, forceReplace = false) {
    if (typeof fullText !== 'string') {
        return {
            mode: 'noop',
            text: '',
            nextLength: previousLength
        };
    }
    if (forceReplace || fullText.length < previousLength) {
        return {
            mode: 'replace',
            text: fullText,
            nextLength: fullText.length
        };
    }
    if (fullText.length > previousLength) {
        return {
            mode: 'append',
            text: fullText.slice(previousLength),
            nextLength: fullText.length
        };
    }
    return {
        mode: 'noop',
        text: '',
        nextLength: previousLength
    };
}
function replaceTerminalOutput(terminalInstance, text) {
    if (!terminalInstance)
        return;
    if (typeof terminalInstance.reset === 'function') {
        terminalInstance.reset();
    }
    else if (typeof terminalInstance.clear === 'function') {
        terminalInstance.clear();
    }
    if (text && typeof terminalInstance.write === 'function') {
        terminalInstance.write(text);
    }
}
function normalizeSessionViewPayload(payload, fallbackAgent = null) {
    const session = (payload && typeof payload.session === 'object' && payload.session !== null
        ? payload.session
        : {});
    return {
        agentId: session.agentId || (fallbackAgent && fallbackAgent.id) || null,
        command: session.command || (fallbackAgent && fallbackAgent.command) || '',
        cwd: session.cwd || (fallbackAgent && fallbackAgent.cwd) || '',
        status: session.status || (fallbackAgent && fallbackAgent.status) || 'running',
        sessionSource: session.sessionSource || (fallbackAgent && fallbackAgent.sessionSource) || 'buffer',
        output: typeof session.output === 'string' ? session.output : ((fallbackAgent && fallbackAgent.output) || ''),
        renderOutput: typeof session.renderOutput === 'string' ? session.renderOutput : '',
        renderedScrollback: Number.isFinite(session.renderedScrollback) ? session.renderedScrollback : 0,
        runtimeEpoch: typeof session.runtimeEpoch === 'string' ? session.runtimeEpoch : '',
        outputSeq: Number.isFinite(session.outputSeq) ? session.outputSeq : null,
        stateRevision: Number.isFinite(session.stateRevision) ? session.stateRevision : null,
        scrollbackAvailable: Number.isFinite(session.scrollbackAvailable) ? session.scrollbackAvailable : 0,
        previewCols: Number.isFinite(session.previewCols) ? session.previewCols : null,
        previewRows: Number.isFinite(session.previewRows) ? session.previewRows : null,
        previewText: typeof session.previewText === 'string' ? session.previewText : ((fallbackAgent && fallbackAgent.previewText) || ''),
        previewSnapshot: session.previewSnapshot && typeof session.previewSnapshot === 'object'
            ? session.previewSnapshot
            : ((fallbackAgent && fallbackAgent.previewSnapshot) || null),
        isMain: typeof session.isMain === 'boolean' ? session.isMain : Boolean(fallbackAgent && fallbackAgent.isMain),
        activityLevel: session.activityLevel || (fallbackAgent && fallbackAgent.activityLevel) || 'cold',
        lastActivity: session.lastActivity || (fallbackAgent && fallbackAgent.lastActivity) || null,
        startedAt: session.startedAt || null,
        exitedAt: session.exitedAt || null
    };
}
function createCrtTerminalReplication(agentId, { initialFocusPending = false } = {}) {
    const attachment = new TERMINAL_ATTACHMENT_COORDINATOR(TERMINAL_REPLAY);
    attachment.beginAttachment();
    return {
        agentId,
        pendingFocus: initialFocusPending ? 'open' : null,
        lastResizeCols: null,
        lastResizeRows: null,
        pendingFitResize: null,
        fitResizeTimer: null,
        applyingLocalResize: false,
        attachment,
        checkpointInFlight: false,
        checkpointScrollbackAvailable: 0,
        checkpointScrollbackDesired: CRT_TERMINAL_CHECKPOINT_SCROLLBACK_STEPS[0],
        checkpointScrollbackInstalled: 0,
        checkpointAbortController: null,
        checkpointRetryTimer: null,
        installInProgress: false,
        pendingCheckpoint: null,
        writeInProgress: false,
        disposed: false
    };
}
function settleCrtTerminalFocus(replication, terminalInstance = terminal) {
    if (!replication || replication.disposed || !replication.pendingFocus)
        return false;
    const pending = replication.pendingFocus;
    replication.pendingFocus = null;
    const modal = document.getElementById('session-modal');
    if (!modal || !modal.classList.contains('active') || !terminalInstance)
        return false;
    const activeElement = document.activeElement;
    if (activeElement?.matches?.('#terminal-output .xterm-helper-textarea'))
        return true;
    if (pending === 'restore' && activeElement && activeElement !== document.body)
        return false;
    if (activeElement
        && modal.contains(activeElement)
        && activeElement.matches('button, input, textarea, select, [contenteditable="true"]'))
        return false;
    if (hasAnySelection())
        return false;
    terminalInstance.focus?.();
    return document.activeElement?.matches?.('#terminal-output .xterm-helper-textarea') === true;
}
function installCrtTerminalTestApi() {
    if (typeof window === 'undefined' ||
        !window.__FARMING_E2E__ ||
        window.__farmingCrtTerminalTest)
        return;
    window.__farmingCrtTerminalTest = {
        getState() {
            const replication = crtTerminalReplication;
            if (!replication || replication.disposed)
                return null;
            return {
                runtimeEpoch: replication.attachment.runtimeEpoch,
                outputSeq: replication.attachment.outputSeq,
                stateRevision: replication.attachment.stateRevision,
                cols: terminal?.cols || 0,
                rows: terminal?.rows || 0,
                replaying: replication.attachment.recovering,
                checkpointHalted: replication.attachment.halted,
                writeInProgress: replication.writeInProgress,
                checkpointInFlight: replication.checkpointInFlight,
                checkpointInstallInProgress: replication.installInProgress,
                initialFocusPending: replication.pendingFocus === 'open',
                queuedTransitionCount: replication.attachment.queuedTransitionCount,
                pendingFitResize: replication.pendingFitResize,
                fitResizeTimerPending: replication.fitResizeTimer !== null
            };
        },
        getGeometry() {
            const buffer = terminal?.buffer?.active;
            const proposed = fitAddon && typeof fitAddon.proposeDimensions === 'function'
                ? fitAddon.proposeDimensions()
                : null;
            return {
                cols: terminal?.cols || 0,
                rows: terminal?.rows || 0,
                proposedCols: proposed?.cols || 0,
                proposedRows: proposed?.rows || 0,
                baseY: buffer?.baseY || 0,
                viewportY: buffer?.viewportY || 0
            };
        },
        getRows() {
            const buffer = terminal && terminal.buffer && terminal.buffer.active;
            if (!buffer || typeof buffer.getLine !== 'function')
                return [];
            const rows = [];
            for (let index = 0; index < buffer.length; index += 1) {
                rows.push(buffer.getLine(index)?.translateToString(true) || '');
            }
            return rows;
        },
        notifyResizeForTest(cols, rows) {
            sendSessionResize(focusedAgentId, { cols, rows });
        },
        streamSequenced(data, outputSeq, runtimeEpoch, stateRevision) {
            const replication = crtTerminalReplication;
            if (!replication || replication.disposed)
                return false;
            handleCrtTerminalStream({
                agentId: replication.agentId,
                kind: 'output',
                data: String(data || ''),
                outputSeq,
                runtimeEpoch,
                stateRevision
            });
            return true;
        },
        replaceStream(stream) {
            const replication = crtTerminalReplication;
            if (!replication || replication.disposed || !stream)
                return false;
            handleCrtTerminalStream({
                ...stream,
                agentId: replication.agentId,
                replace: true
            });
            return true;
        }
    };
}
function disposeCrtTerminalReplication() {
    const replication = crtTerminalReplication;
    if (!replication)
        return;
    replication.disposed = true;
    if (replication.fitResizeTimer)
        clearTimeout(replication.fitResizeTimer);
    replication.fitResizeTimer = null;
    replication.pendingFitResize = null;
    if (replication.checkpointRetryTimer)
        clearTimeout(replication.checkpointRetryTimer);
    replication.checkpointRetryTimer = null;
    replication.checkpointAbortController?.abort();
    replication.checkpointAbortController = null;
    replication.attachment.detach();
    document.getElementById('terminal-output')?.classList.remove('crt-terminal-checkpoint-installing');
    crtTerminalReplication = null;
}
function queueCrtTerminalInput(input) {
    const replication = crtTerminalReplication;
    if (!replication || replication.disposed)
        return false;
    const agent = state?.agents.find(candidate => candidate.id === replication.agentId);
    if (!isCrtAgentInteractive(agent) || agent.archived === true)
        return false;
    const text = String(input || '');
    if (!text)
        return false;
    return Boolean(getSessionClient()?.sendTerminalInput(replication.agentId, text));
}
function reconcileCrtTerminalInputFence(agentId) {
    const sessionClient = getSessionClient();
    if (!sessionClient || crtTerminalFenceReconciliationInFlight.has(agentId))
        return;
    crtTerminalFenceReconciliationInFlight.add(agentId);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CRT_TERMINAL_CHECKPOINT_REQUEST_TIMEOUT_MS);
    // The Server reconciles the fence on this explicit read. The response does
    // not install a screen or share the renderer's checkpoint admission.
    void sessionClient.requestTerminalCheckpoint(agentId, {
        signal: controller.signal,
        scrollbackLimit: CRT_TERMINAL_CHECKPOINT_SCROLLBACK_STEPS[0]
    }).catch(() => {
        // A later input error or reconnect may request another checkpoint.
    }).finally(() => {
        clearTimeout(timeout);
        crtTerminalFenceReconciliationInFlight.delete(agentId);
    });
}
function requestCrtTerminalReplay(requestedScrollback = 0) {
    const replication = crtTerminalReplication;
    const installedScrollback = Math.max(replication?.checkpointScrollbackInstalled || 0, Number(terminal?.buffer?.active?.baseY) || 0);
    if (replication) {
        replication.checkpointScrollbackDesired = Math.min(TERMINAL_SCROLLBACK, Math.max(CRT_TERMINAL_CHECKPOINT_SCROLLBACK_STEPS[0], replication.checkpointScrollbackDesired, requestedScrollback, installedScrollback));
    }
    if (!replication ||
        replication.disposed ||
        replication.attachment.halted ||
        replication.checkpointRetryTimer ||
        replication.checkpointInFlight ||
        replication.installInProgress)
        return;
    replication.attachment.beginRecovery();
    void refreshSessionView(true, replication.agentId, getCurrentSessionToken());
}
function expandCrtTerminalCheckpointHistory() {
    const replication = crtTerminalReplication;
    const buffer = terminal?.buffer?.active;
    if (!replication ||
        replication.disposed ||
        replication.checkpointInFlight ||
        replication.installInProgress ||
        replication.attachment.recovering ||
        !terminal ||
        !buffer)
        return false;
    const installed = Math.max(replication.checkpointScrollbackInstalled, Number(buffer.baseY) || 0);
    if (installed >= TERMINAL_SCROLLBACK ||
        replication.checkpointScrollbackAvailable <= installed ||
        (Number(buffer.viewportY) || 0) > Math.max(2, Number(terminal.rows) || 0))
        return false;
    const nextStep = CRT_TERMINAL_CHECKPOINT_SCROLLBACK_STEPS.find(step => step > installed);
    if (!nextStep)
        return false;
    replication.checkpointScrollbackDesired = Math.min(nextStep, replication.checkpointScrollbackAvailable);
    requestCrtTerminalReplay(replication.checkpointScrollbackDesired);
    return true;
}
function queueCrtTerminalTransition(event) {
    const replication = crtTerminalReplication;
    if (!replication || replication.disposed)
        return;
    const result = replication.attachment.queueTransition(event);
    if (!result.queued) {
        requestCrtTerminalReplay();
    }
}
function scheduleCrtTerminalCheckpointRetry(replication, delay) {
    if (!replication ||
        replication.disposed ||
        replication.attachment.halted ||
        replication.checkpointRetryTimer)
        return;
    replication.checkpointRetryTimer = setTimeout(() => {
        replication.checkpointRetryTimer = null;
        if (!crtTerminalReplication || crtTerminalReplication !== replication || replication.disposed)
            return;
        requestCrtTerminalReplay();
    }, delay);
}
function retryCrtTerminalReplayAfterFailure(replication, failure, error = null) {
    if (!replication || replication.disposed)
        return;
    replication.checkpointInFlight = false;
    if (failure.halted) {
        stopCrtTerminalReplay(replication, failure.message);
        return;
    }
    if (error)
        console.warn('Terminal replay request failed; retrying:', error);
    scheduleCrtTerminalCheckpointRetry(replication, failure.delay);
}
function finishCrtTerminalReplay(replication = crtTerminalReplication) {
    if (!replication ||
        replication.disposed ||
        replication.checkpointInFlight ||
        replication.installInProgress ||
        replication.pendingCheckpoint ||
        replication.writeInProgress)
        return;
    if (replication.attachment.queuedTransitionCount > 0 && !replication.attachment.recovering) {
        flushCrtTerminalTransitions();
        if (replication.attachment.queuedTransitionCount > 0 ||
            replication.writeInProgress ||
            replication.checkpointInFlight ||
            replication.attachment.recovering)
            return;
    }
    if (replication.attachment.recovering ||
        replication.attachment.isReplayTargetPending()) {
        requestCrtTerminalReplay();
        return;
    }
    if (replication.checkpointScrollbackDesired > replication.checkpointScrollbackInstalled &&
        replication.checkpointScrollbackAvailable > replication.checkpointScrollbackInstalled) {
        requestCrtTerminalReplay(replication.checkpointScrollbackDesired);
        return;
    }
    requestAnimationFrame(() => {
        if (!crtTerminalReplication || crtTerminalReplication !== replication || replication.disposed)
            return;
        if (replication.installInProgress || replication.pendingCheckpoint || replication.attachment.halted)
            return;
        document.getElementById('terminal-output')?.classList.remove('crt-terminal-checkpoint-installing');
        sendSessionResize(replication.agentId, null, { forceDuringRecovery: true });
        settleCrtTerminalFocus(replication);
    });
}
function stopCrtTerminalReplay(replication, error) {
    if (!replication || replication.disposed)
        return;
    replication.checkpointInFlight = false;
    replication.installInProgress = false;
    replication.pendingCheckpoint = null;
    replication.attachment.clearQueuedTransitions();
    document.getElementById('terminal-output')?.classList.add('crt-terminal-checkpoint-installing');
    console.error('Terminal replay failed:', error);
    const agent = state?.agents.find((candidate) => candidate.id === replication.agentId);
    showCrtTerminalFailure('CRT TERMINAL SYNC ERROR', error, crtTerminalFailureDetail(agent, 'Close and reopen this terminal to retry recovery.'));
}
function applyCrtTerminalTransition(event) {
    const replication = crtTerminalReplication;
    if (!replication || !terminal || replication.disposed)
        return;
    const decision = replication.attachment.classifyTransition(event);
    if (decision.action === 'drop')
        return;
    if (decision.action === 'recover') {
        queueCrtTerminalTransition(event);
        requestCrtTerminalReplay();
        return;
    }
    if (event.kind === 'resize') {
        replication.applyingLocalResize = true;
        try {
            terminal.resize(Math.floor(Number(event.cols)), Math.floor(Number(event.rows)));
        }
        finally {
            replication.applyingLocalResize = false;
        }
        replication.attachment.commitTransition(event);
        refreshSessionTerminalUi({ preserveSearchIndex: true });
        flushCrtTerminalTransitions();
        return;
    }
    const transitionData = event.kind === 'clear' ? '\x1b[2J\x1b[3J\x1b[H' : event.data;
    if (!transitionData) {
        replication.attachment.commitTransition(event);
        flushCrtTerminalTransitions();
        return;
    }
    replication.writeInProgress = true;
    const terminalInstance = terminal;
    terminalInstance.write(transitionData, () => {
        if (!crtTerminalReplication || crtTerminalReplication !== replication || replication.disposed)
            return;
        replication.attachment.commitTransition(event);
        clearCrtTerminalNotices();
        if (event.kind === 'clear')
            terminalInstance.clearSelection();
        replication.writeInProgress = false;
        refreshSessionTerminalUi({ preserveSearchIndex: true });
        if (drainCrtTerminalCheckpointInstall(replication))
            return;
        flushCrtTerminalTransitions();
        finishCrtTerminalReplay(replication);
    });
}
function flushCrtTerminalTransitions() {
    const replication = crtTerminalReplication;
    if (!replication ||
        replication.disposed ||
        replication.attachment.recovering ||
        replication.checkpointInFlight ||
        replication.installInProgress ||
        replication.writeInProgress)
        return;
    while (!replication.attachment.recovering &&
        !replication.checkpointInFlight &&
        !replication.installInProgress &&
        !replication.writeInProgress) {
        const next = replication.attachment.takeQueuedTransition();
        if (!next)
            break;
        applyCrtTerminalTransition(next);
    }
}
function performCrtTerminalCheckpointInstall(replication, pending) {
    if (!crtTerminalReplication ||
        crtTerminalReplication !== replication ||
        !terminal ||
        replication.disposed)
        return false;
    const { operation, sameCutHistoryExpansion, scrollbackLength, sessionView, viewportY } = pending;
    const checkpoint = {
        runtimeEpoch: sessionView.runtimeEpoch,
        outputSeq: sessionView.outputSeq,
        stateRevision: sessionView.stateRevision,
        cols: sessionView.previewCols,
        rows: sessionView.previewRows
    };
    // Admission belongs at the head of the xterm write queue. A live write that
    // committed after the response was accepted can make this screen stale.
    if (!replication.attachment.admitCheckpointInstall(operation, checkpoint)) {
        replication.attachment.beginRecovery();
        finishCrtTerminalReplay(replication);
        return false;
    }
    replication.installInProgress = true;
    replication.attachment.beginRecovery(sessionView);
    const container = document.getElementById('terminal-output');
    // Hiding xterm while its buffer is replaced blurs the active textarea.
    if (document.activeElement?.matches?.('#terminal-output .xterm-helper-textarea')) {
        replication.pendingFocus = 'restore';
    }
    container?.classList.add('crt-terminal-checkpoint-installing');
    replication.applyingLocalResize = true;
    try {
        terminal.resize(sessionView.previewCols, sessionView.previewRows);
    }
    finally {
        replication.applyingLocalResize = false;
    }
    saveCrtTerminalReadingAnchor(replication.agentId, terminal);
    terminal.reset();
    const finishInstall = () => {
        if (!crtTerminalReplication || crtTerminalReplication !== replication || replication.disposed)
            return;
        replication.installInProgress = false;
        if (!replication.attachment.commitCheckpoint(operation, checkpoint)) {
            // The old screen may already have reached xterm. A newer checkpoint wins;
            // otherwise recover from the authoritative cursor instead of exposing it.
            if (drainCrtTerminalCheckpointInstall(replication))
                return;
            replication.attachment.beginRecovery();
            requestCrtTerminalReplay();
            return;
        }
        clearCrtTerminalNotices();
        const currentAgent = state?.agents.find((candidate) => candidate.id === replication.agentId);
        const stoppedStatus = isStoppedCrtSessionStatus(sessionView.status)
            ? sessionView.status
            : currentAgent && isStoppedCrtSessionStatus(currentAgent.status)
                ? currentAgent.status
                : undefined;
        if (stoppedStatus) {
            showCrtTerminalStoppedNotice({ status: stoppedStatus }, { hasScreen: true });
        }
        refreshSessionTerminalUi({ preserveSearchIndex: true });
        replication.checkpointScrollbackInstalled = Math.max(Number(terminal?.buffer?.active?.baseY) || 0, sessionView.renderedScrollback);
        replication.checkpointScrollbackAvailable = Math.max(replication.checkpointScrollbackInstalled, sessionView.scrollbackAvailable);
        if (sameCutHistoryExpansion) {
            const expandedScrollback = Number(terminal?.buffer?.active?.baseY) || 0;
            terminal?.scrollToLine?.(Math.max(0, viewportY + expandedScrollback - scrollbackLength));
        }
        else {
            restoreCrtTerminalReadingAnchor(replication.agentId, terminal);
        }
        const runtime = getSessionRuntime();
        if (runtime) {
            runtime.markHydrated(sessionView.renderOutput.length);
            syncSessionRuntimeState();
        }
        // The checkpoint geometry belongs to the previous viewer. Reconcile it with
        // this CRT container as soon as the checkpoint is committed; a continuous
        // live stream must not postpone the fit until the replay queue becomes idle.
        sendSessionResize(replication.agentId, null, { forceDuringRecovery: true });
        if (drainCrtTerminalCheckpointInstall(replication))
            return;
        flushCrtTerminalTransitions();
        finishCrtTerminalReplay(replication);
    };
    if (sessionView.renderOutput) {
        terminal.write(sessionView.renderOutput, finishInstall);
    }
    else {
        finishInstall();
    }
    return true;
}
function drainCrtTerminalCheckpointInstall(replication = crtTerminalReplication) {
    if (!replication ||
        replication.disposed ||
        replication.installInProgress ||
        replication.writeInProgress ||
        !replication.pendingCheckpoint)
        return false;
    const sessionView = replication.pendingCheckpoint;
    replication.pendingCheckpoint = null;
    return performCrtTerminalCheckpointInstall(replication, sessionView);
}
function settleStoppedCrtTerminalWithoutCheckpoint(replication, sessionView, operation) {
    if (!crtTerminalReplication ||
        crtTerminalReplication !== replication ||
        !terminal ||
        replication.disposed ||
        !replication.attachment.isCurrentOperation(operation))
        return false;
    if (replication.attachment.isReplayTargetPending() ||
        replication.attachment.queuedTransitionCount > 0) {
        const ordering = typeof replication.attachment.snapshot === 'function'
            ? replication.attachment.snapshot()
            : null;
        const epochPattern = /^farming-runtime-v1:(\d{20}):/;
        const stateEpochMatch = epochPattern.exec(String(sessionView.runtimeEpoch || ''));
        const targetEpochMatch = epochPattern.exec(String(ordering?.replayTargetEpoch || ''));
        const supersedesReplayTarget = Boolean(stateEpochMatch
            && targetEpochMatch
            && Number(stateEpochMatch[1]) > Number(targetEpochMatch[1]));
        if (!supersedesReplayTarget) {
            const failure = replication.attachment.recordInvariantFailure(`stopped-without-checkpoint:${sessionView.runtimeEpoch || 'none'}:${ordering?.replayTargetEpoch || 'none'}`, 'Terminal replay returned a stopped state without a checkpoint while newer runtime output is pending');
            if (typeof retryCrtTerminalReplayAfterFailure === 'function') {
                retryCrtTerminalReplayAfterFailure(replication, failure);
                return false;
            }
            replication.checkpointInFlight = false;
            if (failure.halted) {
                if (typeof stopCrtTerminalReplay === 'function') {
                    stopCrtTerminalReplay(replication, failure.message);
                }
                return false;
            }
            if (typeof setTimeout === 'function' && !replication.checkpointRetryTimer) {
                replication.checkpointRetryTimer = setTimeout(() => {
                    replication.checkpointRetryTimer = null;
                    if (!crtTerminalReplication || crtTerminalReplication !== replication || replication.disposed)
                        return;
                    if (typeof requestCrtTerminalReplay === 'function')
                        requestCrtTerminalReplay();
                }, failure.delay);
            }
            return false;
        }
    }
    if (replication.checkpointRetryTimer) {
        clearTimeout(replication.checkpointRetryTimer);
        replication.checkpointRetryTimer = null;
    }
    clearPendingCrtTerminalFitResize(replication);
    const hadCommittedCheckpoint = Boolean(replication.attachment.runtimeEpoch);
    replication.checkpointInFlight = false;
    replication.pendingCheckpoint = null;
    if (!hadCommittedCheckpoint) {
        replication.checkpointScrollbackInstalled = 0;
        replication.checkpointScrollbackAvailable = 0;
        replication.checkpointScrollbackDesired = CRT_TERMINAL_CHECKPOINT_SCROLLBACK_STEPS[0];
    }
    replication.attachment.resetRecovery({ keepCursor: hadCommittedCheckpoint });
    const currentAgent = state?.agents.find((candidate) => candidate.id === replication.agentId);
    if (currentAgent
        && isStoppedCrtSessionStatus(sessionView.status)
        && currentAgent.status !== 'running'
        && currentAgent.status !== 'pending') {
        currentAgent.status = sessionView.status;
    }
    updateCrtTerminalInputState(currentAgent || sessionView);
    if (hadCommittedCheckpoint) {
        replication.installInProgress = false;
        document.getElementById('terminal-output')?.classList.remove('crt-terminal-checkpoint-installing');
        showCrtTerminalStoppedNotice(sessionView, { hasScreen: true });
        refreshSessionTerminalUi({ preserveSearchIndex: true });
        return true;
    }
    const fallbackText = sessionView.renderOutput || sessionView.output || sessionView.previewText || '';
    replication.installInProgress = Boolean(fallbackText);
    terminal.reset();
    const completeStoppedInstall = () => {
        if (!crtTerminalReplication || crtTerminalReplication !== replication || replication.disposed)
            return;
        replication.installInProgress = false;
        if (typeof drainCrtTerminalCheckpointInstall === 'function' && drainCrtTerminalCheckpointInstall(replication)) {
            return;
        }
        if (!replication.attachment.isCurrentOperation(operation) ||
            replication.attachment.isReplayTargetPending() ||
            replication.attachment.queuedTransitionCount > 0 ||
            replication.attachment.recovering) {
            if (typeof requestCrtTerminalReplay === 'function') {
                requestCrtTerminalReplay();
            }
            return;
        }
        document.getElementById('terminal-output')?.classList.remove('crt-terminal-checkpoint-installing');
        showCrtTerminalStoppedNotice(sessionView, { hasScreen: Boolean(fallbackText) });
        refreshSessionTerminalUi({ preserveSearchIndex: true });
        const runtime = getSessionRuntime();
        if (runtime) {
            runtime.markHydrated(fallbackText.length);
            syncSessionRuntimeState();
        }
    };
    if (fallbackText) {
        terminal.write(fallbackText, completeStoppedInstall);
    }
    else {
        completeStoppedInstall();
    }
    return true;
}
function installCrtTerminalCheckpoint(sessionView, operation = crtTerminalReplication?.attachment.beginCheckpointOperation() || null) {
    const replication = crtTerminalReplication;
    if (!replication || !terminal || replication.disposed || !operation)
        return false;
    if (!replication.attachment.isCurrentOperation(operation))
        return false;
    const currentAgent = state?.agents.find((candidate) => candidate.id === replication.agentId);
    const classification = classifyCrtTerminalCheckpointResponse(sessionView, currentAgent?.status);
    if (classification === 'stopped-without-checkpoint') {
        return settleStoppedCrtTerminalWithoutCheckpoint(replication, sessionView, operation);
    }
    if (currentAgent
        && 'status' in sessionView
        && isStoppedCrtSessionStatus(sessionView.status)
        && !replication.attachment.isReplayTargetPending()
        && replication.attachment.queuedTransitionCount === 0
        && currentAgent.status !== 'running'
        && currentAgent.status !== 'pending') {
        currentAgent.status = sessionView.status;
        updateCrtTerminalInputState(currentAgent);
    }
    const checkpoint = {
        runtimeEpoch: sessionView.runtimeEpoch,
        outputSeq: sessionView.outputSeq,
        stateRevision: sessionView.stateRevision,
        cols: sessionView.previewCols,
        rows: sessionView.previewRows
    };
    const decision = replication.attachment.evaluateCheckpoint(checkpoint);
    if (decision.action === 'reject') {
        retryCrtTerminalReplayAfterFailure(replication, replication.attachment.recordInvariantFailure(decision.signature || 'invalid-checkpoint', decision.message || 'Terminal replay returned an invalid screen state'));
        return false;
    }
    const validatedCheckpoint = checkpoint;
    const validatedSessionView = {
        agentId: sessionView.agentId || undefined,
        status: 'status' in sessionView ? sessionView.status : undefined,
        renderOutput: sessionView.renderOutput,
        renderedScrollback: Number(sessionView.renderedScrollback || 0),
        previewCols: validatedCheckpoint.cols,
        previewRows: validatedCheckpoint.rows,
        runtimeEpoch: validatedCheckpoint.runtimeEpoch,
        outputSeq: validatedCheckpoint.outputSeq,
        stateRevision: validatedCheckpoint.stateRevision,
        scrollbackAvailable: Number(sessionView.scrollbackAvailable || 0),
    };
    const expandsScrollback = validatedSessionView.renderedScrollback
        > replication.checkpointScrollbackInstalled;
    if (decision.action === 'current' &&
        !expandsScrollback &&
        terminal.cols === validatedSessionView.previewCols &&
        terminal.rows === validatedSessionView.previewRows) {
        if (!replication.attachment.commitCheckpoint(operation, validatedCheckpoint)) {
            replication.attachment.beginRecovery();
            finishCrtTerminalReplay(replication);
            return false;
        }
        clearCrtTerminalNotices();
        const stoppedStatus = isStoppedCrtSessionStatus(validatedSessionView.status)
            ? validatedSessionView.status
            : currentAgent && isStoppedCrtSessionStatus(currentAgent.status)
                ? currentAgent.status
                : undefined;
        if (stoppedStatus) {
            showCrtTerminalStoppedNotice({ status: stoppedStatus }, { hasScreen: true });
        }
        replication.checkpointScrollbackInstalled = Math.max(replication.checkpointScrollbackInstalled, Number(terminal?.buffer?.active?.baseY) || 0, validatedSessionView.renderedScrollback);
        replication.checkpointScrollbackAvailable = Math.max(replication.checkpointScrollbackInstalled, validatedSessionView.scrollbackAvailable);
        sendSessionResize(replication.agentId);
        flushCrtTerminalTransitions();
        finishCrtTerminalReplay(replication);
        return true;
    }
    replication.pendingCheckpoint = {
        operation,
        sameCutHistoryExpansion: expandsScrollback && decision.action === 'current',
        scrollbackLength: Number(terminal.buffer?.active?.baseY) || 0,
        sessionView: validatedSessionView,
        viewportY: Number(terminal.buffer?.active?.viewportY) || 0,
    };
    replication.attachment.beginRecovery(validatedSessionView);
    drainCrtTerminalCheckpointInstall(replication);
    return true;
}
function handleCrtTerminalStream(stream) {
    const replication = crtTerminalReplication;
    if (!replication || !stream || stream.agentId !== replication.agentId)
        return;
    if (stream.replace === true) {
        replication.checkpointAbortController?.abort();
        replication.checkpointAbortController = null;
        replication.checkpointInFlight = false;
        const operation = replication.attachment.beginCheckpointOperation();
        if (!operation)
            return;
        installCrtTerminalCheckpoint({
            runtimeEpoch: String(stream.runtimeEpoch || ''),
            outputSeq: Number(stream.outputSeq),
            stateRevision: Number(stream.stateRevision),
            previewCols: Number(stream.cols),
            previewRows: Number(stream.rows),
            renderOutput: typeof stream.data === 'string' ? stream.data : '',
            renderedScrollback: 0,
            scrollbackAvailable: 0
        }, operation);
        if (Array.isArray(stream.chunks)) {
            stream.chunks.forEach((chunk) => queueCrtTerminalTransition({
                kind: chunk.kind || 'output',
                data: typeof chunk.data === 'string' ? chunk.data : '',
                runtimeEpoch: chunk.runtimeEpoch || stream.runtimeEpoch,
                outputSeq: chunk.outputSeq,
                stateRevision: chunk.stateRevision,
                cols: chunk.cols,
                rows: chunk.rows
            }));
            flushCrtTerminalTransitions();
            finishCrtTerminalReplay(replication);
        }
        return;
    }
    const chunks = Array.isArray(stream.chunks) ? stream.chunks : [stream];
    chunks.forEach((chunk) => {
        const event = {
            kind: chunk.kind || 'output',
            data: typeof chunk.data === 'string' ? chunk.data : '',
            runtimeEpoch: chunk.runtimeEpoch || stream.runtimeEpoch,
            outputSeq: chunk.outputSeq,
            stateRevision: chunk.stateRevision,
            cols: chunk.cols,
            rows: chunk.rows
        };
        if (replication.attachment.recovering ||
            replication.checkpointInFlight ||
            replication.installInProgress ||
            replication.writeInProgress) {
            queueCrtTerminalTransition(event);
        }
        else {
            applyCrtTerminalTransition(event);
        }
    });
}
function deriveSessionStreamPatch(stream, currentFocusedAgentId, currentSessionSource) {
    if (!stream)
        return null;
    if (stream.agentId !== currentFocusedAgentId)
        return null;
    if (!currentSessionSource)
        return null;
    if (typeof stream.data !== 'string' || stream.data.length === 0)
        return null;
    return {
        text: stream.data,
        nextLengthDelta: stream.data.length
    };
}
function createSessionModalState(agent, themeId, currentThemeSettings) {
    const title = agent ? getCrtAgentTitle(agent) : 'Agent Session';
    if (SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.createModalState) {
        return {
            ...SESSION_MODAL_BRIDGE.createModalState(agent, themeId, currentThemeSettings),
            title
        };
    }
    const sessionSource = agent && agent.sessionSource ? agent.sessionSource : 'buffer';
    return {
        agentId: agent ? agent.id : null,
        sessionSource,
        sessionSkin: null,
        title
    };
}
function getSessionModalDomState(documentRef) {
    if (SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.getDomState) {
        return SESSION_MODAL_BRIDGE.getDomState(documentRef);
    }
    return {
        modal: documentRef.getElementById('session-modal'),
        terminalContainer: documentRef.getElementById('terminal-output'),
        title: documentRef.getElementById('session-title')
    };
}
function getSessionRuntime() {
    if (!sessionRuntime && SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.createRuntime) {
        sessionRuntime = SESSION_MODAL_BRIDGE.createRuntime({
            deriveSessionStreamPatch,
        });
    }
    return sessionRuntime;
}
function syncSessionRuntimeState() {
    const runtime = getSessionRuntime();
    if (!runtime)
        return;
    focusedAgentId = runtime.getFocusedAgentId();
}
function getActiveSessionSource() {
    const runtime = getSessionRuntime();
    return runtime ? runtime.getSessionSource() : null;
}
function getSessionOutputLength() {
    const runtime = getSessionRuntime();
    return runtime ? runtime.getLastOutputLength() : 0;
}
function getCurrentSessionToken() {
    const runtime = getSessionRuntime();
    return runtime ? runtime.getSessionToken() : 0;
}
function setSessionOutputLength(length) {
    const runtime = getSessionRuntime();
    if (runtime) {
        runtime.setLastOutputLength(length);
    }
}
function stripAnsi(str) {
    return str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
        .replace(/\x1b\][^\x07]*\x07/g, '')
        .replace(/\x1b[PX^_][^\x1b]*\x1b\\/g, '')
        .replace(/\[\?[0-9;]*[a-zA-Z]/g, '')
        .replace(/\[>[0-9;]*[a-zA-Z]/g, '');
}
async function loadThemes() {
    try {
        const response = await fetch(farmingApiPath('/themes'));
        const data = await response.json();
        availableThemes = data.themes;
        currentTheme = data.current;
        const settingsResponse = await fetch(farmingApiPath(`/themes/${currentTheme}/settings`));
        const settingsData = await settingsResponse.json();
        themeSettings = settingsData.settings || {};
    }
    catch (error) {
        console.error('Failed to load themes:', error);
    }
}
async function fetchCrtSettingsRequest(url, init = {}) {
    const controller = new window.AbortController();
    const timeout = setTimeout(() => controller.abort(), CRT_SETTINGS_REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    }
    finally {
        clearTimeout(timeout);
    }
}
async function loadGlobalSettings() {
    try {
        const response = await fetchCrtSettingsRequest(farmingApiPath('/settings'));
        const data = await response.json();
        globalSettings = {
            ...globalSettings,
            ...(data.settings || {})
        };
        applyCrtContentFontSize(data.settings?.crtContentFontSize === undefined
            ? Number(globalSettings.crtTerminalFontSize) - 1
            : globalSettings.crtContentFontSize);
        if (globalSettings.instanceName) {
            document.title = `${globalSettings.instanceName} · Farming CRT`;
        }
        applyCRTEffects(globalSettings.crtSkinEffectsEnabled !== false);
        if (state)
            renderCrtDashboardIfNeeded();
        if (agents.length > 0)
            renderAgentList();
        syncWorkspaceSettings();
        refreshWorkspaceMemoryUI();
    }
    catch (error) {
        console.error('Failed to load global settings:', error);
    }
}
async function saveGlobalSettings(settingsPatch) {
    const patch = settingsPatch && typeof settingsPatch === 'object'
        ? { ...settingsPatch }
        : {};
    const keys = Object.keys(patch);
    if (keys.length === 0)
        return;
    const revisions = new Map(keys.map((key) => {
        const revision = (globalSettingsSaveRevisions.get(key) || 0) + 1;
        globalSettingsSaveRevisions.set(key, revision);
        return [key, revision];
    }));
    const save = globalSettingsSaveTail.catch(() => { }).then(async () => {
        try {
            const response = await fetchCrtSettingsRequest(farmingApiPath('/settings'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(patch)
            });
            const data = await response.json();
            if (data.success) {
                const savedSettings = data.settings || {};
                keys.forEach((key) => {
                    if (globalSettingsSaveRevisions.get(key) !== revisions.get(key))
                        return;
                    const value = Object.prototype.hasOwnProperty.call(savedSettings, key)
                        ? savedSettings[key]
                        : patch[key];
                    Object.assign(globalSettings, { [key]: value });
                });
                if (globalSettings.instanceName) {
                    document.title = `${globalSettings.instanceName} · Farming CRT`;
                }
                syncWorkspaceSettings();
            }
        }
        catch (error) {
            console.error('Failed to save global settings:', error);
            await loadGlobalSettings();
        }
    });
    globalSettingsSaveTail = save;
    return save;
}
async function setTheme(themeId) {
    try {
        const response = await fetch(farmingApiPath(`/themes/${themeId}/set`), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });
        const data = await response.json();
        if (data.success) {
            currentTheme = themeId;
            // 重新加载页面应用新主题
            location.reload();
        }
    }
    catch (error) {
        console.error('Failed to set theme:', error);
    }
}
function getUiThemeOptions() {
    return [...availableThemes, FARMING_CODE_THEME];
}
function activateUiTheme(themeId) {
    if (themeId === FARMING_CODE_THEME.id) {
        location.assign(requiredRuntimePaths().navigationPath('/code/'));
        return;
    }
    setTheme(themeId);
}
function applyCRTEffects(enabled) {
    const body = document.body;
    if (enabled) {
        body.classList.remove('no-crt');
    }
    else {
        body.classList.add('no-crt');
    }
}
function renderThemeList() {
    const container = document.getElementById('theme-list');
    if (!container)
        return;
    container.innerHTML = '';
    const themeOptions = getUiThemeOptions();
    const hasCurrentTheme = themeOptions.some((option) => option.id === currentTheme);
    themeOptions.forEach((theme, index) => {
        const item = document.createElement('div');
        item.className = 'theme-item';
        item.tabIndex = -1;
        item.setAttribute('role', 'button');
        item.dataset.crtNavKey = `settings:theme:${theme.id}`;
        if (theme.id === currentTheme || (index === 0 && !hasCurrentTheme)) {
            item.dataset.crtNavDefault = 'true';
        }
        item.style.cssText = `
      border: 1px solid ${theme.id === currentTheme ? '#00ff00' : '#444'};
      padding: 10px;
      margin: 10px 0;
      cursor: pointer;
      background: ${theme.id === currentTheme ? '#1a2a1a' : '#1a1a1a'};
      position: relative;
    `;
        item.innerHTML = `
      <div style="font-weight: bold; color: #00ff00;">${theme.displayName}</div>
      <div style="font-size: 12px; color: #888; margin-top: 5px;">${theme.description}</div>
    `;
        item.onclick = () => activateUiTheme(theme.id);
        container.appendChild(item);
    });
    restoreCrtNavigationSelection();
}
function applyCrtContentFontSize(value) {
    const contentFontSize = normalizeCrtContentFontSize(value);
    const terminalFontSize = normalizeCrtTerminalFontSize(contentFontSize + 1);
    globalSettings.crtContentFontSize = contentFontSize;
    globalSettings.crtTerminalFontSize = terminalFontSize;
    const root = document.getElementById('farming-crt');
    const input = document.getElementById('crt-content-font-size');
    const output = document.getElementById('crt-content-font-size-value');
    root?.style.setProperty('--crt-chat-font-size', `${contentFontSize}px`);
    root?.style.setProperty('--crt-chat-line-height', `${contentFontSize + 6}px`);
    if (input)
        input.value = String(contentFontSize);
    if (output)
        output.textContent = `${contentFontSize} px`;
    if (terminal && terminal.options)
        terminal.options.fontSize = terminalFontSize;
    if (terminal && fitAddon && focusedAgentId && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            if (!terminal || !fitAddon || !focusedAgentId)
                return;
            sendSessionResize();
        });
    }
    return contentFontSize;
}
function scheduleCrtContentFontSizeSave() {
    if (crtContentFontSizeSaveTimer)
        clearTimeout(crtContentFontSizeSaveTimer);
    crtContentFontSizeSaveTimer = setTimeout(() => {
        crtContentFontSizeSaveTimer = null;
        void saveGlobalSettings({ crtContentFontSize: globalSettings.crtContentFontSize });
    }, 150);
}
function initDisplaySettings() {
    const crtContainer = document.getElementById('crt-effects-container');
    const crtToggle = document.getElementById('crt-effects');
    const dynamicHeatToggle = document.getElementById('dynamic-heat');
    const contentFontSizeInput = document.getElementById('crt-content-font-size');
    if (crtContainer) {
        if (currentTheme === 'terminal') {
            crtContainer.style.display = 'block';
            if (crtToggle) {
                crtToggle.checked = globalSettings.crtSkinEffectsEnabled !== false;
                crtToggle.onchange = async () => {
                    globalSettings.crtSkinEffectsEnabled = crtToggle.checked;
                    applyCRTEffects(crtToggle.checked);
                    await saveGlobalSettings({ crtSkinEffectsEnabled: crtToggle.checked });
                };
            }
        }
        else {
            crtContainer.style.display = 'none';
        }
    }
    applyCRTEffects(globalSettings.crtSkinEffectsEnabled !== false);
    if (dynamicHeatToggle) {
        dynamicHeatToggle.checked = globalSettings.crtDynamicHeatEnabled === true;
        dynamicHeatToggle.onchange = async () => {
            globalSettings.crtDynamicHeatEnabled = dynamicHeatToggle.checked;
            renderState();
            await saveGlobalSettings({ crtDynamicHeatEnabled: dynamicHeatToggle.checked });
        };
    }
    if (contentFontSizeInput) {
        applyCrtContentFontSize(globalSettings.crtContentFontSize);
        contentFontSizeInput.oninput = () => {
            applyCrtContentFontSize(contentFontSizeInput.value);
        };
        contentFontSizeInput.onchange = scheduleCrtContentFontSizeSave;
    }
}
function initSessionEngineSettings() {
    const skipPermissionCheckToggle = document.getElementById('skip-permission-check-by-default');
    if (!skipPermissionCheckToggle)
        return;
    skipPermissionCheckToggle.checked = globalSettings.dangerouslySkipAgentPermissionsByDefault === true;
    skipPermissionCheckToggle.onchange = async () => {
        globalSettings.dangerouslySkipAgentPermissionsByDefault = skipPermissionCheckToggle.checked;
        await saveGlobalSettings({
            dangerouslySkipAgentPermissionsByDefault: skipPermissionCheckToggle.checked,
        });
    };
}
function showSettings() {
    clearCrtNavigationSelection();
    renderThemeList();
    initDisplaySettings();
    initSessionEngineSettings();
    document.getElementById('settings-modal').classList.add('active');
}
function hideSettings() {
    document.getElementById('settings-modal').classList.remove('active');
    clearCrtNavigationSelection();
}
let crtAboutReturnFocus = null;
function showCrtAbout() {
    const brand = document.getElementById('crt-brand-lockup');
    crtAboutReturnFocus = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : brand;
    clearCrtNavigationSelection();
    document.getElementById('crt-about-modal').classList.add('active');
    document.getElementById('crt-about-close').focus({ preventScroll: true });
}
function hideCrtAbout() {
    const modal = document.getElementById('crt-about-modal');
    if (!modal.classList.contains('active'))
        return;
    modal.classList.remove('active');
    clearCrtNavigationSelection();
    crtAboutReturnFocus?.focus({ preventScroll: true });
    crtAboutReturnFocus = null;
}
function loadAgents() {
    return fetch(farmingApiPath('/executables'), { cache: 'no-store' })
        .then(res => res.json())
        .then(data => {
        agents = data.agents || [];
        renderAgentList();
        console.log(`Loaded ${agents.length} CLI agents`);
    })
        .catch(err => console.error('Failed to load agents:', err));
}
function renderAgentList() {
    const container = document.getElementById('agent-list');
    if (agents.length === 0) {
        container.innerHTML = '<p style="color: #888; font-size: 12px;">No CLI agents found in PATH</p>';
        return;
    }
    container.innerHTML = '';
    const defaultAgentIndex = findDefaultNewAgentIndex(agents, globalSettings.defaultLaunchAgent);
    const groups = [
        {
            title: 'coding agents',
            items: agents
                .map((agent, index) => ({ agent, index }))
                .filter(({ agent }) => agent.category === 'coding')
        },
        {
            title: 'others',
            items: agents
                .map((agent, index) => ({ agent, index }))
                .filter(({ agent }) => agent.category !== 'coding')
        }
    ];
    groups.forEach((group) => {
        if (group.items.length === 0)
            return;
        const title = document.createElement('div');
        title.className = 'agent-list-group-title';
        title.textContent = group.title;
        container.appendChild(title);
        group.items.forEach(({ agent, index }) => {
            const item = document.createElement('div');
            item.className = 'agent-item';
            item.dataset.index = String(index);
            item.dataset.crtNavKey = `new-agent:provider:${index}`;
            if (index === defaultAgentIndex)
                item.dataset.crtNavDefault = 'true';
            item.tabIndex = -1;
            item.setAttribute('role', 'button');
            const keyNum = index < 9 ? index + 1 : 0;
            item.innerHTML = `
        <div class="name">${agent.name}<span class="key-hint">[${keyNum}]</span></div>
        <div class="description">${agent.description}</div>
      `;
            item.onclick = () => selectAgent(index);
            container.appendChild(item);
        });
    });
    if (!restoreCrtNavigationSelection())
        selectDefaultNewAgentNavigation();
}
function selectDefaultNewAgentNavigation() {
    const defaultAgentIndex = findDefaultNewAgentIndex(agents, globalSettings.defaultLaunchAgent);
    if (defaultAgentIndex < 0)
        return false;
    const defaultItem = getCrtNavigationItems().find((item) => (item.dataset.crtNavKey === `new-agent:provider:${defaultAgentIndex}`));
    return defaultItem ? setCrtNavigationSelection(defaultItem) : false;
}
function formatCrtHistoryAge(timestamp, now = Date.now()) {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp))
        return '';
    const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
    if (seconds < 60)
        return 'now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60)
        return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 14)
        return `${days}d`;
    if (days < 56)
        return `${Math.floor(days / 7)}w`;
    const months = Math.floor(days / 30);
    return months < 12 ? `${months}mo` : `${Math.floor(days / 365)}y`;
}
function crtHistoryItemTitle(item) {
    if (item.kind === 'run') {
        return item.entry.title || item.entry.task || item.entry.command || 'History agent';
    }
    if (item.kind === 'agent')
        return getCrtAgentTitle(item.agent);
    return item.session.title || `${item.session.providerName || item.session.provider || 'Agent'} session`;
}
function crtHistoryAgentName(command) {
    const program = crtCommandProgram(command).toLowerCase();
    return CRT_AGENT_DISPLAY_NAMES[program] || (program ? `${program.slice(0, 1).toUpperCase()}${program.slice(1)}` : 'Agent');
}
function crtHistoryItemMeta(item) {
    if (item.kind === 'run') {
        return [
            crtHistoryAgentName(item.entry.command),
            formatWorkspaceForDisplay(item.entry.projectWorkspace || item.entry.cwd || '')
        ].filter(Boolean).join(' · ');
    }
    if (item.kind === 'agent') {
        return [
            crtHistoryAgentName(item.agent.providerSessionProvider || item.agent.command || item.agent.engineName),
            formatWorkspaceForDisplay(item.agent.projectWorkspace || item.agent.cwd || '')
        ].filter(Boolean).join(' · ');
    }
    const effort = item.session.effort
        ? `${item.session.effort.slice(0, 1).toUpperCase()}${item.session.effort.slice(1)}`
        : '';
    return [
        item.session.providerName || item.session.provider,
        item.session.model,
        effort,
        formatWorkspaceForDisplay(item.session.workspace || item.session.cwd || '')
    ].filter(Boolean).join(' · ');
}
function crtHistoryPrimaryAction(item) {
    if (item.kind === 'run')
        return 'Continue';
    if (item.kind === 'agent')
        return 'Open';
    return 'Resume';
}
function setCrtMainView(view) {
    const previousView = crtMainView;
    crtMainView = view === 'history' || view === 'search' || view === 'billing' ? view : 'agents';
    const mapArea = document.getElementById('map-area');
    const historyArea = document.getElementById('history-area');
    const searchArea = document.getElementById('search-area');
    const billingArea = document.getElementById('billing-area');
    const historySidebarItem = document.getElementById('history-sidebar-item');
    const searchSidebarItem = document.getElementById('search-sidebar-item');
    const billingSidebarItem = document.getElementById('billing-sidebar-item');
    if (previousView === 'billing' && crtMainView !== 'billing')
        CrtBilling.leave();
    if (mapArea)
        mapArea.classList.toggle('hidden', crtMainView !== 'agents');
    if (historyArea)
        historyArea.classList.toggle('hidden', crtMainView !== 'history');
    if (searchArea)
        searchArea.classList.toggle('hidden', crtMainView !== 'search');
    if (billingArea)
        billingArea.classList.toggle('hidden', crtMainView !== 'billing');
    if (historySidebarItem)
        historySidebarItem.classList.toggle('active', crtMainView === 'history');
    if (searchSidebarItem)
        searchSidebarItem.classList.toggle('active', crtMainView === 'search');
    if (billingSidebarItem)
        billingSidebarItem.classList.toggle('active', crtMainView === 'billing');
    if (previousView !== 'agents' && crtMainView === 'agents')
        checkMainAgentStatus();
}
function getCrtSearchResults() {
    return buildCrtSearchResults({
        query: searchQuery,
        agents: state && Array.isArray(state.agents) ? state.agents : [],
        sessions: searchAgentSessions,
        mainAgentId: state && typeof state.mainAgentId === 'string' ? state.mainAgentId : '',
        projectNames: globalSettings.projectNames,
    });
}
function crtSearchResultTitle(result) {
    if (result.kind === 'agent')
        return getCrtAgentTitle(result.agent);
    return result.session.title || `${result.session.providerName || crtHistoryAgentName(result.session.provider)} Session`;
}
function crtSearchResultMeta(result) {
    if (result.kind === 'agent') {
        return [
            `LIVE ${String(result.agent.status || 'running').toUpperCase()}`,
            crtHistoryAgentName(result.agent.providerSessionProvider || result.agent.command || result.agent.engineName),
            getCrtProjectName(result.agent),
            formatWorkspaceForDisplay(result.agent.projectWorkspace || result.agent.cwd || ''),
        ].filter(Boolean).join(' · ');
    }
    return [
        result.session.archived === true ? 'ARCHIVED SESSION' : 'PROVIDER SESSION',
        result.session.providerName || crtHistoryAgentName(result.session.provider),
        formatWorkspaceForDisplay(result.session.workspace || result.session.cwd || ''),
    ].filter(Boolean).join(' · ');
}
function renderCrtSearch() {
    const list = document.getElementById('search-list');
    const status = document.getElementById('search-status');
    const resultStatus = document.getElementById('search-result-status');
    if (!list || !status || !resultStatus)
        return;
    const results = getCrtSearchResults();
    searchSelectionIndex = results.length > 0
        ? Math.max(0, Math.min(results.length - 1, searchSelectionIndex))
        : 0;
    list.replaceChildren();
    status.classList.toggle('is-busy', searchLoading || Boolean(searchActionPendingKey));
    status.classList.toggle('is-error', Boolean(searchError));
    status.textContent = searchActionPendingKey
        ? 'OPENING RECORD'
        : searchError
            ? 'INDEX ERROR'
            : searchLoading
                ? 'SCANNING INDEX'
                : searchQuery
                    ? 'SCAN COMPLETE'
                    : 'STANDBY';
    resultStatus.textContent = `${results.length} RECORD${results.length === 1 ? '' : 'S'}`;
    if (!searchQuery) {
        list.appendChild(createCrtHistoryMessage('search-message', 'ENTER A PROJECT, AGENT, OR SESSION QUERY.'));
        return;
    }
    if (searchError && results.length === 0) {
        list.appendChild(createCrtHistoryMessage('search-message is-error', searchError));
        return;
    }
    if (results.length === 0 && searchLoading) {
        list.appendChild(createCrtHistoryMessage('search-message', 'SCANNING PROVIDER SESSION INDEX...'));
        return;
    }
    if (results.length === 0) {
        list.appendChild(createCrtHistoryMessage('search-message', 'NO MATCHING RECORDS.'));
        return;
    }
    results.forEach((result, index) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `search-row${index === searchSelectionIndex ? ' is-selected' : ''}${searchActionPendingKey === result.searchKey ? ' is-pending' : ''}`;
        row.dataset.searchIndex = String(index);
        row.tabIndex = -1;
        row.disabled = Boolean(searchActionPendingKey);
        const recordIndex = document.createElement('span');
        recordIndex.className = 'search-row-index';
        recordIndex.textContent = String(index + 1).padStart(3, '0');
        const copy = document.createElement('span');
        copy.className = 'search-row-copy';
        const title = document.createElement('strong');
        title.className = 'search-row-title';
        title.textContent = crtSearchResultTitle(result);
        const meta = document.createElement('span');
        meta.className = 'search-row-meta';
        meta.textContent = crtSearchResultMeta(result);
        copy.append(title, meta);
        const action = document.createElement('span');
        action.className = 'search-row-action';
        action.textContent = result.kind === 'agent' ? 'Open' : 'Resume';
        row.append(recordIndex, copy, action);
        row.onclick = () => {
            searchSelectionIndex = index;
            activateCrtSearchResult(result);
        };
        list.appendChild(row);
    });
    if (crtMainView === 'search') {
        const selected = list.querySelector('.search-row.is-selected');
        if (selected && typeof selected.scrollIntoView === 'function') {
            selected.scrollIntoView({ block: 'nearest' });
        }
    }
}
function resetCrtSearch() {
    searchRequestSequence += 1;
    if (searchDebounceTimer !== null) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
    }
    if (searchAbortController) {
        searchAbortController.abort();
        searchAbortController = null;
    }
    searchQuery = '';
    searchAgentSessions = [];
    searchLoading = false;
    searchError = '';
    searchSelectionIndex = 0;
    searchActionPendingKey = '';
    const input = document.getElementById('crt-search-input');
    if (input)
        input.value = '';
}
async function loadCrtSearchAgentSessions(query, requestSequence) {
    const controller = new window.AbortController();
    searchAbortController = controller;
    try {
        const params = new window.URLSearchParams({
            q: query,
            limit: String(CRT_SEARCH_RESULT_LIMIT),
            fresh: '1',
        });
        const response = await fetch(farmingApiPath(`/agent-sessions/search?${params.toString()}`), {
            signal: controller.signal,
            cache: 'no-store',
        });
        const data = await response.json().catch(() => null);
        if (!response.ok)
            throw new Error(data && data.error ? data.error : `Search request failed (${response.status})`);
        if (requestSequence !== searchRequestSequence)
            return;
        searchAgentSessions = data && Array.isArray(data.sessions) ? data.sessions : [];
        searchError = '';
    }
    catch (error) {
        if (controller.signal.aborted || requestSequence !== searchRequestSequence)
            return;
        searchAgentSessions = [];
        searchError = error instanceof Error ? error.message : 'Failed to search Agent sessions';
    }
    finally {
        if (requestSequence === searchRequestSequence) {
            searchLoading = false;
            searchAbortController = null;
            renderCrtSearch();
        }
    }
}
function scheduleCrtSearch(query) {
    searchQuery = String(query || '').trim();
    searchSelectionIndex = 0;
    searchAgentSessions = [];
    searchError = '';
    searchRequestSequence += 1;
    const requestSequence = searchRequestSequence;
    if (searchDebounceTimer !== null)
        clearTimeout(searchDebounceTimer);
    if (searchAbortController)
        searchAbortController.abort();
    searchDebounceTimer = null;
    searchAbortController = null;
    searchLoading = Boolean(searchQuery);
    renderCrtSearch();
    if (!searchQuery)
        return;
    searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        void loadCrtSearchAgentSessions(searchQuery, requestSequence);
    }, CRT_SEARCH_DEBOUNCE_MS);
}
function moveCrtSearchSelection(direction) {
    const results = getCrtSearchResults();
    if (!results.length)
        return false;
    searchSelectionIndex = (searchSelectionIndex + direction + results.length) % results.length;
    renderCrtSearch();
    return true;
}
function activateCrtSearchResult(result = getCrtSearchResults()[searchSelectionIndex]) {
    if (!result || searchActionPendingKey)
        return false;
    if (result.kind === 'agent') {
        const agentId = result.agent.id;
        hideCrtSearch();
        openSession(agentId);
        return true;
    }
    void resumeCrtSearchSession(result.session, result.searchKey);
    return true;
}
function showCrtSearch() {
    clearCrtNavigationSelection();
    resetCrtSearch();
    setCrtMainView('search');
    renderCrtSearch();
    window.requestAnimationFrame(() => {
        const input = document.getElementById('crt-search-input');
        if (input)
            setCrtNavigationSelection(input);
    });
}
function hideCrtSearch() {
    resetCrtSearch();
    clearCrtNavigationSelection();
    setCrtMainView('agents');
    renderState();
}
function setupCrtSearchControls() {
    const input = document.getElementById('crt-search-input');
    if (!input || input.dataset.bound === 'true')
        return;
    input.dataset.bound = 'true';
    input.addEventListener('input', () => scheduleCrtSearch(input.value));
    input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            moveCrtSearchSelection(event.key === 'ArrowDown' ? 1 : -1);
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (event.key === 'Enter') {
            activateCrtSearchResult();
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (event.key === 'Escape') {
            hideCrtSearch();
            event.preventDefault();
            event.stopPropagation();
        }
    });
}
function formatCrtUsageValue(value) {
    if (value === null || value === undefined || value === '')
        return '--';
    const numberValue = Number(value);
    if (!Number.isFinite(numberValue) || numberValue < 0)
        return '--';
    if (numberValue >= 1_000_000_000) {
        const compact = numberValue / 1_000_000_000;
        return `${compact >= 10 ? Math.round(compact) : Math.round(compact * 10) / 10}B`;
    }
    if (numberValue >= 1_000_000) {
        const compact = numberValue / 1_000_000;
        return `${compact >= 10 ? Math.round(compact) : Math.round(compact * 10) / 10}M`;
    }
    if (numberValue >= 1_000) {
        const compact = numberValue / 1_000;
        return `${compact >= 10 ? Math.round(compact) : Math.round(compact * 10) / 10}K`;
    }
    return String(numberValue < 10 ? Math.round(numberValue * 10) / 10 : Math.round(numberValue));
}
function getCrtHistoryItems() {
    return buildCrtHistoryItems({
        taskHistory: state && Array.isArray(state.taskHistory) ? state.taskHistory : [],
        agents: state && Array.isArray(state.agents) ? state.agents : [],
        sessions: historyAgentSessions,
        mainPageSessionKeys: globalSettings.mainPageSessionKeys
    });
}
function createCrtHistoryMessage(className, text) {
    const message = document.createElement('div');
    message.className = className;
    message.textContent = text;
    return message;
}
function calculateCrtHistoryPageSize(availableHeight, rowHeight = 68) {
    const height = Number(availableHeight);
    const itemHeight = Number(rowHeight);
    if (!Number.isFinite(height) || !Number.isFinite(itemHeight) || height <= 0 || itemHeight <= 0)
        return 1;
    return Math.max(1, Math.floor(height / itemHeight));
}
function getCrtHistoryPage(items, page, pageSize) {
    const source = Array.isArray(items) ? items : [];
    const size = Math.max(1, Math.floor(Number(pageSize) || 1));
    const totalPages = Math.max(1, Math.ceil(source.length / size));
    const currentPage = Math.max(0, Math.min(totalPages - 1, Math.floor(Number(page) || 0)));
    const start = currentPage * size;
    return {
        items: source.slice(start, start + size),
        page: currentPage,
        pageSize: size,
        totalItems: source.length,
        totalPages,
        start
    };
}
function updateCrtHistoryPagination(pageState) {
    const status = document.getElementById('history-page-status');
    const previous = document.getElementById('history-page-prev');
    const next = document.getElementById('history-page-next');
    if (status)
        status.textContent = `${pageState.page + 1}/${pageState.totalPages} · ${pageState.totalItems}`;
    if (previous)
        previous.disabled = pageState.page <= 0;
    if (next)
        next.disabled = pageState.page >= pageState.totalPages - 1;
}
function renderCrtHistory() {
    const list = document.getElementById('history-list');
    if (!list)
        return;
    list.innerHTML = '';
    const historyItems = getCrtHistoryItems();
    historyPageSize = calculateCrtHistoryPageSize(list.clientHeight);
    const selectedIndex = historyItems.findIndex((item) => (crtNavigationKey === `history:${item.historyKey}`
        || crtNavigationKey === `history:${item.historyKey}:restore`));
    if (selectedIndex >= 0)
        historyPage = Math.floor(selectedIndex / historyPageSize);
    const pageState = getCrtHistoryPage(historyItems, historyPage, historyPageSize);
    historyPage = pageState.page;
    updateCrtHistoryPagination(pageState);
    if (historyError)
        list.appendChild(createCrtHistoryMessage('history-error', historyError));
    if (historyLoading && historyItems.length === 0) {
        list.appendChild(createCrtHistoryMessage('history-loading', 'Loading history...'));
        return;
    }
    if (historyItems.length === 0) {
        list.appendChild(createCrtHistoryMessage('history-empty', 'No history yet.'));
        return;
    }
    pageState.items.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = `history-row${historyActionPendingKey === item.historyKey ? ' is-pending' : ''}`;
        row.dataset.crtNavKey = `history:${item.historyKey}`;
        if (index === 0)
            row.dataset.crtNavDefault = 'true';
        row.tabIndex = -1;
        row.setAttribute('role', 'button');
        const copy = document.createElement('div');
        copy.className = 'history-copy';
        const title = document.createElement('div');
        title.className = 'history-title';
        title.textContent = crtHistoryItemTitle(item);
        const meta = document.createElement('div');
        meta.className = 'history-meta';
        meta.textContent = crtHistoryItemMeta(item);
        copy.append(title, meta);
        const actions = document.createElement('div');
        actions.className = 'history-actions';
        const age = document.createElement('span');
        age.className = 'history-age';
        age.textContent = formatCrtHistoryAge(item.updatedAt);
        const primary = document.createElement('span');
        primary.className = 'history-action-label';
        primary.textContent = crtHistoryPrimaryAction(item);
        actions.append(age, primary);
        if (item.kind === 'agent') {
            const restoreButton = document.createElement('button');
            restoreButton.type = 'button';
            restoreButton.className = 'history-action';
            restoreButton.dataset.crtNavKey = `history:${item.historyKey}:restore`;
            restoreButton.textContent = 'Restore';
            restoreButton.onclick = (event) => {
                event.stopPropagation();
                void restoreCrtArchivedAgent(item.agent.id, false, item.historyKey);
            };
            actions.appendChild(restoreButton);
        }
        row.append(copy, actions);
        row.onclick = () => void activateCrtHistoryItem(item);
        list.appendChild(row);
    });
    if (crtMainView !== 'history')
        return;
    if (!restoreCrtNavigationSelection()) {
        const defaultRow = list.querySelector('[data-crt-nav-default="true"]');
        if (defaultRow)
            setCrtNavigationSelection(defaultRow);
    }
}
function changeCrtHistoryPage(direction) {
    const historyItems = getCrtHistoryItems();
    const current = getCrtHistoryPage(historyItems, historyPage, historyPageSize);
    const nextPage = Math.max(0, Math.min(current.totalPages - 1, current.page + direction));
    if (nextPage === current.page)
        return false;
    historyPage = nextPage;
    const next = getCrtHistoryPage(historyItems, historyPage, historyPageSize);
    const target = direction > 0 ? next.items[0] : next.items[next.items.length - 1];
    crtNavigationKey = target ? `history:${target.historyKey}` : '';
    renderCrtHistory();
    return true;
}
async function loadCrtHistoryAgentSessions() {
    historyLoading = true;
    historyError = '';
    renderCrtHistory();
    try {
        const response = await fetch(farmingApiPath('/agent-sessions?limit=60&fresh=1'), { cache: 'no-store' });
        const data = await response.json().catch(() => null);
        if (!response.ok)
            throw new Error(data && data.error ? data.error : `History request failed (${response.status})`);
        historyAgentSessions = data && Array.isArray(data.sessions) ? data.sessions : [];
    }
    catch (error) {
        historyError = error instanceof Error ? error.message : 'Failed to load history';
    }
    finally {
        historyLoading = false;
        renderCrtHistory();
    }
}
function showHistory() {
    clearCrtNavigationSelection();
    historyPage = 0;
    setCrtMainView('history');
    renderCrtHistory();
    void loadCrtHistoryAgentSessions();
}
function hideHistory() {
    clearCrtNavigationSelection();
    setCrtMainView('agents');
    renderState();
}
async function requestCrtSessionResume(resumed, customTitle = '') {
    const response = await fetch(farmingApiPath(`/agent-sessions/${encodeURIComponent(resumed.provider)}/${encodeURIComponent(resumed.sessionId)}/resume`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            unarchiveArchived: true,
            providerHomeId: resumed.providerHomeId || 'default',
            ...(customTitle ? { customTitle } : {})
        })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.agentId) {
        throw new Error(data && data.error ? data.error : `Failed to resume session (${response.status})`);
    }
    return data.agentId;
}
async function resumeCrtHistorySession(resumed, customTitle, historyKey) {
    if (!resumed || historyActionPendingKey)
        return;
    historyActionPendingKey = historyKey;
    historyError = '';
    renderCrtHistory();
    try {
        pendingProviderSessionOpenAgentId = await requestCrtSessionResume(resumed, customTitle);
        historyActionPendingKey = '';
        hideHistory();
        openPendingProviderSessionAgentIfReady();
    }
    catch (error) {
        historyActionPendingKey = '';
        historyError = error instanceof Error ? error.message : 'Failed to resume session';
        renderCrtHistory();
    }
}
async function resumeCrtSearchSession(session, searchKey) {
    const resumed = crtHistoryItemResumeSession({ kind: 'session', historyKey: searchKey, session });
    if (!resumed || searchActionPendingKey)
        return;
    searchActionPendingKey = searchKey;
    searchError = '';
    renderCrtSearch();
    try {
        pendingProviderSessionOpenAgentId = await requestCrtSessionResume(resumed);
        searchActionPendingKey = '';
        hideCrtSearch();
        openPendingProviderSessionAgentIfReady();
    }
    catch (error) {
        searchActionPendingKey = '';
        searchError = error instanceof Error ? error.message : 'Failed to resume session';
        renderCrtSearch();
    }
}
async function restoreCrtArchivedAgent(agentId, openAfterRestore, historyKey) {
    if (!agentId || historyActionPendingKey)
        return;
    historyActionPendingKey = historyKey;
    historyError = '';
    renderCrtHistory();
    try {
        const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agentId)}`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ archived: false })
        });
        const data = await response.json().catch(() => null);
        if (!response.ok)
            throw new Error(data && data.error ? data.error : `Failed to restore Agent (${response.status})`);
        crtNavigationKey = `agent:${agentId}`;
        if (openAfterRestore)
            pendingProviderSessionOpenAgentId = String(agentId);
        historyActionPendingKey = '';
        hideHistory();
        openPendingProviderSessionAgentIfReady();
    }
    catch (error) {
        historyActionPendingKey = '';
        historyError = error instanceof Error ? error.message : 'Failed to restore Agent';
        renderCrtHistory();
    }
}
function continueCrtHistoryRun(entry) {
    const resumed = crtClaimedSessionFromSource(entry.source);
    if (resumed) {
        void resumeCrtHistorySession(resumed, entry.customTitle || '', `run:${entry.id}`);
        return;
    }
    hideHistory();
    showInputDialog({
        command: entry.command || '',
        workspace: entry.projectWorkspace || entry.cwd || '',
        task: entry.task || '',
        workflowTemplate: entry.workflowTemplate || '',
        customTitle: entry.customTitle || ''
    });
}
function activateCrtHistoryItem(item) {
    if (!item || historyActionPendingKey)
        return;
    if (item.kind === 'run') {
        continueCrtHistoryRun(item.entry);
        return;
    }
    if (item.kind === 'agent') {
        void restoreCrtArchivedAgent(item.agent.id, true, item.historyKey);
        return;
    }
    const resumed = crtHistoryItemResumeSession(item);
    void resumeCrtHistorySession(resumed, '', item.historyKey);
}
function openPendingProviderSessionAgentIfReady() {
    if (!pendingProviderSessionOpenAgentId || !state)
        return false;
    const agent = state.agents.find((candidate) => candidate.id === pendingProviderSessionOpenAgentId);
    if (!agent || agent.archived === true)
        return false;
    const agentId = pendingProviderSessionOpenAgentId;
    pendingProviderSessionOpenAgentId = '';
    openSession(agentId);
    return true;
}
function getRememberedWorkspace() {
    return normalizeWorkspaceValue(globalSettings.workspace);
}
function needsMainAgent(currentState = state) {
    const mainAgent = currentState && currentState.mainAgentId
        ? currentState.agents.find((agent) => agent.id === currentState.mainAgentId)
        : null;
    return !currentState || !currentState.mainAgentId || !isCrtLiveAgent(mainAgent);
}
function getDefaultWorkspaceForDialog(asMainAgent) {
    return asMainAgent ? getRememberedWorkspace() : '';
}
function resolveWorkspaceToStart(workspaceInput, asMainAgent) {
    const normalizedInput = normalizeWorkspaceValue(workspaceInput);
    if (normalizedInput) {
        return normalizedInput;
    }
    return asMainAgent ? (getDefaultWorkspaceForDialog(true) || null) : null;
}
function normalizeWorkspaceValue(workspace) {
    return typeof workspace === 'string' ? workspace.trim() : '';
}
function shouldRememberWorkspace(workspace) {
    const value = normalizeWorkspaceValue(workspace);
    return Boolean(value)
        && value !== '/tmp'
        && !value.startsWith('/tmp/')
        && value !== '/private/tmp'
        && !value.startsWith('/private/tmp/')
        && value !== '/var/tmp'
        && !value.startsWith('/var/tmp/')
        && value !== '/private/var/tmp'
        && !value.startsWith('/private/var/tmp/')
        && value !== '/var/folders'
        && !value.startsWith('/var/folders/')
        && value !== '/private/var/folders'
        && !value.startsWith('/private/var/folders/');
}
function buildWorkspaceHistory(workspace, history = []) {
    const merged = [workspace, ...(Array.isArray(history) ? history : [])]
        .map(normalizeWorkspaceValue)
        .filter((entry) => shouldRememberWorkspace(entry));
    const deduped = [];
    const seen = new Set();
    merged.forEach((entry) => {
        if (seen.has(entry)) {
            return;
        }
        seen.add(entry);
        deduped.push(entry);
    });
    return deduped.slice(0, MAX_WORKSPACE_HISTORY);
}
function syncWorkspaceSettings() {
    const history = buildWorkspaceHistory(globalSettings.workspace, globalSettings.workspaceHistory);
    globalSettings.workspaceHistory = history;
    const normalizedWorkspace = normalizeWorkspaceValue(globalSettings.workspace);
    globalSettings.workspace = shouldRememberWorkspace(normalizedWorkspace)
        ? (history[0] || normalizedWorkspace)
        : (history[0] || '');
}
function getWorkspaceHistory() {
    if (!Array.isArray(globalSettings.workspaceHistory)) {
        return [];
    }
    return globalSettings.workspaceHistory;
}
function rememberWorkspace(workspace) {
    if (typeof workspace !== 'string' || !shouldRememberWorkspace(workspace)) {
        return;
    }
    const history = buildWorkspaceHistory(workspace, getWorkspaceHistory());
    globalSettings.workspaceHistory = history;
}
function formatWorkspaceForDisplay(workspace) {
    const value = normalizeWorkspaceValue(workspace);
    if (!value) {
        return '~/.farming';
    }
    const homeDir = '/Users/';
    if (value.startsWith(homeDir)) {
        const parts = value.split('/');
        if (parts.length > 3) {
            return `~/${parts.slice(3).join('/')}`;
        }
    }
    return value;
}
function syncWorkspaceHistorySelectionWithInput() {
    const workspaceInput = document.getElementById('workspace-input');
    if (!workspaceInput)
        return;
    const currentValue = normalizeWorkspaceValue(workspaceInput.value);
    workspaceHistorySelection = getWorkspaceHistory().findIndex((entry) => entry === currentValue);
    renderWorkspaceHistoryUI();
}
function resetWorkspaceHistorySelection() {
    workspaceHistorySelection = -1;
    workspaceHistoryExpanded = false;
    renderWorkspaceHistoryUI();
}
function selectWorkspaceHistory(index, { focusInput = true } = {}) {
    const history = getWorkspaceHistory();
    if (!history.length) {
        return false;
    }
    const normalizedIndex = ((index % history.length) + history.length) % history.length;
    const workspaceInput = document.getElementById('workspace-input');
    if (!workspaceInput) {
        return false;
    }
    workspaceHistorySelection = normalizedIndex;
    workspaceHistoryExpanded = true;
    workspaceInput.value = history[normalizedIndex];
    workspaceInput.placeholder = history[normalizedIndex];
    renderWorkspaceHistoryUI();
    if (focusInput) {
        workspaceInput.focus();
        workspaceInput.setSelectionRange(workspaceInput.value.length, workspaceInput.value.length);
    }
    return true;
}
function moveWorkspaceHistorySelection(direction) {
    const history = getWorkspaceHistory();
    if (!history.length) {
        return false;
    }
    workspaceHistoryExpanded = true;
    const nextIndex = workspaceHistorySelection === -1
        ? (direction > 0 ? 0 : history.length - 1)
        : workspaceHistorySelection + direction;
    return selectWorkspaceHistory(nextIndex);
}
function renderWorkspaceHistoryUI() {
    const wrapper = document.getElementById('workspace-history');
    const list = document.getElementById('workspace-history-list');
    if (!wrapper || !list)
        return;
    const history = getWorkspaceHistory();
    list.innerHTML = '';
    if (!history.length) {
        wrapper.style.display = 'none';
        return;
    }
    wrapper.style.display = workspaceHistoryExpanded ? 'block' : 'none';
    if (!workspaceHistoryExpanded) {
        return;
    }
    history.forEach((entry, index) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'workspace-history-item';
        item.dataset.crtNavKey = `new-agent:workspace-history:${index}`;
        if (index === workspaceHistorySelection) {
            item.classList.add('active');
        }
        item.innerHTML = `
      <span class="workspace-history-index">[${index + 1}]</span>
      <span class="workspace-history-path">${formatWorkspaceForDisplay(entry)}</span>
      ${index === 0 ? '<span class="workspace-history-badge">latest</span>' : ''}
    `;
        item.onmousedown = (event) => {
            event.preventDefault();
            selectWorkspaceHistory(index);
        };
        list.appendChild(item);
    });
    restoreCrtNavigationSelection();
}
function refreshWorkspaceMemoryUI() {
    renderWorkspaceHistoryUI();
}
function seedWorkspaceInput() {
    const workspaceInput = document.getElementById('workspace-input');
    if (!workspaceInput)
        return;
    hideWorkspaceDirectoryPrompt({ focusInput: false });
    workspaceInput.value = '';
    workspaceInput.placeholder = pendingMainAgentLaunch
        ? formatWorkspaceForDisplay(getDefaultWorkspaceForDialog(true))
        : '/path/to/workspace';
    workspaceHistorySelection = -1;
    workspaceHistoryExpanded = getWorkspaceHistory().length > 0;
    refreshWorkspaceMemoryUI();
}
function setupWorkspaceHistoryControls() {
    const workspaceInput = document.getElementById('workspace-input');
    if (!workspaceInput || workspaceInput.dataset.historyReady === 'true') {
        return;
    }
    workspaceInput.dataset.historyReady = 'true';
    workspaceInput.addEventListener('focus', () => {
        syncWorkspaceHistorySelectionWithInput();
    });
    workspaceInput.addEventListener('input', () => {
        syncWorkspaceHistorySelectionWithInput();
        if (!workspaceInput.value.trim()) {
            workspaceHistorySelection = -1;
        }
        workspaceHistoryExpanded = false;
        renderWorkspaceHistoryUI();
    });
    workspaceInput.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') {
            if (moveWorkspaceHistorySelection(1)) {
                event.preventDefault();
                event.stopPropagation();
            }
            return;
        }
        if (event.key === 'ArrowUp') {
            if (moveWorkspaceHistorySelection(-1)) {
                event.preventDefault();
                event.stopPropagation();
            }
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            confirmStartAgent();
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            backToAgentList();
        }
    });
}
async function confirmStartAgent() {
    if (waitingForAgent || workspaceDirectoryPrompt || selectedAgentIndex === null || selectedAgentIndex < 0 || selectedAgentIndex >= agents.length)
        return;
    const agent = agents[selectedAgentIndex];
    const workspaceInput = normalizeWorkspaceValue(document.getElementById('workspace-input').value);
    const asMainAgent = pendingMainAgentLaunch;
    const workspaceToUse = resolveWorkspaceToStart(workspaceInput, asMainAgent);
    if (asMainAgent || !workspaceToUse) {
        await startCrtAgent(agent, workspaceToUse, asMainAgent);
        return;
    }
    try {
        const result = await prepareCrtWorkspaceDirectory(workspaceToUse, false);
        if (result.status === 'ready') {
            await startCrtAgent(agent, result.workspace, false);
            return;
        }
        showWorkspaceDirectoryPrompt(result.status === 'missing' ? 'confirm' : 'error', {
            workspace: result.workspace || workspaceToUse,
            code: result.code || ''
        });
    }
    catch {
        showWorkspaceDirectoryPrompt('error', { workspace: workspaceToUse, code: '' });
    }
}
async function prepareCrtWorkspaceDirectory(workspace, create) {
    const response = await fetch(farmingApiPath('/workspaces/prepare'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace, create: create === true })
    });
    const result = await response.json().catch(() => null);
    if (result && typeof result.status === 'string' && typeof result.workspace === 'string') {
        return result;
    }
    throw new Error(result && result.message ? result.message : `Failed to prepare workspace (${response.status})`);
}
function showWorkspaceDirectoryPrompt(kind, { workspace, code = '' }) {
    const prompt = document.getElementById('workspace-directory-prompt');
    const input = document.getElementById('workspace-input');
    const history = document.getElementById('workspace-history');
    const startActions = document.getElementById('workspace-start-actions');
    const createButton = document.getElementById('workspace-directory-create');
    const cancelButton = document.getElementById('workspace-directory-cancel');
    const errorBackButton = document.getElementById('workspace-directory-error-back');
    if (!prompt || !input || !createButton || !cancelButton || !errorBackButton)
        return;
    workspaceDirectoryPrompt = { kind, workspace, code };
    const isError = kind === 'error';
    const isCreating = kind === 'creating';
    prompt.hidden = false;
    prompt.classList.toggle('error', isError);
    input.disabled = true;
    if (history)
        history.style.display = 'none';
    if (startActions)
        startActions.style.display = 'none';
    document.getElementById('workspace-directory-prompt-icon').textContent = isError ? '[!]' : '[+]';
    document.getElementById('workspace-directory-prompt-title').textContent = isError
        ? 'Could not create workspace'
        : isCreating
            ? 'Creating workspace...'
            : 'Create this workspace?';
    document.getElementById('workspace-directory-prompt-description').textContent = isError
        ? code === 'workspace-create-forbidden'
            ? 'Farming does not have permission to create this directory. Choose another location or update the parent directory permissions.'
            : 'Farming could not create this directory. Check the path and try again.'
        : 'This directory does not exist yet. Farming can create it and start the Agent there.';
    document.getElementById('workspace-directory-prompt-path').textContent = formatWorkspaceForDisplay(workspace);
    createButton.hidden = isError;
    cancelButton.hidden = isError;
    errorBackButton.hidden = !isError;
    createButton.disabled = isCreating;
    cancelButton.disabled = isCreating;
    createButton.textContent = isCreating ? 'Creating...' : 'Create & Start [Enter]';
    clearCrtNavigationSelection();
    const primary = isError ? errorBackButton : createButton;
    if (!isCreating) {
        setCrtNavigationSelection(primary);
        primary.focus();
    }
}
function hideWorkspaceDirectoryPrompt({ focusInput = true } = {}) {
    const prompt = document.getElementById('workspace-directory-prompt');
    const input = document.getElementById('workspace-input');
    const startActions = document.getElementById('workspace-start-actions');
    workspaceDirectoryPrompt = null;
    if (prompt)
        prompt.hidden = true;
    if (input)
        input.disabled = false;
    if (startActions)
        startActions.style.display = 'block';
    renderWorkspaceHistoryUI();
    if (focusInput && input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
    }
}
async function createCrtWorkspaceAndStart() {
    if (!workspaceDirectoryPrompt || workspaceDirectoryPrompt.kind !== 'confirm')
        return;
    const target = workspaceDirectoryPrompt.workspace;
    const agent = selectedAgentIndex === null ? null : agents[selectedAgentIndex];
    if (!agent)
        return;
    showWorkspaceDirectoryPrompt('creating', { workspace: target });
    try {
        const result = await prepareCrtWorkspaceDirectory(target, true);
        if (result.status === 'created' || result.status === 'ready') {
            await startCrtAgent(agent, result.workspace, false);
            return;
        }
        showWorkspaceDirectoryPrompt('error', {
            workspace: result.workspace || target,
            code: result.code || ''
        });
    }
    catch {
        showWorkspaceDirectoryPrompt('error', { workspace: target, code: '' });
    }
}
async function startCrtAgent(agent, workspaceToUse, asMainAgent) {
    console.log('Starting agent:', agent.name, 'workspace:', workspaceToUse || 'default');
    waitingForAgent = true;
    const previousHistory = JSON.stringify(getWorkspaceHistory());
    if (workspaceToUse) {
        rememberWorkspace(workspaceToUse);
    }
    if (JSON.stringify(getWorkspaceHistory()) !== previousHistory) {
        refreshWorkspaceMemoryUI();
        syncWorkspaceSettings();
        await saveGlobalSettings({
            workspace: globalSettings.workspace,
            workspaceHistory: globalSettings.workspaceHistory,
        });
    }
    const socket = ws;
    if (!socket || socket.readyState !== WebSocket.OPEN)
        return;
    socket.send(JSON.stringify({
        type: 'start-agent',
        requestId: globalThis.crypto?.randomUUID?.(),
        command: agent.name,
        workspace: workspaceToUse,
        asMain: asMainAgent,
        ...(pendingAgentLaunchPrefill && pendingAgentLaunchPrefill.task
            ? { task: pendingAgentLaunchPrefill.task }
            : {}),
        ...(pendingAgentLaunchPrefill && pendingAgentLaunchPrefill.workflowTemplate
            ? { workflowTemplate: pendingAgentLaunchPrefill.workflowTemplate }
            : {}),
        ...(pendingAgentLaunchPrefill && pendingAgentLaunchPrefill.customTitle
            ? { customTitle: pendingAgentLaunchPrefill.customTitle }
            : {})
    }));
}
globalThis.createCrtWorkspaceAndStart = createCrtWorkspaceAndStart;
function backToAgentList() {
    hideWorkspaceDirectoryPrompt({ focusInput: false });
    clearCrtNavigationSelection();
    selectedAgentIndex = null;
    document.getElementById('agent-list').style.display = 'block';
    document.getElementById('workspace-input-container').style.display = 'none';
    resetWorkspaceHistorySelection();
    selectDefaultNewAgentNavigation();
}
function selectAgent(index) {
    if (index === null)
        return;
    if (index < 0 || index >= agents.length)
        return;
    const agent = agents[index];
    hideWorkspaceDirectoryPrompt({ focusInput: false });
    console.log('Selected agent:', agent.name);
    clearCrtNavigationSelection();
    selectedAgentIndex = index;
    if (pendingMainAgentLaunch) {
        document.getElementById('agent-list').style.display = 'none';
        document.getElementById('workspace-input-container').style.display = 'none';
        setTimeout(() => {
            confirmStartAgent();
        }, 100);
    }
    else {
        document.getElementById('agent-list').style.display = 'none';
        document.getElementById('workspace-input-container').style.display = 'block';
        seedWorkspaceInput();
        const workspaceInput = document.getElementById('workspace-input');
        workspaceInput.focus();
        workspaceInput.setSelectionRange(workspaceInput.value.length, workspaceInput.value.length);
    }
}
function requestedCrtAgentId(search = typeof window !== 'undefined' ? window.location.search : '') {
    return new globalThis.URLSearchParams(search).get('agent') || '';
}
function openCrtAgentDeeplinkIfReady() {
    if (didApplyAgentDeeplink || !state)
        return false;
    crtReadingAnchorApi()?.importFromSearch(window.location.search);
    const agentId = requestedCrtAgentId();
    if (!agentId) {
        didApplyAgentDeeplink = true;
        return false;
    }
    const agent = agentId
        ? state.agents.find((candidate) => candidate.id === agentId && isCrtViewableAgent(candidate))
        : null;
    if (!agent) {
        if (state.agentInventoryScope === 'focused') {
            if (!crtAgentDeeplinkFallbackPending) {
                crtAgentDeeplinkFallbackPending = getSessionClient()?.focusAgent(null, {
                    activityScope: 'all',
                    stateScope: 'all',
                    streamScope: 'focused',
                    previewScope: 'all',
                    refreshState: true,
                }) === true;
            }
            return false;
        }
        crtAgentDeeplinkFallbackPending = false;
        didApplyAgentDeeplink = true;
        return false;
    }
    crtAgentDeeplinkFallbackPending = false;
    didApplyAgentDeeplink = true;
    openSession(agent.id);
    return true;
}
function applyCrtWorkspaceState(nextState, previousAgentCount, inventoryComplete = true) {
    const previousFocusedTitle = focusedAgentId
        ? getCrtAgentTitle(state?.agents.find((agent) => agent.id === focusedAgentId))
        : '';
    state = nextState;
    if (isCrtSessionOpen())
        updateCrtAgentInventoryStatus(state);
    pruneCrtStructuredPreviews(state);
    const activeAgentIds = new Set(state.agents.map((agent) => agent.id));
    acpSessionRevisionCursors.forEach((_cursor, agentId) => {
        if (!activeAgentIds.has(agentId))
            acpSessionRevisionCursors.delete(agentId);
    });
    terminalPreviewSnapshots.forEach((_snapshot, agentId) => {
        if (!activeAgentIds.has(agentId))
            terminalPreviewSnapshots.delete(agentId);
    });
    if (focusedAgentId
        && !activeAgentIds.has(focusedAgentId)
        && !runtimeSwitchPending
        && !pendingRuntimeSwitchAgentId) {
        // Another viewer may kill or archive the Agent while this CRT session
        // is open. Runtime replacement has its own bounded handoff and may
        // briefly remove the old id, so do not mistake that legal transition
        // for a dead session.
        closeSession();
    }
    state.agents.forEach((agent) => {
        if (terminalPreviewSnapshots.has(agent.id)) {
            agent.previewSnapshot = terminalPreviewSnapshots.get(agent.id);
        }
    });
    const dashboardRendered = renderCrtDashboardIfNeeded();
    scheduleCrtRenderedStructuredPreviews();
    if (dashboardRendered && crtMainView === 'history')
        renderCrtHistory();
    if (crtMainView === 'search')
        renderCrtSearch();
    generateKeyMap();
    checkMainAgentStatus();
    if (inventoryComplete && waitingForAgent && state.agents.length > previousAgentCount) {
        waitingForAgent = false;
        hideInputDialog();
    }
    openPendingProviderSessionAgentIfReady();
    openPendingRuntimeSwitchAgentIfReady();
    if (focusedAgentId) {
        const focusedAgent = state.agents.find((agent) => agent.id === focusedAgentId);
        const focusedTitle = getCrtAgentTitle(focusedAgent);
        if (focusedAgent && focusedTitle !== previousFocusedTitle) {
            updateSessionTitleDisplay(focusedTitle);
        }
        updateCrtRuntimeSwitchControl(focusedAgent);
        updateCrtTerminalInputState(focusedAgent);
        if (focusedAgent && isStructuredRuntimeAgent(focusedAgent)) {
            updateStructuredComposerState(focusedAgent);
        }
    }
    const runtime = getSessionRuntime();
    if (runtime) {
        const sessionState = runtime.handleStateMessage(state);
        focusedAgentId = sessionState.focusedAgentId;
    }
    if (inventoryComplete)
        openCrtAgentDeeplinkIfReady();
}
function applyCrtAgentStateDelta(data) {
    if (!state)
        return null;
    if (data.upserts.length === 0 && data.removedAgentIds.length === 0 && !data.state)
        return state;
    const nextAgents = requireCrtAgentStateBridge().applyAgentStateDelta(state.agents, data.upserts, data.removedAgentIds);
    return {
        ...state,
        ...(data.state || {}),
        agents: nextAgents,
    };
}
function applyCrtAgentStateSnapshotPage(data) {
    const page = data.snapshot;
    if (!page) {
        agentStateSnapshotAgents = [];
        agentStateSnapshotCursor = null;
        return Array.isArray(data.state.agents)
            && Object.prototype.hasOwnProperty.call(data.state, 'mainAgentId')
            && Array.isArray(data.state.taskHistory)
            ? data.state
            : null;
    }
    const pageAgentIds = data.state.agents.map(agent => agent.id);
    const snapshotTransition = requireCrtAgentStateBridge().advanceAgentStateSnapshot(agentStateSnapshotCursor, data.generation, data.sequence, page, data.state.agents.length);
    if (snapshotTransition.disposition === 'resync'
        || !pageAgentIds.every(agentId => typeof agentId === 'string' && agentId.length > 0)
        || new Set(pageAgentIds).size !== pageAgentIds.length)
        return null;
    if (snapshotTransition.disposition === 'replace') {
        if (!Object.prototype.hasOwnProperty.call(data.state, 'mainAgentId')
            || !Array.isArray(data.state.taskHistory))
            return null;
        agentStateSnapshotAgents = page.complete ? [] : [...data.state.agents];
        agentStateSnapshotCursor = snapshotTransition.cursor;
        if (page.complete || !state)
            return data.state;
        const replacements = new Map(data.state.agents.map(agent => [agent.id, agent]));
        const retainedAgentIds = new Set();
        const mergedAgents = state.agents.map(agent => {
            retainedAgentIds.add(agent.id);
            return replacements.get(agent.id) || agent;
        });
        data.state.agents.forEach(agent => {
            if (!retainedAgentIds.has(agent.id))
                mergedAgents.push(agent);
        });
        return {
            ...state,
            ...data.state,
            agents: mergedAgents,
        };
    }
    if (!state
        || agentStateSnapshotAgents.length !== page.offset)
        return null;
    const existingAgentIds = new Set(agentStateSnapshotAgents.map(agent => agent.id));
    if (data.state.agents.some(agent => existingAgentIds.has(agent.id)))
        return null;
    const completedAgents = [...agentStateSnapshotAgents, ...data.state.agents];
    agentStateSnapshotAgents = page.complete ? [] : completedAgents;
    agentStateSnapshotCursor = snapshotTransition.cursor;
    if (page.complete) {
        return {
            ...state,
            agents: completedAgents,
        };
    }
    const pageAgents = new Map(data.state.agents.map(agent => [agent.id, agent]));
    const mergedAgents = state.agents.map(agent => pageAgents.get(agent.id) || agent);
    const retainedAgentIds = new Set(state.agents.map(agent => agent.id));
    data.state.agents.forEach(agent => {
        if (!retainedAgentIds.has(agent.id))
            mergedAgents.push(agent);
    });
    return {
        ...state,
        agents: mergedAgents,
    };
}
function clearCrtAgentStateSnapshotDeadline() {
    if (agentStateSnapshotDeadlineTimer !== null)
        clearTimeout(agentStateSnapshotDeadlineTimer);
    agentStateSnapshotDeadlineTimer = null;
}
function requestCrtAgentStateResync(socket, snapshotFailed = false) {
    if (socket.readyState !== WebSocket.OPEN)
        return;
    const discardSequence = snapshotFailed || Boolean(agentStateSnapshotCursor);
    agentStateResyncPending = true;
    agentStateSnapshotAgents = [];
    agentStateSnapshotCursor = null;
    clearCrtAgentStateSnapshotDeadline();
    socket.send(JSON.stringify({
        type: 'state-resync',
        generation: discardSequence ? undefined : agentStateGeneration || undefined,
        afterSequence: discardSequence || agentStateSequence < 0 ? undefined : agentStateSequence,
    }));
    armCrtAgentStateSnapshotDeadline(socket);
}
function armCrtAgentStateSnapshotDeadline(socket) {
    clearCrtAgentStateSnapshotDeadline();
    agentStateSnapshotDeadlineTimer = window.setTimeout(() => {
        agentStateSnapshotDeadlineTimer = null;
        if (ws !== socket)
            return;
        if (agentStateSnapshotCursor)
            requestCrtAgentStateResync(socket);
        else if (agentStateResyncPending)
            socket.close(4000, 'Agent state resync timed out');
    }, CRT_AGENT_STATE_SNAPSHOT_PAGE_DEADLINE_MS);
}
function connect() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden')
        return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING))
        return;
    if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
    }
    loadThemes();
    loadGlobalSettings();
    const agentStateBridge = requireCrtAgentStateBridge();
    const socket = new WebSocket(farmingWebSocketUrl());
    ws = socket;
    socket.onopen = () => {
        if (ws !== socket)
            return;
        console.log('Connected to server');
        const activeAgentId = pendingRuntimeSwitchAgentId || (isCrtSessionOpen()
            ? focusedAgentId
            : (!didApplyAgentDeeplink && !crtAgentDeeplinkFallbackPending
                ? requestedCrtAgentId()
                : null));
        socket.send(JSON.stringify({
            type: 'protocol-hello',
            protocolVersion: CRT_PROTOCOL_VERSION,
            initialStateScope: activeAgentId ? 'focused' : 'all',
            ...(activeAgentId ? { initialFocusedAgentId: activeAgentId } : {}),
        }));
        getSessionClient()?.focusAgent(activeAgentId, {
            activityScope: activeAgentId ? 'focused' : 'all',
            stateScope: activeAgentId ? 'focused' : 'all',
            streamScope: 'focused',
            previewScope: activeAgentId ? 'none' : 'all',
        });
        if (activeAgentId && terminal) {
            if (crtTerminalReplication) {
                clearPendingCrtTerminalFitResize(crtTerminalReplication);
                crtTerminalReplication.lastResizeCols = null;
                crtTerminalReplication.lastResizeRows = null;
                if (crtTerminalReplication.checkpointRetryTimer) {
                    clearTimeout(crtTerminalReplication.checkpointRetryTimer);
                    crtTerminalReplication.checkpointRetryTimer = null;
                }
                crtTerminalReplication.attachment.resetRecovery();
                crtTerminalReplication.attachment.beginRecovery();
                requestCrtTerminalReplay();
            }
        }
        loadAgents();
    };
    socket.onmessage = (event) => {
        if (ws !== socket)
            return;
        let parsed;
        try {
            parsed = JSON.parse(event.data);
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : 'Invalid Farming backend message');
            return;
        }
        let data;
        if (isCrtAgentStateMessageCandidate(parsed)) {
            const validation = agentStateBridge.validateServerMessage(parsed);
            if (!validation.ok) {
                console.error(validation.error);
                requestCrtAgentStateResync(socket, true);
                return;
            }
            data = validation.value;
        }
        else {
            data = parsed;
        }
        if (getSessionClient()?.handleServerMessage(data))
            return;
        if (data.type === 'protocol-hello') {
            if (!agentStateBridge.protocolCompatible(data.protocolVersion)) {
                if (agentStateBridge.claimProtocolUpgradeReload(CRT_PROTOCOL_VERSION, data.protocolVersion, window.sessionStorage, `crt:${farmingWebSocketUrl()}`)) {
                    window.location.reload();
                    return;
                }
                if (data.protocolVersion > CRT_PROTOCOL_VERSION) {
                    showCrtProtocolMismatchNotice('FARMING CRT PAGE OUT OF DATE', 'Reload this page to load the updated Farming CRT interface.');
                }
                else {
                    showCrtProtocolMismatchNotice('FARMING BACKEND OUT OF DATE', 'Update and restart the Farming backend, then reload this page.');
                }
                socket.close(4002, `Unsupported Farming protocol version ${data.protocolVersion}`);
            }
            return;
        }
        if (data.type === 'protocol-error') {
            console.error(data.message || 'Farming protocol error');
            return;
        }
        if (data.type === 'state') {
            if (agentStateResyncPending && data.snapshot && data.snapshot.offset !== 0)
                return;
            const prevAgentCount = state ? state.agents.length : 0;
            const nextState = applyCrtAgentStateSnapshotPage(data);
            if (!nextState) {
                requestCrtAgentStateResync(socket, true);
                return;
            }
            agentStateGeneration = data.generation;
            if (!agentStateSnapshotCursor)
                agentStateSequence = data.sequence;
            agentStateResyncPending = false;
            if (agentStateSnapshotCursor)
                armCrtAgentStateSnapshotDeadline(socket);
            else
                clearCrtAgentStateSnapshotDeadline();
            applyCrtWorkspaceState(nextState, prevAgentCount, !agentStateSnapshotCursor);
        }
        else if (data.type === 'state-delta') {
            if (agentStateResyncPending)
                return;
            if (agentStateSnapshotCursor) {
                requestCrtAgentStateResync(socket, true);
                return;
            }
            const disposition = agentStateBridge.agentStateDeltaDisposition(agentStateGeneration
                ? { generation: agentStateGeneration, sequence: agentStateSequence }
                : null, data.generation, data.sequence);
            if (disposition === 'ignore')
                return;
            if (disposition === 'resync') {
                requestCrtAgentStateResync(socket);
                return;
            }
            const previousState = state;
            const prevAgentCount = state ? state.agents.length : 0;
            const nextState = applyCrtAgentStateDelta(data);
            if (!nextState) {
                requestCrtAgentStateResync(socket);
                return;
            }
            agentStateSequence = data.sequence;
            if (nextState !== previousState)
                applyCrtWorkspaceState(nextState, prevAgentCount);
        }
        else if (data.type === 'agent-started') {
            selectCrtStartedAgent(data.agentId);
        }
        else if (data.type === 'agent-update') {
            const update = data.update;
            const agent = update && state && state.agents.find(candidate => candidate.id === update.agentId);
            if (agent && update.patch && typeof update.patch === 'object') {
                const previousTitle = getCrtAgentTitle(agent);
                Object.assign(agent, update.patch);
                if (agent.id === focusedAgentId) {
                    const nextTitle = getCrtAgentTitle(agent);
                    if (nextTitle !== previousTitle)
                        updateSessionTitleDisplay(nextTitle);
                }
                if (!openPendingRuntimeSwitchAgentIfReady()) {
                    renderCrtDashboardIfNeeded();
                    if (agent.id === focusedAgentId)
                        updateCrtRuntimeSwitchControl(agent);
                }
            }
        }
        else if (data.type === 'agent-read') {
            const read = data.read;
            const agent = read && state && state.agents.find(candidate => candidate.id === read.agentId);
            if (agent) {
                const readState = { ...read };
                delete readState.agentId;
                Object.assign(agent, readState);
                if (agent.id === focusedAgentId)
                    void markCrtAgentReadIfNeeded(agent);
                renderCrtDashboardIfNeeded();
            }
        }
        else if (data.type === 'acp-session-revision') {
            const update = data.session;
            const agent = update && state && state.agents.find(candidate => candidate.id === update.agentId);
            const previousCursor = update ? acpSessionRevisionCursors.get(update.agentId) : null;
            if (agent?.runtimeBinding?.kind === 'acp'
                && !(previousCursor?.sessionId === update.sessionId
                    && previousCursor.runtimeEpoch === update.runtimeEpoch
                    && Number(update.revision) <= previousCursor.revision)) {
                acpSessionRevisionCursors.set(update.agentId, {
                    sessionId: update.sessionId,
                    runtimeEpoch: update.runtimeEpoch,
                    revision: Number(update.revision),
                });
                agent.runtimeBinding.sessionRevision = Number(update.revision);
                agent.runtimeBinding.sessionUpdatedAt = String(update.updatedAt || '');
                if (agent.id === focusedAgentId) {
                    updateStructuredComposerState(agent);
                }
                else {
                    scheduleCrtStructuredPreviewRefresh(agent);
                }
            }
        }
        else if (data.type === 'session-preview') {
            const preview = data.preview;
            if (preview && preview.agentId) {
                if (preview.previewSnapshot && typeof preview.previewSnapshot === 'object') {
                    terminalPreviewSnapshots.set(preview.agentId, preview.previewSnapshot);
                }
                const agent = state && state.agents.find((candidate) => candidate.id === preview.agentId);
                if (agent) {
                    const previewChanged = typeof preview.previewText === 'string'
                        && preview.previewText !== agent.previewText;
                    agent.previewText = preview.previewText || agent.previewText;
                    agent.previewCols = preview.cols || agent.previewCols;
                    agent.previewRows = preview.rows || agent.previewRows;
                    // A null preview is not a completed new frame. Retain the last
                    // authoritative snapshot until a replacement is ready.
                    agent.previewSnapshot = preview.previewSnapshot || agent.previewSnapshot || null;
                    if (preview.terminalStatus)
                        agent.terminalStatus = preview.terminalStatus;
                    if (preview.runtimeObservation)
                        agent.runtimeObservation = preview.runtimeObservation;
                    if (isCrtSessionOpen())
                        dashboardRenderDeferred = true;
                    else
                        scheduleCrtPreviewCardRender(agent, previewChanged);
                }
            }
        }
        else if (data.type === 'session-output') {
            if (crtTerminalReplication) {
                handleCrtTerminalStream(data.stream);
                return;
            }
            const runtime = getSessionRuntime();
            const sessionToken = runtime ? runtime.getSessionToken() : 0;
            const runtimeResult = runtime ? runtime.handleStreamMessage(data.stream) : null;
            const patch = runtimeResult
                ? runtimeResult.patch
                : deriveSessionStreamPatch(data.stream, focusedAgentId, getActiveSessionSource());
            const shouldApply = runtime && runtimeResult
                ? runtime.isCurrentSession(runtimeResult.focusedAgentId, sessionToken)
                : Boolean(focusedAgentId && focusedAgentId === data.stream.agentId);
            if (patch && terminal && shouldApply) {
                terminal.write(patch.text);
                refreshSessionTerminalUi({ preserveSearchIndex: true });
                if (runtimeResult) {
                    focusedAgentId = runtimeResult.focusedAgentId;
                }
                else if (focusedAgentId) {
                    setSessionOutputLength(getSessionOutputLength() + patch.nextLengthDelta);
                }
            }
        }
        else if (data.type === 'agent-activity') {
            const activity = data.activity;
            const agent = activity && state && state.agents.find((candidate) => candidate.id === activity.agentId);
            if (agent) {
                Object.assign(agent, activity);
                if (isCrtSessionOpen())
                    dashboardRenderDeferred = true;
                else
                    scheduleCrtPreviewCardRender(agent);
            }
        }
        else if (data.type === 'agent-activity-snapshot') {
            if (state) {
                const agentsById = new Map(state.agents.map(agent => [agent.id, agent]));
                data.activities.forEach(activity => {
                    const agent = agentsById.get(activity.agentId);
                    if (agent)
                        Object.assign(agent, activity);
                });
                renderCrtDashboardIfNeeded();
            }
        }
        else if (data.type === 'system-stats') {
            updateSystemStats(data.stats, data.uptime);
        }
        else if (data.type === 'error') {
            if ((data.reason === 'delivery-not-confirmed' || data.reason === 'uncertain-input-fence')
                && typeof data.agentId === 'string'
                && data.agentId === focusedAgentId
                && data.agentId === crtTerminalReplication?.agentId
                && isCrtSessionOpen()) {
                reconcileCrtTerminalInputFence(data.agentId);
            }
            waitingForAgent = false;
            if (workspaceDirectoryPrompt?.kind === 'creating') {
                hideWorkspaceDirectoryPrompt({ focusInput: false });
            }
            alert('Error: ' + data.message);
        }
    };
    socket.onclose = (event) => {
        if (ws !== socket)
            return;
        ws = null;
        agentStateGeneration = '';
        agentStateSequence = -1;
        agentStateResyncPending = false;
        agentStateSnapshotAgents = [];
        agentStateSnapshotCursor = null;
        acpSessionRevisionCursors.clear();
        clearCrtAgentStateSnapshotDeadline();
        getSessionClient()?.handleTransportDisconnected();
        console.log('Disconnected from server');
        if (crtTerminalReplication) {
            clearPendingCrtTerminalFitResize(crtTerminalReplication);
            crtTerminalReplication.lastResizeCols = null;
            crtTerminalReplication.lastResizeRows = null;
            crtTerminalReplication.attachment.invalidateOperation();
            crtTerminalReplication.checkpointAbortController?.abort();
            crtTerminalReplication.checkpointAbortController = null;
            crtTerminalReplication.checkpointInFlight = false;
            if (crtTerminalReplication.checkpointRetryTimer) {
                clearTimeout(crtTerminalReplication.checkpointRetryTimer);
                crtTerminalReplication.checkpointRetryTimer = null;
            }
            crtTerminalReplication.attachment.resetRecovery();
            crtTerminalReplication.attachment.beginRecovery();
        }
        const terminalClose = event.code === 4001 || event.code === 4002;
        if (!terminalClose && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
            wsReconnectTimer = setTimeout(() => {
                wsReconnectTimer = null;
                connect();
            }, 1000);
        }
    };
    socket.onerror = (error) => {
        console.error('WebSocket error:', error);
        socket.close();
    };
}
function suspendCrtPageConnection() {
    document.body.classList.add('page-hidden');
    CrtBilling.suspend();
    if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
    }
    const socket = ws;
    ws = null;
    if (socket && socket.readyState < WebSocket.CLOSING)
        socket.close();
}
function resumeCrtPageConnection() {
    if (document.visibilityState === 'hidden')
        return;
    document.body.classList.remove('page-hidden');
    connect();
    CrtBilling.resume(crtMainView === 'billing');
}
function checkMainAgentStatus() {
    if (!state)
        return;
    const inputDialog = document.getElementById('input-dialog');
    const action = getCrtMainAgentDialogAction({
        currentState: state,
        mainView: crtMainView,
        dialogActive: Boolean(inputDialog && inputDialog.classList.contains('active')),
        pendingMainAgent: pendingMainAgentLaunch,
        sessionOpen: isCrtSessionOpen(),
    });
    if (action === 'hide') {
        hideInputDialog();
    }
    else if (action === 'show') {
        showInputDialog();
    }
}
function getCrtMainAgentDialogAction({ currentState, mainView = 'agents', dialogActive = false, pendingMainAgent = false, sessionOpen = false, } = {}) {
    if (!needsMainAgent(currentState)) {
        return dialogActive && pendingMainAgent ? 'hide' : 'none';
    }
    // A live regular Agent or an already-open session view owns the foreground.
    // Do not let the optional Main Agent onboarding dialog re-open over its
    // session or the surrounding search/billing controls after a state refresh.
    if (sessionOpen || getCrtLiveAgents(currentState).length > 0 || getCrtRegularAgents(currentState).length > 0) {
        return dialogActive && pendingMainAgent ? 'hide' : 'none';
    }
    if (mainView !== 'agents' || dialogActive)
        return 'none';
    return 'show';
}
function formatSystemClock(timestamp, timeZone) {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp))
        return '--';
    try {
        return new Intl.DateTimeFormat('sv-SE', {
            timeZone: typeof timeZone === 'string' ? timeZone : undefined,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        }).format(new Date(timestamp));
    }
    catch {
        return new Date(timestamp).toLocaleString(undefined, { hour12: false });
    }
}
function formatCrtTokenRate(value) {
    if (value === null || value === undefined || value === '')
        return '--';
    const rate = Number(value);
    if (!Number.isFinite(rate) || rate < 0)
        return '--';
    const rounded = rate < 10 ? Math.round(rate * 10) / 10 : Math.round(rate);
    if (rounded >= 1_000_000) {
        const compact = rounded / 1_000_000;
        return `${compact >= 10 ? Math.round(compact) : Math.round(compact * 10) / 10}M`;
    }
    if (rounded >= 1_000) {
        const compact = rounded / 1_000;
        return `${compact >= 10 ? Math.round(compact) : Math.round(compact * 10) / 10}K`;
    }
    return String(rounded);
}
function updateSystemStats(stats, uptime) {
    if (stats.cpu !== undefined) {
        document.getElementById('cpu-usage').textContent = String(stats.cpu);
    }
    if (stats.memory) {
        document.getElementById('mem-percentage').textContent = String(stats.memory.percentage ?? '');
    }
    if (stats.ip) {
        document.getElementById('system-ip').textContent = stats.ip;
    }
    if (stats.timestamp !== undefined) {
        document.getElementById('system-time').textContent = formatSystemClock(stats.timestamp, stats.timeZone);
    }
    if (uptime !== undefined) {
        const hours = Math.floor(uptime / 3600);
        const minutes = Math.floor((uptime % 3600) / 60);
        const seconds = uptime % 60;
        let uptimeStr = '';
        if (hours > 0) {
            uptimeStr = `${hours}h ${minutes}m`;
        }
        else if (minutes > 0) {
            uptimeStr = `${minutes}m ${seconds}s`;
        }
        else {
            uptimeStr = `${seconds}s`;
        }
        document.getElementById('uptime').textContent = uptimeStr;
    }
}
function isCrtLiveAgent(agent) {
    return Boolean(agent
        && agent.archived !== true
        && agent.status !== 'dead'
        && agent.status !== 'stopped');
}
function isCrtViewableAgent(agent) {
    if (!agent || agent.archived === true)
        return false;
    const status = agent.status;
    return isCrtLiveAgent(agent)
        || status === 'stopped'
        || status === 'dead';
}
function getCrtLiveAgents(currentState = state) {
    if (!currentState || !Array.isArray(currentState.agents))
        return [];
    return currentState.agents.filter(isCrtLiveAgent);
}
function getCrtRegularAgents(currentState = state) {
    if (!currentState || !Array.isArray(currentState.agents))
        return [];
    return currentState.agents.filter(isCrtLiveAgent).filter((agent) => (agent.id !== currentState.mainAgentId && agent.isMain !== true));
}
function crtAgentInventoryCounts(currentState) {
    const visibleAgents = getCrtLiveAgents(currentState);
    if (currentState
        && Number.isInteger(currentState.agentInventoryRunning)
        && Number.isInteger(currentState.agentInventoryTotal)) {
        return {
            running: Number(currentState.agentInventoryRunning),
            total: Number(currentState.agentInventoryTotal),
        };
    }
    return {
        running: visibleAgents.filter(agent => agent.status === 'running').length,
        total: visibleAgents.length,
    };
}
function updateCrtAgentInventoryStatus(currentState) {
    const inventory = crtAgentInventoryCounts(currentState);
    document.getElementById('active-agents').textContent = String(inventory.running);
    document.getElementById('total-agents').textContent = String(inventory.total);
}
function getCrtAgentRemovalFallback(currentState, removedAgentId) {
    const liveAgents = getCrtLiveAgents(currentState);
    const removedIndex = liveAgents.findIndex((agent) => agent.id === removedAgentId);
    const remaining = liveAgents.filter((agent) => agent.id !== removedAgentId);
    if (!remaining.length)
        return '';
    if (removedIndex < 0)
        return remaining[0].id;
    return remaining[Math.min(removedIndex, remaining.length - 1)].id;
}
function updateCrtAgentPageStatus(pageState) {
    const item = document.getElementById('agent-page-item');
    const status = document.getElementById('agent-page-status');
    if (item)
        item.hidden = pageState.totalPages <= 1;
    if (status)
        status.textContent = `${pageState.page + 1}/${pageState.totalPages}`;
}
function isCrtAgentOnCurrentPage(agentId) {
    const regularAgents = getCrtRegularAgents();
    const index = regularAgents.findIndex((agent) => agent.id === agentId);
    if (index < 0)
        return false;
    const start = crtAgentPage * crtAgentPageSize;
    return index >= start && index < start + crtAgentPageSize;
}
function moveCrtAgentPageSelection(key) {
    if (crtMainView !== 'agents' || (key !== 'ArrowUp' && key !== 'ArrowDown'))
        return false;
    const selected = document.querySelector('#map-area .agent-block.crt-nav-selected[data-agent-id]');
    if (!selected)
        return false;
    const regularAgents = getCrtRegularAgents();
    const itemIndex = regularAgents.findIndex((agent) => agent.id === selected.dataset.agentId);
    const targetIndex = getCrtAgentVerticalPageTarget({
        itemIndex,
        totalItems: regularAgents.length,
        pageSize: crtAgentPageSize,
        columns: crtAgentPageColumns,
        key,
    });
    if (targetIndex < 0)
        return false;
    crtNavigationKey = `agent:${regularAgents[targetIndex].id}`;
    crtAgentPage = Math.floor(targetIndex / crtAgentPageSize);
    renderState();
    return restoreCrtNavigationSelection();
}
function renderState() {
    if (!state)
        return;
    lastCrtDashboardSignature = crtDashboardStateSignature(state);
    // 更新吊顶的 Agent 数量
    const visibleAgents = getCrtLiveAgents(state);
    updateCrtAgentInventoryStatus(state);
    updateCrtBrandState(state);
    const mapArea = document.getElementById('map-area');
    const emptyState = document.getElementById('empty-state');
    const mainAgentPanel = document.getElementById('main-agent-panel');
    const mainAgentBlock = document.getElementById('main-agent-block');
    const agentBlocks = mapArea.querySelectorAll('.agent-block');
    agentBlocks.forEach(block => block.remove());
    mainAgentBlock.innerHTML = '';
    mainAgentBlock.removeAttribute('data-agent-id');
    mainAgentBlock.removeAttribute('data-crt-nav-key');
    const regularAgents = getCrtRegularAgents(state);
    const hasRegularAgents = regularAgents.length > 0;
    mapArea.classList.toggle('empty', !hasRegularAgents);
    emptyState.style.display = hasRegularAgents ? 'none' : 'flex';
    if (visibleAgents.length === 0) {
        mainAgentPanel.style.display = 'none';
        updateCrtAgentPageStatus(getCrtAgentPage([], 0, 1));
        if (crtMainView === 'agents' && !isCrtSessionOpen()) {
            showInputDialog();
        }
        return;
    }
    const pageLayout = calculateCrtAgentPageLayout(mapArea.clientWidth, mapArea.clientHeight, regularAgents.length);
    crtAgentPageSize = pageLayout.pageSize;
    crtAgentPageColumns = pageLayout.columns;
    const selectedRegularAgentIndex = regularAgents.findIndex((agent) => (crtNavigationKey === `agent:${agent.id}`));
    if (selectedRegularAgentIndex >= 0) {
        crtAgentPage = Math.floor(selectedRegularAgentIndex / crtAgentPageSize);
    }
    const agentPage = getCrtAgentPage(regularAgents, crtAgentPage, crtAgentPageSize);
    crtAgentPage = agentPage.page;
    updateCrtAgentPageStatus(agentPage);
    mapArea.style.setProperty('--crt-agent-page-columns', String(pageLayout.columns));
    mapArea.style.setProperty('--crt-agent-page-rows', String(pageLayout.rows));
    // 渲染 Main Agent 到右下角
    if (state.mainAgentId) {
        const currentState = state;
        const mainAgent = currentState.agents.find(a => a.id === currentState.mainAgentId);
        if (isCrtLiveAgent(mainAgent)) {
            mainAgentPanel.style.display = 'block';
            mainAgentBlock.dataset.crtNavKey = `agent:${mainAgent.id}`;
            mainAgentBlock.dataset.agentId = mainAgent.id;
            mainAgentBlock.tabIndex = -1;
            mainAgentBlock.setAttribute('role', 'button');
            const header = document.createElement('div');
            header.className = 'agent-header';
            header.textContent = getCrtAgentTitle(mainAgent);
            mainAgentBlock.appendChild(header);
            const status = document.createElement('div');
            status.className = 'agent-status';
            status.textContent = `${mainAgent.status} | ${mainAgent.activityLevel}`;
            mainAgentBlock.appendChild(status);
            const output = document.createElement('div');
            output.className = 'agent-output';
            output.style.height = '80px';
            renderCrtAgentOutput(output, mainAgent, { main: true });
            mainAgentBlock.appendChild(output);
            mainAgentBlock.onclick = () => openSession(mainAgent.id);
        }
        else {
            mainAgentPanel.style.display = 'none';
        }
    }
    else {
        mainAgentPanel.style.display = 'none';
    }
    // 渲染其他普通 agents 到地图
    agentPage.items.forEach((agent, pageItemIndex) => {
        const keyIndex = agentPage.start + pageItemIndex + 1;
        const block = document.createElement('div');
        const activityClass = globalSettings.crtDynamicHeatEnabled === true ? agent.activityLevel : '';
        block.className = `agent-block ${activityClass} ${agent.status} ${isCrtAgentWorking(agent) ? 'working' : ''} ${agent.unread === true ? 'unread' : ''}`;
        block.dataset.agentId = agent.id;
        block.dataset.crtNavKey = `agent:${agent.id}`;
        if (keyIndex === 1)
            block.dataset.crtNavDefault = 'true';
        block.tabIndex = -1;
        block.setAttribute('role', 'button');
        const keyHint = document.createElement('div');
        keyHint.className = 'key-hint';
        keyHint.textContent = `[${keyIndex}]`;
        block.appendChild(keyHint);
        const header = document.createElement('div');
        header.className = 'agent-header';
        header.textContent = getCrtAgentTitle(agent);
        header.title = getCrtAgentTitle(agent);
        block.appendChild(header);
        const status = document.createElement('div');
        status.className = 'agent-status';
        const projectName = getCrtProjectName(agent);
        status.textContent = [agent.status, agent.activityLevel, projectName].filter(Boolean).join(' | ');
        status.title = agent.projectWorkspace || agent.cwd || '';
        block.appendChild(status);
        const output = document.createElement('div');
        output.className = 'agent-output';
        renderCrtAgentOutput(output, agent);
        block.appendChild(output);
        block.onclick = () => openSession(agent.id);
        mapArea.appendChild(block);
    });
    restoreCrtNavigationSelection();
}
function generateKeyMap() {
    if (!state)
        return;
    keyMap = {};
    let keyIndex = 1;
    getCrtRegularAgents(state).forEach((agent) => {
        keyMap[keyIndex] = agent.id;
        keyIndex++;
    });
}
function showInputDialog(prefill = null) {
    hideWorkspaceDirectoryPrompt({ focusInput: false });
    clearCrtNavigationSelection();
    void loadAgents();
    const title = document.getElementById('dialog-title');
    const cancelButtonContainer = document.getElementById('cancel-button-container');
    const needMainAgent = needsMainAgent();
    pendingMainAgentLaunch = needMainAgent;
    pendingAgentLaunchPrefill = prefill && typeof prefill === 'object' ? prefill : null;
    if (needMainAgent) {
        title.textContent = 'Start Main Agent';
        cancelButtonContainer.style.display = 'none';
    }
    else {
        title.textContent = 'Start New Agent';
        cancelButtonContainer.style.display = 'block';
    }
    selectedAgentIndex = null;
    document.getElementById('agent-list').style.display = 'block';
    document.getElementById('workspace-input-container').style.display = 'none';
    document.getElementById('map-area').classList.add('hidden');
    document.getElementById('input-dialog').classList.add('active');
    resetWorkspaceHistorySelection();
    refreshWorkspaceMemoryUI();
    if (pendingAgentLaunchPrefill && !needMainAgent) {
        const requestedProgram = crtCommandProgram(pendingAgentLaunchPrefill.command || '');
        const requestedAgentIndex = agents.findIndex((agent) => crtCommandProgram(agent.name || '') === requestedProgram);
        if (requestedAgentIndex >= 0) {
            selectAgent(requestedAgentIndex);
            const workspaceInput = document.getElementById('workspace-input');
            workspaceInput.value = normalizeWorkspaceValue(pendingAgentLaunchPrefill.workspace || '');
            workspaceInput.placeholder = workspaceInput.value || '/path/to/workspace';
            workspaceInput.setSelectionRange(workspaceInput.value.length, workspaceInput.value.length);
            return;
        }
    }
    selectDefaultNewAgentNavigation();
}
function hideInputDialog(options = {}) {
    const needMainAgent = needsMainAgent();
    if (needMainAgent && options.force !== true) {
        return;
    }
    selectedAgentIndex = null;
    clearCrtNavigationSelection();
    pendingMainAgentLaunch = false;
    pendingAgentLaunchPrefill = null;
    waitingForAgent = false;
    hideWorkspaceDirectoryPrompt({ focusInput: false });
    document.getElementById('agent-list').style.display = 'block';
    document.getElementById('workspace-input-container').style.display = 'none';
    document.getElementById('input-dialog').classList.remove('active');
    document.getElementById('map-area').classList.toggle('hidden', crtMainView !== 'agents');
    resetWorkspaceHistorySelection();
}
function selectCrtStartedAgent(agentId) {
    const normalizedAgentId = String(agentId || '').trim();
    if (!normalizedAgentId)
        return false;
    waitingForAgent = false;
    hideInputDialog();
    crtNavigationKey = `agent:${normalizedAgentId}`;
    return restoreCrtNavigationSelection();
}
function isCrtAgentInteractive(agent) {
    return Boolean(agent && (agent.status === 'running' || agent.status === 'pending'));
}
function updateCrtTerminalInputState(agent) {
    if (!terminal || isStructuredRuntimeAgent(agent))
        return;
    const interactive = isCrtAgentInteractive(agent) && agent.archived !== true;
    terminal.options.disableStdin = !interactive;
    updateSessionTitleDisplay(`${getCrtAgentTitle(agent ?? undefined)}${interactive ? '' : ' [READ ONLY]'}`);
}
function structuredRuntimeKind(agent) {
    const kind = agent && agent.runtimeBinding && agent.runtimeBinding.kind;
    if (kind === 'acp')
        return 'ACP';
    return '';
}
function isStructuredRuntimeAgent(agent) {
    return Boolean(structuredRuntimeKind(agent));
}
function crtRuntimeView(agent) {
    return isStructuredRuntimeAgent(agent) ? 'chat' : 'terminal';
}
function canSwitchCrtAgentRuntime(agent) {
    const freshSwitchableTerminal = agent
        && agent.providerCapabilities?.runtimeSwitch === true
        && agent.runtimeBinding?.kind === 'terminal'
        && agent.providerSessionTemporary === true
        && agent.terminalInputReceived !== true;
    return Boolean(agent
        && agent.providerCapabilities?.runtimeSwitch === true
        && agent.providerCapabilities?.supportsChat === true
        && (agent.providerSessionTemporary !== true || freshSwitchableTerminal)
        && String(agent.providerSessionId || '').trim());
}
function crtRuntimeSwitchUnavailableReason(agent) {
    if (!agent || !agent.providerCapabilities?.runtimeSwitch || !agent.providerCapabilities?.supportsChat) {
        return '';
    }
    if (agent.providerSessionTemporary === true && agent.terminalInputReceived === true) {
        return 'MSG unavailable: this temporary Terminal session already has input and cannot be resumed safely.';
    }
    if (!String(agent.providerSessionId || '').trim()) {
        return 'MSG unavailable: this Agent has no resumable provider session yet.';
    }
    return '';
}
function isCrtRuntimeSwitchShortcut(event) {
    return Boolean(event
        && event.altKey
        && !event.ctrlKey
        && !event.shiftKey
        && !event.metaKey
        && (event.code === 'KeyM' || String(event.key || '').toLowerCase() === 'm'));
}
function hasCrtStructuredLocalEscapeAction(context = {}) {
    return Boolean(context.structuredTranscriptFocused
        || context.structuredToolFocused
        || context.structuredMenuItemFocused
        || context.structuredInterruptFocused
        || (context.structuredInputFocused && context.structuredComposerMenuOpen));
}
function resolveCrtSessionKeyboardCommand(event, context = {}) {
    if (!event)
        return '';
    const key = String(event.key || '').toLowerCase();
    const primaryModifier = Boolean(event.ctrlKey || event.metaKey);
    // Session-wide commands must remain reachable from every focus owner,
    // including the hidden Terminal IME bridge and every structured Chat control.
    if (primaryModifier && key === 'k')
        return 'kill';
    if (primaryModifier && key === 'escape')
        return 'close';
    // Plain Escape closes an idle Chat only when a more local transition does
    // not own it. Terminal keeps plain Escape for the running TUI.
    if (context.structuredSessionActive === true
        && key === 'escape'
        && !event.altKey
        && !event.shiftKey
        && event.isComposing !== true
        && context.composing !== true
        && !hasCrtStructuredLocalEscapeAction(context)) {
        return 'close';
    }
    return '';
}
function setCrtRuntimeSwitchStatus(message = '', error = false) {
    const status = document.getElementById('crt-runtime-switch-status');
    const messageNode = document.getElementById('crt-runtime-switch-message');
    if (!status || !messageNode)
        return;
    status.hidden = !message;
    status.classList.toggle('error', Boolean(error));
    messageNode.textContent = message;
}
function updateCrtRuntimeSwitchControl(agent) {
    const control = document.getElementById('crt-runtime-toggle');
    const chatButton = document.getElementById('crt-runtime-chat');
    const terminalButton = document.getElementById('crt-runtime-terminal');
    if (!control || !chatButton || !terminalButton)
        return;
    const supported = canSwitchCrtAgentRuntime(agent);
    const unavailableReason = crtRuntimeSwitchUnavailableReason(agent);
    const view = crtRuntimeView(agent);
    // Keep a disabled control visible for a provider that supports Chat when
    // this particular session cannot be resumed. Hiding it made a live
    // Terminal look like a product capability was missing, while silently
    // enabling it would risk replacing a temporary session and losing input.
    control.hidden = !supported && !unavailableReason;
    control.setAttribute('aria-busy', runtimeSwitchPending ? 'true' : 'false');
    chatButton.disabled = !supported || runtimeSwitchPending;
    terminalButton.disabled = !supported || runtimeSwitchPending;
    if (unavailableReason) {
        control.title = unavailableReason;
        control.setAttribute('aria-label', unavailableReason);
        chatButton.title = unavailableReason;
        terminalButton.title = unavailableReason;
    }
    else {
        control.removeAttribute('title');
        control.removeAttribute('aria-label');
        chatButton.title = 'Chat view [Alt+M]';
        terminalButton.title = 'Terminal view [Alt+M]';
    }
    chatButton.classList.toggle('active', view === 'chat');
    terminalButton.classList.toggle('active', view === 'terminal');
    chatButton.setAttribute('aria-pressed', view === 'chat' ? 'true' : 'false');
    terminalButton.setAttribute('aria-pressed', view === 'terminal' ? 'true' : 'false');
}
function updateCrtSessionCloseControl(agent) {
    const closeButton = document.querySelector('#session-modal .close-btn');
    if (!closeButton)
        return;
    const chat = isStructuredRuntimeAgent(agent);
    closeButton.textContent = chat ? 'CLOSE [ESC]' : 'CLOSE [CTRL+ESC]';
    closeButton.setAttribute('aria-label', chat
        ? 'Close session, Escape'
        : 'Close session, Ctrl+Escape');
}
function resetCrtRuntimeSwitchState(cancelRequest = true) {
    if (cancelRequest)
        runtimeSwitchRequestSequence += 1;
    runtimeSwitchPending = false;
    pendingRuntimeSwitchAgentId = '';
    pendingRuntimeSwitchMode = '';
    setCrtRuntimeSwitchStatus('');
}
function isCrtRuntimeSwitchTargetReady(agent, mode) {
    return Boolean(agent
        && (mode === 'chat' || mode === 'terminal')
        && crtRuntimeView(agent) === mode);
}
function openPendingRuntimeSwitchAgentIfReady() {
    if (!pendingRuntimeSwitchAgentId || !state)
        return false;
    const agent = state.agents.find((candidate) => candidate.id === pendingRuntimeSwitchAgentId);
    if (!agent
        || agent.archived === true
        || !isCrtRuntimeSwitchTargetReady(agent, pendingRuntimeSwitchMode))
        return false;
    const agentId = pendingRuntimeSwitchAgentId;
    resetCrtRuntimeSwitchState(false);
    openSession(agentId);
    return true;
}
async function switchCrtSessionRuntimeMode(mode) {
    if (runtimeSwitchPending || !focusedAgentId || !state)
        return;
    const agent = state.agents.find((candidate) => candidate.id === focusedAgentId);
    if (!canSwitchCrtAgentRuntime(agent))
        return;
    const targetMode = mode === 'terminal' ? 'terminal' : 'chat';
    if (crtRuntimeView(agent) === (targetMode === 'terminal' ? 'terminal' : 'chat'))
        return;
    const requestSequence = ++runtimeSwitchRequestSequence;
    runtimeSwitchPending = true;
    updateCrtRuntimeSwitchControl(agent);
    setCrtRuntimeSwitchStatus('RESTARTING AGENT...');
    try {
        const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agent.id)}`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agentRuntimeMode: targetMode })
        });
        const data = await response.json().catch(() => null);
        if (requestSequence !== runtimeSwitchRequestSequence)
            return;
        if (!response.ok || !data) {
            throw new Error(data && data.error ? data.error : `Failed to switch Agent runtime (${response.status})`);
        }
        pendingRuntimeSwitchAgentId = data.restartedAgentId || agent.id;
        pendingRuntimeSwitchMode = targetMode;
        setCrtRuntimeSwitchStatus('RESTORING SESSION...');
        getSessionClient()?.focusAgent(pendingRuntimeSwitchAgentId, {
            activityScope: 'focused',
            stateScope: 'focused',
            streamScope: 'focused',
            previewScope: 'none',
            refreshState: true,
        });
        openPendingRuntimeSwitchAgentIfReady();
    }
    catch (error) {
        if (requestSequence !== runtimeSwitchRequestSequence)
            return;
        runtimeSwitchPending = false;
        pendingRuntimeSwitchAgentId = '';
        pendingRuntimeSwitchMode = '';
        updateCrtRuntimeSwitchControl(state.agents.find((candidate) => candidate.id === focusedAgentId));
        setCrtRuntimeSwitchStatus(error instanceof Error && error.message ? error.message : 'Failed to switch Agent runtime', true);
    }
}
function toggleCrtSessionRuntimeMode() {
    if (!focusedAgentId || !state)
        return;
    const agent = state.agents.find((candidate) => candidate.id === focusedAgentId);
    if (!canSwitchCrtAgentRuntime(agent)) {
        const reason = crtRuntimeSwitchUnavailableReason(agent);
        if (reason)
            setCrtRuntimeSwitchStatus(reason, true);
        return;
    }
    void switchCrtSessionRuntimeMode(crtRuntimeView(agent) === 'chat' ? 'terminal' : 'chat');
}
function structuredTranscriptEndpoint(_agent) {
    return 'acp-transcript';
}
function structuredRuntimeStatus(agent) {
    if (!agent)
        return '';
    return String(agent.runtimeBinding?.state || 'idle');
}
function structuredRuntimeError(agent) {
    if (!agent)
        return '';
    return String(agent.runtimeBinding?.error || '');
}
function structuredComposerAction(agent, draft = '') {
    if (!isCrtAgentInteractive(agent) || structuredRuntimeError(agent))
        return 'disabled';
    if (structuredComposerAttachments.some(item => item.status === 'uploading'))
        return 'disabled';
    const status = String(structuredRuntimeStatus(agent) || 'idle');
    const working = ['working', 'waiting-for-permission'].includes(status);
    if (working) {
        if (agent.runtimeBinding?.kind === 'acp' && String(draft || '').trim())
            return 'send';
        return 'interrupt';
    }
    if (['starting', 'interrupting'].includes(status))
        return 'disabled';
    return String(draft || '').trim() || structuredComposerAttachments.some(item => item.status === 'ready')
        ? 'send'
        : 'disabled';
}
function queueStructuredComposerFollowUp(agentId, message, attachments = []) {
    const queue = structuredComposerPendingFollowUps.get(agentId) || [];
    queue.push({ message, attachments });
    structuredComposerPendingFollowUps.set(agentId, queue);
}
function flushStructuredComposerFollowUp(agent) {
    if (!agent || structuredRuntimeStatus(agent) !== 'idle')
        return;
    const queue = structuredComposerPendingFollowUps.get(agent.id);
    if (!queue || queue.length === 0)
        return;
    const next = queue.shift();
    if (!next)
        return;
    if (queue.length === 0)
        structuredComposerPendingFollowUps.delete(agent.id);
    if (!getSessionClient()?.sendComposerMessage(agent.id, next.message, next.attachments)) {
        queue.unshift(next);
        structuredComposerPendingFollowUps.set(agent.id, queue);
        return;
    }
    const generation = structuredSessionGeneration;
    setTimeout(() => void refreshStructuredSession(agent.id, true, generation), 160);
}
function structuredContextUsage(session) {
    const usage = session && session.usage;
    const usedTokens = usage && usage.used;
    const limitTokens = usage && usage.size;
    if (typeof usedTokens !== 'number'
        || !Number.isFinite(usedTokens)
        || usedTokens < 0
        || typeof limitTokens !== 'number'
        || !Number.isFinite(limitTokens)
        || limitTokens <= 0)
        return null;
    const percentUsed = Math.max(0, Math.min(100, Math.round(usedTokens / limitTokens * 100)));
    return {
        usedTokens,
        limitTokens,
        percentUsed,
        percentLeft: 100 - percentUsed,
    };
}
function formatStructuredUsage(session) {
    const contextUsage = structuredContextUsage(session);
    if (!contextUsage)
        return '';
    return `${formatCrtUsageValue(contextUsage.usedTokens)} / ${formatCrtUsageValue(contextUsage.limitTokens)} TOK`;
}
function updateStructuredUsageDisplay(element, session) {
    if (!element)
        return;
    const contextUsage = structuredContextUsage(session);
    element.textContent = formatStructuredUsage(session);
    if (!contextUsage) {
        element.removeAttribute('title');
        element.removeAttribute('aria-label');
        return;
    }
    const label = `Context window: ${contextUsage.percentUsed}% used (${contextUsage.percentLeft}% left)`;
    element.title = label;
    element.setAttribute('aria-label', label);
}
function structuredSelectOptions(option) {
    if (!option || !Array.isArray(option.options))
        return [];
    return option.options.flatMap((candidate) => (candidate && Array.isArray(candidate.options) ? candidate.options : [candidate])).filter(Boolean);
}
function structuredVisibleConfigOptions(session) {
    const options = session && Array.isArray(session.configOptions) ? session.configOptions : [];
    return options.filter((option) => (String(option && option.id || '').toLowerCase() !== 'mode'
        && String(option && option.category || '').toLowerCase() !== 'mode'));
}
function currentStructuredConfigLabel(session) {
    const options = structuredVisibleConfigOptions(session);
    const model = options.find((option) => option.type === 'select' && /(^|[\s_-])model([\s_-]|$)/i.test(`${option.id} ${option.name}`));
    if (!model)
        return 'CONFIG';
    const selected = structuredSelectOptions(model).find((option) => option.value === model.currentValue);
    return selected && selected.name ? selected.name : model.currentValue || 'CONFIG';
}
function structuredConfigValueLabel(option) {
    if (!option)
        return '';
    if (option.type === 'boolean')
        return option.currentValue ? 'ON' : 'OFF';
    const selected = structuredSelectOptions(option)
        .find((candidate) => candidate.value === option.currentValue);
    return selected && selected.name ? selected.name : String(option.currentValue || '');
}
function isCurrentStructuredSession(agentId, generation) {
    return Boolean(agentId
        && agentId === focusedAgentId
        && generation === structuredSessionGeneration);
}
function resetStructuredSessionControls() {
    structuredSessionSnapshot = null;
    renderStructuredSessionNotices();
    structuredSessionControlsLoading = false;
    structuredSessionControlsRevision = '';
    structuredComposerMenu = '';
    structuredComposerMenuOpenerId = '';
    structuredComposerMenuFocusPending = false;
    structuredComposerConfigId = '';
    const menu = document.getElementById('crt-structured-composer-menu');
    const commandButton = document.getElementById('crt-structured-command');
    const modeButton = document.getElementById('crt-structured-mode');
    const configButton = document.getElementById('crt-structured-config');
    const usage = document.getElementById('crt-structured-composer-usage');
    if (menu) {
        menu.hidden = true;
        menu.replaceChildren();
    }
    if (commandButton)
        commandButton.hidden = true;
    if (modeButton)
        modeButton.hidden = true;
    if (configButton)
        configButton.hidden = true;
    updateStructuredUsageDisplay(usage, null);
}
function setStructuredComposerMenu(menu, { focusFirst = false, opener = null } = {}) {
    if (opener && opener.id)
        structuredComposerMenuOpenerId = opener.id;
    structuredComposerMenu = structuredComposerMenu === menu ? '' : menu;
    if (structuredComposerMenu !== 'config')
        structuredComposerConfigId = '';
    structuredComposerMenuFocusPending = Boolean(structuredComposerMenu && focusFirst);
    renderStructuredSessionControls();
}
function structuredComposerToolbarButtons() {
    return [
        document.getElementById('crt-structured-attach'),
        document.getElementById('crt-structured-command'),
        document.getElementById('crt-structured-mode'),
        document.getElementById('crt-structured-config')
    ].filter((button) => Boolean(button && !button.hidden && !button.disabled));
}
function focusStructuredComposerToolbarButton(current, offset = 0) {
    const buttons = structuredComposerToolbarButtons();
    if (!buttons.length)
        return false;
    const currentIndex = current ? buttons.indexOf(current) : -1;
    const nextIndex = currentIndex < 0
        ? 0
        : (currentIndex + offset + buttons.length) % buttons.length;
    buttons[nextIndex].focus();
    return true;
}
function structuredComposerMenuButtons() {
    const menu = document.getElementById('crt-structured-composer-menu');
    if (!menu || menu.hidden)
        return [];
    return Array.from(menu.querySelectorAll('.crt-structured-menu-item'))
        .filter((button) => !button.disabled);
}
function focusStructuredComposerMenuButton(current, offset = 0) {
    const buttons = structuredComposerMenuButtons();
    if (!buttons.length)
        return false;
    const currentIndex = current ? buttons.indexOf(current) : -1;
    const activeIndex = buttons.findIndex((button) => button.classList.contains('active'));
    const nextIndex = currentIndex < 0
        ? Math.max(0, activeIndex)
        : (currentIndex + offset + buttons.length) % buttons.length;
    buttons[nextIndex].focus();
    buttons[nextIndex].scrollIntoView({ block: 'nearest' });
    return true;
}
function structuredComposerMenuPath() {
    return `${structuredComposerMenu}:${structuredComposerConfigId}`;
}
function captureStructuredComposerMenuFocus(menu) {
    const focused = document.activeElement && document.activeElement.closest
        ? document.activeElement.closest('.crt-structured-menu-item')
        : null;
    if (!focused || !menu.contains(focused))
        return null;
    const buttons = structuredComposerMenuButtons();
    return {
        path: structuredComposerMenuPath(),
        key: focused.dataset.menuKey || '',
        index: buttons.indexOf(focused)
    };
}
function restoreStructuredComposerMenuFocus(snapshot) {
    if (!snapshot || snapshot.path !== structuredComposerMenuPath())
        return false;
    const buttons = structuredComposerMenuButtons();
    if (!buttons.length)
        return false;
    const matching = snapshot.key
        ? buttons.find((button) => button.dataset.menuKey === snapshot.key)
        : null;
    const fallbackIndex = Math.min(Math.max(snapshot.index, 0), buttons.length - 1);
    const target = matching || buttons[fallbackIndex];
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
    return true;
}
function closeStructuredComposerMenu({ restoreFocus = true } = {}) {
    structuredComposerMenu = '';
    structuredComposerConfigId = '';
    structuredComposerMenuFocusPending = false;
    renderStructuredSessionControls();
    if (!restoreFocus)
        return;
    const opener = structuredComposerMenuOpenerId
        ? document.getElementById(structuredComposerMenuOpenerId)
        : null;
    if (opener && !opener.hidden && !opener.disabled)
        opener.focus();
}
function backStructuredComposerMenu() {
    if (structuredComposerMenu === 'config' && structuredComposerConfigId) {
        structuredComposerConfigId = '';
        structuredComposerMenuFocusPending = true;
        renderStructuredSessionControls();
        return;
    }
    closeStructuredComposerMenu();
}
async function patchStructuredAcpSession(agentId, generation, patch) {
    if (!isCurrentStructuredSession(agentId, generation))
        return;
    const openerId = structuredComposerMenuOpenerId;
    let response;
    let body;
    try {
        response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agentId)}/acp-session`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch)
        });
        body = await response.json().catch(() => null);
    }
    catch (error) {
        if (!isCurrentStructuredSession(agentId, generation))
            return;
        throw error;
    }
    if (!isCurrentStructuredSession(agentId, generation))
        return;
    if (!response.ok)
        throw new Error(body && body.error ? body.error : `Failed to update ACP session (${response.status})`);
    structuredComposerMenu = '';
    structuredComposerConfigId = '';
    await refreshStructuredSessionControls(agentId, true, generation);
    if (!isCurrentStructuredSession(agentId, generation))
        return;
    const opener = openerId ? document.getElementById(openerId) : null;
    if (opener && !opener.hidden && !opener.disabled)
        opener.focus();
}
function structuredMenuButton(label, description, active, onClick, menuKey = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `crt-structured-menu-item${active ? ' active' : ''}`;
    button.dataset.menuKey = menuKey;
    const title = document.createElement('span');
    title.textContent = String(label || '');
    button.appendChild(title);
    if (description) {
        const detail = document.createElement('small');
        detail.textContent = String(description);
        button.appendChild(detail);
    }
    button.onclick = onClick;
    return button;
}
function renderStructuredComposerMenu() {
    const menu = document.getElementById('crt-structured-composer-menu');
    if (!menu)
        return;
    const retainedFocus = captureStructuredComposerMenuFocus(menu);
    menu.replaceChildren();
    const session = structuredSessionSnapshot;
    const agentId = focusedAgentId;
    const generation = structuredSessionGeneration;
    if (!structuredComposerMenu || !session || !agentId) {
        menu.hidden = true;
        return;
    }
    const selectedConfig = structuredComposerMenu === 'config'
        ? structuredVisibleConfigOptions(session).find((option) => option.id === structuredComposerConfigId)
        : null;
    const title = document.createElement('div');
    title.className = 'crt-structured-menu-title';
    title.textContent = structuredComposerMenu === 'commands'
        ? 'COMMAND DIRECTORY'
        : structuredComposerMenu === 'mode'
            ? 'AGENT MODE'
            : selectedConfig ? `SESSION CONFIG / ${selectedConfig.name}` : 'SESSION CONFIG';
    const items = document.createElement('div');
    items.className = 'crt-structured-menu-items';
    if (structuredComposerMenu === 'commands') {
        const input = document.getElementById('crt-structured-input');
        const commandMatch = String(input && input.value || '').match(/^\/([^\s]*)$/);
        const query = commandMatch ? commandMatch[1].toLowerCase() : '';
        (session.availableCommands || [])
            .filter((command) => !query || String(command.name || '').toLowerCase().includes(query))
            .slice(0, 12)
            .forEach((command) => {
            items.appendChild(structuredMenuButton(`/${command.name}`, command.description || (command.input && command.input.hint) || '', false, () => {
                if (!input)
                    return;
                input.value = `/${command.name} `;
                resizeStructuredComposerInput(input);
                structuredComposerMenu = '';
                renderStructuredSessionControls();
                updateStructuredComposerState(state && state.agents.find((agent) => agent.id === focusedAgentId));
                input.focus();
            }, `command:${command.name}`));
        });
    }
    else if (structuredComposerMenu === 'mode') {
        const modes = session.modes && Array.isArray(session.modes.availableModes) ? session.modes.availableModes : [];
        const current = session.currentModeId || (session.modes && session.modes.currentModeId) || '';
        modes.forEach((mode) => {
            items.appendChild(structuredMenuButton(mode.name || mode.id, mode.description || '', mode.id === current, () => {
                void patchStructuredAcpSession(agentId, generation, { modeId: mode.id }).catch(showStructuredComposerError);
            }, `mode:${mode.id}`));
        });
    }
    else if (!selectedConfig) {
        structuredVisibleConfigOptions(session).forEach((option) => {
            items.appendChild(structuredMenuButton(`${option.name}: ${structuredConfigValueLabel(option)}`, option.description || '', false, () => {
                structuredComposerConfigId = option.id;
                structuredComposerMenuFocusPending = true;
                renderStructuredSessionControls();
            }, `config:${option.id}`));
        });
    }
    else if (selectedConfig.type === 'boolean') {
        [false, true].forEach((value) => {
            items.appendChild(structuredMenuButton(value ? 'ON' : 'OFF', selectedConfig.description || '', selectedConfig.currentValue === value, () => {
                void patchStructuredAcpSession(agentId, generation, { configId: selectedConfig.id, value }).catch(showStructuredComposerError);
            }, `boolean:${value}`));
        });
    }
    else {
        structuredSelectOptions(selectedConfig).forEach((candidate) => {
            items.appendChild(structuredMenuButton(candidate.name || candidate.value, candidate.description || '', candidate.value === selectedConfig.currentValue, () => {
                void patchStructuredAcpSession(agentId, generation, { configId: selectedConfig.id, value: candidate.value }).catch(showStructuredComposerError);
            }, `option:${candidate.value}`));
        });
    }
    menu.append(title, items);
    menu.hidden = false;
    if (structuredComposerMenuFocusPending) {
        structuredComposerMenuFocusPending = false;
        window.requestAnimationFrame(() => focusStructuredComposerMenuButton(null, 0));
    }
    else {
        restoreStructuredComposerMenuFocus(retainedFocus);
    }
}
function renderStructuredSessionControls() {
    renderStructuredSessionNotices();
    const session = structuredSessionSnapshot;
    const commandButton = document.getElementById('crt-structured-command');
    const modeButton = document.getElementById('crt-structured-mode');
    const configButton = document.getElementById('crt-structured-config');
    const usage = document.getElementById('crt-structured-composer-usage');
    if (!commandButton || !modeButton || !configButton || !usage)
        return;
    const commands = session && Array.isArray(session.availableCommands) ? session.availableCommands : [];
    const modes = session && session.modes && Array.isArray(session.modes.availableModes) ? session.modes.availableModes : [];
    const configs = structuredVisibleConfigOptions(session);
    commandButton.hidden = commands.length === 0;
    modeButton.hidden = modes.length === 0;
    configButton.hidden = configs.length === 0;
    const currentMode = modes.find((mode) => mode.id === (session && (session.currentModeId || (session.modes && session.modes.currentModeId))));
    modeButton.textContent = `[MODE ${currentMode ? currentMode.name : ''}]`;
    configButton.textContent = `[${currentStructuredConfigLabel(session)}]`;
    updateStructuredUsageDisplay(usage, session);
    renderStructuredComposerMenu();
}
function renderStructuredSessionNotices() {
    const container = document.getElementById('crt-structured-session-notices');
    if (!container)
        return;
    const session = structuredSessionSnapshot;
    container.replaceChildren();
    const agentId = focusedAgentId;
    const generation = structuredSessionGeneration;
    if (!session || !agentId)
        return;
    for (const notice of session.notices || []) {
        const panel = document.createElement('section');
        const severity = ['warning', 'error'].includes(notice.severity) ? notice.severity : 'info';
        panel.className = `crt-structured-permission crt-session-notice ${severity}`;
        panel.setAttribute('role', severity === 'info' ? 'status' : 'alert');
        const title = document.createElement('strong');
        title.className = 'crt-structured-permission-title';
        title.textContent = notice.title;
        const detail = document.createElement('p');
        detail.textContent = notice.description || '';
        const dismiss = document.createElement('button');
        dismiss.type = 'button';
        dismiss.textContent = '[CLOSE]';
        dismiss.setAttribute('aria-label', `Close: ${notice.title}`);
        dismiss.onclick = async (event) => {
            if (event.detail === 0)
                document.getElementById('crt-structured-input')?.focus({ preventScroll: true });
            dismiss.disabled = true;
            try {
                const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agentId)}/acp-notices/${encodeURIComponent(session.sessionId)}/${encodeURIComponent(notice.id)}`), {
                    method: 'DELETE', signal: window.AbortSignal.timeout(15000),
                });
                if (!isCurrentStructuredSession(agentId, generation))
                    return;
                if (!response.ok)
                    throw new Error('Could not close this notice. Try again.');
                session.notices = session.notices?.filter(item => item.id !== notice.id);
                panel.remove();
                await refreshStructuredSessionControls(agentId, true, generation);
            }
            catch (error) {
                if (isCurrentStructuredSession(agentId, generation))
                    showStructuredComposerError(error);
            }
            finally {
                dismiss.disabled = false;
            }
        };
        const actions = document.createElement('div');
        actions.className = 'crt-structured-permission-actions';
        actions.appendChild(dismiss);
        panel.append(title, detail, actions);
        container.appendChild(panel);
    }
}
async function refreshStructuredSessionControls(agentId = focusedAgentId, force = false, generation = structuredSessionGeneration) {
    if (!agentId)
        return;
    if (!isCurrentStructuredSession(agentId, generation) || structuredSessionControlsLoading)
        return;
    const agent = state && state.agents.find((candidate) => candidate.id === agentId);
    if (!agent || agent.runtimeBinding?.kind !== 'acp') {
        resetStructuredSessionControls();
        return;
    }
    const revision = String(agent.runtimeBinding.sessionUpdatedAt || '');
    if (!force && ((revision && revision === structuredSessionControlsRevision)
        || (!revision && structuredSessionSnapshot)))
        return;
    structuredSessionControlsLoading = true;
    try {
        const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agentId)}/acp-session?includeEntries=0`));
        const body = await response.json().catch(() => null);
        if (!isCurrentStructuredSession(agentId, generation))
            return;
        if (!response.ok || !body || !body.session) {
            throw new Error(body && body.error ? body.error : `Failed to read ACP session (${response.status})`);
        }
        structuredSessionSnapshot = body.session;
        structuredSessionControlsRevision = revision || String(body.session.updatedAt || Date.now());
        renderStructuredSessionControls();
    }
    catch (error) {
        if (!isCurrentStructuredSession(agentId, generation))
            return;
        showStructuredComposerError(error);
    }
    finally {
        if (isCurrentStructuredSession(agentId, generation)) {
            structuredSessionControlsLoading = false;
        }
    }
}
function showStructuredComposerError(error) {
    const status = document.getElementById('crt-structured-composer-status');
    if (!status)
        return;
    status.textContent = error instanceof Error && error.message
        ? error.message
        : String(error || 'Structured session error');
    status.classList.add('error');
}
function resizeStructuredComposerInput(input) {
    if (!input)
        return;
    input.style.height = 'auto';
    const maxHeight = Number.parseFloat(window.getComputedStyle(input).maxHeight) || 168;
    const nextHeight = Math.min(input.scrollHeight, maxHeight);
    input.style.height = `${nextHeight}px`;
    input.style.overflowY = input.scrollHeight > maxHeight ? 'auto' : 'hidden';
    requestAnimationFrame(updateStructuredTranscriptScrollState);
}
function updateStructuredTranscriptScrollState() {
    const container = document.getElementById('terminal-output');
    const status = document.getElementById('crt-structured-composer-status');
    if (!container || !status || !container.classList.contains('crt-structured-session'))
        return false;
    const scrollable = container.scrollHeight > container.clientHeight + 2;
    const active = scrollable && document.activeElement === container;
    container.tabIndex = scrollable ? 0 : -1;
    status.dataset.scrollActive = active ? 'true' : 'false';
    status.dataset.scrollHint = !scrollable
        ? ''
        : active
            ? '[↑/↓] SCROLL  [SHIFT+↑/↓] TOP/BOTTOM  [ENTER] LATEST  [ESC] INPUT'
            : '[TAB] SCROLL';
    return scrollable;
}
function focusStructuredTranscript() {
    const container = document.getElementById('terminal-output');
    if (!container || !updateStructuredTranscriptScrollState())
        return false;
    container.focus({ preventScroll: true });
    updateStructuredTranscriptScrollState();
    return true;
}
function setStructuredComposerActive(active) {
    const composer = document.getElementById('crt-structured-composer');
    const input = document.getElementById('crt-structured-input');
    const statusNode = document.getElementById('crt-structured-composer-status');
    if (composer)
        composer.classList.toggle('active', active);
    if (!active && input) {
        input.value = '';
        input.disabled = false;
        resizeStructuredComposerInput(input);
    }
    if (!active) {
        structuredComposerRestoreFocusAfterInterrupt = false;
        structuredComposerAttachments = [];
        structuredComposerHistoryIndex = -1;
        resetStructuredSessionControls();
        renderStructuredComposerAttachments();
        const notices = document.getElementById('crt-structured-composer-notices');
        if (notices)
            notices.replaceChildren();
    }
    if (!active && statusNode) {
        statusNode.textContent = '';
        delete statusNode.dataset.scrollActive;
        delete statusNode.dataset.scrollHint;
        statusNode.classList.remove('error');
    }
}
function updateStructuredComposerState(agent, { refreshControls = true } = {}) {
    const input = document.getElementById('crt-structured-input');
    const sendButton = document.getElementById('crt-structured-send');
    const statusNode = document.getElementById('crt-structured-composer-status');
    if (!input || !sendButton || !statusNode)
        return;
    const kind = structuredRuntimeKind(agent);
    const runtimeStatus = structuredRuntimeStatus(agent);
    const error = structuredRuntimeError(agent);
    const action = structuredComposerAction(agent, input.value);
    flushStructuredComposerFollowUp(agent);
    const busy = ['starting', 'interrupting'].includes(runtimeStatus);
    input.disabled = !isCrtAgentInteractive(agent) || Boolean(error) || busy;
    if (structuredComposerRestoreFocusAfterInterrupt && !input.disabled) {
        structuredComposerRestoreFocusAfterInterrupt = false;
        requestAnimationFrame(() => input.focus());
    }
    sendButton.disabled = action === 'disabled';
    sendButton.dataset.action = action;
    sendButton.textContent = action === 'interrupt' ? 'BREAK [ESC]' : 'SEND [ENTER]';
    input.placeholder = error
        ? 'Session unavailable'
        : (busy ? 'Agent is changing state...' : 'Type a message...');
    statusNode.textContent = error || `${kind} ${String(runtimeStatus || 'idle').toUpperCase()}`;
    statusNode.classList.toggle('error', Boolean(error));
    renderStructuredPermissions(agent);
    if (refreshControls && agent && agent.runtimeBinding?.kind === 'acp') {
        void refreshStructuredSessionControls(agent.id);
    }
}
function structuredAttachmentId(file) {
    return `crt-${Date.now()}-${String(file && file.name || 'attachment')}-${Math.random().toString(36).slice(2, 8)}`;
}
function structuredAttachmentBlock(current, block) {
    const text = String(current || '').trimEnd();
    const next = String(block || '').trimEnd();
    if (!next)
        return text;
    return `${text}${text ? '\n\n' : ''}${next}`;
}
function renderStructuredComposerAttachments() {
    const container = document.getElementById('crt-structured-attachments');
    if (!container)
        return;
    container.replaceChildren();
    structuredComposerAttachments.forEach((attachment) => {
        const row = document.createElement('div');
        row.className = 'crt-structured-attachment';
        const stateLabel = attachment.status === 'uploading'
            ? 'LOADING'
            : attachment.status === 'error' ? 'ERROR' : 'READY';
        const label = document.createElement('span');
        label.textContent = `[${stateLabel}] ${attachment.name}`;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '[REMOVE]';
        remove.setAttribute('aria-label', `Remove ${attachment.name}`);
        remove.onclick = () => {
            structuredComposerAttachments = structuredComposerAttachments.filter((item) => item.id !== attachment.id);
            renderStructuredComposerAttachments();
            updateStructuredComposerState(state && state.agents.find((agent) => agent.id === focusedAgentId));
        };
        row.append(label, remove);
        container.appendChild(row);
    });
}
function readStructuredTextFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new window.FileReader();
        reader.onerror = () => reject(reader.error || new Error('File read failed'));
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.readAsText(file);
    });
}
async function prepareStructuredAttachment(file) {
    const attachment = {
        id: structuredAttachmentId(file),
        kind: String(file.type || '').startsWith('audio/') ? 'audio' : 'image',
        name: file.name || 'attachment',
        status: 'uploading',
        messageBlock: ''
    };
    structuredComposerAttachments.push(attachment);
    renderStructuredComposerAttachments();
    try {
        if (String(file.type || '').startsWith('image/') || String(file.type || '').startsWith('audio/')) {
            const image = attachment.kind === 'image';
            const response = await fetch(farmingApiPath(image ? '/attachments/image' : '/attachments/audio'), {
                method: 'POST',
                headers: { 'Content-Type': file.type || (image ? 'image/png' : 'audio/wav') },
                body: file
            });
            const body = await response.json().catch(() => null);
            if (!response.ok || !body || !body.path)
                throw new Error(`${image ? 'Image' : 'Audio'} upload failed (${response.status})`);
            attachment.path = body.path;
            attachment.type = body.type || file.type || 'image/png';
            attachment.size = Number(body.size) || file.size || 0;
            attachment.messageBlock = image
                ? `Attached image: ${body.name || attachment.name}\n\nImage path: ${body.path}`
                : `Attached audio: ${body.name || attachment.name}\n\nAudio path: ${body.path}`;
        }
        else {
            const content = await readStructuredTextFile(file);
            const limit = 50000;
            const truncated = content.length > limit;
            attachment.messageBlock = `Attached file: ${attachment.name}\n\n${content.slice(0, limit)}${truncated ? `\n\n[File truncated after ${limit} characters]` : ''}`;
        }
        attachment.status = 'ready';
    }
    catch (error) {
        attachment.status = 'error';
        attachment.messageBlock = '';
        attachment.error = error instanceof Error && error.message ? error.message : 'Attachment failed';
        showStructuredComposerError(error);
    }
    renderStructuredComposerAttachments();
    updateStructuredComposerState(state && state.agents.find((agent) => agent.id === focusedAgentId));
}
function addStructuredAttachmentFiles(files) {
    Array.from(files || []).forEach((file) => void prepareStructuredAttachment(file));
}
function structuredComposerMessage(draft) {
    return structuredComposerAttachments
        .filter((attachment) => attachment.status === 'ready' && attachment.messageBlock && !attachment.path)
        .reduce((message, attachment) => structuredAttachmentBlock(message, attachment.messageBlock), String(draft || ''))
        .trim();
}
function structuredComposerPromptAttachments() {
    return structuredComposerAttachments.flatMap((attachment) => (attachment.status === 'ready' && attachment.path
        ? [{
                kind: attachment.kind,
                path: attachment.path,
                name: attachment.name,
                type: attachment.type,
                size: attachment.size,
            }]
        : []));
}
function structuredComposerRequestKey(agentId, message, attachments = []) {
    return JSON.stringify({
        agentId,
        message,
        attachments: attachments.map((attachment) => ({
            kind: attachment.kind,
            path: attachment.path,
            type: attachment.type,
        })),
    });
}
function structuredComposerRequestId(requestKey) {
    const existing = structuredComposerRequestIds.get(requestKey);
    if (existing)
        return existing;
    const requestId = globalThis.crypto?.randomUUID?.()
        || `composer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    structuredComposerRequestIds.set(requestKey, requestId);
    return requestId;
}
function structuredComposerHistoryFor(agentId) {
    if (!agentId)
        return [];
    return structuredComposerHistory.get(agentId) || [];
}
function addStructuredComposerHistory(agentId, value) {
    const draft = String(value || '').trim();
    if (!agentId || !draft)
        return;
    const history = structuredComposerHistoryFor(agentId).filter((entry) => entry !== draft);
    history.push(draft);
    structuredComposerHistory.set(agentId, history.slice(-50));
    structuredComposerHistoryIndex = -1;
}
function navigateStructuredComposerHistory(input, direction) {
    const history = structuredComposerHistoryFor(focusedAgentId);
    if (!history.length)
        return false;
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
    if ((direction < 0 && !atStart) || (direction > 0 && !atEnd))
        return false;
    if (direction < 0) {
        structuredComposerHistoryIndex = structuredComposerHistoryIndex < 0
            ? history.length - 1
            : Math.max(0, structuredComposerHistoryIndex - 1);
    }
    else if (structuredComposerHistoryIndex >= 0) {
        structuredComposerHistoryIndex += 1;
        if (structuredComposerHistoryIndex >= history.length)
            structuredComposerHistoryIndex = -1;
    }
    else {
        return false;
    }
    input.value = structuredComposerHistoryIndex < 0 ? '' : history[structuredComposerHistoryIndex];
    resizeStructuredComposerInput(input);
    const cursor = input.value.length;
    input.setSelectionRange(cursor, cursor);
    return true;
}
function renderStructuredPermissions(agent) {
    const container = document.getElementById('crt-structured-composer-notices');
    if (!container)
        return;
    container.replaceChildren();
    if (!agent || agent.runtimeBinding?.kind !== 'acp')
        return;
    const agentId = agent.id;
    const generation = structuredSessionGeneration;
    const runtime = agent.runtimeBinding;
    const requests = (Array.isArray(runtime.pendingPermissions) && runtime.pendingPermissions.length
        ? runtime.pendingPermissions
        : (runtime.pendingPermission ? [runtime.pendingPermission] : []));
    requests.forEach((request) => {
        const panel = document.createElement('section');
        panel.className = 'crt-structured-permission';
        const title = document.createElement('div');
        title.className = 'crt-structured-permission-title';
        title.textContent = `PERMISSION REQUEST / ${request.toolCall && request.toolCall.kind || 'TOOL'}`;
        const description = document.createElement('p');
        description.textContent = request.toolCall && request.toolCall.title || 'Agent requests permission to continue.';
        const actions = document.createElement('div');
        actions.className = 'crt-structured-permission-actions';
        (request.options || []).forEach((option) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = `[${option.name}]`;
            button.onclick = () => void respondToStructuredPermission(agentId, generation, request.requestId, option.optionId, false);
            actions.appendChild(button);
        });
        const decline = document.createElement('button');
        decline.type = 'button';
        decline.textContent = '[DECLINE]';
        decline.onclick = () => void respondToStructuredPermission(agentId, generation, request.requestId, undefined, true);
        actions.appendChild(decline);
        panel.append(title, description, actions);
        container.appendChild(panel);
    });
}
async function respondToStructuredPermission(agentId, generation, requestId, optionId, cancelled) {
    if (!isCurrentStructuredSession(agentId, generation))
        return;
    let response;
    let body;
    try {
        response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agentId)}/acp-permission`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId, optionId, cancelled: cancelled === true })
        });
        body = await response.json().catch(() => null);
    }
    catch (error) {
        if (isCurrentStructuredSession(agentId, generation))
            showStructuredComposerError(error);
        return;
    }
    if (!isCurrentStructuredSession(agentId, generation))
        return;
    if (!response.ok) {
        showStructuredComposerError(new Error(body && body.error ? body.error : `Permission response failed (${response.status})`));
    }
}
function structuredTranscriptContentText(content) {
    return (Array.isArray(content) ? content : [])
        .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('')
        .trim();
}
function structuredTranscriptContentImages(content) {
    return (Array.isArray(content) ? content : [])
        .filter((block) => (block?.type === 'image'
        && ((typeof block.url === 'string' && block.url.length > 0)
            || (typeof block.data === 'string' && block.data.length > 0))));
}
function structuredTranscriptTurns(transcript) {
    if (transcript && Array.isArray(transcript.turns))
        return transcript.turns;
    const entries = transcript && Array.isArray(transcript.entries) ? transcript.entries : [];
    const turns = [];
    let current = null;
    entries.forEach((entry) => {
        if (!entry || entry.internal === true || entry.type !== 'message')
            return;
        const text = structuredTranscriptContentText(entry.content);
        const images = structuredTranscriptContentImages(entry.content);
        if (!text && images.length === 0)
            return;
        if (entry.role === 'user') {
            current = {
                id: entry.id || `user-${turns.length}`,
                userMessage: text,
                userImages: images,
                finalMessage: '',
                resultImages: [],
            };
            turns.push(current);
            return;
        }
        if (entry.role !== 'assistant')
            return;
        // Distinct assistant entries (including later notices) must not replace
        // an earlier response or its images in the same user turn.
        if (!current || current.finalMessage || (current.resultImages?.length || 0) > 0) {
            current = { id: entry.id || `assistant-${turns.length}`, userMessage: '', finalMessage: '' };
            turns.push(current);
        }
        current.finalMessage = text;
        current.resultImages = images;
    });
    const lastTurn = turns[turns.length - 1];
    if (lastTurn) {
        lastTurn.status = ['working', 'waiting-for-permission', 'waiting-for-input', 'interrupting'].includes(transcript?.state || '')
            ? 'inProgress' : 'completed';
        lastTurn.stopReason = transcript?.stopReason;
    }
    return turns;
}
function normalizeCrtStructuredPreviewText(value, limit = 240) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text.length <= limit)
        return text;
    return `${text.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}
function structuredTranscriptAttachmentLabel(content) {
    const blocks = Array.isArray(content) ? content : [];
    const labels = blocks.flatMap((block) => {
        const type = String(block && block.type || '').toLowerCase();
        if (type.includes('image'))
            return ['Image attachment'];
        if (type.includes('audio'))
            return ['Audio attachment'];
        if (type.includes('file') || type.includes('resource'))
            return ['File attachment'];
        return [];
    });
    return Array.from(new Set(labels)).join(' + ');
}
function crtStructuredPreviewMessageLines(transcript, limit = 8) {
    const maxLines = Math.max(1, Number(limit) || 8);
    const turnLines = structuredTranscriptTurns(transcript).flatMap((turn) => [
        turn && turn.userMessage
            ? { role: 'user', label: 'YOU', text: normalizeCrtStructuredPreviewText(turn.userMessage) }
            : null,
        turn && turn.finalMessage
            ? { role: 'assistant', label: 'AGENT', text: normalizeCrtStructuredPreviewText(turn.finalMessage) }
            : null,
    ]).filter((line) => line !== null);
    if (turnLines.length > 0)
        return turnLines.slice(-maxLines);
    const entries = transcript && Array.isArray(transcript.entries)
        ? transcript.entries
            .filter((entry) => (entry
            && entry.internal !== true
            && entry.type === 'message'
            && (entry.role === 'user' || entry.role === 'assistant')))
            .map((entry) => ({
            role: entry.role,
            label: entry.role === 'user' ? 'YOU' : 'AGENT',
            text: normalizeCrtStructuredPreviewText(structuredTranscriptContentText(entry.content))
                || structuredTranscriptAttachmentLabel(entry.content),
        }))
            .filter((line) => line.text)
        : [];
    return entries.slice(-maxLines);
}
function structuredEntryActivityText(entry) {
    if (!entry || entry.internal === true)
        return '';
    if (entry.type === 'tool') {
        const title = normalizeCrtStructuredPreviewText(entry.title || entry.kind || 'Tool activity', 160);
        const status = normalizeCrtStructuredPreviewText(entry.status, 40).replaceAll('_', ' ');
        return [title, status].filter(Boolean).join(' · ');
    }
    if (entry.type === 'thought') {
        return normalizeCrtStructuredPreviewText(structuredTranscriptContentText(entry.content), 180);
    }
    if (entry.type === 'plan') {
        const steps = Array.isArray(entry.entries) ? entry.entries : [];
        const current = steps.find((step) => step && step.status === 'in_progress')
            || [...steps].reverse().find((step) => step && step.status !== 'completed')
            || steps.at(-1);
        return normalizeCrtStructuredPreviewText(current && (current.content || current.title), 180);
    }
    return '';
}
function buildCrtStructuredPreview(transcript, agent = null) {
    const entries = transcript && Array.isArray(transcript.entries)
        ? transcript.entries.filter((entry) => entry && entry.internal !== true)
        : [];
    const turns = structuredTranscriptTurns(transcript);
    const latestTurn = turns.at(-1) || null;
    const messageLines = crtStructuredPreviewMessageLines(transcript);
    let userText = normalizeCrtStructuredPreviewText(latestTurn && latestTurn.userMessage);
    let assistantText = normalizeCrtStructuredPreviewText(latestTurn && latestTurn.finalMessage);
    let activityText = '';
    if (entries.length > 0) {
        let latestUserIndex = -1;
        for (let index = entries.length - 1; index >= 0; index -= 1) {
            const entry = entries[index];
            if (entry?.type === 'message' && entry.role === 'user') {
                latestUserIndex = index;
                break;
            }
        }
        const latestUser = latestUserIndex >= 0 ? entries[latestUserIndex] : null;
        if (latestUser) {
            userText = normalizeCrtStructuredPreviewText(structuredTranscriptContentText(latestUser.content))
                || structuredTranscriptAttachmentLabel(latestUser.content);
        }
        const turnEntries = latestUserIndex >= 0 ? entries.slice(latestUserIndex + 1) : entries;
        const latestAssistant = [...turnEntries].reverse().find((entry) => (entry.type === 'message' && entry.role === 'assistant'));
        if (latestAssistant) {
            assistantText = normalizeCrtStructuredPreviewText(structuredTranscriptContentText(latestAssistant.content))
                || structuredTranscriptAttachmentLabel(latestAssistant.content);
        }
        activityText = [...turnEntries].reverse().map(structuredEntryActivityText).find(Boolean) || '';
    }
    else if (latestTurn && Array.isArray(latestTurn.processItems)) {
        const processItem = [...latestTurn.processItems].reverse().find(Boolean);
        activityText = normalizeCrtStructuredPreviewText(processItem && (processItem.detail || processItem.title), 180);
    }
    return {
        messageLines,
        userText,
        assistantText,
        activityText,
        state: String(structuredRuntimeStatus(agent) || (transcript && transcript.state) || ''),
    };
}
function crtStructuredPreviewRevision(agent) {
    if (!agent || !isStructuredRuntimeAgent(agent))
        return '';
    const runtime = agent.runtimeBinding;
    return JSON.stringify([
        structuredRuntimeKind(agent),
        structuredRuntimeStatus(agent),
        runtime.sessionRevision || 0,
        runtime.sessionUpdatedAt || '',
        runtime.transcriptUpdatedAt || '',
        runtime.turnId || '',
        agent.lastActivity || 0,
    ]);
}
function pruneCrtStructuredPreviews(currentState = state) {
    const visibleIds = new Set(getCrtLiveAgents(currentState).map((agent) => agent.id));
    crtStructuredPreviewCache.forEach((_value, agentId) => {
        if (!visibleIds.has(agentId))
            crtStructuredPreviewCache.delete(agentId);
    });
    crtStructuredPreviewTimers.forEach((timer, agentId) => {
        if (visibleIds.has(agentId))
            return;
        clearTimeout(timer);
        crtStructuredPreviewTimers.delete(agentId);
    });
}
function pumpCrtStructuredPreviewReadQueue() {
    while (crtStructuredPreviewReadsInFlight < CRT_STRUCTURED_PREVIEW_MAX_CONCURRENT_READS
        && crtStructuredPreviewReadQueue.length > 0) {
        const start = crtStructuredPreviewReadQueue.shift();
        if (start)
            start();
    }
}
function runCrtStructuredPreviewRead(read) {
    return new Promise((resolve, reject) => {
        crtStructuredPreviewReadQueue.push(() => {
            crtStructuredPreviewReadsInFlight += 1;
            void read().then(resolve, reject).finally(() => {
                crtStructuredPreviewReadsInFlight -= 1;
                pumpCrtStructuredPreviewReadQueue();
            });
        });
        pumpCrtStructuredPreviewReadQueue();
    });
}
function scheduleCrtStructuredPreviewRefresh(agent) {
    if (!isCrtLiveAgent(agent) || !isStructuredRuntimeAgent(agent))
        return;
    const revision = crtStructuredPreviewRevision(agent);
    const cached = crtStructuredPreviewCache.get(agent.id);
    if (cached && cached.revision === revision) {
        if (cached.loading || (cached.ready && !cached.error))
            return;
        if (cached.error && Number(cached.retryCount || 0) > CRT_STRUCTURED_PREVIEW_RETRY_DELAYS_MS.length)
            return;
    }
    if (crtStructuredPreviewTimers.has(agent.id))
        return;
    const delay = cached && cached.revision === revision && cached.error
        ? Math.max(CRT_STRUCTURED_PREVIEW_REFRESH_MS, Number(cached.retryAt || 0) - Date.now())
        : CRT_STRUCTURED_PREVIEW_REFRESH_MS;
    const timer = setTimeout(() => {
        crtStructuredPreviewTimers.delete(agent.id);
        const currentAgent = state && state.agents.find((candidate) => candidate.id === agent.id);
        if (isCrtLiveAgent(currentAgent) && isStructuredRuntimeAgent(currentAgent)) {
            void refreshCrtStructuredPreview(currentAgent);
        }
    }, delay);
    crtStructuredPreviewTimers.set(agent.id, timer);
}
async function refreshCrtStructuredPreview(agent) {
    if (!isCrtLiveAgent(agent) || !isStructuredRuntimeAgent(agent))
        return;
    const revision = crtStructuredPreviewRevision(agent);
    const cached = crtStructuredPreviewCache.get(agent.id);
    if (cached && cached.revision === revision) {
        if (cached.loading || (cached.ready && !cached.error))
            return;
        if (cached.error && Number(cached.retryCount || 0) > CRT_STRUCTURED_PREVIEW_RETRY_DELAYS_MS.length)
            return;
        if (cached.error && Number(cached.retryAt || 0) > Date.now()) {
            scheduleCrtStructuredPreviewRefresh(agent);
            return;
        }
    }
    crtStructuredPreviewCache.set(agent.id, {
        revision,
        loading: true,
        ready: false,
        preview: cached && cached.preview || null,
        error: '',
        retryCount: cached && cached.revision === revision ? Number(cached.retryCount || 0) : 0,
        retryAt: 0,
    });
    try {
        const endpoint = structuredTranscriptEndpoint(agent);
        const body = await runCrtStructuredPreviewRead(async () => {
            const queuedAgent = state && state.agents.find((candidate) => candidate.id === agent.id);
            if (!isCrtLiveAgent(queuedAgent) || crtStructuredPreviewRevision(queuedAgent) !== revision)
                return null;
            const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agent.id)}/${endpoint}?maxTurns=20&media=external-v1`));
            const responseBody = await response.json().catch(() => null);
            if (!response.ok || !responseBody || !responseBody.transcript) {
                throw new Error(responseBody && responseBody.error
                    ? responseBody.error
                    : `Conversation preview failed (${response.status})`);
            }
            return responseBody;
        });
        if (!body)
            return;
        const currentAgent = state && state.agents.find((candidate) => candidate.id === agent.id);
        if (!isCrtLiveAgent(currentAgent) || crtStructuredPreviewRevision(currentAgent) !== revision) {
            if (isCrtLiveAgent(currentAgent))
                scheduleCrtStructuredPreviewRefresh(currentAgent);
            return;
        }
        crtStructuredPreviewCache.set(agent.id, {
            revision,
            loading: false,
            ready: true,
            preview: buildCrtStructuredPreview(body.transcript, currentAgent),
            error: '',
            retryCount: 0,
            retryAt: 0,
        });
        if (isCrtSessionOpen())
            dashboardRenderDeferred = true;
        else
            updateCrtAgentPreviewCard(currentAgent);
    }
    catch (error) {
        const currentAgent = state && state.agents.find((candidate) => candidate.id === agent.id);
        if (!isCrtLiveAgent(currentAgent) || crtStructuredPreviewRevision(currentAgent) !== revision)
            return;
        const retryCount = Number(cached && cached.revision === revision ? cached.retryCount || 0 : 0) + 1;
        const retryDelay = CRT_STRUCTURED_PREVIEW_RETRY_DELAYS_MS[retryCount - 1] || 0;
        crtStructuredPreviewCache.set(agent.id, {
            revision,
            loading: false,
            ready: retryCount > CRT_STRUCTURED_PREVIEW_RETRY_DELAYS_MS.length,
            preview: cached && cached.preview || null,
            error: error instanceof Error && error.message ? error.message : 'Conversation preview unavailable',
            retryCount,
            retryAt: retryDelay > 0 ? Date.now() + retryDelay : 0,
        });
        if (isCrtSessionOpen())
            dashboardRenderDeferred = true;
        else
            updateCrtAgentPreviewCard(currentAgent);
        scheduleCrtStructuredPreviewRefresh(currentAgent);
    }
}
function renderStructuredTranscript(transcript, force = false, agentId = focusedAgentId) {
    const container = document.getElementById('terminal-output');
    if (!container || agentId !== focusedAgentId)
        return;
    const updatedAt = String(transcript && transcript.updatedAt || '');
    if (!force && updatedAt && updatedAt === structuredSessionRenderedAt)
        return;
    const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
    if (!nearBottom)
        saveCrtStructuredReadingAnchor(agentId);
    const turns = structuredTranscriptTurns(transcript);
    const markdownRenderer = typeof window !== 'undefined' ? window.FarmingCrtMarkdownRenderer : null;
    if (!markdownRenderer || typeof markdownRenderer.render !== 'function') {
        const errorNode = document.createElement('div');
        errorNode.className = 'crt-structured-error';
        errorNode.textContent = 'Markdown renderer unavailable. Rebuild Farming and reload CRT.';
        container.replaceChildren(errorNode);
        structuredSessionRenderedAt = updatedAt;
        return;
    }
    try {
        markdownRenderer.render(container, turns);
    }
    catch (error) {
        if (typeof markdownRenderer.unmount === 'function')
            markdownRenderer.unmount(container);
        const errorNode = document.createElement('div');
        errorNode.className = 'crt-structured-error';
        errorNode.textContent = error instanceof Error && error.message
            ? error.message
            : 'Failed to render Markdown transcript';
        container.replaceChildren(errorNode);
        structuredSessionRenderedAt = updatedAt;
        return;
    }
    structuredSessionRenderedAt = updatedAt;
    if (!restoreCrtStructuredReadingAnchor(agentId)) {
        if (force || nearBottom)
            container.scrollTop = container.scrollHeight;
    }
    container.onscroll = () => {
        if (focusedAgentId === agentId)
            saveCrtStructuredReadingAnchor(agentId);
    };
    requestAnimationFrame(updateStructuredTranscriptScrollState);
}
async function refreshStructuredSession(agentId = focusedAgentId, force = false, generation = structuredSessionGeneration) {
    if (!isCurrentStructuredSession(agentId, generation) || structuredSessionLoading)
        return;
    const agent = state && state.agents.find((candidate) => candidate.id === agentId);
    if (!agent || !isStructuredRuntimeAgent(agent))
        return;
    structuredSessionLoading = true;
    try {
        const endpoint = structuredTranscriptEndpoint(agent);
        const response = await fetch(farmingApiPath(`/agents/${encodeURIComponent(agent.id)}/${endpoint}?maxTurns=80&media=external-v1`));
        const body = await response.json().catch(() => null);
        if (!isCurrentStructuredSession(agentId, generation))
            return;
        if (!response.ok || !body || !body.transcript) {
            throw new Error(body && body.error ? body.error : `Failed to read conversation (${response.status})`);
        }
        renderStructuredTranscript(body.transcript, force, agentId);
        updateStructuredComposerState(agent);
    }
    catch (error) {
        if (!isCurrentStructuredSession(agentId, generation))
            return;
        const container = document.getElementById('terminal-output');
        if (container && !container.querySelector('.crt-structured-transcript')) {
            const message = document.createElement('div');
            message.className = 'crt-structured-error';
            message.textContent = error instanceof Error && error.message ? error.message : 'Failed to read conversation';
            container.replaceChildren(message);
        }
        updateStructuredComposerState(agent);
    }
    finally {
        if (isCurrentStructuredSession(agentId, generation)) {
            structuredSessionLoading = false;
        }
    }
}
function stopStructuredSessionPolling(revokeOwnership = true) {
    if (structuredSessionPoller) {
        clearInterval(structuredSessionPoller);
        structuredSessionPoller = null;
    }
    structuredSessionLoading = false;
    structuredSessionRenderedAt = '';
    if (revokeOwnership)
        structuredSessionGeneration += 1;
}
function startStructuredSessionPolling(agentId, generation) {
    stopStructuredSessionPolling(false);
    structuredSessionPoller = setInterval(() => {
        if (isCurrentStructuredSession(agentId, generation)) {
            void refreshStructuredSession(agentId, false, generation);
        }
    }, 1000);
}
function setupStructuredSessionComposer() {
    const composer = document.getElementById('crt-structured-composer');
    const input = document.getElementById('crt-structured-input');
    const fileInput = document.getElementById('crt-structured-file-input');
    const attachButton = document.getElementById('crt-structured-attach');
    const commandButton = document.getElementById('crt-structured-command');
    const modeButton = document.getElementById('crt-structured-mode');
    const configButton = document.getElementById('crt-structured-config');
    const menu = document.getElementById('crt-structured-composer-menu');
    if (!composer || !input || composer.dataset.bound === 'true')
        return;
    composer.dataset.bound = 'true';
    input.addEventListener('input', () => {
        resizeStructuredComposerInput(input);
        structuredComposerHistoryIndex = -1;
        const commandMatch = input.value.match(/^\/([^\s]*)$/);
        if (commandMatch && structuredSessionSnapshot && (structuredSessionSnapshot.availableCommands || []).length) {
            structuredComposerMenu = 'commands';
            renderStructuredSessionControls();
        }
        else if (structuredComposerMenu === 'commands') {
            structuredComposerMenu = '';
            renderStructuredSessionControls();
        }
        const agent = state && state.agents.find((candidate) => candidate.id === focusedAgentId);
        updateStructuredComposerState(agent);
    });
    input.addEventListener('paste', (event) => {
        const mediaFiles = Array.from(event.clipboardData && event.clipboardData.files || [])
            .filter((file) => /^(image|audio)\//.test(String(file.type || '')));
        if (!mediaFiles.length)
            return;
        event.preventDefault();
        addStructuredAttachmentFiles(mediaFiles);
    });
    input.addEventListener('compositionend', () => {
        structuredComposerCompositionEndAt = Date.now();
    });
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' && !event.shiftKey && !structuredComposerMenu && focusStructuredTranscript()) {
            event.preventDefault();
            return;
        }
        if (event.key === 'Escape') {
            const agent = state && state.agents.find((candidate) => candidate.id === focusedAgentId);
            if (structuredComposerAction(agent, input.value) === 'interrupt') {
                event.preventDefault();
                structuredComposerRestoreFocusAfterInterrupt = true;
                const interrupted = focusedAgentId ? getSessionClient()?.interruptAgent(focusedAgentId) : false;
                if (!interrupted) {
                    structuredComposerRestoreFocusAfterInterrupt = false;
                    showStructuredComposerError(new Error('Connection unavailable'));
                    input.focus();
                }
                return;
            }
            if (structuredComposerMenu) {
                event.preventDefault();
                structuredComposerMenu = '';
                renderStructuredSessionControls();
                return;
            }
        }
        if (event.key === 'ArrowUp' && navigateStructuredComposerHistory(input, -1)) {
            event.preventDefault();
            return;
        }
        if (event.key === 'ArrowDown') {
            if (structuredComposerHistoryIndex >= 0 && navigateStructuredComposerHistory(input, 1)) {
                event.preventDefault();
                return;
            }
            const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
            if (atEnd && focusStructuredComposerToolbarButton(null, 0)) {
                event.preventDefault();
                return;
            }
        }
        if (event.key === 'Enter'
            && !event.shiftKey
            && !event.isComposing
            && Date.now() - structuredComposerCompositionEndAt > 80) {
            event.preventDefault();
            composer.requestSubmit();
        }
    });
    if (attachButton && fileInput)
        attachButton.addEventListener('click', () => fileInput.click());
    if (fileInput)
        fileInput.addEventListener('change', () => {
            if (fileInput.files)
                addStructuredAttachmentFiles(fileInput.files);
            fileInput.value = '';
        });
    if (commandButton)
        commandButton.addEventListener('click', (event) => setStructuredComposerMenu('commands', { opener: event.currentTarget }));
    if (modeButton)
        modeButton.addEventListener('click', (event) => setStructuredComposerMenu('mode', { opener: event.currentTarget }));
    if (configButton)
        configButton.addEventListener('click', (event) => setStructuredComposerMenu('config', { opener: event.currentTarget }));
    composer.addEventListener('keydown', (event) => {
        const eventTarget = event.target instanceof Element ? event.target : null;
        const tool = eventTarget
            ? eventTarget.closest('.crt-structured-tool')
            : null;
        if (!tool)
            return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            focusStructuredComposerToolbarButton(tool, event.key === 'ArrowRight' ? 1 : -1);
            return;
        }
        if (event.key === 'ArrowUp' || event.key === 'Escape') {
            event.preventDefault();
            if (structuredComposerMenu)
                closeStructuredComposerMenu({ restoreFocus: false });
            input.focus();
            return;
        }
        const menuName = tool === commandButton
            ? 'commands'
            : tool === modeButton ? 'mode' : tool === configButton ? 'config' : '';
        if (menuName && (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown')) {
            event.preventDefault();
            setStructuredComposerMenu(menuName, { focusFirst: true, opener: tool });
        }
    });
    if (menu)
        menu.addEventListener('keydown', (event) => {
            const eventTarget = event.target instanceof Element ? event.target : null;
            const item = eventTarget
                ? eventTarget.closest('.crt-structured-menu-item')
                : null;
            if (!item)
                return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                focusStructuredComposerMenuButton(item, event.key === 'ArrowDown' ? 1 : -1);
                return;
            }
            if (event.key === 'Escape' || event.key === 'ArrowLeft') {
                event.preventDefault();
                backStructuredComposerMenu();
            }
        });
    const transcript = document.getElementById('terminal-output');
    if (transcript) {
        transcript.addEventListener('focus', updateStructuredTranscriptScrollState);
        transcript.addEventListener('blur', updateStructuredTranscriptScrollState);
        transcript.addEventListener('scroll', updateStructuredTranscriptScrollState, { passive: true });
        transcript.addEventListener('keydown', (event) => {
            if (!transcript.classList.contains('crt-structured-session'))
                return;
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                if (event.shiftKey) {
                    transcript.scrollTop = event.key === 'ArrowUp' ? 0 : transcript.scrollHeight;
                }
                else {
                    const direction = event.key === 'ArrowUp' ? -1 : 1;
                    transcript.scrollTop += direction * Math.max(40, transcript.clientHeight * 0.85);
                }
                updateStructuredTranscriptScrollState();
                return;
            }
            if (event.key === 'Enter') {
                event.preventDefault();
                transcript.scrollTop = transcript.scrollHeight;
                input.focus();
                return;
            }
            if (event.key === 'Escape' || event.key === 'Tab') {
                event.preventDefault();
                input.focus();
            }
        });
    }
    composer.addEventListener('submit', (event) => {
        event.preventDefault();
        const agent = state && state.agents.find((candidate) => candidate.id === focusedAgentId);
        const action = structuredComposerAction(agent, input.value);
        if (!agent || action === 'disabled')
            return;
        const agentId = agent.id;
        const generation = structuredSessionGeneration;
        if (action === 'interrupt') {
            structuredComposerRestoreFocusAfterInterrupt = true;
            const interrupted = getSessionClient()?.interruptAgent(agentId);
            if (!interrupted) {
                structuredComposerRestoreFocusAfterInterrupt = false;
                showStructuredComposerError(new Error('Connection unavailable'));
                input.focus();
            }
            return;
        }
        const draft = input.value;
        const message = structuredComposerMessage(draft);
        const promptAttachments = structuredComposerPromptAttachments();
        const submittedAttachmentIds = structuredComposerAttachments.map((attachment) => attachment.id);
        if (!message && promptAttachments.length === 0)
            return;
        const statusNode = document.getElementById('crt-structured-composer-status');
        const completeSubmission = () => {
            addStructuredComposerHistory(agentId, draft);
            const ownsComposer = focusedAgentId === agentId
                && structuredSessionGeneration === generation
                && input.value === draft
                && structuredComposerAttachments.length === submittedAttachmentIds.length
                && structuredComposerAttachments.every((attachment, index) => attachment.id === submittedAttachmentIds[index]);
            if (!ownsComposer)
                return;
            input.value = '';
            structuredComposerAttachments = [];
            renderStructuredComposerAttachments();
            resizeStructuredComposerInput(input);
            if (statusNode) {
                statusNode.textContent = 'SENDING...';
                statusNode.classList.remove('error');
            }
            updateStructuredComposerState(agent);
            setTimeout(() => void refreshStructuredSession(agentId, true, generation), 160);
        };
        if (action === 'send' && structuredRuntimeStatus(agent) !== 'idle') {
            queueStructuredComposerFollowUp(agentId, message, promptAttachments);
            completeSubmission();
            return;
        }
        const requestKey = structuredComposerRequestKey(agentId, message, promptAttachments);
        const requestId = structuredComposerRequestId(requestKey);
        const sent = getSessionClient()?.sendComposerMessage(agentId, message, promptAttachments, {
            requestId,
            onResult(result) {
                if (result?.accepted === true) {
                    if (structuredComposerRequestIds.get(requestKey) === requestId) {
                        structuredComposerRequestIds.delete(requestKey);
                    }
                    completeSubmission();
                    return;
                }
                if (result?.uncertain !== true && structuredComposerRequestIds.get(requestKey) === requestId) {
                    structuredComposerRequestIds.delete(requestKey);
                }
                if (focusedAgentId !== agentId || structuredSessionGeneration !== generation)
                    return;
                if (statusNode) {
                    statusNode.textContent = result?.message || 'Submission was not accepted';
                    statusNode.classList.add('error');
                }
                input.focus();
            },
        });
        if (!sent) {
            if (structuredComposerRequestIds.get(requestKey) === requestId) {
                structuredComposerRequestIds.delete(requestKey);
            }
            if (statusNode) {
                statusNode.textContent = 'Connection unavailable';
                statusNode.classList.add('error');
            }
            return;
        }
        if (statusNode) {
            statusNode.textContent = 'SENDING...';
            statusNode.classList.remove('error');
        }
    });
}
async function openStructuredSession(agent, sessionToken) {
    const runtime = getSessionRuntime();
    const container = document.getElementById('terminal-output');
    if (!container)
        return;
    const generation = ++structuredSessionGeneration;
    container.classList.add('crt-structured-session');
    setStructuredComposerActive(true);
    setupStructuredSessionComposer();
    updateStructuredComposerState(agent, { refreshControls: false });
    await refreshStructuredSessionControls(agent.id, true, generation);
    if (!isCurrentStructuredSession(agent.id, generation))
        return;
    await refreshStructuredSession(agent.id, true, generation);
    if (!isCurrentStructuredSession(agent.id, generation))
        return;
    if (runtime && !runtime.isCurrentSession(agent.id, sessionToken))
        return;
    startStructuredSessionPolling(agent.id, generation);
    const input = document.getElementById('crt-structured-input');
    if (input) {
        resizeStructuredComposerInput(input);
        if (!input.disabled)
            input.focus();
    }
}
function teardownSessionSurface() {
    stopStructuredSessionPolling();
    disposeCrtTerminalReplication();
    disposeTerminal();
    setStructuredComposerActive(false);
    const transcriptContainer = document.getElementById('terminal-output');
    const markdownRenderer = typeof window !== 'undefined' ? window.FarmingCrtMarkdownRenderer : null;
    if (transcriptContainer && markdownRenderer && typeof markdownRenderer.unmount === 'function') {
        markdownRenderer.unmount(transcriptContainer);
    }
    transcriptContainer?.classList.remove('crt-structured-session');
    if (SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.resetTerminalShell) {
        SESSION_MODAL_BRIDGE.resetTerminalShell(document);
        return;
    }
    const domState = getSessionModalDomState(document);
    if (domState.terminalContainer) {
        domState.terminalContainer.classList.remove('crt-structured-session');
        domState.terminalContainer.innerHTML = '';
        domState.terminalContainer.textContent = '';
    }
}
async function openSession(agentId) {
    if (!state)
        return;
    const agent = state.agents.find(a => a.id === agentId);
    if (!agent)
        return;
    // A session selected from the URL or dashboard owns the foreground. An
    // earlier empty-state render may have opened the launch dialog while the
    // authoritative Agent state was still arriving; do not leave that stale
    // overlay intercepting the live session.
    hideInputDialog({ force: true });
    agentId = agent.id;
    crtNavigationKey = `agent:${agentId}`;
    void markCrtAgentReadIfNeeded(agent);
    const sessionModal = document.getElementById('session-modal');
    if (sessionModal && sessionModal.classList.contains('active')) {
        closeSession();
    }
    const modalState = createSessionModalState(agent, currentTheme, {
        ...themeSettings,
        crtEffects: globalSettings.crtSkinEffectsEnabled !== false
    });
    const runtime = getSessionRuntime();
    focusedAgentId = modalState.agentId;
    currentSessionTitle = modalState.title;
    resetSessionUiState();
    setupSessionSearchControls();
    const openResult = runtime ? runtime.open(document, modalState) : null;
    const sessionToken = openResult ? openResult.sessionToken : 0;
    if (runtime) {
        syncSessionRuntimeState();
    }
    updateSessionTitleDisplay(modalState.title);
    updateCrtRuntimeSwitchControl(agent);
    updateCrtSessionCloseControl(agent);
    // 更新吊顶的"当前关注地域"
    const focusRegion = document.getElementById('focus-region');
    const focusRegionName = document.getElementById('focus-region-name');
    if (focusRegion && focusRegionName) {
        focusRegion.style.display = 'block';
        focusRegionName.textContent = String(agent.command || '').split(' ')[0];
    }
    const sessionClient = getSessionClient();
    if (sessionClient) {
        sessionClient.focusAgent(agentId, {
            activityScope: 'focused',
            stateScope: 'focused',
            streamScope: 'focused',
            previewScope: 'none',
        });
    }
    currentSessionSkin = modalState.sessionSkin;
    const domState = runtime && openResult
        ? openResult.domState
        : (SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.openShell
            ? SESSION_MODAL_BRIDGE.openShell(document, modalState)
            : getSessionModalDomState(document));
    const terminalContainer = domState.terminalContainer;
    if (isStructuredRuntimeAgent(agent)) {
        disposeTerminal();
        await openStructuredSession(agent, sessionToken);
        return;
    }
    const interactiveTerminal = isCrtAgentInteractive(agent);
    if (!interactiveTerminal) {
        updateSessionTitleDisplay(`${modalState.title} [READ ONLY]`);
    }
    let terminalBundle;
    try {
        terminalBundle = await createTerminalInstance({ disableStdin: !interactiveTerminal });
    }
    catch (error) {
        showCrtWebglFailure(error);
        return;
    }
    if (runtime && !runtime.isCurrentSession(agentId, sessionToken)) {
        return;
    }
    if (!terminalBundle) {
        terminalContainer.innerHTML = '';
        terminalContainer.textContent = '';
        await refreshSessionView(true, agentId, sessionToken);
        return;
    }
    disposeTerminal();
    disposeCrtTerminalReplication();
    crtTerminalReplication = createCrtTerminalReplication(agentId, {
        initialFocusPending: interactiveTerminal,
    });
    let mountedTerminal = null;
    try {
        mountedTerminal = SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.mountTerminal
            ? SESSION_MODAL_BRIDGE.mountTerminal(document, terminalBundle, {
                authoritativeGeometry: true,
                initialOutput: shouldUseLiveSessionText(agent)
                    ? (runtime ? runtime.prepareInitialOutput(agent.output || '') : (agent.output || ''))
                    : '',
                onData: (data) => {
                    if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                        return;
                    sendTerminalInput(data);
                },
                onResize: (cols, rows) => {
                    void cols;
                    void rows;
                    if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                        return;
                    sendSessionResize(agentId);
                },
                hasSelection: hasAnySelection,
                focusTerminal: () => terminalBundle.terminal?.focus?.(),
                isSessionActive: () => runtime ? runtime.isCurrentSession(agentId, sessionToken) : focusedAgentId === agentId,
                afterFit: () => {
                    if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                        return;
                    sendSessionResize(agentId);
                }
            })
            : null;
    }
    catch (error) {
        terminalBundle.terminal?.dispose?.();
        showCrtWebglFailure(error);
        return;
    }
    if (runtime && !runtime.isCurrentSession(agentId, sessionToken)) {
        if (terminalBundle.terminal && typeof terminalBundle.terminal.dispose === 'function') {
            terminalBundle.terminal.dispose();
        }
        return;
    }
    terminal = mountedTerminal ? mountedTerminal.terminal : terminalBundle.terminal;
    fitAddon = mountedTerminal ? mountedTerminal.fitAddon : terminalBundle.fitAddon;
    registerTerminalLinks(terminal);
    updateCrtTerminalInputState(state?.agents.find(candidate => candidate.id === agentId));
    if (terminal && typeof terminal.onTitleChange === 'function') {
        terminal.onTitleChange((title) => {
            if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                return;
            if (!runtime && focusedAgentId !== agentId)
                return;
            updateSessionTitleDisplay(title || modalState.title);
        });
    }
    if (terminal && typeof terminal.onSelectionChange === 'function') {
        terminal.onSelectionChange(() => {
            if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                return;
            if (!runtime && focusedAgentId !== agentId)
                return;
            updateSessionSelectionStatus();
        });
    }
    if (terminal && typeof terminal.onScroll === 'function') {
        terminal.onScroll(() => {
            saveCrtTerminalReadingAnchor(agentId, terminal);
            expandCrtTerminalCheckpointHistory();
        });
    }
    if (runtime) {
        runtime.setLastOutputLength(mountedTerminal ? mountedTerminal.outputLength : (runtime.prepareInitialOutput(agent.output || '')).length);
        syncSessionRuntimeState();
    }
    if (!mountedTerminal) {
        terminal.loadAddon(fitAddon);
        terminal.onData((data) => {
            if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                return;
            sendTerminalInput(data);
        });
        terminal.onResize(({ cols, rows }) => {
            void cols;
            void rows;
            if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                return;
            if (crtTerminalReplication?.applyingLocalResize)
                return;
            sendSessionResize(agentId, { cols, rows });
        });
        terminalContainer.innerHTML = '';
        try {
            terminal.open(terminalContainer);
        }
        catch (error) {
            terminal.dispose();
            terminal = null;
            fitAddon = null;
            showCrtWebglFailure(error);
            return;
        }
        const restoreTerminalFocus = () => {
            if (hasAnySelection()) {
                return;
            }
            requestAnimationFrame(() => {
                focusSessionTerminal();
            });
        };
        terminalContainer.onclick = restoreTerminalFocus;
        terminalContainer.onwheel = restoreTerminalFocus;
        terminalContainer.onmouseup = restoreTerminalFocus;
        terminalContainer.ontouchstart = restoreTerminalFocus;
        requestAnimationFrame(() => {
            if (!terminal || !fitAddon)
                return;
            if (runtime && !runtime.isCurrentSession(agentId, sessionToken))
                return;
            if (!runtime && focusedAgentId !== agentId)
                return;
            const initialOutput = runtime ? runtime.prepareInitialOutput(agent.output || '') : (agent.output || '');
            if (initialOutput) {
                terminal.write(initialOutput);
            }
            refreshSessionTerminalUi();
            sendSessionResize(agentId);
            terminal.scrollToBottom();
            focusSessionTerminal();
        });
    }
    try {
        if (mountedTerminal && mountedTerminal.readyPromise) {
            await mountedTerminal.readyPromise;
            if (runtime && !runtime.isCurrentSession(agentId, sessionToken)) {
                return;
            }
            refreshSessionTerminalUi();
        }
    }
    catch (error) {
        showCrtWebglFailure(error);
    }
    // Hydrate one authoritative reducer cut before reducing live transitions.
    await refreshSessionView(true, agentId, sessionToken);
    restoreCrtTerminalReadingAnchor(agentId, terminal);
    sendSessionResize(agentId);
}
function closeSession() {
    if (focusedAgentId) {
        if (terminal)
            saveCrtTerminalReadingAnchor(focusedAgentId, terminal);
        else
            saveCrtStructuredReadingAnchor(focusedAgentId);
    }
    resetCrtRuntimeSwitchState();
    const runtime = getSessionRuntime();
    if (runtime) {
        runtime.close(document);
        syncSessionRuntimeState();
    }
    else if (SESSION_MODAL_BRIDGE && SESSION_MODAL_BRIDGE.closeShell) {
        SESSION_MODAL_BRIDGE.closeShell(document);
    }
    else {
        const domState = getSessionModalDomState(document);
        domState.modal.classList.remove('active');
        document.body.classList.remove('session-open');
        if (window.FarmingSkinBridge) {
            window.FarmingSkinBridge.applySessionSkin(document, null);
        }
    }
    currentSessionSkin = null;
    focusedAgentId = null;
    getSessionClient()?.focusAgent(null, {
        activityScope: 'all',
        stateScope: 'all',
        streamScope: 'focused',
        previewScope: 'all',
        refreshState: true,
    });
    teardownSessionSurface();
    resetSessionUiState();
    updateSessionTitleDisplay('Agent Session');
    // 隐藏吊顶的"当前关注地域"
    const focusRegion = document.getElementById('focus-region');
    if (focusRegion) {
        focusRegion.style.display = 'none';
    }
    if (dashboardRenderDeferred) {
        renderCrtDashboardIfNeeded(true);
        if (crtMainView === 'history')
            renderCrtHistory();
        generateKeyMap();
    }
    restoreCrtNavigationSelection();
}
function killCurrentAgent() {
    if (!focusedAgentId)
        return;
    const killedAgentId = focusedAgentId;
    const fallbackAgentId = getCrtAgentRemovalFallback(state, killedAgentId);
    crtNavigationKey = fallbackAgentId ? `agent:${fallbackAgentId}` : '';
    const sessionClient = getSessionClient();
    if (sessionClient) {
        sessionClient.archiveAgent(killedAgentId);
    }
    closeSession();
}
function sendTerminalInput(input) {
    if (!focusedAgentId)
        return;
    queueCrtTerminalInput(input);
}
function clearPendingCrtTerminalFitResize(replication) {
    if (!replication)
        return;
    if (replication.fitResizeTimer)
        clearTimeout(replication.fitResizeTimer);
    replication.fitResizeTimer = null;
    replication.pendingFitResize = null;
}
function commitCrtTerminalResize(agentId, normalizedDimensions, { allowDuringRecovery = false } = {}) {
    const replication = crtTerminalReplication;
    if (!agentId ||
        !terminal ||
        !replication ||
        replication.disposed ||
        replication.agentId !== agentId ||
        (!allowDuringRecovery && replication.attachment.recovering) ||
        (normalizedDimensions.cols === replication.lastResizeCols &&
            normalizedDimensions.rows === replication.lastResizeRows))
        return;
    if (terminal.cols !== normalizedDimensions.cols || terminal.rows !== normalizedDimensions.rows) {
        replication.applyingLocalResize = true;
        try {
            terminal.resize(normalizedDimensions.cols, normalizedDimensions.rows);
        }
        finally {
            replication.applyingLocalResize = false;
        }
    }
    const agent = state?.agents.find((candidate) => candidate.id === agentId);
    if (!isCrtAgentInteractive(agent) || agent.archived === true) {
        replication.lastResizeCols = normalizedDimensions.cols;
        replication.lastResizeRows = normalizedDimensions.rows;
        return;
    }
    const delivered = getSessionClient()?.resizeAgent(agentId, normalizedDimensions.cols, normalizedDimensions.rows);
    if (delivered) {
        replication.lastResizeCols = normalizedDimensions.cols;
        replication.lastResizeRows = normalizedDimensions.rows;
    }
}
function scheduleCrtTerminalFitResize(replication, agentId, normalizedDimensions) {
    if (replication.fitResizeTimer)
        clearTimeout(replication.fitResizeTimer);
    replication.pendingFitResize = normalizedDimensions;
    replication.fitResizeTimer = setTimeout(() => {
        replication.fitResizeTimer = null;
        const next = replication.pendingFitResize;
        replication.pendingFitResize = null;
        if (!next ||
            replication.disposed ||
            crtTerminalReplication !== replication ||
            replication.agentId !== agentId)
            return;
        commitCrtTerminalResize(agentId, next);
    }, CRT_TERMINAL_RESIZE_SETTLE_MS);
}
function sendSessionResize(agentId = focusedAgentId, requestedDimensions = null, { forceDuringRecovery = false } = {}) {
    const replication = crtTerminalReplication;
    if (!agentId ||
        !terminal ||
        !fitAddon ||
        !replication ||
        replication.agentId !== agentId ||
        (!forceDuringRecovery && replication.attachment.recovering))
        return;
    const dimensions = requestedDimensions || (typeof fitAddon.proposeDimensions === 'function'
        ? fitAddon.proposeDimensions()
        : null);
    const normalizedDimensions = dimensions && {
        cols: Math.floor(Number(dimensions.cols)),
        rows: Math.floor(Number(dimensions.rows))
    };
    if (!normalizedDimensions ||
        !Number.isFinite(normalizedDimensions.cols) ||
        !Number.isFinite(normalizedDimensions.rows) ||
        normalizedDimensions.cols < CRT_TERMINAL_MIN_COLS ||
        normalizedDimensions.rows < CRT_TERMINAL_MIN_ROWS)
        return;
    if (!requestedDimensions) {
        if (normalizedDimensions.cols === replication.lastResizeCols &&
            normalizedDimensions.rows === replication.lastResizeRows) {
            clearPendingCrtTerminalFitResize(replication);
            // A checkpoint can temporarily restore the previous viewer's geometry
            // after this surface's resize was already delivered. Reapply the known
            // local geometry without sending a duplicate resize to the backend.
            if (terminal.cols !== normalizedDimensions.cols ||
                terminal.rows !== normalizedDimensions.rows) {
                replication.applyingLocalResize = true;
                try {
                    terminal.resize(normalizedDimensions.cols, normalizedDimensions.rows);
                }
                finally {
                    replication.applyingLocalResize = false;
                }
            }
            return;
        }
        if (forceDuringRecovery) {
            clearPendingCrtTerminalFitResize(replication);
            commitCrtTerminalResize(agentId, normalizedDimensions, { allowDuringRecovery: true });
            return;
        }
        scheduleCrtTerminalFitResize(replication, agentId, normalizedDimensions);
        return;
    }
    clearPendingCrtTerminalFitResize(replication);
    commitCrtTerminalResize(agentId, normalizedDimensions);
}
async function refreshSessionView(_forceReplace = false, expectedAgentId = focusedAgentId, expectedSessionToken = getCurrentSessionToken()) {
    if (!expectedAgentId || !terminal)
        return;
    const runtime = getSessionRuntime();
    const replication = crtTerminalReplication;
    if (!replication ||
        replication.agentId !== expectedAgentId ||
        replication.attachment.halted ||
        replication.checkpointRetryTimer ||
        replication.checkpointInFlight)
        return;
    const operation = replication.attachment.beginCheckpointOperation();
    if (!operation)
        return;
    replication.checkpointInFlight = true;
    replication.attachment.beginRecovery();
    const controller = new globalThis.AbortController();
    replication.checkpointAbortController = controller;
    const timeout = setTimeout(() => controller.abort(), CRT_TERMINAL_CHECKPOINT_REQUEST_TIMEOUT_MS);
    try {
        const sessionClient = getSessionClient();
        if (!sessionClient)
            throw new Error('Terminal session client is unavailable');
        const payload = await sessionClient.requestTerminalCheckpoint(expectedAgentId, {
            signal: controller.signal,
            scrollbackLimit: replication.checkpointScrollbackDesired
        });
        if (!crtTerminalReplication ||
            crtTerminalReplication !== replication ||
            !replication.attachment.isCurrentOperation(operation))
            return;
        if (runtime && !runtime.isCurrentSession(expectedAgentId, expectedSessionToken))
            return;
        const currentAgent = state && state.agents
            ? state.agents.find((agent) => agent.id === expectedAgentId)
            : null;
        installCrtTerminalCheckpoint(normalizeSessionViewPayload(payload, currentAgent), operation);
    }
    catch (error) {
        if (crtTerminalReplication === replication &&
            replication.attachment.isCurrentOperation(operation)) {
            retryCrtTerminalReplayAfterFailure(replication, replication.attachment.recordTransportFailure(), error);
        }
    }
    finally {
        clearTimeout(timeout);
        if (crtTerminalReplication === replication &&
            replication.attachment.isCurrentOperation(operation)) {
            replication.checkpointInFlight = false;
            replication.checkpointAbortController = null;
            finishCrtTerminalReplay(replication);
        }
    }
}
if (typeof document !== 'undefined') {
    window.addEventListener('resize', () => {
        if (crtMainView === 'history')
            renderCrtHistory();
        if (crtMainView === 'search')
            renderCrtSearch();
        if (crtMainView === 'billing') {
            CrtBilling.resize();
        }
        if (crtMainView === 'agents' && state) {
            if (crtAgentPageResizeFrame !== null)
                window.cancelAnimationFrame(crtAgentPageResizeFrame);
            crtAgentPageResizeFrame = window.requestAnimationFrame(() => {
                crtAgentPageResizeFrame = null;
                renderCrtDashboardIfNeeded(true);
            });
        }
        if (!terminal || !fitAddon || !focusedAgentId)
            return;
        sendSessionResize();
    });
    document.addEventListener('keydown', (event) => {
        const sessionActive = document.getElementById('session-modal').classList.contains('active');
        if (!sessionActive || !isCrtRuntimeSwitchShortcut(event))
            return;
        const agent = state && state.agents.find((candidate) => candidate.id === focusedAgentId);
        if (!canSwitchCrtAgentRuntime(agent))
            return;
        event.preventDefault();
        event.stopPropagation();
        toggleCrtSessionRuntimeMode();
    }, true);
    document.addEventListener('keydown', (e) => {
        const dialogActive = document.getElementById('input-dialog').classList.contains('active');
        const sessionActive = document.getElementById('session-modal').classList.contains('active');
        const aboutActive = document.getElementById('crt-about-modal').classList.contains('active');
        const settingsActive = document.getElementById('settings-modal').classList.contains('active');
        const workspaceInputVisible = document.getElementById('workspace-input-container').style.display !== 'none';
        const workspaceInputFocused = document.activeElement === document.getElementById('workspace-input');
        const terminalFontSizeInputFocused = settingsActive
            && document.activeElement === document.getElementById('crt-terminal-font-size');
        const searchInputFocused = crtMainView === 'search'
            && document.activeElement === document.getElementById('crt-search-input');
        const billingHourCellFocused = crtMainView === 'billing'
            && CrtBilling.isHourCellFocused();
        if (terminalFontSizeInputFocused && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
            return;
        if (searchInputFocused)
            return;
        if (billingHourCellFocused && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
            return;
        if (crtMainView === 'billing'
            && CrtBilling.mode === 'days'
            && !sessionActive
            && !e.ctrlKey
            && !e.metaKey
            && !e.altKey
            && isDirectionKey(e.key)) {
            CrtBilling.selectDayByArrow(e.key);
            e.preventDefault();
            return;
        }
        if (crtMainView === 'history'
            && !sessionActive
            && !workspaceInputFocused
            && !e.ctrlKey
            && !e.metaKey
            && !e.altKey
            && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            changeCrtHistoryPage(e.key === 'ArrowRight' ? 1 : -1);
            e.preventDefault();
            return;
        }
        if (!sessionActive
            && !workspaceInputFocused
            && !e.ctrlKey
            && !e.metaKey
            && !e.altKey
            && (e.key === 'ArrowUp' || e.key === 'ArrowDown')
            && moveCrtAgentPageSelection(e.key)) {
            e.preventDefault();
            return;
        }
        if (!sessionActive
            && !workspaceInputFocused
            && !e.ctrlKey
            && !e.metaKey
            && !e.altKey
            && isDirectionKey(e.key)
            && moveCrtNavigationSelection(e.key)) {
            e.preventDefault();
            return;
        }
        if (crtMainView === 'history'
            && !sessionActive
            && !workspaceInputFocused
            && !e.ctrlKey
            && !e.metaKey
            && !e.altKey
            && (e.key === 'ArrowUp' || e.key === 'ArrowDown')
            && changeCrtHistoryPage(e.key === 'ArrowDown' ? 1 : -1)) {
            e.preventDefault();
            return;
        }
        if (!sessionActive
            && !workspaceInputFocused
            && !e.ctrlKey
            && !e.metaKey
            && !e.altKey
            && e.key === 'Enter'
            && activateCrtNavigationSelection()) {
            e.preventDefault();
            return;
        }
        if (aboutActive) {
            if (e.key === 'Escape') {
                hideCrtAbout();
                e.preventDefault();
            }
            return;
        }
        if (settingsActive) {
            const themeOptions = getUiThemeOptions();
            const num = parseInt(e.key);
            if (num >= 1 && num <= 9) {
                const index = num - 1;
                if (index < themeOptions.length) {
                    activateUiTheme(themeOptions[index].id);
                    e.preventDefault();
                    return;
                }
            }
            if (e.key === '0' && themeOptions.length >= 10) {
                activateUiTheme(themeOptions[9].id);
                e.preventDefault();
                return;
            }
            if (e.key === 'Escape') {
                hideSettings();
                e.preventDefault();
                return;
            }
        }
        if (dialogActive) {
            if (workspaceDirectoryPrompt) {
                if (e.key === 'Escape' && workspaceDirectoryPrompt.kind !== 'creating') {
                    hideWorkspaceDirectoryPrompt();
                    e.preventDefault();
                }
                return;
            }
            if (workspaceInputVisible) {
                if (workspaceInputFocused) {
                    return;
                }
                if (e.key === 'ArrowDown') {
                    if (moveWorkspaceHistorySelection(1)) {
                        e.preventDefault();
                        return;
                    }
                }
                if (e.key === 'ArrowUp') {
                    if (moveWorkspaceHistorySelection(-1)) {
                        e.preventDefault();
                        return;
                    }
                }
                if (e.key === 'Enter') {
                    confirmStartAgent();
                    e.preventDefault();
                    return;
                }
                if (e.key === 'Escape') {
                    backToAgentList();
                    e.preventDefault();
                    return;
                }
            }
            else {
                if (agents.length > 0) {
                    const num = parseInt(e.key);
                    if (num >= 1 && num <= 9) {
                        const index = num - 1;
                        if (index < agents.length) {
                            selectAgent(index);
                            e.preventDefault();
                            return;
                        }
                    }
                    if (e.key === '0' && agents.length >= 10) {
                        selectAgent(9);
                        e.preventDefault();
                        return;
                    }
                }
                if (e.key === 'Escape') {
                    hideInputDialog();
                    e.preventDefault();
                    return;
                }
            }
        }
        if (e.key === 'n' || e.key === 'N') {
            if (!dialogActive && !sessionActive) {
                showInputDialog();
                e.preventDefault();
            }
        }
        if (e.key === 'h' || e.key === 'H') {
            if (!dialogActive && !sessionActive && !settingsActive) {
                showHistory();
                e.preventDefault();
                return;
            }
        }
        if (e.key === 'f' || e.key === 'F') {
            if (!dialogActive && !sessionActive && !settingsActive) {
                showCrtSearch();
                e.preventDefault();
                return;
            }
        }
        if (e.key === '$' || (e.key === '4' && e.shiftKey)) {
            if (!dialogActive && !sessionActive && !settingsActive) {
                CrtBilling.show();
                e.preventDefault();
                return;
            }
        }
        if ((e.key === 'r' || e.key === 'R') && crtMainView === 'billing') {
            if (!dialogActive && !sessionActive && !settingsActive) {
                CrtBilling.refresh();
                e.preventDefault();
                return;
            }
        }
        if ((e.key === 'd' || e.key === 'D') && crtMainView === 'billing') {
            CrtBilling.selectMode('days');
            e.preventDefault();
            return;
        }
        if ((e.key === 'l' || e.key === 'L') && crtMainView === 'billing') {
            CrtBilling.selectMode('live');
            e.preventDefault();
            return;
        }
        if (e.key === '0') {
            if (!dialogActive && !sessionActive && crtMainView === 'agents' && state && state.mainAgentId) {
                openSession(state.mainAgentId);
                e.preventDefault();
            }
        }
        if (e.key === 's' || e.key === 'S') {
            if (!dialogActive && !sessionActive && !settingsActive) {
                showSettings();
                e.preventDefault();
            }
        }
        if (sessionActive) {
            const structuredInput = document.getElementById('crt-structured-input');
            const structuredInputFocused = structuredInput && document.activeElement === structuredInput;
            const structuredSessionActive = document.getElementById('crt-structured-composer')?.classList.contains('active');
            const structuredTranscriptFocused = document.activeElement === document.getElementById('terminal-output');
            const structuredToolFocused = Boolean(document.activeElement?.closest?.('.crt-structured-tool'));
            const structuredMenuItemFocused = Boolean(document.activeElement?.closest?.('.crt-structured-menu-item'));
            const focusedAgent = state && state.agents.find((candidate) => candidate.id === focusedAgentId);
            const structuredInterruptFocused = Boolean(structuredInputFocused
                && structuredComposerAction(focusedAgent, structuredInput.value) === 'interrupt');
            const sessionCommand = resolveCrtSessionKeyboardCommand(e, {
                structuredSessionActive,
                composing: e.isComposing,
                structuredInputFocused,
                structuredTranscriptFocused,
                structuredToolFocused,
                structuredMenuItemFocused,
                structuredInterruptFocused,
                structuredComposerMenuOpen: Boolean(structuredComposerMenu),
            });
            if (sessionCommand) {
                e.preventDefault();
                e.stopPropagation();
                if (sessionCommand === 'kill')
                    killCurrentAgent();
                else
                    closeSession();
                return;
            }
            if (structuredInputFocused) {
                return;
            }
            if (isCopyShortcut(e)) {
                if (hasAnySelection()) {
                    e.preventDefault();
                    e.stopPropagation();
                    copyTerminalSelection();
                    return;
                }
                if (e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    sendTerminalInput('\x03');
                    return;
                }
                return;
            }
            if (isPasteShortcut(e)) {
                e.preventDefault();
                pasteFromClipboard();
                return;
            }
            if (isBrowserShortcut(e)) {
                return;
            }
            return;
        }
        if (e.key === 'Escape' && crtMainView === 'history') {
            hideHistory();
            e.preventDefault();
            return;
        }
        if (e.key === 'Escape' && crtMainView === 'search') {
            hideCrtSearch();
            e.preventDefault();
            return;
        }
        if (e.key === 'Escape' && crtMainView === 'billing') {
            CrtBilling.hide();
            e.preventDefault();
            return;
        }
        if (e.key === 'Escape' && crtNavigationKey) {
            clearCrtNavigationSelection();
            e.preventDefault();
            return;
        }
        if (keyMap[e.key] && !sessionActive && !dialogActive && crtMainView === 'agents') {
            openSession(keyMap[e.key]);
            e.preventDefault();
        }
    }, true);
    document.addEventListener('copy', (e) => {
        const sessionActive = document.getElementById('session-modal').classList.contains('active');
        if (!sessionActive) {
            return;
        }
        if (e.target instanceof Element && e.target.closest('#crt-structured-composer')) {
            return;
        }
        const text = getTerminalSelectionText() || getDocumentSelectionText();
        if (!text) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        setClipboardText(e, text);
    }, true);
    document.addEventListener('paste', (e) => {
        const sessionActive = document.getElementById('session-modal').classList.contains('active');
        if (!sessionActive) {
            return;
        }
        if (e.target instanceof Element && e.target.closest('#crt-structured-composer')) {
            return;
        }
        // xterm owns paste events targeting its textarea. Calling terminal.paste()
        // here as well would submit the same clipboard text twice.
        if (isCrtNativeTerminalPasteTarget(e.target)) {
            return;
        }
        const pastedText = e.clipboardData && e.clipboardData.getData
            ? e.clipboardData.getData('text/plain')
            : '';
        if (!pastedText) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        void pasteTerminalText(pastedText);
    }, true);
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        buildCrtHistoryItems,
        buildCrtSearchResults,
        buildCrtStructuredPreview,
        calculateCrtAgentPageLayout,
        calculateCrtHistoryPageSize,
        crtHistoryAgentName,
        normalizeCrtTerminalFontSize,
        crtAgentSessionKey,
        crtCanonicalAgentSessionKey,
        crtClaimedSessionFromSource,
        crtHistoryItemResumeSession,
        crtResumedSessionFromSource,
        crtDashboardStateSignature,
        findDefaultNewAgentIndex,
        findDirectionalNavigationIndex,
        isBrowserShortcut,
        isCopyShortcut,
        isCrtNativeTerminalPasteTarget,
        isPasteShortcut,
        shouldUseLiveSessionText,
        deriveSessionTextPatch,
        replaceTerminalOutput,
        normalizeSessionViewPayload,
        deriveSessionStreamPatch,
        formatSystemClock,
        formatCrtTokenRate,
        formatCrtHistoryAge,
        formatCrtUsageValue,
        formatStructuredUsage,
        getCrtHistoryPage,
        getCrtAgentPage,
        crtAgentInventoryCounts,
        getCrtAgentVerticalPageTarget,
        getCrtLiveAgents,
        getCrtRegularAgents,
        getCrtMainAgentDialogAction,
        getCrtAgentRemovalFallback,
        getAgentDisplayText,
        getCrtPreviewCellStyle,
        getCrtTerminalSnapshotRows,
        getCrtAgentTitle,
        getCrtProjectName,
        getCrtTerminalFontSize,
        isCrtAgentWorking,
        isCrtLiveAgent,
        isCrtViewableAgent,
        hasRetainedCrtTerminalCheckpoint,
        classifyCrtTerminalCheckpointResponse,
        crtTerminalFailureDetail,
        getCrtAgentReadPatch,
        crtRuntimeView,
        canSwitchCrtAgentRuntime,
        isCrtRuntimeSwitchShortcut,
        isCrtRuntimeSwitchTargetReady,
        hasCrtStructuredLocalEscapeAction,
        resolveCrtSessionKeyboardCommand,
        structuredComposerAction,
        structuredContextUsage,
        updateStructuredUsageDisplay,
        structuredTranscriptTurns,
        crtStructuredPreviewMessageLines,
        getCrtBrandPaneKey,
        extractSessionLinks,
        formatSelectionStatus,
        deriveSessionSearchMatchesFromLines,
        buildWorkspaceHistory,
        shouldRememberWorkspace,
        normalizeWorkspaceValue,
        needsMainAgent,
        getDefaultWorkspaceForDialog,
        resolveWorkspaceToStart,
        requestedCrtAgentId,
        createSessionModalState,
        getSessionModalDomState
    };
}
else {
    requireCrtAgentStateBridge();
    installCrtTerminalTestApi();
    document.getElementById('crt-brand-lockup').addEventListener('click', showCrtAbout);
    setupWorkspaceHistoryControls();
    setupCrtSearchControls();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden')
            suspendCrtPageConnection();
        else
            resumeCrtPageConnection();
    });
    window.addEventListener('pagehide', suspendCrtPageConnection);
    window.addEventListener('pageshow', resumeCrtPageConnection);
    CrtBilling.init({
        isActiveView: () => crtMainView === 'billing',
        setMainView: (view) => setCrtMainView(view),
        renderShellState: () => renderState(),
        setNavigationSelection: (el) => setCrtNavigationSelection(el),
        clearNavigationSelection: () => clearCrtNavigationSelection(),
        apiPath: (path) => farmingApiPath(path),
        formatTokenRate: (value) => formatCrtTokenRate(value),
    });
    CrtBilling.startTopBarRefresh();
    connect();
}
