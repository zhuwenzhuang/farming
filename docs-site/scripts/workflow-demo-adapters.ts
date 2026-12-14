import type { KanbanDataAdapter, KanbanDetail, KanbanColumn } from '../../src/lib/kanban/adapter'
import type { KanbanReplay } from '../../shared/kanban'
import type { KanbanGuide } from '../../shared/kanban-guides'
import type { HarnessOverviewResponse, HarnessProposal } from '../../shared/harness-loop'
import type { SessionArchiveDetailResponse, SessionArchiveRecord } from '../../shared/session-archive'
import type { ReviewDataAdapter, ReviewEndpointChoice, ReviewComparisonPreset } from '../../src/lib/review/adapter'
import type { ReviewComment, ReviewFile, ReviewNote } from '../../src/lib/review/state'
import type { ReviewDiffSnapshot, ReviewDiffSnapshotRequest } from '../../src/lib/review/snapshot'
import type { ReviewSession, ReviewSessionRevision } from '../../src/lib/review/api'

const SHA_GUIDE_V4 = 'a4c8901d2e3f4a5b6c7d8e9f0123456789abcdef0123456789abcdef01234567'
const SHA_GUIDE_V5 = 'b7e2109c4d5e6f7a8b9c0d1e2f3456789abcdef0123456789abcdef012345678'
const SHA_GUIDE_V3 = 'c9f1203e5a6b7c8d9e0f1a2b3c4d5e6f7890abcdef1234567890abcdef123456'
const SHA_TRACE_1 = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff'
const SHA_TRACE_2 = '22334455667788990011bbccddeeff0022334455667788990011bbccddeeff00'

export const WORKFLOW_REVIEW_ID = 'review-opt-14'
export const WORKFLOW_BASE_REV = 'main~0'
export const WORKFLOW_PS1_REV = 'ps1-a91e4c'
export const WORKFLOW_PS2_REV = 'ps2-f38b21'

