# Terminal State Protocol

> English version: [terminal-state-protocol.md](./terminal-state-protocol.md)

Farming Code 与 Farming CRT 共用一套带 Checkpoint 的持久 Terminal Protocol。

## Ownership Model

Native PTY Host 拥有 Live PTY、有序 Byte Stream、Terminal Reducer、Screen State、Process
Identity 与 Restart Continuity。Farming Server 控制 Lifecycle 并发布状态；Browser Renderer
只 Attach 到该状态，不拥有 Terminal Truth。

在 Unix 上，每个 Host 绑定一个私有 Listener，并发布与 Config 对应的公共 Socket Link。
启动与公共 Link 丢失后的恢复共用同一条原子发布规则：目标不存在时可以建立 Link；目标已存在时，
只有两个路径均为 Socket 且 Device 与 Inode 完全相同，才视为发布完成。不同 Socket 或非 Socket
节点属于明确冲突，绝不替换。因此，同一 Listener 的并发发布不会终止该 Host，也不会创建另一个
Host。恢复仍须验证 Host Runtime 与 Controller，之后才能接收 Terminal Operation。

Socket 已连接并不代表可以接收操作。并发请求必须等待同一次完整连接尝试，包括 Runtime
验证和 Controller 注册；只有该尝试成功后才能使用连接，失败则共同收到该失败。

一次 PTY Lifetime 对应一个 Runtime Epoch。Epoch 内的有序 Output 与 State Revision 标识一份
权威 Cut；它们只是 Transport Cursor，不是第二套 Agent Lifecycle。

Controller 与 Runtime 的代际计数器通过精确进程身份的文件 Claim 串行分配。
同一进程内，每个计数器的请求按到达顺序排队，只有队首申请文件 Claim。
进程内排队和跨进程等待共用同一个截止时间。
存活但暂停的 Owner 不会因时间流逝而失去 Claim；只有确认原身份已死亡才允许恢复。
分配在有界期限内异步等待，并且只释放自己的确切 Claim。无法验证的旧锁明确失败且不删除；
旧版分配器不属于这套 Claim 协议，迁移前必须停止。无法确认释放时不报告分配成功。

在 POSIX 系统上，短命令可能在首次查询进程身份前就已结束。只有操作系统确认组长和整个
进程组都已消失，Host 才能直接接收 PTY 中尚未送达的输出。进程组仍存在或状态无法确认时，
仍然拒绝接入。收取剩余输出时禁止输入和发送进程信号。退出码取自原始 PTY 退出事件，
因信号退出时使用 128 加信号编号。Host 不会为了获取结果再次执行命令。

原生 PTY 连接的两个方向分别连续解码 UTF-8，再按换行拆分 JSON 消息。即使同一个
字符分多次到达，命令参数、输出和回复也会保留原文。每条连接使用独立的解码器。
替换连接时，丢弃旧连接中未收完整的字符和消息。

在 Linux 上，流报告结束时，PTY 主端可能仍有输出。如果读取已暂停，子进程退出后
node-pty 也可能直接关闭流，跳过结束事件。两种情况下，Host 都在原始描述符关闭前
先处理流中已缓存的字节，再从非阻塞的 PTY 主端读完剩余字节。两次读取共用同一个
UTF-8 解码器。末次读取异常或超出上限时，屏幕检查点失效。命令结果仍取自子进程退出事件。

退出终结流程在等待异步工作前，先以同一个 Promise 拥有进程组清理与终结操作。
信号权限错误本身不能证明进程已退出。在 macOS 上，有界的进程表读取可以确认进程组已消失，
或仅包含僵尸进程、已进入内核退出阶段的进程；仍有活进程或观测不可用时，继续保留清理失败。
这一规则适用于所有 Provider，不引入另一种停止模式。

