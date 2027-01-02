# Agent 列表状态协议

> English version: [agent-list-state-protocol.md](./agent-list-state-protocol.md)

Farming 后端拥有 Agent 列表及列表级元数据的权威状态。浏览器界面通过快照加增量协议消费该状态，不能从 Terminal 或 Chat 流量中推测缺失状态。

首次连接、显式重新同步或从传输背压恢复时，客户端会通过渐进分页接收一份逻辑快照。默认 Snapshot 包含完整 Agent Inventory；已经拥有精确前台 Agent Identity 的 Client 可以在 Protocol Hello 中声明初始 `focused` State Interest，此时 Snapshot 只包含 Main Agent 和精确的 Focused Agent。Snapshot Page 的 `total` 表示本次 Scoped Record 数，第 0 Page 另行携带权威的全局 Live Agent 总数和 Running Agent 总数。Focused Target 不存在时会得到一份有界的 Main-only Snapshot；Client 必须显式扩大到 `all` 并请求新的权威 Snapshot，不能把 Scoped Projection 中的缺失当作全局不存在。未在有界声明窗口内完成 Hello 协商的旧 Client 会兼容回退到完整 Snapshot。Snapshot Complete 表示当前声明的 Projection 已完整；全局 Project Summary 与 Inventory Total 仍是权威 Metadata，但不代表 Focused Client 已保存每一条 Agent Record。首次加载时，第一个有界 Page 可立即渲染；恢复期间，客户端保留上一份完整 Inventory，同时组装替代快照，并在完成时切换为精确的权威 Inventory。后续 Page 使用相同 Snapshot ID、Generation 与 Sequence，并按精确 Offset 追加。只有标记 `complete` 的 Page 达到声明的 Total 后，客户端才接受列表 Delta。Page 缺失、乱序、身份不匹配或中断时，客户端会请求新的权威快照，并由新的第 0 Page 替换正在组装的不完整快照；每个 Partial Page 和 Resync 都有有界 Deadline。第 0 Page 还会携带同一 Snapshot Sequence 下的权威 Project Agent 总数、活跃数、未读数、Zombie 数和最高 Attention Score。Code 只在个体 Inventory 尚未完整时使用这些聚合；完成后，普通 Agent 与 Live-state Update 会驱动 Browser 中的增量 Per-Project Summary，并继续作为持续变化行状态的权威来源。因此在恢复期间，新聚合表头可能会暂时与上一份完整 Inventory 的行共同显示，直到替代 Inventory 完成为止；这个有界混合视图保留监督覆盖，但不会把旧行视为新快照的一部分。Server 会在第一页后让出执行，并在该 Client 的传输 Buffer 超过 State 阈值时暂停后续 Page。从 Snapshot Cut 到最后一页之间，`state-delta`、`agent-update`、`agent-read` 与 ACP Session Revision 共用一个有界的 Per-client Post-snapshot Queue。队列会在最后一页之后按原始发送顺序排空；每条受 Scope 约束的 Message 都会在真正发送前重新检查 Browser 当前的 Interest。可替换的 Activity 与 Preview Update 不占用该队列；Snapshot 完成后会按当时独立 Scope 恢复它们最新的绝对 Checkpoint。分页期间若 State Scope 发生变化，Server 会放弃已经过时的 Partial Snapshot，并按新 Scope 开始一份权威 Snapshot。队列溢出时同样放弃 Partial Result，并发送一份兼容的单页权威 Checkpoint，从而提供有界完成路径，避免内存无限增长、重复重启 Progressive Snapshot、出现 Sequence Gap，或让较新的 Hot Projection 被较旧的最后一页覆盖。之后的列表变化只携带发生变化的 Agent 完整摘要、被删除的 Agent ID，以及发生变化的列表级元数据。Terminal Output 与 Chat Transcript 仍使用独立的 Agent-scoped Stream，因为 Agent-list Snapshot Reconcile 不会替换这些 Stream Reducer。

Browser View 会声明 Agent Activity 对全部 Agent、仅当前 Focused Agent，还是完全不相关。Farming Code 在 Projects 侧边栏可见时保留全部 Activity，在非 Agent View 中暂停；Farming CRT 在 Dashboard 上保留全部 Activity，打开单个 Session 后只订阅 Focused Agent。未声明 Scope 的 Client 继续采用兼容的 `all` 行为。

Agent 列表更新可以按浏览器分别选择范围：

- `all`：接收所有 Agent 的更新。Farming Code 和 CRT 总览页使用这个范围。
- `focused`：只接收当前打开的 CRT Session 对应的 Agent 记录。

使用 `focused` 时，浏览器仍会收到每一个全局序号。当前 Agent 发生变化时，消息会包含它的完整记录；其他 Agent 发生变化时，只发送一个空的序号检查点和最新的列表汇总信息，其中包括全局 Agent 总数和正在运行的 Agent 数量。这样既能检查消息是否连续，又不需要传输无关 Agent 的记录。`agent-update` 和 `agent-read` 也遵循相同范围。