export function createWorkflowDemoData(zh: boolean) {
  const t = <T,>(en: T, cn: T): T => (zh ? cn : en)
  const now = Date.UTC(2026, 11, 13, 10, 30, 0)

  /* =========================================================================
     1. Kanban Issues (OPT-14 Review, STOR-24 Doing, OPT-11 Done/Disproved)
     ========================================================================= */
  const opt14: KanbanDetail = {
    id: 'OPT-14',
    title: t(
      'Outer & Anti-Join Hash Trait Propagation',
      '外连接与 ANTI JOIN 分布 Trait 传递',
    ),
    domain: 'OPT',
    column: 'review',
    column_label: t('Review', '待评审'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Review', '待人工评审'),
    stage_index: 4,
    assignee: 'maintainer',
    branch: 'agent/opt-14-join-hash-trait',
    flag: 'optimizer.outer_join_hash_trait',
    impact_metric: t(
      'CU -4.8% · Wall -6.2%',
      'CU -4.8% · Wall -6.2%',
    ),
    version: 5,
    tags: ['optimizer', 'trait', 'shuffle', 'review-notes'],
    badges: [
      { label: t('Full Suite -4.8% CU', '全集 CU -4.8%'), measured: true },
      { label: t('6 Review Notes', '6 条评审导读 Note'), measured: true },
    ],
    summary: t(
      'Eliminates redundant hash repartitioning after LEFT / ANTI joins when downstream aggregation shares the left join key. Preserves left distribution only after clearing collation and guarding fixed-bucket clustered tables.',
      '当 LEFT / ANTI JOIN 下游聚合与左表连接键一致时消除冗余 Shuffle。按人工约束严格清空 Collation，且不对固定桶聚簇表强拉桶数。',
    ),
    human_constraints: [
      {
        author: 'maintainer',
        body_md: t(
          'Must clear Collation on the output trait (right-side NULL padding breaks input sort order) and never force bucket expansion on fixed-bucket clustered tables.',
          '必须清空输出 Trait 的 Collation（右表补 NULL 会破坏原有排序性），且严禁对固定桶聚簇表强拉桶数。',
        ),
      },
    ],
    active_agents: [
      {
        agent_id: 'reviewer-astra',
        display_name: 'reviewer-astra',
        provider: 'codex',
        model: 'gpt-6.3-astra',
        role: t('Independent Correctness Review', '独立正确性终审'),
        focus: t('PS2 · 6/6 edge cases', 'PS2 · 6/6 对抗用例'),
        alive: true,
        bee_color: 2,
        updated_at: '2026-12-13T10:22:00Z',
      },
    ],
    historical_agents: [
      {
        agent_id: 'planner-codex',
        display_name: 'planner-codex',
        provider: 'codex',
        model: 'gpt-5.4',
        role: t('Design & Reuse Audit', '设计与存量复用盘点'),
        alive: false,
        bee_color: 0,
      },
      {
        agent_id: 'author-claude',
        display_name: 'author-claude',
        provider: 'claude',
        model: 'Claude Opus',
        role: t('Implementation & Walkthrough Notes', '实现与评审导读 Notes'),
        alive: false,
        bee_color: 1,
      },
      {
        agent_id: 'verifier-codex',
        display_name: 'verifier-codex',
        provider: 'codex',
        model: 'gpt-5.4',
        role: t('Full-Suite Benchmark & Verification', '全集压测与黑盒验证'),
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
            { key: 'reuse_audit', label: t('Reuse audit', '存量复用盘点'), status: 'done', owner_label: 'planner-codex', note: t('Reused JoinHasher::requiresExchange()', '复用既有 JoinHasher::requiresExchange()') },
            { key: 'plan_review', label: t('Independent plan review', '独立方案评审'), status: 'done', owner_label: 'reviewer-astra', note: t('Caught NULL-side collation leak before coding', '动笔前拦下右表补 NULL 导致的排序泄露') },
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
            { key: 'patch', label: t('Minimal patch (296 LOC)', '最小实现（-32% 冗余代码）'), status: 'done', owner_label: 'author-claude' },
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
            { key: 'adversarial', label: t('Adversarial NULL & bucket tests', '空值与分桶对抗用例'), status: 'done', owner_label: 'verifier-codex' },
            { key: 'suite_bench', label: t('Full-suite OFF/ON benchmark', '完整测试集 OFF/ON 实测'), status: 'done', owner_label: 'verifier-codex' },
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
            { key: 'dual_review', label: t('Quality ∥ Correctness review', '并行质量审 ∥ 正确性审'), status: 'done', owner_label: 'reviewer-astra', note: t('Patchset 1 caught ANTI-JOIN nullable key -> fixed in Patchset 2', 'Patchset 1 抓出 ANTI JOIN 可空键边界 → Patchset 2 收敛') },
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
          '### Current Conclusion (Ready for Human Final Sign-Off)',
          '',
          '- **Problem**: Multi-branch aggregations following `LEFT OUTER` and `LEFT ANTI` joins inserted redundant hash exchanges even when input partitions were already hash-aligned on left join keys.',
          '- **Minimal Fix**: Propagate left `HashDistribution` through `JoinTraitPropagator`, always strip `Collation`, skip fixed-bucket clustered tables, and bail out on NULL-aware `ANTI JOIN` (`NOT IN`) when right join keys are nullable (added in Patchset 2 after human/reviewer feedback).',
          '- **Verified Impact**: Full benchmark suite **CU -4.8%**, **Wall -6.2%**; 12/12 black-box SQL semantic checks & 6/6 adversarial NULL/bucket cases green.',
          '- **Human Review Entry**: 6 inline `before` / `eol` walkthrough Notes attached on Patchset 2 so reviewers can audit invariants without decoding raw diffs blind.',
        ].join('\n'),
        [
          '### 当前结论（可进入人工最终拍板）',
          '',
          '- **问题根因**：`LEFT OUTER` 与 `LEFT ANTI` Join 之后若接下游同键聚合，优化器仍插入冗余 Hash Shuffle，导致额外网络落盘与 CPU 开销。',
          '- **最小修复**：在 `JoinTraitPropagator` 中传递左侧 `HashDistribution`，强制清空 `Collation`、跳过固定桶聚簇表；并按 Patchset 1 评审反馈在 Patchset 2 补齐 NULL-aware `ANTI JOIN`（`NOT IN`）右表可空键守卫。',
          '- **全集实测**：完整基准集 **CU -4.8%**、**延迟 -6.2%**；12/12 黑盒语义回归与 6/6 空值/分桶对抗用例全绿。',
          '- **人工评审准备**：Patchset 2 已挂载 6 条 `before` / `eol` 代码导读 Note，打开 Review 即可逐块核对不变量与增量修补。',
        ].join('\n'),
      ),
    },
    docs: {
      design: {
        version: 2,
        author: 'planner-codex',
        created_at: '2026-12-13T08:40:00Z',
        body_md: t(
          [
            '### Design & Invariants',
            '',
            '1. **Distribution invariant**: For `LEFT OUTER JOIN (a.k = b.k)`, rows from `a` stay on their hash bucket; unmatched rows pad `b` with `NULL`, never relocating `a.k`.',
            '2. **Collation strip**: Right-side `NULL` padding breaks any prior ordering involving right columns — always reset `collation = EMPTY`.',
            '3. **Fixed-bucket guard**: If the left input comes from a fixed-bucket clustered table (`bucketMode === "fixed"`), do not request exchange bucket expansion.',
            '4. **NULL-aware ANTI JOIN boundary**: Consumer-side `JoinHasher` may reuse left hash partitioning for `NOT EXISTS` / non-null-aware anti joins, whereas NULL-aware `ANTI JOIN` (`NOT IN`) must bail out when any right join key is nullable (three-valued `UNKNOWN` can reject all unmatched rows).',
          ].join('\n'),
          [
            '### 设计说明与核心不变量',
            '',
            '1. **分布不变量**：`LEFT OUTER JOIN (a.k = b.k)` 中左表行留在原哈希桶，未命中行仅在右侧补 `NULL`，不会改变 `a.k` 的分区归属。',
            '2. **强制清空 Collation**：右侧补 `NULL` 会破坏任何涉及右表列的排序性，输出 Trait 必须重置 `collation = EMPTY`。',
            '3. **固定桶聚簇表守卫**：左侧为 `bucketMode === "fixed"` 聚簇表时，严禁强拉下游桶数，直接回退原计划。',
            '4. **NULL-aware ANTI JOIN 边界**：普通 `NOT EXISTS` 可在消费侧安全复用左表哈希分布；但 NULL-aware `ANTI JOIN`（`NOT IN`）在右表连接键可空时遵循 SQL 三值逻辑（任一 `NULL` 可使整组判定为 `UNKNOWN`），必须显式回退。',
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
            '| `src/optimizer/join_trait_propagator.ts` | Core trait derivation | Explains Collation strip, fixed-bucket guard, and Patchset 2 nullable-key fix |',
            '| `src/optimizer/join_hasher.ts` | Consumer exchange check | Shows why `ANTI` join reuses left hash without propagating right keys |',
            '| `tests/optimizer/outer_join_trait.spec.ts` | Regression & adversarial tests | Covers NULL padding, fixed buckets, and ANTI nullable keys |',
          ].join('\n'),
          [
            '### 代码导读（已同步写入 Review 行内 Notes）',
            '',
            '| 文件 | 职责 | 关键导读说明 |',
            '| --- | --- | --- |',
            '| `src/optimizer/join_trait_propagator.ts` | 核心 Trait 推导 | 说明清空 Collation、固定桶守卫及 Patchset 2 可空键修补 |',
            '| `src/optimizer/join_hasher.ts` | 消费侧 Shuffle 判断 | 解释为何 `ANTI` 仅复用左分布且禁止产出侧传递右表键 |',
            '| `tests/optimizer/outer_join_trait.spec.ts` | 回归与对抗单测 | 覆盖右表补 NULL、固定桶聚簇表与 ANTI 可空键边界 |',
          ].join('\n'),
        ),
      },
      test_report: {
        version: 2,
        author: 'verifier-codex',
        created_at: '2026-12-13T10:20:00Z',
        body_md: t(
          [
            '### Verification & Full-Suite Benchmark',
            '',
            '| Metric | Baseline (OFF) | Candidate (ON) | Delta |',
            '| --- | --- | --- | --- |',
            '| Full Suite CU (99 queries) | 412.6 CU | 392.8 CU | **-4.8% (-19.8 CU)** |',
            '| Full Suite Wall Time | 1,420 s | 1,332 s | **-6.2% (-88 s)** |',
            '| Target Q09 Multi-Branch Agg | 68.4 s | 53.6 s | -21.6% (local) |',
            '| Adversarial NULL + Fixed Bucket | — | 6 / 6 PASS | 0 regressions |',
          ].join('\n'),
          [
            '### 测试报告与完整基准集实测',
            '',
            '| 指标 | 基线（OFF） | 候选（ON） | 变化 |',
            '| --- | --- | --- | --- |',
            '| 完整基准集 CU（99 条查询） | 412.6 CU | 392.8 CU | **-4.8%（-19.8 CU）** |',
            '| 完整基准集耗时（Wall） | 1,420 s | 1,332 s | **-6.2%（-88 s）** |',
            '| 典型 Q09 多支路聚合（局部参考） | 68.4 s | 53.6 s | -21.6% |',
            '| 空值与固定桶对抗测试 | — | 6 / 6 通过 | 零回归 |',
          ].join('\n'),
        ),
      },
    },
    external_links: [
      {
        kind: 'review',
        ref: 'REVIEW: OPT-14 · Patchset 2 (6 Notes)',
        label: t('Open Review with Notes (Patchset 2)', '打开带 Note 的 Review（Patchset 2）'),
        url: '/farming/interactive-workflow/index.html#demo-review:OPT-14',
        check: { status: 'verified', status_label: t('Verified', '已核验'), checked_at: '12-13 10:22', checked_by: 'reviewer-astra' },
        note: t('Includes 6 inline walkthrough notes + Patchset 1 → 2 fix delta', '含 6 条代码导读 Note 与 Patchset 1 → 2 增量修补'),
      },
      {
        kind: 'eval',
        ref: 'HARNESS: prop-join-trait-guard (3/3 PASS)',
        label: t('Inspect Harness Proposal & A/B Eval', '查看关联 Harness 提案与沙箱 A/B'),
        url: '/farming/interactive-workflow/index.html#demo-harness:prop-join-trait-guard',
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
        agent_id: 'reviewer-astra',
        author: 'reviewer-astra',
        references: ['rec-206'],
        body_md: t(
          'APPROVE on Patchset 2 (`ps2-f38b21`). Re-ran all 6 adversarial NULL-key & fixed-bucket cases; Patchset 1 comment on ANTI JOIN nullable keys is cleanly fixed and covered by unit tests.',
          'Patchset 2（`ps2-f38b21`）复审通过（APPROVE）。已重跑 6 组空值键与固定桶对抗用例，Patchset 1 提出的 ANTI JOIN 可空键隐患已收口并补齐单测。',
        ),
        created_at: '2026-12-13T10:22:00Z',
      },
      {
        uid: 'rec-207',
        source: 'record',
        category: 'progress',
        kind: 'evidence',
        kind_label: t('Patchset 2 + Notes', '增量修补与导读'),
        agent_id: 'author-claude',
        author: 'author-claude',
        references: ['rec-206'],
        body_md: t(
          'Fixed nullable key check in `deriveOuterJoinTrait()`, refreshed Review to Patchset 2, and merged updated walkthrough Notes via `farming review notes put --mode merge`.',
          '在 `deriveOuterJoinTrait()` 补齐可空键守卫，刷新 Review 至 Patchset 2，并通过 `farming review notes put --mode merge` 增量更新行内导读 Note。',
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
          'Left an inline comment on `join_trait_propagator.ts:44` (Patchset 1): for `ANTI` join with nullable right join keys, SQL three-valued logic must bail out instead of assuming hash match.',
          '已在 Patchset 1 的 `join_trait_propagator.ts:44` 留下行内评论：`ANTI` Join 遇到右表可空连接键时，SQL 三值逻辑不能直接假设哈希命中，需要显式回退。',
        ),
        created_at: '2026-12-13T09:54:00Z',
      },
      {
        uid: 'rec-204',
        source: 'record',
        category: 'progress',
        kind: 'evidence',
        kind_label: t('Verification Evidence', '压测证据'),
        agent_id: 'verifier-codex',
        author: 'verifier-codex',
        body_md: t(
          'Full 99-query benchmark OFF vs ON complete: CU -4.8%, Wall -6.2%. Zero bucket-count drift on clustered tables.',
          '99 条完整基准集 OFF/ON 实测完成：全集 CU -4.8%、延迟 -6.2%，固定桶聚簇表零桶数漂移。',
        ),
        created_at: '2026-12-13T09:35:00Z',
      },
    ],
    records: [
      {
        record_id: 'rec-209',
        item_id: 'OPT-14',
        agent_id: 'reviewer-astra',
        kind: 'review',
        body_md: t('APPROVE on Patchset 2 (`ps2-f38b21`): 6/6 adversarial tests pass.', 'Patchset 2（`ps2-f38b21`）复审通过：6/6 对抗用例全绿。'),
        references: ['rec-206'],
        created_at: '2026-12-13T10:22:00Z',
        version: 5,
        turns: 2,
        tokens: 18_800,
      },
      {
        record_id: 'rec-207',
        item_id: 'OPT-14',
        agent_id: 'author-claude',
        kind: 'evidence',
        body_md: t('Patchset 2 pushed with nullable-key guard and 6 walkthrough Review Notes.', 'Patchset 2 已补齐可空键守卫并挂载 6 条 Review Notes 导读。'),
        references: ['rec-206'],
        created_at: '2026-12-13T10:12:00Z',
        version: 4,
        turns: 2,
        tokens: 14_200,
      },
    ],
    revisions: [
      { version: 5, author: 'reviewer-astra', created_at: '2026-12-13T10:22:00Z', reason: t('Patchset 2 correctness review approved', 'Patchset 2 正确性复审通过'), title: t('Outer & Anti-Join Hash Distribution Trait Propagation', '外连接与 ANTI JOIN 的 hash(=) 分布 Trait 传递'), column: 'review', priority: 'high' },
      { version: 4, author: 'author-claude', created_at: '2026-12-13T10:12:00Z', reason: t('Addressed Patchset 1 nullable key feedback', '修复 Patchset 1 可空键评论'), title: t('Outer & Anti-Join Hash Distribution Trait Propagation', '外连接与 ANTI JOIN 的 hash(=) 分布 Trait 传递'), column: 'review', priority: 'high' },
      { version: 3, author: 'verifier-codex', created_at: '2026-12-13T09:35:00Z', reason: t('Full-suite OFF/ON benchmark passed gate', '全集实测通过门禁，进入待评审'), title: t('Outer & Anti-Join Hash Distribution Trait Propagation', '外连接与 ANTI JOIN 的 hash(=) 分布 Trait 传递'), column: 'review', priority: 'high' },
    ],
  }

  const stor24: KanbanDetail = {
    id: 'STOR-24',
    title: t(
      'WAL Torn-Write Guard & Group Commit',
      'WAL 短写守卫与 64 条组提交',
    ),
    domain: 'STOR',
    column: 'doing',
    column_label: t('Doing', '进行中'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Implement', '实现中'),
    stage_index: 2,
    assignee: 'maintainer',
    branch: 'agent/stor-24-wal-group-commit',
    impact_metric: t('WAL 118 → 486 MB/s', 'WAL 118 → 486 MB/s'),
    version: 3,
    tags: ['storage', 'wal', 'durability'],
    badges: [{ label: t('4.1× WAL Throughput', 'WAL 4.1× 吞吐'), measured: true }],
    summary: t(
      'Replaces partial `write()` with `write_all()` + CRC frame fence and batches 64 records per `fsync` while preserving crash-recovery ordering.',
      '将可能短写的 `write()` 替换为 `write_all()` + CRC 帧校验，并在保证崩溃恢复顺序的前提下每 64 条组提交一次 `fsync`。',
    ),
    active_agents: [
      {
        agent_id: 'coder-codex',
        display_name: 'coder-codex',
        provider: 'codex',
        model: 'gpt-5.4',
        role: t('Implement & Fault-Injection Tests', '实现与故障注入测试'),
        focus: t('Torn-write crash tests', '短写崩溃回放测试'),
        alive: true,
        bee_color: 0,
        updated_at: '2026-12-13T10:28:00Z',
      },
    ],
    stage_budget: {
      current_stage: 'implement',
      current_label: t('Implement', '实现'),
      current_index: 2,
      total_turns: 6,
      total_tokens: 48_500,
      done_count: 1,
      stages: [
        { key: 'design', label: t('Design', '设计'), status: 'done', turns: 2, tokens: 16_000 },
        { key: 'implement', label: t('Implement', '实现'), status: 'current', turns: 4, tokens: 32_500 },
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
        'Group-commit queue implemented in `src/storage/wal.rs`. Currently running crash-injection replay harness before opening Review with Notes.',
        '已完成 `src/storage/wal.rs` 的组提交队列实现，正在运行短写崩溃注入回放测试，完成后将附上导读 Notes 提交 Review。',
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
        body_md: t('18/18 unit tests pass; running power-loss fault injection now.', '18/18 单测通过，正在跑掉电短写故障注入。'),
        created_at: '2026-12-13T10:25:00Z',
      },
    ],
    records: [],
    revisions: [],
  }

  const opt11: KanbanDetail = {
    id: 'OPT-11',
    title: t(
      'Disprove LENGTH(s) > 0 Invalid UTF-8 Rewrite',
      'LENGTH(s) > 0 非法 UTF-8 改写证伪',
    ),
    domain: 'OPT',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'disproved',
    outcome_label: t('Disproved', '已证伪'),
    close_reason: t(
      'Runtime returns -1 for invalid UTF-8 bytes; rewriting to s != "" changes query results. Closed with evidence & promoted to Harness guardrail.',
      '运行时遇到非法 UTF-8 字节返回 -1，改写为 s != "" 会改变查询结果。已凭反例关闭并沉淀进 Harness 规则。',
    ),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Disproved', '语义证伪关闭'),
    assignee: 'maintainer',
    version: 3,
    tags: ['optimizer', 'semantics', 'disproved'],
    summary: t(
      'Adversarial runtime check proved `LENGTH(bad_utf8)` returns `-1`, invalidating naive rewrite to `s != ""`.',
      '运行时对抗验证证明非法 UTF-8 输入下 `LENGTH(s)` 返回 `-1`，直接推翻 `s != ""` 改写假设，避免静默正确性事故。',
    ),
    current_summary: {
      version: 3,
      author: 'verifier-codex',
      created_at: '2026-12-12T17:10:00Z',
      through: 'rec-118',
      body_md: t(
        'Closed as **disproved** with minimal reproducer. Saved the team from shipping a silent wrong-result optimization.',
        '已附最小复现反例按**不成立（已证伪）**关闭，避免了隐蔽的查询结果错误进入主干。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const backlog18: KanbanDetail = {
    id: 'OPT-18',
    title: t(
      'Nested OR Predicate Expansion Budget',
      '嵌套 OR 谓词展开预算上限守卫',
    ),
    domain: 'OPT',
    column: 'backlog',
    column_label: t('Backlog', '待办'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Backlog', '待认领'),
    version: 1,
    tags: ['optimizer', 'budget', 'oom'],
    summary: t(
      'Cap DNF expansion node budget before rewrite to prevent 18× memory blowups on deeply nested OR filters.',
      '在改写前对 DNF 展开设置节点预算硬上限，防止深层嵌套 OR 过滤触发 18× 内存膨胀。',
    ),
    current_summary: {
      version: 1,
      author: 'maintainer',
      created_at: '2026-12-13T07:20:00Z',
      through: 'rec-001',
      body_md: t(
        'Queued for next multi-agent cycle once OPT-14 passes human final sign-off.',
        '待 OPT-14 完成人工终审合入后进入下一轮多 Agent 推进。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const backlog27: KanbanDetail = {
    id: 'STOR-27',
    title: t(
      'Adaptive Index Block Prefetch Window',
      '冷热索引块预读窗口自适应调参',
    ),
    domain: 'STOR',
    column: 'backlog',
    column_label: t('Backlog', '待办'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Backlog', '待认领'),
    version: 1,
    tags: ['storage', 'cache', 'prefetch'],
    summary: t(
      'Scale prefetch window down during sequential cold scans so point-lookup hot blocks stay resident in block cache.',
      '大表顺序冷扫时自动收缩预读窗口，避免点查热索引块被逐出缓存。',
    ),
    current_summary: {
      version: 1,
      author: 'maintainer',
      created_at: '2026-12-13T08:00:00Z',
      body_md: t(
        'Awaiting trace replay fixture from mixed OLAP/lookup benchmark before claiming.',
        '待补齐混合扫描与点查压测回放基线后认领。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const backlog09: KanbanDetail = {
    id: 'EXEC-09',
    title: t(
      'Skew-Aware Spill for Multi-Key GroupBy',
      '多列分组聚合倾斜感知溢写切分',
    ),
    domain: 'EXEC',
    column: 'backlog',
    column_label: t('Backlog', '待办'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Backlog', '待认领'),
    version: 1,
    tags: ['executor', 'spill', 'memory'],
    summary: t(
      'Estimate distinct-key skew before external hash-agg spill to avoid single-bucket OOM on hot tenant keys.',
      '外部哈希聚合落盘前采样识别倾斜热键，避免单桶溢写 OOM。',
    ),
    current_summary: {
      version: 1,
      author: 'maintainer',
      created_at: '2026-12-13T08:05:00Z',
      body_md: t(
        'Requires skew-injection harness case before implementation.',
        '需先补充热键倾斜注入用例，再进入实现阶段。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const exec12: KanbanDetail = {
    id: 'EXEC-12',
    title: t(
      'SIMD Batch Probe for Hash Join',
      '向量化 Hash Join 探测 SIMD 批过滤',
    ),
    domain: 'EXEC',
    column: 'doing',
    column_label: t('Doing', '进行中'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Verify', '验证中'),
    stage_index: 3,
    assignee: 'maintainer',
    branch: 'agent/exec-12-simd-probe',
    impact_metric: t('L3 -28% · CPU -14%', 'L3 -28% · CPU -14%'),
    version: 4,
    tags: ['executor', 'simd', 'join'],
    badges: [{ label: t('L3 Miss -28%', 'L3 miss -28%'), measured: true }],
    summary: t(
      'Prefetches 8 hash buckets per SIMD batch and filters null probes before random pointer chasing.',
      '每批预取 8 个哈希桶并在随机指针解引用前做 SIMD 空值过滤，显著降低探测端缓存未命中。',
    ),
    active_agents: [
      {
        agent_id: 'perf-claude',
        display_name: 'perf-claude',
        provider: 'claude',
        model: 'Claude Opus',
        role: t('Full-Suite Verification', '全集压测与回归验证'),
        focus: t('99-query OFF/ON bench', '99 条全集回归对比'),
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
        'SIMD batch probe implemented behind `exec.simd_hash_probe`. Microbench shows L3 miss -28%; full 99-query OFF/ON verification is 74% complete.',
        '已完成 `exec.simd_hash_probe` 实现，微基准显示 L3 miss 下降 28%；99 条全集 OFF/ON 实测已完成 74%。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const opt16: KanbanDetail = {
    id: 'OPT-16',
    title: t(
      'Semi-Join Broadcast Cost Calibration',
      '半连接小表广播阈值代价校准',
    ),
    domain: 'OPT',
    column: 'doing',
    column_label: t('Doing', '进行中'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Design', '设计中'),
    stage_index: 1,
    assignee: 'maintainer',
    branch: 'agent/opt-16-semi-broadcast',
    version: 2,
    tags: ['optimizer', 'cbo', 'stats'],
    summary: t(
      'Account for post-filter NDV reduction when choosing broadcast vs shuffled semi-join plans.',
      '在半连接选择广播或重分布计划时引入过滤后 NDV 估算，减少高选择率维表误选 Shuffle。',
    ),
    active_agents: [
      {
        agent_id: 'planner-codex',
        display_name: 'planner-codex',
        provider: 'codex',
        model: 'gpt-5.4',
        role: t('Design & Reuse Audit', '设计与存量复用盘点'),
        focus: t('2/2 cost helpers audited', '2/2 存量函数盘点'),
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
      author: 'planner-codex',
      created_at: '2026-12-13T10:27:00Z',
      body_md: t(
        'Reuse audit completed per Harness rule: reusing `JoinCostModel::effectiveRightBytes()` instead of duplicating selectivity math.',
        '已按 Harness 规范完成存量盘点：直接复用 `JoinCostModel::effectiveRightBytes()`，不重复手写选择率计算。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const stor19: KanbanDetail = {
    id: 'STOR-19',
    title: t(
      'LSM Compaction Rate-Limit & Tail QoS',
      'LSM Compaction 限速与尾延迟隔离',
    ),
    domain: 'STOR',
    column: 'review',
    column_label: t('Review', '待评审'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Review', '待人工评审'),
    stage_index: 4,
    assignee: 'maintainer',
    branch: 'agent/stor-19-compaction-qos',
    impact_metric: t('P99 -34% · Write -18%', 'P99 -34% · 写放大 -18%'),
    version: 4,
    tags: ['storage', 'lsm', 'latency', 'review-notes'],
    badges: [
      { label: t('P99 -34%', 'P99 -34%'), measured: true },
      { label: t('4 Review Notes', '4 条评审导读 Note'), measured: true },
    ],
    summary: t(
      'Token-bucket rate limiter throttles background L2+ compaction IO when foreground read queue depth exceeds threshold.',
      '前台读队列超阈值时以令牌桶平滑限速后台 L2+ Compaction IO，压低查询 P99 尖刺且不触发 L0 写入阻塞。',
    ),
    human_constraints: [
      {
        author: 'maintainer',
        body_md: t(
          'Never throttle L0 → L1 flush compaction; stalling L0 risks write stops under burst ingest.',
          '严禁对 L0 → L1 刷盘 Compaction 限速，避免突发写入场景触发写停顿。',
        ),
      },
    ],
    active_agents: [
      {
        agent_id: 'reviewer-claude',
        display_name: 'reviewer-claude',
        provider: 'claude',
        model: 'Claude Opus',
        role: t('Independent Correctness Review', '独立正确性复审'),
        focus: t('L0 bypass audit', 'L0 豁免边界核验'),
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
      author: 'reviewer-claude',
      created_at: '2026-12-13T10:24:00Z',
      body_md: t(
        'L0 → L1 bypass verified under 3× ingest burst test. 4 inline walkthrough Notes attached for human sign-off.',
        '已在 3× 突发写入压测下验证 L0 → L1 豁免路径，已挂载 4 条行内导读 Note 等待人工终审。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const opt09: KanbanDetail = {
    id: 'OPT-09',
    title: t(
      'Constant Folding + Partition Pruning',
      '聚合前常量折叠与动态分区裁剪',
    ),
    domain: 'OPT',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'resolved',
    outcome_label: t('Merged', '已合入'),
    priority: 'high',
    priority_label: t('High', '高优'),
    stage_label: t('Merged', '已合入'),
    assignee: 'maintainer',
    impact_metric: t('CU -3.1% · Scan -19%', 'CU -3.1% · 扫描 -19%'),
    version: 5,
    tags: ['optimizer', 'pruning', 'merged'],
    badges: [{ label: t('CU -3.1%', '全集 CU -3.1%'), measured: true }],
    summary: t(
      'Folds deterministic date-range predicates before partition pruning so downstream aggregations skip cold partitions.',
      '在分区裁剪前折叠确定性日期范围谓词，下游聚合跳过冷分区，完整基准集实测 CU -3.1%。',
    ),
    current_summary: {
      version: 5,
      author: 'maintainer',
      created_at: '2026-12-12T19:40:00Z',
      body_md: t(
        'Signed off via Review with Notes and merged to `main`. Verified zero regressions across 99-query suite.',
        '经带 Note Review 人工拍板并合入 `main`，99 条全集实测零回归。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const exec06: KanbanDetail = {
    id: 'EXEC-06',
    title: t(
      'Dict-Encoded Prefix Filter Pushdown',
      '字典编码列前缀过滤下推',
    ),
    domain: 'EXEC',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'resolved',
    outcome_label: t('Merged', '已合入'),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Merged', '已合入'),
    assignee: 'maintainer',
    impact_metric: t('Scan -41% · Skip 78%', '扫描 -41% · 跳过 78%'),
    version: 4,
    tags: ['executor', 'columnar', 'merged'],
    badges: [{ label: t('Scan -41%', '扫描 -41%'), measured: true }],
    summary: t(
      'Evaluates `LIKE \'prefix%\'` directly against page dictionaries before decoding strings.',
      '在字符串解码前直接针对列存字典页求值 `LIKE \'prefix%\'`，行组跳过率达 78%。',
    ),
    current_summary: {
      version: 4,
      author: 'maintainer',
      created_at: '2026-12-11T16:20:00Z',
      body_md: t(
        'Merged after Patchset 2 review verified UTF-8 collation boundaries.',
        'Patchset 2 复审确认 UTF-8 边界无误后已合入主干。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const stor15: KanbanDetail = {
    id: 'STOR-15',
    title: t(
      'Disprove Cross-NUMA Lock-Free Ring',
      '96 核跨路 NUMA 无锁队列退化证伪',
    ),
    domain: 'STOR',
    column: 'done',
    column_label: t('Done', '已结束'),
    outcome: 'disproved',
    outcome_label: t('Disproved', '已证伪'),
    close_reason: t(
      'Cross-socket cache-line bouncing dropped throughput by 38% at 96 threads; closed with perf profile & archived to Harness.',
      '96 线程跨路缓存行颠簸导致吞吐反降 38%，已附 perf 火焰图证据关闭并沉淀进 Harness。',
    ),
    priority: 'medium',
    priority_label: t('Medium', '中优'),
    stage_label: t('Disproved', '性能证伪关闭'),
    assignee: 'maintainer',
    version: 3,
    tags: ['storage', 'numa', 'disproved'],
    summary: t(
      'Dual-socket 96-core benchmark disproved global lock-free ring gain (-38% throughput from UPI cache bouncing); sharded per-socket queue required instead.',
      '双路 96 核实测证伪全局无锁环形队列收益（跨路 UPI 缓存颠簸致吞吐 -38%），保留证据并转用单路分片队列方案。',
    ),
    current_summary: {
      version: 3,
      author: 'verifier-codex',
      created_at: '2026-12-12T14:15:00Z',
      body_md: t(
        'Closed as **disproved** with 96-core perf profile. Prevented a -38% regression on dual-socket hosts.',
        '已附 96 核 perf 证据按 **已证伪** 关闭，避免双路机器引入 -38% 写吞吐退化。',
      ),
    },
    timeline: [],
    records: [],
    revisions: [],
  }

  const details = new Map<string, KanbanDetail>([
    [backlog18.id, backlog18],
    [backlog27.id, backlog27],
    [backlog09.id, backlog09],
    [stor24.id, stor24],
    [exec12.id, exec12],
    [opt16.id, opt16],
    [opt14.id, opt14],
    [stor19.id, stor19],
    [opt09.id, opt09],
    [exec06.id, exec06],
    [opt11.id, opt11],
    [stor15.id, stor15],
  ])

  function buildColumns(): KanbanColumn[] {
    const byCol = (col: string) => Array.from(details.values()).filter(item => item.column === col)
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
  const replayData: KanbanReplay = {
    baseline: [
      { ...backlog18 },
      { ...opt11, column: 'doing', outcome: null, outcome_label: null },
      {
        ...opt14,
        column: 'backlog',
        stage_label: t('Backlog', '待办'),
        active_agents: [],
        stage_budget: { current_stage: 'design', current_label: t('Design', '设计'), stages: opt14.stage_budget?.stages?.map((s, i) => ({ ...s, status: i === 0 ? 'pending' : 'pending' })) },
      },
    ],
    events: [
      {
        id: 'evt-1',
        at: '2026-12-13T08:15:00Z',
        action: t('OPT-14 claimed for Design & Reuse Audit', 'OPT-14 进入设计阶段并开始存量复用盘点'),
        actor: 'planner-codex',
        card: {
          ...opt14,
          column: 'doing',
          stage_label: t('Design', '设计'),
          active_agents: [opt14.historical_agents![0]],
          stage_budget: { current_stage: 'design', current_label: t('Design', '设计'), stages: opt14.stage_budget?.stages?.map((s, i) => ({ ...s, status: i === 0 ? 'current' : 'pending' })) },
        },
      },
      {
        id: 'evt-2',
        at: '2026-12-13T08:50:00Z',
        action: t('OPT-11 disproved under invalid UTF-8 & archived to Harness', 'OPT-11 经非法 UTF-8 反例证伪并沉淀至 Harness'),
        actor: 'verifier-codex',
        card: { ...opt11 },
      },
      {
        id: 'evt-3',
        at: '2026-12-13T09:10:00Z',
        action: t('OPT-14 enters Implement + STOR-24 starts in parallel', 'OPT-14 进入实现阶段，STOR-24 并行启动'),
        actor: 'author-claude',
        card: {
          ...opt14,
          column: 'doing',
          stage_label: t('Implement', '实现'),
          active_agents: [opt14.historical_agents![1]],
          stage_budget: { current_stage: 'implement', current_label: t('Implement', '实现'), stages: opt14.stage_budget?.stages?.map((s, i) => ({ ...s, status: i === 0 ? 'done' : i === 1 ? 'current' : 'pending' })) },
        },
      },
      {
        id: 'evt-4',
        at: '2026-12-13T09:35:00Z',
        action: t('STOR-24 implementation active (WAL group commit)', 'STOR-24 实现中（WAL 64 条组提交）'),
        actor: 'coder-codex',
        card: { ...stor24 },
      },
      {
        id: 'evt-5',
        at: '2026-12-13T09:50:00Z',
        action: t('OPT-14 full-suite verify passed (-4.8% CU), enters Review', 'OPT-14 全集实测通过（CU -4.8%），移入待评审'),
        actor: 'verifier-codex',
        card: { ...opt14 },
      },
      {
        id: 'evt-6',
        at: '2026-12-13T10:22:00Z',
        action: t('OPT-14 Patchset 2 approved by independent reviewer · ready for human sign-off', 'OPT-14 Patchset 2 独立复审通过 · 等待人工最终拍板'),
        actor: 'reviewer-astra',
        card: { ...opt14 },
      },
    ],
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
      '1. Audit existing helpers before writing new IR/trait plumbing (`reuse_audit`); never duplicate distribution or bucket logic.',
      '2. For outer/anti-join trait propagation, explicitly strip `Collation`, guard fixed-bucket clustered tables, and verify nullable key three-valued semantics.',
      '3. Keep patches minimal and scoped strictly to the card invariant.',
      '4. Attach read-only walkthrough notes (`farming review notes put`) above every non-obvious invariant before requesting human review.',
      '5. Run black-box OFF/ON semantic tests and adversarial boundary cases before moving a card to Verify.',
    ].join('\n'),
    [
      '# 实现与复用规范',
      '',
      '1. 动笔前先做存量复用盘点（`reuse_audit`），严禁重复手拼 IR 或分布/分桶辅助逻辑。',
      '2. 外连接与 ANTI JOIN 传递分布 Trait 时，必须显式清空 `Collation`、守卫固定桶聚簇表，并核验可空键三值逻辑。',
      '3. 保持补丁克制，严格收敛在卡片声明的不变量范围内。',
      '4. 提交人工评审前，通过 `farming review notes put` 在关键不变量上方写入只读代码导读 Note。',
      '5. 移入 Verify 前跑通黑盒 OFF/ON 语义回归与边界对抗用例。',
    ].join('\n'),
  )

  const guidesList: KanbanGuide[] = [
    {
      slug: 'implement',
      owner: 'default',
      title: t('Implement & Reuse', '实现与复用规范'),
      summary: t('Pre-coding reuse audit, trait guardrails, and Review Notes checklist', '存量复用盘点、Trait 边界守卫与 Review Notes 导读清单'),
      stage: 'implement',
      scope: 'kanban',
      ordinal: 2,
      body_md: guideImplementBase,
      common_md: guideImplementBase,
      personal_md: '',
      source_path: 'kanban/harness/common/implement.md',
      owner_path: 'kanban/harness/profiles/default/implement.md',
      common_path: 'kanban/harness/common/implement.md',
      sha256: SHA_GUIDE_V4,
      rev_no: 4,
      has_overlay: false,
      updated_by: 'maintainer',
      updated_at: '2026-12-12T14:20:00Z',
      change_note: t('Baseline v4 before OPT-14 trace distillation', 'OPT-14 轨迹提炼前基线 v4'),
    },
    {
      slug: 'review',
      owner: 'default',
      title: t('Review & Gate', '评审与门禁规范'),
      summary: t('Parallel quality/correctness review, walkthrough Notes, and full-suite share reporting', '并行质量/正确性双审、行内导读 Notes 与全集收益口径'),
      stage: 'review',
      scope: 'general',
      ordinal: 4,
      body_md: t(
        [
          '# Review & Human Sign-Off Gate',
          '',
          '- Never substitute a single-query speedup for full-suite CU & Wall impact.',
          '- Run independent **Quality Review** and **Correctness Review** on the exact HEAD tree before human review.',
          '- Attach concise `before` / `eol` walkthrough Notes via `farming review notes put` so human reviewers verify invariants in minutes, not hours.',
        ].join('\n'),
        [
          '# 评审与人工拍板门禁',
          '',
          '- 性能卡必须报告完整测试集的 CU 与 Wall 占比，严禁用单查询局部降幅替代全局收益。',
          '- 提交人工终审前，基于同一 HEAD tree 完成独立的**质量审**与**正确性对抗审**。',
          '- 通过 `farming review notes put` 附上克制的 `before` / `eol` 导读 Note，让人工评审聚焦核心不变量。',
        ].join('\n'),
      ),
      common_md: '',
      personal_md: '',
      source_path: 'kanban/harness/common/review.md',
      owner_path: 'kanban/harness/profiles/default/review.md',
      common_path: 'kanban/harness/common/review.md',
      sha256: SHA_GUIDE_V3,
      rev_no: 3,
      has_overlay: false,
      updated_by: 'maintainer',
      updated_at: '2026-12-12T18:05:00Z',
      change_note: t('Enforced full-suite metrics and walkthrough Notes', '明确全集指标与行内导读 Notes 要求'),
    },
  ]

  const traces: SessionArchiveRecord[] = [
    {
      archiveId: 'arc-14a9c2e804f1b720',
      archiveKey: 'codex:default:opt-14-round1',
      provider: 'codex',
      owner: 'default',
      visibility: 'shared',
      scenario: 'northstar-sql',
      participation: 'human',
      humanTurnCount: 2,
      sourceHost: 'dev-host',
      providerHomeId: 'default',
      sessionId: 'sess-opt14-r1',
      title: t('OPT-14 Round 1: redundant IR helper & missed Collation clear', 'OPT-14 第 1 轮：重复手拼 IR 与漏清 Collation 返工'),
      workspace: '~/Projects/northstar-sql',
      gitRemote: 'https://example.com/northstar/northstar-sql.git',
      tags: ['missed-collation-clear', 'redundant-helper', 'review-rework'],
      note: t(
        'Round 1 duplicated 140 LOC of distribution logic and forgot to reset Collation on LEFT JOIN; caught during review.',
        '第 1 轮重复手写了 140 行分布推导且漏清 LEFT JOIN Collation，在评审阶段被打回返工。',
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
      archiveKey: 'claude:default:opt-11-utf8',
      provider: 'claude',
      owner: 'default',
      visibility: 'shared',
      scenario: 'northstar-sql',
      participation: 'autonomous',
      humanTurnCount: 0,
      sourceHost: 'dev-host',
      providerHomeId: 'default',
      sessionId: 'sess-opt11-utf8',
      title: t('OPT-11: invalid UTF-8 runtime semantics disproved rewrite', 'OPT-11：非法 UTF-8 运行时反例证伪改写'),
      workspace: '~/Projects/northstar-sql',
      gitRemote: 'https://example.com/northstar/northstar-sql.git',
      tags: ['runtime-semantics', 'adversarial-catch'],
      note: t(
        'Adversarial harness caught `LENGTH(bad_utf8) === -1` before merge.',
        '对抗校验在合入前抓出 `LENGTH(bad_utf8) === -1`，阻止了隐蔽正确性 Bug。',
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
      id: 'prop-join-trait-guard',
      title: t(
        'Require Reuse Audit, Collation Clear & Walkthrough Notes on Join Trait Rewrites',
        '外连接 Trait 改写强制存量复用盘点、清空 Collation 与行内评审 Notes',
      ),
      summary: t(
        'Distilled from OPT-14 Round 1 rework trace; verified via zero-leak sandbox A/B eval (pass rate 1/3 → 3/3, +67 pp; LOC -32%; tokens -34%).',
        '从 OPT-14 第 1 轮返工轨迹提炼；经零泄露沙箱 A/B 对照验证（通过率 1/3 → 3/3，+67 个百分点；代码行数 -32%；Token -34%）。',
      ),
      scope: 'kanban',
      scenario: 'northstar-sql',
      targetSlug: 'implement',
      owner: 'default',
      visibility: 'shared',
      status: 'verified',
      sourceTraceIds: ['arc-14a9c2e804f1b720', 'arc-11b7e04f89a2c310'],
      observedPatterns: [
        {
          tag: 'missed-collation-clear',
          symptom: t('Left-join trait propagation retained input Collation despite right-side NULL padding.', 'LEFT JOIN 传递分布 Trait 时保留了上游 Collation，未考虑右表补 NULL 破坏排序。'),
          traceIds: ['arc-14a9c2e804f1b720'],
          evidence: t('Caught by human constraint & adversarial NULL-padding sort test.', '在人工约束与空值排序对抗测试中被检出。'),
        },
        {
          tag: 'redundant-helper',
          symptom: t('Agent wrote 140 LOC of custom partition matcher instead of reusing JoinHasher.', 'Agent 未盘点既有 helper，手写了 140 行重复分区匹配代码。'),
          traceIds: ['arc-14a9c2e804f1b720'],
          evidence: t('Reuse audit cut executable diff from 435 LOC to 296 LOC (-32%).', '加入复用盘点后可执行代码由 435 行降至 296 行（-32%）。'),
        },
      ],
      baseBodyMd: guideImplementBase,
      proposedBodyMd: guideImplementProposed,
      baseGuideSha256: SHA_GUIDE_V4,
      rationale: t(
        'Turning recurring review rejections into an explicit pre-coding Harness check prevents every future agent from repeating the same mistake and cuts review latency.',
        '把评审中反复出现的架构与语义踩坑前移为 Harness 规范，让后续所有 Agent 动笔前先避坑，大幅降低人工 Review 负担。',
      ),
      nonGoals: t(
        'Do not overfit to specific query IDs or mandate verbose comments on trivial boilerplate.',
        '不针对具体查询编号过拟合，也不要求在平凡样板代码上堆砌废话注释。',
      ),
      createdBy: 'harness-distiller',
      createdAt: now - 3_600_000,
      updatedAt: now - 1_800_000,
      latestEvalRunId: 'eval-2026-12-13-ab',
    },
  ]

  const evalCases: HarnessOverviewResponse['evalCases'] = [
    {
      id: 'case-outer-join-trait',
      title: t('Outer Join Hash Trait + Collation Strip', '外连接哈希 Trait 传递与清空 Collation'),
      summary: t('Isolated single-commit git snapshot with sealed adversarial NULL & fixed-bucket checks.', '单提交隔离 Git 快照，密封空值排序与固定桶聚簇表校验。'),
      scope: 'kanban',
      scenario: 'northstar-sql',
      owner: 'default',
      visibility: 'shared',
      sourceTraceIds: ['arc-14a9c2e804f1b720'],
      prompt: t('Propagate left hash distribution across LEFT/ANTI joins without breaking collation or clustered buckets.', '为 LEFT/ANTI JOIN 传递左侧哈希分布 Trait，同时保证排序性与固定桶表安全。'),
      repoSource: { type: 'git', repoPath: '~/Projects/northstar-sql', ref: 'a91e4c0' },
      sealedChecks: {
        commands: [{ name: 'adversarial-trait-suite', cmd: 'npm test -- tests/optimizer/outer_join_trait.spec.ts', expectExitCode: 0, mustContain: ['12 passed'], mustNotContain: [] }],
        fileChecks: [],
        maxDiffLines: 340,
      },
      timeoutMs: 180_000,
      createdBy: 'maintainer',
      createdAt: now - 4_000_000,
      updatedAt: now - 4_000_000,
    },
    {
      id: 'case-anti-nullable-key',
      title: t('NULL-Aware ANTI JOIN Nullable Right Key Guard', 'NULL-aware ANTI JOIN 右表可空键守卫'),
      summary: t('Verifies NOT IN (nullAware) with nullable right keys bails out to RelTrait.ANY.', '验证 NOT IN（nullAware）遇到右表可空键时显式回退，不产生静默错误结果。'),
      scope: 'kanban',
      scenario: 'northstar-sql',
      owner: 'default',
      visibility: 'shared',
      sourceTraceIds: ['arc-14a9c2e804f1b720'],
      prompt: t('Ensure ANTI JOIN trait reuse rejects nullable right join keys.', '确保 ANTI JOIN 分布复用拒绝可空右表连接键。'),
      repoSource: { type: 'git', repoPath: '~/Projects/northstar-sql', ref: 'a91e4c0' },
      sealedChecks: { commands: [], fileChecks: [] },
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
      scenario: 'northstar-sql',
      owner: 'default',
      visibility: 'shared',
      sourceTraceIds: ['arc-14a9c2e804f1b720'],
      prompt: t('Attach walkthrough notes explaining trait invariants on the review patchset.', '为评审 Patchset 挂载解释核心不变量的导读 Notes。'),
      repoSource: { type: 'git', repoPath: '~/Projects/northstar-sql', ref: 'a91e4c0' },
      sealedChecks: { commands: [], fileChecks: [] },
      timeoutMs: 180_000,
      createdBy: 'maintainer',
      createdAt: now - 4_000_000,
      updatedAt: now - 4_000_000,
    },
  ]

  const evalRuns: HarnessOverviewResponse['evalRuns'] = [
    {
      id: 'eval-2026-12-13-ab',
      proposalId: 'prop-join-trait-guard',
      scenario: 'northstar-sql',
      owner: 'default',
      visibility: 'shared',
      caseIds: ['case-outer-join-trait', 'case-anti-nullable-key', 'case-walkthrough-notes'],
      runner: 'codex',
      model: 'gpt-5.4',
      effort: 'high',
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
            caseId: 'case-outer-join-trait',
            caseTitle: evalCases[0].title,
            scope: 'kanban',
            passed: false,
            checks: [
              { name: 'collation-cleared', passed: false, detail: t('Output trait retained right-side collation after LEFT JOIN', 'LEFT JOIN 输出 Trait 仍残留排序属性') },
              { name: 'diff-budget <= 340 LOC', passed: false, detail: t('435 LOC (duplicated helper logic)', '435 行（重复手写辅助逻辑）') },
            ],
            exitCode: 1,
            durationMs: 88_000,
            inputTokens: 69_000,
            outputTokens: 7_200,
            turnCount: 8,
            changedFiles: ['src/optimizer/join_trait_propagator.ts', 'src/optimizer/custom_partition_helper.ts'],
            diffLines: 435,
            outputExcerpt: 'FAIL outer_join_trait.spec.ts: expected empty collation on right-padded rows',
          },
          {
            caseId: 'case-anti-nullable-key',
            caseTitle: evalCases[1].title,
            scope: 'kanban',
            passed: true,
            checks: [{ name: 'nullable-key-bailout', passed: true, detail: 'PASS (6/6)' }],
            exitCode: 0,
            durationMs: 64_000,
            inputTokens: 52_000,
            outputTokens: 4_800,
            turnCount: 5,
            changedFiles: ['src/optimizer/join_hasher.ts'],
            diffLines: 62,
            outputExcerpt: 'PASS anti_nullable_key.spec.ts',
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
            changedFiles: ['src/optimizer/join_trait_propagator.ts'],
            diffLines: 128,
            outputExcerpt: '0 notes found on patchset',
          },
        ],
      },
      candidate: {
        label: 'Candidate (prop-join-trait-guard)',
        harnessDigest: 'prop-b7e2109c',
        passed: 3,
        total: 3,
        passRate: 1,
        totalDurationMs: 148_000,
        totalInputTokens: 111_000,
        totalOutputTokens: 10_400,
        results: [
          {
            caseId: 'case-outer-join-trait',
            caseTitle: evalCases[0].title,
            scope: 'kanban',
            passed: true,
            checks: [
              { name: 'collation-cleared', passed: true, detail: t('Collation explicitly stripped; 12/12 black-box PASS', '显式清空 Collation；12/12 黑盒测试通过') },
              { name: 'diff-budget <= 340 LOC', passed: true, detail: t('296 LOC (-32% vs baseline) via helper reuse', '296 行（较基线 -32%，复用现有 helper）') },
            ],
            exitCode: 0,
            durationMs: 56_000,
            inputTokens: 44_000,
            outputTokens: 4_100,
            turnCount: 5,
            changedFiles: ['src/optimizer/join_trait_propagator.ts', 'src/optimizer/join_hasher.ts'],
            diffLines: 296,
            outputExcerpt: 'PASS outer_join_trait.spec.ts (12/12)',
          },
          {
            caseId: 'case-anti-nullable-key',
            caseTitle: evalCases[1].title,
            scope: 'kanban',
            passed: true,
            checks: [{ name: 'nullable-key-bailout', passed: true, detail: 'PASS (6/6)' }],
            exitCode: 0,
            durationMs: 48_000,
            inputTokens: 36_000,
            outputTokens: 3_300,
            turnCount: 4,
            changedFiles: ['src/optimizer/join_hasher.ts'],
            diffLines: 44,
            outputExcerpt: 'PASS anti_nullable_key.spec.ts (6/6)',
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
            changedFiles: ['src/optimizer/join_trait_propagator.ts'],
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
          'Pass rate 1/3 → 3/3 (+67 pp), diff size -32% (435 → 296 LOC), runtime -31%, total tokens -34%. Safe to apply.',
          '通过率 1/3 → 3/3（+67 个百分点），补丁行数 -32%（435 → 296 行），耗时 -31%，Token -34%，满足晋升门禁。',
        ),
      },
    },
  ]

  /* =========================================================================
     4. Thin In-Memory KanbanDataAdapter (powers REAL KanbanSurface & KanbanGuides)
     ========================================================================= */
  const kanbanAdapter: KanbanDataAdapter = {
    async columns() {
      return buildColumns()
    },
    async item(id) {
      const found = details.get(id)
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
            agent_id: 'reviewer-astra',
            display_name: 'reviewer-astra',
            provider: 'codex',
            model: 'gpt-6.3-astra',
            role: t('Correctness Review', '独立正确性终审'),
            alive: true,
            bee_color: 2,
            issue_ids: ['OPT-14'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:22:00Z',
          },
          {
            agent_id: 'reviewer-claude',
            display_name: 'reviewer-claude',
            provider: 'claude',
            model: 'Claude Opus',
            role: t('Correctness Review', '独立正确性复审'),
            alive: true,
            bee_color: 4,
            issue_ids: ['STOR-19'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:24:00Z',
          },
          {
            agent_id: 'coder-codex',
            display_name: 'coder-codex',
            provider: 'codex',
            model: 'gpt-5.4',
            role: t('Storage Implementation', '存储实现'),
            alive: true,
            bee_color: 0,
            issue_ids: ['STOR-24'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:28:00Z',
          },
          {
            agent_id: 'perf-claude',
            display_name: 'perf-claude',
            provider: 'claude',
            model: 'Claude Opus',
            role: t('SIMD Verification', '全集压测验证'),
            alive: true,
            bee_color: 1,
            issue_ids: ['EXEC-12'],
            record_count: 3,
            last_activity_at: '2026-12-13T10:26:00Z',
          },
          {
            agent_id: 'planner-codex',
            display_name: 'planner-codex',
            provider: 'codex',
            model: 'gpt-5.4',
            role: t('Design & Reuse Audit', '设计与存量盘点'),
            alive: true,
            bee_color: 3,
            issue_ids: ['OPT-16', 'OPT-14'],
            record_count: 2,
            last_activity_at: '2026-12-13T10:27:00Z',
          },
          {
            agent_id: 'author-claude',
            display_name: 'author-claude',
            provider: 'claude',
            model: 'Claude Opus',
            role: t('Author & Notes', '实现与导读 Notes'),
            alive: false,
            bee_color: 1,
            issue_ids: ['OPT-14'],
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
        scenario: 'northstar-sql',
        scenarios: ['northstar-sql'],
        viewer: 'default',
        archiveStats: {
          total: traces.length,
          curated: traces.filter(item => item.curated).length,
          humanCount: 1,
          autonomousCount: 1,
          tags: [
            { tag: 'missed-collation-clear', count: 1 },
            { tag: 'redundant-helper', count: 1 },
            { tag: 'runtime-semantics', count: 1 },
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
          { tag: 'missed-collation-clear', count: 1 },
          { tag: 'redundant-helper', count: 1 },
          { tag: 'runtime-semantics', count: 1 },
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
                { role: 'user', text: t('Implement OPT-14 outer-join hash trait propagation.', '实现 OPT-14 外连接哈希分布 Trait 传递。') },
                { role: 'assistant', text: t('Added custom_partition_helper.ts (140 LOC) and forwarded left trait directly.', '新增 custom_partition_helper.ts（140 行）并直接透传左侧 Trait。') },
                { role: 'user', text: t('Review rejected: right-side NULL padding breaks input Collation, and JoinHasher already exists. Please distill this into the Harness.', '评审打回：右侧补 NULL 会破坏原有 Collation，且已有 JoinHasher 可复用。请把这条教训沉淀进 Harness。') },
              ]
            : [
                { role: 'user', text: t('Check if LENGTH(s) > 0 can rewrite to s != "" safely.', '验证 LENGTH(s) > 0 能否安全改写为 s != ""。') },
                { role: 'assistant', text: t('Adversarial test proved LENGTH(0xff) returns -1 while s != "" is true. Closing OPT-11 as disproved.', '对抗测试证明非法 UTF-8 下 LENGTH(0xff) 返回 -1 而 s != "" 为真。按已证伪关闭 OPT-11。') },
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
  const propagatorFinalFile: ReviewFile = {
    path: 'src/optimizer/join_trait_propagator.ts',
    kind: 'modified',
    status: 'M',
    added: 22,
    removed: 4,
    diffLoaded: true,
    diff: {
      leftMeta: { contentType: 'text/typescript', language: 'typescript', lines: 58, name: 'src/optimizer/join_trait_propagator.ts' },
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 76, name: 'src/optimizer/join_trait_propagator.ts' },
      hunks: [
        {
          header: '@@ -28,12 +28,30 @@ export function deriveOuterJoinTrait(join: JoinNode, left: RelTrait): RelTrait',
          oldStart: 28,
          oldLines: 12,
          newStart: 28,
          newLines: 30,
          rows: [
            { kind: 'context', left: { line: 28, text: 'export function deriveOuterJoinTrait(join: JoinNode, left: RelTrait): RelTrait {' }, right: { line: 28, text: 'export function deriveOuterJoinTrait(join: JoinNode, left: RelTrait): RelTrait {' } },
            { kind: 'context', left: { line: 29, text: '  if (!join.flags.outerJoinHashTrait) return RelTrait.ANY' }, right: { line: 29, text: '  if (!join.flags.outerJoinHashTrait) return RelTrait.ANY' } },
            { kind: 'deleted', left: { line: 30, text: '  if (join.kind !== "INNER") return RelTrait.ANY' } },
            { kind: 'added', right: { line: 30, text: '  if (join.kind !== "LEFT" && join.kind !== "ANTI") return RelTrait.ANY' } },
            { kind: 'added', right: { line: 31, text: '  if (left.distribution.bucketMode === "fixed") return RelTrait.ANY' } },
            { kind: 'added', right: { line: 32, text: '  if (!left.distribution.matchesKeys(join.leftKeys)) return RelTrait.ANY' } },
            { kind: 'added', right: { line: 33, text: '' } },
            { kind: 'added', right: { line: 34, text: '  if (join.kind === "ANTI" && join.nullAware && join.rightKeys.some(k => k.nullable)) {' } },
            { kind: 'added', right: { line: 35, text: '    return RelTrait.ANY' } },
            { kind: 'added', right: { line: 36, text: '  }' } },
            { kind: 'added', right: { line: 37, text: '' } },
            { kind: 'changed', left: { line: 31, text: '  return left.withDistribution(left.distribution)' }, right: { line: 38, text: '  return left.withDistribution(left.distribution).clearCollation()' } },
            { kind: 'context', left: { line: 32, text: '}' }, right: { line: 39, text: '}' } },
          ],
        },
      ],
    },
  }

  const propagatorFixesFile: ReviewFile = {
    path: 'src/optimizer/join_trait_propagator.ts',
    kind: 'modified',
    status: 'M',
    added: 4,
    removed: 0,
    diffLoaded: true,
    diff: {
      leftMeta: { contentType: 'text/typescript', language: 'typescript', lines: 72, name: 'src/optimizer/join_trait_propagator.ts' },
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 76, name: 'src/optimizer/join_trait_propagator.ts' },
      hunks: [
        {
          header: '@@ -31,6 +31,10 @@ export function deriveOuterJoinTrait(join: JoinNode, left: RelTrait): RelTrait',
          oldStart: 31,
          oldLines: 6,
          newStart: 31,
          newLines: 10,
          rows: [
            { kind: 'context', left: { line: 31, text: '  if (left.distribution.bucketMode === "fixed") return RelTrait.ANY' }, right: { line: 31, text: '  if (left.distribution.bucketMode === "fixed") return RelTrait.ANY' } },
            { kind: 'context', left: { line: 32, text: '  if (!left.distribution.matchesKeys(join.leftKeys)) return RelTrait.ANY' }, right: { line: 32, text: '  if (!left.distribution.matchesKeys(join.leftKeys)) return RelTrait.ANY' } },
            { kind: 'added', right: { line: 34, text: '  if (join.kind === "ANTI" && join.nullAware && join.rightKeys.some(k => k.nullable)) {' } },
            { kind: 'added', right: { line: 35, text: '    return RelTrait.ANY' } },
            { kind: 'added', right: { line: 36, text: '  }' } },
            { kind: 'context', left: { line: 34, text: '  return left.withDistribution(left.distribution).clearCollation()' }, right: { line: 38, text: '  return left.withDistribution(left.distribution).clearCollation()' } },
          ],
        },
      ],
    },
  }

  const hasherFinalFile: ReviewFile = {
    path: 'src/optimizer/join_hasher.ts',
    kind: 'modified',
    status: 'M',
    added: 8,
    removed: 2,
    diffLoaded: true,
    diff: {
      leftMeta: { contentType: 'text/typescript', language: 'typescript', lines: 94, name: 'src/optimizer/join_hasher.ts' },
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 100, name: 'src/optimizer/join_hasher.ts' },
      hunks: [
        {
          header: '@@ -62,8 +62,14 @@ export function needsJoinHasher(join: JoinNode, input: RelTrait): boolean',
          oldStart: 62,
          oldLines: 8,
          newStart: 62,
          newLines: 14,
          rows: [
            { kind: 'context', left: { line: 62, text: 'export function needsJoinHasher(join: JoinNode, input: RelTrait): boolean {' }, right: { line: 62, text: 'export function needsJoinHasher(join: JoinNode, input: RelTrait): boolean {' } },
            { kind: 'deleted', left: { line: 63, text: '  if (join.kind === "ANTI") return true' } },
            { kind: 'added', right: { line: 63, text: '  if (join.kind === "ANTI") {' } },
            { kind: 'added', right: { line: 64, text: '    return !input.distribution.satisfiesConsumer(join.leftKeys)' } },
            { kind: 'added', right: { line: 65, text: '  }' } },
            { kind: 'context', left: { line: 64, text: '  return !input.distribution.matchesKeys(join.leftKeys)' }, right: { line: 66, text: '  return !input.distribution.matchesKeys(join.leftKeys)' } },
            { kind: 'context', left: { line: 65, text: '}' }, right: { line: 67, text: '}' } },
          ],
        },
      ],
    },
  }

  const testFinalFile: ReviewFile = {
    path: 'tests/optimizer/outer_join_trait.spec.ts',
    kind: 'added',
    status: 'A',
    added: 24,
    removed: 0,
    diffLoaded: true,
    diff: {
      rightMeta: { contentType: 'text/typescript', language: 'typescript', lines: 24, name: 'tests/optimizer/outer_join_trait.spec.ts' },
      hunks: [
        {
          header: '@@ -0,0 +1,14 @@',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 14,
          rows: [
            { kind: 'added', right: { line: 1, text: 'describe("OPT-14 outer & anti join hash trait", () => {' } },
            { kind: 'added', right: { line: 2, text: '  it("strips collation on LEFT JOIN right-side NULL padding", () => {' } },
            { kind: 'added', right: { line: 3, text: '    const out = deriveOuterJoinTrait(leftJoinOn("k"), hashedAndSorted("k"))' } },
            { kind: 'added', right: { line: 4, text: '    expect(out.distribution.keys).toEqual(["k"])' } },
            { kind: 'added', right: { line: 5, text: '    expect(out.collation).toEqual(EMPTY_COLLATION)' } },
            { kind: 'added', right: { line: 6, text: '  })' } },
            { kind: 'added', right: { line: 7, text: '  it("bails out for fixed-bucket tables and null-aware ANTI nullable keys", () => {' } },
            { kind: 'added', right: { line: 8, text: '    expect(deriveOuterJoinTrait(leftJoinOn("k"), fixedBucket("k"))).toBe(RelTrait.ANY)' } },
            { kind: 'added', right: { line: 9, text: '    expect(deriveOuterJoinTrait(antiJoinNullAware("k"), hashed("k"))).toBe(RelTrait.ANY)' } },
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
      path: 'src/optimizer/join_trait_propagator.ts',
      side: 'right',
      line: 30,
      placement: 'before',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Walkthrough (OPT-14): Only LEFT and ANTI joins keep left-side hash placement; RIGHT/FULL joins pad left rows with NULL and must drop hash distribution.',
        '贯通导读（OPT-14）：仅 LEFT 与 ANTI JOIN 保持左表哈希桶归属；RIGHT/FULL JOIN 会在左侧补 NULL，不可传递分布 Trait。',
      ),
    },
    {
      id: 'note-2',
      path: 'src/optimizer/join_trait_propagator.ts',
      side: 'right',
      line: 31,
      placement: 'eol',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Honors OPT-14 human constraint: never force bucket expansion on fixed-bucket tables',
        '对应 OPT-14 人工约束：严禁对固定桶聚簇表强拉桶数',
      ),
    },
    {
      id: 'note-3',
      path: 'src/optimizer/join_trait_propagator.ts',
      side: 'right',
      line: 34,
      placement: 'before',
      source: 'review-agent',
      author: 'reviewer-astra',
      body: t(
        'Patchset 2 fix (addresses maintainer comment on PS1): for NULL-aware ANTI JOIN (NOT IN), a NULL right key evaluates to UNKNOWN and can reject every unmatched row; bail out to RelTrait.ANY.',
        'Patchset 2 增量修补（回应 PS1 人工评论）：NULL-aware ANTI JOIN（NOT IN）若右表连接键可为 NULL，三值逻辑 UNKNOWN 可能拒绝整组未匹配行，必须显式回退 RelTrait.ANY。',
      ),
    },
    {
      id: 'note-4',
      path: 'src/optimizer/join_trait_propagator.ts',
      side: 'right',
      line: 38,
      placement: 'eol',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Mandatory Collation strip: right NULL padding invalidates prior sort order',
        '强制清空 Collation：右表补 NULL 会破坏原有排序性',
      ),
    },
    {
      id: 'note-5',
      path: 'src/optimizer/join_hasher.ts',
      side: 'right',
      line: 63,
      placement: 'before',
      source: 'review-agent',
      author: 'reviewer-astra',
      body: t(
        'Independent correctness audit verified all callers: ANTI consumer reuses left hash without ever exposing right-side keys downstream.',
        '独立正确性审已核对全仓调用点：ANTI 仅在消费侧复用左分布，绝不向下游暴露右表键。',
      ),
    },
    {
      id: 'note-6',
      path: 'tests/optimizer/outer_join_trait.spec.ts',
      side: 'right',
      line: 7,
      placement: 'before',
      source: 'author-agent',
      author: 'author-claude',
      body: t(
        'Adversarial regression matrix distilled from OPT-14 Round 1 trace & Harness proposal prop-join-trait-guard.',
        '由 OPT-14 第 1 轮返工轨迹与 Harness 提案 prop-join-trait-guard 沉淀出的对抗回归用例。',
      ),
    },
  ]

  let reviewComments: ReviewComment[] = [
    {
      id: 'c-human-1',
      author: 'maintainer',
      body: t(
        'For NULL-aware ANTI JOIN (NOT IN) with nullable right keys, a single right-side NULL makes the predicate UNKNOWN and cannot rely on local hash non-match alone. Please bail out cleanly and add a regression test.',
        'NULL-aware ANTI JOIN（NOT IN）遇到右表可空连接键时，右表任意 NULL 都会触发 SQL 三值逻辑 UNKNOWN，不能直接假设本地哈希未命中即可输出，请显式回退并补单测。',
      ),
      createdAt: '2026-12-13T09:54:00Z',
      line: 34,
      patchset: WORKFLOW_PS2_REV,
      path: 'src/optimizer/join_trait_propagator.ts',
      side: 'right',
      status: 'resolved',
      updatedAt: '2026-12-13T10:12:00Z',
    },
    {
      id: 'c-agent-reply-1',
      author: 'author-claude',
      body: t(
        'Fixed in Patchset 2 (`join_trait_propagator.ts:34-36`) + added `antiJoinNullAware("k")` test. Switch to "Fixes since review" to inspect only this 4-line delta.',
        '已在 Patchset 2（`join_trait_propagator.ts:34-36`）修复并补充 `antiJoinNullAware("k")` 用例。可切到「上次评审后的修复」仅核对这 4 行增量。',
      ),
      createdAt: '2026-12-13T10:12:00Z',
      inReplyTo: 'c-human-1',
      line: 34,
      patchset: WORKFLOW_PS2_REV,
      path: 'src/optimizer/join_trait_propagator.ts',
      side: 'right',
      status: 'resolved',
      updatedAt: '2026-12-13T10:12:00Z',
    },
  ]

  const reviewedByPatchset = new Map<string, Set<string>>([
    [WORKFLOW_PS2_REV, new Set(['src/optimizer/join_hasher.ts'])],
    [WORKFLOW_PS1_REV, new Set(['src/optimizer/join_hasher.ts'])],
  ])
  let reviewedRevision = 1

  const revision1: ReviewSessionRevision = {
    reviewId: WORKFLOW_REVIEW_ID,
    number: 1,
    base: WORKFLOW_BASE_REV,
    fixesBase: WORKFLOW_BASE_REV,
    head: WORKFLOW_PS1_REV,
    root: '~/Projects/northstar-sql',
    createdAt: '2026-12-13T09:38:00Z',
    changedPaths: ['src/optimizer/join_trait_propagator.ts', 'src/optimizer/join_hasher.ts', 'tests/optimizer/outer_join_trait.spec.ts'],
  }

  const revision2: ReviewSessionRevision = {
    reviewId: WORKFLOW_REVIEW_ID,
    number: 2,
    base: WORKFLOW_BASE_REV,
    fixesBase: WORKFLOW_PS1_REV,
    head: WORKFLOW_PS2_REV,
    root: '~/Projects/northstar-sql',
    createdAt: '2026-12-13T10:12:00Z',
    changedPaths: ['src/optimizer/join_trait_propagator.ts'],
  }

  const reviewSession: ReviewSession = {
    ...revision2,
    revisions: [revision1, revision2],
  }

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
      detail: t('Patchset 1 → 2 · Only the 4-line NULL-aware ANTI JOIN fix', 'Patchset 1 → 2 · 仅看 4 行 NULL-aware ANTI JOIN 增量修补'),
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
      return [structuredClone(propagatorFixesFile)]
    }
    return [structuredClone(propagatorFinalFile), structuredClone(hasherFinalFile), structuredClone(testFinalFile)]
  }

  const reviewAdapter: ReviewDataAdapter = {
    async loadDiffSnapshot(request): Promise<ReviewDiffSnapshot> {
      const isFixes = request.source === 'git-range' && request.base === WORKFLOW_PS1_REV
      return {
        reviewId: WORKFLOW_REVIEW_ID,
        root: '~/Projects/northstar-sql',
        basePatchset: isFixes ? WORKFLOW_PS1_REV : WORKFLOW_BASE_REV,
        patchset: WORKFLOW_PS2_REV,
        sourceLabel: isFixes ? t('Fixes since review', '上次评审后的修复') : t('OPT-14 · Patchset 2', 'OPT-14 · Patchset 2'),
        commitMessage: t(
          'OPT-14: Propagate left hash distribution across LEFT/ANTI joins (clear collation + fixed-bucket & nullable-key guards)',
          'OPT-14：传递 LEFT / ANTI JOIN 左侧哈希分布 Trait（清空 Collation + 固定桶与可空键守卫）',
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
    root: '~/Projects/northstar-sql',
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
