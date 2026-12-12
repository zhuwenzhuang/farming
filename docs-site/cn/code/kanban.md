---
description: 在 Farming Code 中通过看板（Kanban）与 Harness 将多个 Agent 组成覆盖设计、实现、验证与评审的自动化产线。
---

# 看板与自动化产线

看板（Kanban）是 Farming Code 中与 Projects、Files、Review 并列的事项主视角。Projects 按仓库组织在线 Agent 会话，而看板按阶段串联任务，让多个 Agent 可以围绕同一条权威生命周期认领、接力、验证并交付工作。

从 Farming Code 左侧栏顶部的小蜜蜂图标即可打开看板（路由为 `/kanban`）。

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

## 下一步

- [Farming Code 概览](./overview)
- [项目与 Agent](./projects-and-agents)
- [Files](./files)
- [CLI 概览](../cli/overview)
