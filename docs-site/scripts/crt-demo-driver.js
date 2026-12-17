(function initFarmingCrtDemoDriver(global) {
  const { text, root, clock, providers, main, workers, history, billing, dispatch, taskTurn } = global.CrtDemoScenarios;
  const terminal = global.CrtDemoTerminal;
  const params = new URLSearchParams(global.location.search);
  const autoplay = params.get('autoplay') !== '0';
  const settings = {
    crtSkinEffectsEnabled: false, crtDynamicHeatEnabled: false, crtContentFontSize: 13,
    defaultLaunchAgent: 'codex', workspace: root, workspaceHistory: [root],
  };
  const theme = { id: 'monochrome-green', name: 'Monochrome Green', description: 'CRT control room' };
  const executables = Object.entries(providers).map(([command, provider]) => ({
    command, name: provider.name, category: 'coding', description: provider.model,
  }));
  const records = new Map();
  const cameraTimers = new Set();
  const taskTimers = new Set();
  let usage;
  let socket;
  let focus = null;
  let sequence = 0;
  let epoch = 0;
  let serial = 0;
  let elapsed = 0;
  let seconds = 0;
  let tick = 0;
  let started = false;
  let interactive = false;
  let highlighted = null;
  let doneCount = 0;

  function createRecord(spec, isMain = false) {
    const id = spec.id || `extra-${++serial}`;
    const record = {
      id, spec, isMain, stage: 0, plan: spec === main ? dispatch(records, elapsed) : null,
      sessionId: spec.sessionId || `demo-session-${id}`, runtimeEpoch: `demo-${++epoch}`,
      cols: 108, rows: 30, outputSeq: 1, stateRevision: 1, revision: 1,
      updatedAt: clock + seconds * 1000, chat: false, stopped: false, archived: false,
      input: '', turns: [], requests: new Set(),
    };
    records.set(id, record);
    record.preview = terminal.preview(record, tick);
    return record;
  }

  function active() {
    return Array.from(records.values()).filter(record => !record.archived);
  }

  function working(record) {
    if (record.stopped) return false;
    if (record.plan) return Boolean(record.plan.input) && !record.plan.settled;
    return Boolean(record.spec.stages && record.spec.stages[record.stage].phase !== 'done');
  }

  function session(record) {
    return {
      sessionId: record.sessionId, runtimeEpoch: record.runtimeEpoch,
      state: working(record) ? 'working' : 'idle', sessionRevision: record.revision,
      sessionUpdatedAt: new Date(record.updatedAt).toISOString(),
    };
  }

  function wire(record) {
    const { spec, isMain, id, sessionId } = record;
    const busy = working(record);
    return {
      id, isMain, command: spec.provider, customTitle: spec.title, task: spec.prompt,
      cwd: spec.workspace, projectWorkspace: spec.workspace, status: 'running',
      providerSessionId: sessionId, providerSessionProvider: spec.provider, providerSessionTemporary: false,
      providerSessionKey: `agent-session:${spec.provider}:~2~default~${sessionId}`,
      providerCapabilities: {
        supportedRuntimes: ['terminal', 'acp'], runtimeSwitch: true, contextWindow: true,
        terminalProfile: true, terminalReadingAnchor: true, terminalComposerInput: 'bracketed-paste',
        slashCommandDiscovery: false, goals: false, goalSubmission: null, sessionFork: false,
        terminalSessionFork: false, chatRuntime: 'acp', supportsChat: true, supportsSteer: true,
      },
      runtimeBinding: record.chat ? { kind: 'acp', ...session(record) } : { kind: 'terminal' },
      runtimeObservation: {
        kind: spec.provider === 'opencode' ? 'process' : spec.provider,
        phase: busy ? 'working' : 'idle', confidence: 'authoritative',
        source: record.chat ? 'structured-runtime' : 'terminal-observer',
        observerVersion: 'demo-1', observedAt: record.updatedAt,
      },
      terminalStatus: { activity: busy ? 'busy' : 'idle' },
      activityLevel: busy ? 'hot' : 'warm', lastActivity: record.updatedAt,
      attentionScore: busy ? 60 : 10, isZombie: false, unread: false, ...record.preview,
    };
  }

  function send(payload) {
    if (socket?.readyState !== 1) return;
    const event = new MessageEvent('message', { data: JSON.stringify(payload) });
    socket.onmessage?.(event);
    socket.dispatchEvent(event);
  }

  function fullState() {
    const agents = active().map(wire);
    send({
      type: 'state', generation: 'crt-demo', sequence: ++sequence,
      snapshot: { complete: true, id: `snap-${sequence}`, offset: 0, total: agents.length },
      state: {
        agents, mainAgentId: agents.find(agent => agent.isMain)?.id || null,
        agentInventoryScope: 'all', agentInventoryTotal: agents.length, agentInventoryRunning: agents.length,
        projectWorkspaces: [...new Set(agents.map(agent => agent.projectWorkspace))], taskHistory: [],
      },
    });
  }

  function stats() {
    const load = active().filter(working).length;
    send({ type: 'system-stats', uptime: 754 + seconds, stats: {
      cpu: 5 + load * 9, memory: { percentage: 21 + load * 4 }, ip: 'northstar',
      timestamp: clock + seconds * 1000, timeZone: 'UTC',
    } });
  }

  function pushPreview(record) {
    const frame = terminal.preview(record, tick);
    record.preview = frame;
    send({ type: 'session-preview', preview: {
      agentId: record.id, cols: frame.previewCols, rows: frame.previewRows,
      previewSnapshot: frame.previewSnapshot, previewText: frame.previewText,
    } });
  }

  function cursor(record) {
    const { id, runtimeEpoch, stateRevision, outputSeq, cols, rows } = record;
    return { agentId: id, runtimeEpoch, stateRevision, outputSeq, cols, rows };
  }

  function transition(record, kind) {
    record.stateRevision += 1;
    if (kind === 'output') record.outputSeq += 1;
    if (record.id === focus && !record.chat) {
      send({ type: 'session-output', stream: {
        ...cursor(record), kind, data: kind === 'output' ? terminal.render(record) : '',
      } });
    }
  }

  function publish(record) {
    if (record.archived) return;
    record.revision += 1;
    record.updatedAt = Math.max(record.updatedAt + 1, clock + seconds * 1000);
    pushPreview(record);
    transition(record, 'output');
    send({ type: 'state-delta', generation: 'crt-demo', sequence: ++sequence, upserts: [wire(record)], removedAgentIds: [] });
  }

  function updateMain() {
    const record = records.get(main.id);
    if (!record || record.archived) return;
    record.plan = dispatch(records, elapsed);
    publish(record);
  }

  function archive(record) {
    record.archived = true;
    if (working(record)) record.stopped = true;
    record.updatedAt = clock + seconds * 1000;
    if (record.id === focus) focus = null;
    fullState();
    if (record.spec.stages) updateMain();
  }

  function startAgent(message) {
    const command = String(message.command || '').toLowerCase();
    const executable = executables.find(item => item.command === command || item.name.toLowerCase() === command);
    if (!executable || (message.asMain && active().some(record => record.isMain))) {
      send({ type: 'error', message: text('Invalid provider or Main Agent already running.', '工具不可用或主 Agent 已在运行。') });
      return;
    }
    const record = createRecord({
      provider: executable.command, workspace: clean(message.workspace) || root,
      title: clean(message.customTitle) || (message.asMain ? 'Main Agent' : `${executable.name} · ${serial + 1}`),
      prompt: clean(message.task) || text('Start a new session', '开始新会话'),
      summary: text('Demo session ready. Type a message to try the local reply.', '演示会话已就绪。输入消息可体验本地回复。'),
    }, message.asMain === true);
    fullState();
    send({ type: 'agent-started', requestId: message.requestId, agentId: record.id });
  }

  function clean(value) {
    return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').trim().slice(0, 2000) : '';
  }

  function submit(record, message) {
    const { spec, plan } = record;
    let reply = text('Message received in the demo. No external request was sent.', '演示会话已收到消息，未向外部发送请求。');
    if (plan) reply = `${plan.headline} · ${plan.detail}`;
    if (spec.stages) {
      const phase = spec.stages[record.stage];
      reply = phase.phase === 'done' ? `${spec.mod} · ${spec.tests}/${spec.tests} ✓ · ${spec.metric}: ${spec.result} (${spec.gain})`
        : `${spec.mod} · ${record.stopped ? text('Stopped', '已停止') : phase.label}`;
    }
    record.turns.push({ id: `${record.id}-${record.revision}`, userMessage: message,
      finalMessage: reply, status: 'completed', stopReason: 'end_turn' });
    publish(record);
  }

  function handleInput(record, input) {
    if (typeof input !== 'string') return;
    const value = input.replace(/\x1b\[[0-9;?]*[~a-zA-Z]/g, '');
    let renderedInput = record.input;
    for (const char of value) {
      if (char === '\r' || char === '\n') {
        const message = clean(record.input);
        record.input = '';
        if (message) {
          submit(record, message);
          renderedInput = record.input;
        }
      } else if (char === '\x7f' || char === '\b') {
        record.input = Array.from(record.input).slice(0, -1).join('');
      } else if (char === '\x03') record.input = '';
      else if (char >= ' ' && !/[\x80-\x9f]/.test(char) && record.input.length < 2000) record.input += char;
    }
    if (record.input !== renderedInput) transition(record, 'output');
  }

  function receive(message) {
    const { type, requestId, agentId, cols, rows } = message;
    if (type === 'protocol-hello') {
      const { PROTOCOL_VERSION, MIN_PROTOCOL_VERSION } = global.FarmingAgentState;
      send({ type, protocolVersion: PROTOCOL_VERSION, minProtocolVersion: MIN_PROTOCOL_VERSION });
      fullState();
      stats();
      return;
    }
    if (type === 'state-resync') return fullState();
    if (type === 'focus-agent') {
      focus = agentId || null;
      if (message.refreshState) fullState();
      return;
    }
    if (type === 'start-agent') return startAgent(message);
    const record = records.get(agentId);
    const live = record && !record.archived;
    if (type === 'terminal-checkpoint-request') {
      const result = { type: 'terminal-checkpoint-result', requestId, agentId };
      if (!live) return send({ ...result, ok: false, error: 'Agent not found' });
      send({ ...result, ok: true, session: {
        ...cursor(record), status: 'running', previewCols: record.cols, previewRows: record.rows,
        renderOutput: terminal.render(record), renderedScrollback: 0, scrollbackAvailable: 0,
      } });
      return;
    }
    if (type === 'composer-input') {
      const value = clean(message.message);
      const accepted = Boolean(live && record.chat && value && !message.attachments?.length);
      if (accepted && !record.requests.has(requestId)) {
        record.requests.add(requestId);
        submit(record, value);
      }
      send({ type: 'composer-input-result', requestId, agentId, accepted,
        message: accepted ? '' : text('Send text in a live MSG session.', '请在活动的 MSG 会话中发送文本。') });
      return;
    }
    if (!live) return send({ type: 'error', message: 'Agent not found', agentId });
    if (type === 'archive-agent') return archive(record);
    if (type === 'resize-agent') {
      if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 40 || rows < 10 || cols > 4096 || rows > 4096) {
        return send({ type: 'error', agentId, message: 'Invalid terminal dimensions' });
      }
      if (cols === record.cols && rows === record.rows) return;
      record.cols = cols;
      record.rows = rows;
      transition(record, 'resize');
      transition(record, 'output');
      return;
    }
    if (type === 'input') return handleInput(record, message.input);
    if (type === 'interrupt-agent' && record.spec.stages && working(record)) {
      record.stopped = true;
      publish(record);
      updateMain();
      return;
    }
    send({ type: 'error', agentId, message: text('Unsupported demo action', '演示暂不支持该操作') });
  }

  class DemoSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      socket = this;
      setTimeout(() => {
        if (socket !== this) return;
        this.readyState = 1;
        const event = new Event('open');
        this.onopen?.(event);
        this.dispatchEvent(event);
      }, 15);
    }

    send(raw) {
      const message = JSON.parse(raw);
      queueMicrotask(() => {
        if (socket === this && this.readyState === 1) receive(message);
      });
    }

    close() {
      this.readyState = 3;
      if (socket === this) socket = null;
    }
  }
  global.WebSocket = DemoSocket;

  function sessions() {
    const available = new Map(history.map(spec => [spec.sessionId, spec]));
    for (const record of records.values()) {
      if (!record.archived || record.isMain) available.delete(record.sessionId);
      else available.set(record.sessionId, { ...record.spec, sessionId: record.sessionId, updatedAt: record.updatedAt });
    }
    return Array.from(available.values(), spec => ({
      id: spec.sessionId, provider: spec.provider, providerName: providers[spec.provider].name,
      providerHomeId: 'default', model: providers[spec.provider].model, title: spec.title,
      workspace: spec.workspace, cwd: spec.workspace, updatedAt: spec.updatedAt,
    })).sort((left, right) => right.updatedAt - left.updatedAt);
  }

  function resume(provider, sessionId, body) {
    if (body.providerHomeId && body.providerHomeId !== 'default') return failure('Session not found', 404);
    let record = Array.from(records.values()).find(item => item.sessionId === sessionId && item.spec.provider === provider);
    if (!record) {
      const spec = history.find(item => item.sessionId === sessionId && item.provider === provider);
      if (!spec) return failure('Session not found', 404);
      record = createRecord(spec);
    } else if (record.archived) {
      record.archived = false;
      record.runtimeEpoch = `demo-${++epoch}`;
      record.chat = false;
      record.preview = terminal.preview(record, tick);
    }
    fullState();
    return json({ agentId: record.id });
  }

  function json(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }

  function failure(error, status = 400) {
    return json({ error, message: error, success: false }, status);
  }

  const originalFetch = global.fetch.bind(global);
  global.fetch = async function demoFetch(input, init) {
    const url = new URL(input?.url || input, global.location.href);
    const start = url.pathname.indexOf('/api/');
    if (start < 0) return originalFetch(input, init);
    const path = url.pathname.slice(start + 4);
    const method = (init?.method || input?.method || 'GET').toUpperCase();
    const get = method === 'GET';
    let body = {};
    if (!get) {
      try {
        const raw = init?.body ?? (input?.text ? await input.text() : '');
        body = raw ? JSON.parse(raw) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) return failure('Expected an object');
      } catch { return failure('Expected JSON'); }
    }
    if (get && path === '/themes') return json({ current: theme.id, themes: [theme] });
    if (method === 'POST' && path === `/themes/${theme.id}/set`) return json({ success: true, theme });
    if (path === '/settings' || path === `/themes/${theme.id}/settings`) {
      if (method === 'POST') {
        const allowed = ['crtSkinEffectsEnabled', 'crtDynamicHeatEnabled', 'crtContentFontSize', 'defaultLaunchAgent',
          'workspace', 'workspaceHistory', 'dangerouslySkipAgentPermissionsByDefault'];
        if (Object.keys(body).some(key => !allowed.includes(key))) return failure('Unsupported demo setting');
        Object.assign(settings, body);
      } else if (!get) return failure('Expected GET or POST', 405);
      return json({ settings, success: true });
    }
    if (get && path === '/executables') return json({ agents: executables });
    if (method === 'POST' && path === '/workspaces/prepare') {
      const workspace = clean(body.workspace);
      return workspace ? json({ workspace, status: 'ready' }) : failure('Workspace required');
    }
    if (get && (path === '/usage' || path === '/usage/day')) {
      usage ??= billing();
      if (path === '/usage') return json({ usage: usage.summary });
      const detail = usage.days.get(url.searchParams.get('date') || usage.summary.daily.endDate);
      return detail ? json({ detail }) : failure('No usage for this date', 404);
    }
    if (get && (path === '/agent-sessions' || path === '/agent-sessions/search')) {
      const query = (url.searchParams.get('q') || '').trim().toLowerCase();
      const found = sessions().filter(item => [item.title, item.workspace, item.provider, item.providerName]
        .some(value => value.toLowerCase().includes(query)));
      return json({ sessions: found.slice(0, Number(url.searchParams.get('limit')) || 60) });
    }
    const restore = /^\/agent-sessions\/([^/]+)\/([^/]+)\/resume$/.exec(path);
    if (restore && method === 'POST') return resume(decodeURIComponent(restore[1]), decodeURIComponent(restore[2]), body);
    const match = /^\/agents\/([^/]+)(?:\/(acp-session|acp-transcript))?$/.exec(path);
    if (match) {
      const record = records.get(decodeURIComponent(match[1]));
      if (!record || record.archived) return failure('Agent not found', 404);
      if (!match[2] && method === 'PATCH') {
        if (['chat', 'terminal'].includes(body.agentRuntimeMode)) {
          record.chat = body.agentRuntimeMode === 'chat';
          publish(record);
          return json({ ok: true, restartedAgentId: record.id, agent: wire(record) });
        }
        if (body.unread === false || Number.isInteger(body.readAttentionSeq)) return json({ ok: true, agent: wire(record) });
        return failure('Unsupported Agent update');
      }
      const metadata = { ...session(record), updatedAt: new Date(record.updatedAt).toISOString() };
      if (get && match[2] === 'acp-session') {
        const provider = providers[record.spec.provider];
        return json({ session: { ...metadata, usage: provider.usage, model: provider.model, availableCommands: [], configOptions: [] } });
      }
      if (get && match[2] === 'acp-transcript') {
        const turn = taskTurn(record);
        const turns = [turn, ...record.turns].slice(-(Number(url.searchParams.get('maxTurns')) || 20));
        return json({ transcript: { ...metadata, stopReason: turn.stopReason, turns } });
      }
    }
    return failure(text('This API is unavailable in the offline demo.', '离线演示不支持此接口。'), 404);
  };

  function later(timers, delay, action) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      action();
    }, delay);
    timers.add(timer);
  }

  function cancel(timers) {
    timers.forEach(timer => clearTimeout(timer));
    timers.clear();
  }

  function scheduleTasks() {
    const events = [main.typedAt, main.planAt];
    for (let time = main.typingAt; time < main.typedAt; time += 42) events.push(time);
    for (const time of events) {
      later(taskTimers, time, () => {
        elapsed = time;
        const record = records.get(main.id);
        if (record.archived) return;
        record.plan = dispatch(records, elapsed);
        if (time >= main.typedAt || record.chat) publish(record);
        else transition(record, 'output');
      });
    }
    for (const spec of workers) {
      spec.stages.forEach(({ at }, stage) => later(taskTimers, at, () => {
        elapsed = at;
        const record = stage === 0 ? createRecord(spec) : records.get(spec.id);
        if (record.stopped || record.archived) return;
        record.stage = stage;
        if (stage === 0) fullState();
        else publish(record);
        updateMain();
      }));
    }
  }

  function highlight(agentId) {
    highlighted?.classList.remove('crt-nav-selected');
    highlighted = !agentId ? null : agentId === main.id ? document.getElementById('main-agent-block')
      : document.querySelector(`.agent-block[data-agent-id="${agentId}"]`);
    highlighted?.classList.add('crt-nav-selected');
  }

  function closeSession() {
    if (document.body.classList.contains('session-open')) global.closeSession?.();
    global.clearCrtNavigationSelection?.();
  }

  function runFilm() {
    started = true;
    interactive = false;
    cancel(cameraTimers);
    cancel(taskTimers);
    highlight(null);
    closeSession();
    global.setCrtMainView?.('agents');
    focus = null;
    records.clear();
    elapsed = seconds = tick = serial = 0;
    const lead = createRecord(main, true);
    fullState();
    pushPreview(lead);
    stats();
    scheduleTasks();
    const camera = (delay, action) => later(cameraTimers, delay, action);
    camera(160, () => highlight(main.id));
    camera(550, () => {
      highlight(null);
      global.openSession?.(main.id);
    });
    camera(4500, closeSession);
    const scheduler = workers[1].id;
    camera(14400, () => highlight(scheduler));
    camera(15000, () => {
      highlight(null);
      global.openSession?.(scheduler);
    });
    camera(19200, () => document.getElementById('crt-runtime-chat')?.click());
    camera(23000, () => {
      document.getElementById('crt-runtime-terminal')?.click();
      closeSession();
      doneCount += 1;
    });
    camera(25200, runFilm);
  }

  function startIfNeeded() {
    if (!started) runFilm();
  }

  function takeover(event) {
    if (!event.isTrusted || interactive) return;
    if (!started) {
      started = true;
      scheduleTasks();
    }
    interactive = true;
    cancel(cameraTimers);
    highlight(null);
  }

  // A scripted session is only a preview. Restoring the keyboard selection
  // also scrolls its card into view, including the outer documentation page.
  function interactiveOnly(callback) {
    return function (...args) {
      if (global.parent === global || interactive) return callback.apply(this, args);
      return false;
    };
  }

  createRecord(main, true);
  setInterval(() => {
    tick += 1;
    if (focus) return;
    for (const record of records.values()) {
      if (record.spec.stages && working(record) && !record.chat) pushPreview(record);
    }
  }, 150);
  setInterval(() => { seconds += 1; stats(); }, 1000);
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, takeover, { capture: true, passive: true });
  global.addEventListener('message', event => {
    if (event.data?.type === 'farming-demo-visible' && autoplay) startIfNeeded();
    if (event.data?.type === 'farming-demo-action' && event.data.action === 'replay') runFilm();
  });

  global.addEventListener('DOMContentLoaded', () => {
    global.restoreCrtNavigationSelection = interactiveOnly(global.restoreCrtNavigationSelection);
    const composer = document.getElementById('crt-structured-input');
    composer.focus = interactiveOnly(composer.focus);
    const bridge = global.FarmingTerminalBridge;
    if (bridge?.createInstance) {
      const create = bridge.createInstance.bind(bridge);
      bridge.createInstance = async options => {
        const bundle = await create({ ...options, requireWebgl: false });
        if (bundle) bundle.terminal.focus = interactiveOnly(bundle.terminal.focus);
        return bundle;
      };
    }
    const style = document.createElement('style');
    style.textContent = `
      #farming-crt.no-crt::before {
        content: ""; position: fixed; inset: 0; pointer-events: none; z-index: 10101;
        background: repeating-linear-gradient(transparent 0 3px, rgba(0,0,0,.075) 3px 4px);
      }
      #farming-crt .crt-brand-lockup, #farming-crt .crt-brand-lockup::after { animation: none !important; }
      #farming-crt #main-agent-block:focus, #farming-crt .agent-block:focus { outline: none !important; }
      #farming-crt #main-agent-block:focus-visible, #farming-crt .agent-block:focus-visible { outline: 1px solid rgba(85, 245, 155, 0.7) !important; outline-offset: -1px; }
      #farming-crt .agent-output:not(.structured-preview) { font-size: 11px; line-height: 14px; }
      #farming-crt .agent-block .agent-output:not(.structured-preview) { container-type: size; }
      #farming-crt .agent-output-tail.terminal-snapshot { position: static; }
      #farming-crt .agent-block .terminal-snapshot-row {
        font-size: min(11px, 3.8cqw);
        line-height: clamp(12px, 6.25cqh, 15px);
      }
      #farming-crt #main-agent-block .agent-output { height: 32px !important; min-height: 32px; container-type: inline-size; }
      #farming-crt #main-agent-block .terminal-snapshot-row { font-size: min(11px, 7.5cqw); }
      ${Array.from({ length: 15 }, (_, index) => `@container (height < ${(index + 2) * 12}px) {
        .agent-block .terminal-snapshot-row:nth-last-child(n+${index + 2}) { display: none; }
      }`).join('\n')}
    `;
    document.head.appendChild(style);
    if (autoplay && params.get('waitVisible') !== '1') setTimeout(startIfNeeded, 80);
  });

  global.__crtDemo = {
    start: runFilm, replay: runFilm,
    getState() {
      const record = records.get(focus);
      const open = document.body.classList.contains('session-open');
      return {
        view: open ? (record?.isMain ? 'main-agent' : 'worker') : 'dashboard',
        spawned: active().filter(item => !item.isMain).length,
        workerMode: record?.chat ? 'chat' : 'tty', doneCount, interactive,
      };
    },
  };
})(window);
