# Farming Code 看板（Kanban）基础设计

> English version: [kanban-foundation.md](./kanban-foundation.md)

看板（Kanban）是 Farming Code 中与 Projects、Files、Review 并列的「事项主视角」。Projects 按仓库组织在线 Agent 会话，而看板跨越多个 Agent 的接力过程（发现、设计、实现、验证、代码评审），为每件事维护唯一、连续的权威生命周期。

本文定义 Farming 看板的产品边界、交互模型、多阶段 Harness 契约以及可嵌入表面边界。通用控件规范遵循 [UI 设计协议](../../development/ui-design-protocol.zh_cn.md)，色彩语义遵循 [外观主题](./appearance-themes.zh_cn.md)，代码评审复用 [Review 基础](./review-foundation.zh_cn.md)。

### 当前可用入口

从 Farming Code 左侧栏的蜜蜂打开看板。默认数据源是当前实例已鉴权的 `/api/kanban`，此前选定的同域旧数据源仍可通过设置访问。迁移前，存量事项继续由原服务写入。

浏览器、`farming kanban board` 和 `farming kanban show <id>` 读取相同的总览和详情接口。用 `farming kanban create <id> --title <text>` 新建卡片。默认看板可通过 `--file <item.json>` 声明阶段和子步骤。项目看板使用第 5 节的 Harness 配置。Agent 可以认领、释放、推进阶段或子阶段、追加记录、评论、写文档、移动、关闭或重开卡片。用 `farming kanban ready` 查看可认领条目，用 `farming kanban claim --next` 原子地选取并认领第一张可用卡片。会话外通过 `--agent-id` 指定身份；需要匹配已读版本时使用 `--if-version`。并发冲突返回 409，由调用方重读后决定如何合并。后端按 Config 实例串行、原子地持久化，并从有序的阶段事实计算当前阶段、已完成和豁免的子阶段、缺口、轮数及 Token 汇总和默认展开项。

Agent 目录从已保存的卡片认领记录展示当前和历史参与者。打开个人条目可查看参与的卡片和贡献记录。用 `farming kanban agents` 列出参与者，使用 `--after <cursor>` 翻页，用 `farming kanban agents <id>` 查看个人详情。

浏览器与 `farming kanban replay` 读取同一份历史。原生回放随看板原子保存最近 512 次成功的卡片变更，更早的帧折入起始快照。只有看板快照时，页面显示尚无可播放事件。在原生回放中打开卡片可以查看当时的状态，关闭后回到原位置，也可单独打开当前卡片。

使用 `farming kanban import-replay --file recording.json` 可为 Config 导入一个固定历史窗口。录制数据提供起止时间、有序工作流、起始卡片及按时间排列且具有稳定标识的事件，也可带上 Agent、资源租约和已上报的用量。重复导入相同内容返回原有结果，导入不同录制会提示冲突。本机后续操作单独记录，两种来源都有事件时可在回放页切换。

嵌入式与原生看板共用播放时钟、事件密度波形、阶段流转动画和历史参与者与资源状态推算。回放台可以直接切换区间、倍速、播放节奏和活跃卡视图，点击当前事件可定位到卡片。静置卡可展开；查看卡片后可返回原帧并选择继续播放或保持暂停。导入窗口的快捷区间限定在实际录制时段内。工作流名称、领域证据、资源身份和业务解读由宿主提供。

原生卡片详情与嵌入式看板共用文档编辑器、活动筛选和阶段投入表。浏览器保存原生文档时校验已读卡片版本和写入认领，以 `user` 记录人工编辑，浏览器与 CLI 均可读取新版本。

原生与嵌入式宿主必须提供等价的通用协作能力，包括独占认领与交接、版本化卡片编辑、不可修改的证据记录、文档与摘要修订、依赖和产物关联、参与者贡献、规范和回放。UI 或 CLI 布局不同不能成为缺少操作的理由。领域工作负载证据、资源租约和外部评审校验器仍由宿主管理。

重开会清除关闭结论与归档状态，使卡片可以再次认领。被拒绝或版本过期的写入不能改变卡片、历史或回放。记录幂等键按 Agent 隔离：相同键和内容返回原始回执，不同内容返回冲突。纠正通过引用已有不可变记录追加；摘要同时绑定已读卡片版本和最新覆盖记录。