断线重连或发现序号缺口时，继续使用当前范围。切换到另一个 Agent，或者从单 Session 返回总览页时，必须重新获取一份后端权威快照。在 `focused` 期间没有接收的其他 Agent 记录会保持隐藏和过期，直到新的 `all` 快照接收完成。没有声明初始范围的旧客户端继续使用兼容的 `all` 行为。

Session Preview 具有独立且向后兼容的 `all`、`focused` 或 `none` Scope。该 Scope 同时约束实时 Preview Broadcast，以及完整 Agent Snapshot 结束后的绝对 Preview Hydration。Focused CRT Session 使用 `none`，因为其权威 Live Terminal 或 Chat Surface 已经拥有当前可见内容；CRT Dashboard 使用 `all`。Farming Code 只对当前可见的 Terminal Agent 使用 `focused`，在 Chat 或非 Agent View 中使用 `none`。完整 Snapshot 结束后，Client 有一个有界的 100 ms 窗口声明 Preview Scope；Snapshot Delivery 和声明窗口都会抑制尚未声明 Client 的 Live Preview，显式声明会立即按请求执行 Hydration，持续未声明的旧 Client 则在 Deadline 按兼容的 `all` Hydration。每份完整 Snapshot 只拥有一次 Hydration Decision；替代 Snapshot 或 Connection Close 会取消上一份尚未执行的 Deadline。扩大 Preview Interest 或切换 Focused Target 时会发送当前绝对 Preview Checkpoint；若 Agent Snapshot 已经必需或正在进行，则由其完成阶段执行该 Hydration。`none` Hydration 不遍历 Agent Inventory，`focused` 只精确读取一个 Agent，只有 `all` 才枚举完整 Preview Inventory。缺少精确 Agent Identity 的 Preview 会被拒绝，并只产生一次有界 Server Diagnostic，不会作为无 Owner 消息广播。Terminal Preview Text 或 Screen 的变化仍只通过这个受 Scope 约束的重数据流发送。当仅 Preview 发生变化并改变派生的 Terminal Status 时，后端还会发布一条去重的 `agent-update`，其中包含该 Status 及其对应的 Runtime Observation；Codex Terminal 的 Model、Reasoning Effort 或 Service Tier 变化也通过同一条轻量 Agent-state 路径发布，因此后台 Agent Row 不依赖 Preview 新鲜度。如果同一帧还改变了 Agent Title，则由权威 State Delta 承担该状态，不重复发送轻量 Update。这样 Browser 即使有意不消费重 Preview，Project 监督状态仍保持最新，同时不会为每一帧 Preview 增加 Update。该轻量 Projection 遵循 Agent-state Scope，而不是 Preview Scope。Terminal Preview Event 不能写入由 ACP 拥有的 Agent Runtime Observation。去重基线会由权威 Agent-state Projection 和结构化 Terminal Metadata Update 共同刷新，因此两类来源交替时也不会隐藏后续由 Preview 派生的状态转换。

Activity Message 是可替换的绝对 Projection。慢速 `focused` Client 只保留一个待恢复的 Agent Checkpoint Marker；慢速 `all` Client 也只保留一个 Marker，并通过一份紧凑的权威 Activity Snapshot 恢复，不逐条重放 Update，也不发送完整 Agent State 或所有 Preview。从 `focused` 或 `none` 返回 `all` 时，只有该 Connection 确实遗漏过 Activity 才发送这份 Snapshot。

Adaptive Agent Title 会先发布 Agent-scoped Optimistic Patch，同一 Agent 的重复 Title 共用一个待完成的 Durability Result，并用最新排队值替换旧值。Admission 要求 Agent 的 Create Intent 已经建立持久化 Session Record，Title Update 不会隐式创建或认领 Record。持久化 Metadata Read、临时文件写入与 `fdatasync` 使用异步文件 I/O。Generation Check 会阻止已经准备好的旧 Title 覆盖并发 Lifecycle Metadata Commit；发生冲突时会在有界预算内重新读取最新 Record、重新解析 Provider Session 的 Canonical Record，并验证 Runtime Owner 仍是发起请求的 Agent。只有原子发布完成后才确认成功；失败时，如果该失败值仍是当前 Title，则回滚可见状态；Shutdown 会排空所有已接受的 Title Operation。

重命名弹窗编辑 Agent 当前有效的完整标题。展示截断只属于标签，不能进入编辑值，也不能在未修改直接保存时被持久化。取消操作保留权威标题。

