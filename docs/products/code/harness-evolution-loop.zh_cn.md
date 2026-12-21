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

3. **基于快照的评测**
   - 基于注册的 `SandboxEvalCase`（支持自包含 `fixture` 或单提交 `git archive` 快照），对 **基线（Baseline）** 与 **候选（Candidate）** Harness 执行 A/B 对照验证。
   - 每组评测从独立的工作区快照和 Provider Home 开始，初始工作区不包含未来提交、历史会话或密封检查定义。
   - 仅凭耗时或输出 Token 下降判定改进时，两组必须通过全部用例。
   - 宿主机执行默认关闭，独立共享 Harness 服务始终拒绝执行。运维人员可以在启用认证的专用 Farming 实例上设置 `FARMING_HARNESS_ALLOW_HOST_EVAL=1`，用于评测可信用例和提案。评测进程和检查使用 Farming 服务用户的宿主机权限。
   - 遵循单一硬停止契约，超时即整进程组终止；运行结束后执行确定性 `sealedChecks`，记录通过率、耗时、Token 与 Diff 规模对比。
   - 仅当沙箱 A/B 判定为 `improved` 时，草稿提案自动推进为 `verified`。

4. **人类可观测 UI 与溯源**
   - 从看板打开 **Harness** 工作台。**轨迹**支持搜索、筛选和整理。**提炼与反馈**展示提案及其证据和差异。**沙箱验证**对比通过率、耗时、Token 和逐项检查结果。**研发规范**展示当前的看板与通用章节及其来源。
   - 应用提案时在规范 `change_note` 中自动写入提案 ID、来源 Trace ID 与验证 Run ID 并递增版本号；可随时恢复来源版本而不改动 Git 源文件。

### 试用性能优化样例

全新配置会加载五篇内置规范，轨迹、提案、评测用例和运行记录均为空。如果 `<configDir>/kanban/harness/` 已存在，规范服务会改用该目录，即使目录为空也不会加载内置章节。

在仓库根目录运行以下命令，用独立的临时配置目录启动 Harness API，加载[样例场景](../../../backend/data/harness-examples/scenarios.json)。

```sh
node backend/harness-server.cjs --config-dir "$(mktemp -d)" \
  --scenarios-file backend/data/harness-examples/scenarios.json
```

打开[样例规范](http://127.0.0.1:18195/api/harness/guides?scenario=performance)，对照[设计时估算的收益上界](../../../backend/data/harness-examples/performance/common/design.md)和[验收示例](../../../backend/data/harness-examples/performance/profiles/default/verify.md)。默认场景仍为 General。样例只提供研发指导，不会新增自动门禁或写入评测历史。

## 2. 验收标准

- 单条、重复（0 字节跳过）、JSONL 追加增量与 `--since` 批量归档均保留字节一致的原始文件，且不修改活跃 Provider Home。
- 仅所有者权限生效，只读/访客令牌访问归档与 Harness 闭环接口返回 403。
- Git 评测的初始快照只有一个提交，不包含未来文件或密封检查定义。独立共享服务和禁用认证的实例拒绝宿主机执行。
- 沙箱 A/B 验证准确区分基线与候选结果，更新提案状态，应用后在规范章节保留完整溯源。
- 浏览器 E2E 在 Light、Dark、Paper 三套主题下覆盖规范章节、提炼与反馈、沙箱验证及应用流转。