Shell cwd 标记随有序终端流传输。终端 reducer 持有有界 cwd 区间，区间由随重排和
滚动裁剪移动的缓冲标记定位。检查点在屏幕输出之外保留存续区间；重连不能用当前 cwd
替代历史行目录。不含区间的旧检查点保留相对路径未确认状态，不能从提示符文字猜测 cwd。

## Provider Activity 与 Attention

对于持久运行的 Coding CLI，Process 存活不等于 Turn 正在执行。Provider Terminal Observer 从
Provider 当前的权威 Screen Projection 推导 `busy`、`idle` 或 `unknown`。`busy` 到 `idle` 的
转换可以立即完成 Attention；持续静默时间不能作为完成证据。

Codex 空闲页脚识别接受 Provider 自定义的模型标识，包括带命名空间的标识。缺少活动证据时保持
`unknown`，不能等同于 `idle`。实时旋转标题或更新的 Working 行仍然优先于较早的空闲页脚。

Qwen Code 使用自身渲染出来的 Streaming-state Contract。Responding Screen 会包含 Loading Row
或带 `Ctrl+Q` 的 Queue Footer；当这些 Marker 从当前 Ink Screen 中移除时，说明 Qwen 已离开
Responding，进入 Idle 或需要用户输入的状态。Farming 直接消费该 Output Transition。Parent Turn
仍处于 Responding 时收到的 Terminal Notification 先保持 Pending，因为 Child Work 可能早于
Parent Turn 结束发出 Notification。Screen Evidence 缺失或有歧义时保持 `unknown`，不启动基于
时间的 Fallback。

Pi 的默认 TUI 只有在 Current Screen 同时包含内置 Braille Activity Indicator，以及可识别的
Working、Retry、Compaction 或 Branch-summary Status 时才是 `busy`；该 Current-screen Marker
移除后回到 `idle`。Farming 不猜测 Extension 自定义的 Status Text；有歧义的 Custom Output
保持 `unknown`。

Terminal 初始任务交付同时观察 Lifecycle 变化和目标 Agent 的权威 Screen Projection。
即使 Title 和 Inventory Revision 未变化，Ready Screen 也必须唤醒准入检查。准入仍重新
验证 Runtime Identity、存活状态和已有输入，保留有界 Deadline，并在成功或失败时解除
全部订阅；不能根据固定延时猜测 Readiness。

## Checkpoint 与 Delta

Terminal Checkpoint 包含 Runtime Epoch、State Revision、Output Sequence、Serialized Screen、
Dimensions，以及继续交互需要的 Terminal Mode。Browser 只在 Attach、Reconnect、Page Resume
或发现 Gap 时请求当前 Checkpoint，不持续轮询。

Checkpoint 安装完成后才能继续应用 Live Output。Browser 丢弃已被 Checkpoint 覆盖的 Output；
发现 Sequence Gap 或 Epoch 变化时请求新 Checkpoint。

Checkpoint Read 通过完成协议协商的 Main WebSocket 作为 Multiplexed RPC 传输。Browser 发送带
Request ID 与精确 Agent Identity 的 `terminal-checkpoint-request`，Server 在同一连接返回匹配的
`terminal-checkpoint-result`。Browser 不再存在 HTTP Checkpoint Path 或 Compatibility Fallback。

连接断开后，未完成请求恢复为 Unsent。下一次 Compatible Protocol Hello 完成后，Browser 可以用
相同 Request ID 重发这个 Read-only Request。该重放规则只适用于 Checkpoint Read，不能推导出
Terminal Input 或 Lifecycle Mutation 可以安全重放。Cancellation 与 Timeout 仍然有界，但 HTTP
Connection Admission 与 Browser HTTP/1.1 Queue 不再参与 Terminal Attachment。Background
Attention 变化不会推测性读取 Checkpoint；只有 Attachment 或真实 Recovery Trigger 才请求所需的
权威 Cut。