普通 Fork Child 或交接目标 Agent 继承 Source Agent 当前有效的 Row Title。Backend 追加 `(1)`，并选择尚未被其他 Agent 或已 Admission 的 Child Start 占用的最小正整数后缀，再把结果持久化为新 Agent 的 Custom Title。因此 Provider Title Update 不会静默覆盖继承得到的名称。交接时显式指定的 Custom Title 优先。

后端根据精确的 Agent 与集合 mutation 更新列表投影。同一广播窗口内的 mutation 按 Agent ID 合并，因此普通 delta 的构造成本与实际变化的工作集成正比，而不是与完整 Agent 数量成正比。只有首次连接和恢复快照才构建完整 Agent payload，并通过有界 Page 发送；恢复快照会用当前权威状态替换任何可能遗漏的 mutation。第一个 Page 必须包含 Main Agent，避免客户端在后续 Page 到达前误判 Main Runtime 缺失。

权威 Agent Row 不会等待可选的 Git Worktree Decoration。Worktree Refresh 通过有界的后台队列执行；同一个精确 Agent 尚未开始的旧请求可以被最新请求替代。删除 Agent 会取消其 Pending Refresh；已经在执行的结果仍必须同时匹配同一 Agent Record 与 Refresh Generation，才能发布列表更新。Git Command Timeout 或探测失败只会省略或清除可选 Decoration，不会改变权威 Agent Lifecycle。这个资源边界限制的是后台进程突发量，而不是 Agent 数量。同一精确且规范化 Git Common Directory 的仓库级 Worktree 枚举会在一个短暂且有界的时间窗口内复用；Lifecycle Postcondition Check 使用 Fresh Read，不会消费缓存的枚举结果。

每个快照和增量都带有后端 generation 与递增 sequence。客户端只应用当前 generation 中紧接着的 sequence。遇到后端重启、序号缺口或不确定传输时，客户端请求新的权威快照，而不是自行猜测、重放 mutation 或引入逐消息确认。

Farming Code 与 Farming CRT 保留各自的展示状态、渲染方式和页面生命周期策略，但共用浏览器侧协议 Reducer。两个界面都必须在消息入口校验规范的 Agent 状态 Server 消息，并使用同一套 Snapshot Cursor、Delta Sequence 与 Agent 列表合并规则。界面专属的投影与渲染必须留在这套共享协议状态机之外。

Server 启动时必须在等待 Terminal Host 枚举、ACP Binding 或 Transcript 加载之前，通过一次
聚合状态转换物化持久化 Main-page 对话行与当选 Main。这些行保留持久化 Identity、Runtime Kind、
顺序和 Attention Cursor。有精确恢复证据的 Runtime 为 `pending` 或 `connecting`；只有 Indexed
Membership、没有 Live Host 证据的 Terminal 是明确的 `stopped` Placeholder。后续 Runtime 恢复
只更新已有行，不能逐个新增。只有用户真实点击 Stopped Provider-backed 行时，Client 才发送
一次精确 Session Resume Mutation；后台读取、Preview Hydration 和 Server Ready 都不得触发恢复。
打开 Binding 尚未恢复的 Chat 行时，读取会等待同一次权威恢复。权威 Native Host 结果中不存在
的 Provider-backed Terminal Runtime 必须在同一轮有界恢复中离开 `pending`，并继续以明确的 Stopped 或失败状态
可见，不能消失并退回 Provider History。缺失的当选 Main Terminal 会被标记为 Dead 并释放 Main
Identity，让 Client 只创建一个替代者；它不能作为 Pending Main Placeholder 永久阻断恢复。
没有 Provider Session 的 Main Shell 在确认底层 Runtime 缺失后撤销 Main-page Membership，
并退出列表。已被替换的 Main Shell（包括 Main Marker 已清除但仍保留 Main Workspace 的旧记录）
不能在后续启动时变成普通 Agent 行。独立 Shell 采用 best effort 恢复：有存活 Host Session 或
精确的存活终端序列化状态才恢复，仅有历史元数据不能创建普通 Shell 行。无法恢复的 Shell 不留
Stopped 或 Pending 占位行。Provider Session 仍保留 Stopped 行，尚未完成的生命周期操作仍需
先完成恢复协调，再退出 Shell 列表。
如果 Native Host 枚举本身失败，受影响的 Terminal Row 会进入明确的 Recovery Error，同时保留
当选 Main Identity；系统不能靠猜测替换一个结果不确定的 Live Runtime。


