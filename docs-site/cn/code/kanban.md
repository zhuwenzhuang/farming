---
description: 在 Farming Code 中通过看板追溯 Issue、演进 Harness 并结合带 Note 的增量 Review，将多 Agent 用于严肃软件开发。
aside: false
pageClass: wide-showcase-page
---

# 看板与自动化产线

一般性的 vibecoding 可以直接验收结果；但面对关键系统，团队既要让多个 Agent 并行推进，又要保留可追溯的 Issue 证据、持续改进执行规范（Harness），并在最终合入前由人把关。

看板（Kanban）是 Farming Code 中与 Projects、Files、[增量 Review](./review) 并列的事项主视角。它把多 Agent 围绕同一个 Issue 的设计、实现、验证、评审和 Harness 演进串成一条权威生命周期。

从 Farming Code 左侧栏顶部的小蜜蜂图标即可打开看板（路由为 `/kanban`）。

<WorkflowShowcase initial-tab="issue" :show-title="false" />

## 看板与阶段流程

总览按四列组织卡片——**待办（Backlog）**、**进行中（Doing）**、**待评审（Review）** 与 **已结束（Done）**——并随窗口宽度自适应为四列、两列或单列布局。

- 每张卡片沿有序阶段推进；未声明自定义流程时，默认包含 **设计（design）**、**实现（implement）** 与 **验证（verify）** 三个阶段。
- 每个阶段可定义子阶段、负责人、记录与预算；点击阶段即可在原位展开查看子阶段进展。
- 任务结项必须完成必需阶段并经过 **Review** 门禁，浏览器拖拽和 CLI 关闭遵循同一规则。
- 点击卡片上任意在线或历史 Agent，直接进入该 Agent 的完整 Chat / Terminal 会话，并在顶部保留返回看板与回到关联卡片的快捷入口。

## 浏览器与 CLI 共用同一套接口

浏览器界面与 `farming kanban` 命令行读写同一个已鉴权的 `/api/kanban` 后端，按 Config 实例串行、原子持久化：

```bash
farming kanban board
farming kanban create <id> --title "<任务标题>"
farming kanban ready
farming kanban claim --next
farming kanban show <id>
```

- **独占认领与并发保护**：Agent 显式认领卡片，并通过 `--if-version` 做版本校验；遇到并发冲突返回 `409`，不会静默覆盖已有进展。
- **文档与证据**：卡片统一沉淀带版本号的文档（摘要、设计说明、代码导读、测试报告）、评论、依赖关系与不可变执行记录。
- **参与者与过程回放**：使用 `farming kanban agents` 查看参与者和贡献；通过看板顶栏的 **回放（Replay）** 或 `farming kanban replay` 按时间轴回看多 Agent 的阶段流转。

## Harness 规范与持续迭代

看板内置 **Harness** 工作台，用来沉淀并持续验证 Agent 在产线各阶段的执行规范：

- `farming kanban prime` 与 `farming kanban guide` 读取公共规范章节（`kanban/harness/common/`）与个人/角色章节（`kanban/harness/profiles/<owner>/`）；未自定义时使用 Farming 内置通用规范。
- 从看板顶栏进入 **Harness** 工作台，可检索归档的原始会话轨迹（`farming session archive`）、查看基于轨迹提炼的规范改进提案，并通过快照沙箱 A/B 评测（Baseline vs Candidate）验证达标后再应用。

## 面向严肃软件开发的终审闭环

在关键系统上，看板与 **[带 Note 的增量 Review](./review)** 协同构成最终把关：

- **人工约束显式置顶**：人在卡片中写入约束（例如禁止破坏排序性或限制影响范围），后续认领该卡的 Agent 都必须优先遵守。
- **证伪同样沉淀证据**：当对抗验证推翻某项优化假设时，卡片按 **已证伪（Disproved）** 带反例关闭，避免隐蔽回归进入主干。
- **带 Note 的增量终审**：卡片进入 **待评审（Review）** 前，Agent 不仅备齐四栏文档与完整测试集实测，还会把关键不变量写进 [Review Notes](./review)，让人直接跳到精确代码行完成增量核验与最终拍板。

## 下一步

- [增量 Review 与 Notes](./review)
- [Farming Code 概览](./overview)
- [项目与 Agent](./projects-and-agents)
- [Files](./files)
- [CLI 概览](../cli/overview)
