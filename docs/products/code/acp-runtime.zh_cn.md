# ACP Runtime

> English version: [acp-runtime.md](./acp-runtime.md)

ACP 是 Farming 结构化 Chat 的协议边界。后端拥有执行、会话身份、有序对话状态和恢复；
浏览器负责呈现。终端文本、助手正文和缓存 UI 状态不能建立运行时事实。

后台任务和当前轮次各有自己的生命周期。运行中的 ACP 执行工具跨过提示请求返回时，Runtime Host 继续等待本轮拥有的命令。明确独立运行的命令和原生子会话保留自己的状态。本轮信息、侧栏和完成提醒都使用后端的同一个结束事件。历史回放用于展示；运行中的工作须由当前会话确认。

agy 返回 `end_turn` 时仍可能在等待命令、工作流或处理结果，或挂着待触发的定时唤醒。活动中的定时唤醒和独立后台任务会在侧栏 Agent 行与对话底部后台面板中持续可见，但不会锁住前台输入与切换操作，也不累加前台耗时。独立命令、子任务或定时闹钟唤醒空闲会话时，Host 会开启独立的自主轮次并单独计时，不篡改此前已完成回复的正文和耗时；重连恢复或取消宽限期之后，通过原生状态核验区分真实后台唤醒与晚到的历史回放。Host 在最后一个命令和后续回复结束后检查本会话待处理的唤醒，持续静默则报告结果未确认。点击等待提示可展开本轮等待的命令、定时唤醒和独立后台任务。命令或定时唤醒有归属明确的活动 ACP 终端或提供方支持的任务句柄时，可单独停止。缺少单项控制时，面板标明「停止当前轮次」的作用范围，Host 确认对应任务已退出后才返回成功。工具取消后结束对应命令的等待，并在历史中保留已取消状态。Claude 和 Codex 的原生异步任务按任务 ID 更新。Pi 和 Qwen 报告的自主轮次归属发起会话。部分 Qwen 版本省略轮次 ID，这种结束事件只能关闭同会话中由结构化后台通知开启的回复。中途补充消息沿用原生 steer 能力；显式停止、进程退出和等待超时分别处理。

agy 的「终止」按钮会通过所属会话请求执行原生 `manage_task`。Farming 将 ACP 工具调用（包括后台命令、工作流与定时唤醒）对应到运行中的原生任务 ID，点击时再次核验，即使命令行相同也能分别操作。只有收到对应 ID 的终止工具成功回执和原任务的退出事件才确认成功。确认超时后结果保持未知，Farming 不会重发请求。

agy 未投递的结果可以让所属轮次继续等待回复。Host 排除早于本轮或定时任务的通知。
重启恢复、加载或取消后核验晚到事件、静默超时后继续等待，都需要在同一原生会话中
确认仍有活动步骤，例如正在执行的命令或正在生成回复的模型。未读结果本身不能启动
轮次或延长等待，但在迁移时仍会阻止覆盖该会话。

## 打开历史会话

恢复时先按 Provider、Home 和会话精确复用活动 Agent。相同的并发请求共享一次启动。
Host 负责确认 Farming 内部占用。只有 Provider 适配器收到针对该会话的明确写入冲突时，
才能提示其他客户端占用。历史缺失和内部异常分别处理，通用错误不能证明会话被占用。

历史会话按 Provider、Home 和会话保存草稿及用户主动选择的模型、推理强度和模式。
打开时显示历史模型、推理强度、启动权限默认值和已知可选项，无需启动运行时。
发送时只应用用户主动改动的选项，原会话确认后才能入队。恢复出的权限与显示的默认值不同时，输入框显示实际权限并保留草稿，等待用户再次发送。拒绝、超时或离开页面时
不入队，保留草稿，等待用户主动重试。

History 先分段加载历史记录。所有者打开的可见预览会跟随会话文件或 SQLite 数据库及 WAL 的变化，
记录未变化时返回 204。已挂载项目中的托管 Codex 还可通过空闲且兼容的适配器调用
`_session/read`，用游标读取最新一轮。旁观不注册 Agent，也不占用写入权。只读分享不会启动适配器。
适配器不支持或读取失败时，仍展示文件记录。每个视图同时只读取一次，翻页、退出或切换
会话时丢弃过期响应。阅读和编辑草稿均不申请写入权。点击发送后暂停跟随，恢复 Chat 并回放原会话，
补齐最后一次读取和取得写入权之间的消息。在活动 Agent 列表中核对原会话身份后才将消息入队。
只有明确的外部写入冲突才允许用户选择等待释放后自动发送，最多等待两分钟。取消等待或入队前离开会话会保留草稿并取消发送。
启动结果不确定时必须先查询状态，
查询本身不会发送消息。
失败原因随创建操作的失败结果保存，供状态查询使用。

## 上游接入参考

新增或审查 Provider 接入时使用以下一手资料。必须对照实际安装的 Adapter/Runtime 版本、
发布说明和源码；最新文档或上游功能列表不能证明 Farming 已接入并验证了该功能。
链接最后核对日期：2026-11-13。