Provider Terminal 在 Provider Session 身份尚未落实时退出，仍保留未归档 Agent 记录。
Code 的 Project 和 Pinned 列表以及 CRT 的总览网格隐藏已停止或死亡的 Agent，刷新和恢复后也不重新显示；
已打开或直接通过链接打开的 Terminal 在 Code 和 CRT 中都保留检查能力。退出不会归档 Agent 或删除
所属 Project。后端 inventory 与持久记录在刷新和重启后仍保留该记录。当前选中的 Terminal
保持打开以供查看，并明确提示已经停止；退出后禁用
Terminal 和 Composer 输入。临时身份不能认领历史行或授权 Resume；查看 Terminal 不会启动替代 Agent 或重放
输入。停止提示提供 Resume（恢复）和 Archive（归档）。已确认身份直接通过现有恢复流程
恢复精确的 Provider、Home 和 Session；未确认身份打开重新读取的有界历史选择器，仅展示相同
Provider、Home 和工作目录的候选。不会自动选中，只有用户显式选择才授权恢复，取消不执行任何
修改。原 Agent 被删除、归档或重新运行时，选择器关闭且旧选择不能触发恢复。选择其他已知
Session 不证明它属于原停止 Agent，也不会自动归档原 Agent。显式 Archive 从打开的工作区中移除该 Agent。移除其他 Agent 时，已停止 Agent 不能成为自动选择的后继。
普通 Shell 退出和已落实 Provider Session 的历史行替代行为保持不变。


Project 展开时，Agent 列表只从末尾折叠，前五行始终可见。选中、运行中、等待输入或未读的
Agent 排在后面时，列表临时展开到其中最后一行，中间的行按原顺序保留。
子任务进行中或有未读结果时保留父行，尊重用户手动收起的分组。已完成的结果在未读或选中时仍可见。
状态更新和重连会重新计算最少需要显示的行数，不改变已保存的分页容量。
“显示更多”从当前可见的最后一行之后继续展开。“显示较少”只在可以收起行时出现，
点击后恢复到前五行，并按上述规则保留需要显示的行。

折叠状态下的 Project Session 分页必须先切出窗口，再把已由 Live Agent 认领的 Provider Session
替换为对应 Agent Row。因此用户 Resume 只会替换当前窗口中的所选 Session Row，不会回填另一条
History Row 或让 Project 列表自动增长；只有显式的“显示更多”操作可以扩大窗口：初始窗口为 5 条，
第一次最多增加 5 条，之后每次最多增加 10 条，“显示较少”重置为 5 条。隐藏数量会排除
所有已经由 Live Agent 表示的 Session，无论该 Claim 位于当前窗口内还是窗口外。

Main Identity 必须唯一。旧版本 Record 含有多个 `wantsMain` Marker 时，启动流程会确定性选出
一个未进入普通 Session Index 的持久化 Main；已经进入 Index 的 Provider Session 仍投影为普通
Agent Row，且不会删除或批量改写历史数据。Main-page Membership 只证明该行属于 Inventory，
不能证明它在进程丢失前拥有 Live Runtime。因此 Server Ready 后不得自动 Resume 全部 Indexed
History Session；Native Host Rotation 也只能重启由旧 Host 提供了精确 Serialized Live State 的
Terminal。Stopped/History Session 只有收到显式用户 Resume 后才能启动 Runtime。

Main-page Provider Session 无论当前是否有 Runtime Claim，都保持同一条普通 Conversation Row
Identity。Runtime Attachment 只属于内部状态，不新增 Detached、Resuming 或 Archiving 行样式。
点击未被 Claim 的 Row 时发送一次精确 Resume Mutation；产生的 Agent Claim 该 Provider Session
后，在同一个稳定 Key 下替换 Row Backing。Desktop Row 与 Live Agent 一样，在 Hover 或 Keyboard
Focus 的 Action Surface 中直接提供 Pin 和 Archive；Compact Layout 仍使用 Options Menu。
Archive 发送一次精确 Provider Session Mutation，且
只有 Backend 确认成功后才移除 Main-page Membership。失败时保留原 Row，并使用现有 Action Error
Surface；Transport 结果不确定时只从权威状态 Reconcile，不得自动重放 Mutation。

Farming 已绑定 Agent 的未读状态由单调 Attention Cursor 和 Read Cursor 共同拥有。每次持久化
Agent State 时，都必须从 Cursor 重新写入 `unread` Projection；旧版本留下的矛盾 Boolean
不能在启动期间或 Runtime 尚未恢复时重新出现。

Read 回执与 Attention 事件先提交到当前 Runtime 的内存记录，再发布原有的窄范围 Delta，
不等待磁盘。后台合并快照保存完整的 Attention/Read Cursor 元组及 Output Epoch；旧回执
继续受既有 Epoch 和 Sequence 校验约束。Runtime 所有权变化或更新的状态变更使旧快照失效。
结构性操作成功提交后取代排队中的快照，失败则保留原有内存状态。强制停止可能丢失尚未
刷盘的 Attention 变更，恢复时根据最近已提交的 Cursor 推导 Unread。这不改变生命周期
意图、排序与结构性标记的持久化要求。

