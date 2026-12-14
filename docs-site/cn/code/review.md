---
description: 在 Farming Code 中使用带行内导读 Notes 的增量 Review 审阅 Agent 改动，在关键系统上把最终评审权留给人。
aside: false
pageClass: wide-showcase-page
---

# 增量 Review 与 Notes

一般性的 vibecoding 可以直接看结果、不必逐行审阅；但对查询优化器、存储引擎、并发控制或核心协议这类关键系统，最终合入前仍需要人确认每一处不变量、边界条件和回归证据。

Farming Review 借鉴 Gerrit 的多轮 Patchset 模型，把 **不可变的代码差异快照**、**Agent 写入的只读导读 Notes** 和 **人工审阅状态与行内评论** 分层管理，让你围绕演进中的变更做多轮增量正确性证明，而不是在几百行原始 diff 里盲读。

<WorkflowShowcase initial-tab="review" :show-title="false" />

## 带 Note 的 Review：不污染源码的行内导读

面对复杂补丁，光看红绿 diff 往往难以判断“为什么这样改、排除了哪些边界、有没有违背上游约束”。Agent 可以在提交评审前，通过 CLI 把精炼的只读导读直接挂载到精确代码行上：

```bash
farming review notes put --git-dir . --base main --head now --file notes.json
farming review notes put --review <id> --patchset "Patchset 2" --mode merge --source review-agent --stdin
```

- **块前导读（`placement: "before"`）**：在关键代码块上方渲染带语言注释语法的虚拟 `note` 行，说明设计意图、不变量和贯通输入示例。
- **行尾注解（`placement: "eol"`）**：在单行守卫或约束旁补充一句短注，直接呼应看板中的人工约束或对抗测试结论。
- **只读且不污染 Git**：Notes 独立保存在 Review 状态存储中，绝不改动源码文件；评审工具栏支持随时点击 **Notes** 一键显隐，并按文件展示导读数量。
- **多 Agent 增量合并（`--mode merge`）**：实现 Agent 可以写入第一批设计导读，独立复审 Agent 核验后可增量补充边界核查结论，互不覆盖。

## 不可变 Patchset 与增量正确性证明

真实协作中，Review 很少一轮结束：人指出隐患 → Agent 修复 → 人只需确认“上一轮评论是否真正修干净、有没有引入新改动”。

- **捕获即固定**：打开工作区或任意 Git 范围时，Farming 将比较两端解析为不可变快照，后续本地编辑不会悄悄改写你正在看的评审版本。
- **Final change 与 Fixes since review**：Agent 修复后点击刷新生成新 Patchset。未改动文件自动继承 **Reviewed** 状态；切到 **Fixes since review（上次评审后的修复）** 即可只看这一轮的增量修补，过期评论锚点标为 **Outdated** 并保留原始上下文作为审计证据。
- **精确选区评论**：拖选任意代码片段即可在选区旁直接按 `c` 发起评论（支持单行与跨行精确范围），回复、解决（Resolve）与重新打开（Reopen）与版本隔离持久化。

## 从命令行直接打开 Review

除在 Farming Code 的 **Files → Review changes** 或看板卡片关联入口中打开外，也可以直接从终端启动：

```bash
farming review <git-dir> <old-revision> <new-revision|now>
```

命令复用当前 Config 实例已运行的 Farming 服务，不会重启已有 Agent，并共享同一份 Review Identity、Reviewed 状态、评论与 Notes。

## 与看板、Harness 构成完整闭环

1. **[看板与自动化产线](./kanban)**：按阶段追踪 Issue、记录人工约束、沉淀四栏文档与证据，并将看板卡片直接关联到对应 Review。
2. **带 Note 的增量 Review（本页）**：人在导读 Notes 辅助下高效完成关键系统终审，通过行内评论驱动 Agent 收敛到可合并的 Patchset。
3. **Harness 自进化**：若某类评审打回反复出现，归档对应原始会话轨迹，提炼成新的 Harness 规范并经沙箱 A/B 验证后晋升，从源头减少下一轮返工。

## 下一步

- [看板与自动化产线](./kanban)
- [Files](./files)
- [检查、验证与收尾](../workflows/verify-and-finish)