解决任务必须先进入 Review，并完成必需阶段与子阶段；显式关闭和移动到 Done 使用同一门禁。
直接重开到 Doing 或 Review 也检查未解决依赖，重开到 Review 还必须完成验证。独立 reviewer
可以追加归属明确的评审证据，但不会因此成为写入者；工作流与文档修改需要 author 认领。
人工监督编辑显式记录为 `user`，仍校验同一卡片版本。运行时空闲或丢失不会自动转移或释放认领。
在线状态与会话坐标优先读取新鲜运行时状态；无运行时依据时，界面明确标记声明的在线状态。

原生控件提供卡片属性、阶段与子阶段更新、评论和约束、产物与依赖关联，以及保留的证据和修订。
读者筛选和滚动位置在导航后保留。实时读取有明确超时与可见错误，在编辑或主动巡检卡片时暂停刷新。
版本冲突保留草稿供核对。Agent 链接打开完整会话，并区分返回看板与关联卡片操作。
个人静音使用独立的已鉴权读者版本，只读访客也可使用；它不能修改共享卡片、认领、可领取任务、历史或回放。

产物核验与警告保留宿主提供的来源信息。
原生链接初始为未核验；添加 URL 不代表 Farming 已验证外部服务。

`farming kanban prime`、`farming kanban guide` 与原生规范查看器读取同一 Harness。Config 可以提供 `kanban/harness/common/` 和 `kanban/harness/profiles/<owner>/` 下的 Markdown 章节；未配置时使用 Farming 提供的通用设计、实现和验证规范。个人章节与对应公共契约组合。参考材料只允许限量读取 `profiles/<owner>/references/` 下的 Markdown，不能读取任意文件或符号链接目标。临时规范编辑和重置校验已读修订及源文件摘要，保持编辑修订单调递增，不修改源文件。源内容变化会使旧摘要对应的覆写失效；长期调整应维护在源 Harness 中。

总览保留四个状态栏，随面板可用宽度依次采用四列、两列或单列布局。单列布局中，空状态栏只显示栏名和数量 0。进行中默认保持上游顺序，支持按阶段分组，已结束按结论分组。优先级、阶段点阵和跟进蜜蜂取自数据源。支持搜索卡号、标题、负责人、参与者、开关、标签和摘要，也可在顶栏切换到在线跟进、受阻、已归档或已忽略视图。文本搜索没有匹配卡片时，看板只显示一条提示。实时与回放卡片的长编号单行省略显示，辅助技术仍能读取完整编号。看板底色与文字跟随宿主主题。蜜蜂颜色标识 Agent，工作中的 Agent 带活动圆点，休息和角色使用次要文字颜色。紧凑视图的阶段与子阶段使用 Spec、Impl 等常见英文短名，优先采用数据源提供的短名，详情保留全称。窄卡片保留蜜蜂、Agent 名称、具体跟进内容和阶段进度，空间不足时可隐藏通用跟进说明。点击卡片进入 `/kanban?id=<id>` 阅读文档和关联产物。原生看板支持新建卡片，未指定流程时使用设计、实现和验证三个阶段。外部只读数据源支持浏览。下文的自动派发和宿主特定多 CR 评审仍属于更广泛产品设计，不是原生版本的发布承诺。

总览和详情共用同一组有序阶段。每个阶段可以有独立的子阶段、串并行关系、负责人、记录和预算。当前阶段到下一节点的连线按数据源报告的百分比填充。点击阶段可原位查看子阶段。展开和收起只改变阅读位置，阶段完成、缺口、回退及超预算状态由数据源维护。

已关闭卡片的详情展示已记录的结论与原因；重复结论提供跳转到目标卡片的链接。

### 迁移后的归属

Farming 在事务级锁内初始化 PostgreSQL 看板、文档、贡献与规范表。宿主在同一事务扩展业务表结构，并管理自己的人员身份、证据和历史迁移。
Farming 负责两个宿主都能使用的软件协作能力，包括卡片标识与版本、阶段与子阶段流转、分派、依赖、文档、产物关联、事件历史、评审和回放。UI 与 CLI 消费同一份后端判定和版本。宿主提供领域证据、校验器、身份映射和资源链接。工作负载指标、基准测试规模和资源租约策略由宿主提供。在 PostgreSQL 看板中，Farming 选取并锁定认领条目，在同一事务内写入关闭或重开状态及对应事件，关闭时释放租约。宿主提供认领资格和评审门禁。回放会将超出事件上限的早期变更折入起始卡片、Agent 和租约状态。详情布局按固定顺序展示当前说明、设计说明、代码导读和测试报告，已发布文档标明版本。