已经排入 Renderer Queue 的 Stale Checkpoint 可以按顺序排空，但存在更新 Attachment 或 Recovery
Generation 后，它的 Completion 不能提交。Replacement Checkpoint 必须始终能推进到可见权威状态。
Renderer 处于 Detached 时收到的 Replacement Transition 不能静默丢弃：它必须推进 Attachment
Recovery Target，并将该 Record 标记为下一次可见 Attach 前需要重新读取权威 Checkpoint。

完整 Checkpoint 安装期间隐藏旧 Screen。用户只会看到上一个已证明 Screen、有界 Recovery
Status 或新提交 Screen，不会观看历史重绘逐步回放。当 Terminal Runtime 已经 Stopped 或 Dead 时，
仍携带保留 Checkpoint 的读取会以只读方式渲染该 Screen 并显示明确的停止提示；没有保留 Checkpoint
的 Stopped 或 Dead 响应会直接以只读停止提示收敛（保留已提交 Screen 或显示可用回退输出），不会进入
不变量失败重试。

## Browser Attachment

Terminal Session Pool 为每个 Agent 保存一份 Browser-side Record。Attachment Identity 是 Agent
与 Mount。普通 Component Rerender 和 Callback 变化不能 Detach Terminal 或启动 Recovery。

Pool 是 Composition Root 与稳定 Public Facade，不拥有 Record 中的每一项状态。它负责精确 Key
的 Registry Admission、Renderer Bootstrap、Attach/Detach、Parking 与 Dispose 编排。
Replication Owner 统一拥有 Checkpoint Snapshot、Request/Retry 状态、有序 Renderer Write
Completion、Live Transition Admission、Reconnect/Page-resume Recovery 及其 Diagnostic
Projection。Interaction Owner 统一拥有 Selection、Context Menu、Clipboard 与 Key Routing、
IME Overlay、Touch Gesture、Link Interaction 和精确 DOM Listener Lifecycle。两者都消费
Attachment Coordinator 的唯一 Operation Identity，不维护平行 Generation。

Attachment Lease 处于 Detached、Attached 或 Release-pending。同一 Agent 与 Mount 重新获取时
取消 Pending Release。Stale Lease 不能释放更新 Attachment；Agent 或 Mount 真正变化时先释放
旧 Owner，再 Attach 新 Owner。

Provider Capability `terminalReadingAnchor` 声明 Terminal 阅读位置是否属于 Native
Scrollback。Provider 自己拥有 Full-screen 或 Virtualized Viewport 时，该值为 False，Pool
不会持久化 Terminal Reading Anchor，也不会按内容匹配恢复它。Checkpoint Recovery、
Attachment、Resize 与普通 Follow-output 行为仍保持 Provider-neutral。

Code 与 CRT 共用同一 Protocol Contract 与 Recovery Semantics。两套界面可以适配不同
Layout 与 Renderer Integration，但不能各自维护第二套 Ordering 或 Checkpoint State Machine。

## Input 与 Resize

可选 `performanceId` 仅用于关联不含输入正文的
[交互性能诊断](../../development/interaction-performance.zh_cn.md)，不构成确认、重放键，
也不能证明后续输出是该输入的回显；输入准入与传递语义不变。

Terminal Input 是 Renderer Raw Input Stream，只写入 PTY 一次。Farming 不增加 Speculative Replay
或 Input ACK。多个已授权 Viewer 可以输入同一 PTY；Backend 按到达顺序串行写入。