当前 Terminal 只有在画面就绪、跟随最新输出且已渲染到未读事件对应的位置后，才自动确认已读。
打开仍在加载或停留在历史输出位置的 Terminal 时，结果保持未读。

当前可见 Chat 只有在完整权威历史快照已稳定后，才能确认空历史已读；加载中、失败、不完整或隐藏的历史不能视为已读。用户将当前 Agent 手动标记未读后，在离开该 Agent 前保留这一选择，页面重新获得焦点不能撤销它。

启动和执行期间隐藏蓝点，未读计数和导航也跳过这些行，保留原有读写游标。等待授权、等待输入或结束后，仍未读的消息重新可见。发起任务的 Agent 检查每个子任务的输出，按看到的序号确认已读，验收通过且空闲时再归档。新结果、运行中、等待决策和失败状态阻止自动归档。命令失败或结果不确定时先重新查询。

可选的 `delegation` 字段标明直接上级、同组内稳定的头像序号、可选的持久化子图标（`provider` 或单个原生 emoji）以及自身当前批次的任务统计。
自动编排期间的例行进度和验收回执不计入人的未读数量。手动标记的未读、权限和输入请求、
上级未处理的验收仍然可见。界面展示不会推进持久化的已读游标。

## 移动端未读导航

紧凑 Code 布局在存在其他未读且可打开的 Agent 或主页面 Session 时，在 Composer 上方显示
辅助文字入口。从当前 Agent 之后按未过滤的 Project 顺序查找，最多回绕一次；折叠、搜索和
置顶不改变遍历顺序。Backend 未读投影拥有资格判定，Agent 清单未完整时不能启用入口。
没有目标时移除入口及其占用空间，不保留禁用按钮。

Chat 左滑预览手势开始时捕获的精确目标。水平意图必须明显强于竖向移动；超过有上下界的
四分之一宽度阈值后松手，通过既有 Agent 打开／Session 恢复路径切换，沿用草稿、阅读位置
和已读确认机制。预览不确认已读。滑回阈值以内、取消、多指、文字选择、尺寸变化、当前
内容切换或目标失效都取消导航。新到未读不能替换已捕获目标，提交前再次校验资格。
控件、代码、表格、横向滚动区域、屏幕边缘、Terminal 和编辑器保留既有手势。

按钮复用同一目标和打开操作。打开后提供八秒“返回上一个”，仅返回仍存在的 Agent，
不恢复未读状态。打开失败和恢复结果不确定沿用既有有界打开、错误及对账流程，不自动
重放。验收覆盖取消、并发未读变化、草稿保留和空状态移除，以及 Light、Dark、Paper 和
浏览器原生触摸事件流。

## 浏览器消息通知

Code 的浏览器页签无需通知权限即可投影相同的未读清单：实例名在前，随后是本地化未读
状态与产品名，例如 `ssh4 · 1 条未读 · Farming Code`。数量代表未读 Agent／会话行数，而非消息条数。排除 Main 和已归档行；被 Agent 占用的 Provider Session
只计一次。搜索、折叠、会话分页和动态置顶不改变总数。Agent 快照尚未收齐时，使用后端
Project 未读汇总；收齐后使用当前清单。现有关注／已读事件即使未替换清单行对象，也须
更新页签。页签本身不得创建或确认未读状态。

页面只声明一个权威动态图标，避免静态图标覆盖其状态。数量大于零时，favicon 显示一个静止蓝点，人物与 CRT 图案共用未读圆点色板，浏览器配色
负责选择图案。切回页面不会清除其他 Agent 的未读；现有已读确认、归档／删除和恢复流程
更新这一投影，归零后恢复普通标题和图标。不新增轮询、闪烁、权限请求、持久化或操作重放。

浏览器权限与浏览器本地的通知偏好分别拥有权威状态。用户明确开启通知且权限尚未决定时，
在该次点击的用户激活中申请权限；加载 Farming 不申请权限。只有获得允许才保存开启偏好。
关闭授权提示后可以重试；申请失败或超时不能显示成功，迟到结果不能开启已关闭设置面板的
通知。并发权限申请必须被抑制。

HTTPS 使通知 API 可用，但不会自动授权。浏览器拒绝通知时，设置中说明站点权限恢复步骤，
以及全局设置或组织策略的限制。打开设置、返回页面、权限变化（浏览器支持时）和显式重新
检查都读取当前浏览器权限。恢复权限只恢复控件可用性，不自动创建新的开启偏好；撤销权限
将通知展示为关闭。浏览器测试入口即使在前台也会请求发送通知，并说明系统权限和勿扰／专注
模式，不能据此宣称操作系统已展示通知。测试通知被替换或设置关闭时必须关闭。普通 Agent
通知继续遵循仅后台发送与去重规则。

## 独立后台任务

