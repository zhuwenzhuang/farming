---
description: 在 Farming Code 中通过看板并行追踪多个 Agent 与事项证据、演进 Harness 规范，并衔接带 Note 的增量 Review。
aside: false
pageClass: wide-showcase-page
---

# 看板与自动化产线

看板（Kanban）是 Farming Code 中与 Projects、Files、[增量 Review](./review) 并列的事项主视角。它把多个 Agent 围绕不同事项的设计、实现、验证、Harness 规范演进与人工终审放进同一条可追溯的生命周期里。

从 Farming Code 左侧栏顶部的小蜜蜂图标即可打开看板（路由为 `/kanban`）。

<WorkflowShowcase initial-tab="board" :show-title="false" />

## 看板与阶段流程

总览按四列组织卡片——**待办（Backlog）**、**进行中（Doing）**、**待评审（Review）** 与 **已结束（Done）**——并随窗口宽度自适应为四列、两列或单列布局。

- 每张卡片沿有序阶段推进；未声明自定义流程时，默认包含 **设计（design）**、**实现（implement）** 与 **验证（verify）** 三个阶段。
- 每个阶段可定义子阶段、负责人、记录与预算；点击阶段即可在原位展开查看子阶段进展。
- 任务结项必须完成必需阶段并经过 **Review** 门禁，浏览器拖拽和 CLI 关闭遵循同一规则。
- 点击卡片上任意在线或历史 Agent，直接进入该 Agent 的完整 Chat / Terminal 会话，并在顶部保留返回看板与回到关联卡片的快捷入口。

## 使用项目里的 Harness

点击左上角的看板标题可以切换看板。选择**看板设置 → 新建看板**，再选择已挂载的项目。看板 ID 默认取自项目名，可以修改。填写 Harness 相对目录，按需勾选共用这块看板的其他项目。也可以在项目根目录执行以下命令。

```bash
farming kanban bind studio --project "$PWD" --harness harness
farming kanban boards
farming kanban prime --board studio
```

最简单的 `harness/` 只需主入口 `prime.md`、阶段指南 `plan.md` 和流程文件 `workflow.yaml`。

```yaml
stages:
  - id: plan
    name: 分镜
    substeps: [brief, {parallel: [lighting, timing]}, storyboard]
```

Agent 自动使用所属项目关联的看板。多块看板时加 `--board studio`。`claim --next` 会带回当前阶段指南。更新流程定义只影响新建的 Issue，已有卡片保留原步骤。未绑定的项目继续用默认看板。

同一块看板可在顶层用 `issue_types` 替换 `stages`。每种类型填写 `id`、名称 `name`、前缀 `prefix` 和自己的 `stages`。在 `prime.md` 写明手动编号规则。例如建模用 `ASSET-1`，影片制作用 `FILM-1`。Farming 按前缀选择流程。只想领建模任务时，执行 `farming kanban claim --next --issue-type asset`。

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
- **文档与证据**：卡片保存带版本号的文档（含项目自定义文档）、评论、依赖关系与不可变执行记录。
- **参与者与过程回放**：使用 `farming kanban agents` 查看参与者和贡献；通过看板顶栏的 **回放（Replay）** 或 `farming kanban replay` 按时间轴回看多 Agent 的阶段流转。

## Harness 规范与持续迭代

看板内置 **Harness** 工作台，用来沉淀并持续验证 Agent 在产线各阶段的执行规范：

- `farming kanban prime` 与 `farming kanban guide` 读取公共规范章节（`kanban/harness/common/`）与个人/角色章节（`kanban/harness/profiles/<owner>/`）；未自定义时使用 Farming 内置通用规范。
- 从默认看板顶栏进入 **Harness** 工作台，可检索归档的原始会话轨迹（`farming session archive`）、查看基于轨迹提炼的规范改进提案，并通过快照沙箱 A/B 评测（Baseline vs Candidate）验证达标后再应用。

## 与带 Note Review 衔接的终审闭环

在需要严格把关的代码库里，看板与 **[带 Note 的增量 Review](./review)** 配合，让人把精力集中在关键决策上：

- **人工约束显式置顶**：人在卡片中写入约束（例如禁止静默丢帧或限制影响范围），后续认领该卡的 Agent 都必须优先遵守。
- **证伪同样沉淀证据**：当对抗验证推翻某项优化假设时，卡片按 **已证伪（Disproved）** 带反例关闭，避免隐蔽回归进入主干。
- **带 Note 的增量终审**：卡片进入 **待评审（Review）** 前，Agent 不仅备齐四栏文档与完整测试集实测，还会把关键不变量写进 [Review Notes](./review)，让人直接跳到精确代码行完成增量核验与最终拍板。

## 下一步

- [增量 Review 与 Notes](./review)
- [Farming Code 概览](./overview)
- [项目与 Agent](./projects-and-agents)
- [Files](./files)
- [CLI 概览](../cli/overview)