结果无法确认的 Terminal Write 属于不确定结果，绝不会被 Replay。此类写入会激活对应 Runtime 的
Input Fence：在 Fence 之前 Admission 的 User Input、Queued Input、System Control Traffic 与
Interrupt 保持被拒绝状态，Fence Active 期间也不允许新的 Input Admission。只有携带该 Terminal
精确当前 Runtime Epoch 应答的显式 Terminal Checkpoint Request 才能 Reconcile Fence，并且只对
该 Reconcile 之后 Admission 的 Input 生效。Terminal Runtime 替换优先于旧 Fence；在旧 Runtime
下 Admission 的 Input 按其捕获的 Epoch 被拒绝。被拒绝的 Raw WebSocket Input 通过受协议验证的
可见错误提示给写入方 Client，而不是被静默丢弃。
Code 和 CRT 收到当前已连接 Terminal 的写入结果不确定或 Fence Active 错误后会请求 Checkpoint。
该对账有明确时限，独立于已在途或正在安装的屏幕 Checkpoint。
CRT 替换画面时会临时隐藏终端。只有更新前焦点在终端输入区，且用户没有选中文字
或转到其他控件，画面恢复后才会将键盘焦点交还终端。

IME Composition 在 Terminal Input Surface 内完整结束后再发送 Committed Text。Fallback 处理
不能重复发送普通 ASCII Input。
在 Code 的 Terminal 底部输入框中，即使选词后没有后续输入事件，确认候选词也会更新完整草稿。
发送按钮使用同一份草稿。选词本身不会触发发送。

Touch Gesture State 归对应 Terminal Host 的 Interaction Owner。该 Owner 精确安装和移除
Pointer Listener，并委托拥有 Long-press、Momentum、Edge Feedback、Timer、Animation Frame
及其 Dispose 的 Gesture State Machine。

Resize 是有序 Terminal Transition。Layout Churn 合并为最新完整 Geometry，同时不破坏 Output
顺序。Browser 应用已提交 Remote Resize 时不回传。Recovery 不能自动抢回某个旧 Viewer 的
Geometry，因为可能存在其它 Active Viewer。

Attachment Coordinator 仍是 Protocol Generation、Operation Revision、State Revision 与
Transition Commit 的 Owner。Browser Resize-effect Controller 只拥有 Observer、Fit、Redraw、
Delivery 与 Local-renderer Effect。每个 Scheduled Effect 都捕获精确 Attachment Operation 与
自身 Effect Revision。任意时刻最多只有一个 Resize Mutation In-flight，并且只保留最新完整的
Pending Geometry。

Resize Delivery Timeout 表示 Mutation Outcome 不确定。Browser 进入 Checkpoint Recovery，不能
直接发送 Pending Geometry。权威 Checkpoint 建立新的 Attachment Cut 后，只有 Recovery 明确要求
时，Controller 才可以发送一次当前可见 Geometry。来自旧 Attachment 或 Effect Revision 的 Late
Acknowledgement、Animation Frame 或 Timer 不能完成或修改新的 Cut。

## Output、Backpressure 与 Rendering

PTY Host 只在 Reducer 提交后发布 Output。Reducer Backlog 可以暂停 PTY Read。慢 Browser
Connection 相互隔离，一个 Viewer 不能为其它 Viewer 积累无界 Debt。

持续 Output 可以为 Rendering Batch，但每个 Transition 仍保持有序且可检测 Gap。Resize Redraw
形成 Presentation Boundary，让 Full-screen TUI 稳定后再显示新 Cut。

权威 Terminal Reducer 与 Code、CRT Renderer 保留相同的有界 Scrollback 上限。Checkpoint
传输先加载较小的最近窗口；当用户滚动到已加载历史的顶部附近时，再按有界档位逐步扩大，直至权威
上限。每次扩展都在已证明的 Revision 上替换序列化 Terminal 状态，并恢复用户的逻辑阅读锚点；
不得直接拼接原始 ANSI 文本，也不得另建一套 Output Ordering 路径。每个 Surface 同时最多只有一个
扩展请求，连续滚动只提升目标窗口。用户显式跳到最新时，先废弃暂存与持久化的旧阅读位置，再进入
跟随模式。后续重新挂载的 Checkpoint 不能再选取旧的暂存阅读意图。实时输出在渲染完成时
读取当前跟随状态。用户在写入期间跳到最新或向上滚动后，写入回调和下一帧绘制都不能把
视口拉回写入前的位置。