前台轮次运行期间，Agent 行保留原有的运行指示器，包括调用工具和等待命令返回的时间。
当在线的 ACP 会话处于空闲状态且仍有独立后台任务时，行内显示一个静态终端图标。
无障碍标签和悬停预览显示当前后台任务数。新一轮开始时立即恢复运行指示器。
失败或中断标记优先显示，重连后以最新运行时快照为准。单独运行的后台任务
不会延长前台轮次，也不会隐藏未读结果。

## Shell 活动与关注

普通 Shell 的 Working 状态连续被观察到一秒后，Agent 行才显示运行指示器；完整行、窄栏
和紧凑条使用同一展示规则。命令结束立即取消尚未显示的提示并移除已显示的提示；新的命令
或 Runtime Epoch 重新计时。每种展示都订阅同一权威 Live Agent 状态，不能因 Inventory
行对象未变而保留旧活动或未读。Backend 活动状态、运行数量和输入准入仍实时更新，Pending、
Stopped、失败状态及 Coding Agent 的运行提示不延迟。

普通 Shell 命令完成和 BEL 响铃不生成消息未读点。显式 OSC 通知、Shell 内 Coding Agent
的通知及用户手动标记未读仍遵循现有 Attention Cursor 协议。恢复旧记录时，在首次发布
Inventory 前清理 Shell 遗留的自动完成或进程退出未读，包括不会再产生 Runtime 事件的
Stopped 行；不清除显式通知或手动未读。再次手动标记未读必须记录手动来源，避免后续
兼容清理把它误认为旧自动事件。

`npm run release:fast-screen:shell` 在更广的浏览器行为检查前验证展示计时，以及 BEL 与
显式通知的区别。

## Chat 异常标记

Chat 当前轮次失败，或被确认的意外运行时丢失中断时，Agent 行显示红色空心
圆圈感叹号。后端拥有精确轮次身份和结果，与连接状态、未读状态分离。
已提交轮次进入 active，按顺序收到最终结果后进入 completed、cancelled、
failed 或 interrupted。针对该轮次接受取消时，在发送取消请求前记录 cancelling；
取消操作失败保留取消意图，通过既有操作错误反馈展示。工具或命令报错、用户取消、
主动生命周期移除和浏览器断线均不产生任务异常标记。Terminal 不使用此功能。

轮次结果在刷新、已读确认和运行时恢复后保留；新一轮实际提交后替换。
提交前校验失败和单纯重连不会清除标记。运行时归属与轮次身份阻止迟到结果覆盖
新轮次。Host 丢失绑定时，仅将此前观察到的活动轮次标记为中断，不根据缺失或
旧版证据推测失败，也不自动重发提示词。已有的有界取消和绑定恢复流程继续
保证瞬态状态能够收敛，本功能不增加重试或停止模式。

普通行、紧凑行、折叠栏和搜索结果共用 16 px 图形和主题错误色，错误原因可供
辅助技术和用户查看。悬停操作不能遮挡异常标记。验收覆盖取消与失败的顺序、
工具报错后成功、任务中途正常退出、恢复、持久化、迟到结果，以及 Light、Dark、Paper。

## 待跟进小田旗

Backend 拥有每个 Agent 持久化的 `followUp` Boolean。Farming Code 使用它展示小田旗和 Project
待跟进数量。打开或阅读 Agent、Turn 完成以及未读状态变化都不会清除小田旗，只有显式的“标记”
或“取消标记”操作可以修改它。Archive 只会让已标记 Agent 离开活动投影，不清除标记；
Restore 后仍显示原值。Runtime 与权限重启必须保留标记，Fork 子 Agent 默认不继承。

小田旗只是一种标记，不形成第二个列表或导航模式。Project Snapshot Metadata 提供权威
`followUpCount`；完整 Agent Inventory 到达后，Browser 以增量方式维护同一数量。Farming CRT
可以忽略共享协议中的新增 Agent 字段，不展示也不修改这项 Farming Code 交互。

## 任务进度

后端在 `AgentStateWire` 上维护可选的当前会话内存态 `taskProgress` 投影：`{ percent: number; message?: string; updatedAt: number }`，其中 `percent` 为 `0..100` 整数，`message` 为可选有界单行文本，`updatedAt` 为服务器 Unix 毫秒时间戳。任务进度仅为被动展示元数据，不产生对话消息、不唤醒 Agent、不改动未读或注意力游标，也不影响 Goal、计划、调度或子 Agent 委派状态。普通任务未上报时省略该字段；自评百分比允许回退。

Agent 仅能通过原生 CLI（`farming progress <0..100> [一句话]` 与 `farming progress clear`）经由 `POST /api/control/progress` 上报或清理自身进度。后端复用当前 Agent 的可信身份凭据（`X-Farming-Agent-Token`）鉴权，不提供目标 Agent 选项，并校验声明的 Agent ID 及当前运行期进度代次（`X-Farming-Progress-Epoch`），防止串到其他 Agent 或替代会话；执行 `clear` 或上报百分比未提供文字时清除旧文案。

