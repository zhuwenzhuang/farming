# Farming Code Extension Model

> English version: [extension-model.md](./extension-model.md)

状态：内部 Built-in Extension 架构，尚不是稳定的第三方 Extension API。

## 目标

Farming 应通过一套 Extension Model 增加 Live Resource、Viewer 与 Agent Capability，而不是
把每项能力分别硬编码到 Agent、Files 和 Sidebar 中。

一个 Extension 可以贡献：

- 具有稳定身份与生命周期的 Typed Resource；
- 一个或多个 Viewer 与上下文 Action；
- Backend Runtime 或 Connection Adapter；
- Agent-facing Tool 与 Capability Metadata；
- Installation、Permission、Health 与 Failure Information。

Built-in Extension 与未来外部 Extension 应使用同一套 Ownership Model。Distribution 与 Trust
可以不同，Integration Architecture 不应分叉。

## Resource 与 Viewer 边界

Farming Core 拥有 Workspace Composition、Tab、Sidebar Structure、Navigation、Authentication
与共享 Interaction Pattern。Extension 只拥有 Resource 特有 Lifecycle、Rendering、Status
Meaning 与 Action。

所有 Resource Row 组合 Core 统一拥有的 Geometry、Focus、Hover、Active、Action Reveal、
Keyboard 与 Empty State Contract。Extension-specific Style 只用于 Browser 或 Desktop Viewer
这类真正特有的 Surface。

Viewer Access 必须经过同一个已授权 Resource Identity。Preview 或 Streaming Path 不能形成
独立的 File、Browser 或 Desktop Authority。
打开 Agent 所拥有的 Resource Viewer 时，Sidebar 必须显示该 Agent 的 Resource Row，
并展开所选 Resource Section，使 Ownership 保持可见。
Resource 与子 Agent 共用 Agent 行上由 Core 拥有的唯一可见性开关；
Extension 渲染资源内容，不再添加独立的行级开关。

File、Browser 和 Computer Viewer 可在右侧窄栏中显示其精确归属的 Agent。窄栏直接复用
该 Agent 现有的 Chat 或 Terminal 与 Composer，但不提供 Chat/Terminal Runtime 切换；
Runtime Replacement 仍只在完整 Agent 界面中提供。打开或关闭窄栏只改变展示，不创建
Session、不复制 Resource Context，也不改变 Resource Lifecycle。现有返回操作仍用于离开
Viewer 并回到完整 Agent 界面。Project-owned Resource 和没有存活 Source Agent 的文件不提供
该窄栏；Compact Layout 保留现有单 Surface 导航。
用户显式选择显示或隐藏后，该选择作为 Browser-local Preference，在进入其他具备展示条件的
Viewer 时继续生效。不具备展示条件的 Viewer 只隐藏窄栏，不能清除该 Preference。
在窄栏支持的全部宽度范围内，Transcript Turn 使用带紧凑 Inset 的可用内容宽度，不保留完整
Agent Surface 的居中阅读栏宽度。Composer 保留完整 Agent Surface 的收起交互。
Chat 的目标与计划位于 Composer 上方。Chat 和 Terminal 都通过工具栏的浏览器按钮打开页面列表。
展开或关闭预览时，PTY 尺寸及底部提示符区域保持稳定。已经在相邻 Viewer 中打开的
Browser 不再重复显示为 Activity Preview。窄栏分隔线支持指针与键盘调整；Workspace
变窄时会先回收窄栏宽度，不让相邻 Viewer 低于其支持的最小宽度。
手动调整前，窄栏默认占主工作区可用宽度的 40%，目标范围为 480–600 CSS 像素，
同时至少为 Viewer 保留一半工作区，并受现有窄栏与 Viewer 最小宽度约束。
浏览器或 Sidebar 宽度变化时重新计算默认值。
指针或键盘调整后，当前 Workspace View 保留用户偏好宽度；后续容器变窄时约束
实际显示宽度，空间恢复后恢复偏好值。

Core 统一协调计划、目标和浏览器预览。浏览器列表按需展开，按 Escape、点击外部或最后一项消失时收起。
每项 Activity 始终保留可识别的紧凑 Header，但同一时刻最多只展开一个 Activity Body；
选择另一项时折叠前一项，而不是把两块 Surface 横向推到 Transcript 上。只有已展开的
Browser Preview 维持 Live Viewer Stream。读取页面快照或标题、打开首个 Viewer 时刷新当前标签页标题。
收起预览后不轮询页面。
Agent 详情 Preview 使用紧凑图标按类型汇总其拥有的 Resource 数量，让用户无需展开各个
Resource Section 也能判断资源使用规模。