服务端按 Agent 使用有界的一秒时间桶统计终端输出速率。每个时间桶累计输出字节数和输出片段数，
只保留最近五分钟。用量速率和注意力评分读取这些时间桶，不再为每个输出片段保存并扫描一个独立
对象。时间窗口边界最多产生一个时间桶的估算误差；终端输出顺序和实际字节传输仍保持精确，不依赖
这项诊断统计。

xterm.js WebGL 是 Code 与 CRT 唯一受支持的 Product Renderer。Renderer Failure 显式展示；
Retry 重建同一支持路径。Diagnostic Renderer 不能成为静默 Production Fallback。

## Clickable Output

Terminal Link 分层识别 Explicit Hyperlink、HTTP(S) URL、Workspace File Location、Compiler-style
Location 与有界 Multiline Pattern。词法识别不等于授权：每个 File Candidate 必须先根据捕获的
Workspace 或显式 Read-only File Boundary 解析，无法解析时保持普通 Text。

检测按 Input Length、Candidate Count 与 Logical-line Scope 有界。File Identity 与 Location
保持精确，不跨显式换行猜测。

异步 Link Resolution 同时捕获完整 Attachment Operation 和当前 Handler Revision。同一个
Attachment 内的 Checkpoint 或 Recovery Operation 前进后，旧解析不能再装饰或打开目标。

## Title 与 Activity Projection

Terminal Agent Title 通过带鉴权的 Agent Control Path 发布，不从 Terminal Prose 推断。Runtime
Replacement 会轮换 Title Authority；User Rename 最高优先；Title Failure 不得阻塞 Terminal Input。

Focused Terminal 的 Output 与权威 Screen State 优先于低频 Activity 或 Preview Metadata。选择
Existing Agent 只是本地 View Change，不能触发 Full Agent-state Refresh。

通用 Terminal State Machine 负责 Lifecycle 与 Shell 的优先级；Coding Agent 的 Screen
Evidence、Nested-process Title、Input Readiness 与 Activity Parsing 由 Provider Terminal
Observer Registry 提供。通用 Terminal 代码不能通过判断 Provider Name 来选择 Parser；新增或
修改 Provider Parser 必须作为 Observer Boundary 变更，并由聚焦的 Parser 与 Runtime-observation
Test 验证。

## Recovery 与 Failure

兼容 Server Restart 会重连 Live PTY Host。不兼容 Host Replacement 在可能时先保留 Final
Checkpoint。PTY Host 意外丢失属于 Process Loss，不能伪装成成功 Replay。

Rotation 准备归创建它的 Controller 连接所有。该 Controller 断连或被替换时，Host 先等待其
正在执行的 Checkpoint 结束，再释放仍属于该连接且尚未提交的准备，恢复 PTY 流控后才准入
新 Controller。已提交 Host 关闭的准备保持冻结，直到 Host 终止。

Transport Failure 使用有界 Backoff；连续三次 Checkpoint Request 失败后进入可见 Terminal
Error。连续违反 Checkpoint Invariant 时同样进入可见 Terminal Error，不能永久循环。用户点击
Retry 会启动新一代 Recovery，并重新读取权威 Checkpoint。结果不确定的 Input 或 Lifecycle
Mutation 先根据权威 Terminal 与 Process State 对账，绝不盲目重放。

## 验收标准

验证必须覆盖：Attach、Detach、Hidden-page Resume、Reconnect、Restart、Epoch Change、Sequence
Gap、Stale Checkpoint Completion、Multi-viewer、IME、Direct Input、Resize Churn、Full-screen TUI
Redraw、Mouse Mode、Clickable Location、Slow Connection、Renderer Failure 与精确 Process Cleanup。
还必须覆盖至少六个 Agent 时，展开折叠列表并选择初始隐藏 Agent，同时存在无关 Background HTTP
Read 的场景；存在对应交互的 Code 与 CRT 都要满足同等验收标准。