进度变更复用既有的 Agent 列表快照与增量协议（`state` 与 `state-delta`）广播，覆盖实时刷新与重连恢复，不另设独立更新通道。进度在任务进行期间保留，尤其在父 Agent 结束当前 Turn 等待活跃子任务以及自动继续期间（如定时唤醒、后台／独立命令、待确认请求或活跃 Goal）保持可见；当 Turn 结束且无活跃延续、空闲状态下最后一项委派延续关闭、新的非延续任务开始，或 Agent 停止、退出、替换运行时、归档时清除。

Code 侧栏中，顶层 Agent 上报进度后，旋转图标变为按比例填充的进度环。淡色文案靠右对齐，只用标题剩余的空间，过长时省略，空间不足时隐藏。悬停卡片显示完整文案、百分比和更新时间。Terminal 会话没有明确的轮次结束事件，Agent 应在完成时主动清除进度。

## 动态置顶投影

当本地持久化的“动态置顶”偏好打开时，Farming Code 可以把最近活跃或需要用户关注的 Live Agent
投影到“已置顶”区域。这只是 Browser 展示投影：不会写入 Backend 拥有的 `pinned` 字段，不改变
手动置顶顺序，也不会动态提升 Main、已归档、已删除或只有历史记录的 Session。一个 Live Agent
只在一个位置出现；手动置顶保持现有顺序并排在前面，纯动态置顶按稳定的 Project 顺序排在后面，
中间没有分隔线，也没有第二套行样式。

Pending Agent 不参与动态置顶：启动或恢复不是任务活跃，即使重启后仍保留最近时间戳或未读状态。
手动置顶仍保持可见。启动结束后，按当前权威状态重新判断资格，重连或 Reload 后也遵循同一规则。
符合资格的 Live Agent 在权威 Runtime Observation 为 Working 或 Waiting（Terminal 还包括 Starting），
或权威未读投影为 True 时持续符合条件。除此之外，它会在以下有效时间中的最新值之后
严格保留不足一小时：`lastActivity`（缺失时使用 `startedAt`）、Attention Update 或 Exit。
打开或查看 Agent 不计为活跃，Read Cursor 也不作为活跃时间来源。仍需关注时，现有相对时间显示为
`now`；关注状态结束后，
从最新的权威事件时间继续计算一小时。到达边界时，纯动态置顶行回到原 Project；手动置顶永不因此失效。

即使列表为空，“已置顶”表头也保持可用。铃铛按钮只控制动态投影并暴露按下状态；右上角未读点
独立反映当前未读 Inventory，与动态置顶是否打开无关。关闭偏好时，已置顶与 Project 行行为保持
不变；打开后，每一条完整的已置顶行即使在较窄侧边栏也显示现有相对活跃时间，Hover 或键盘聚焦
行操作时仍由操作按钮替代时间。

动态置顶复用页面可见时已有的相对时间时钟检查一小时边界，不新增 Heartbeat、Polling、Lease
或持久化的 Per-Agent Timer。Reload 后从 Backend Agent 状态重建资格。

Project 级“归档会话”只作用于仍位于该 Project 区域中的 Row。手动置顶的 Session 与 Agent，
以及当前由动态置顶投影到“已置顶”区域的 Live Agent 都受保护。“移除项目”是另一项需要确认的
清理操作，仍会释放该 Project 关联的全部 Agent 与 Main-page Session，包括置顶 Row。

## 侧栏折叠与排序

在父 Agent 右键菜单中选择**新建子 Agent**、在 Chat 输入 `/side` 或选中文字后在子 Agent 中提问均可创建子 Agent。侧栏不新增悬停按钮。子 Agent 不继承父会话的自定义标题。首条用户消息提供临时标题，随后由 Provider 更新。侧栏和面板同步显示标题，手动命名优先。

每个 Agent 行最多提供一个可见性开关，同时控制其下的资源和子 Agent（包括原生关联 Session）。
核心为每个 Agent 维护一份浏览器本地展开状态，行按钮与上下文菜单共同修改该状态。
资源到达时不新增第二个开关。资源默认收起；首次发现子 Agent 时，只有尚未记录选择才自动展开。
显式显示或隐藏选择在刷新及后续子项发现后保留。打开 Browser Viewer 会展开同一个共享分组。
隐藏分组不会停止资源、取消子 Agent 或关闭当前视图；没有子项时不显示开关。
资源区块保留内部折叠状态。存储失败时保留内存中的选择，同时到达的事件按 UI 事件顺序处理。