## Ownership 与生命周期

每个 Live Resource 都有一个稳定 ID、一个精确 Owner 与一个 Authorization Scope。具体状态与
破坏性操作由所属 Extension 定义，但 Farming Core 要求：

- Mutation 或 Cleanup 前证明精确 Identity；
- 用 Generation Fence 拒绝过期异步结果；
- Startup、Stop、Reconnect 与 Failure 有界；
- 明确处理结果不确定的 Mutation；
- 重启后根据权威持久化状态对账；
- 只删除 Owner 能精确证明归属的 Resource 与 External Object。

在 Chat/Terminal Replacement 期间，Browser 和 Computer Resource 保留原 Agent Owner，
直到替换或回滚的 Runtime 成功启动且切换操作提交所有权转移。每个 Resource Manager 在对账前
读取当前 Agent State。此前的异步清理期间发生归属转移的 Resource 交由下一轮对账处理。
停止或归档 Agent 时，其
Browser 和 Computer Resource 会按精确 ID 删除，避免临时 Row、Profile 与 Container 累积。
删除 Agent 只删除它精确拥有的 Resource。

对于 Browser Resource，`stop` 保留 Row 与持久化 Profile 以便后续复用；`delete` 会先停止
Runtime，再同时删除 Row 与 Profile。面向 Agent 的 CLI 必须同时暴露这两个操作，使临时验证
Resource 能按精确 ID 删除，而不是长期累积为 Stopped Inventory。Agent 生命周期中的停止或
归档使用删除；Chat/Terminal Replacement 明确不触发删除。
当前 Runtime 不可用时，Browser 创建与启动会禁用，但已保留的 Row 不能被隐藏，其本地重命名
和按精确身份删除的操作仍须可用。

每个 Browser Resource 都必须有一个活跃 Agent Owner 与一个已授权 Project Workspace。
无法证明精确活跃 Agent Owner 的创建请求必须在持久化 Row 前被拒绝。Browser Resource 只在
所属 Agent 的 Resource Section 内展示。从旧的 Project-owned Model 升级时，Backend 会保留
每条 Legacy Migration Row，直到按持久化的精确身份完成 Runtime 与 Profile 清理。清理失败时
Row 会保留到下次启动重试；Legacy Row 不会作为当前 Browser Inventory 暴露。

## Agent Capability 投影

Extension 通过一份 Farming-owned Capability Contract 发布 Agent Tool，不应分别实现 Codex、
Claude Code、OpenCode、Qoder、Qwen、Pi 与 agy 的通用接入。

所有受支持且能执行命令的 Agent 都通过实例精确的 Farming CLI 发现同一 Capability。实时
可用性来自当前 Backend State，不能写死在 Prompt 中。Tool Identity、Schema、Ownership、
Permission 与 Result Semantics 继续由 Extension Contract 定义。

用户安装或 Provider-native Tool 可以共存。Ownership 与名称冲突必须显式处理；Farming 不会
静默替换其它 Tool。

## Plugins 与 Agent Home

Plugins Surface 展示 Built-in Capability、Agent Home Configuration 与 Extension Catalog。
打开页面是一条 Current-state Boundary：Capability 与 Catalog 都执行 Fresh Authoritative Read，
并保留可见 Loading 与 Failure。
如果库存来源在有界一致性检查期间持续变化，读取必须明确失败并提供刷新操作，不能把旧内容
当作当前状态。界面使用本地化的重试提示，内部 Inventory Key 仅保留在诊断中。

Config 统一维护这两个插件的依赖关系。启用使用隔离来源的 Browser 时会同时启用
Computer，加载旧配置时也遵循此规则。关闭 Computer 之前或在同一请求中，需要关闭
Browser 或切换其来源。与此依赖冲突的请求会收到明确错误。

插件不可用或正在重新配置时，普通偏好仍可独立保存。处理 Browser 和 Computer 设置时，
后端比较当前配置和请求生效后的配置，先检查本次变更的前提条件，再停止受影响的资源，
一次性提交变更，随后刷新对应的能力状态。并发修改这两个插件的请求会收到冲突响应，
调用方可以重新读取当前设置，再决定是否重试。

共享配置是 Farming Tab 中一项 Config-instance-private Built-in Capability。它把 Owner 提供的
附加系统提示词与可选的 Environment Overlay 注入之后启动的 Agent Process。运行中 Process
保持不变：New、Fork、Restart、Resume 与 Cold Recovery 各自捕获一份经过验证的 Launch
Snapshot；如果只是兼容地重连仍存活的 Process，则继续使用该 Process 原有的 Environment 与
Prompt。