阶段条、蜜蜂图形、六种配色、工作和休息动效以及模型提供方角标由 Farming 统一提供，宿主加载同一渲染模块和样式。看板卡片上只有阶段圆点和卡片正文是点击目标：圆点之间的轨道不响应，Agent 卡片打开该 Agent 而非条目。宿主没有会话视图时，Agent 档案按来源卡片限定，展示其在该卡上的状态与心跳，贡献记录可在本卡与全部之间切换。每条工作流在核对门禁、记录数量、历史和权限后，将读写入口一起切换到 Farming，始终保留一个写入方。

---

## 1. 统一命名、入口与导航

- **命名统一为 `kanban`**：视图标识、路由、组件与 HTTP/WebSocket API 全部统一使用 `kanban`（`WorkspaceView` 新增 `'kanban'`，路由统一为 `/kanban`、`/kanban?project=<id>`、`/kanban?id=<cardId>`、`/kanban?id=<cardId>&review=<crId>`，后端路由归属 `/api/kanban/*`），不再混用 `board`。
- **全局看板入口**：桌面和紧凑布局的工作区首页均提供「看板」主操作。侧栏顶部的看板按钮紧挨分享按钮左侧，静态蜜蜂图标沿用工具栏颜色，以完整的 16px 尺寸呈现，方便辨认翅膀和腹部条纹。
- **克制的注意力角标**：左侧栏 `看板` 入口右侧仅统计「明确等待人工评审或人工介入/解阻」的数量，Backlog 与正常自动推进中的卡片不计入角标，避免红点疲劳。
- **与常驻左侧栏协同**：
  - 打开 `看板` 时主工作区切为看板界面，左侧栏继续保留。
  - 在看板顶栏提供 Project 筛选器（默认「全部项目」，支持切换单项目并持久化记忆）。
  - 看板卡片与左侧栏在线 Agent 支持双向 hover 高亮定位；用户在阅读或键盘巡检期间，新状态变更通过轻量更新提示汇总，不在鼠标焦点下突然重排跳行。
- **卡片 ↔ 完整 Agent 界面直连**：
  - 点击卡片上任意在线或历史 Agent / 小蜜蜂，**直接进入该 Agent 的完整 Chat/Terminal 界面**（不做挤窄的半屏侧栏），确保长日志阅读与终端排障拥有完整视野。
  - 绑定了卡片的 Agent 界面顶部显示紧凑锚点，区分**返回来路**（`← 返回看板` / 原筛选与滚动位置）与**关联卡片入口**（`卡片 <ID> · <阶段>`）。
  - 窄屏卡片限制内容轨道宽度，操作和活动筛选控件在卡片内换行；阶段内容不得撑宽页面。
  - 左侧栏 Agent 行尾以弱次级标签展示关联卡片号，方便在十余个并行会话中快速分辨各自职责。

---

## 2. 看板总览、小蜜蜂与过程回放

### 2.1 总览列与注意力筛选
- **四列主流程**：`Backlog` → `进行中（Doing）` → `待评审（Review）` → `已结束（Done，默认弱化或可折叠）`。
- **顶栏控件**：Project 切换器、注意力视角切换（`全列看板` / `需我处理` / `活跃推进`）、搜索与标签筛选、`+ 新建卡片`，以及低频模式入口（`回放 Replay`、`研发规范 Harness`）。
- **卡片信息密度**：严格遵循 Farming 共享控件契约（无左侧竖线选中、hover 与 selected 同表面色、统一外圆角、Light/Dark/Paper 三套主题一致），单张卡片只保留 4 个高信噪比区域：
  1. 卡片编号、标题与量化目标/收益胶囊（明确区分预期目标与已验证实测等级）；
  2. 紧凑阶段进度点阵（正常推进保持中性低噪，仅在超预算、闸门等待或受阻时给语义提示）；
  3. 在线 Agent **小蜜蜂（`agent-bee`）** 活体状态：运行/空闲态、模型标签，点击直达完整 Agent 界面；
  4. 明确的需人介入信号（待审 CR 计数、产物核验异常、人工放行闸门）。

### 2.2 小蜜蜂（Bee）活体交互
- 小蜜蜂负责直观映射多 Agent 在卡片和流水线上的实时状态，状态来源始终以权威后端为准。
- 悬停展示 Agent 角色、模型、当前阶段与近期活跃度；点击直接切入完整 Agent 会话。
- 未绑定任何卡片的活跃 Agent 支持暴露并在一步内绑定或升级为正式卡片。