父 Agent 下的委派任务统一放在「Subagents」分组中。当前任务排在前面，已停止的子 Agent
放在组内默认折叠的「已结束」分组。两级标题共用折叠箭头、字排和右侧计数样式。
选中后代或后代需要用户输入时，自动展开对应的上级分组。批量归档只处理组内符合条件的空闲子 Agent。

对于原生子会话，鼠标悬停或键盘聚焦「已结束」标题时显示归档按钮，触屏布局直接显示。归档会隐藏该组全部
原生子会话，包括「显示更多」中的条目。浏览器按父会话保存这一选择。当前选中的子会话
保留在组外，恢复活动的子会话会重新显示。此操作不改变服务商的历史记录或运行状态。

Project 标题与单行 Agent 行共享导航行高和垂直间距，包括紧凑布局的触控目标。
折叠 Project 时只显示标题及适用的操作；分支／Worktree 元数据和 Agent 列表可见性
按钮在展开后恢复。折叠状态由浏览器拥有，不改变 Agent 成员、活动状态或后端排序。
吸顶尺寸必须跟随可见内容，在展开与折叠时都能正确增大和缩小。

Agent 与会话行位于唯一 Project 滚动容器的普通文档流中。作用在这些行上的滚轮、触摸
和滚动条输入必须立即移动列表，包括“显示更多”后列表高于可视区域的情况。它们不为
Files 或 Open Editors 预留吸顶高度；访问其他 Agent 不应要求先滚完整个文件树。

Project 与 Agent 拖动共享插入线样式。目标可见行的上半区／下半区分别表示插入前方／
后方；不可见的吸顶占位不参与命中判断和提示线定位。开始拖动时清除悬停预览，合法
释放只调用一次现有排序所有者，拖动结束或取消清除临时反馈，不改变折叠状态和当前
Agent。支持插入可见首行之前和末行之后；分页 Agent 的“显示更多”仍是完整列表的末尾
落点。离开目标、回到自身或进入其他排序分组时清除插入线；没有当前合法目标的释放不能
复用旧位置。浏览器拖动控制器同步记录目标，渲染仅投影反馈，同帧释放不能读取旧渲染状态。Project 只能在来源所属的置顶分组内排序。后端状态仍是排序权威；拖动反馈
不代表持久化成功，也不会重试失败或结果不确定的修改。

释放后按共享的[可撤销展示契约](../../development/ui-interaction-protocol.zh_cn.md#可撤销的展示变更)
立即投影目标顺序。Project 顺序降序排列，手动置顶顺序升序排列。排队中的拖动在首次
发送前基于当前列表确定相邻行；即使 WebSocket 先于 HTTP 到达，也必须在确认后撤销临时投影。

验收覆盖折叠的 Git Project 与展开的 Agent 并列、行间距一致、反复折叠展开和视口
变化、两类行前后插入反馈、取消、排序持久化，以及 Light、Dark、Paper 下的吸顶栈释放。

## 行移除后的选择

Farming 自建子 Agent 行沿用其他 Live Agent 行的待跟进标记和归档操作，目标为子 Agent 的身份。
子 Agent 保持在父 Agent 下方，不提供置顶按钮。
子 Agent 归档确认后停止其运行并关闭对应关联会话面板，保留父 Agent 的视图和运行状态。
归档被拒绝时子 Agent 保持可用；仅凭清单中缺失不能认定归档成功。

Code 的查看意图与后端成员关系分别管理。关闭或归档未选中的 Agent 保持当前内容；
移除当前 Agent 时，按其 Project 的侧栏顺序选择下一个可打开的 Agent，没有则选择
最近的前一个。整批关闭目标均须排除。活跃时间和全局已打开标签顺序不决定接替项，
置顶展示也不改变 Project 归属。Main、已归档、已结束、已停止和仅历史 Session
不能自动接替；此迁移不会启动或恢复运行时。

没有接替项时，保持无 Agent 选中，保留最近 Project 工作区供新建 Agent 和文件操作
使用，键盘焦点回到项目标题（项目本身已移除则回到列表）。空选择在列表更新和刷新后
仍然有效。全局最近活跃选择仅用于首次恢复，不是主动移除后的兜底。完整权威列表
移除当前行时，依据此前身份遵守同一项目边界；不完整快照不能触发移除导航。

关闭／归档受理时迁移选择，在 HTTP 与状态尚未对齐时也排除待移除项。明确拒绝恢复
行的可用性，但不覆盖后续查看选择；不确定结果沿用生命周期对账，不自动重发变更。
迟到响应不能覆盖新的用户选择。焦点恢复有界，并由后续指针或键盘输入取消。
内容与焦点分别处理：归档后台行可在其项目内恢复焦点，但不能激活邻居。

验收覆盖下一项／上一项／唯一 Agent、后台与连续移除、跨项目打开顺序、运行时替换、
权威列表移除、空选择更新／刷新，以及 Light、Dark、Paper 下的项目内焦点。
