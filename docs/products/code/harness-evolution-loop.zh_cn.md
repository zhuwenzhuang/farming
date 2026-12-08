# 会话归档与 Harness 自迭代闭环

> English version: [harness-evolution-loop.md](./harness-evolution-loop.md)

Farming 提供与具体业务仓库解耦、跨 Provider 通用的自迭代闭环，同时覆盖 **看板驱动开发（`scope: kanban`）** 与 **通用开发、代码评审及工具/Token 效率（`scope: general`）** 两类能力。

## 1. 架构与职责边界

1. **不可变会话归档（原始 Trace 存储）**
   - 独立存储于 `<configDir>/session-archives/`，与活跃 Provider Home 完全隔离，不污染日常会话列表，也不被后续续跑改写。
   - 忠实保留 `codex`、`agy`、`claude`、`opencode` 原始文件与极薄的 `manifest.json`，不维护脆弱的跨 Provider 统一事件流解析器。
   - 支持单条与批量（`--since`）上传、按 SHA-256 去重（相同文件 0 字节跳过）、JSONL 追加增量、二进制分块增量、仅所有者访问、标签与备注（复用 `session-curation`）、尽力而为的预览以及原始导出，便于 Agent 直接读取原始 trace。

2. **双作用域 Harness 与提炼提案**
   - Farming 看板 Harness 在 `common/` 与 `profiles/<owner>/` 下同时组合 `kanban` 阶段规范（`design`、`implement`、`verify`）与 `general` 通用规范（`general`、`review`）。
   - Agent 直接阅读归档后的原始 trace，对反馈与低效模式打标（`farming session archive tag`），并提交结构化的 `HarnessProposal` 提案（`draft -> verified -> applied | rejected`），显式记录 `sourceTraceIds`、`observedPatterns`、`rationale` 与防过拟合的 `nonGoals`。

3. **通用零泄漏沙箱验证**
   - 基于注册的 `SandboxEvalCase`（支持自包含 `fixture` 或单提交 `git archive` 快照），对 **基线（Baseline）** 与 **候选（Candidate）** Harness 执行 A/B 对照验证。
   - 隔离 `HOME` 与 Provider 状态目录，确保未来提交历史、历史会话与 `sealedChecks` 均不泄漏进被测工作区。
   - 遵循单一硬停止契约，超时即整进程组终止；运行结束后执行确定性 `sealedChecks`，记录通过率、耗时、Token 与 Diff 规模对比。
   - 仅当沙箱 A/B 判定为 `improved` 时，草稿提案自动推进为 `verified`。

4. **人类可观测 UI 与溯源**
   - 复用 **看板 → 研发规范** 弹窗，通过三个标签页呈现完整闭环：**规范章节**（同时展示 Kanban 与通用章节及变更溯源）、**提炼与反馈**（归档 Trace 统计、标签筛选、问题模式、提炼内容预览/Diff 与显式应用/拒绝操作）以及 **沙箱验证**（Baseline vs Candidate 通过率、耗时、Token 差值、结论与逐项检查明细）。
   - 应用提案时在规范 `change_note` 中自动写入提案 ID、来源 Trace ID 与验证 Run ID 并递增版本号；可随时恢复来源版本而不改动 Git 源文件。

## 2. 验收标准

- 单条、重复（0 字节跳过）、JSONL 追加增量与 `--since` 批量归档均保留字节一致的原始文件，且不修改活跃 Provider Home。
- 仅所有者权限生效，只读/访客令牌访问归档与 Harness 闭环接口返回 403。
- 零泄漏 `git` 沙箱仅暴露单提交工作区，不泄漏未来提交与 `sealedChecks`。
- 沙箱 A/B 验证准确区分基线与候选结果，更新提案状态，应用后在规范章节保留完整溯源。
- 浏览器 E2E 在 Light、Dark、Paper 三套主题下覆盖规范章节、提炼与反馈、沙箱验证及应用流转。
