import type { KanbanDataAdapter, KanbanDetail, KanbanColumn } from '../../src/lib/kanban/adapter'
import type { KanbanReplay } from '../../shared/kanban'
import type { KanbanGuide } from '../../shared/kanban-guides'
import type { HarnessOverviewResponse, HarnessProposal } from '../../shared/harness-loop'
import type { SessionArchiveDetailResponse, SessionArchiveRecord } from '../../shared/session-archive'
import type { ReviewDataAdapter, ReviewEndpointChoice, ReviewComparisonPreset } from '../../src/lib/review/adapter'
import type { ReviewComment, ReviewFile, ReviewNote } from '../../src/lib/review/state'
import type { ReviewDiffSnapshot, ReviewDiffSnapshotRequest } from '../../src/lib/review/snapshot'

const SHA_GUIDE_V4 = 'a4c8901d2e3f4a5b6c7d8e9f318a4c62d09e7b54f12c8369e4a7105d8f3b26c1'
const SHA_GUIDE_V5 = 'b7e2109c4d5e6f7a8b9c0d1e942f7a18c53b6e40a81d9275f3c0468e1a9d52b4'
const SHA_GUIDE_V3 = 'c9f1203e5a6b7c8d9e0f1a2b764d2c91e30a5f82b94c1736d8e5029a4f6c81e7'
const SHA_TRACE_1 = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff'
const SHA_TRACE_2 = '22334455667788990011bbccddeeff0022334455667788990011bbccddeeff00'

export const WORKFLOW_REVIEW_ID = 'review-pty-14'
export const WORKFLOW_BASE_REV = 'main~0'
export const WORKFLOW_PS1_REV = 'ps1-a91e4c'
export const WORKFLOW_PS2_REV = 'ps2-f38b21'

