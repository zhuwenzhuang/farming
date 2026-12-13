// Pure in-browser protocol backend & autoplay choreographer for the REAL Farming CRT frontend.
// Speaks the real Farming WebSocket (protocol v23) and REST API so frontend/skins/crt/app.js,
// billing-controller.js, xterm.js, and monochrome-green.css run completely authentically.
(function initFarmingCrtDemoDriver(global) {
  const params = new URLSearchParams(global.location.search);
  const lang = params.get('lang') === 'zh' ? 'zh' : 'en';
  const waitVisible = params.get('waitVisible') === '1';
  const autoplay = params.get('autoplay') !== '0';
  const PROTOCOL_VERSION = 23;
  const GENERATION = 'crt-demo-gen-1';

  /* =========================================================
     1. ANSI SGR -> Real Farming CrtTerminalSnapshotCell[][]
        Supports standard ANSI 16 + 24-bit truecolor fg/bg!
     ========================================================= */
  const ESC = '\x1b';
  const SGR = {
    reset: `${ESC}[0m`,
    bold: `${ESC}[1m`,
    dim: `${ESC}[38;2;96;178;132m`,
    bright: `${ESC}[1;38;2;85;245;155m`,
    green: `${ESC}[38;2;138;236;178m`,
    cyan: `${ESC}[38;2;66;217;238m`,
    amber: `${ESC}[38;2;239;170;63m`,
    claude: `${ESC}[38;2;230;136;92m`,
    red: `${ESC}[1;38;2;255;95;95m`,
    add: `${ESC}[38;2;115;250;175;48;2;8;46;24m`,
    del: `${ESC}[38;2;255;132;132;48;2;52;14;14m`,
    box: `${ESC}[38;2;56;176;110m`,
  };

  function stripAnsi(text) {
    return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
  }

  function ansiLineToCells(line, maxCols) {
    const cells = [];
    let fg = -1;
    let bg = -1;
    let attributes = 0;
    const str = String(line || '');
    for (let i = 0; i < str.length; ) {
      if (str[i] === '\x1b' && str[i + 1] === '[') {
        const end = str.indexOf('m', i + 2);
        if (end > i) {
          const codes = str.slice(i + 2, end).split(';').map(Number);
          for (let c = 0; c < codes.length; c += 1) {
            const code = codes[c];
            if (code === 0 || Number.isNaN(code)) {
              fg = -1;
              bg = -1;
              attributes = 0;
            } else if (code === 1) {
              attributes |= 0x01;
            } else if (code === 2) {
              attributes |= 0x08;
            } else if (code >= 30 && code <= 37) {
              fg = code - 30;
            } else if (code >= 90 && code <= 97) {
              fg = 8 + (code - 90);
            } else if (code === 39) {
              fg = -1;
            } else if (code >= 40 && code <= 47) {
              bg = code - 40;
            } else if (code === 49) {
              bg = -1;
            } else if (code === 38 && codes[c + 1] === 2 && c + 4 < codes.length) {
              fg = ((codes[c + 2] & 0xff) << 16) | ((codes[c + 3] & 0xff) << 8) | (codes[c + 4] & 0xff);
              c += 4;
            } else if (code === 48 && codes[c + 1] === 2 && c + 4 < codes.length) {
              bg = ((codes[c + 2] & 0xff) << 16) | ((codes[c + 3] & 0xff) << 8) | (codes[c + 4] & 0xff);
              c += 4;
            }
          }
          i = end + 1;
          continue;
        }
      }
      const cp = str.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      i += ch.length;
      if (cells.length < maxCols) {
        const cell = { char: ch, width: 1 };
        if (fg >= 0) cell.fg = fg;
        if (bg >= 0) cell.bg = bg;
        if (attributes) cell.attributes = attributes;
        cells.push(cell);
      }
    }
    if (cells.length === 0) cells.push({ char: ' ', width: 1 });
    return cells;
  }

  function buildPreviewSnapshot(lines, cols = 48, visibleRows = 16) {
    const slice = lines.slice(-visibleRows);
    const cells = slice.map(line => ansiLineToCells(line, cols));
    return {
      cols,
      rows: Math.max(1, cells.length),
      cursorX: 0,
      cursorY: Math.max(0, cells.length - 1),
      cursorVisible: false,
      cells,
    };
  }

  /* =========================================================
     2. Bilingual Content & Realistic 6-Module Transcripts
     ========================================================= */
  const COPY = {
    en: {
      mainOrder: 'Find bugs and optimization points across project northstar in parallel — split by module, patch, and verify tests.',
      mainPlan1: 'Mapped 6 isolated modules in northstar (auth, scheduler, storage, parser, metrics, gateway).',
      mainPlan2: 'Spawning child agents via farming spawn — returning to Control Room to monitor live scrolling…',
      c1Title: 'auth · lock & JWKS cache',
      c2Title: 'scheduler · timer & heap opt',
      c3Title: 'storage · WAL fd & fsync',
      c4Title: 'parser · EOF & zero-copy',
      c5Title: 'metrics · NaN & lock-free',
      c6Title: 'gateway · Retry-After & pool',
      chats: {
        'agent-1': {
          model: 'gpt-5.4',
          user: 'Find bugs and optimization points in northstar/auth, fix them, and run tests + bench.',
          reply: [
            '### Audit & Optimization · northstar/auth',
            '',
            'Fixed the concurrent refresh race and added a 5m LRU cache for JWKS verification:',
            '',
            '| Type | File | Change & Result |',
            '| --- | --- | --- |',
            '| **BUG** | `src/auth/session.ts` | Collapse parallel token refreshes via `once()` singleflight |',
            '| **OPT** | `src/auth/jwks.ts` | Cache JWKS keys locally · verify p99 **19.4ms → 1.4ms (-93%)** |',
            '| **TEST** | `tests/auth.spec.ts` | **14 / 14 passed** · 0.78s · 0 race conditions |',
            '',
            '- Verified 50 concurrent refresh requests collapse into 1 upstream call.',
            '- Key rotation mismatch still falls back cleanly to remote JWKS fetch.',
          ].join('\n'),
        },
        'agent-2': {
          model: 'claude-opus',
          user: 'Find bugs and optimization points in northstar/scheduler, fix them, and run vitest + bench.',
          reply: [
            '### Audit & Optimization · northstar/scheduler',
            '',
            'Fixed a 32-bit `setTimeout` overflow bug and replaced O(N) linear timer scanning with a binary min-heap:',
            '',
            '| Type | File | Change & Result |',
            '| --- | --- | --- |',
            '| **BUG** | `src/scheduler/cron.ts` | Clamp delays `> 2^31-1 ms` (24.8d) via `scheduleClamped()` |',
            '| **OPT** | `src/scheduler/queue.ts` | Replace linear array scan with min-heap · 10k tick **42.1ms → 0.8ms** |',
            '| **TEST** | `tests/scheduler/` | **22 / 22 vitest passed** · 1.14s · 0 regressions |',
            '',
            '- 10,000-timer benchmark improved **52×** (-94% CPU) with zero missed DST boundaries.',
          ].join('\n'),
        },
        'agent-3': {
          model: 'gpt-5.4',
          user: 'Find bugs and optimization points in northstar/storage, fix them, and run cargo test + bench.',
          reply: [
            '### Audit & Optimization · northstar/storage',
            '',
            'Closed the WAL descriptor leak on partial write errors and added 64-record group-commit batching:',
            '',
            '| Type | File | Change & Result |',
            '| --- | --- | --- |',
            '| **BUG** | `src/storage/wal.rs` | Guard raw fd with `FdDropGuard` on write error paths |',
            '| **OPT** | `src/storage/wal.rs` | Group-commit 64 records per fsync · **118 → 486 MB/s (4.1×)** |',
            '| **TEST** | `cargo test -p wal` | **18 / 18 passed** · crash recovery & error paths green |',
          ].join('\n'),
        },
        'agent-4': {
          model: 'opencode',
          user: 'Find bugs and optimization points in northstar/parser, fix them, and run lexer tests + bench.',
          reply: [
            '### Audit & Optimization · northstar/parser',
            '',
            'Fixed the EOF infinite loop on unclosed quotes and switched string scanning to zero-copy slices:',
            '',
            '| Type | File | Change & Result |',
            '| --- | --- | --- |',
            '| **BUG** | `src/parser/lexer.ts` | Guard `scanQuotedString()` with `i < len` to prevent EOF hangs |',
            '| **OPT** | `src/parser/lexer.ts` | Replace char concat with `src.slice(start, i)` · **-78% heap allocs** |',
            '| **TEST** | `tests/lexer.spec.ts` | **31 / 31 passed** · 10k malformed fuzz inputs, 0 hangs |',
          ].join('\n'),
        },
        'agent-5': {
          model: 'claude-sonnet',
          user: 'Find bugs and optimization points in northstar/metrics, fix them, and run go test -race + bench.',
          reply: [
            '### Audit & Optimization · northstar/metrics',
            '',
            'Filtered `NaN` samples before bucket aggregation and replaced the global ring mutex with atomics:',
            '',
            '| Type | File | Change & Result |',
            '| --- | --- | --- |',
            '| **BUG** | `src/metrics/histogram.go` | Reject `math.IsNaN(v)` before updating bucket sum |',
            '| **OPT** | `src/metrics/ring.go` | Lock-free atomic ring buffer · **184ns → 31ns/op (-83%)** |',
            '| **TEST** | `go test -race ./metrics` | **14 / 14 passed** · 32-goroutine race detector clean |',
          ].join('\n'),
        },
        'agent-6': {
          model: 'gpt-5.4',
          user: 'Find bugs and optimization points in northstar/gateway, fix them, and run tests + bench.',
          reply: [
            '### Audit & Optimization · northstar/gateway',
            '',
            'Honored upstream `Retry-After` headers on 429s and reused a shared keep-alive TLS connection pool:',
            '',
            '| Type | File | Change & Result |',
            '| --- | --- | --- |',
            '| **BUG** | `src/gateway/retry.ts` | Respect `Retry-After` delta-seconds above exponential backoff |',
            '| **OPT** | `src/gateway/client.ts` | Reuse pooled keep-alive sockets · **conn setup -84% · p95 61 → 14ms** |',
            '| **TEST** | `tests/retry.spec.ts` | **19 / 19 passed** · rate-limit backpressure verified |',
          ].join('\n'),
        },
      },
    },
    zh: {
      mainOrder: '并行找一下项目 northstar 的 bug 与优化点，按模块拆给子 Agent 排查、修复并跑完测试。',
      mainPlan1: '已梳理 northstar 的 6 个独立模块（auth、scheduler、storage、parser、metrics、gateway）。',
      mainPlan2: '正在通过 farming spawn 依次拉起子 Agent，切回控制室可直接看 6 路终端并行刷屏…',
      c1Title: 'auth · 会话锁与缓存优化',
      c2Title: 'scheduler · 定时溢出与堆优化',
      c3Title: 'storage · WAL 泄漏与批刷盘',
      c4Title: 'parser · 越界与零拷贝优化',
      c5Title: 'metrics · NaN 与无锁环形缓冲',
      c6Title: 'gateway · 重试风暴与连接池',
      chats: {
        'agent-1': {
          model: 'gpt-5.4',
          user: '排查 northstar/auth 模块的 bug 与性能优化点，完成修复并跑通单测和压测。',
          reply: [
            '### 排查与优化结论 · northstar/auth',
            '',
            '已修复并发刷新 token 的竞态 bug，并为 JWKS 公钥校验加上 5 分钟本地 LRU 缓存：',
            '',
            '| 类型 | 文件与范围 | 改动与实测结果 |',
            '| --- | --- | --- |',
            '| **BUG** | `src/auth/session.ts` | 通过 `once()` singleflight 合并并发 `refreshToken` 请求 |',
            '| **OPT** | `src/auth/jwks.ts` | JWKS 公钥本地缓存 · 校验 p99 **19.4ms → 1.4ms (-93%)** |',
            '| **TEST** | `tests/auth.spec.ts` | **14 / 14 全部通过** · 0.78s · 并发竞态归零 |',
            '',
            '- 实测 50 路并发刷新合并为 1 次上游调用，密钥轮换回退正常。',
          ].join('\n'),
        },
        'agent-2': {
          model: 'claude-opus',
          user: '排查 northstar/scheduler 模块的 bug 与性能优化点，完成修复并跑通 vitest 和压测。',
          reply: [
            '### 排查与优化结论 · northstar/scheduler',
            '',
            '已修复 32 位 `setTimeout` 定时溢出 bug，并将 O(N) 线性扫描替换为最小堆调度：',
            '',
            '| 类型 | 文件与范围 | 改动与实测结果 |',
            '| --- | --- | --- |',
            '| **BUG** | `src/scheduler/cron.ts` | 通过 `scheduleClamped()` 截断超过 `2^31-1 ms`（24.8 天）的延迟 |',
            '| **OPT** | `src/scheduler/queue.ts` | 线性扫描改为二叉最小堆 · 10k 定时 tick **42.1ms → 0.8ms** |',
            '| **TEST** | `tests/scheduler/` | **22 / 22 vitest 全部通过** · 1.14s · 无回归 |',
            '',
            '- 万级定时任务压测提速 **52×**（CPU -94%），夏令时跳变零漏触发。',
          ].join('\n'),
        },
        'agent-3': {
          model: 'gpt-5.4',
          user: '排查 northstar/storage 模块的 bug 与性能优化点，完成修复并跑通 cargo test 和压测。',
          reply: [
            '### 排查与优化结论 · northstar/storage',
            '',
            '已修复写盘异常时的 WAL 句柄泄漏，并改为 64 条组提交批量 fsync：',
            '',
            '| 类型 | 文件与范围 | 改动与实测结果 |',
            '| --- | --- | --- |',
            '| **BUG** | `src/storage/wal.rs` | 引入 `FdDropGuard` 保证写错误路径自动关闭文件句柄 |',
            '| **OPT** | `src/storage/wal.rs` | 每 64 条组提交刷盘 · 写入吞吐 **118 → 486 MB/s (4.1×)** |',
            '| **TEST** | `cargo test -p wal` | **18 / 18 全部通过** · 崩溃恢复与异常路径全绿 |',
          ].join('\n'),
        },
        'agent-4': {
          model: 'opencode',
          user: '排查 northstar/parser 模块的 bug 与性能优化点，完成修复并跑通词法测试与压测。',
          reply: [
            '### 排查与优化结论 · northstar/parser',
            '',
            '已修复未闭合引号越界死循环，并将逐字符拼接改为零拷贝切片：',
            '',
            '| 类型 | 文件与范围 | 改动与实测结果 |',
            '| --- | --- | --- |',
            '| **BUG** | `src/parser/lexer.ts` | 在 `scanQuotedString()` 增加 `i < len` 边界守卫防止 EOF 卡死 |',
            '| **OPT** | `src/parser/lexer.ts` | 逐字符拼接改为 `src.slice(start, i)` · **堆分配 -78%** |',
            '| **TEST** | `tests/lexer.spec.ts` | **31 / 31 全部通过** · 10,000 组畸形模糊测试零卡死 |',
          ].join('\n'),
        },
        'agent-5': {
          model: 'claude-sonnet',
          user: '排查 northstar/metrics 模块的 bug 与性能优化点，完成修复并跑通竞态检测与压测。',
          reply: [
            '### 排查与优化结论 · northstar/metrics',
            '',
            '已修复 `NaN` 污染 p99 分桶统计的 bug，并将全局互斥锁改为无锁原子环形缓冲：',
            '',
            '| 类型 | 文件与范围 | 改动与实测结果 |',
            '| --- | --- | --- |',
            '| **BUG** | `src/metrics/histogram.go` | 写入前过滤 `math.IsNaN(v)` 避免污染分位桶统计 |',
            '| **OPT** | `src/metrics/ring.go` | 全局互斥锁改为原子索引 · **184ns → 31ns/op (-83%)** |',
            '| **TEST** | `go test -race ./metrics` | **14 / 14 全部通过** · 32 协程 `-race` 零竞争 |',
          ].join('\n'),
        },
        'agent-6': {
          model: 'gpt-5.4',
          user: '排查 northstar/gateway 模块的 bug 与性能优化点，完成修复并跑通重试单测与压测。',
          reply: [
            '### 排查与优化结论 · northstar/gateway',
            '',
            '已修复 429 响应忽略 `Retry-After` 的重试风暴，并启用共享 Keep-Alive TLS 连接池：',
            '',
            '| 类型 | 文件与范围 | 改动与实测结果 |',
            '| --- | --- | --- |',
            '| **BUG** | `src/gateway/retry.ts` | 退避延迟优先遵守上游 `Retry-After` 响应头 |',
            '| **OPT** | `src/gateway/client.ts` | 复用共享 Keep-Alive 连接池 · **建连 -84% · p95 61 → 14ms** |',
            '| **TEST** | `tests/retry.spec.ts` | **19 / 19 全部通过** · 限流背压与连接复用验证通过 |',
          ].join('\n'),
        },
      },
    },
  }[lang];

  // Authentic ANSI terminal transcripts (identical source drives BOTH dashboard previewSnapshot AND real xterm.js!)
  const WORKER_SPECS = [
    {
      id: 'agent-1',
      mod: 'auth',
      command: 'codex',
      provider: 'codex',
      title: COPY.c1Title,
      workspace: '~/Projects/northstar/auth',
      lines: [
        `${SGR.dim}>_ OpenAI Codex · gpt-5.4 · auth${SGR.reset}`,
        `• Explored 11 files in src/auth/`,
        `${SGR.dim}  └ session.ts, jwks.ts, oauth.ts, guard.ts${SGR.reset}`,
        `• Search "refreshToken" src/auth/`,
        `${SGR.dim}  └ session.ts:44  getActiveSession()${SGR.reset}`,
        `${SGR.dim}  └ session.ts:71  refreshToken(uid)${SGR.reset}`,
        `${SGR.dim}  └ guard.ts:118   verifyBearer(hdr)${SGR.reset}`,
        `• Read src/auth/session.ts:62-114`,
        `• Read src/auth/jwks.ts:19-68`,
        `${SGR.red}• BUG${SGR.reset} concurrent refresh races key`,
        `${SGR.cyan}• OPT${SGR.reset} jwks verify fetches remote key`,
        `${SGR.dim}  on every request (p99 = 19.4ms)${SGR.reset}`,
        `• Patch src/auth/session.ts (${SGR.bright}+12${SGR.reset} ${SGR.red}-4${SGR.reset})`,
        `${SGR.dim}@@ -71,3 +71,5 @@ refresh()${SGR.reset}`,
        `${SGR.del}- const t = await refresh(id)         ${SGR.reset}`,
        `${SGR.add}+ const t = await once(id, refresh)   ${SGR.reset}`,
        `• Patch src/auth/jwks.ts (${SGR.bright}+18${SGR.reset} ${SGR.red}-3${SGR.reset})`,
        `${SGR.del}- const key = await fetchJwks(kid)    ${SGR.reset}`,
        `${SGR.add}+ const key = await jwksCache.get(kid)${SGR.reset}`,
        `• Ran ${SGR.cyan}npm test -- auth${SGR.reset}`,
        `  ✓ deduplicates 50 parallel refreshes`,
        `  ✓ expires revoked session immediately`,
        `  ✓ caches JWKS keys with 5m TTL`,
        `  ✓ rotates key on signature mismatch`,
        `  ${SGR.bright}PASS${SGR.reset} tests/auth.spec.ts (14/14 · 0.78s)`,
        `• Ran ${SGR.cyan}npm run bench -- auth${SGR.reset}`,
        `  verify p99: ${SGR.bright}19.4ms → 1.4ms (-93%)${SGR.reset}`,
        `${SGR.dim}✻ Worked 41s · 1 bug + 1 opt${SGR.reset}`,
        `${SGR.bright}›${SGR.reset} `,
      ],
    },
    {
      id: 'agent-2',
      mod: 'scheduler',
      command: 'claude',
      provider: 'claude',
      title: COPY.c2Title,
      workspace: '~/Projects/northstar/scheduler',
      lines: [
        `${SGR.claude} ▐▛███▜▌${SGR.reset}  ${SGR.bright}Claude Code${SGR.reset} ${SGR.dim}· Opus${SGR.reset}`,
        `${SGR.claude}▝▜█████▛▘${SGR.reset} ${SGR.dim}~/Projects/northstar/scheduler${SGR.reset}`,
        `${SGR.claude}  ▘▘ ▝▝${SGR.reset}`,
        `⏺ Glob("src/scheduler/**/*.ts")`,
        `${SGR.dim}  ⎿  6 files: cron.ts, queue.ts, clock.ts…${SGR.reset}`,
        `⏺ Search(${SGR.cyan}"setTimeout"${SGR.reset}, "src/scheduler")`,
        `${SGR.dim}  ⎿  11 matches across 4 files${SGR.reset}`,
        `⏺ Read(src/scheduler/cron.ts:68-132)`,
        `⏺ Read(src/scheduler/queue.ts:24-96)`,
        `⏺ Profile(10k pending cron jobs)`,
        `${SGR.dim}  ⎿  linear scan: 42.1ms / tick (hot!)${SGR.reset}`,
        `${SGR.box}+-----+--------+--------------------------+${SGR.reset}`,
        `${SGR.box}|${SGR.reset} ${SGR.red}BUG${SGR.reset} ${SGR.box}|${SGR.reset} cron   ${SGR.box}|${SGR.reset} setTimeout >24.8d wrap   ${SGR.box}|${SGR.reset}`,
        `${SGR.box}|${SGR.reset} ${SGR.cyan}OPT${SGR.reset} ${SGR.box}|${SGR.reset} queue  ${SGR.box}|${SGR.reset} O(N) scan -> min-heap    ${SGR.box}|${SGR.reset}`,
        `${SGR.box}+-----+--------+--------------------------+${SGR.reset}`,
        `⏺ Update(src/scheduler/cron.ts) ${SGR.bright}+9${SGR.reset} ${SGR.red}-3${SGR.reset}`,
        `${SGR.del}- return setTimeout(onTick, delayMs)     ${SGR.reset}`,
        `${SGR.add}+ return scheduleClamped(onTick, delayMs)${SGR.reset}`,
        `⏺ Update(src/scheduler/queue.ts) ${SGR.bright}+34${SGR.reset} ${SGR.red}-19${SGR.reset}`,
        `${SGR.del}- jobs.sort((a,b) => a.due - b.due)      ${SGR.reset}`,
        `${SGR.add}+ heap.push(job) // O(log N) min-heap    ${SGR.reset}`,
        `⏺ Bash(${SGR.cyan}npx vitest run tests/scheduler${SGR.reset})`,
        `  ⎿  ✓ clamps delays > 2^31-1 ms (24.8d)`,
        `  ⎿  ✓ preserves tick across DST jump`,
        `  ⎿  ✓ min-heap drains 10k jobs in order`,
        `  ⎿  ${SGR.bright}Test Files 3 · 22 passed (1.14s)${SGR.reset}`,
        `⏺ Bash(${SGR.cyan}npx tsx bench/scheduler.ts${SGR.reset})`,
        `  ⎿  10k tick: ${SGR.bright}42.1ms → 0.8ms (52×)${SGR.reset}`,
        `${SGR.dim}✻ Worked 56s · 1 bug + 1 opt verified${SGR.reset}`,
        `${SGR.bright}❯${SGR.reset} `,
      ],
    },
    {
      id: 'agent-3',
      mod: 'storage',
      command: 'codex',
      provider: 'codex',
      title: COPY.c3Title,
      workspace: '~/Projects/northstar/storage',
      lines: [
        `${SGR.dim}>_ OpenAI Codex · gpt-5.4 · storage${SGR.reset}`,
        `• Explored 9 files in src/storage/`,
        `${SGR.dim}  └ wal.rs, segment.rs, compactor.rs${SGR.reset}`,
        `• Search "fsync" src/storage/`,
        `${SGR.dim}  └ wal.rs:149   flush_seg() per write!${SGR.reset}`,
        `${SGR.dim}  └ wal.rs:202   rotate_segment()${SGR.reset}`,
        `• Read src/storage/wal.rs:110-198`,
        `${SGR.red}• BUG${SGR.reset} WAL fd leaked on partial write err`,
        `${SGR.cyan}• OPT${SGR.reset} fsync called per record (14k IOPS)`,
        `${SGR.dim}  group-commit batching cuts syscalls 4×${SGR.reset}`,
        `• Patch src/storage/wal.rs (${SGR.bright}+26${SGR.reset} ${SGR.red}-7${SGR.reset})`,
        `${SGR.dim}@@ -148,3 +148,6 @@ flush_seg()${SGR.reset}`,
        `${SGR.del}- write_all(fd, buf)?;              ${SGR.reset}`,
        `${SGR.add}+ let _g = FdDropGuard::new(fd);    ${SGR.reset}`,
        `${SGR.del}- fsync(fd)?; // every record       ${SGR.reset}`,
        `${SGR.add}+ batch.commit_or_flush(fd, 64)?;   ${SGR.reset}`,
        `• Ran ${SGR.cyan}cargo test -p wal${SGR.reset}`,
        `${SGR.dim}  compiling wal v0.4.2 (northstar)${SGR.reset}`,
        `  running 18 tests`,
        `  test wal::append_single   ... ${SGR.bright}ok${SGR.reset}`,
        `  test wal::crash_recover   ... ${SGR.bright}ok${SGR.reset}`,
        `  test wal::fd_drop_on_err  ... ${SGR.bright}ok${SGR.reset}`,
        `  test wal::group_commit_64 ... ${SGR.bright}ok${SGR.reset}`,
        `  ${SGR.bright}test result: ok. 18 passed; 0 failed${SGR.reset}`,
        `• Ran ${SGR.cyan}cargo bench -- wal_write${SGR.reset}`,
        `  throughput: ${SGR.bright}118 → 486 MB/s (4.1×)${SGR.reset}`,
        `${SGR.dim}✻ Worked 51s · 1 bug + 1 opt${SGR.reset}`,
        `${SGR.bright}›${SGR.reset} `,
      ],
    },
    {
      id: 'agent-4',
      mod: 'parser',
      command: 'opencode',
      provider: 'opencode',
      title: COPY.c4Title,
      workspace: '~/Projects/northstar/parser',
      lines: [
        `${SGR.cyan}▣ OpenCode${SGR.reset} ${SGR.dim}· northstar/parser${SGR.reset}`,
        `▸ list src/parser/ (7 files)`,
        `▸ read src/parser/lexer.ts (214L)`,
        `▸ read src/parser/ast.ts (162L)`,
        `▸ inspect scanQuotedString() line 84`,
        `${SGR.red}▸ BUG${SGR.reset} unclosed quote loops past EOF`,
        `${SGR.cyan}▸ OPT${SGR.reset} char-by-char buf += src[i]`,
        `${SGR.dim}  allocates O(N^2) intermediate strings${SGR.reset}`,
        `▸ edit src/parser/lexer.ts (${SGR.bright}+11${SGR.reset} ${SGR.red}-5${SGR.reset})`,
        `${SGR.dim}@@ -88,4 +88,5 @@ scanQuoted()${SGR.reset}`,
        `${SGR.del}- while (src[i] !== q) buf += src[i++]${SGR.reset}`,
        `${SGR.add}+ const start = i                     ${SGR.reset}`,
        `${SGR.add}+ while (i < len && src[i] !== q) i++ ${SGR.reset}`,
        `${SGR.add}+ return src.slice(start, i)          ${SGR.reset}`,
        `▸ run ${SGR.cyan}npm test -- lexer${SGR.reset}`,
        `  ✓ handles unterminated string at EOF`,
        `  ✓ handles escaped quotes & UTF-8`,
        `  ✓ fuzz 10,000 malformed inputs (0 hangs)`,
        `  ${SGR.bright}PASS${SGR.reset} tests/lexer.spec.ts (31/31)`,
        `▸ run ${SGR.cyan}npm run bench -- lexer${SGR.reset}`,
        `  heap allocs: ${SGR.bright}-78% · 2.9× faster${SGR.reset}`,
        `${SGR.dim}✓ Done 29s · 1 bug + 1 opt${SGR.reset}`,
        `${SGR.bright}$${SGR.reset} `,
      ],
    },
    {
      id: 'agent-5',
      mod: 'metrics',
      command: 'claude',
      provider: 'claude',
      title: COPY.c5Title,
      workspace: '~/Projects/northstar/metrics',
      lines: [
        `${SGR.claude} ▐▛███▜▌${SGR.reset}  ${SGR.bright}Claude Code${SGR.reset} ${SGR.dim}· Sonnet${SGR.reset}`,
        `${SGR.claude}▝▜█████▛▘${SGR.reset} ${SGR.dim}~/Projects/northstar/metrics${SGR.reset}`,
        `${SGR.claude}  ▘▘ ▝▝${SGR.reset}`,
        `⏺ Read(src/metrics/histogram.go)`,
        `${SGR.dim}  ⎿  Read 168 lines${SGR.reset}`,
        `⏺ Read(src/metrics/ring.go)`,
        `${SGR.dim}  ⎿  Read 112 lines (global sync.Mutex)${SGR.reset}`,
        `${SGR.red}⏺ BUG${SGR.reset} NaN poisons p99 bucket sum`,
        `${SGR.cyan}⏺ OPT${SGR.reset} global mutex blocks 32 goroutines`,
        `${SGR.dim}  contended lock takes 62% CPU in pprof${SGR.reset}`,
        `⏺ Update(histogram.go) ${SGR.bright}+6${SGR.reset} ${SGR.red}-1${SGR.reset}`,
        `${SGR.del}- h.sum += v; h.count++               ${SGR.reset}`,
        `${SGR.add}+ if math.IsNaN(v) { return }         ${SGR.reset}`,
        `⏺ Update(ring.go) ${SGR.bright}+21${SGR.reset} ${SGR.red}-14${SGR.reset}`,
        `${SGR.del}- r.mu.Lock(); defer r.mu.Unlock()    ${SGR.reset}`,
        `${SGR.add}+ idx := r.head.Add(1) & r.mask       ${SGR.reset}`,
        `⏺ Bash(${SGR.cyan}go test -race ./metrics/...${SGR.reset})`,
        `  ⎿  === RUN TestHistogramNaNGuard`,
        `  ⎿  --- PASS: TestHistogramNaNGuard`,
        `  ⎿  === RUN TestRingConcurrent32`,
        `  ⎿  --- PASS: TestRingConcurrent32`,
        `  ⎿  ${SGR.bright}ok  northstar/metrics 0.34s (14/14)${SGR.reset}`,
        `⏺ Bash(${SGR.cyan}go test -bench=. ./metrics${SGR.reset})`,
        `  ⎿  ns/op: ${SGR.bright}184ns → 31ns (-83%)${SGR.reset}`,
        `${SGR.dim}✻ Worked 36s · 1 bug + 1 opt${SGR.reset}`,
        `${SGR.bright}❯${SGR.reset} `,
      ],
    },
    {
      id: 'agent-6',
      mod: 'gateway',
      command: 'codex',
      provider: 'codex',
      title: COPY.c6Title,
      workspace: '~/Projects/northstar/gateway',
      lines: [
        `${SGR.dim}>_ OpenAI Codex · gpt-5.4 · gateway${SGR.reset}`,
        `• Search "429" src/gateway/`,
        `${SGR.dim}  └ retry.ts:54   nextDelay()${SGR.reset}`,
        `${SGR.dim}  └ client.ts:88  sendUpstream()${SGR.reset}`,
        `• Read src/gateway/retry.ts:30-98`,
        `• Read src/gateway/client.ts:70-126`,
        `${SGR.red}• BUG${SGR.reset} 429 retry ignores Retry-After hdr`,
        `${SGR.cyan}• OPT${SGR.reset} creates fresh TLS conn per retry`,
        `${SGR.dim}  TLS handshake adds +38ms per call${SGR.reset}`,
        `• Patch src/gateway/retry.ts (${SGR.bright}+9${SGR.reset} ${SGR.red}-2${SGR.reset})`,
        `${SGR.del}- return baseMs * 2 ** attempt        ${SGR.reset}`,
        `${SGR.add}+ return Math.max(hdrMs, backoff)     ${SGR.reset}`,
        `• Patch src/gateway/client.ts (${SGR.bright}+14${SGR.reset} ${SGR.red}-5${SGR.reset})`,
        `${SGR.del}- const agent = new https.Agent()     ${SGR.reset}`,
        `${SGR.add}+ const agent = sharedKeepAlivePool   ${SGR.reset}`,
        `• Ran ${SGR.cyan}npm test -- gateway${SGR.reset}`,
        `  ✓ honors Retry-After delta-seconds`,
        `  ✓ bounds jittered backoff ceiling`,
        `  ✓ reuses pooled keep-alive sockets`,
        `  ${SGR.bright}PASS${SGR.reset} tests/retry.spec.ts (19/19)`,
        `• Ran ${SGR.cyan}npm run bench -- gateway${SGR.reset}`,
        `  conn setup: ${SGR.bright}-84% · p95 61ms → 14ms${SGR.reset}`,
        `${SGR.dim}✻ Worked 47s · 1 bug + 1 opt${SGR.reset}`,
        `${SGR.bright}›${SGR.reset} `,
      ],
    },
  ];

  const SPAWN_LINES = [
    `• Ran ${SGR.cyan}farming spawn --workspace northstar/auth      --task "bugs & perf" -- codex${SGR.reset}    ${SGR.bright}→ [1] live${SGR.reset}`,
    `• Ran ${SGR.cyan}farming spawn --workspace northstar/scheduler --task "bugs & perf" -- claude${SGR.reset}   ${SGR.bright}→ [2] live${SGR.reset}`,
    `• Ran ${SGR.cyan}farming spawn --workspace northstar/storage   --task "bugs & perf" -- codex${SGR.reset}    ${SGR.bright}→ [3] live${SGR.reset}`,
    `• Ran ${SGR.cyan}farming spawn --workspace northstar/parser    --task "bugs & perf" -- opencode${SGR.reset} ${SGR.bright}→ [4] live${SGR.reset}`,
    `• Ran ${SGR.cyan}farming spawn --workspace northstar/metrics   --task "bugs & perf" -- claude${SGR.reset}   ${SGR.bright}→ [5] live${SGR.reset}`,
    `• Ran ${SGR.cyan}farming spawn --workspace northstar/gateway   --task "bugs & perf" -- codex${SGR.reset}    ${SGR.bright}→ [6] live${SGR.reset}`,
  ];

  const BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

  /* =========================================================
     3. In-Memory Real Farming Backend State
     ========================================================= */
  let stateSeq = 0;
  let activeSocket = null;
  let focusedAgentId = null;
  let uptimeSeconds = 754;
  let currentTokPerMin = 14000;
  let currentCpu = 5;
  let currentMem = 21;
  let interactive = false;
  let started = false;
  let doneCount = 0;
  let timers = [];
  let spinTick = 0;

  // Map<agentId, { wire, lines, ansiBuffer, runtimeEpoch, outputSeq, stateRevision, cols, rows, running, spinLabel }>
  const agents = new Map();

  function makeCapabilities(supportsSwitch) {
    return {
      supportedRuntimes: supportsSwitch ? ['terminal', 'acp'] : ['terminal'],
      runtimeSwitch: supportsSwitch,
      contextWindow: supportsSwitch,
      terminalProfile: true,
      terminalReadingAnchor: true,
      terminalComposerInput: 'bracketed-paste',
      slashCommandDiscovery: supportsSwitch,
      goals: false,
      goalSubmission: null,
      terminalSessionFork: false,
      sessionFork: false,
      chatRuntime: supportsSwitch ? 'acp' : '',
      supportsChat: supportsSwitch,
      supportsSteer: supportsSwitch,
    };
  }

  function createMainAgentRecord() {
    const now = Date.now();
    const banner = [
      `${SGR.box}┌──────────────────────────────────────────────────────────┐${SGR.reset}`,
      `${SGR.box}│${SGR.reset} ${SGR.bright}>_ OpenAI Codex${SGR.reset}                                          ${SGR.box}│${SGR.reset}`,
      `${SGR.box}│${SGR.reset} ${SGR.dim}model:${SGR.reset}     gpt-5.4 high                                  ${SGR.box}│${SGR.reset}`,
      `${SGR.box}│${SGR.reset} ${SGR.dim}directory:${SGR.reset} ~/Projects/northstar                          ${SGR.box}│${SGR.reset}`,
      `${SGR.box}└──────────────────────────────────────────────────────────┘${SGR.reset}`,
      '',
    ];
    return {
      id: 'main-0',
      wire: {
        id: 'main-0',
        command: 'codex',
        cwd: '~/Projects/northstar',
        projectWorkspace: '~/Projects/northstar',
        customTitle: 'Main Agent',
        output: 'ready · press [0]',
        previewText: 'ready · press [0]',
        previewCols: 44,
        previewRows: 4,
        previewSnapshot: buildPreviewSnapshot([`${SGR.dim}ready · press [0]${SGR.reset}`], 44, 4),
        status: 'running',
        isMain: true,
        activityLevel: 'warm',
        lastActivity: now,
        attentionScore: 10,
        isZombie: false,
        unread: false,
        providerCapabilities: makeCapabilities(false),
        runtimeBinding: { kind: 'terminal' },
        runtimeObservation: {
          kind: 'codex',
          phase: 'idle',
          confidence: 'authoritative',
          source: 'terminal-observer',
          observerVersion: 'crt-demo-1',
          observedAt: now,
        },
      },
      lines: banner.slice(),
      ansiBuffer: banner.join('\r\n') + '\r\n',
      runtimeEpoch: 'epoch-main-1',
      outputSeq: 1,
      stateRevision: 1,
      cols: 108,
      rows: 26,
      running: false,
      spinLabel: '',
    };
  }

  function createWorkerRecord(spec) {
    const now = Date.now();
    return {
      id: spec.id,
      spec,
      wire: {
        id: spec.id,
        command: spec.command,
        providerSessionId: `demo-session-${spec.id}`,
        providerSessionProvider: spec.provider,
        providerSessionTemporary: false,
        cwd: spec.workspace,
        projectWorkspace: spec.workspace,
        customTitle: spec.title,
        output: '',
        previewText: '',
        previewCols: 46,
        previewRows: 16,
        previewSnapshot: buildPreviewSnapshot([`${SGR.amber}⠋ starting ${spec.command}…${SGR.reset}`], 46, 16),
        status: 'running',
        isMain: false,
        activityLevel: 'hot',
        lastActivity: now,
        attentionScore: 60,
        isZombie: false,
        unread: false,
        providerCapabilities: makeCapabilities(true),
        runtimeBinding: { kind: 'terminal' },
        runtimeObservation: {
          kind: spec.provider === 'claude' ? 'claude' : 'codex',
          phase: 'working',
          confidence: 'authoritative',
          source: 'terminal-observer',
          observerVersion: 'crt-demo-1',
          observedAt: now,
        },
      },
      lines: [],
      ansiBuffer: '',
      runtimeEpoch: `epoch-${spec.id}-1`,
      outputSeq: 1,
      stateRevision: 1,
      cols: 108,
      rows: 26,
      running: true,
      spinLabel: `Scanning ${spec.mod}…`,
    };
  }

  function wsSend(payload) {
    if (!activeSocket || activeSocket.readyState !== 1) return;
    const event = new MessageEvent('message', { data: JSON.stringify(payload) });
    if (typeof activeSocket.onmessage === 'function') activeSocket.onmessage(event);
    activeSocket.dispatchEvent(event);
  }

  function cloneWire(rec) {
    return JSON.parse(JSON.stringify(rec.wire));
  }

  function sendFullState() {
    stateSeq += 1;
    const list = Array.from(agents.values()).map(cloneWire);
    wsSend({
      type: 'state',
      generation: GENERATION,
      sequence: stateSeq,
      snapshot: {
        complete: true,
        id: `snap-${stateSeq}`,
        offset: 0,
        total: list.length,
      },
      state: {
        agents: list,
        agentInventoryRunning: list.length,
        agentInventoryScope: 'all',
        agentInventoryTotal: list.length,
        mainAgentId: 'main-0',
        projectWorkspaces: ['~/Projects/northstar'],
        taskHistory: [],
      },
    });
  }

  function sendStateDelta(upserts, removedAgentIds = []) {
    stateSeq += 1;
    const list = Array.from(agents.values());
    wsSend({
      type: 'state-delta',
      generation: GENERATION,
      sequence: stateSeq,
      upserts: upserts.map(cloneWire),
      removedAgentIds,
      agentInventoryRunning: list.length,
      agentInventoryScope: 'all',
      agentInventoryTotal: list.length,
      mainAgentId: 'main-0',
    });
  }

  function pushSystemStats() {
    wsSend({
      type: 'system-stats',
      stats: {
        cpu: currentCpu,
        memory: { percentage: currentMem },
        ip: 'demo.lan',
        timestamp: Date.now(),
        timeZone: 'UTC',
      },
      uptime: uptimeSeconds,
    });
    const tokEl = document.getElementById('tokens-per-minute');
    if (tokEl) {
      tokEl.textContent = currentTokPerMin >= 1_000_000
        ? `${(currentTokPerMin / 1_000_000).toFixed(2)}M`
        : `${Math.round(currentTokPerMin / 1000)}K`;
    }
  }

  function pushPreview(rec) {
    const isMain = rec.wire.isMain;
    const displayLines = rec.running && rec.spinLabel
      ? [...rec.lines, `${SGR.amber}${BRAILLE[spinTick]} ${rec.spinLabel}${SGR.reset}`]
      : rec.lines;
    const maxRows = isMain ? 4 : 15;
    const cols = isMain ? 30 : 46;
    const snapshot = buildPreviewSnapshot(displayLines, cols, maxRows);
    const plain = displayLines.slice(-maxRows).map(stripAnsi).join('\n');
    rec.wire.previewText = plain;
    rec.wire.output = plain;
    rec.wire.previewSnapshot = snapshot;
    rec.wire.previewCols = snapshot.cols;
    rec.wire.previewRows = snapshot.rows;
    wsSend({
      type: 'session-preview',
      preview: {
        agentId: rec.id,
        cols: snapshot.cols,
        rows: snapshot.rows,
        previewText: plain,
        previewSnapshot: snapshot,
      },
    });
  }

  function appendAnsiLine(rec, ansiLine, streamToTerminal = true) {
    rec.lines.push(ansiLine);
    const chunk = `${ansiLine}\r\n`;
    rec.ansiBuffer += chunk;
    rec.outputSeq += 1;
    rec.stateRevision += 1;
    if (streamToTerminal && focusedAgentId === rec.id && rec.wire.runtimeBinding.kind === 'terminal') {
      wsSend({
        type: 'session-output',
        stream: {
          agentId: rec.id,
          kind: 'output',
          runtimeEpoch: rec.runtimeEpoch,
          outputSeq: rec.outputSeq,
          stateRevision: rec.stateRevision,
          cols: rec.cols,
          rows: rec.rows,
          data: chunk,
        },
      });
    }
    pushPreview(rec);
  }

  function streamRawChunk(rec, text) {
    rec.ansiBuffer += text;
    rec.outputSeq += 1;
    rec.stateRevision += 1;
    if (focusedAgentId === rec.id && rec.wire.runtimeBinding.kind === 'terminal') {
      wsSend({
        type: 'session-output',
        stream: {
          agentId: rec.id,
          kind: 'output',
          runtimeEpoch: rec.runtimeEpoch,
          outputSeq: rec.outputSeq,
          stateRevision: rec.stateRevision,
          cols: rec.cols,
          rows: rec.rows,
          data: text,
        },
      });
    }
  }

  /* =========================================================
     4. Real Billing Mock Payload (powers real CrtBilling!)
     ========================================================= */
  function buildMockUsageSummary() {
    const endDate = new Date(2026, 11, 13);
    const points = [];
    let periodTokens = 0;
    let thirtyDayTokens = 0;
    let sevenDayTokens = 0;
    let peakTokens = 0;
    let peakDate = '2026-12-13';
    for (let i = 363; i >= 0; i -= 1) {
      const d = new Date(endDate.getTime() - i * 86_400_000);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const active = i < 168;
      const wave = active ? Math.round(((Math.sin(i * 0.31) + 1.2) * 180_000_000 + ((i * 7919) % 240_000_000)) * (i < 60 ? 1.45 : 0.72)) : 0;
      const totalTokens = i === 0 ? 43_500_000 : wave;
      const codex = Math.round(totalTokens * 0.62);
      const claude = totalTokens - codex;
      periodTokens += totalTokens;
      if (i < 30) thirtyDayTokens += totalTokens;
      if (i < 7) sevenDayTokens += totalTokens;
      if (totalTokens > peakTokens) { peakTokens = totalTokens; peakDate = iso; }
      points.push({
        date: iso,
        totalTokens,
        inputTokens: Math.round(totalTokens * 0.04),
        outputTokens: Math.round(totalTokens * 0.015),
        cacheReadTokens: Math.round(totalTokens * 0.945),
        providers: {
          codex: { totalTokens: codex },
          claude: { totalTokens: claude },
        },
      });
    }
    const livePoints = Array.from({ length: 60 }, (_, idx) => {
      const rate = Math.round(280_000 + Math.sin(idx * 0.22) * 180_000 + (idx > 42 ? 620_000 : 0));
      return { tokensPerMinute: rate, providers: { codex: Math.round(rate * 0.62), claude: Math.round(rate * 0.38) } };
    });
    return {
      sampledAt: Date.now(),
      daily: {
        startDate: points[0].date,
        endDate: points[points.length - 1].date,
        timeZone: 'UTC',
        partial: false,
        syncing: false,
        points,
        summary: {
          todayTokens: points[points.length - 1].totalTokens,
          sevenDayTokens,
          thirtyDayTokens,
          periodTokens,
          peakDate,
          peakTokens,
        },
      },
      providers: [
        { provider: 'codex', providerName: 'Codex', tokenUsage: { available: true, tokensPerMinute: Math.round(currentTokPerMin * 0.62) } },
        { provider: 'claude', providerName: 'Claude Code', tokenUsage: { available: true, tokensPerMinute: Math.round(currentTokPerMin * 0.38) } },
      ],
      timeline: { windowMs: 3_600_000, bucketMs: 60_000, bucketCount: 60, activeBucketCount: 48, totalTokens: 43_500_000, peakTokensPerMinute: 1_460_000, points: livePoints },
      liveTimeline: { windowMs: 3_600_000, bucketMs: 60_000, bucketCount: 60, activeBucketCount: 48, totalTokens: 43_500_000, peakTokensPerMinute: 1_460_000, points: livePoints },
    };
  }

  function buildMockUsageDay(date) {
    const hours = Array.from({ length: 24 }, (_, hour) => {
      const active = hour >= 8 && hour <= 22;
      const totalTokens = active ? Math.round(1_200_000 + Math.sin((hour - 8) * 0.45) * 2_400_000 + 1_600_000) : 0;
      return {
        hour,
        totalTokens,
        inputTokens: Math.round(totalTokens * 0.04),
        outputTokens: Math.round(totalTokens * 0.015),
        cacheReadTokens: Math.round(totalTokens * 0.945),
      };
    });
    const total = hours.reduce((sum, h) => sum + h.totalTokens, 0);
    return {
      date,
      available: true,
      partial: false,
      syncing: false,
      totalTokens: total,
      inputTokens: Math.round(total * 0.04),
      outputTokens: Math.round(total * 0.015),
      cacheReadTokens: Math.round(total * 0.945),
      total: {
        totalTokens: total,
        inputTokens: Math.round(total * 0.04),
        outputTokens: Math.round(total * 0.015),
        cacheReadTokens: Math.round(total * 0.945),
      },
      providers: {
        codex: { totalTokens: Math.round(total * 0.62) },
        claude: { totalTokens: Math.round(total * 0.38) },
      },
      hours,
    };
  }

  /* =========================================================
     5. Mock WebSocket & Fetch (Intercepts /api/* and /ws)
     ========================================================= */
  class MockWebSocket extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      activeSocket = this;
      setTimeout(() => {
        if (activeSocket !== this) return;
        this.readyState = 1;
        const ev = new Event('open');
        if (typeof this.onopen === 'function') this.onopen(ev);
        this.dispatchEvent(ev);
      }, 15);
    }

    send(raw) {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'protocol-hello') {
        wsSend({ type: 'protocol-hello', protocolVersion: PROTOCOL_VERSION, minProtocolVersion: PROTOCOL_VERSION });
        sendFullState();
        pushSystemStats();
        return;
      }
      if (msg.type === 'state-resync') {
        sendFullState();
        return;
      }
      if (msg.type === 'focus-agent') {
        focusedAgentId = msg.agentId || null;
        return;
      }
      if (msg.type === 'resize') {
        const rec = agents.get(msg.agentId);
        if (rec && msg.cols > 0 && msg.rows > 0) {
          rec.cols = Math.floor(msg.cols);
          rec.rows = Math.floor(msg.rows);
        }
        return;
      }
      if (msg.type === 'terminal-checkpoint-request') {
        const rec = agents.get(msg.agentId);
        if (!rec) return;
        wsSend({
          type: 'terminal-checkpoint-result',
          requestId: msg.requestId,
          agentId: rec.id,
          ok: true,
          session: {
            agentId: rec.id,
            status: 'running',
            runtimeEpoch: rec.runtimeEpoch,
            outputSeq: rec.outputSeq,
            stateRevision: rec.stateRevision,
            previewCols: rec.cols,
            previewRows: rec.rows,
            cols: rec.cols,
            rows: rec.rows,
            renderOutput: rec.ansiBuffer,
            renderedScrollback: 0,
            scrollbackAvailable: 0,
          },
        });
        return;
      }
      if (msg.type === 'input') {
        const rec = agents.get(msg.agentId);
        if (rec && msg.input === '\r' && rec.id === 'main-0' && interactive) {
          started = true;
          runFilm();
        }
      }
    }

    close() {
      this.readyState = 3;
      if (activeSocket === this) activeSocket = null;
    }
  }
  MockWebSocket.CONNECTING = 0;
  MockWebSocket.OPEN = 1;
  MockWebSocket.CLOSING = 2;
  MockWebSocket.CLOSED = 3;
  global.WebSocket = MockWebSocket;

  const origFetch = global.fetch.bind(global);
  function jsonResponse(body, status = 200) {
    return Promise.resolve(new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }));
  }

  global.fetch = function mockFetch(input, init) {
    const rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    let url;
    try { url = new URL(rawUrl, global.location.href); } catch { return origFetch(input, init); }
    const idx = url.pathname.indexOf('/api/');
    if (idx < 0) return origFetch(input, init);
    const apiPath = url.pathname.slice(idx + 4); // starts with '/'
    const method = String((init && init.method) || 'GET').toUpperCase();

    if (apiPath === '/themes') {
      return jsonResponse({
        current: 'monochrome-green',
        themes: [{ id: 'monochrome-green', name: 'Monochrome Green', description: 'Phosphor green CRT control room' }],
      });
    }
    if (apiPath.startsWith('/themes/') && apiPath.endsWith('/settings')) {
      return jsonResponse({ settings: { crtSkinEffectsEnabled: false } });
    }
    if (apiPath === '/settings') {
      return jsonResponse({
        settings: {
          crtSkinEffectsEnabled: false,
          crtDynamicHeatEnabled: false,
          crtContentFontSize: 13,
          defaultLaunchAgent: 'codex',
        },
      });
    }
    if (apiPath === '/executables') {
      return jsonResponse({
        agents: [
          { name: 'Codex', command: 'codex', category: 'coding', description: 'OpenAI Codex CLI (gpt-5.4)' },
          { name: 'Claude Code', command: 'claude', category: 'coding', description: 'Anthropic Claude Code CLI (Opus / Sonnet)' },
          { name: 'OpenCode', command: 'opencode', category: 'coding', description: 'OpenCode terminal coding agent' },
          { name: 'bash', command: 'bash', category: 'other', description: 'Interactive POSIX shell' },
        ],
      });
    }
    if (apiPath === '/usage') {
      return jsonResponse({ usage: buildMockUsageSummary() });
    }
    if (apiPath === '/usage/day') {
      const date = url.searchParams.get('date') || '2026-12-13';
      return jsonResponse({ detail: buildMockUsageDay(date) });
    }
    if (apiPath === '/agent-sessions' || apiPath === '/agent-sessions/search') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const sessions = WORKER_SPECS
        .filter(s => !q || s.title.toLowerCase().includes(q) || s.mod.includes(q) || s.workspace.toLowerCase().includes(q))
        .map((s, i) => ({
          provider: s.provider,
          providerName: s.provider === 'claude' ? 'Claude Code' : s.provider === 'opencode' ? 'OpenCode' : 'Codex',
          sessionId: `demo-session-${s.id}`,
          title: s.title,
          workspace: s.workspace,
          cwd: s.workspace,
          model: COPY.chats[s.id]?.model || 'gpt-5.4',
          updatedAt: Date.now() - i * 180_000,
        }));
      return jsonResponse({ sessions });
    }

    // PATCH /agents/:id (handles real Alt+M TTY <-> MSG runtime switching & unread mark!)
    const agentPatchMatch = /^\/agents\/([^/]+)$/.exec(apiPath);
    if (agentPatchMatch && method === 'PATCH') {
      const agentId = decodeURIComponent(agentPatchMatch[1]);
      const rec = agents.get(agentId);
      if (!rec) return jsonResponse({ error: 'Agent not found' }, 404);
      let body = {};
      try { body = JSON.parse((init && init.body) || '{}'); } catch { /* ignore */ }
      if (body.unread === false) {
        rec.wire.unread = false;
        sendStateDelta([rec]);
        return jsonResponse({ ok: true, agent: cloneWire(rec) });
      }
      if (body.agentRuntimeMode === 'chat' || body.agentRuntimeMode === 'terminal') {
        if (body.agentRuntimeMode === 'chat') {
          rec.wire.runtimeBinding = {
            kind: 'acp',
            state: 'idle',
            sessionId: `acp-${agentId}`,
            runtimeEpoch: rec.runtimeEpoch,
            sessionRevision: 1,
            sessionUpdatedAt: new Date().toISOString(),
          };
        } else {
          rec.wire.runtimeBinding = { kind: 'terminal' };
        }
        sendStateDelta([rec]);
        return jsonResponse({ ok: true, restartedAgentId: agentId, agent: cloneWire(rec) });
      }
      return jsonResponse({ ok: true, agent: cloneWire(rec) });
    }

    // GET /agents/:id/acp-transcript (powers REAL CRT structured Chat!)
    const transcriptMatch = /^\/agents\/([^/]+)\/acp-transcript$/.exec(apiPath);
    if (transcriptMatch) {
      const agentId = decodeURIComponent(transcriptMatch[1]);
      const chat = COPY.chats[agentId] || COPY.chats['agent-2'];
      return jsonResponse({
        transcript: {
          updatedAt: `rev-${agentId}-1`,
          state: 'idle',
          stopReason: 'end_turn',
          turns: [{
            id: `turn-${agentId}-1`,
            status: 'completed',
            stopReason: 'end_turn',
            userMessage: chat.user,
            finalMessage: chat.reply,
          }],
        },
      });
    }

    // GET /agents/:id/acp-session (powers REAL CRT structured Chat composer chips & token counter!)
    const acpSessionMatch = /^\/agents\/([^/]+)\/acp-session$/.exec(apiPath);
    if (acpSessionMatch) {
      const agentId = decodeURIComponent(acpSessionMatch[1]);
      const chat = COPY.chats[agentId] || COPY.chats['agent-2'];
      return jsonResponse({
        session: {
          sessionId: `acp-${agentId}`,
          updatedAt: `rev-${agentId}-1`,
          state: 'idle',
          usage: { used: 53400, size: 200000 },
          availableCommands: [{ name: '/compact', description: 'Compact session context' }],
          configOptions: [{
            id: 'model',
            name: 'Model',
            category: 'model',
            currentValue: chat.model,
            options: [{ value: chat.model, name: chat.model }],
          }],
        },
      });
    }

    return jsonResponse({ ok: true });
  };

  /* =========================================================
     6. WebGL2 Fallback Safety (real WebGL2 first; DOM fallback
        only if WebGL2 isn't available in headless/mobile browser)
     ========================================================= */
  function patchTerminalBridgeFallback() {
    const bridge = global.FarmingTerminalBridge;
    if (!bridge || bridge.__crtDemoPatched || typeof bridge.createInstance !== 'function') return;
    bridge.__crtDemoPatched = true;
    const origCreate = bridge.createInstance.bind(bridge);
    bridge.createInstance = async function createWithFallback(options = {}) {
      try {
        const result = await origCreate(options);
        if (result) return result;
      } catch {
        // Fallback to standard xterm renderer when WebGL2 is unavailable
      }
      return origCreate({ ...options, requireWebgl: false });
    };
  }

  // Keep static subtle CRT scanlines without distracting moving scan beam
  function installSubtleGlassStyle() {
    const style = document.createElement('style');
    style.textContent = `
      #farming-crt.no-crt::before {
        content: "";
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 10101;
        background: repeating-linear-gradient(
          to bottom,
          rgba(0, 0, 0, 0) 0px,
          rgba(0, 0, 0, 0) 3px,
          rgba(0, 0, 0, 0.075) 3px,
          rgba(0, 0, 0, 0.075) 4px
        );
      }
      #farming-crt .crt-brand-lockup,
      #farming-crt .crt-brand-lockup::after {
        animation: none !important;
      }
      #farming-crt #main-agent-block:focus,
      #farming-crt .agent-block:focus {
        outline: none !important;
      }
      #farming-crt .agent-output {
        font-size: 11px !important;
        line-height: 1.32 !important;
      }
      #farming-crt .crt-keycap-lit .crt-keycap-top {
        fill: var(--crt-phosphor-bright) !important;
      }
      #farming-crt .crt-keycap-lit .crt-keycap-label {
        fill: #001409 !important;
      }
    `;
    document.head.appendChild(style);
  }

  /* =========================================================
     7. Autoplay Choreography Driving REAL Farming CRT
     ========================================================= */
  function clearTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
  }

  function later(ms, fn) {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  }

  function closeAnyOpenSession() {
    if (document.body.classList.contains('session-open') && typeof global.closeSession === 'function') {
      global.closeSession();
    }
  }

  function openAgentSession(agentId) {
    if (typeof global.openSession === 'function') {
      global.openSession(agentId);
    }
  }

  function populateAllFinalInteractive() {
    closeAnyOpenSession();
    agents.clear();
    const main = createMainAgentRecord();
    main.wire.activityLevel = 'warm';
    main.lines.push(`${SGR.bright}› ${COPY.mainOrder}${SGR.reset}`);
    main.lines.push(`${SGR.dim}• ${COPY.mainPlan1}${SGR.reset}`);
    for (const l of SPAWN_LINES) main.lines.push(l);
    main.ansiBuffer = main.lines.join('\r\n') + '\r\n';
    main.wire.previewSnapshot = buildPreviewSnapshot([
      `${SGR.bright}6/6 complete · 0 failed${SGR.reset}`,
      `${SGR.dim}6 bugs + 6 opts verified${SGR.reset}`,
    ], 30, 4);
    agents.set('main-0', main);

    for (const spec of WORKER_SPECS) {
      const w = createWorkerRecord(spec);
      w.lines = spec.lines.slice();
      w.ansiBuffer = w.lines.join('\r\n') + '\r\n';
      w.running = false;
      w.wire.activityLevel = 'warm';
      w.wire.previewSnapshot = buildPreviewSnapshot(w.lines, 46, 15);
      w.wire.previewText = w.lines.slice(-15).map(stripAnsi).join('\n');
      w.wire.output = w.wire.previewText;
      agents.set(w.id, w);
    }
    currentTokPerMin = 640_000;
    currentCpu = 24;
    currentMem = 39;
    sendFullState();
    pushSystemStats();
  }

  function runFilm() {
    clearTimers();
    interactive = false;
    closeAnyOpenSession();
    if (typeof global.setCrtMainView === 'function') global.setCrtMainView('agents');

    // Reset to real CRT Empty State (only Main Agent [0] running)
    agents.clear();
    const main = createMainAgentRecord();
    agents.set('main-0', main);
    currentTokPerMin = 14_000;
    currentCpu = 5;
    currentMem = 21;
    sendFullState();
    pushSystemStats();

    // Beat 0: Spotlight Main Agent [0]
    later(320, () => {
      const dock = document.getElementById('main-agent-block');
      if (dock) dock.classList.add('crt-nav-selected');
    });

    // Beat 1: Open REAL Main Agent [0] session modal (REAL xterm.js!) & type prompt
    later(780, () => {
      const dock = document.getElementById('main-agent-block');
      if (dock) dock.classList.remove('crt-nav-selected');
      openAgentSession('main-0');

      const order = COPY.mainOrder;
      const stepMs = Math.max(18, Math.floor(1350 / order.length));
      let ci = 0;

      later(180, () => {
        streamRawChunk(main, `${SGR.bright}› ${SGR.reset}`);
      });

      function typeChar() {
        ci += 1;
        streamRawChunk(main, `${SGR.bright}${order[ci - 1]}${SGR.reset}`);
        if (ci < order.length) later(stepMs, typeChar);
        else {
          streamRawChunk(main, '\r\n\r\n');
          main.lines.push(`${SGR.bright}› ${order}${SGR.reset}`);
        }
      }
      later(220, typeChar);

      // Plan + spawn first 2 workers while Main Agent modal is visible
      later(1800, () => {
        main.wire.activityLevel = 'hot';
        appendAnsiLine(main, `${SGR.dim}• ${COPY.mainPlan1}${SGR.reset}`);
      });

      later(2300, () => {
        appendAnsiLine(main, SPAWN_LINES[0]);
        const w1 = createWorkerRecord(WORKER_SPECS[0]);
        agents.set(w1.id, w1);
        currentTokPerMin = 96_000;
        currentCpu = 14;
        currentMem = 25;
        sendFullState();
        pushSystemStats();
      });

      later(2750, () => {
        appendAnsiLine(main, SPAWN_LINES[1]);
        const w2 = createWorkerRecord(WORKER_SPECS[1]);
        agents.set(w2.id, w2);
        currentTokPerMin = 195_000;
        currentCpu = 22;
        currentMem = 29;
        sendFullState();
        pushSystemStats();
      });

      later(3300, () => {
        appendAnsiLine(main, `${SGR.amber}✻ ${COPY.mainPlan2}${SGR.reset}`);
      });
    });

    // Beat 2: Close Main Agent modal -> watch REAL CRT grow 2x2 ([1]..[4]) -> 3x2 ([5],[6]) & scroll!
    later(4550, () => {
      closeAnyOpenSession();
      const dock = document.getElementById('main-agent-block');
      if (dock) { dock.classList.remove('crt-nav-selected'); dock.blur(); }
    });

    const timeline = [
      { idx: 0, spawnAt: 4550, already: true, streamAt: 4650, baseDelay: 255 },
      { idx: 1, spawnAt: 4550, already: true, streamAt: 4800, baseDelay: 325 },
      { idx: 2, spawnAt: 5200, already: false, streamAt: 5350, baseDelay: 280 },
      { idx: 3, spawnAt: 5850, already: false, streamAt: 6000, baseDelay: 245 },
      { idx: 4, spawnAt: 6500, already: false, streamAt: 6650, baseDelay: 255 }, // 5th triggers REAL 2x2 -> 3x2 reflow!
      { idx: 5, spawnAt: 7150, already: false, streamAt: 7300, baseDelay: 295 },
    ];

    let finished = 0;

    timeline.forEach((cfg) => {
      const spec = WORKER_SPECS[cfg.idx];
      if (!cfg.already) {
        later(cfg.spawnAt, () => {
          const w = createWorkerRecord(spec);
          agents.set(w.id, w);
          appendAnsiLine(main, SPAWN_LINES[cfg.idx], false);
          const count = agents.size - 1;
          currentTokPerMin = 195_000 + (count - 2) * 290_000;
          currentCpu = 22 + (count - 2) * 11;
          currentMem = 29 + (count - 2) * 5;
          main.wire.previewSnapshot = buildPreviewSnapshot([
            `${SGR.cyan}farming spawn [${count}] ${spec.mod}${SGR.reset}`,
            `${SGR.dim}${count}/6 workers live…${SGR.reset}`,
          ], 30, 4);
          sendFullState();
          pushSystemStats();
          const dock = document.getElementById('main-agent-block');
          if (dock) dock.classList.remove('crt-nav-selected');
        });
      }

      let offset = cfg.streamAt;
      spec.lines.forEach((line, li) => {
        const plain = stripAnsi(line);
        const fast = plain.startsWith('  └') || plain.startsWith('  ✓') || plain.startsWith('  ⎿') || plain.startsWith('  test ') || line.includes(SGR.del) || line.includes(SGR.add) || plain.startsWith('▝') || plain.startsWith('  ▘');
        const dt = li === 0 ? 0 : (fast ? Math.round(cfg.baseDelay * 0.52) : cfg.baseDelay);
        offset += dt;

        later(offset, () => {
          const rec = agents.get(spec.id);
          if (!rec) return;
          appendAnsiLine(rec, line);
          if (li === 6) rec.spinLabel = `Analyzing ${spec.mod} bugs & perf…`;
          if (li === 13) rec.spinLabel = `Applying patches…`;
          if (li === spec.lines.length - 6) rec.spinLabel = `Running tests & benchmarks…`;
          if (cfg.idx === 2 && li === 14) {
            currentTokPerMin = 1_460_000;
            currentCpu = 68;
            currentMem = 48;
            pushSystemStats();
          }
          if (li === spec.lines.length - 1) {
            rec.running = false;
            rec.wire.activityLevel = 'warm';
            rec.wire.unread = true;
            pushPreview(rec);
            sendStateDelta([rec]);
            later(900, () => {
              if (!agents.has(spec.id)) return;
              rec.wire.unread = false;
              sendStateDelta([rec]);
            });
            finished += 1;
            if (finished === 6) {
              main.wire.activityLevel = 'warm';
              main.wire.previewSnapshot = buildPreviewSnapshot([
                `${SGR.bright}6/6 complete · 0 failed${SGR.reset}`,
                `${SGR.dim}6 bugs + 6 opts verified${SGR.reset}`,
              ], 30, 4);
              currentTokPerMin = 640_000;
              currentCpu = 24;
              currentMem = 39;
              sendStateDelta([main]);
              pushSystemStats();
            }
          }
        });
      });
    });

    // Beat 3: Highlight [2] scheduler with REAL CRT inverted header -> open REAL xterm.js modal!
    later(15500, () => {
      const card2 = document.querySelector('#map-area .agent-block[data-agent-id="agent-2"]');
      if (card2) card2.classList.add('crt-nav-selected');
    });

    later(16150, () => {
      const card2 = document.querySelector('#map-area .agent-block[data-agent-id="agent-2"]');
      if (card2) card2.classList.remove('crt-nav-selected');
      openAgentSession('agent-2');
    });

    // Beat 3b: Trigger REAL Alt+M runtime switch (TTY -> MSG structured Chat via real #crt-runtime-chat!)
    later(18650, () => {
      const chatBtn = document.getElementById('crt-runtime-chat');
      if (chatBtn) chatBtn.click();
    });

    // Beat 4: Close session back to 6-agent Control Room & calm hold, then loop
    later(21200, () => {
      closeAnyOpenSession();
      // Reset agent-2 back to terminal for next clean loop / inspection
      const rec2 = agents.get('agent-2');
      if (rec2) {
        rec2.wire.runtimeBinding = { kind: 'terminal' };
        sendStateDelta([rec2]);
      }
      doneCount += 1;
      later(2100, () => {
        if (!interactive) runFilm();
      });
    });
  }

  /* =========================================================
     8. Spinners, Clock Tick, User Takeover, & Control Hooks
     ========================================================= */
  setInterval(() => {
    spinTick = (spinTick + 1) % BRAILLE.length;
    if (document.body && !document.body.classList.contains('session-open')) {
      for (const rec of agents.values()) {
        if (!rec.wire.isMain && rec.running) pushPreview(rec);
      }
    }
  }, 150);

  setInterval(() => {
    uptimeSeconds += 1;
    pushSystemStats();
  }, 1000);

  function enterInteractive(e) {
    if (!e || e.isTrusted !== true) return;
    if (!interactive) {
      interactive = true;
      clearTimers();
      if (agents.size < 7) populateAllFinalInteractive();
    }
  }

  document.addEventListener('pointerdown', enterInteractive, true);
  document.addEventListener('keydown', enterInteractive, true);

  function startIfNeeded() {
    if (started) return;
    started = true;
    runFilm();
  }

  global.addEventListener('message', (event) => {
    if (!event.data || typeof event.data !== 'object') return;
    if (event.data.type === 'farming-demo-visible') {
      if (autoplay) startIfNeeded();
    } else if (event.data.type === 'farming-demo-action' && event.data.action === 'replay') {
      started = true;
      runFilm();
    }
  });

  global.addEventListener('DOMContentLoaded', () => {
    patchTerminalBridgeFallback();
    installSubtleGlassStyle();
    // Wait briefly for app.js WebSocket connect & initial handshake
    if (autoplay && !waitVisible) {
      setTimeout(startIfNeeded, 80);
    }
  });

  global.__crtDemo = {
    start() { started = true; runFilm(); },
    replay() { started = true; runFilm(); },
    getState() {
      const open = document.body.classList.contains('session-open');
      const rec = focusedAgentId ? agents.get(focusedAgentId) : null;
      const view = open ? (focusedAgentId === 'main-0' ? 'main-agent' : 'worker') : 'dashboard';
      return {
        view,
        spawned: Math.max(0, agents.size - 1),
        workerMode: rec?.wire.runtimeBinding.kind === 'acp' ? 'chat' : 'tty',
        doneCount,
        interactive,
      };
    },
  };
})(window);