Environment Source 可以是严格解析且不执行代码的 `.env` 文件，也可以是显式信任的 POSIX
Shell 文件。配置路径保持普通、可随时编辑的用户配置文件：每次新启动都读取最新内容，不要求
特定 Permission Mode，也不需要修改后再次确认；运行中的 Process 保留其启动时捕获的 Snapshot。
Source 缺失或内容无效时，只阻止受影响的新启动并返回明确错误；修好文件后下一次启动自动恢复。
Farming-owned Identity、Credential、Provider Home、Dynamic Loader 与 Node Runtime Variable
不允许被覆盖。配置存储与 API Response 都不包含 Environment Value，读取和写入均要求 Owner
Access。`.env` 中显式修改受保护变量会被拒绝；显式信任的 Shell 文件可以 Source 现有的完整
Profile，其中的受保护变更会按名称和数量展示并过滤，其余普通 Environment 变更仍可使用。

Environment 求值使用异步 I/O。Shell 求值拥有一个临时 Process Group，期限为 5 秒且输出
有上限；完成或失败时清理该精确 Process Group。同一启动 Snapshot 的并发调用共享求值。
保存完成验证后再次检查预期 Revision，仅在仍拥有该 Revision 时提交；不会为了构造保存
响应再次执行 Shell Source。

Provider 加 Agent Home ID 是一份 Configuration Identity。Global Settings 拥有可接收新 Agent
的 Home 与展示顺序；Existing Agent Record 保留创建 Session 时使用的精确 Provider Home
不可变绑定，移除或重排配置不能给已有 Session 改身份。

在「插件 → Agent Homes」中，每个 Antigravity Home 都可单独填写「模型代理」。
填写不含账号、密码或路径的 HTTP(S) 代理地址，按回车或移开焦点保存，按 Esc 取消。
此后从该 Home 启动的 Chat 和 Terminal 进程会使用 `AGY_LLM_GATEWAY_PROXY_URL`。
清空后恢复继承环境。此设置不改变运行中的进程，也不修改工具使用的通用代理变量。

读取 Settings 和 Agent Home Inventory 时，从 Provider Home 环境变量、默认目录及带
`.` / `-` / `_` 后缀的同级目录发现已有 Home（包括 `.gemini/antigravity` 与 `.pi/agent` 这类嵌套布局）。
OpenCode 也检查其 XDG 配置目录。Provider Adapter 定义识别标记；候选必须是
包含 Provider 配置、凭证文件或会话存储的目录。发现只检查文件元数据，不读取凭证内容，
也不执行 Shell Profile；按真实路径在 Provider 内去重。扫描不递归，每个父目录最多
4096 个条目、每个 Provider 最多 256 个候选，限时三秒；失败明确报错，不提交部分结果。

并发的工作区推荐扫描必须对所有受支持的 Provider 使用异步文件 I/O，避免历史目录
遍历阻塞服务端事件循环、耗尽 Home 扫描的期限。编码项目目录的反查先匹配目录名，
再读取必要的元数据；无关的同级文件不参与。每次历史遍历超过 4096 个目录时明确
失败，即使始终未找到可用的历史文件。只有完成的推荐扫描才进入现有请求缓存，
相同缓存键的并发读取共享同一次扫描。

Config Settings 拥有发现状态：并发读取共享一次扫描，完成后把新增 Home 合并到最新配置，
先持久化再发布。已有 Home ID、启动默认值和 Session 绑定保持不变。移除的路径在当前
Config 实例中不再自动加入，重启后同样有效；手动加回会清除排除记录。扫描或保存失败保留
原配置，后续读取可以重试。目录从磁盘消失时仍保留已配置 Home，避免临时不可用抹掉身份。

Homes 按 Provider 目录的类型顺序分组，组内使用稳定的已保存顺序。自动发现和手动新增的
Home 都追加在所属类型末尾；同批发现采用确定的路径顺序。拖动和键盘调序在同一类型内进行。
Home 卡片复用 Project 和 Agent 的插入线样式：上半区／下半区分别表示插入前方／后方，
包括第一项之前和最后一项之后。离开目标、移到自身或其他 Provider、没有合法目标时释放、
以及取消拖动，都会清除反馈而不保存。合法释放通过现有配置所有者保存一次；保存期间禁用
调序，结果不确定时通过读取核对，不重放修改。方向键仍在组内移动一步。