| Provider | ACP 接入文档 | 协议细节与变更 |
| --- | --- | --- |
| Codex | [Codex ACP Adapter](https://github.com/agentclientprotocol/codex-acp#readme) | [Adapter 文档](https://github.com/agentclientprotocol/codex-acp/tree/main/docs)；[变更记录](https://github.com/agentclientprotocol/codex-acp/blob/main/CHANGELOG.md) |
| Claude Code | [Claude Agent ACP Adapter](https://github.com/agentclientprotocol/claude-agent-acp#readme) | [Adapter 文档](https://github.com/agentclientprotocol/claude-agent-acp/tree/main/docs)；[变更记录](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/CHANGELOG.md) |
| Pi | [pi-acp Adapter](https://github.com/svkozak/pi-acp#readme) | [Adapter 源码](https://github.com/svkozak/pi-acp/tree/main/src)；以实际依赖包的上游为准，不混用其他同名 Adapter |
| OpenCode | [ACP 参考](https://opencode.ai/docs/cli/acp/) | [变更记录](https://github.com/anomalyco/opencode/blob/dev/CHANGELOG.md) |
| Qoder | [ACP 接入](https://docs.qoder.com/cli/acp) | [CLI 参考](https://docs.qoder.com/cli/cli-reference)；[发布说明](https://changelog.qoder.com/cli) |
| Qwen Code | [Zed/ACP 接入](https://qwenlm.github.io/qwen-code-docs/en/users/integration-zed/) | [架构](https://qwenlm.github.io/qwen-code-docs/en/developers/architecture/)；[ACP 客户端与轮内输入语义](https://github.com/QwenLM/qwen-code/blob/main/packages/qwen-live/src/adaptor/acp-adaptor.ts) |
| Antigravity | [ACP 接入与行为](https://antigravity.google/docs/ide/extensions/acp)；[CLI ACP 入口](https://antigravity.google/docs/cli/acp/) | [CLI 变更记录](https://github.com/google-antigravity/antigravity-cli/blob/main/CHANGELOG.md) |
| DeepSeek Harness | [DeepSeek Harness (`dsh --profile acp`)](https://github.com/deepseek-ai/deepseek-harness#readme) | [`@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh)；仅 ACP 运行时（提供 `session/resume` 但无 `session/load`，使用 `DSH_HOME`） |
| GitHub Copilot | [GitHub Copilot CLI (`copilot --acp --stdio`)](https://docs.github.com/copilot/concepts/agents/about-copilot-cli) | [`@github/copilot`](https://www.npmjs.com/package/@github/copilot)；Chat（ACP `session/load`、`_session/steering`、`allow_all` 权限选项）与 Terminal（`--session-id` / `--resume`、`COPILOT_HOME`）双模式 |

Codex 和 Claude 链接描述各自的 ACP Adapter 项目；Pi 链接描述 Farming 使用的独立维护
Adapter。它们不能与原生 CLI 文档或同一 Agent 的其他 Adapter 混为一谈。

### 以 Zed 作为客户端参考

结合 Provider 文档参考 [Zed External Agents](https://zed.dev/docs/ai/external-agents) 和
[Zed 源码](https://github.com/zed-industries/zed)。存在本地副本时，使用不跟踪的
`reference/zed`，得出结论前记录其 Commit 和工作区状态；本地快照可能早于当前协议行为。

[ACP Transport 与版本适配](https://github.com/zed-industries/zed/tree/main/crates/agent_servers/src/acp)
和[共享 Thread 状态](https://github.com/zed-industries/zed/tree/main/crates/acp_thread/src)
可用于对照能力协商、提交回执、取消、历史、配置、权限、提问和压缩。
必须区分 Zed 原生 Agent 与外部 ACP、ACP v1 与 v2。排队、取消后发送和实时 Steer
是不同操作，不能因 UI 文案相似而混用。参考实现不能覆盖 Farming 的所有权、Hard Stop、
隔离和不确定投递契约。

兼容性验收遵循 [Provider 接入审查](test/acceptance-dogfood-plan.zh_cn.md#provider-接入审查)。

Zed 参考源码包含 ACP v2 回执/状态实现；必须核对实际选用的连接路径，才能判断是否已启用。
Farming 当前协商 v1，拒绝其他 wire 版本，并声明会话通知能力。读取 Plan 不授予编辑操作。
MCP 注入受 Provider 能力约束；Adapter 无法与当前运行时组合时，必须在启动前明确拒绝。

### 实时会话通知

Notices 是按准确实时 Session 隔离、无需回执的 Provider 中立提示。Runtime Host 最多
保留最新 64 条，以客户端生成的唯一身份标识；内容相同的活动提示以新身份替换原条目，
不重复堆叠。Code 与 CRT 展示纯文本标题和可选详情；
未知级别采用中性样式。提示级别不改变 Turn、权限或失败状态。提示不属于聊天条目、
回放日志或持久化 checkpoint。session/load 期间新产生的提示仍可显示；关联会话历史读取
不能复活旧提示。

关闭只移除所属 Session 中指定的提示，且操作幂等。浏览器以 Host 状态为准，重连和多视图
保持一致。关闭失败或超时时保留提示并明确报错。新运行时不恢复旧提示；旧关闭请求的 ID
不能影响新提示。
键盘关闭提示后，焦点返回输入框或关联会话控件，并保留草稿；延迟到达的确认不能再次移动焦点。

下一次用户输入确认接收后，自动清除该输入提交时已有的提示。普通输入以匹配回显或成功且
未取消的响应确认；Steer 使用已有接收回执。提交后新产生的提示仍保留，迟到确认也不能
清掉它们。编辑草稿、输入排队、发送被拒绝或尚未确认，以及 Agent 之间的消息都不清除提示。
这项展示清理不代表提示所描述的问题已经恢复。

## 所有权与 Provider 边界

| 所有者 | 职责 |
| --- | --- |
| Config 内 Runtime Host | Provider 连接、确切进程所有权、活动操作和有序 Transcript 状态 |
| Farming Server | 认证、生命周期准入、持久请求和浏览器传输；作为 Host 可替换的 Controller |
| Provider Adapter | Executable 与 Home 策略、协商能力、原生历史和 Provider 特有信息归一化 |
| 浏览器 | 草稿、选择、展开和阅读位置；不拥有执行或恢复事实 |

Provider 扩展必须版本化并协商；Provider 名称不是能力证明。通用生命周期和 UI 使用归一化
契约，包括配置、归档、Fork、子会话控制和 Transcript 策略。不支持的功能明确失败。
跨 Provider 改进必须通过等价验收。

ACP 使用 Farming 准备的版本与完整性固定的 Adapter。已有 Session 保留确切启动身份；
Executable 缺失时恢复失败，不重新选择另一个。原生 Terminal 的 Executable 策略独立。
Provider 差异留在 Adapter 内，Codex 另见 [Codex Runtime](codex-runtime.zh_cn.md)。

Host 与 Farming 自有 Bridge 使用 ACP v1 SDK 的 App API，并显式选择 unstable 入口，
保留已协商的 Fork、Elicitation、System Prompt 与子会话字段。SDK 包升级不改变线上协议版本。
准备好的第三方 Adapter 保留自身锁定的 SDK 依赖；Host 的 SDK 版本不能覆盖 Adapter
独立审查的协议运行时。

共享连接必须支持独立多 Session，并绑定规范化 Project、Provider、Agent Home 与启动身份。
每个 Session 独立拥有配置、权限、workspace、MCP 输入、Turn 和恢复状态。同一 Host 内，
一个 Provider Session 最多一个实时所有者；释放一个不能停止其他 Session。共享进程环境
不能泄露某个 Session 的凭据或操作环境。

即使 Project 和 Home 相同，每个 OpenCode Agent 也使用独立的 ACP 进程。
其 Shell 工具继承进程环境，共享进程会导致 Farming CLI 无法安全识别调用方。

DeepSeek Harness（`dsh`）是仅支持 ACP 的 Provider：每个 Agent 启动独立的
`dsh --profile acp` 进程，绑定到工作区目录与 `DSH_HOME`，不提供交互式 Terminal
运行时。由于 DeepSeek Harness 只声明 `session/resume` 而未提供 `session/load`，
恢复时优先保留 Farming 本地 ACP checkpoint；恢复外部创建且尚无本地 checkpoint
的会话时，则从持久化的 `session[.vN].jsonl[.zstd]` 日志回放对话内容。

GitHub Copilot（`copilot`）同时支持结构化 Chat（ACP）与交互式 Terminal 双模式，
并共享同一个 `COPILOT_HOME` 会话存储（`session-state/<session-id>/{events.jsonl,workspace.yaml}`）
与运行时切换。每个 Chat Agent 启动独立的 `copilot --acp --stdio --no-auto-update`
进程，确保其 Shell 工具与本地 MCP 子进程继承隔离的 Agent 环境；握手时声明
`github.com/copilot.interactive: true`，通过原生 `allow_all` 权限配置选项独立于
`mode` 协商审批策略，并支持原生 `_session/steering`。

Browser 与 Computer 使用实例内共享能力服务。Session 身份用于路由，本身不是授权。
操作上下文与 bootstrap 指令不能决定用户的回答语言。

## Session 身份与配置

[Provider Session 身份契约](provider-session-identity.zh_cn.md)负责持久身份与范围。
临时启动身份不能授权 History、恢复或 Fork。私有附加目录和 MCP 输入随恢复保留，
不成为普通浏览器清单。

用户确认显式覆盖前，以 Provider Session 和 Agent Home 默认值为准。覆盖按稳定选项身份
保存，不按显示名称；加载 Session 后恢复。已保存模型不在当前清单中不代表已移除：保留
选择、提示警告并阻止 Prompt/Steer，直到恢复成功或用户明确替换。其他确实不兼容的选项
可只移除对应覆盖并警告；传输失败不是不兼容的证据。

模型选项可通过 `_meta.farming.modelConfig` 携带版本化的逐模型推理能力（版本 1，
`reasoningOptions` 为可选档位）。存在该信息时，共享模型选择器按对应模型的档位显示，
包括空列表；不能用另一个模型当前的推理选项来确认组合可用。不提供该元数据的 Provider
继续使用其声明的 Session 级控件。

模型与推理档位目录来自所选运行时及 Agent Home。Farming 不得预设模型目录、把保存的
偏好补成可选项，或在发现失败后改用静态选项。原生启动选择器每次打开时查询原生运行时；
ACP Session 使用 Provider 声明的配置。发现必须有时限并明确显示失败，迟到响应不得
填充另一个 Home 的选择器。继承配置表示交由 Provider 决定，不能证明某个具体模型或
推理能力可用。Antigravity 要求原生 ACP 运行时（1.5.5 或更新版本）。Chat 默认通过
`--disable-telemetry` 关闭 agy 遥测。在「插件 → Agent Homes」勾选「允许 agy 在 Chat 中发送遥测」后，
该 Home 新启动的 Chat 进程沿用 agy 自身的遥测偏好。已运行的进程、Terminal 和 Farming 自身的遥测设置不受影响。
Chat 使用确切 Agent Home 启动
`agy acp`，直接消费其声明的模型、思考档位、权限和 Session 生命周期。Farming 不解析
`agy models`，也不把 print 模式输出转换成 ACP；系统上下文通过原生 ACP 元数据协议追加。
运行时未声明的能力保持不可用。
当运行时声明 Fork、load 和 close 能力时，Chat 可以在同一工作树分叉空闲的 Antigravity 会话。
子会话使用独立进程并继承源对话记录。工具详情和权限请求会展示原生自动审核结果与升级原因。
客户端 MCP 服务要求 agy 1.5.26+，以防凭据写入会话历史；远程传输方式还须由运行时声明。
agy 1.5.27+ 可接收视频和 PDF 原件作为嵌入资源，音频按握手声明的能力发送。
启动与恢复必须在打开 Session 前拒绝过旧或无法确认版本的 Antigravity 可执行文件。
Adapter 边界把旧版保存的推理设置映射到原生配置标识，并按当前可选值验证；
显式原生设置优先于同一设置的旧版表示。

新 Agent 的默认权限由后端在启动时解析。Config 的默认跳过权限设置优先于已保存的
启动配置默认值；本次启动的显式权限选择优先于该全局默认。浏览器不得把缓存默认值
当作显式选择提交。修改全局默认不会改变现有 Session 的权限。

Provider 声明权限模式时，初始化必须在接受输入前把解析后的选择应用到当前 Session。
优先通过模式配置选项修改，并核验返回值；仅提供旧模式接口的 Provider 使用
`session/set_mode`。缺少声明的目标选项、拒绝修改或未确认修改时，初始化明确失败，
不重试该修改。执行模式必须与 Composer 的选中值一致。恢复时已保存的 Session
覆盖优先；后续显式模式修改取代启动时的审批策略。模式表示思考强度或 build/plan
行为的 Provider 保留原有设置，按其原生权限行为或 ACP 客户端审批协议执行。
权限默认值不得改变共享同一进程的其他 Session。

当原生模式把工具审批委托给 ACP 客户端时，Adapter 可以在原生模式之外提供 Session 级的
完全访问策略。Host 必须先确认原生委托模式，再以 `allow_once` 批准每次请求；不得创建
永久允许规则或启用进程级的跳过权限参数。原生自动与手动模式保持独立，委托到客户端的
请求仍需交互批准。模式切换、原生更新和 Checkpoint 恢复使用同一配置所有者；被拒绝或
未确认的切换不能开启完全访问，也不得重放。已有的自动模式保存值仍恢复为自动。
已确认的原生权限变化也必须替换保存的 Session 覆盖，避免恢复时重新启用已被取代的
完全访问选择。单纯的历史回放不能创建新的覆盖设置。

已接受的模型、推理和 Fast 变更，在核对同一 Config 内确切 Home 身份后，只更新请求涉及的
新 Agent 默认字段；恢复不回写默认值。Session 变更成功而默认值保存失败时报告部分成功，
不重放 Session 变更。排队配置先于后续输入应用；只有确认应用的模型变更才产生持久对话分界。
首次输入前选择模型不产生分界。后续变更等下一条输入发出后才显示；两条输入之间的多次
选择合并为一条分界，切回原模型则取消分界。待生效/已应用状态独立于历史锚点持久化；
压缩或不完整回放不能把尚未用于输入的选择变成已应用历史。

首次 Session 创建需要认证且存在登录方式时，保留已初始化连接和可见 Agent，直到 Provider
确认 Session 身份前禁用输入。登录、失败和关闭都有有界结果；迟到登录结果不能重建已关闭 Agent。
认证时，Provider Adapter 可为已公布的登录方式标注设备码、主机浏览器或主机密钥。
密钥是否已配置取决于实际运行的 ACP 进程环境。登录提示只包含变量名与配置状态，
缺少密钥时显示“未配置”。未识别的登录方式保留 Provider 提供的说明。
认证请求中的交互提示由登录卡片展示，即使还没有 Session 也能应答。一次性验证码只在
当前请求有效期内展示，不写入聊天记录或检查点。交互登录默认限时三分钟，结束后清除
本次验证提示。重试需用户重新选择登录方式，旧请求的应答不能完成新请求。

## Turn 与变更语义

Runtime 状态、Turn 结果和请求准入是三个独立事实。一个 Session 对冲突的 Prompt、Steer、
Cancel、配置和子会话操作排序，并以 binding 代际和确切 Turn 身份隔离结果。

| 转换 | 必要证据 |
| --- | --- |
| 新请求 → 已准入 | 在统一期限内核对身份、能力、内容哈希并在内存准入 |
| 重复请求 → 原操作 | 请求 ID 和完整意图一致；内容改变视为冲突 |
| 已准入 → 执行 | Provider 发送边界再次验证当前所有权 |
| 执行 → 结算 | Provider 结果及已准入通知前缀；接收输入不等于完成 |
| 投递不明确 → 未知 | 保留原身份和证据，只核对，不自动重放 |
| 取消 → 中断 | 确切 Turn 结算；迟到结果不能结算更新的 Turn |

排队的后续消息在开始准入前可编辑或丢弃。Live Steering 同时要求已协商能力及后端仍拥有
运行中、未结算的 Turn；原生完成立即禁用 Steering，即使响应尚未结算。不确定写入不能
自动转为排队重试；迟到确认不能恢复已完成 Turn 的忙碌状态。Provider 自发续跑使用同样的
Turn 开始与结算规则。

Steering 的传输方式由 Provider 边界负责。通用扩展和旧 Codex 扩展要求对应能力声明。
经验证的 Antigravity 原生服务使用并发 Prompt：先前 RPC 在交接时以非取消状态返回，
但逻辑 Turn 保持运行，直到所有在途 Prompt 结算。确认前的协议拒绝只影响该条输入；
确认或首次回显前的内部错误也可能来自已接手的请求。运行中 Turn 内先前所有者的非取消
交接、有序回显块（在发送实时回显的版本上）或该 Prompt 自身的非取消响应只确认一次输入。
未确认的取消响应不会替换当前所有者的结果。投递后超过接纳期限只报告结果未知，继续保留
原接收凭据以处理迟到确认，不能将输入恢复成可重发的草稿；未确认或仅回显了一半的多块
输入必须先结束才能发送下一条输入，而已确认的输入在整个 Turn 内保留回显槽位，以确保
旧版本的延迟回显按顺序去重。
Qwen 通过反向拉取输入，只有所属 Session 的请求证明支持后才启用；待投递输入有界，
每条只拉取一次，投递前超时、取消或 Turn 结束时撤回。等待两种传输的确认都不能占住
Turn 控制锁阻塞取消。未知投递不能重放为新 Prompt，排队能力本身也不代表 Live Steering。

Provider 已接管的 Turn 不受 Farming 施加的总时长或无输出时长限制，此规则适用于所有
Provider 以及主、子 Session。长时间工具执行保持运行，直到 Provider 返回结果、显式取消
或权威故障。Adapter 关闭可选的 CLI 整轮时间限制。初始化、准入、控制、读取和取消清理
仍有等待期限；观察超时不结束执行，Provider 超时也不能报告为完成。Provider 服务自身的
限制，以及显式指定的工具或 Goal 预算，与 Farming 的 Turn 生命周期独立。

权限与提问请求有独立身份和有效期。收到问题不暂停 Turn；回答、拒绝、撤回和请求取消只
结算一次，只有实时 pending 集合授权回答。结算后问题留在原时间位置；恢复后没有实时
resolver 的记录只读。“稍后”只折叠问题，不回答或过期它。不确定回答投递不能重放。
问答历史保留原题、各题对应的回答以及所选选项的显示名称。适配器通过用户消息投递回答时，
按准确的消息标识将回执归入已回答卡片。用户独立发送的同文消息仍然可见。

Provider 发送原生子会话更新时，Farming 独立于根 Turn 跟踪子会话的父级和生命周期。
根 Turn 完成后，用户仍可从所属 Agent 回答实时子会话请求。Farming 通过原 ACP 请求
返回答复，并根据经校验的会话关系或精确的子工具引用标注来源。仅标识根会话的表单
显示在根会话中。工具结果只在所报告的子会话确实属于该工具会话时链接子会话记录。
观察子会话不授予控制权或历史读取能力。旧版 OpenCode ACP 可忽略客户端扩展，继续使用
原有协议。OpenCode 在 Project 目录启动 ACP 进程，通过 ACP 接收每个 Session 的工作目录。

### Chat 目标

每个在线会话由 Host 管理一个目标。点击摘要，在可滚动的窗口中查看全文和用量。完成记录和分享页面只读。
操作必须匹配 Agent、会话、运行时世代和目标版本。用量更新不影响编辑。目标内容、身份、归属或状态
发生变化时，旧的编辑和取消确认失效。每次只允许一个变更。拒绝后保留草稿。超时或断连后重新读取，
不自动重发。

ACP [命令列表](https://agentclientprotocol.com/protocol/slash-commands)可能早于或晚于会话创建结果到达。
只采纳当前会话的命令。同名技能不能授予目标控制权。Host 通过 `goalControl` 提供当前可用操作。
只上报目标、未提供控制能力时保持只读。省略目标时保留原值，显式 null 清除，非法数据不覆盖有效状态。

| Agent | 会话能力与行为 |
| --- | --- |
| [Codex](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/goal-extension.md) | AIR v1 `_session/goal` 支持设置、暂停、恢复和清除。以匹配的会话更新确认操作，即使请求仍在等待本轮结束。编辑暂停中的目标会恢复执行。暂停和清除不打断当前轮次。 |
| [Claude Code](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/docs/air-extensions.md) | AIR 只提供设置和清除时，暂停会清除原生目标并在 Farming 保留文本。恢复时重新设置，进度可能重置。 |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/goals/) | 按查询结果识别协议。V2 操作校验目标 ID 和版本，编辑时保留暂停状态。旧版使用已公布的命令和清除接口，暂停时保留文本，显式恢复后重新设置。 |
| [Qoder](https://docs.qoder.com/cli/goal-reference) | 要求会话公布管理子命令。Host 只读核对本会话的目标记录。设置或恢复明确报告无法启动交互界面、且已保存活动目标时，Farming 发起一轮工作请求。Qoder 会合并空白字符，替换目标可能重置进度。 |
| [Antigravity](https://antigravity.google/docs/commands/goal/) | 会话公布 `/goal` 后，目标入口与手动输入都可使用。暂停停止目标的前台轮次，恢复时重新发送，完成后由用户验收。 |
| [Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) | 已开启 Autopilot 和 Allow All 且公布 `/autopilot` 时使用其目标命令，其他会话按现有权限发送普通请求。 |
| OpenCode、Pi、DeepSeek Harness 和其他未协商出目标扩展的会话 | Farming 通过普通 ACP 请求管理目标。 |

没有原生目标控制的 Chat Agent 通过一轮普通提示执行文本目标。Farming 跟踪目标，不自动循环或推断成功。
暂停和取消只可中断该目标启动的轮次，暂停时编辑保持暂停，继续时仅发送一次当前目标。
本轮结束后可手动标记完成。会话恢复时，Farming 保留的目标保持暂停，不自动开工。原生更新优先。
完成后在会话中保留一条带已报告用量的记录。含附件或引用的目标也由 Farming 管理，首轮发送完整上下文，
恢复时沿用本会话，不重复发送附件。终端保持各提供方原有的命令或文本输入方式。

## Transcript 协议

Host 将类型化 Provider 历史与实时事件归约为一个有序流。文本、工具、补丁、媒体、权限及
关联会话证据保持结构化。Provider 文本启发式留在 Adapter 边界。Reducer Entry ID 标识
时间段；同一 Provider 消息在中间插入其他条目后继续输出，不能覆盖原位置。

Adapter 区分消息增量与累积快照，并保留原生消息边界。最终结果与流式文本核对：相同回显
不重复，补全文本只追加后缀，独立最终回复在进度消息之后仍然可见。矛盾快照明确失败。

独立的原生回复即使正文相同也保持独立。完整 Turn 结算后，若较早的纯文本回复或思考与
纯文本最终回复完全一致，Chat 将其显示为带明确标签的折叠记录。记录保留原位置、身份、
完整正文及复制操作，思考与回复使用不同标签。此展示规则覆盖所有 Provider 及关联会话
预览，不修改原生历史或后端事件。实时输出、被截断的正文、不完整历史页、媒体及跨输入或
Steer 的内容不能据此判定为重复回复；展开记录可查看原文。

Reducer 只将首次输入回显与最新一条普通用户输入匹配，且该输入必须是在当前运行中
接纳、尚未结算、尚未绑定原生消息身份的输入。穿插的输出或 Steering 不打断匹配。
预期的线上内容块按序只消费一次；Adapter 可识别原生命令的已知精确转换。
原始富内容保持不变，绑定身份后按身份归并后续分块；不同身份、已消费完的回显和
已结算输入保持独立。Checkpoint 恢复不会重新开启按内容匹配首次回显。

标准压缩更新与摘要增量按 compaction 身份归并为同一实体，保持首次出现的时间位置。
摘要快照替换、增量追加、省略保留、显式 null 清除。富内容摘要、失败详情和取消状态
随 checkpoint 保留。Provider 压缩标记归一到此契约；重试状态保持可见，直到明确清除
或 Turn 结束。两者都不能冒充助手回答。

原生终端输出与客户端创建的终端不同。按 Provider 的追加/替换语义消费已声明的元数据
通道，保留有界输出和退出证据，不给只读展示终端授予进程控制。一个工具调用内的终端
身份不能改变；工具详情与 transcript 投影使用同一份输出。写入历史和裁剪预览之前
归并镜像输出，独立的工具内容仍保持结构化。

Provider 子会话事件在 transcript 和权限路由前归一。父会话信封不代表子会话输出是
父会话回答；核对子会话身份、已声明父会话和报告深度，保留关联，按实际子 Session 路由。
观测元数据不授予子会话取消或远程历史读取能力；权限请求保留原始子会话所有权。

- Checkpoint 标明 Agent、Provider Session、runtime epoch 和 revision。Delta 要求同一
  身份及确切前序 revision；缺口、reset 或身份变化必须换 checkpoint，过期结果不能发布。
- 读取声明覆盖范围。旧页不能推进实时尾部 revision、套用当前 Turn 状态或成为实时 delta
  基线。浏览器保留有界连续窗口；尾部被淘汰后，返回最新需读 checkpoint。不同版本的历史页
  不是同一原子快照。
- Host 在跨进程传输前限制投影大小。大工具/媒体内容使用不可变、身份绑定的分页读取，offset
  必须连续。过期、容量、断连和身份变化明确终止读取，不向浏览器传输无界原始 Entry。
- 可见面板共享引用计数订阅；慢消费者只保留最新 checkpoint 标记，不累积事件队列。读取
  single-flight，合并更新 revision，不等待 Provider 停止输出。
- 预备投影和保留视图有界，并按包含 projection revision 的完整身份隔离，只加速同一权威
  读取路径。缓存控件在最新读取确认前不能操作。
- Agent 原生历史通过 ACP 读取，是对话正文的权威来源。常规 checkpoint 只保存 Farming
  元信息（来源校验证据、Fork／模型分界、待应用配置和补丁决策），不重复保存完整对话。
  仅在来源校验或原生回放遗漏媒体时保留所需输入证据。完整快照限于显式保留的侧聊离线
  视图或内存中的 Fork 交接。重连始终使用 Provider 权威回放，旧 checkpoint 不能授权跳过。
- 切换运行模式时，同一 ACP Host 可以从有限的内存缓存补回缺少的回合时间和编辑差异。
  Home、Session、工作目录和有序输入前缀必须一致。编辑差异还要求已完成的编辑调用
  ID 和输入一致，优先展示原生差异。缓存淘汰或 Host 重启后，以 Provider 回放为准。
- Prompt、Steer 投递与确认不得等待 checkpoint 或 Agent 状态持久化。内存负责顺序和
  去重；后台合并快照，不能回滚更新的实时状态。写入失败作为诊断信息，不视为 Provider
  投递失败。进程突然退出后，缺失或过期的准入证据保持待确认，绝不自动重发。

读取期限和有限重试最终进入可见错误与显式 Retry。Retry 只读状态，不重发 Prompt。身份
改变立即隔离旧内容；已有有效部分内容在等待结算时保持可读，无法完成则显示读取错误。

## 关联会话与 Fork

标准子会话关联为侧栏提供身份信息，不生成 Chat 活动记录。Chat 协作展示只呈现实际活动
和通信事件；没有事件时不显示标题。关联信息或已完成工具均不能证明子 Agent 的活动状态。

每次显式创建 Side Chat 都通过现有 Fork 准入，在持久父 Session 下保留独立的子会话身份。它继承上下文，
不继承继续父任务的授权。双方草稿、控件和 Turn 独立；打开或关闭面板只改变观察，不改变执行。

原生子会话 ID 和能力绑定直接父 Runtime 的代际。关联先于子会话消息，不能变更所有权。
只有子会话权威证据能结算其状态；父完成/取消以及未知活动不能合成子结果。有协商能力时
读取最新有界清单；不可用是错误，不是空列表。历史读取验证祖先关系，不启动、加载、恢复
或取消 Session。

已暂停、已取消和已中断的子会话在导航和详情标题中使用中性状态样式。停靠的详情面板在
子会话名称旁显示状态。失败使用统一的错误样式，具体错误详情在可用时仅展示一次。
子会话支持终止时，终止操作复用命令终止的控件样式和图标。

关联历史同时限制 Turn、条目和字节量，cursor 绑定身份。展示分段不能再次裁剪已经有界的
Provider 页面。原生子会话续跑保留身份，旧 Turn 输出不能改变新 Turn。引用子内容只追加
到父草稿，不自动发送。

Fork 要求已证实的稳定对话边界。活动 Turn 中只允许 Adapter 在该 Turn 之前 Fork，不中断
源会话，也不复制未完成输出。子会话必须进入自己的 Agent 环境；新 Session ID 本身不证明
环境隔离。确切创建失败可清理原对象；启动结果不确定时保留子会话等待核对。重启不重放
pending Fork，不猜测缺失所有权。

继承历史分界由子会话持久拥有。恢复时核对有序用户输入前缀，再绑定回放条目；历史缺失或
压缩后无法核对时明确分界不可用，不能移动或猜测位置。

空闲 Side Chat 五分钟后可释放 Runtime；无显式挂接监督时为一分钟，释放前再次检查。
活动任务、待处理输入与原生子会话活动阻止释放。历史仍保留，新显式消息恢复同一 Session，
不重放旧输入。父归档包含其 Side Chat 和已证明的原生后代，失败或清单不完整阻止成功。
父停止释放确切拥有的子会话与 Resource；父不可用时拒绝子输入。并发删除子会话时，
父清理须等待子删除结算；已删除的子会话满足释放条件，仍存在且清理未获证明的子会话
使父操作持久化为带错误的阻塞状态，不能在返回后仍停留于处理中。

子 Agent 创建面板立即显示已捕获的引用，并允许先编辑准备草稿；发送须等待子会话的
持久身份就绪。成功时原子迁移草稿；关闭或切换面板不会取消 Fork，迟到的结果也不得
重新弹出面板。准备请求保留幂等请求身份，用于超时或刷新后的显式核对；准备中重复
点击观察同一请求。失败保留草稿，不自动重复创建。

Goal 和当前计划在会话正文与输入框之间占用独立空间。Chat 将浏览器预览合并到工具栏入口，列表开关和更新都不改变正文高度或输入框位置。内容超过
高度上限时，活动区内部滚动，正文与输入框各自保持可用。Goal 和计划状态来自各自的会话记录。


## 在聊天中分派任务

在 Farming 的聊天会话内执行 `farming spawn --id KEY --title TITLE --task TEXT`，
默认使用当前提供方创建子 Agent。也可在 `--` 后指定其他聊天命令，或通过可选的
`--icon provider`、`--icon <emoji>`（单个原生 emoji）或 `--icon auto` 指定该委派子 Agent
的图标，不污染标题与提示词；不指定时沿用默认槽位图标。
重试沿用原来的任务标识，同一标识对应不同任务或图标时会拒绝创建。加上
`--independent` 可独立创建。终端、无任务和临时项目的启动方式保持不变，且不接受 `--icon`。
未显式指定权限选项时，创建的子 Agent 遵循 Farming 的默认跳过权限设置，
并从已具备完全权限的上级继承完全权限。

用户只需和主 Agent 沟通。侧栏按直接上级折叠展示，返工、进展汇报与恢复时保留同组的头像
及持久化的 `--icon` 设置。
子 Agent 可以再向下分派一层。整棵任务树共用五个执行名额，等待中的上级让出名额。
上级结束当前轮次后，Farming 会合并已交回的结果，自动唤起直接上级继续处理，
关闭网页也能运行。上级用 `farming children --json` 查看状态并核对交付物，
然后对自己的直接下级执行以下操作。

- `farming children send ID --revision N -- TEXT` 在原会话内排队追加返工；回执明确返回
  `delivery: "queued"` 以及当前执行版本 `executingRevision`（若上一版本仍在运行）和待执行
  版本 `queuedRevision`，不把尚未派发的请求说成已投递。
- `farming children accept ID --revision N --through S` 确认已验收的消息序号，
  归档对应的空闲会话，并释放与该运行实例和会话匹配的看板认领。上级仍需验收和关闭卡片。
- `farming children stop ID --revision N` 停止该分支。人直接接手也会结束该分支的自动管理。
- `farming parent report -- TEXT` 允许运行中的直属子 Agent 使用既有受信 Agent 身份向原直属父
  发送单向进展汇报。父忙时排队，子不等父回复即可继续执行；投递采用专用的子级单向进展提示，
  不会冒充用户、不会自动验收、也不会结束子任务。若父忙期间子已进入 `review` 或 `blocked`，
  同 revision 尚未投递的汇报会随最终状态一并保留在 `farming children --json` 的 `reports`
  中供父查看（不触发重复唤醒），直到验收、停止或进入新 revision 后清理；过期、已停止或
  已被人工接管的子 Agent 无法发送汇报，未派发汇报会在停止/接管时清空。

`farming children --json` 直接复用运行时真实状态暴露 `runtime`（`state`、后台命令数
`backgroundCommands`、待批准数 `pendingPermissions`、待答复数 `pendingElicitations`、
定时唤醒 `scheduledTasks` 与 `nextWakeAt`）、当前执行与待执行版本（`executingRevision`、
`queuedRevision`）以及真实能力字段（单子级 `capabilities.supportsSteer` / `canSteer` 与
顶层 `availableSlots` / `remainingDepth` / `maxParallel`），不猜测网络原因，不虚构能力；
各委托命令在需要时返回简短 `next` 提示下一步，避免父 Agent 轮询。

执行中的子 Agent 连续 10 分钟没有新回复、工具状态变化或输出变化时，Farming 会唤醒
直属上级检查进度。到期提醒会合并，上级忙时等它空闲后再核对。持续静默时，每个子 Agent
每 10 分钟最多提醒一次。上级可用 `farming children --json` 查看受监测轮次的静默时长
`quietForMs`。用量更新、思考片段和历史回放不会重置计时。排队、定时等待和等待人工
输入期间不提醒。静默命令可能仍在正常运行，是否干预由上级决定，交付时仍会正常通知。

派发前先把意图持久化到 Config，恢复时按原会话和请求回执核对。投递结果不确定、
修订变化、有待决操作或产生了新消息时，需要重新查看再验收。关闭网页或重启运行时后，
上级仍可查询任务结果。

## Agent 通信与 A2A

共享 Agent 指令默认独立工作。联系同伴必须源于用户要求通信，或当前有具体依赖、阻塞、
已核实的并发冲突，且需要该接收方采取行动或回答。共用仓库、主机、文件或历史任务不构成
联系理由。进程存活（`status: running`）或 Agent Card 可用不代表正在工作；应检查当前
`chatTurn` 状态，涉及资源时核实其归属。没有上述具体需要时，不打扰空闲、已完成、已停止
或久未活动的 Agent。状态未知也不构成预防性提醒的理由；继续独立工作，向用户报告真正
未解决的阻塞。

必要请求应包含当前证据和具体行动或问题。纯信息和确认回执不授权新工作，也不要求反向
发起请求。跟进前必须读取原请求结果，且确有实质变化或仍需回答的必要问题。Main Agent
的监控遵守同一规则，相关依赖解除后即结束。这是模型指令策略，不是传输层禁止向空闲的
实时 Chat 发送已授权请求。验收应区分向已完成 Agent 发送推测性磁盘提醒、同文件独立
修改、确认消息往返，与真实的当前资源冲突或用户指定联系。

来源是可信协议元数据，与消息正文分离，并进入 Composer 与 Host 的请求哈希。正文、
发送工具成功和引用封套不能证明接收、发送者身份或父子关系。Runtime 生成模型可见的同伴
来源提示，沿用用户既有授权；已知回显不产生重复消息。未匹配的可信输入前缀必须独立于
回放投影保留到后续 checkpoint；Provider 适配器必须从回放用户输入中移除其注入的指令，
使恢复校验比较原始接收正文。历史恢复必须有可信 checkpoint 和
完整核对的输入前缀。

| 契约 | 含义 |
| --- | --- |
| 传输 | 官方 A2A SDK 嵌入现有后端，在配置 base path 下的 `/api/a2a/agents/:agentId` 提供认证 JSON-RPC |
| 能力 | 文本 SendMessage、GetTask、ListTasks、状态/结果流、重新订阅、精确运行中请求取消与受保护 Agent Card；不支持推送通知、任意媒体和 Task continuation |
| 身份 | 本地 Agent 凭据；外部由 owner 签发指定接收方和有效期的授权，与 owner 凭据分离 |
| 投递 | 接收方 Chat 必须在线，本地发送还要求来源在线。每个接收方独立按先后顺序排队。等待当前轮次、审批、用户输入、生命周期变更或提交完成的时间不计入准入超时，也不阻塞人工输入。派发时核对原接收会话，单独开启一轮 Prompt。 |
| 完成 | 关联轮次最终助手正文完成 Task，输入准入和通知摘要不代表完成 |
| 恢复 | Config 内按调用者与消息 ID 持久去重，拒绝用同一 ID 更改请求。重启后仅恢复尚未派发的排队请求，仍需匹配原接收会话。执行结果不确定时不重放。 |
| 跟进 | 新 Task 可引用一条 `referenceTaskIds`；同向跟进或反向回复均要求原参与方及确切 Session，不重开已完成 Task |

SendMessage 默认等待终态或中断结果，设置 `configuration.returnImmediately` 才立即返回。
单次观察限 60 秒；超时或流断开不会取消执行，也不重放请求。流先给出权威 Task 快照，再发布
状态变化与最终结果，不提供模型思考或逐 token 内容。断线后查询或重新订阅原 Task；观察期间
持续核验凭据。

ListTasks 只列出调用方发给所选接收方的请求，支持有界分页和上下文、状态、时间过滤。
结果附件须显式请求，历史可裁剪。Task 是一次请求及其结果，不是 workspace 待办或调度条目。

取消排队中的请求会直接将其标记为 canceled，不中断接收方的当前轮次。
已派发请求的取消仍必须定位原 Host prompt 的 binding 和 turn handle。已派发但尚无
provider-owned turn 的请求、结果未知或已结束请求拒绝取消，不能因此中断后续 turn。
取消确认本身不等于已取消，必须有原请求的 canceled 回执。已证明的执行失败（含排队期间
接收方停止或更换 Session）标记 failed，不确定的投递保留 unknown。

GetTask 只有在原 Host 已结算回执匹配 binding、Session 和请求哈希时才能消除未知状态。
Host 证据丢失/替换则继续未知。已授权调用方可在接收方停止后读取保存结果。撤销阻止后续
访问（包括读结果），不取消已接受工作；同一 peer ID 在不同授权中仍是同一身份。

启动凭据使用 `FARMING_COMMUNICATION_TOKEN`，不进入共享进程环境，30 天过期后重新启动
Agent 获取新凭据。外部授权默认 24 小时，最长 30 天。Token 仅签发时返回，存储保留摘要。
配置 `FARMING_PUBLIC_ORIGIN` 时，以其作为公布端点的 origin（反向代理改变公开协议或主机名时必须配置）。
否则 Agent Card 使用已认证请求的 origin，不公布回环地址。

初始日志每 Config 最多 1,024 条请求 / 32 MiB，不静默淘汰去重证据，耗尽明确报错。
输入/输出文本各限 64 KiB；每 Config 最多并发执行 32 条请求，每身份每分钟 120 次协议调用，
包括结果轮询。单身份最多 8 个同时打开的协议请求，每 Config 最多 128 个。

`farming message send` 必须带 `--id`；`get` 与有界 `watch` 读结果，`--reply-to` 关联新请求，
`list` 查找自己的请求，`subscribe` 输出有界状态/结果事件，`cancel` 精确取消原运行中请求，
`card` 读能力。Owner 使用 `message grant`、`grants`、`revoke` 管理外部访问。接收方最终
回答自动返回；`farming send` 保留原始 Terminal 语义。

外部 A2A 接入是默认关闭的内置可选插件。Owner 在 Plugins → Farming → 外部 Agent 接入 · A2A
中开启，选择运行中的 Chat Agent 并创建限定范围、仅显示一次的凭据。CLI 签发外部凭据也要求
先开启插件。来信复用已有 Chat 会话和外部来源署名，不增加独立「Agent 消息」面板或人工代发表单。

关闭后拒绝外部请求并结束已有外部观察，但不取消已接受的工作。授权保留，重新开启后，
未过期且未撤销的授权恢复可用。内部 Agent 通信独立于这个开关。
所有权及恢复约定见[扩展模型](extension-model.zh_cn.md#外部-agent-接入a2a)。

Agent 来信靠左，头像在气泡左侧，气泡上方显示发送方当前的会话名称。用户消息靠右。
获取名称和跳转时，原生消息须精确匹配 Provider/Home/Session，本地 Farming 消息须精确匹配
发送方 Agent ID 和 Session key。无法匹配或来自外部时，以纯文本显示记录的署名。
每次委派都记录下发时的父会话名称，恢复时沿用该名称。本地发送方没有留存名称时，
显示「Agent」，隐藏内部地址。改名不改写原始署名、时间和消息 ID。
点击名称只选择来源，不恢复执行。原生加密收据显示正文不可读，
不展示密文或从发送方重建。原生发信活动按时间呈现：发送成功不等于已读或任务完成。 发信消息归属该轮
Worked 折叠区。执行期间摘要保留消息总数及紧凑消息行；成功结束且已有结果后，
摘要仅保留数量与尚未确认成功的投递状态，展开 Worked 后按时间顺序恢复消息。每行以目标 Agent 按 Session 身份分配的协作图标开头，
接名称和单行省略的正文预览；Markdown 先解析为可读文字，再截断。点击或键盘激活
消息行可单独展开、收起对应详情，不必展开整个 Worked。状态数量作为次要信息放在
悬停提示中；整组展开按时间显示完整消息及结果。折叠状态只影响本地展示，不重放发送；
完整消息仍按需、有界读取。
Transcript 拥有状态转换和回放；折叠状态仅控制展示，不触发重发或取消。

即使提供方没有附带发送者身份，接收端确认存在的输入也必须可见。适配器通过
`_meta.farming.messageRole: "user"` 将完整原生输入归一到共享会话消息路径，
实时输入复用历史内容转换。相同原生消息 ID 更新同一记录；不同 ID 的相同正文
保留为独立消息。提供方返回提交时的客户端消息 ID 时，适配器以它作为输入身份，
使原生快照与本地 Steer 确认不论先后顺序都收敛到同一记录。确认在原记录上补齐
已接纳状态，保留条目身份；重试不能重新发送输入。本地已接纳输入的回显保留原正文
和可信来源。匹配尚未绑定原生 ID 的活动输入或已验证的历史前缀时，必须比较完整且有序的正文；
内联图片/音频的数据与 MIME 类型参与比较，本地附件的 path/URI 元数据不参与。
只有定位信息的附件不能在缺乏内容证据时视为相同。运行期间的新输入
不能结束当前执行。来源缺失不能成为丢弃正文或猜测发送者的理由。所有受支持的
Chat 提供方都必须在实时接收、历史重放和检查点恢复中满足这些要求；协议夹具
测试不能代替真实提供方验收。

## 交接到新 Agent

交接在已确认来源的 workspace 内，用选定 Provider 和 Home 创建独立编码对话，不停止/
归档来源，也不迁移原生状态。Shell 不能作为来源或目标。

交接在浏览器中按实例 origin 和 base path 记住用户最后一次显式选择的 Chat／Terminal
模式，切换目标、重新打开窗口及刷新页面后仍沿用。没有有效记录或浏览器存储不可用时，
对支持 Chat 的目标默认选 Chat。仅支持 Terminal 的目标使用 Terminal，但不覆盖该偏好。
交接不改写 Provider 的普通新建 Agent 默认模式，普通新建也不覆盖交接偏好。
该记录仅代表选择意图，不是运行时能力的证据。

首条提示指明原生记录，要求先读再答、沿用用户语言、说明理解并等待。记录只作背景，不授权
继续执行；它是可变化的原生历史，不是完整上下文快照。无法读取必须说明。可信交接展示
元数据只通过核对输入前缀恢复，正文自身不构成来源证明。

创建与初始输入复用已有请求身份准入：相同意图加入原结果，改变意图冲突，不确定时不重放
输入。关闭对话框不取消已准入创建；投递失败保留已创建 Agent 身份。Terminal 复用粘贴后
提交协议。启动默认值由后端拥有，Chat 启动失败不能静默退回 Terminal。

## 生命周期与恢复

| 事件 | 必要结果 |
| --- | --- |
| 兼容 Server 连接丢失 | 重连原 Host、恢复权威状态，健康 Session 与活动 Turn 保持所有权 |
| Host/Adapter 丢失 | 证明旧进程所有权，恢复确切 Session、私有范围与覆盖，重读历史；未决执行失败或未知，不重放 |
| 完整停止 / `npm restart` | 硬终止所选 Farming 自有完整进程集合（含 Host 与 Provider），启动新代际 |
| Chat/Terminal 切换 | 拒绝活动 Turn；证明可恢复身份并释放旧所有权后替换；目标启动失败时恢复原 Runtime |
| 归档 | 与恢复及其他确切 Session 生命周期变更串行；Provider 确认归档后才移除 membership |

Server 单独重连是故障恢复，不是另一种主动停止模式。普通启动不能替换拥有实时 Session 的
不兼容 Host。binding 缺失触发确切冷恢复；一种 Runtime 不可用不能阻塞 Server readiness
或无关 Terminal/Files。冷恢复先呈现清单，再有界并行准备 Session，不改 membership 顺序。
恢复本身不算 Agent 活动。

Fork 在任何子会话副作用发生前被准入检查拒绝时，包括绑定缺失、并发变更、能力不可用和版本
过期，应进入失败终态并释放源会话的生命周期准入；跨 Host RPC 也必须保留这项证明。同一
请求返回已保存的失败，新请求可重新尝试准入。
恢复时，仅在没有结果、工作树检查点或匹配子会话的情况下，结算旧版本误记的确切版本拒绝
记录。中断或结果未知的 Fork 仍须核对结果，绝不自动重放。

Controller 回调只由匹配结果、断连或期限结算；传输接收/背压不代表回调完成。Controller
变更使旧回调和预留失效，脱离的 socket 和过期 binding 不能发布。不确定结果不跨连接重传。

支持时，实时归档通过已协商 Provider 连接执行，包括已提交但未完成的 Session；失败不能
另起进程重试。显式重试先读权威历史确认剩余工作；unsubscribe 不证明 Provider writer 已释放。

## 展示与验收

桌面 Chat 在现有视图控件中、Chat 与 Terminal 之前提供左右展开图标，用于在居中阅读列
和当前面板的可用宽度之间切换。宽屏保留 24px 侧边留白和侧栏。该浏览器本地偏好默认
为标准宽度，切换 Agent、刷新后保留；主 Chat 与关联 Chat 采用同一偏好，不依赖 Provider
或运行任务。紧凑布局隐藏控件并保持正常布局，同时保留偏好。左右箭头与现有四角展开的
全屏控件保持区分。

切换宽度前捕获可见阅读段落，重排后恢复其视口偏移；跟随最新内容的读者继续停留在末尾。
切换保留草稿、编辑器和会话身份。存储失败时继续使用内存中的选择，不阻塞控件。
Chat 表格按内容分配列宽，保持代码标识符与数字完整，放不下时在表格内部横向滚动，
不撑宽整个页面。

Chat 复用 [Composer](composer-input.zh_cn.md)、[UI 设计](../../development/ui-design-protocol.zh_cn.md)
与[交互](../../development/ui-interaction-protocol.zh_cn.md)契约。进度可读，详细证据可展开/
收起，实时活动保持紧凑。用时与工具分组摘要跟随界面语言，恢复历史记录后同样适用。用户展开和历史阅读意图跨更新/结算保留。
轮次执行中或历史尚不完整时，紧凑流中保留进度；若某段 Steer 之后仅产出思考摘要与工具动作而无中间助手正文，该段首条与最新一条思考摘要会按原始时间顺序直接展示在折叠动作组旁，且实时活动栏在无粗体标题时自动提取纯文本思考的首句摘要。轮次结束且已有最终答复后，折叠的
执行过程统一收起过程文字、工具证据、已接收的 steer、已结束的问答和 Agent 消息。
每轮的开始请求与结束答复直接可见，无论请求来自用户还是其他 Agent。折叠摘要只统计
中途的用户补充与 Agent 消息；轮首 Agent 请求及来源保持可见，不计为过程活动。
只有权威待处理集合中的问题继续保持可见和可操作。接收 steer
不代表已落实指令，也不要求每条 steer 都有独立答复。
用户主动展开的执行过程在结算后保留原始顺序和展开状态。中断或缺少最终答复的轮次
保留进度，失败原因显示在折叠区外。这些规则同样适用于关联 Session 与恢复后的历史，
不修改存储的消息。展开/折叠由浏览器拥有，不发送、重试或取消输入。失败或未知的
投递继续由输入准入管理，不受结果折叠影响；迟到来信不能证明另一段执行已经结束。
已接收的 Steer 打断助手流式消息时，展示层先合并具有相同明确原生消息标识、种类和阶段的
片段，再渲染 Markdown，Steer 输入保留在该消息之后，避免拆坏链接、代码块和表格。
合并不跨越不同消息、工具、轮次或其他活动边界，也不猜测缺失的消息标识。存储的事件顺序
仍然权威；实时更新与恢复后的历史使用相同的展示规则。
只有存在可渲染的中途条目时才显示执行过程折叠入口；仅有开始请求和结束答复的轮次不产生
空入口。摘要计数和展开内容对应同一组中途信息。折叠不改变轮次边界、结果归属或 Provider 执行状态。
已接受输入可跳到最新，
后台更新、分页和布局不能强制导航。开启「轮次吸顶」（`stickyTurnPromptEnabled`，在「设置 → 界面」
中默认开启）时，跟随最新内容期间新追加的用户轮次在发送时临时保留空间，同时露出上一条回复的末尾。
保留空间按实际渲染的吸顶覆盖区与后方排队输入占用的布局计算。
手动滚动时只缩减视口下方多余的留白，不移动阅读位置；离开后再次进入 Chat 则使用内容自然高度。
跳到最新按钮只提示视口下方仍有实际内容，不把留白算作内容；历史分页未包含最新内容时仍保留按钮。
当某一轮的内联用户消息滚出视口顶部时，视口顶部固定展示该轮用户消息的紧凑摘要，点击可定位回该轮起点。手机上摘要保持单行，旁边的正文可见，也可触摸滚动。
读取失败与执行失败分开；启动不是活动 Turn。

Turn 失败的分类和服务商原始原因直接显示在活动折叠区外，保留已产生的部分回答。
后端根据包含结构化详情的完整错误分类，区分使用额度耗尽、短期请求限流和计费失败。
额度提示指向该 Agent 实际使用的账号，保留服务商提供的重置时间而不推测时区，
不自动重试任务。未知错误保留原始原因。侧栏 Agent 预览直接显示当前权威 Turn 的
失败原因，无需激活 Agent。
Composer 的失败反馈为标题、原因和可选恢复操作分配独立位置。长原因文本换行；紧凑
布局在分配的空间内滚动反馈内容，确保输入区域和工具栏不被遮挡。

用户消息的图片附件共同使用气泡的可用内容宽度。相邻预览优先在各自列内等比缩小，
空间不足以容纳列时才增加行，不得重叠或裁切，并保留打开完整图片查看器的能力。

对话回复中，句子里的图片引用保留可点击的文字，缩略图按阅读顺序排在段落下方，
可在同一个查看器中逐张切换。单独成段的单张图片仍直接显示。缩略图加载失败后可以
原地重试，每次只重新加载该图片的原地址，不打开查看器、不轮询、不重发消息。
工作区文件版本变化时仍自动刷新对应图片。内嵌音视频（`![alt](path)`）
和已授权的音视频资源会在对话中直接渲染支持分段加载的播放器，不自动播放，
离开对话时暂停并在卸载时释放媒体请求。点击本地视频链接会在对话上方打开小窗播放。
放大和缩回小窗时保留播放进度，也可在文件中打开视频。音频等其他文件链接仍按需点击打开。
音频卡片显示文件名、格式、播放进度和时长。可在菜单中另存副本，本地文件还可复制实际路径。
视频保留浏览器原生控件。

富内容使用安全 Markdown 与有界媒体/渲染路径，保留源文，不执行不可信 HTML。流式、结算和
中断状态明确。流式输出中，已开始目标地址但尚未闭合的内联链接和图片暂缓展示，表格单元格也
遵循此规则，避免增长的 URL 撑宽表格。结算或中断时恢复未完成原文；代码片段和已闭合链接
保持正常 Markdown 行为。过程消息和较早的回答片段与最终回答一样，使用所属 Turn 的富内容阶段；
活动条目的完成标签不代表 Markdown 流已结束。未闭合的 Mermaid 代码围栏保留稳定的生成中占位，
中断时显示未完成占位。已闭合图表无需等待 Turn 结束即可渲染，后续正文追加时保持挂载。
测量图表时必须保持工作区高度稳定，重新打开对话时也遵循这一约定。
只有最新渲染 revision 能发布，失败提供有界的纯渲染 Retry。查看器保留阅读/
缩放意图，复用焦点、Escape 和背景隔离规则；渲染重试不重放 Agent 工作。
全屏图表默认启用拖动；“适应”和“实际大小”保留所选拖动模式，关闭后恢复内嵌视图的缩放和拖动模式。

验收覆盖身份/Home 隔离、协商能力、排序、去重、取消、迟到结果、重连和硬中断；比较增量
投影与权威快照，并验证分页、大内容、Fork/子会话隔离与来源。组合界面覆盖桌面/窄屏的
Light、Dark、Paper。真实 Provider 验证隔离且低流量，常规失败序列由确定性假 Provider 覆盖。