### 2.3 过程回放（Replay）
- **Replay** 作为看板顶栏进入的独立全画布模式，不打扰日常看板巡检。
- 按真实时间轴回放多 Agent 在多站流水线上的流转、并行吞吐、里程碑节点与阻塞等待，支持时间窗口控制、里程碑过滤与周期总结导出。

---

## 3. 卡片详情与统一 Markdown 展示层

### 3.1 页面布局与阅读体验
- 双栏布局：**左主内容区 + 右侧可折叠属性与产物栏**（窄屏自动折叠为单列）。
- 顶部汇总区包含面包屑与键盘切卡（`J` / `K`，把 `↑` / `↓` 还给页面滚动）、标题、实测收益胶囊、状态摘要、异常/门禁告警条（有异常时显示）以及主操作入口（派发 Agent、进入评审工作区、展开领域扩展视图）。
- 文档区保留清晰的阅读分工（`当前说明` / `设计说明` / `代码导读` / `验证报告`），并补充轻量**「自上次查看后的 Delta 变化提示」**，避免高频回看时重读全文。
- 右侧属性栏承载条目属性、阶段轮次预算、完整 **Agent 参与谱系**（在线与历史参与者按角色列出，均可点击直达完整会话/Transcript）、带实时核验徽标与时间戳的 **关联产物（Artifacts）** 列表，以及卡片依赖关系（`subtask_of`、`blocked_by`、`discovered_from`、`related`）。

### 3.2 共享 `<MarkdownSurface />` 渲染内核
- 看板内所有文档、置顶约束、时间线评论、Harness 规范以及 Review 评论全部收敛到 **Farming 统一组件**（`src/components/markdown/MarkdownSurface.tsx` + `src/styles/markdown.css`），与 Farming 文件预览和 Transcript 保持完全一致。
- 硬性渲染契约：
  - **宽表格绝不冲破主卡片或压到右侧栏底下**：所有 `<table>` 自动包裹独立横向滚动容器，单元格内强制 `overflow-wrap: normal; word-break: normal` 防止数字与英文单词被拆碎，数值启用 `tabular-nums` 等宽对齐。
  - 完整复用 GFM、中文加粗（`remark-chinese-strong`）、Shell `$` 字面量防误解析（`remark-literal-shell-dollars`）、KaTeX 公式兼容、代码高亮与一键复制头、Mermaid 交互缩放及 Light/Dark/Paper 主题变量。
  - 文内仓库路径（含 `:行号`）点击直接由 Farming File Editor 打开并定位到对应行，同时支持一键复制。

### 3.3 证据原位引用与反馈投递
- 深度排障进完整 Agent 界面，但常规修改要求不必打断阅读。
- 在文档段落、表格行或 Diff 行上选中内容时，提供原位 **「引用并要求修改」** 快捷操作：自动携带精确摘录与文档/Patchset 版本，显式选择目标 Agent 角色（独立盲审 Agent 默认锁定以防污染独立性），展示投递状态回执（排队 / 已投递 / 已读），并支持一键携带该引用进入完整 Agent 界面。
- 底部活动时间线支持发表评审意见与置顶约束，约束更新时可向在线 Agent 推送并跟踪读取确认。

---

## 4. 多 CR 连续评审集成

单个事项常同时涉及多个代码仓或变更请求（例如主实现仓配对黄金测试数据仓或配套工具仓），因此评审不能简化为单一跳转按钮。

- **统一的全宽评审工作区**：无论从卡片入口、顶部 CR 汇总胶囊还是全局 `/review` 进入，都打开**同一个天然全宽的 `ReviewSurface` 工作区**，不再在卡片内嵌窄 Tab 后又叠加一层「全宽切换」开关。
- **多 CR 切换与统一文件树**：
  - 关联多个 CR 时，按「主实现仓优先、测试数据/配套仓在后」展示清晰的多 CR 切换条 / 按仓分组文件树；
  - 每个 CR 清晰标出仓库与编号、角色标签、人工审阅进度（`未审` / `增量 +N 文件` / `已审 PSx` / `已合入`）、CI 状态与未决评论数；
  - 在多个 CR 间来回切换核对时，各自独立的 Patchset 对比区间、展开状态、阅读位置与未发草稿完整保留，不丢失；
  - 支持键盘（`n` / `p`）跨文件、跨 CR 连续浏览，并可将代码导读按文件内联展示。