每个 Provider Launch Profile 拥有新 Agent 的默认 Home 与 Chat/Terminal Runtime。启动请求可以
显式覆盖其中任一项而不修改已保存默认值。删除当前选中的默认 Home 时，必须在同一次配置提交中
回落到该 Provider 的 `default` Home，同时保留 Runtime 默认值。Resume、Fork、Restart 与恢复
继续使用 Existing Session 的精确 Home 和 Runtime，不读取新 Agent 默认值。
支持 Chat 的 Provider 默认使用 Chat，已保存的 Terminal 偏好仍然有效。
Project 快速启动菜单中，支持 Chat 的 Provider 整行固定启动 Chat，右侧快捷按钮启动
Terminal，仅支持 Terminal 的入口整行直接启动 Terminal；两个入口都不修改已保存的默认值。
右键点击任一入口或按右方向键，可按设置中的顺序查看该 Provider 的 Home，默认项带勾。
选择后在当前 Project 按原入口的模式启动，仅本次使用所选 Home。返回可重新选择入口，
关闭菜单则取消。服务端创建时校验所选 Home，若已不可用则启动失败，不会换用其他 Home 重试。

同一 Identity 把新建 Chat Session 绑定到 Adapter 的 Farming-managed ACP Runtime；Plugins
不提供 Custom Executable 选择。已有 Session 保留持久化 Launch Identity，包括精确恢复所需
的旧 Custom Binding；Terminal Executable Discovery 继续独立。

Extension Catalog 只属于一份精确 Home。Provider-owned Configuration 是 Enabled/Configured
状态与默认值的权威来源；Farming 不建立平行 Enablement Database，也不把多个 Home 合并成
一个 Provider-wide Identity。

每一份 Provider-native Extension Discovery Contract 都通过唯一的 Provider Discovery
Registry 选择。Provider 特有的 Parser 与 Filesystem Convention 留在注册定义内部；通用
Routing、Inventory 与 Tab 只消费这些 Registry，不通过散落的名称判断推断受支持 Provider。

Manifest Icon 只能在其精确的 Agent Home 内解析。经过校验的小图标可以包含在 Inventory
Response 中；Production-sized Raster Icon 通过已授权的 Read-only File Path 加载，确保
Catalog Refresh 保持有界。

## Browser 与 Computer

Browser 和 Computer 是同一 Resource Contract 上的 Built-in Extension：

- Browser 拥有结构化网页操作与共享 Page Viewer；
- Computer 拥有完整 Desktop 与控制权交接；
- Docker 中的浏览器可以租用 Agent-owned Desktop，但 Browser Tab 与 Desktop Lifecycle 保持独立。

Viewer 文本输入经过 Runtime adapter 时必须保留标点等可打印字符。键盘虚拟键码与字符编码
是不同的概念；可打印字符不得触发 Delete 等编辑命令。
输入状态和共享控制语义见 [Browser 交互](browser-interaction.zh_cn.md)。

Farming Desktop 可以提供准确的原生 Browser adapter。选择该 source 后仍会创建普通的
Agent-owned Browser Resource，但其 tab/view 会租给一个已标识的 Desktop adapter 与
generation。后端继续是唯一的 Lifecycle、Ownership、Authorization 与 Control Authority；
native renderer IPC 只负责呈现。接管会推进 Resource 的 control epoch，并在 Session
Queue 边界 fence 已排队的 Agent Action。Desktop-native Viewer 绝不是 stream fallback：
Web Browser source 保持已有 Viewer Protocol，而租给 Desktop 的 Resource 会明确报告需要
其 native view。详见 [Desktop 原生 Browser 视图](desktop-native-browser.zh_cn.md)。

Browser 也可以通过 Farming Browser Connector 中继用户已登录的有头 Chrome 标签页。
Connector 复用同一个 Browser Runtime、Resource、Agent Tool 与 Viewer 通路，
不是第二套 Browser 实现。虽然实现持续跟随 MIT 许可的 OpenClaw 上游，但配对与标签页授权
都与 OpenClaw 独立。
Chrome 侧栏复用已打开的 Farming 页面的登录会话。Connector 配对后自动工作。常规界面只报告
是否可用，不把“断开连接”作为日常操作；删除仍由 Chrome 的扩展程序管理页面负责。
Agent 可以列出可用的已有标签页，并直接接入适合任务的页面，无需用户逐个点击授权。每次接入
只向对应 Browser Session 暴露选中的标签页，其他无关页面不能阻塞初始化。对应 Resource 只借用
Chrome 标签页：停止或删除 Resource 只能解除 Farming 连接，不能关闭用户
页面；一个运行中的接入只属于一个 Browser Resource。

Browser 与 Computer 可以安全共享轻量 Backend Capability Service，同时使用独立 CLI
携带的 Agent 名字，把 Resource Identity 与 Mutable Session State 路由到当前 Owner。该名字
是本地路由状态，不是额外权限 Credential。Farming 不注入或托管第二套 Browser/Computer
MCP 实现。

