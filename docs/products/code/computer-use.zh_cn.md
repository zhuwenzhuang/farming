# Farming Computer Use（实验性）

> English version: [computer-use.md](./computer-use.md)

用户指南：[Computer Use（实验性）](https://zhuwenzhuang.github.io/farming/cn/experimental/computer-use)。
本文继续作为生命周期、所有权、隔离和验收契约。

Computer Use 是可选的完整 Desktop 能力，包括 Application、Native Dialog、Mouse、Keyboard、
Screenshot 与 Accessibility Information。Browser 继续负责结构化网页与 DOM。

## Desktop Target

- **Local Desktop** 表示 Host 现有图形桌面，需要持续验证的 Native Driver 与单一 Control Owner。
- **Docker 中的桌面（实验性）**为 Agent 提供独立 Linux Desktop；显式准备所需 Container Runtime 后，
  它是当前受支持目标。

Farming 只展示拥有真实、已验证 Runtime 的 Target。前置条件缺失时显式说明，不提供低质量 Fallback。

Docker Image 分别固定 Desktop OS 与 Computer Driver。Preparation 根据 Docker Image 的
Architecture 下载固定版本的官方 Linux Driver，验证 Archive 和 Executable Digest，再原子发布到
Config 范围内的不可变 Runtime Storage。每台 Desktop 只读挂载已验证 Runtime；Image 内置的
Driver 不是 Fallback。Capability Read 验证当前 Image 与 Driver 是否准备完成，不触发下载。
缺失内容保持未准备状态，损坏内容显式失败。并发 Preparation 验证唯一发布结果，Abrupt Loss
留下的不完整 Staging Directory 不会被视为 Runtime。

没有精确固定 Runtime Mount 的现有 Desktop，必须先关闭 Browser Lease，再通过普通的
Ownership 验证生命周期操作重新创建。Runtime 或 Permission Replacement 保留已有效的 Mount；
Stop/Delete 删除精确 Desktop，不删除不可变 Driver Cache。

不支持 Driver 内部的 Script 或 Batch 执行：每个 Action 都必须经过 Resource 的 Session、Control、
Deadline 与不确定结果边界。使用逐个观察的 Action，不在 Driver Script 内嵌套调用。

## Ownership 与生命周期

一个 Agent 最多拥有一台 Docker 中的桌面及其精确 Runtime。不同 Agent 不共享 Desktop
Session、Credential、Profile 或 Private Endpoint。

- Chat/Terminal 与 Permission Replacement 保留 Desktop。
- 停止或归档 Agent 会删除其精确拥有的 Resource 和 Container。
- 删除 Agent 会删除它精确拥有的 Desktop。
- Browser 正在使用 Desktop 时，必须先释放 Lease 才能停止 Desktop。
  如果 Browser 启动期间发起停止或删除，尚未完成的获取请求必须在发放 Lease 前失败，
  不能返回即将被排队停止操作失效的连接。

隔离 Browser 的私有 CDP Relay 支持有界数量的独立并发连接，已有的自动化连接不能阻塞
Viewer 输入。连接断开或上游失败时，只关闭该客户端对应的一对 Socket；停止所属 Desktop
会终止全部 Relay 连接。

隔离 Container 内的 Managed Chromium 显式使用 ANGLE 与随 Runtime 提供的 SwiftShader
OpenGL ES Driver，在没有 Host GPU 时通过 CPU 提供 WebGL2；该软件 JIT 仅运行于 Desktop
现有的隔离、鉴权与控制边界内，不改变 System Browser，也不启用自动 WebGL 或 Terminal
Renderer Fallback。

Chat/Terminal Replacement 会改变 Runtime Agent Identity。Lifecycle Owner 会在 Live Agent
Record 暂时不存在期间 Hold 旧 Agent 的 Browser 与 Computer Resource，并在 Switch 结束前把
这些精确 Resource 转移给已注册的 Replacement。若请求的 Replacement 与原 Runtime 都无法恢复，
则解除 Hold，由普通 Orphan Cleanup 删除这些 Resource。Server Abrupt Loss 后，Farming 使用持久化的
Replacement Lineage 与精确 Project Workspace 恢复未完成的 Ownership Transfer；Lineage 有歧义时
失败封闭，不删除这些 Resource。

破坏性操作前必须验证精确 Ownership。Viewer 通过带鉴权的 Farming Boundary 提供，而不是
暴露公开 Desktop Endpoint。

若 Docker 权威确认持久化的精确 Container Identity 已不存在，恢复流程会清除这项陈旧的
Runtime Identity。仍活跃的 Resource 会进入 Stopped，下一次 Start 时可创建新的自有 Container；
普通 Lifecycle Cleanup 会删除不活跃或孤立的 Resource。任何仍存在但 Identity 或 Ownership
Label 不匹配的 Container 仍然失败封闭。

Resource 拥有唯一的具名 driver session 身份及其捕获上下文。在 Resource 的串行 Action
Queue 内，Farming 会在每个支持 Session 的 Tool（包括显式 `start_session`）之前幂等刷新这个
确切 Session。调用方不能替换 Session 身份，已退役的 Session 级 `capture_scope` 字段会被移除。
Window 和 Desktop 模式由每个 Tool 的 Target 选择，而不是不可变的 Session Policy。
Window Observation 与后续 Action 在不同有限 CLI 连接之间共享同一捕获上下文；幂等刷新不会
抹除它。未读取或陈旧的 Window 保持显式拒绝，不做隐藏 Observation 或重试。Driver 的拒绝
代码与安全原因会保留到 HTTP 和 Agent CLI；已证明发生在输入之前的拒绝报告
`actionStarted: false`，未知进程失败不能捏造这个证明。其它 Tool 的前置
Refresh 失败时，该 Tool 尚未发送；Farming 会通过 HTTP 和 Agent CLI Error Envelope 暴露这个
事实。临时的 Refresh Transport Failure 可以重试，确定性的 Runtime Failure 保持显式错误。
显式 `start_session` 本身就是 Refresh，因此它的 Delivery 可能不确定；但该操作幂等，临时失败
后可以安全重试。
Queue Wait、Refresh、Driver Call 和 Screenshot Extraction 共用一个短于 Agent HTTP Transport
Timeout 的 Request Deadline。原 Tool 发送前到期时返回 `actionStarted: false`；Mutation 开始后
到期时遵循下文的 Uncertain Outcome 契约。

## Agent 与人工控制

ACP Agent 使用 Computer Tool；Terminal Agent 通过 `farming computer` 使用同一 Capability。

控制权始终只有一个 Owner。Agent 控制时用户观察；**接管**会阻止 Agent Action，并把交互权
交给用户；**交还 Agent**结束当前 Control Epoch，Agent 再次操作前必须先观察 Fresh State。

Action Timeout 属于结果不确定。Farming 必须先观察和对账，再决定 Retry；绝不自动重放。

## 安全与验收

Docker 中的桌面不能获得 Host Container Socket 或其它 Agent 的 Mutable State。验证覆盖
Installation Prerequisite、精确 Ownership、Browser Lease、Stop/Delete、Restart、Human Handoff、
Uncertain Action、Authentication 与并行 Docker 中的桌面。
