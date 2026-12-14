(function createScenarios(global) {
  const chinese = new URLSearchParams(global.location.search).get('lang') === 'zh';
  const text = (english, chineseText) => chinese ? chineseText : english;
  const root = '~/Projects/northstar';
  const clock = Date.UTC(2026, 11, 13, 10);
  function provider(name, model, used, size) {
    return { name, model, usage: { used, size }, context: `${used / 1000}k / ${size / 1000}k` };
  }
  const providers = {
    codex: provider('Codex', 'gpt-5.4 high', 37000, 200000),
    claude: provider('Claude Code', 'Opus', 53000, 200000),
    opencode: provider('OpenCode', 'Qwen Coder', 24000, 128000),
  };
  const phases = ['scan', 'profile', 'patch', 'test', 'bench', 'done'];
  const labels = [text('Reading source', '阅读源码'), text('Profiling', '分析热点'), text('Editing', '修改代码'),
    text('Running tests', '运行测试'), text('Benchmarking', '运行基准测试'), text('Verified', '验证通过')];
  const main = {
    id: 'main-0', title: 'Main Agent', provider: 'codex', workspace: root,
    prompt: text('Audit northstar in parallel. Assign one agent per module, fix bugs, then run tests and benchmarks.',
      '并行检查 northstar，每个模块交给一个 Agent，修复问题后运行测试和性能基准。'),
    typingAt: 720, typedAt: 2050, planAt: 2270,
  };

  function edit(file, line, finding, change, context, before, after) {
    return { file, line, finding, change, context, before, after };
  }

  const workers = [
    {
      mod: 'auth', provider: 'codex', subject: text('Refresh & JWKS cache', '会话刷新与公钥缓存'),
      times: [3080, 4400, 6030, 8080, 9910, 12100],
      edits: [
        edit('session.ts', 64, text('Concurrent refreshes issue duplicate requests', '并发刷新重复请求上游'), text('Coalesce by session', '合并同一会话请求'),
          'const key = session.id', 'return renew(session)', 'return once(key, () => renew(session))'),
        edit('jwks.ts', 38, text('Every verification fetches the same key', '每次校验都重新获取公钥'), text('Cache keys for 5 min', '缓存公钥 5 分钟'),
          'const id = header.kid', 'return fetchKey(id)', 'return keys.getOrLoad(id, 300, fetchKey)'),
      ],
      test: 'npx vitest run tests/auth', suites: ['session', 'jwks'], tests: 14, duration: '0.78s',
      proof: text('50 refreshes, 1 upstream call', '50 次刷新仅请求上游 1 次'),
      bench: 'npm run bench -- auth', metric: 'Verify p99', before: 19.4, after: 1.4, unit: 'ms',
    },
    {
      mod: 'scheduler', provider: 'claude', subject: text('Timer & heap', '定时溢出与最小堆'),
      times: [3610, 5060, 6790, 8910, 10620, 12800],
      edits: [
        edit('cron.ts', 87, text('Delays above 24.8 days overflow signed 32-bit timers', '超过 24.8 天的延迟超出有符号 32 位定时器范围'), text('Schedule in chunks', '分段定时'),
          'const delayMs = Math.max(0, nextRunAt - Date.now())', 'return setTimeout(onTick, delayMs)', 'return scheduleClamped(onTick, delayMs)'),
        edit('queue.ts', 51, text('Each tick scans all pending jobs in O(n) time', '每次调度都线性扫描所有待执行任务'), text('Use a min-heap', '改用最小堆'),
          'nextDue(): ScheduledJob | undefined {', '  return this.jobs.reduce(earliest, undefined)', '  return this.heap.peek()'),
      ],
      test: 'npx vitest run tests/scheduler', suites: ['cron', 'queue', 'timezone'], tests: 22, duration: '1.14s',
      proof: text('DST and long delays verified', '跨夏令时和长延迟调度均通过验证'),
      bench: 'npx tsx bench/scheduler.ts', metric: '10,000 pending timers', before: 42.1, after: 0.8, unit: 'ms/tick',
    },
    {
      mod: 'storage', provider: 'codex', subject: text('WAL & batching', '日志恢复与批量落盘'),
      times: [4130, 5450, 7110, 8740, 10100, 12400],
      edits: [
        edit('wal.rs', 112, text('Partial writes can leave a torn record', '短写可能导致日志记录不完整'), text('Write all bytes', '写入全部字节'),
          'let mut file = self.log.lock()?;', 'file.write(&record)?;', 'file.write_all(&record)?;'),
        edit('commit.rs', 75, text('Per-record fsync serializes the commit queue', '逐条同步写入阻塞提交队列'), text('Batch 64 records', '每批提交 64 条'),
          'while !queue.is_empty() {', '    commit(queue.take(1))?;', '    commit(queue.take(64))?;'),
      ],
      test: 'cargo test -p wal', suites: ['short_write', 'crash_recovery'], tests: 18, duration: '0.92s',
      proof: text('No torn records after replay', '回放后未发现残缺记录'),
      bench: 'cargo bench -- wal_write', metric: 'WAL throughput', before: 118, after: 486, unit: 'MB/s', higher: true,
    },
    {
      mod: 'parser', provider: 'opencode', subject: text('EOF & slices', '文件尾与字符串切片'),
      times: [4990, 6370, 8040, 10350, 11750, 13600],
      edits: [
        edit('lexer.ts', 93, text('Unterminated quotes loop past end of input', '引号未闭合时越过文件尾后仍循环'), text('Guard EOF', '检查文件尾'),
          'const inString = (pos: number) =>', '  src[pos] !== quote', '  pos < src.length && src[pos] !== quote'),
        edit('token.ts', 42, text('Character joins allocate a temporary array', '逐字符拼接产生临时数组'), text('Slice the source', '直接切片'),
          'const end = token.end', "return [...src].slice(start, end).join('')", 'return src.slice(start, end)'),
      ],
      test: 'npm test -- lexer', suites: ['quoted_string', 'fuzz_eof'], tests: 31, duration: '1.02s',
      proof: text('10,000 fuzz cases, 0 hangs', '10,000 次模糊测试无卡死'),
      bench: 'npm run bench -- lexer', metric: 'Heap per document', before: 100, after: 22, unit: 'KB',
    },
    {
      mod: 'metrics', provider: 'claude', subject: text('NaN & atomics', '空样本与原子计数'),
      times: [5720, 6930, 8590, 10040, 11370, 13200],
      edits: [
        edit('mean.go', 46, text('Empty samples produce NaN in the dashboard', '空样本在面板中显示为 NaN'), text('Guard empty input', '处理空样本'),
          'func Mean(sum, count float64) float64 {', '    return sum / count', '    return divideOrZero(sum, count)'),
        edit('count.go', 61, text('A shared mutex serializes parallel increments', '共享互斥锁导致并发计数串行化'), text('Atomic increments', '原子递增'),
          'func (c *Counter) Inc() {', '    c.mu.Lock(); c.n++; c.mu.Unlock()', '    c.n.Add(1)'),
      ],
      test: 'go test -race ./metrics', suites: ['TestMean', 'TestParallel'], tests: 16, duration: '1.31s',
      proof: text('Race detector clean', '竞态检测通过'),
      bench: 'go test -bench=. ./metrics', metric: 'Parallel increments', before: 184, after: 31, unit: 'ns/op',
    },
    {
      mod: 'gateway', provider: 'codex', subject: text('Retry & pool', '重试与连接池'),
      times: [6460, 7650, 8960, 10550, 12000, 13800],
      edits: [
        edit('retry.ts', 71, text('HTTP 429 retries ignore the server backoff', '收到 HTTP 429 时忽略服务端退避时间'), text('Honor Retry-After', '遵守 Retry-After'),
          'if (response.status === 429) {', '  await sleep(100)', '  await sleep(retryAfter(response) ?? ms)'),
        edit('client.ts', 36, text('Each request opens a fresh connection', '每个请求都重新建立连接'), text('Reuse the pool', '复用连接池'),
          'const origin = url.origin', 'return new Client(origin).send(req)', 'return pool.for(origin).send(req)'),
      ],
      test: 'npx vitest run tests/gateway', suites: ['retry', 'client'], tests: 19, duration: '0.86s',
      proof: text('429 backoff verified', '429 退避时间符合预期'),
      bench: 'npm run bench -- gateway', metric: 'Request p95', before: 61, after: 14, unit: 'ms',
    },
  ].map((job, index) => {
    const factor = job.higher ? job.after / job.before : job.before / job.after;
    const files = job.edits.map(edit => `${edit.file}:${edit.line}`).join(' · ');
    const result = `${job.before} → ${job.after} ${job.unit}`;
    const tools = [['Read', files], ['Profile', `${job.metric} · ${job.before} ${job.unit}`],
      ['Edit', job.edits.map(edit => edit.change).join(' · ')], ['Run', job.test], ['Run', job.bench]];
    return {
      ...job, id: `agent-${index + 1}`, number: index + 1, title: `${job.mod} · ${job.subject}`,
      workspace: `${root}/${job.mod}`, files, result, gain: `${factor.toFixed(1)}×`,
      prompt: text(`Review northstar/${job.mod}: ${job.subject}. Patch both issues and verify with tests and benchmarks.`,
        `检查 northstar/${job.mod} 的${job.subject}，修复后运行测试和基准。`),
      stages: phases.map((phase, position) => ({ phase, at: job.times[position], label: labels[position],
        title: tools[position]?.[0], detail: tools[position]?.[1] })),
    };
  });

  const history = [
    ['claude', 'scheduler', text('Calendar import', '日历导入'), text('Imported recurring events in UTC. All 12 calendar fixtures passed.', '周期事件统一按 UTC 导入，12 个日历用例全部通过。')],
    ['codex', 'storage', text('Snapshot retention', '快照保留策略'), text('Kept the last seven snapshots and verified restore from each one.', '保留最近七份快照，逐份验证了恢复流程。')],
    ['opencode', 'gateway', text('Request tracing', '请求追踪'), text('Propagated trace IDs through the gateway. All 8 integration tests passed.', '网关透传追踪标识，8 个集成测试全部通过。')],
  ].map(([provider, mod, subject, summary], index) => ({
    provider, mod, title: `${mod} · ${subject}`, prompt: subject, summary, workspace: `${root}/${mod}`,
    sessionId: `history-${mod}`, updatedAt: clock - (index + 1) * 86400000,
  }));

  function usage(totalTokens) {
    const inputTokens = Math.floor(totalTokens * 0.11);
    const outputTokens = Math.floor(totalTokens * 0.07);
    return { totalTokens, inputTokens, outputTokens, cacheReadTokens: totalTokens - inputTokens - outputTokens, cacheWriteTokens: 0 };
  }

  function split(total) {
    const codex = Math.floor(total * 0.48);
    const claude = Math.floor(total * 0.37);
    return { codex, claude, opencode: total - codex - claude };
  }

  function sum(items, field) {
    return items.reduce((total, item) => total + item[field], 0);
  }

  function billing() {
    const minutes = Array.from({ length: 60 }, (_, minute) => {
      const tokensPerMinute = minute < 12 ? 0 : Math.round(69000 + 31000 * Math.sin(minute * 0.31) + (minute % 7) * 7300);
      return { tokensPerMinute, totalTokens: tokensPerMinute, providers: split(tokensPerMinute) };
    });
    const timeline = {
      windowMs: 3600000, bucketMs: 60000, points: minutes, bucketCount: minutes.length,
      activeBucketCount: minutes.filter(point => point.totalTokens > 0).length,
      peakTokensPerMinute: Math.max(...minutes.map(point => point.tokensPerMinute)), totalTokens: sum(minutes, 'totalTokens'),
    };
    const days = new Map();
    const points = [];
    for (let offset = 363; offset >= 0; offset -= 1) {
      const date = new Date(clock - offset * 86400000).toISOString().slice(0, 10);
      const hours = Array.from({ length: 24 }, (_, hour) => {
        const active = offset < 200 && hour >= 7 && hour <= (offset ? 21 : 9);
        const volume = active ? Math.round((3 + Math.sin(offset * 0.5) + Math.cos(hour + offset * 0.7)) * 1100000) : 0;
        const amounts = offset === 0 && hour === 9
          ? Object.fromEntries(Object.keys(providers).map(key => [key, sum(minutes.map(point => point.providers), key)]))
          : split(volume);
        const shares = Object.entries(amounts).map(([key, amount]) => [key, usage(amount)]);
        const totals = aggregate(shares.map(([, values]) => values));
        return { hour, ...totals, providers: Object.fromEntries(shares) };
      });
      const total = aggregate(hours);
      const shares = Object.keys(providers).map(key => [key, aggregate(hours.map(hour => hour.providers[key]))]);
      const point = { date, ...total, providers: Object.fromEntries(shares) };
      points.push(point);
      days.set(date, { ...point, available: true, partial: false, syncing: false, total, hours });
    }
    const peak = points.reduce((best, point) => point.totalTokens > best.totalTokens ? point : best);
    const daily = {
      startDate: points[0].date, endDate: points.at(-1).date, timeZone: 'UTC', partial: false, syncing: false, points,
      summary: { todayTokens: points.at(-1).totalTokens, sevenDayTokens: sum(points.slice(-7), 'totalTokens'),
        thirtyDayTokens: sum(points.slice(-30), 'totalTokens'), periodTokens: sum(points, 'totalTokens'),
        peakDate: peak.date, peakTokens: peak.totalTokens },
    };
    const rates = Object.entries(minutes.at(-1).providers).map(([provider, tokensPerMinute]) => ({
      provider, providerName: providers[provider].name, tokenUsage: { available: true, tokensPerMinute },
    }));
    return { days, summary: { sampledAt: clock, daily, providers: rates, timeline, liveTimeline: timeline } };
  }

  function aggregate(items) {
    return Object.fromEntries(Object.keys(usage(0)).map(key => [key, sum(items, key)]));
  }

  function dispatch(records, elapsed) {
    const ready = elapsed >= main.planAt;
    const typed = Math.max(0, Math.min(1, (elapsed - main.typingAt) / (main.typedAt - main.typingAt)));
    const input = main.prompt.slice(0, Math.floor(typed * main.prompt.length));
    const dispatched = workers.filter(job => records.has(job.id));
    const finished = [];
    const states = workers.map(job => {
      const record = records.get(job.id);
      if (!record) return text('Queued', '等待派单');
      const stage = job.stages[record.stage];
      if (stage.phase === 'done') finished.push(job.id);
      else if (record.stopped) return text('Stopped', '已停止');
      return stage.label;
    });
    const completed = finished.length;
    const settled = dispatched.length === workers.length && dispatched.every(job => records.get(job.id).stopped || finished.includes(job.id));
    const count = dispatched.length;
    let headline = ready ? text('Dispatch plan', '模块派单计划') : text('Main Agent ready', '主 Agent 已就绪');
    let detail = ready ? text('6 modules queued', '6 个模块等待派单') : text('northstar · [0]', 'northstar · [0]');
    if (count && count < workers.length) {
      headline = text(`Dispatched ${count}/6`, `已派单 ${count}/6`);
      detail = `[${count}] ${dispatched.at(-1).mod}`;
    } else if (count === workers.length) {
      headline = text(`${completed}/6 complete`, `${completed}/6 已完成`);
      detail = settled ? text(`${completed} fixes · ${completed} speedups`, `${completed} 项修复 · ${completed} 项优化`)
        : text('Running in parallel', '并行运行中');
    }
    return { input, ready, dispatched, states, finished, completed, settled, headline, detail };
  }

  function taskTurn(record) {
    const { spec, stage, plan, stopped } = record;
    const turn = { id: `task-${record.id}`, userMessage: spec.prompt, finalMessage: spec.summary, status: 'completed' };
    if (spec === main) {
      turn.userMessage = plan.input;
      turn.status = plan.settled || stopped ? 'completed' : 'inProgress';
      turn.steps = plan.dispatched.map(job => ({ title: `Spawn [${job.number}]`, detail: job.title, status: 'completed' }));
      turn.finalMessage = plan.ready ? [
        `### northstar · ${plan.headline}`,
        text('| Module | Provider | Scope | Stage | Result |', '| 模块 | 工具 | 范围 | 阶段 | 结果 |'), '|---|---|---|---|---|',
        ...workers.map((job, index) => `| ${job.mod} | ${providers[job.provider].name} | ${job.subject} | ${plan.states[index]} | ${plan.finished.includes(job.id) ? job.result : '—'} |`),
        plan.detail,
      ].join('\n') : '';
    } else if (spec.stages) {
      const current = spec.stages[stage];
      const done = current.phase === 'done';
      turn.status = done || stopped ? 'completed' : 'inProgress';
      turn.steps = spec.stages.slice(0, Math.min(stage + 1, spec.stages.length - 1)).map((item, index) => ({
        title: item.title, detail: item.detail, status: index < stage ? 'completed' : stopped ? 'cancelled' : 'in_progress',
      }));
      const message = [`### northstar/${spec.mod} · ${stopped && !done ? text('Stopped', '已停止') : current.label}`];
      if (stage >= 2) {
        message.push(text('| Type | Location | Finding | Change |', '| 类型 | 位置 | 问题 | 改动 |'), '|---|---|---|---|');
        spec.edits.forEach((edit, index) => message.push(`| **${index ? 'OPT' : 'BUG'}** | \`${edit.file}:${edit.line}\` | ${edit.finding} | ${edit.change} |`));
      }
      if (stage >= 4) message.push(`**${spec.tests}/${spec.tests} ${text('tests passed', '测试通过')}** · ${spec.duration} · ${spec.proof}`);
      if (done) message.push(`${spec.metric}: **${spec.result}** (${spec.gain})`);
      turn.finalMessage = message.join('\n');
    }
    turn.processItems = turn.steps;
    if (turn.status === 'completed') turn.stopReason = stopped ? 'cancelled' : 'end_turn';
    return turn;
  }

  global.CrtDemoScenarios = { text, root, clock, providers, main, workers, history, billing, dispatch, taskTurn };
})(window);