Browser Capability Read 始终探测实际生效的 Selection。尚未选择 System Browser 时，Owner
Read 可以持久化探测到的默认值；Read-only Share 只把它用于本次响应，绝不修改 Config Setting。

缺少可选浏览器或 Docker 镜像属于正常的不可用或可安装状态，不是探测错误。Docker 权限、
服务与超时故障仍需以简洁且可操作的提示明确呈现，不把原始命令和镜像摘要当作能力说明。

Browser 的 Stop 与 Delete Transition 必须有界。Cleanup 失败时必须进入 Terminal Failed
State，并保留精确 Resource 与 Process Identity 供显式重试，不能无限停留在 Stopping。
即使 Runtime Close 失败，Isolated Browser 关闭 Last Binding 时仍须释放 Lease；此后只有
Single-binding Isolated Session 可以按精确记录回收 Farming-owned Process，Shared Session
与借用的 Chrome Tab 不能作为 Cleanup Fallback 被 Kill。

Tab Reconciliation 发现最后一个 Owned Tab 消失时，必须通过同一 Session Cleanup
关闭 Runtime 并释放隔离 Desktop Lease，然后才能移除最后一个 Binding。并发 Stop
与 Reconciliation 共用该清理所有权；仍有其他 Tab 时保留 Session 与 Lease。
清理失败须保留最后一条 Resource 及精确 Process Identity，供显式重试。

已建立的 Browser Runtime Stream 拥有一个有界 Connection Transition：
`running -> reconnecting -> running | failed`。一次 Transport 中断不会删除
Resource，但只有同一 Runtime Session 和 Resource Generation 才能完成重连。
固定重连预算不轮询页面内容或 Origin Health。预算耗尽是 Terminal Connection
Failure：Viewer Input 和 Streaming 停止，Agent Activity 不再将该页面展示为
Live Resource，保留的 Failed 行仍可用于精确清理或显式启动新 Generation。
Agent Replacement、Stop、Delete、Server Recovery 和过期 Runtime Callback 都必须按
精确 Owner、Session 和 Generation 对该转换做 Fence。隐藏 Activity 预览只是
浏览器本地 Presentation State，不改变 Resource Lifecycle 或 Connection State。

## Files 与 Language Server

File Viewer 体现同一模型：不同文件类型可以使用不同 Viewer，但共享一份 Project Authorization
与 Editor Workspace。Language Server 是组合 Project 与 Extension 边界的 Built-in Viewing
Capability，不引入第二套 Editor 或 Remote Execution Path。

## 安全与失败

Extension 在边界校验输入，展示当前 Availability，并在前置条件缺失时显式失败。未知或非
Active Agent 名字必须失败，不能回退到其他 Owner 的 Resource；Viewer Connection 仍绑定
精确 Resource。Transport Timeout 造成结果不确定时，必须先对账，再决定是否允许重试。

## 验收标准

验证必须覆盖：Resource Identity、Agent/Config 隔离、Authorization、Lifecycle Transition、
Restart、Reconnect、结果不确定、共享 Presentation、Fresh Capability Read、Agent Home Scope，
以及 Chat/Terminal 共用一套 CLI-backed Capability 实现。

第三方 API 稳定前，还必须定义 Package Trust、UI Isolation、Capability Name Collision 与
External Runtime 必须满足的最小 Lifecycle Guarantee。

## 外部 Agent 接入（A2A）

A2A 是用于外部接入的内置可选插件，不是独立进程。现有后端负责认证传输，扩展负责
Config 私有的启用配置和外部授权管理。默认关闭，已有外部授权也受开关控制；内部 Agent
通信独立可用。只有 Owner 能读写插件配置、签发凭据、查看及撤销授权。保留现有通信授权
API，兼容 CLI 客户端。

配置写入比较权威版本，持久化后才发布。冲突或结果不确定时先刷新，再执行下一次写入。
配置损坏明确报错，重启保留保存状态。外部请求同时要求插件启用及有效的目标范围凭据。
关闭会结束外部观察，包括跨关闭/重开窗口的流，但不取消已接受工作。重新启用恢复有效
授权，不重放请求。关闭时仍可查看和撤销授权。

Plugins 卡片复用共享卡片、表单、选择器和动作规范。接入配置包含地址及仅显示一次的凭据；
普通 Chat 保留来源署名。验收覆盖 Owner 权限、默认关闭、重启及 Config 隔离、版本冲突、
授权撤销、流隔离、关闭时内部通信、结果不确定后的核对，以及 Light、Dark、Paper 的桌面
与紧凑布局。