- **严格的版本批准边界**：
  - 切去核对辅助仓不等于主仓已审完；
  - 评审期间若有新 Patchset 推送，保留「已审 PS2」的记录并单独标出「PS3 新增变更未审」，绝不将旧批准静默继承到未审版本；
  - 明确区分 `标记已读`、`请求修改` 与 `批准指定版本` 三类动作。

---

## 5. 声明式多阶段 Harness

Farming 看板内置**可配置、可声明的多阶段 Harness 引擎**，让多 Agent 工程纪律成为 Farming 原生能力，同时不把特定业务的阶段名写死进核心代码。

### 5.1 项目与看板

Config 保存看板 ID 及其关联项目。点击看板标题可切换看板或打开设置。在**看板设置 → 新建看板**中选择 Harness 项目，新看板默认与项目同名。修改显示名称不会改变看板 ID 或网址。也可以在已挂载且已有 `harness/` 目录的项目下执行以下命令。

```bash
farming kanban bind studio --project "$PWD" --harness harness
farming kanban boards
farming kanban prime --board studio
```

绑定时重复传入 `--project` 可以让多个项目共用看板。用 `boards --project <路径>` 查看指定项目所关联的看板。首个项目提供 Harness，它的路径、Harness 目录和配置名称（`--owner`，默认 `default`）固定。其他项目可在设置中增减，也可以用 `boards` 返回的版本号和完整项目列表重新执行 `bind --if-version`。一个项目可关联多块看板。

Agent 所属项目只关联一块看板时自动选中，多块时用 `--board` 指定。会话外可用 `--project` 或 `--board` 选择。未绑定的项目沿用原 Config 看板。各命名看板独立保存 Issue、回放、阅读偏好和指南编辑。分享链接如 `/kanban?board=studio&id=A` 会保留看板。原有同域外部看板仍使用自己的服务和数据。新链接标明数据源。外部看板链接需要与已经连接的数据源匹配，来源不明时不会转到其他看板的同名卡。

### 5.2 项目文件

用 Git 管理 `workflow.yaml`、主入口 `prime.md` 和各 Stage 的 Markdown 指南。下例还需准备 `plan.md`、`film.md`、`motion_review.md`、`motion_delta.md` 和 `repair.md`。

```yaml
stages:
  - id: plan
    name: Plan
    substeps: [{id: brief, name: Brief, document: brief}, {parallel: [lighting, timing]}, {id: storyboard, name: Storyboard, required: false}]
  - id: film
    name: Film
    substeps: [preview]
    checks: [{id: decode, report: true}]
    reviews: [picture, motion]
    prompts: {motion: motion_review, repair: repair}
    incremental: {motion: motion_delta}
```

一块板需要多种 Issue 时，顶层改用 `issue_types`，每种类型各自定义同样格式的 `stages`。

```yaml
issue_types:
  - id: asset
    name: Asset
    prefix: ASSET
    stages: [{id: plan, name: Plan}]
  - id: film
    name: Film
    prefix: FILM
    stages: [{id: film, name: Film}]
```

项目在 `prime.md` 规定手动编号规则。创建时手填 `ASSET-1` 等编号，Farming 按区分大小写的唯一前缀、连字符和非空后缀匹配类型，拒绝未知前缀和重复编号。服务端随卡保存类型和流程，后续修改只影响新卡。`prime` 列出每种类型及其阶段。`board`、`list`、`ready` 和 `claim --next` 可用 `--issue-type asset` 限定类型。并发认领时在同一次写入中筛选和认领，没有符合条件的卡时保持原状。

- 四个 Column 固定。创建 Issue 时保存 Stage 和 Substep 定义，指南按使用时的内容读取。Stage 默认使用同名章节，可以用 `guide` 指定其他章节。根目录的章节优先于 `common/`，再附上 `profiles/<owner>/` 的同名章节，缺少个人章节时取 `profiles/default/`。
- `prime` 返回主入口与 Stage 顺序。`claim` 和 `stage` 返回当前阶段指南。`show <id> --focus <step>` 可单独读取指定步骤的提示。`prompts` 把操作或步骤 ID 关联到章节名或 `profiles/<owner>/references/` 下的 Markdown 文件。Substep 的 `reference` 可指定专项指南。提示支持 `{{item_id}}`、`{{role}}`、`{{head}}`、`{{guide_md}}`、`{{previous_head}}` 和 `{{last_review_md}}` 等变量。指引随操作返回，认领本身不会启动新 Agent。
- Substep 默认按顺序完成。`parallel` 组内可并行，必需项完成后即可继续。作者步骤设置 `required: false` 可留待处理。项目可自定义文档标识，例如绑定 `document: brief` 的步骤用 `doc <id> --type brief` 发布后完成，步骤名用作标签名。保留内置 `design`、`walkthrough` 和 `test_report`。标记 `na` 要求 `allow_na: true` 并说明理由。默认先完成作者步骤，再检查，最后并行评审。需要其他顺序时，在作者步骤之后把全部检查和评审显式列为 Substep。