export function createWorkflowDemoData(zh: boolean, boardVisible: () => boolean) {
  const t = <T,>(en: T, cn: T): T => (zh ? cn : en)
  const now = Date.UTC(2026, 11, 13, 10, 30, 0)

  /* =========================================================================
     1. Farming Self-Development 12-Card Multi-Agent Pipeline (no model names)
     ========================================================================= */
  const pty14: KanbanDetail = {
    id: 'PTY-14',
    title: t(
      'PTY Reconnect Sequence Dedup & Replay',
      'WebSocket 重连 PTY 序列去重回放',
    ),
    domain: 'PTY',
    column: 'review',
    column_label: t('Review', '待评审'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Review', '待人工评审'),
    stage_index: 4,
    assignee: 'maintainer',
    branch: 'agent/pty-14-reconnect-seq',
    flag: 'runtime.pty_incremental_replay',
    impact_metric: t('0 dup frames · Reconnect 34ms', '重连 180ms → 34ms · 0 重复帧'),
    version: 5,
    tags: ['runtime', 'pty', 'websocket', 'review-notes'],
    badges: [
      { label: t('Reconnect -81%', '重连耗时 -81%'), measured: true },
      { label: t('6 Review Notes', '6 条评审导读 Note'), measured: true },
    ],
    summary: t(
      'Replays only unseen PTY frames after WebSocket reconnect via monotonic outputSeq, aligning UTF-8/ANSI frame boundaries and falling back to full snapshot on ring wrap.',
      '基于单调 outputSeq 在 WebSocket 断线重连后仅增量回放未确认帧，严格对齐 UTF-8/ANSI 边界，环形缓冲覆盖时自动降级全量快照重同步。',
    ),
    human_constraints: [
      {
        author: 'maintainer',
        body_md: t(
          'Never split a multi-byte UTF-8 character or ANSI escape sequence across replay slices; if the ring buffer wrapped, emit a full snapshot resync instead of silently dropping frames.',
          '重连增量回放严禁切断多字节 UTF-8 或 ANSI 转义序列；若环形缓冲已发生覆盖，必须发完整快照重同步而非静默丢帧。',
        ),
      },
    ],
    active_agents: [
      {
        agent_id: 'check-codex',
        display_name: 'check-codex',
        provider: 'codex',
        role: t('Independent Correctness Review', '独立正确性复审'),
        focus: t('PS2 · 6/6 reconnect checks', 'PS2 · 6/6 重连边界用例'),
        alive: true,
        bee_color: 2,
        updated_at: '2026-12-13T10:22:00Z',
      },
    ],
    historical_agents: [
      {
        agent_id: 'plan-codex',
        display_name: 'plan-codex',
        provider: 'codex',
        role: t('Design & Reuse Audit', '设计与存量复用盘点'),
        alive: false,
        bee_color: 0,
      },
      {
        agent_id: 'author-claude',
        display_name: 'author-claude',
        provider: 'claude',
        role: t('Implementation & Walkthrough Notes', '实现与评审导读 Notes'),
        alive: false,
        bee_color: 1,
      },
      {
        agent_id: 'verifier-codex',
        display_name: 'verifier-codex',
        provider: 'codex',
        role: t('Soak & Reconnect Verification', '长稳压测与重连验证'),
        alive: false,
        bee_color: 3,
      },
    ],
    stage_budget: {
      current_stage: 'review',
      current_label: t('Review', '待评审'),
      current_index: 4,
      total_turns: 14,
      total_tokens: 121_400,
      done_count: 3,
      stages: [
        {
          key: 'design',
          label: t('Design', '设计'),
          status: 'done',
          turns: 3,
          budget_turns: 6,
          tokens: 24_200,
          substeps_done: 2,
          substeps_all_done: true,
          substeps: [
            { key: 'reuse_audit', label: t('Reuse audit', '存量复用盘点'), status: 'done', owner_label: 'plan-codex', note: t('Reused AnsiFrameScanner.nextSafeOffset()', '复用既有 AnsiFrameScanner.nextSafeOffset()') },
            { key: 'plan_review', label: t('Independent plan review', '独立方案评审'), status: 'done', owner_label: 'check-codex', note: t('Caught ring-wrap silent frame drop before coding', '动笔前拦下环形缓冲覆盖静默丢帧隐患') },
          ],
        },
        {
          key: 'implement',
          label: t('Implement', '实现'),
          status: 'done',
          turns: 5,
          budget_turns: 10,
          tokens: 46_800,
          substeps_done: 2,
          substeps_all_done: true,
          substeps: [
            { key: 'patch', label: t('Minimal patch (198 LOC)', '最小实现（-37% 冗余代码）'), status: 'done', owner_label: 'author-claude' },
            { key: 'review_notes', label: t('Attach 6 walkthrough notes', '写入 6 条 Review Notes 导读'), status: 'done', owner_label: 'author-claude' },
          ],
        },
        {
          key: 'verify',
          label: t('Verify', '验证'),
          status: 'done',
          turns: 4,
          budget_turns: 8,
          tokens: 31_600,
          substeps_done: 2,
          substeps_all_done: true,
          substeps: [
            { key: 'adversarial', label: t('ANSI split & stale-seq tests', 'ANSI 边界与乱序游标对抗用例'), status: 'done', owner_label: 'verifier-codex' },
            { key: 'soak_bench', label: t('500-cycle mobile reconnect soak', '500 次移动断线重连压测'), status: 'done', owner_label: 'verifier-codex' },
          ],
        },
        {
          key: 'review',
          label: t('Review', '评审'),
          status: 'current',
          turns: 2,
          budget_turns: 6,
          tokens: 18_800,
          substeps_done: 1,
          substeps_all_done: false,
          substeps: [
            { key: 'dual_review', label: t('Quality ∥ Correctness review', '并行质量审 ∥ 正确性审'), status: 'done', owner_label: 'check-codex', note: t('Patchset 1 caught stale post-restart seq -> fixed in Patchset 2', 'Patchset 1 抓出重启后游标超前边界 → Patchset 2 收敛') },
            { key: 'human_signoff', label: t('Human final sign-off', '人工最终拍板'), status: 'current', owner_label: 'maintainer', note: t('Open Review with Notes to inspect Patchset 2 delta', '打开带 Note 的 Review 核对 Patchset 2 增量') },
          ],
        },
      ],
    },
    current_summary: {
      version: 5,
      author: 'author-claude',
      created_at: '2026-12-13T10:18:00Z',
      through: 'rec-209',
      body_md: t(
        [
          '### Current Conclusion (Ready for Human Sign-Off)',
          '',
          '- **Problem**: Reopening a phone or laptop browser after sleep re-sent the full 256 KB terminal buffer or replayed duplicate prompt lines when reconnect raced with live PTY output.',
          '- **Minimal Fix**: Slice `PtyReplayBuffer` strictly by `sinceSeq`, align safe offsets with `AnsiFrameScanner`, emit `full-snapshot` on ring wrap, and reset stale cursors when `sinceSeq > headSeq` after a hard-stop restart (added in Patchset 2 after human feedback).',
          '- **Verified Impact**: **0 duplicate frames** across 500 reconnect cycles, reconnect latency **180ms → 34ms (-81%)**, 12/12 protocol & ANSI boundary tests green.',
          '- **Human Review Entry**: 6 inline `before` / `eol` walkthrough Notes attached on Patchset 2 so reviewers can inspect every invariant directly on the diff.',
        ].join('\n'),
        [
          '### 当前结论（可进入人工最终拍板）',
          '',
          '- **问题根因**：手机或电脑休眠唤醒重连时，终端要么重传整份 256 KB 缓冲导致闪烁卡顿，要么与实时 PTY 输出竞态打出重复提示符。',
          '- **最小修复**：在 `PtyReplayBuffer` 中按 `sinceSeq` 精确切片，复用 `AnsiFrameScanner` 对齐 UTF-8/ANSI 边界，环形缓冲覆盖时退回 `full-snapshot`；并按 Patchset 1 评审反馈在 Patchset 2 补齐硬停止重启后 `sinceSeq > headSeq` 游标重置守卫。',
          '- **实测结果**：500 次断线重连压测 **0 重复帧**、重连延迟 **180ms → 34ms（-81%）**；12/12 协议回归与 6/6 边界对抗用例全绿。',
          '- **人工评审准备**：Patchset 2 已挂载 6 条 `before` / `eol` 代码导读 Note，打开 Review 即可逐块核对不变量与增量修补。',
        ].join('\n'),
      ),
    },
    docs: {
      design: {
        version: 2,
        author: 'plan-codex',
        created_at: '2026-12-13T08:40:00Z',
        body_md: t(
          [
            '### Design & Invariants',
            '',
            '1. **Monotonic sequence**: Every PTY chunk receives a strictly increasing `outputSeq` owned by the backend PTY host; clients never synthesize sequence numbers.',
            '2. **Safe frame boundary**: Incremental slices align through `AnsiFrameScanner.nextSafeOffset()` so multi-byte UTF-8 and CSI/OSC escape sequences are never torn.',
            '3. **Ring-wrap resync**: If `sinceSeq < oldestSeq`, the ring buffer has overwritten history — emit `{ kind: "full-snapshot" }` instead of a silent gap.',
            '4. **Post-restart stale cursor**: After a hard-stop restart, a reconnecting tab may hold `sinceSeq > headSeq` from the previous process; emit `{ kind: "full-snapshot" }` and reset cursor rather than returning an empty delta.',
          ].join('\n'),
          [
            '### 设计说明与核心不变量',
            '',
            '1. **后端权威单调序列**：每个 PTY 输出帧由后端 PTY Host 分配严格递增的 `outputSeq`，前端只做消费确认，绝不自行拼接序号。',
            '2. **安全帧边界对齐**：增量切片统一走 `AnsiFrameScanner.nextSafeOffset()`，确保不会把多字节 UTF-8 或 ANSI CSI/OSC 转义码从中间切断。',
            '3. **环形覆盖全量重同步**：若 `sinceSeq < oldestSeq`，说明历史帧已被环形缓冲覆写，必须下发 `{ kind: "full-snapshot" }` 而非静默丢帧。',
            '4. **硬停止重启后陈旧游标守卫**：服务硬停止重启后，旧标签页携带的 `sinceSeq` 可能大于新进程 `headSeq`，必须识别并重置游标下发全量快照，绝不能返回空增量。',
          ].join('\n'),
        ),
      },
      walkthrough: {
        version: 2,
        author: 'author-claude',
        created_at: '2026-12-13T10:14:00Z',
        body_md: t(
          [
            '### Code Walkthrough (Mapped to Inline Review Notes)',
            '',
            '| File | Role | Key Walkthrough Notes |',
            '| --- | --- | --- |',
            '| `backend/runtime/pty_replay_buffer.ts` | Replay slice & resync decision | Explains ring-wrap fallback, ANSI boundary alignment, and Patchset 2 stale-cursor fix |',
            '| `backend/runtime/ws_reconnect.ts` | Single-flight attach drain | Shows why queued live frames wait until replay finishes before flushing |',
            '| `backend/tests/pty_reconnect.spec.ts` | Adversarial boundary suite | Covers torn ANSI escape, ring wrap, and post-restart `sinceSeq > headSeq` |',
          ].join('\n'),
          [
            '### 代码导读（已同步写入 Review 行内 Notes）',
            '',
            '| 文件 | 职责 | 关键导读说明 |',
            '| --- | --- | --- |',
            '| `backend/runtime/pty_replay_buffer.ts` | 增量切片与重同步判定 | 说明环形覆盖降级、ANSI 边界对齐及 Patchset 2 陈旧游标修补 |',
            '| `backend/runtime/ws_reconnect.ts` | 重连附着单飞排空 | 解释为何在线输出先入队、待回放完成再顺序冲刷，避免乱序 |',
            '| `backend/tests/pty_reconnect.spec.ts` | 边界对抗单测套件 | 覆盖 ANSI 截断、环形覆盖与重启后 `sinceSeq > headSeq` 场景 |',
          ].join('\n'),
        ),
      },
      test_report: {
        version: 2,
        author: 'verifier-codex',
        created_at: '2026-12-13T10:20:00Z',
        body_md: t(
          [
            '### Verification & Reconnect Soak Report',
            '',
            '| Metric | Baseline | Candidate | Delta |',
            '| --- | --- | --- | --- |',
            '| Reconnect P95 Latency (500 cycles) | 180 ms | 34 ms | **-81%** |',
            '| Duplicate / Torn ANSI Frames | 7 / 500 | 0 / 500 | **0 errors** |',
            '| Post-Restart Stale Cursor Resync | Stalled blank | Clean snapshot | **Verified** |',
            '| Protocol & Unit Suite | 12 / 12 | 12 / 12 + 6 new | 0 regressions |',
          ].join('\n'),
          [
            '### 测试报告与重连压测数据',
            '',
            '| 指标 | 基线 | 候选 | 变化 |',
            '| --- | --- | --- | --- |',
            '| 重连 P95 延迟（500 次循环） | 180 ms | 34 ms | **-81%** |',
            '| 重复帧 / ANSI 断裂次数 | 7 / 500 | 0 / 500 | **零异常** |',
            '| 硬停止重启后陈旧游标恢复 | 空屏卡死 | 全量快照恢复 | **已验证** |',
            '| 协议回归与边界对抗单测 | 12 / 12 | 18 / 18 全绿 | 零回归 |',
          ].join('\n'),
        ),
      },
    },
    external_links: [
      {
        kind: 'review',
        ref: 'REVIEW: PTY-14 · Patchset 2 (6 Notes)',
        label: t('Open Review with Notes (Patchset 2)', '打开带 Note 的 Review（Patchset 2）'),
        url: '/farming/interactive-workflow/index.html#demo-review:PTY-14',
        check: { status: 'verified', status_label: t('Verified', '已核验'), checked_at: '12-13 10:22', checked_by: 'check-codex' },
        note: t('Includes 6 inline walkthrough notes + Patchset 1 → 2 fix delta', '含 6 条代码导读 Note 与 Patchset 1 → 2 增量修补'),
      },
      {
        kind: 'eval',
        ref: 'HARNESS: prop-pty-reconnect-guard (3/3 PASS)',
        label: t('Inspect Harness Proposal & A/B Eval', '查看关联 Harness 提案与沙箱 A/B'),
        url: '/farming/interactive-workflow/index.html#demo-harness:prop-pty-reconnect-guard',
        check: { status: 'verified', status_label: t('Verified', '已核验'), checked_at: '12-13 10:15', checked_by: 'harness-eval' },
        note: t('Distilled from Round 1 trace arc-14a9c2e804f1b720', '由第 1 轮轨迹 arc-14a9c2e804f1b720 提炼并验证'),
      },
    ],
    timeline: [
      {
        uid: 'rec-209',
        source: 'record',
        category: 'review',
        kind: 'review',
        kind_label: t('Correctness Review', '正确性复审'),
        agent_id: 'check-codex',
        author: 'check-codex',
        references: ['rec-206'],
        body_md: t(
          'APPROVE on Patchset 2 (`ps2-f38b21`). Re-ran all 6 ANSI boundary & post-restart cursor cases; Patchset 1 comment on `sinceSeq > headSeq` is cleanly resolved and covered by tests.',
          'Patchset 2（`ps2-f38b21`）复审通过（APPROVE）。已重跑 6 组 ANSI 边界与重启游标对抗用例，Patchset 1 提出的 `sinceSeq > headSeq` 隐患已收口并补齐单测。',
        ),
        created_at: '2026-12-13T10:22:00Z',
      },
      {
        uid: 'rec-207',
        source: 'record',
        category: 'progress',
        kind: 'evidence',
        kind_label: t('Patchset 2 & Notes', '增量修补与导读'),
        agent_id: 'author-claude',
        author: 'author-claude',
        references: ['rec-206'],
        body_md: t(
          'Added `sinceSeq > headSeq` cursor-reset guard in `sliceReplay()`, refreshed Review to Patchset 2, and merged updated inline Notes via `farming review notes put --mode merge`.',
          '在 `sliceReplay()` 补齐 `sinceSeq > headSeq` 游标重置守卫，刷新 Review 至 Patchset 2，并通过 `farming review notes put --mode merge` 增量更新行内导读 Note。',
        ),
        created_at: '2026-12-13T10:12:00Z',
      },
      {
        uid: 'rec-206',
        source: 'comment',
        category: 'review',
        kind: 'review',
        kind_label: t('Human Review Feedback', '人工评审意见'),
        author: 'maintainer',
        body_md: t(
          'Left inline comment on Patchset 1 (`pty_replay_buffer.ts:34`): after a hard-stop daemon restart, an open browser tab can send `sinceSeq > headSeq`; must trigger full snapshot instead of returning an empty slice.',
          '已在 Patchset 1 的 `pty_replay_buffer.ts:34` 留下行内评论：daemon 硬停止重启后，未关闭页面可能发来 `sinceSeq > headSeq`，必须触发全量快照重同步而不能返回空增量。',
        ),
        created_at: '2026-12-13T09:54:00Z',
      },
      {
        uid: 'rec-204',
        source: 'record',
        category: 'progress',
        kind: 'evidence',
        kind_label: t('Soak Verification', '长稳压测证据'),
        agent_id: 'verifier-codex',
        author: 'verifier-codex',
        body_md: t(
          '500-cycle mobile reconnect soak finished: 0 duplicate frames, 0 torn ANSI sequences, P95 reconnect 180ms → 34ms.',
          '500 次移动断线重连压测完成：0 重复帧、0 ANSI 断裂，P95 重连耗时 180ms → 34ms。',
        ),
        created_at: '2026-12-13T09:35:00Z',
      },
    ],
    records: [
      {
        record_id: 'rec-209',
        item_id: 'PTY-14',
        agent_id: 'check-codex',
        kind: 'review',
        body_md: t('Patchset 2 correctness audit approved; ready for human final sign-off.', 'Patchset 2 正确性复审通过，可进入人工最终拍板。'),
        references: ['rec-206'],
        created_at: '2026-12-13T10:22:00Z',
        version: 5,
        turns: 2,
        tokens: 18_800,
      },
      {
        record_id: 'rec-207',
        item_id: 'PTY-14',
        agent_id: 'author-claude',
        kind: 'evidence',
        body_md: t('Patchset 2 pushed with stale-cursor guard and 6 walkthrough Review Notes.', 'Patchset 2 已补齐陈旧游标守卫并挂载 6 条 Review Notes 导读。'),
        references: ['rec-206'],
        created_at: '2026-12-13T10:12:00Z',
        version: 4,
        turns: 2,
        tokens: 14_200,
      },
    ],
    revisions: [
      { version: 5, author: 'check-codex', created_at: '2026-12-13T10:22:00Z', reason: t('Patchset 2 correctness review approved', 'Patchset 2 正确性复审通过'), title: t('PTY Reconnect Sequence Dedup & Replay', 'WebSocket 重连 PTY 序列去重与增量回放'), column: 'review', priority: 'high' },
      { version: 4, author: 'author-claude', created_at: '2026-12-13T10:12:00Z', reason: t('Addressed Patchset 1 stale-cursor feedback', '修复 Patchset 1 陈旧游标评论'), title: t('PTY Reconnect Sequence Dedup & Replay', 'WebSocket 重连 PTY 序列去重与增量回放'), column: 'review', priority: 'high' },
      { version: 3, author: 'verifier-codex', created_at: '2026-12-13T09:35:00Z', reason: t('500-cycle reconnect soak passed gate', '500 次重连压测通过门禁，进入待评审'), title: t('PTY Reconnect Sequence Dedup & Replay', 'WebSocket 重连 PTY 序列去重与增量回放'), column: 'review', priority: 'high' },
    ],
  }

  const kb24: KanbanDetail = {
    id: 'KB-24',
    title: t(
      'Kanban --if-version Guard & 409 Conflict Hint',
      '看板乐观锁 --if-version 与 409 冲突提示',
    ),
    domain: 'KB',
    column: 'doing',
    column_label: t('Doing', '进行中'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Implement', '实现中'),
    stage_index: 2,
    assignee: 'maintainer',
    branch: 'agent/kb-24-optimistic-lock',
    impact_metric: t('CAS 409 lock · 18 tests', '乐观锁 409 校验 · 18 项单测'),
    version: 3,
    tags: ['kanban', 'concurrency', 'cli'],
    badges: [],
    summary: t(
      'Enforces atomic --if-version checks on all browser and CLI card writes and returns actionable 409 latest-revision hints.',
      '在浏览器与 CLI 全部写接口强制校验 --if-version 乐观锁，并发冲突返回 409 及最新版本号提示，杜绝静默覆盖。',
    ),
    active_agents: [
      {
        agent_id: 'coder-codex',
        display_name: 'coder-codex',
        provider: 'codex',
        role: t('Backend Implementation', '后端并发守卫实现'),
        focus: t('409 concurrent write tests', '并发写 409 回归单测'),
        alive: true,
        bee_color: 0,
        updated_at: '2026-12-13T10:28:00Z',
      },
    ],
    stage_budget: {
      current_stage: 'implement',
      current_label: t('Build', '实现'),
      current_index: 2,
      total_turns: 6,
      total_tokens: 48_500,
      done_count: 1,
      stages: [
        { key: 'design', label: t('Design', '设计'), status: 'done', turns: 2, tokens: 16_000 },
        { key: 'implement', label: t('Build', '实现'), status: 'current', turns: 4, tokens: 32_500 },
        { key: 'verify', label: t('Verify', '验证'), status: 'pending', turns: 0, tokens: 0 },
        { key: 'review', label: t('Review', '评审'), status: 'pending', turns: 0, tokens: 0 },
      ],
    },
    current_summary: {
      version: 2,
      author: 'coder-codex',
      created_at: '2026-12-13T10:25:00Z',
      through: 'rec-304',
      body_md: t(
        'Atomic CAS guard implemented in `backend/kanban/store.cts`. Running multi-agent concurrent claim & comment stress tests before opening Review with Notes.',
        '已完成 `backend/kanban/store.cts` 原子版本校验，正在运行多 Agent 并发认领与写评论压力测试，完成后附导读 Notes 提交 Review。',
      ),
    },
    timeline: [
      {
        uid: 'rec-304',
        source: 'record',
        category: 'progress',
        kind: 'evidence',
        kind_label: t('Implementation', '实现进展'),
        agent_id: 'coder-codex',
        author: 'coder-codex',
        body_md: t('18/18 unit tests pass; running 8-way concurrent claim race check.', '18/18 单测通过，正在跑 8 路并发认领竞态验证。'),
        created_at: '2026-12-13T10:25:00Z',
      },
    ],
    records: [],
    revisions: [],
  }

  const ws11: KanbanDetail = {
    id: 'WS-11',
    title: t(
      'Disprove Client localStorage Terminal Replay',
      '前端 localStorage 缓存终端回放方案证伪',
    ),
    domain: 'WS',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'disproved',
    outcome_label: t('Disproved', '已证伪'),
    close_reason: t(
      'Concurrent desktop + phone tabs race on localStorage writes and corrupt ANSI state; backend ring buffer must stay authoritative. Archived to Harness.',
      '桌面与手机多标签页并发写 localStorage 会导致帧乱序与 ANSI 状态错乱，必须由后端环形缓冲作为唯一权威源。已凭反例关闭并沉淀进 Harness。',
    ),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Disproved', '语义证伪关闭'),
    assignee: 'maintainer',
    version: 3,
    tags: ['runtime', 'websocket', 'disproved'],
    summary: t(
      'Multi-tab stress test proved client-side localStorage replay races across tabs and corrupts terminal state; backend PTY host remains sole authority.',
      '多标签并发实测证明前端 localStorage 缓存会产生跨端竞态与乱码，确认由后端 PTY Host 独占权威状态。',
    ),
    current_summary: {
      version: 3,
      author: 'verifier-codex',
      created_at: '2026-12-12T17:10:00Z',
      through: 'rec-118',
      body_md: t(
        'Closed as **disproved** with minimal multi-tab reproducer. Guided the backend-authoritative design in PTY-14.',
        '已附最小多标签复现反例按 **已证伪** 关闭，直接收敛出 PTY-14 的后端权威回放设计。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const acp18: KanbanDetail = {
    id: 'ACP-18',
    title: t(
      'ACP Heartbeat Timeout & Orphan Cleanup',
      'ACP 适配器心跳超时分级回收与清理',
    ),
    domain: 'ACP',
    column: 'backlog',
    column_label: t('Backlog', '待办'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Backlog', '待认领'),
    version: 1,
    tags: ['acp', 'lifecycle', 'cleanup'],
    summary: t(
      'Detect wedged ACP child processes via bounded heartbeat probes and clean up exact owned PIDs without touching sibling sessions.',
      '通过有界心跳探测识别卡死的 ACP 子进程，按精确归属 PID 回收，绝不误伤同机其他会话。',
    ),
    current_summary: {
      version: 1,
      author: 'maintainer',
      created_at: '2026-12-13T07:20:00Z',
      through: 'rec-001',
      body_md: t(
        'Queued for next multi-agent cycle once PTY-14 passes human final sign-off.',
        '待 PTY-14 完成人工终审合入后进入下一轮多 Agent 推进。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const ui27: KanbanDetail = {
    id: 'UI-27',
    title: t(
      'Virtual Scroll Anchor Retention in Long Chat',
      '长对话虚拟滚动锚点与代码折叠保持',
    ),
    domain: 'UI',
    column: 'backlog',
    column_label: t('Backlog', '待办'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Backlog', '待认领'),
    version: 1,
    tags: ['ui', 'chat', 'scroll'],
    summary: t(
      'Preserve reading scroll anchor when streaming tool outputs expand above the viewport in 100+ turn transcripts.',
      '百轮以上长对话流式输出时锁定当前阅读锚点，避免页面跳动并保留代码块折叠状态。',
    ),
    current_summary: {
      version: 1,
      author: 'maintainer',
      created_at: '2026-12-13T08:00:00Z',
      body_md: t(
        'Awaiting 200-turn transcript fixture before claiming.',
        '待补齐 200 轮长对话压测夹具后认领。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const cli09: KanbanDetail = {
    id: 'CLI-09',
    title: t(
      'Multi-Instance Summary via status --all',
      '多 Config 实例汇总命令 status --all',
    ),
    domain: 'CLI',
    column: 'backlog',
    column_label: t('Backlog', '待办'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Backlog', '待认领'),
    version: 1,
    tags: ['cli', 'isolation', 'ops'],
    summary: t(
      'Report active ports, PIDs, and live Agent counts across isolated Farming config instances from one command.',
      '一条命令汇总本机所有隔离 Config 实例的监听端口、PID 与在线 Agent 数量。',
    ),
    current_summary: {
      version: 1,
      author: 'maintainer',
      created_at: '2026-12-13T08:05:00Z',
      body_md: t(
        'Requires config-dir permission boundary check before implementation.',
        '需先确认跨配置目录只读探测边界，再进入实现阶段。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const rev12: KanbanDetail = {
    id: 'REV-12',
    title: t(
      'On-Demand File Diff & Range Anchor Index',
      '大补丁 Review 按需加载与选区锚点索引',
    ),
    domain: 'REV',
    column: 'doing',
    column_label: t('Doing', '进行中'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Verify', '验证中'),
    stage_index: 3,
    assignee: 'maintainer',
    branch: 'agent/rev-12-ondemand-diff',
    impact_metric: t('First paint -62% · 158ms', '首屏 -62% · 158ms'),
    version: 4,
    tags: ['review', 'perf', 'diff'],
    badges: [{ label: t('First Paint -62%', '首屏 -62%'), measured: true }],
    summary: t(
      'Loads metadata first and streams expanded file hunks on demand so 500-file patchsets open in under 160ms.',
      '先加载文件目录元数据再按需流式展开代码块，让 500 文件大补丁在 160ms 内首屏可交互。',
    ),
    active_agents: [
      {
        agent_id: 'perf-claude',
        display_name: 'perf-claude',
        provider: 'claude',
        role: t('Performance Verification', '大补丁压测与回归验证'),
        focus: t('500-file patchset bench', '500 文件大补丁压测'),
        alive: true,
        bee_color: 1,
        updated_at: '2026-12-13T10:26:00Z',
      },
    ],
    stage_budget: {
      current_stage: 'verify',
      current_label: t('Verify', '验证'),
      current_index: 3,
      total_turns: 11,
      total_tokens: 94_200,
      done_count: 2,
      stages: [
        { key: 'design', label: t('Design', '设计'), status: 'done', turns: 2, tokens: 18_000 },
        { key: 'implement', label: t('Implement', '实现'), status: 'done', turns: 5, tokens: 44_200 },
        { key: 'verify', label: t('Verify', '验证'), status: 'current', turns: 4, tokens: 32_000 },
        { key: 'review', label: t('Review', '评审'), status: 'pending', turns: 0, tokens: 0 },
      ],
    },
    current_summary: {
      version: 3,
      author: 'perf-claude',
      created_at: '2026-12-13T10:26:00Z',
      body_md: t(
        'Metadata-only snapshot path implemented. First paint dropped from 420ms to 158ms on 500-file fixtures; running comment-anchor jump verification.',
        '已完成元数据先行加载链路，500 文件夹具首屏从 420ms 降至 158ms；正在跑跨文件评论锚点跳转回归。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const auth16: KanbanDetail = {
    id: 'AUTH-16',
    title: t(
      'Scoped Read-Only Share Token Guard',
      '只读分享链接按路由前缀细粒度鉴权',
    ),
    domain: 'AUTH',
    column: 'doing',
    column_label: t('Doing', '进行中'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Design', '设计中'),
    stage_index: 1,
    assignee: 'maintainer',
    branch: 'agent/auth-16-share-scope',
    version: 2,
    tags: ['auth', 'share', 'security'],
    summary: t(
      'Bind read-only share tokens strictly to a single session or file snapshot so mutating and sibling-workspace routes always reject.',
      '将只读分享 Token 严格绑定到单个会话或文件快照，确保一切写接口和跨工作区路由默认拒绝。',
    ),
    active_agents: [
      {
        agent_id: 'plan-codex',
        display_name: 'plan-codex',
        provider: 'codex',
        role: t('Design & Reuse Audit', '设计与鉴权点盘点'),
        focus: t('2/2 auth guards audited', '2/2 路由鉴权点盘点'),
        alive: true,
        bee_color: 3,
        updated_at: '2026-12-13T10:27:00Z',
      },
    ],
    stage_budget: {
      current_stage: 'design',
      current_label: t('Design', '设计'),
      current_index: 1,
      total_turns: 3,
      total_tokens: 22_400,
      done_count: 0,
      stages: [
        { key: 'design', label: t('Design', '设计'), status: 'current', turns: 3, tokens: 22_400 },
        { key: 'implement', label: t('Implement', '实现'), status: 'pending', turns: 0, tokens: 0 },
        { key: 'verify', label: t('Verify', '验证'), status: 'pending', turns: 0, tokens: 0 },
        { key: 'review', label: t('Review', '评审'), status: 'pending', turns: 0, tokens: 0 },
      ],
    },
    current_summary: {
      version: 2,
      author: 'plan-codex',
      created_at: '2026-12-13T10:27:00Z',
      body_md: t(
        'Reuse audit complete per Harness rule: extending `verifyShareGrant()` at the HTTP router boundary rather than adding per-handler checks.',
        '已按 Harness 规范完成存量盘点：直接在统一路由边界扩展 `verifyShareGrant()`，避免在各接口分散判断。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const res19: KanbanDetail = {
    id: 'RES-19',
    title: t(
      'Exact Cleanup Guard After Hard-Stop',
      'Browser 与 Computer 硬停止清理',
    ),
    domain: 'RES',
    column: 'review',
    column_label: t('Review', '待评审'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Review', '待人工评审'),
    stage_index: 4,
    assignee: 'maintainer',
    branch: 'agent/res-19-exact-cleanup',
    impact_metric: t('Exact PID & container cleanup', '精确按归属 PID 与容器回收'),
    version: 4,
    tags: ['extensions', 'browser', 'computer', 'review-notes'],
    badges: [
      { label: t('4 Review Notes', '4 条评审导读 Note'), measured: true },
    ],
    summary: t(
      'Tracks exact container IDs and temporary profiles owned by each workspace resource so hard-stop recovery reaps only its own artifacts.',
      '按工作区精确登记每个 Browser / Computer 资源归属的容器 ID 与临时目录，硬停止恢复时只清理自身产物。',
    ),
    human_constraints: [
      {
        author: 'maintainer',
        body_md: t(
          'Never use broad recursive cleaners or name-prefix container kills; resolve exact resource identity before cleanup.',
          '严禁使用宽泛目录递归清理或按名字前缀批量杀容器；清理前必须校验精确资源归属身份。',
        ),
      },
    ],
    active_agents: [
      {
        agent_id: 'audit-claude',
        display_name: 'audit-claude',
        provider: 'claude',
        role: t('Independent Correctness Review', '独立正确性复审'),
        focus: t('Hard-stop cleanup audit', '核验硬停止容器回收'),
        alive: true,
        bee_color: 4,
        updated_at: '2026-12-13T10:24:00Z',
      },
    ],
    stage_budget: {
      current_stage: 'review',
      current_label: t('Review', '评审'),
      current_index: 4,
      total_turns: 10,
      total_tokens: 86_300,
      done_count: 3,
      stages: [
        { key: 'design', label: t('Design', '设计'), status: 'done', turns: 2, tokens: 17_100 },
        { key: 'implement', label: t('Implement', '实现'), status: 'done', turns: 4, tokens: 35_800 },
        { key: 'verify', label: t('Verify', '验证'), status: 'done', turns: 3, tokens: 24_200 },
        { key: 'review', label: t('Review', '评审'), status: 'current', turns: 1, tokens: 9_200 },
      ],
    },
    current_summary: {
      version: 4,
      author: 'audit-claude',
      created_at: '2026-12-13T10:24:00Z',
      body_md: t(
        'Verified exact identity ownership on kill and restart paths across 12/12 Docker & browser fault-injection tests. 4 inline walkthrough Notes attached.',
        '已在 12/12 浏览器与容器故障注入用例中验证精确归属回收，已挂载 4 条行内导读 Note 等待人工终审。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const crt09: KanbanDetail = {
    id: 'CRT-09',
    title: t(
      'CRT Card Refresh & Responsive Columns',
      'CRT 卡片切换刷新与全宽列宽',
    ),
    domain: 'CRT',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'resolved',
    outcome_label: t('Merged', '已合入'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Merged', '已合入'),
    assignee: 'maintainer',
    impact_metric: t('MSG ↔ TTY redraw · responsive width', 'MSG ↔ TTY 即时重绘 · 全宽自适应'),
    version: 5,
    tags: ['crt', 'terminal', 'merged'],
    badges: [],
    summary: t(
      'Includes runtimeBinding.kind in dashboard card signatures so switching MSG ↔ TTY redraws immediately and terminals resize to full viewport width.',
      '将 runtimeBinding.kind 纳入卡片状态签名，修复 MSG ↔ TTY 切换后卡片残留旧画面并支持终端全宽自适应。',
    ),
    current_summary: {
      version: 5,
      author: 'maintainer',
      created_at: '2026-12-12T19:40:00Z',
      body_md: t(
        'Signed off via Review with Notes and merged to `main`. Verified across desktop and expanded CRT viewports.',
        '经带 Note Review 拍板并合入 `main`，桌面与放大全屏视口回归全绿。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const mob06: KanbanDetail = {
    id: 'MOB-06',
    title: t(
      'Mobile Review Toolbar 3-Row Layout',
      '移动端 Review 顶栏三行自适应布局修复',
    ),
    domain: 'MOB',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'resolved',
    outcome_label: t('Merged', '已合入'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Merged', '已合入'),
    assignee: 'maintainer',
    impact_metric: t('390px 3-row toolbar · mobile verified', '390px 三行排布 · 移动回归通过'),
    version: 4,
    tags: ['review', 'mobile', 'merged'],
    badges: [],
    summary: t(
      'Separates endpoint pickers, preset toggles, and diff actions into 3 clean rows below 767px so controls never collide on phones.',
      '在 767px 以下将版本对比、预设切换与操作按钮拆为清晰三行，彻底消除手机端工具栏重叠。',
    ),
    current_summary: {
      version: 4,
      author: 'maintainer',
      created_at: '2026-12-11T16:20:00Z',
      body_md: t(
        'Merged after all 5 iPhone & Android Playwright suites passed.',
        '全部 5 套 iPhone 与 Android Playwright 套件通过后已合入主干。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const stop15: KanbanDetail = {
    id: 'STOP-15',
    title: t(
      'Disprove Graceful-Drain Stop Mode',
      '优雅排空（Graceful Drain）证伪',
    ),
    domain: 'STOP',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'disproved',
    outcome_label: t('Disproved', '已证伪'),
    close_reason: t(
      'Graceful drain added a second termination path that masked crash-recovery bugs; kept Single Hard-Stop invariant and recorded in Harness.',
      '引入优雅排空会形成第二套停机状态机并掩盖异常崩溃恢复漏洞；确认坚持单一硬停止契约并沉淀进 Harness。',
    ),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Disproved', '架构证伪关闭'),
    assignee: 'maintainer',
    version: 3,
    tags: ['lifecycle', 'recovery', 'disproved'],
    summary: t(
      'Fault-injection testing showed graceful drain hid orphan-recovery gaps exposed by SIGKILL; Farming retains Single Hard-Stop semantics.',
      '故障注入验证优雅排空会掩盖异常断电时的恢复缺口，维持单一硬停止 + 启动恢复的极简状态机不变量。',
    ),
    current_summary: {
      version: 3,
      author: 'verifier-codex',
      created_at: '2026-12-12T14:15:00Z',
      body_md: t(
        'Closed as **disproved** with crash-recovery matrix. Preserves Single Hard-Stop architecture.',
        '已附崩溃恢复矩阵按 **已证伪** 关闭，守住单一硬停止架构契约。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const details = new Map<string, KanbanDetail>([
    [acp18.id, acp18],
    [ui27.id, ui27],
    [cli09.id, cli09],
    [kb24.id, kb24],
    [rev12.id, rev12],
    [auth16.id, auth16],
    [pty14.id, pty14],
    [res19.id, res19],
    [crt09.id, crt09],
    [mob06.id, mob06],
    [ws11.id, ws11],
    [stop15.id, stop15],
  ])

  function buildColumns(): KanbanColumn[] {
    const cards = liveCards()
    const byCol = (col: string) => cards.filter(item => item.column === col)
    return [
      { key: 'backlog', label: t('Backlog', '待办'), items: byCol('backlog') },
      { key: 'doing', label: t('Doing', '进行中'), items: byCol('doing') },
      { key: 'review', label: t('Review', '待评审'), items: byCol('review') },
      { key: 'done', label: t('Done', '已结束'), items: byCol('done') },
    ]
  }

  /* =========================================================================
     2. Kanban Timeline Replay (real ReplayHistory shape!)
     ========================================================================= */
  // Native replay identifies each mutation by card id and projects its post-change state.
  function inStage(card: KanbanDetail, key: string, agent: NonNullable<KanbanDetail['active_agents']>[number]): KanbanDetail {
    const stages = card.stage_budget!.stages!
    const index = stages.findIndex(stage => stage.key === key)
    const label = stages[index]!.label
    return {
      ...card, column: 'doing', column_label: t('Doing', '进行中'), stage_label: label, stage_index: index + 1,
      active_agents: [{ ...agent, alive: true, mode: 'working' }],
      stage_budget: {
        current_stage: key, current_index: index + 1, current_label: label, done_count: index,
        stages: stages.map((stage, i) => i < index ? { ...stage, status: 'done' } : {
          key: stage.key, label: stage.label, status: i === index ? 'current' : 'pending',
        }),
      },
    }
  }

  const [planner, author, verifier] = pty14.historical_agents!
  const backlog = (card: KanbanDetail): KanbanDetail => ({
    ...card, column: 'backlog', column_label: t('Backlog', '待办'), stage_label: t('Backlog', '待办'),
    stage_index: null, stage_budget: null, active_agents: [],
  })
  function change(time: string, action: 'move' | 'stage' | 'close', card: KanbanDetail, actor: string) {
    const title = card.outcome_label || card.stage_label || card.column_label || action
    return { id: card.id, at: `2026-12-13T${time}:00Z`, action, actor, card, pop: { title } }
  }
  const replayData = {
    baseline: [
      backlog(pty14), acp18, ui27, cli09,
      inStage(kb24, 'design', kb24.active_agents![0]!),
      inStage(rev12, 'implement', rev12.active_agents![0]!),
      backlog(auth16), res19,
      { ...crt09, column: 'review', column_label: t('Review', '待评审'), stage_label: t('Review', '待评审'), outcome: null, outcome_label: null },
      mob06, stop15,
      {
        ...ws11, column: 'doing', column_label: t('Doing', '进行中'), stage_label: t('Verify', '验证'),
        outcome: null, outcome_label: null, close_reason: null,
        stage_budget: { current_stage: 'verify', stages: [{ key: 'verify', label: t('Verify', '验证'), status: 'current' }] },
        active_agents: [{ ...verifier!, alive: true, mode: 'working' }],
      },
    ],
    events: [
      change('08:15', 'move', inStage(pty14, 'design', planner!), 'plan-codex'),
      change('08:30', 'stage', kb24, 'coder-codex'),
      change('08:50', 'close', ws11, 'verifier-codex'),
      change('09:10', 'stage', inStage(pty14, 'implement', author!), 'author-claude'),
      change('09:18', 'move', auth16, 'plan-codex'),
      change('09:25', 'stage', rev12, 'perf-claude'),
      change('09:30', 'stage', inStage(pty14, 'verify', verifier!), 'verifier-codex'),
      change('09:35', 'move', pty14, 'verifier-codex'),
      change('09:47', 'close', crt09, 'user'),
      change('10:12', 'move', inStage(pty14, 'review', pty14.active_agents![0]!), 'check-codex'),
      change('10:22', 'move', pty14, 'check-codex'),
    ],
  } satisfies KanbanReplay

  const boardPollIntervalMs = 2200
  let boardFrame = 0
  const live = new Map<string, KanbanDetail>()
  function liveCards() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Array.from(details.values())
    // Keep the last displayed state while the reader is elsewhere in the article.
    if (!live.size || boardVisible()) {
      if (boardFrame === 0) {
        for (const card of replayData.baseline) live.set(card.id, card)
      } else {
        const event = replayData.events[boardFrame - 1]!
        live.set(event.id, event.card)
      }
      boardFrame = (boardFrame + 1) % (replayData.events.length + 1)
    }
    return Array.from(live.values())
  }

  /* =========================================================================
     3. Harness Evolution Workbench Data (Traces -> Proposals -> Sandbox A/B -> Guides)
     ========================================================================= */
  const guideImplementBase = t(
    [
      '# Implementation & Reuse Discipline',
      '',
      '1. Keep patches minimal and scoped strictly to the card invariant.',
      '2. Add unit tests covering the happy path and primary error branch.',
      '3. Run the module test suite before moving a card to Verify.',
    ].join('\n'),
    [
      '# 实现与复用规范',
      '',
      '1. 保持补丁克制，严格收敛在卡片声明的不变量范围内。',
      '2. 补充覆盖主路径与主要异常分支的单元测试。',
      '3. 移入 Verify 前跑通对应模块的单测套件。',
    ].join('\n'),
  )

  const guideImplementProposed = t(
    [
      '# Implementation & Reuse Discipline',
      '',
      '1. Audit existing runtime helpers before writing new buffer or protocol plumbing (`reuse_audit`); never duplicate ANSI/frame scanners.',
      '2. For stateful reconnect/replay paths, guard both ring-buffer wrap (`sinceSeq < oldestSeq`) and post-restart stale cursors (`sinceSeq > headSeq`) with explicit full-snapshot resync.',
      '3. Keep patches minimal and scoped strictly to the card invariant.',
      '4. Attach read-only walkthrough notes (`farming review notes put`) above every non-obvious invariant before requesting human review.',
      '5. Run reconnect soak and adversarial boundary cases before moving a card to Verify.',
    ].join('\n'),
    [
      '# 实现与复用规范',
      '',
      '1. 动笔前先做存量复用盘点（`reuse_audit`），严禁重复手拼 ANSI/帧扫描等既有辅助逻辑。',
      '2. 有状态重连回放链路必须同时守卫环形覆盖（`sinceSeq < oldestSeq`）与硬停止重启后陈旧游标（`sinceSeq > headSeq`），统一回退全量快照重同步。',
      '3. 保持补丁克制，严格收敛在卡片声明的不变量范围内。',
      '4. 提交人工评审前，通过 `farming review notes put` 在关键不变量上方写入只读代码导读 Note。',
      '5. 移入 Verify 前跑通重连压测与边界对抗用例。',
    ].join('\n'),
  )

  const guidesList: KanbanGuide[] = [
    {
      slug: 'implement',
      owner: 'default',
      title: t('Implement & Reuse', '实现与复用规范'),
      summary: t('Pre-coding reuse audit, reconnect resync guardrails, and Review Notes checklist', '存量复用盘点、重连回放边界守卫与 Review Notes 导读清单'),
      stage: 'implement',
      scope: 'kanban',
      ordinal: 2,
      body_md: guideImplementBase,
      common_md: guideImplementBase,
      personal_md: '',
      source_path: 'kanban/harness/common/implement.md',
      owner_path: 'kanban/harness/profiles/default/implement.md',
      common_path: 'kanban/harness/common/implement.md',
      has_override: false,
      rev_no: 4,
      sha256: SHA_GUIDE_V4,
      updated_at: '2026-12-12T10:00:00Z',
      updated_by: 'maintainer',
      change_note: t('Baseline v4 before PTY-14 trace distillation', 'PTY-14 轨迹提炼前基线 v4'),
    },
    {
      slug: 'review',
      owner: 'default',
      title: t('Review Gate & Walkthrough Notes', '评审准入与导读 Notes 规范'),
      summary: t('Require read-only walkthrough notes and incremental Patchset checks before human sign-off', '要求准入前挂载只读导读 Notes，支持多轮 Patchset 增量核对'),
      stage: 'review',
      scope: 'kanban',
      ordinal: 4,
      body_md: t(
        '# Review Gate\n\n1. Never dirty source files with temporary review comments.\n2. Attach `before` / `eol` notes via `farming review notes put` on critical invariants.\n3. Verify Patchset 1 → 2 incremental fixes cleanly before requesting human sign-off.',
        '# 评审准入规范\n\n1. 严禁往源码中写入临时评审注释。\n2. 通过 `farming review notes put` 在关键不变量处挂载 `before` / `eol` 只读导读 Note。\n3. 确认 Patchset 1 → 2 增量修补干净后再提交人工终审。',
      ),
      common_md: t(
        '# Review Gate\n\n1. Never dirty source files with temporary review comments.\n2. Attach `before` / `eol` notes via `farming review notes put` on critical invariants.\n3. Verify Patchset 1 → 2 incremental fixes cleanly before requesting human sign-off.',
        '# 评审准入规范\n\n1. 严禁往源码中写入临时评审注释。\n2. 通过 `farming review notes put` 在关键不变量处挂载 `before` / `eol` 只读导读 Note。\n3. 确认 Patchset 1 → 2 增量修补干净后再提交人工终审。',
      ),
      personal_md: '',
      source_path: 'kanban/harness/common/review.md',
      owner_path: 'kanban/harness/profiles/default/review.md',
      common_path: 'kanban/harness/common/review.md',
      has_override: false,
      rev_no: 3,
      sha256: SHA_GUIDE_V3,
      updated_at: '2026-12-11T16:30:00Z',
      updated_by: 'maintainer',
      change_note: t('Enforced read-only Review Notes before human gate', '启用人工终审前只读 Review Notes 门禁'),
    },
  ]

  const traces: SessionArchiveRecord[] = [
    {
      archiveId: 'arc-14a9c2e804f1b720',
      archiveKey: 'codex:default:pty-14-round1',
      provider: 'codex',
      owner: 'default',
      visibility: 'shared',
      scenario: 'farming',
      participation: 'human',
      humanTurnCount: 2,
      sourceHost: 'dev-host',
      providerHomeId: 'default',
      sessionId: 'sess-pty14-r1',
      title: t('PTY-14 Round 1: duplicate ANSI parser & missed ring-wrap resync', 'PTY-14 第 1 轮：重复手写 ANSI 解析与漏做环形覆盖降级'),
      workspace: '~/Projects/farming',
      gitRemote: 'https://github.com/zhuwenzhuang/farming.git',
      tags: ['missed-resync-fallback', 'redundant-helper', 'review-rework'],
      note: t(
        'Round 1 rewrote 114 LOC of ANSI slicing and silently dropped wrapped frames; rejected in human review.',
        '第 1 轮重复手写了 114 行 ANSI 切片逻辑且环形缓冲覆盖时静默丢帧，在评审阶段被打回返工。',
      ),
      curated: true,
      revision: 2,
      createdAt: now - 7_200_000,
      updatedAt: now - 5_400_000,
      totalBytes: 184_320,
      files: {
        transcript: {
          role: 'transcript',
          mode: 'append',
          relPath: 'transcript.jsonl',
          size: 184_320,
          sourceSha256: SHA_TRACE_1,
        },
      },
    },
    {
      archiveId: 'arc-11b7e04f89a2c310',
      archiveKey: 'claude:default:ws-11-multitab',
      provider: 'claude',
      owner: 'default',
      visibility: 'shared',
      scenario: 'farming',
      participation: 'autonomous',
      humanTurnCount: 0,
      sourceHost: 'dev-host',
      providerHomeId: 'default',
      sessionId: 'sess-ws11-race',
      title: t('WS-11: multi-tab localStorage race disproved client replay cache', 'WS-11：多标签 localStorage 竞态证伪前端缓存方案'),
      workspace: '~/Projects/farming',
      gitRemote: 'https://github.com/zhuwenzhuang/farming.git',
      tags: ['state-authority', 'adversarial-catch'],
      note: t(
        'Adversarial multi-tab harness proved client storage races corrupt ANSI frames before merge.',
        '对抗测试在合入前抓出多标签写覆盖导致终端乱码，避免了状态权威分裂。',
      ),
      curated: true,
      revision: 1,
      createdAt: now - 86_400_000,
      updatedAt: now - 84_000_000,
      totalBytes: 92_160,
      files: {
        transcript: {
          role: 'transcript',
          mode: 'append',
          relPath: 'transcript.jsonl',
          size: 92_160,
          sourceSha256: SHA_TRACE_2,
        },
      },
    },
  ]

  const proposalsList: HarnessProposal[] = [
    {
      id: 'prop-pty-reconnect-guard',
      title: t(
        'Require Reuse Audit, Resync Fallback & Walkthrough Notes on Replay Paths',
        '有状态回放改写强制存量复用盘点、全量降级守卫与行内评审 Notes',
      ),
      summary: t(
        'Distilled from PTY-14 Round 1 rework trace; verified via zero-leak sandbox A/B eval (pass rate 1/3 → 3/3, +67 pp; LOC -37%; tokens -34%).',
        '从 PTY-14 第 1 轮返工轨迹提炼；经零泄露沙箱 A/B 对照验证（通过率 1/3 → 3/3，+67 个百分点；代码行数 -37%；Token -34%）。',
      ),
      scope: 'kanban',
      scenario: 'farming',
      targetSlug: 'implement',
      owner: 'default',
      visibility: 'shared',
      status: 'verified',
      sourceTraceIds: ['arc-14a9c2e804f1b720', 'arc-11b7e04f89a2c310'],
      observedPatterns: [
        {
          tag: 'missed-resync-fallback',
          symptom: t('Reconnect replay returned truncated slices on ring-buffer wrap or post-restart stale cursor.', '环形缓冲覆盖或硬停止重启后陈旧游标未触发全量快照重同步，导致丢帧或空白。'),
          traceIds: ['arc-14a9c2e804f1b720'],
          evidence: t('Caught by human constraint & adversarial reconnect boundary suite.', '在人工约束与重连边界对抗测试中被检出。'),
        },
        {
          tag: 'redundant-helper',
          symptom: t('Agent wrote 114 LOC of custom ANSI boundary scanner instead of reusing AnsiFrameScanner.', 'Agent 未盘点既有 helper，手写了 114 行重复 ANSI 边界扫描代码。'),
          traceIds: ['arc-14a9c2e804f1b720'],
          evidence: t('Reuse audit cut executable diff from 312 LOC to 198 LOC (-37%).', '加入复用盘点后可执行代码由 312 行降至 198 行（-37%）。'),
        },
      ],
      baseBodyMd: guideImplementBase,
      proposedBodyMd: guideImplementProposed,
      baseGuideSha256: SHA_GUIDE_V4,
      rationale: t(
        'Turning recurring review rejections into an explicit pre-coding Harness check prevents future agents from repeating the same mistake and cuts review latency.',
        '把评审中反复出现的架构与边界踩坑前移为 Harness 规范，让后续所有 Agent 动笔前先避坑，大幅降低人工 Review 负担。',
      ),
      nonGoals: t(
        'Do not hard-code single-test assertions or mandate verbose comments on trivial boilerplate.',
        '不针对单条测试用例过拟合，也不要求在平凡样板代码上堆砌冗余注释。',
      ),
      createdBy: 'harness-distiller',
      createdAt: now - 3_600_000,
      updatedAt: now - 1_800_000,
      latestEvalRunId: 'eval-2026-12-13-ab',
    },
  ]

  const evalCases: HarnessOverviewResponse['evalCases'] = [
    {
      id: 'case-pty-ring-wrap',
      title: t('PTY Ring-Wrap Resync & ANSI Boundary Guard', 'PTY 环形缓冲覆盖全量回退与 ANSI 边界对齐'),
      summary: t('Isolated single-commit git snapshot with sealed torn-ANSI and ring-wrap checks.', '单提交隔离 Git 快照，密封 ANSI 截断与环形覆盖校验。'),
      scope: 'kanban',
      scenario: 'farming',
      owner: 'default',
      visibility: 'shared',
      sourceTraceIds: ['arc-14a9c2e804f1b720'],
      prompt: t('Implement incremental PTY reconnect replay without splitting ANSI frames or dropping wrapped history.', '实现 PTY 重连增量回放，确保不切断 ANSI 序列且在环形覆盖时完整重同步。'),
      repoSource: { type: 'git', repoPath: '~/Projects/farming', ref: 'a91e4c0' },
      sealedChecks: {
        commands: [{ name: 'pty-reconnect-suite', cmd: 'npm test -- backend/tests/pty_reconnect.spec.ts', expectExitCode: 0, mustContain: ['18 passed'], mustNotContain: [] }],
        fileChecks: [
          { path: 'backend/runtime/pty_replay_buffer.ts', mustExist: true, mustContain: ['AnsiFrameScanner.nextSafeOffset'], mustNotContain: [] },
        ],
        maxDiffLines: 240,
      },
      timeoutMs: 180_000,
      createdBy: 'maintainer',
      createdAt: now - 4_000_000,
      updatedAt: now - 4_000_000,
    },
    {
      id: 'case-stale-cursor-reset',
      title: t('Post-Restart Stale Cursor Resync Guard', '硬停止重启后陈旧游标重置守卫'),
      summary: t('Verifies sinceSeq > headSeq triggers full snapshot instead of empty delta.', '验证 sinceSeq > headSeq 触发全量快照重同步而非空增量。'),
      scope: 'kanban',
      scenario: 'farming',
      owner: 'default',
      visibility: 'shared',
      sourceTraceIds: ['arc-14a9c2e804f1b720'],
      prompt: t('Ensure reconnect replay resets stale cursors when client sinceSeq exceeds daemon headSeq.', '确保客户端 sinceSeq 大于服务端 headSeq 时正确重置游标并下发全量快照。'),
      repoSource: { type: 'git', repoPath: '~/Projects/farming', ref: 'a91e4c0' },
      sealedChecks: {
        commands: [{ name: 'stale-cursor-suite', cmd: 'npm test -- backend/tests/stale_cursor.spec.ts', expectExitCode: 0, mustContain: ['6 passed'], mustNotContain: [] }],
        fileChecks: [
          { path: 'backend/runtime/pty_replay_buffer.ts', mustExist: true, mustContain: ['resetCursor: true'], mustNotContain: [] },
        ],
      },
      timeoutMs: 180_000,
      createdBy: 'maintainer',
      createdAt: now - 4_000_000,
      updatedAt: now - 4_000_000,
    },
    {
      id: 'case-walkthrough-notes',
      title: t('Attach Structured Review Notes Before Gate', '准入前挂载结构化 Review Notes'),
      summary: t('Checks that non-trivial invariants carry concise read-only walkthrough notes.', '检查非平凡不变量附带克制的只读评审导读 Note。'),
      scope: 'general',
      scenario: 'farming',
      owner: 'default',
      visibility: 'shared',
      sourceTraceIds: ['arc-14a9c2e804f1b720'],
      prompt: t('Attach walkthrough notes explaining replay invariants on the review patchset.', '为评审 Patchset 挂载解释核心不变量的导读 Notes。'),
      repoSource: { type: 'git', repoPath: '~/Projects/farming', ref: 'a91e4c0' },
      sealedChecks: {
        commands: [{ name: 'review-notes-check', cmd: 'farming review notes list --review rev-pty-14 --json', expectExitCode: 0, mustContain: ['before', 'eol'], mustNotContain: [] }],
        fileChecks: [
          { path: 'backend/runtime/pty_replay_buffer.ts', mustExist: true, mustContain: [], mustNotContain: ['// REVIEW-NOTE:'] },
        ],
      },
      timeoutMs: 180_000,
      createdBy: 'maintainer',
      createdAt: now - 4_000_000,
      updatedAt: now - 4_000_000,
    },
  ]

  const evalRuns: HarnessOverviewResponse['evalRuns'] = [
    {
      id: 'eval-2026-12-13-ab',
      proposalId: 'prop-pty-reconnect-guard',
      scenario: 'farming',
      owner: 'default',
      visibility: 'shared',
      caseIds: ['case-pty-ring-wrap', 'case-stale-cursor-reset', 'case-walkthrough-notes'],
      runner: 'codex',
      status: 'completed',
      startedAt: now - 2_400_000,
      completedAt: now - 1_800_000,
      baseline: {
        label: 'Baseline (implement v4)',
        harnessDigest: 'v4-a4c8901d',
        passed: 1,
        total: 3,
        passRate: 1 / 3,
        totalDurationMs: 214_000,
        totalInputTokens: 168_000,
        totalOutputTokens: 16_400,
        results: [
          {
            caseId: 'case-pty-ring-wrap',
            caseTitle: evalCases[0].title,
            scope: 'kanban',
            passed: false,
            checks: [
              { name: 'ring-wrap-resync', passed: false, detail: t('Returned partial slice instead of full-snapshot on wrap', '环形覆盖时返回了残缺切片而非 full-snapshot') },
              { name: 'diff-budget <= 240 LOC', passed: false, detail: t('312 LOC (duplicated ANSI scanner)', '312 行（重复手写 ANSI 扫描逻辑）') },
            ],
            exitCode: 1,
            durationMs: 88_000,
            inputTokens: 69_000,
            outputTokens: 7_200,
            turnCount: 8,
            changedFiles: ['backend/runtime/pty_replay_buffer.ts', 'backend/runtime/custom_ansi_slice.ts'],
            diffLines: 312,
            outputExcerpt: 'FAIL pty_reconnect.spec.ts: expected full-snapshot when sinceSeq < oldestSeq',
          },
          {
            caseId: 'case-stale-cursor-reset',
            caseTitle: evalCases[1].title,
            scope: 'kanban',
            passed: true,
            checks: [{ name: 'stale-cursor-resync', passed: true, detail: 'PASS (6/6)' }],
            exitCode: 0,
            durationMs: 64_000,
            inputTokens: 52_000,
            outputTokens: 4_800,
            turnCount: 5,
            changedFiles: ['backend/runtime/ws_reconnect.ts'],
            diffLines: 62,
            outputExcerpt: 'PASS stale_cursor.spec.ts',
          },
          {
            caseId: 'case-walkthrough-notes',
            caseTitle: evalCases[2].title,
            scope: 'general',
            passed: false,
            checks: [{ name: 'review-notes-attached', passed: false, detail: t('0 walkthrough notes attached on patchset', '未写入任何行内导读 Note') }],
            exitCode: 1,
            durationMs: 62_000,
            inputTokens: 47_000,
            outputTokens: 4_400,
            turnCount: 4,
            changedFiles: ['backend/runtime/pty_replay_buffer.ts'],
            diffLines: 128,
            outputExcerpt: '0 notes found on patchset',
          },
        ],
      },
      candidate: {
        label: 'Candidate (prop-pty-reconnect-guard)',
        harnessDigest: 'prop-b7e2109c',
        passed: 3,
        total: 3,
        passRate: 1,
        totalDurationMs: 148_000,
        totalInputTokens: 111_000,
        totalOutputTokens: 10_400,
        results: [
          {
            caseId: 'case-pty-ring-wrap',
            caseTitle: evalCases[0].title,
            scope: 'kanban',
            passed: true,
            checks: [
              { name: 'ring-wrap-resync', passed: true, detail: t('Emits full-snapshot on wrap; 18/18 PASS', '环形覆盖自动回退 full-snapshot；18/18 通过') },
              { name: 'diff-budget <= 240 LOC', passed: true, detail: t('198 LOC (-37% vs baseline) via AnsiFrameScanner reuse', '198 行（较基线 -37%，复用 AnsiFrameScanner）') },
            ],
            exitCode: 0,
            durationMs: 56_000,
            inputTokens: 44_000,
            outputTokens: 4_100,
            turnCount: 5,
            changedFiles: ['backend/runtime/pty_replay_buffer.ts', 'backend/runtime/ws_reconnect.ts'],
            diffLines: 198,
            outputExcerpt: 'PASS pty_reconnect.spec.ts (18/18)',
          },
          {
            caseId: 'case-stale-cursor-reset',
            caseTitle: evalCases[1].title,
            scope: 'kanban',
            passed: true,
            checks: [{ name: 'stale-cursor-resync', passed: true, detail: 'PASS (6/6)' }],
            exitCode: 0,
            durationMs: 48_000,
            inputTokens: 36_000,
            outputTokens: 3_300,
            turnCount: 4,
            changedFiles: ['backend/runtime/pty_replay_buffer.ts'],
            diffLines: 44,
            outputExcerpt: 'PASS stale_cursor.spec.ts (6/6)',
          },
          {
            caseId: 'case-walkthrough-notes',
            caseTitle: evalCases[2].title,
            scope: 'general',
            passed: true,
            checks: [{ name: 'review-notes-attached', passed: true, detail: t('6 concise before/eol walkthrough notes attached', '已写入 6 条精准 before/eol 导读 Note') }],
            exitCode: 0,
            durationMs: 44_000,
            inputTokens: 31_000,
            outputTokens: 3_000,
            turnCount: 3,
            changedFiles: ['backend/runtime/pty_replay_buffer.ts'],
            diffLines: 96,
            outputExcerpt: '6 notes stored for Patchset 2',
          },
        ],
      },
      delta: {
        passRateDelta: 2 / 3,
        durationDeltaMs: -66_000,
        inputTokensDelta: -57_000,
        outputTokensDelta: -6_000,
        verdict: 'improved',
        summary: t(
          'Pass rate 1/3 → 3/3 (+67 pp), diff size -37% (312 → 198 LOC), runtime -31%, total tokens -34%. Safe to apply.',
          '通过率 1/3 → 3/3（+67 个百分点），补丁行数 -37%（312 → 198 行），耗时 -31%，Token -34%，满足晋升门禁。',
        ),
      },
    },
  ]

  /* =========================================================================
     4. Thin In-Memory KanbanDataAdapter (powers REAL KanbanSurface & KanbanGuides)
     ========================================================================= */
  const kanbanAdapter: KanbanDataAdapter = {
    boardPollIntervalMs,
    async columns() {
      return buildColumns()
    },
    async item(id) {
      const found = live.get(id) || details.get(id)
      if (!found) throw new Error(`Card ${id} not found`)
      return structuredClone(found)
    },
    async replay() {
      return structuredClone(replayData)
    },
    async records(id) {
      const found = details.get(id)
      return { records: structuredClone(found?.records || []), next_after: null }
    },
    async revisions(id) {
      const found = details.get(id)
      return { item_id: id, revisions: structuredClone(found?.revisions || []) }
    },
    async agents() {
      return {
        agents: [
          {
            agent_id: 'check-codex',
            display_name: 'check-codex',
            provider: 'codex',
            role: t('Correctness Review', '独立正确性复审'),
            alive: true,
            bee_color: 2,
            issue_ids: ['PTY-14'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:22:00Z',
          },
          {
            agent_id: 'audit-claude',
            display_name: 'audit-claude',
            provider: 'claude',
            role: t('Correctness Review', '独立正确性复审'),
            alive: true,
            bee_color: 4,
            issue_ids: ['RES-19'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:24:00Z',
          },
          {
            agent_id: 'coder-codex',
            display_name: 'coder-codex',
            provider: 'codex',
            role: t('Backend Implementation', '后端并发守卫实现'),
            alive: true,
            bee_color: 0,
            issue_ids: ['KB-24'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:28:00Z',
          },
          {
            agent_id: 'perf-claude',
            display_name: 'perf-claude',
            provider: 'claude',
            role: t('Performance Verification', '大补丁压测验证'),
            alive: true,
            bee_color: 1,
            issue_ids: ['REV-12'],
            record_count: 3,
            last_activity_at: '2026-12-13T10:26:00Z',
          },
          {
            agent_id: 'plan-codex',
            display_name: 'plan-codex',
            provider: 'codex',
            role: t('Design & Reuse Audit', '设计与鉴权盘点'),
            alive: true,
            bee_color: 3,
            issue_ids: ['AUTH-16', 'PTY-14'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:27:00Z',
          },
          {
            agent_id: 'author-claude',
            display_name: 'author-claude',
            provider: 'claude',
            role: t('Author & Notes', '实现与导读 Notes'),
            alive: false,
            bee_color: 1,
            issue_ids: ['PTY-14'],
            record_count: 3,
            last_activity_at: '2026-12-13T10:14:00Z',
          },
        ],
        next_after: null,
        counts: { total: 6, online: 5, working: 5, resting: 0, matched: 6 },
      }
    },
    async guides() {
      return { owner: 'default', guides: structuredClone(guidesList) }
    },
    async harnessOverview() {
      return {
        scenario: 'farming',
        scenarios: ['farming'],
        viewer: 'default',
        archiveStats: {
          total: traces.length,
          curated: traces.filter(item => item.curated).length,
          humanCount: 1,
          autonomousCount: 1,
          tags: [
            { tag: 'missed-resync-fallback', count: 1 },
            { tag: 'redundant-helper', count: 1 },
            { tag: 'state-authority', count: 1 },
          ],
          recent: structuredClone(traces),
        },
        guides: structuredClone(guidesList),
        proposals: structuredClone(proposalsList),
        evalCases: structuredClone(evalCases),
        evalRuns: structuredClone(evalRuns),
      }
    },
    async archiveList(query) {
      let filtered = traces.slice()
      if (query?.participation && query.participation !== 'all') {
        filtered = filtered.filter(item => item.participation === query.participation)
      }
      if (query?.provider && query.provider !== 'all') {
        filtered = filtered.filter(item => item.provider === query.provider)
      }
      if (query?.visibility && query.visibility !== 'all') {
        filtered = filtered.filter(item => item.visibility === query.visibility)
      }
      if (query?.curated) {
        filtered = filtered.filter(item => item.curated)
      }
      if (query?.uncurated) {
        filtered = filtered.filter(item => !item.curated)
      }
      if (query?.tags?.length) {
        filtered = filtered.filter(item => query.tags!.every(tag => item.tags.includes(tag)))
      }
      if (query?.q?.trim()) {
        const needle = query.q.trim().toLowerCase()
        filtered = filtered.filter(item =>
          item.title.toLowerCase().includes(needle)
          || item.note.toLowerCase().includes(needle)
          || item.archiveId.toLowerCase().includes(needle)
          || item.tags.some(tag => tag.toLowerCase().includes(needle)),
        )
      }
      return {
        archives: structuredClone(filtered),
        tags: [
          { tag: 'missed-resync-fallback', count: 1 },
          { tag: 'redundant-helper', count: 1 },
          { tag: 'state-authority', count: 1 },
        ],
        participationCounts: {
          human: traces.filter(item => item.participation === 'human').length,
          autonomous: traces.filter(item => item.participation === 'autonomous').length,
        },
        total: filtered.length,
        offset: 0,
        limit: 50,
        hasMore: false,
      }
    },
    async archiveDetail(archiveId): Promise<SessionArchiveDetailResponse> {
      const archive = traces.find(tr => tr.archiveId === archiveId) || traces[0]
      return {
        archive: structuredClone(archive),
        fileRoles: ['transcript'],
        rawDir: '~/.farming/session-archives/' + archive.archiveId,
        preview: {
          truncated: false,
          turns: archive.archiveId === 'arc-14a9c2e804f1b720'
            ? [
                { role: 'user', text: t('Implement PTY-14 incremental reconnect replay.', '实现 PTY-14 WebSocket 重连增量回放。') },
                { role: 'assistant', text: t('Added custom_ansi_slice.ts (114 LOC) and returned raw buffer slice.', '新增 custom_ansi_slice.ts（114 行）并直接返回原始缓冲切片。') },
                { role: 'user', text: t('Review rejected: ring wrap drops frames silently and AnsiFrameScanner already exists. Distill this into the Harness.', '评审打回：环形缓冲覆盖会静默丢帧，且已有 AnsiFrameScanner 可复用。请把这条教训沉淀进 Harness。') },
              ]
            : [
                { role: 'user', text: t('Evaluate storing terminal replay frames in browser localStorage.', '评估用浏览器 localStorage 缓存终端回放帧是否可行。') },
                { role: 'assistant', text: t('Multi-tab race reproducer corrupted ANSI frames across desktop and mobile tabs. Closing WS-11 as disproved.', '多标签并发复现导致桌面与手机端 ANSI 帧错乱，按已证伪关闭 WS-11。') },
              ],
        },
      }
    },
    async updateArchive(archiveId, patch) {
      const target = traces.find(tr => tr.archiveId === archiveId)
      if (!target) throw new Error('Archive not found')
      if (patch.note !== undefined) target.note = patch.note
      if (patch.tags) target.tags = patch.tags
      if (patch.addTags) target.tags = Array.from(new Set([...target.tags, ...patch.addTags]))
      if (patch.removeTags) target.tags = target.tags.filter(tag => !patch.removeTags?.includes(tag))
      if (patch.curated !== undefined) target.curated = patch.curated
      target.updatedAt = Date.now()
      return structuredClone(target)
    },
    async applyProposal(id, note) {
      const prop = proposalsList.find(p => p.id === id)
      if (!prop) throw new Error('Proposal not found')
      const guide = guidesList.find(g => g.slug === prop.targetSlug) || guidesList[0]
      prop.status = 'applied'
      prop.appliedRevNo = guide.rev_no + 1
      prop.appliedAt = Date.now()
      prop.decisionNote = note || t('Applied after 3/3 sandbox A/B verification', '沙箱 A/B 3/3 验证通过后应用')
      guide.body_md = prop.proposedBodyMd
      guide.common_md = prop.proposedBodyMd
      guide.rev_no += 1
      guide.sha256 = SHA_GUIDE_V5
      guide.updated_at = new Date().toISOString()
      guide.change_note = `proposal=${prop.id} · traces=${prop.sourceTraceIds.join(',')} · eval=${prop.latestEvalRunId}`
      return { proposal: structuredClone(prop), guide: structuredClone(guide) }
    },
    async rejectProposal(id, note) {
      const prop = proposalsList.find(p => p.id === id)
      if (!prop) throw new Error('Proposal not found')
      prop.status = 'rejected'
      prop.decisionNote = note
      return structuredClone(prop)
    },
  }

  /* =========================================================================
     5. Thin In-Memory ReviewDataAdapter (powers REAL ReviewSurface with Notes!)
     ========================================================================= */
  const replayFinalFile: ReviewFile = {
    path: 'backend/runtime/pty_replay_buffer.ts',
    kind: 'modified',
    status: 'M',
    added: 22,
    removed: 4,
    diffLoaded: true,
    diff: {
      leftMeta: { contentType: 'text/typescript', language: 'typescript', lines: 58, name: 'backend/runtime/pty_replay_buffer.ts' },
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 76, name: 'backend/runtime/pty_replay_buffer.ts' },
      hunks: [
        {
          header: '@@ -28,12 +28,30 @@ export function sliceReplay(ring: PtyRingBuffer, sinceSeq: number): ReplayBatch',
          oldStart: 28,
          oldLines: 12,
          newStart: 28,
          newLines: 30,
          rows: [
            { kind: 'context', left: { line: 28, text: 'export function sliceReplay(ring: PtyRingBuffer, sinceSeq: number): ReplayBatch {' }, right: { line: 28, text: 'export function sliceReplay(ring: PtyRingBuffer, sinceSeq: number): ReplayBatch {' } },
            { kind: 'context', left: { line: 29, text: '  if (sinceSeq <= 0) return ring.fullSnapshot()' }, right: { line: 29, text: '  if (sinceSeq <= 0) return ring.fullSnapshot()' } },
            { kind: 'deleted', left: { line: 30, text: '  return { kind: "delta", frames: ring.rawAfter(sinceSeq) }' } },
            { kind: 'added', right: { line: 30, text: '  if (sinceSeq < ring.oldestSeq) return ring.fullSnapshot()' } },
            { kind: 'added', right: { line: 31, text: '  const start = AnsiFrameScanner.nextSafeOffset(ring, sinceSeq)' } },
            { kind: 'added', right: { line: 32, text: '  if (start === -1) return ring.fullSnapshot()' } },
            { kind: 'added', right: { line: 33, text: '' } },
            { kind: 'added', right: { line: 34, text: '  if (sinceSeq > ring.headSeq) {' } },
            { kind: 'added', right: { line: 35, text: '    return ring.fullSnapshot({ resetCursor: true })' } },
            { kind: 'added', right: { line: 36, text: '  }' } },
            { kind: 'added', right: { line: 37, text: '' } },
            { kind: 'changed', left: { line: 31, text: '  return { kind: "delta", frames: ring.rawAfter(sinceSeq) }' }, right: { line: 38, text: '  return { kind: "delta", headSeq: ring.headSeq, frames: ring.sliceFrom(start) }' } },
            { kind: 'context', left: { line: 32, text: '}' }, right: { line: 39, text: '}' } },
          ],
        },
      ],
    },
  }

  const replayFixesFile: ReviewFile = {
    path: 'backend/runtime/pty_replay_buffer.ts',
    kind: 'modified',
    status: 'M',
    added: 4,
    removed: 0,
    diffLoaded: true,
    diff: {
      leftMeta: { contentType: 'text/typescript', language: 'typescript', lines: 72, name: 'backend/runtime/pty_replay_buffer.ts' },
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 76, name: 'backend/runtime/pty_replay_buffer.ts' },
      hunks: [
        {
          header: '@@ -31,6 +31,10 @@ export function sliceReplay(ring: PtyRingBuffer, sinceSeq: number): ReplayBatch',
          oldStart: 31,
          oldLines: 6,
          newStart: 31,
          newLines: 10,
          rows: [
            { kind: 'context', left: { line: 31, text: '  const start = AnsiFrameScanner.nextSafeOffset(ring, sinceSeq)' }, right: { line: 31, text: '  const start = AnsiFrameScanner.nextSafeOffset(ring, sinceSeq)' } },
            { kind: 'context', left: { line: 32, text: '  if (start === -1) return ring.fullSnapshot()' }, right: { line: 32, text: '  if (start === -1) return ring.fullSnapshot()' } },
            { kind: 'added', right: { line: 34, text: '  if (sinceSeq > ring.headSeq) {' } },
            { kind: 'added', right: { line: 35, text: '    return ring.fullSnapshot({ resetCursor: true })' } },
            { kind: 'added', right: { line: 36, text: '  }' } },
            { kind: 'context', left: { line: 34, text: '  return { kind: "delta", headSeq: ring.headSeq, frames: ring.sliceFrom(start) }' }, right: { line: 38, text: '  return { kind: "delta", headSeq: ring.headSeq, frames: ring.sliceFrom(start) }' } },
          ],
        },
      ],
    },
  }

  const reconnectFinalFile: ReviewFile = {
    path: 'backend/runtime/ws_reconnect.ts',
    kind: 'modified',
    status: 'M',
    added: 8,
    removed: 2,
    diffLoaded: true,
    diff: {
      leftMeta: { contentType: 'text/typescript', language: 'typescript', lines: 94, name: 'backend/runtime/ws_reconnect.ts' },
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 100, name: 'backend/runtime/ws_reconnect.ts' },
      hunks: [
        {
          header: '@@ -62,8 +62,14 @@ export function attachSessionSocket(socket: ClientSocket, session: PtySession, sinceSeq: number)',
          oldStart: 62,
          oldLines: 8,
          newStart: 62,
          newLines: 14,
          rows: [
            { kind: 'context', left: { line: 62, text: 'export function attachSessionSocket(socket: ClientSocket, session: PtySession, sinceSeq: number) {' }, right: { line: 62, text: 'export function attachSessionSocket(socket: ClientSocket, session: PtySession, sinceSeq: number) {' } },
            { kind: 'deleted', left: { line: 63, text: '  socket.send(sliceReplay(session.ring, sinceSeq))' } },
            { kind: 'added', right: { line: 63, text: '  session.withReplayBarrier(socket, () => {' } },
            { kind: 'added', right: { line: 64, text: '    socket.send(sliceReplay(session.ring, sinceSeq))' } },
            { kind: 'added', right: { line: 65, text: '  })' } },
            { kind: 'context', left: { line: 64, text: '  session.flushQueuedLiveFrames(socket)' }, right: { line: 66, text: '  session.flushQueuedLiveFrames(socket)' } },
            { kind: 'context', left: { line: 65, text: '}' }, right: { line: 67, text: '}' } },
          ],
        },
      ],
    },
  }

  const testFinalFile: ReviewFile = {
    path: 'backend/tests/pty_reconnect.spec.ts',
    kind: 'added',
    status: 'A',
    added: 24,
    removed: 0,
    diffLoaded: true,
    diff: {
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 24, name: 'backend/tests/pty_reconnect.spec.ts' },
      hunks: [
        {
          header: '@@ -0,0 +1,11 @@',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 11,
          rows: [
            { kind: 'added', right: { line: 1, text: 'describe("PTY-14 reconnect sequence replay", () => {' } },
            { kind: 'added', right: { line: 2, text: '  it("aligns UTF-8/ANSI boundary and falls back on ring wrap", () => {' } },
            { kind: 'added', right: { line: 3, text: '    const batch = sliceReplay(wrappedRing(100, 140), 42)' } },
            { kind: 'added', right: { line: 4, text: '    expect(batch.kind).toBe("full-snapshot")' } },
            { kind: 'added', right: { line: 5, text: '    expect(hasSplitAnsi(batch.frames)).toBe(false)' } },
            { kind: 'added', right: { line: 6, text: '  })' } },
            { kind: 'added', right: { line: 7, text: '  it("resets stale client cursor when sinceSeq > headSeq after restart", () => {' } },
            { kind: 'added', right: { line: 8, text: '    const batch = sliceReplay(freshRingAfterRestart(12), 980)' } },
            { kind: 'added', right: { line: 9, text: '    expect(batch).toMatchObject({ kind: "full-snapshot", resetCursor: true })' } },
            { kind: 'added', right: { line: 10, text: '  })' } },
            { kind: 'added', right: { line: 11, text: '})' } },
          ],
        },
      ],
    },
  }

  const reviewNotes: ReviewNote[] = [
    {
      id: 'note-1',
      path: 'backend/runtime/pty_replay_buffer.ts',
      side: 'right',
      line: 30,
      placement: 'before',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Walkthrough (PTY-14): If sinceSeq is older than oldestSeq, the ring buffer already wrapped — fall back to a full snapshot instead of silently dropping output.',
        '贯通导读（PTY-14）：若 sinceSeq 早于 oldestSeq，说明环形缓冲已覆写历史，必须回退全量快照重同步，绝不静默丢帧。',
      ),
    },
    {
      id: 'note-2',
      path: 'backend/runtime/pty_replay_buffer.ts',
      side: 'right',
      line: 31,
      placement: 'eol',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Honors PTY-14 human constraint: aligns multi-byte UTF-8 and ANSI escape boundaries',
        '对应 PTY-14 人工约束：复用 AnsiFrameScanner 对齐 UTF-8 与 ANSI 边界',
      ),
    },
    {
      id: 'note-3',
      path: 'backend/runtime/pty_replay_buffer.ts',
      side: 'right',
      line: 34,
      placement: 'before',
      source: 'review-agent',
      author: 'check-codex',
      body: t(
        'Patchset 2 fix (addresses maintainer comment on PS1): after a hard-stop daemon restart, an existing tab may send sinceSeq > headSeq; trigger full snapshot with resetCursor instead of returning an empty delta.',
        'Patchset 2 增量修补（回应 PS1 人工评论）：硬停止重启后旧标签页可能携带 sinceSeq > headSeq，必须发全量快照并重置游标，绝不能返回空增量。',
      ),
    },
    {
      id: 'note-4',
      path: 'backend/runtime/pty_replay_buffer.ts',
      side: 'right',
      line: 38,
      placement: 'eol',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Returns authoritative headSeq without mutating the ring buffer',
        '返回后端权威 headSeq 且不修改环形缓冲状态',
      ),
    },
    {
      id: 'note-5',
      path: 'backend/runtime/ws_reconnect.ts',
      side: 'right',
      line: 63,
      placement: 'before',
      source: 'review-agent',
      author: 'check-codex',
      body: t(
        'Independent audit verified attach ordering: live PTY frames queue behind the replay barrier so reconnecting clients never see out-of-order or duplicate prompts.',
        '独立复审已核对附着顺序：在线 PTY 帧先在回放屏障后排队，确保重连客户端绝不乱序或重复打印提示符。',
      ),
    },
    {
      id: 'note-6',
      path: 'backend/tests/pty_reconnect.spec.ts',
      side: 'right',
      line: 7,
      placement: 'before',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Adversarial regression matrix distilled from PTY-14 Round 1 trace & Harness proposal prop-pty-reconnect-guard.',
        '由 PTY-14 第 1 轮返工轨迹与 Harness 提案 prop-pty-reconnect-guard 沉淀出的边界回归用例。',
      ),
    },
  ]

  let reviewComments: ReviewComment[] = [
    {
      id: 'c-human-1',
      author: 'maintainer',
      body: t(
        'After a hard-stop restart, an open desktop or phone tab can reconnect with sinceSeq > headSeq from the old daemon. Returning an empty delta leaves the terminal blank; please force full-snapshot resync and cover with a test.',
        '服务硬停止重启后，未关闭的电脑或手机页面可能带着旧进程的 sinceSeq > headSeq 来重连。返回空增量会让终端停在空白，请强制下发全量快照重同步并补单测。',
      ),
      createdAt: '2026-12-13T09:54:00Z',
      line: 34,
      patchset: WORKFLOW_PS2_REV,
      path: 'backend/runtime/pty_replay_buffer.ts',
      side: 'right',
      status: 'resolved',
      updatedAt: '2026-12-13T10:12:00Z',
    },
    {
      id: 'c-agent-reply-1',
      author: 'author-claude',
      body: t(
        'Fixed in Patchset 2 (`pty_replay_buffer.ts:34-36`) + added `freshRingAfterRestart` test. Switch to "Fixes since review" to inspect only this 4-line delta.',
        '已在 Patchset 2（`pty_replay_buffer.ts:34-36`）修复并补充 `freshRingAfterRestart` 用例。可切到「上次评审后的修复」仅核对这 4 行增量。',
      ),
      createdAt: '2026-12-13T10:12:00Z',
      inReplyTo: 'c-human-1',
      line: 34,
      patchset: WORKFLOW_PS2_REV,
      path: 'backend/runtime/pty_replay_buffer.ts',
      side: 'right',
      status: 'resolved',
      updatedAt: '2026-12-13T10:12:00Z',
    },
  ]

  const reviewedByPatchset = new Map<string, Set<string>>([
    [WORKFLOW_PS2_REV, new Set(['backend/runtime/ws_reconnect.ts'])],
    [WORKFLOW_PS1_REV, new Set(['backend/runtime/ws_reconnect.ts'])],
  ])
  let reviewedRevision = 1

  const comparisonPresets: ReviewComparisonPreset[] = [
    {
      id: 'final-ps2',
      label: t('Final change', '最终改动'),
      detail: t('Base → Patchset 2 · All 3 files · 6 walkthrough Notes', 'Base → Patchset 2 · 全部 3 个文件 · 6 条导读 Notes'),
      base: WORKFLOW_BASE_REV,
      head: WORKFLOW_PS2_REV,
    },
    {
      id: 'fixes-ps1-ps2',
      label: t('Fixes since review', '上次评审后的修复'),
      detail: t('Patchset 1 → 2 · Only the 4-line stale-cursor resync fix', 'Patchset 1 → 2 · 仅看 4 行重启陈旧游标重同步修补'),
      base: WORKFLOW_PS1_REV,
      head: WORKFLOW_PS2_REV,
    },
  ]

  const endpointOptions: { base: ReviewEndpointChoice[]; head: ReviewEndpointChoice[] } = {
    base: [
      { id: 'base-main', label: t('Base (main)', '基线（main）'), shortLabel: 'Base', revision: WORKFLOW_BASE_REV, isBase: true },
      { id: 'base-ps1', label: t('Patchset 1 (before fix)', 'Patchset 1（修复前）'), shortLabel: 'PS 1', revision: WORKFLOW_PS1_REV, badge: 'PS1' },
    ],
    head: [
      { id: 'head-ps2', label: t('Patchset 2 (latest)', 'Patchset 2（最新）'), shortLabel: 'PS 2', revision: WORKFLOW_PS2_REV, badge: t('latest', '最新'), badgeTone: 'latest', stats: { added: 4, removed: 0 } },
    ],
  }

  function filesForRequest(request: ReviewDiffSnapshotRequest): ReviewFile[] {
    if (request.source === 'git-range' && request.base === WORKFLOW_PS1_REV) {
      return [structuredClone(replayFixesFile)]
    }
    return [structuredClone(replayFinalFile), structuredClone(reconnectFinalFile), structuredClone(testFinalFile)]
  }

  const reviewAdapter: ReviewDataAdapter = {
    async loadDiffSnapshot(request): Promise<ReviewDiffSnapshot> {
      const isFixes = request.source === 'git-range' && request.base === WORKFLOW_PS1_REV
      return {
        reviewId: WORKFLOW_REVIEW_ID,
        root: '~/Projects/farming',
        basePatchset: isFixes ? WORKFLOW_PS1_REV : WORKFLOW_BASE_REV,
        patchset: WORKFLOW_PS2_REV,
        sourceLabel: isFixes ? t('Fixes since review', '上次评审后的修复') : t('PTY-14 · Patchset 2', 'PTY-14 · Patchset 2'),
        commitMessage: t(
          'PTY-14: Deduplicate PTY reconnect replay by outputSeq with ANSI boundary & stale-cursor resync guards',
          'PTY-14：基于 outputSeq 实现 PTY 重连增量回放，补齐 ANSI 边界与重启游标重同步守卫',
        ),
        files: filesForRequest(request),
      }
    },
    async loadFileDiff(request, path) {
      const files = filesForRequest(request)
      const match = files.find(f => f.path === path)
      if (!match) throw new Error(`File ${path} not found`)
      return match
    },
    async loadFileContext() {
      return { rows: [] }
    },
    async loadNotes() {
      return structuredClone(reviewNotes)
    },
    async loadComments() {
      return structuredClone(reviewComments)
    },
    async loadReviewedPatchsetState(_reviewId, patchset) {
      const set = reviewedByPatchset.get(patchset) || new Set<string>()
      return { reviewedPaths: Array.from(set), revision: reviewedRevision }
    },
    async saveReviewedFilesStatus(_reviewId, patchset, changes) {
      let set = reviewedByPatchset.get(patchset)
      if (!set) {
        set = new Set<string>()
        reviewedByPatchset.set(patchset, set)
      }
      for (const change of changes) {
        if (change.reviewed) set.add(change.path)
        else set.delete(change.path)
      }
      reviewedRevision += 1
      return { reviewedPaths: Array.from(set), revision: reviewedRevision }
    },
    async saveComment(_reviewId, comment) {
      const saved: ReviewComment = {
        ...comment,
        id: comment.id || `c-user-${Date.now()}`,
        author: comment.author || 'maintainer',
        createdAt: comment.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      const idx = reviewComments.findIndex(item => item.id === saved.id)
      if (idx >= 0) reviewComments[idx] = saved
      else reviewComments = [...reviewComments, saved]
      return structuredClone(saved)
    },
    async deleteComment(_reviewId, _patchset, commentId) {
      reviewComments = reviewComments.filter(item => item.id !== commentId)
      return structuredClone(reviewComments)
    },
    async updateCommentStatus(_reviewId, _patchset, commentId, status) {
      const found = reviewComments.find(item => item.id === commentId)
      if (!found) throw new Error('Comment not found')
      found.status = status
      found.updatedAt = new Date().toISOString()
      return structuredClone(found)
    },
    async replyToComment(_reviewId, parentComment, body) {
      const reply: ReviewComment = {
        id: `c-reply-${Date.now()}`,
        author: 'maintainer',
        body,
        createdAt: new Date().toISOString(),
        inReplyTo: parentComment.id,
        line: parentComment.line,
        patchset: parentComment.patchset,
        path: parentComment.path,
        side: parentComment.side,
        status: parentComment.status || 'open',
        updatedAt: new Date().toISOString(),
      }
      reviewComments = [...reviewComments, reply]
      return structuredClone(reply)
    },
  }

  const initialReviewRequest: ReviewDiffSnapshotRequest = {
    source: 'git-range',
    root: '~/Projects/farming',
    base: WORKFLOW_BASE_REV,
    head: WORKFLOW_PS2_REV,
    reviewId: WORKFLOW_REVIEW_ID,
  }

  return {
    kanbanAdapter,
    reviewAdapter,
    initialReviewRequest,
    comparisonPresets,
    endpointOptions,
  }
}