### 5.3 评审、返工与恢复

作者通过 `submit <id> --ref <revision>` 送审，每次提交都有独立 ID。各评审用不同的 Agent 身份执行 `claim <id> --role reviewer --focus <slot>`。指定评审项后只能对该项投票，改评其他项需先释放认领。作者不能自批。`review` 和 `check` 都要求指定检查项、`--ref` 和已读到的 `--if-version`。人工登记结论还需要 `--status pass|reject` 和 `--reason`。

配置 `report: true` 后，项目自行运行校验器，在 Harness 下写入 `reports/<submission>/<slot>.json`。文件包含 `submission`、`slot`、`ref`、`status`（`pass` 或 `reject`）和 `reason`。Farming 核对报告与当前送审版本，拒绝手填结论。报告依赖可信的本地生成方，Farming 不运行仓库命令，也不证明外部服务的实时状态。

打回会保留原因并重置当前阶段的步骤和审批。项目规定何时由作者执行 `stage` 退回早前阶段，退回时清空后续进度并读取目标阶段的 `redesign` 提示（如已配置）。复审默认读取全量提示。项目允许增量时，在指定 `--focus` 的 `show` 或评审 `claim` 上显式加 `--incremental`。该项须配置增量提示且在最近被打回的提交中已有对应评审。更换早前已审过的输入，需先回到对应阶段。完成全部必需步骤后才能进入 Review，再以已解决结项。

后端串行校验并一起保存版本和回放帧。写入被拒绝时 Issue 不变。缺少当前指南时暂停推进，仍可读取历史、释放认领。遇到并发冲突、响应丢失或服务重启，先重新读取 Issue 再决定是否重试。

---

## 6. 可嵌入契约（Farming 内核 + 宿主薄壳）

嵌入式看板由 Farming 统一处理回放导航、播放快捷键、筛选弹层关闭和历史卡片展示。宿主提供业务流程、参与者和资源数据，以及领域报告。

沿用 `ReviewSurface` + `ReviewDataAdapter` 的已验证模式，Farming 对外暴露独立的 React 表面组件（`@farming/src/components/kanban/KanbanSurface`），同时服务 Farming 主界面与外部薄壳（通过 `vendor/farming` 源码直编，零 iframe）：

- **`KanbanDataAdapter`**：以统一 `kanban` 语义抽象全部读写接口（卡片 CRUD 与流转、文档、时间线、约束、外部产物及核验、在线小蜜蜂/Agent、Replay 事件、Harness 指南/overlay/参考文档、Review 会话映射）。
- **`KanbanExtensions`（声明式扩展槽位）**：把领域专有能力隔离在宿主薄壳中，不污染 Farming 通用核心：
  - `artifactProviders`：按产物类型注册图标、徽标、URL 规范化与可达性校验；
  - `renderCardDetailEvidence(card)`：在验证证据区挂载可折叠、支持页内全屏的领域增强视图；
  - `markdownPlugins`：可选注入宿主 remark/rehype 插件（如卡片编号自动跳链、改前/改后对比块、参考文档芯片）；
  - `agentBridge`：在 Farming 内直跳真实在线 Agent 会话与派发；在外部薄壳宿主中优雅退化为宿主链接或状态视图。

---

## 7. 外观契约与可选主题风格预留

- 看板界面全面复用 Farming 语义主题变量（`tokens.css`、`ui-design.css`、`markdown.css`、`kanban.css`），严格支持 `System`、`Light`、`Dark`、`Paper`。
- **长期可选主题风格参考图**：仓库已保留水彩养蜂主题参考图 [theme-style-watercolor-beekeeper.jpg](./assets/theme-style-watercolor-beekeeper.jpg)。
  - **明确边界**：该图的卡片排版样式与信息排布**不作为**看板布局参考；仅作为未来 Farming 探索可选视觉皮肤时的表现层风格素材保留（任何皮肤都不改变信息层级、可读性与交互语义）。
