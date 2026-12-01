# Farming 验收与 Dogfood 方案

> English version: [acceptance-dogfood-plan.md](./acceptance-dogfood-plan.md)

本 Runbook 定义如何验收 Farming 这套真实 Multi-Agent Workspace。自动化证明可重复契约；
Dogfood 证明组合后的产品在生产形态使用中是否可理解、响应及时且可恢复。

## 验收问题

每轮必须回答：

1. 用户能否从桌面与手机打开本机或远端 Workspace，并监督多个 Agent？
2. Chat、Terminal、Files、Review、History、Browser、Computer、Settings 与 Update 是否对
   Agent/Session 权威状态达成一致？
3. Reconnect、Restart、Cancel、Archive、Process Exit、弱网与结果不确定是否可见且可恢复？
4. Agent 与 Session 数量增长时，性能是否仍可接受？
5. 界面是否降低注意力成本，而不是制造重复或误导状态？

## 测试层级

| 层级 | 常见频率 | 目标 |
| --- | --- | --- |
| Static、Unit 与 Protocol Test | 每次改动 | 状态转换、Validation、Ownership、Reducer |
| 确定性 Browser Test | 受影响 UI 改动 | 使用 Fake Agent 重复验证用户路径 |
| Production-shaped Integration | 非平凡 Runtime/UI 改动 | 组合 Backend、Browser、Files 与 Lifecycle |
| Real-provider Smoke | 合并或发布前 | Login、真实 CLI/ACP、Resume、Runtime Switch |
| Long Soak 与 Scale | 显式或夜间 | Duration、Reconnect、Memory、Navigation、Many Agents |

## Behavior-first 开发契约

User-visible 工作先用可观察的 Given/When/Then 条件描述 Scenario。修复 Regression 时，先增加
能最小复现失败的 Behavior Test，再修改实现；缺陷跨越 UI 或子系统边界时，还要新增或更新一条
确定性 Browser Journey。Gherkin 或独立 BDD Framework 不是必需条件；Scenario 必须清晰且结果
必须可执行验证。

使用三条互补 Test Seam：

1. Pure State-transition Test 不经过 Rendering，验证 Ordering、Guard、Retry、Cancel 与 Recovery；
2. Public Boundary Test 驱动 Exported Service、HTTP Protocol 或 Rendered Control，并断言 Output
   或 Accessible UI State；
3. Playwright Journey 通过可见用户操作验证关键 Cross-surface Behavior，以及最终 Effect、Persistence
   与 Restoration。

读取 Production Source 并搜索 Identifier 的测试，只能用于狭窄的 Architecture 或 Packaging Boundary，
不能作为 UI Behavior Evidence。State Transition、Rendering、Navigation、Focus、Pagination 或
Recovery 不得新增 Source-text Assertion；相关区域发生修改时，应逐步替换为 Imported State Test、
Public-boundary Test 或 Browser Journey。

关键产品承诺登记在 `tests/behavior-contracts.json`。每条 Contract 都有稳定 ID、可观察 Promise、
所属设计文档和可执行 Evidence。UI Contract 必须指向一条同时带有 `@critical-behavior` 与自身
Contract ID 的 Playwright Journey；Contract Validator 会拒绝缺失、未登记或以 Source Inspection
冒充的 Evidence。CI 除完整的分片 Browser Suite 外，还会把这些场景作为独立命名的
**Critical behavior** Gate 执行，使重构不能靠宽泛但绿色的结构测试掩盖已知产品回退。如果某个
Scenario 失败会静默改变持久的 Cross-surface Interaction 或 Lifecycle Guarantee，就应将它提升为
这份 Registry 中的 Contract。

真实 Provider Test 必须显式、低频且隔离；不得 Reset Quota、改写 Provider Login/Default，
也不得启动无关的大型任务。

## Provider 接入审查

按 [上游接入参考](../acp-runtime.zh_cn.md#上游接入参考)逐个审查受支持 Provider，
必要时对照确定 Commit 的 Zed 外部 Agent 实现。记录确切协议、Adapter/Runtime 版本、
握手和相关线上事件。区分文档声明、实际观察、Farming 接入和端到端验证；仅凭
Initialize 响应不能证明后两项。

覆盖输入与命令回显、排队/Steer、取消与完成竞态、认证、模型/模式切换、权限与提问、
附件与资源、工具/终端事件、压缩与用量、历史/Resume/Fork、子会话以及 Hard Loss 恢复。
每项被审查能力标明已验证、已确认缺口、有意不支持或待验证及原因。
带日期的发现放在 Issue 或本地不跟踪的证据中，不另建一份产品规格。

可以参考其他客户端来发现值得验证的行为。Farming 的回归从用户能观察到的结果出发，
自行编写输入、测试夹具和断言。例如，在一个工作目录里回答问题后，另一个工作目录里
待回答的问题仍应保留。

Provider Fixture 必须保留真实能力声明和事件形状，包括缺失能力及 Provider 扩展。
统一声明所有功能的通用 Fixture 不能证明 Provider 兼容性。将脱敏后的 Provider 事件通过
公开 Runtime 边界回放并核验可见效果；Mock 无法证明的语义使用隔离的真实 Provider Smoke。
在接纳、投递、结束和恢复行为得到验证前，不将文档声明直接转为 UI 可用能力。

验证后台执行时，先运行 `npm run build`，再运行
`node scripts/smoke-acp-background-local.mjs`。默认使用 PATH 中的 Pi、Qwen Code 和
OpenCode，也可传入提供方名称只测其中几家。本地模拟模型驱动真实 CLI 调用工具，并检查延时结果是否写入隔离工作区。
使用 OpenCode 2 时，传入 `opencode-child` 可验证嵌套子会话从自己的工作目录读取用户选定的报告。
用 `FARMING_OPENCODE_BIN` 可指定待测 CLI。
在 macOS 上可用 `node scripts/smoke-codex-background.mjs --preflight` 核验受管 Codex、登录及模型选项。
设置 `FARMING_REAL_CODEX_BACKGROUND=1` 并去掉 `--preflight` 会运行一个计费轮次。

## 目标环境

至少使用：

- 开发平台，用于快速迭代；
- Linux Host 或 Container，用于安装、远端与 Runtime 验证；
- Phone-size Browser Viewport，用于监督与短介入；
- Electron 或 Native Integration 变化时的 macOS Desktop。

记录 Farming Revision 与 Installation Form、操作系统、Node/npm 版本、Provider Executable Path
与版本、Config Directory、Base Path、Authentication Mode，以及 Local/Remote 类型。

私有 Host、Token 与用户内容不得进入已提交报告。

## 隔离与清理

每个自动化或 Agent-driven Story 使用独立的：

- Config Directory 与 Browser Context；
- Workspace 与 Port；
- Server Log 与 Artifact Directory；
- 在不能使用用户 Existing Session Store 的场景中，独立 Provider Home。

从 Live Farming Agent 内启动测试时，不能继承父 Farming Config。每个 Story 必须清理自己创建
的精确 Process、Socket、Temporary File、Container、Browser/Computer Resource 与 Provider
Session，包括失败路径。不得使用宽范围 Recursive Cleaner 补偿。

## 场景矩阵

### Startup、Connection 与 Update

验证首次启动、Authenticated URL、Base Path、Port Conflict、Duplicate Config Ownership、
Local/Remote Connection、Reconnect、Update Prepare、Restart、Rollback 与 Missing Dependency
显式失败。Partial 或 Uncertain Start 不能创建第二个 Daemon，也不能丢失 Last Known Good Installation。

手机回到前台、`pageshow`/Back-forward Cache 恢复和 `online` 事件必须通过有界的
Business-health Probe 对账当前 WebSocket。健康的 Open Socket 保持不变；只有 Probe 或首次连接
Deadline 失败且仍属于同一 Socket Generation 时才替换连接。Authentication 与 Protocol Close
Code 保持终止态。Composer Draft 跨恢复保留；结果不确定的 Input 必须由用户显式重试，Browser
不能自动重放。如果 Browser 把保留的 Socket 标为 Closing 或 Closed 却遗漏 Close Event，回到
前台时仍必须通过同一条有界 Close 路径替换它。

页面持续可见时，周期业务健康探测超时也必须通过同一条有界连接替换路径恢复，不能依赖再次触发前台事件。

### Agent Lifecycle 与 Configuration

验证 Executable Discovery、精确 Agent Home Selection、New Agent、Duplicate Request、Title、
Permission Change、Model/Reasoning/Speed、Config Override Persistence、Unsupported Option
Fallback、Archive、Delete、Restore 与 Process Cleanup。

Agent 与 Provider Identity 必须跨 Restart 与 Chat/Terminal Replacement 保持稳定。Unsupported
Control 不能只因 Provider 名称出现。

### Structured Chat

验证 Connection、Prompt、Queue/Steer、Cancel、Permission、Form、Authentication、Config、
Attachment、Media、Tool、Patch、Plan、Child Session、Fork 与 Failure Recovery。

History 与 Live Update 使用同一有序 Transcript。Checkpoint/Delta Gap 必须触发 Replacement，
不能丢内容。Reload 恢复语义阅读位置，同时不为所有 Inactive Chat 保留完整 DOM。结果不确定的
Prompt 绝不能自动重放。

### Terminal

验证 Native/Packaged PTY、Direct Typing、Enter、Paste、中文与 IME、Scroll Stability、URL 与
File Location、Resize、Mouse Mode、Full-screen TUI、Multi-viewer、Hidden-page Resume、Server
Restart、Host Rotation、Exit 与 Renderer Failure。

Recovery 后 Terminal 只显示一份权威 Screen；Input 恰好到达一次，慢 Viewer 不能阻塞其它 Viewer。

### Project、Files、Review 与 History

验证 Project Membership、Empty Project、Git Worktree、Order、Pin、Search、Pagination、Files、
Deep Tree、Reload Restore、Symlink、Edit、External Change、Uncertain Mutation、Git History、
Line Changes、Review Revision、Reviewed State、Comment 与 History Resume。

Agent 出现、重排、归档或消失时，Files 始终由 Workspace 拥有。Working Tree 后续变化不能改变
历史 Review Evidence。
Session 渐进展示必须覆盖连续多次“显示更多”和“显示较少”，不能只验证 Pagination Control 存在。

### Browser、Computer、Extension 与 Desktop

验证 Fresh Capability Read、Agent Home Scope、Resource Ownership、Browser/Computer Isolation、
Human/Agent Shared Control、Handoff、Stop/Delete、Reconnect、Restart 与 Uncertain Action。ACP
与 Terminal 必须访问同一 Capability Contract。

Desktop Story 只使用可见控件：Local Launch、Remote Enrollment、Cancel、Backend Switch、
Tunnel Loss、Startup 期间 Quit、Relaunch、Files、History、Terminal Input 与 Focus/Fullscreen。
打开 Extension Source File 必须在 Files 中自动定位；Workspace 前进/返回必须恢复此前 Plugins
Tab、Home、Kind、Detail 与 Scroll Location。

### Usage、Notification、Mobile 与 Accessibility

验证 Provider-backed Usage、No-data/Failure、Completion Notification、Unread、Keyboard Focus
Restore、Menu Dismiss、Accessible Name、Phone Navigation、Software Keyboard、Refresh 与 Remote
Reconnect。缺失 Telemetry 应省略或解释，不能虚构。
手机上 52 周活动图默认显示最近日期，可横向滚动查看更早日期；各 Provider 摘要保持易读，日期格不应被压得过窄。

可见的 Code 变更还要在 Linux Chromium 上为 Light、Dark、Paper 三种外观生成确定性的
Base/Head 截图，并覆盖 Settings、Search、History 与 Plugins 视图。Computed Style 断言保护
语义角色与对比度；跨外观截图保护那些即使单个 CSS 值都合法，组合后仍可能出错的构图、
层级、间距、边框及其他视觉关系。

只有在截图前后，具名场景都保持权威且稳定时，验收截图才能写入证据。Journey 必须证明场景
特定的 Runtime 或 UI 状态、必要的可见控件，以及会影响结果位置的交互表面；Capture 还要
跨越截图边界比较 Visual Viewport、页面滚动和声明为稳定的几何状态。Identity、Readiness、
Visibility、Scroll 或 Geometry 任一发生变化，都必须丢弃临时图片且不得写入 Manifest。
重试必须重新运行完整场景，不能把 Proof 已失败的 Capture 提升为有效证据。

手机尺寸证据截取 Visual Viewport，而不是 Full-page Surface。具名 Agent、可见 Terminal 或
Chat Marker、Composer State、Drawer State、Touch Target，以及所有会改变结果位置的 Surface，
都必须在 Capture 前后重新验证。Browser 输出 RGBA PNG 时，视觉审查要先把图片合成到声明的
外观背景上；错误渲染 Alpha Channel 的预览不能作为产品像素缺失的证据。

### Scale 与 Soak

运行大量 Live 与 Historical Agent；目标子系统面向该规模时，至少执行一次 100+ Session 场景。
测量：

- Backend 与 Provider Process Count；
- Backend、Browser 与 Provider Runtime 的 Memory/CPU；
- Chat/Terminal Navigation Latency；
- Transcript 与 State Wire Volume；
- Visible/Inactive View 的 DOM 与 Render Work；
- Reconnect、Restart 与 Cleanup Time。

不能通过设置固定并发上限让 Scale Test 通过。如果发现不在授权范围内的非 Chat/ACP 瓶颈，
应记录 Design Proposal 与 Evidence，不要静默扩大实现。

## Real-provider Smoke 规则

使用已登录的 agy CLI 和 Playwright Chromium 时，将 `FARMING_E2E_AGY_AUTH_SOURCE` 设为已登录的提供方主目录，并运行 `FARMING_E2E_REAL_AGY=1 npm run test:e2e:playwright`。该隔离浏览器用例验证选中的原生任务退出，同时另一条命令持续输出。

构建完成后，显式运行 `FARMING_REAL_ARCHIVE=1 node scripts/validate-real-codex-archive.mjs`
可用真实 `gpt-5.6-luna` / `low` Turn 验证 Codex Archive。脚本隔离 Config、Provider Home
和 Workspace，覆盖浏览器操作、重启与恢复，并核对 Lifecycle Journal 和 Provider History。
需要 Python 3.11+、`lsof`、已配置的 Codex Provider 和 Playwright Chromium。
Evidence 写入 `.tmp`；脚本清理其拥有的进程、Socket 和测试数据。

只使用极短 Prompt 或隔离 Workspace 中的极小文件修改。启动前确认 Login 与 Runtime。验证
Resume 或 Chat/Terminal Switch 时保留精确 Provider Session Identity，并记录成本敏感 Model。

真实 Provider Gate 只声明一个固定低成本 Model 与 Reasoning Level，任何 Turn 都不得计费到
其他 Model；仅为验证在线切换而被选中的 Model 不得收到任何 Prompt。由于新启动或 Resume 的
Provider Session 会继承自身配置，每个 Surface 必须先从 Provider Truth 确认声明的 Model，
必要时通过产品路径切回，再发送第一个 Prompt。该保证不得依赖执行者本机的 Provider 配置。

Login 或 Capability 缺失可以产生明确 Blocked Result；除非产品契约显式允许，不能自动切换到
另一个 Agent、Model、Permission Mode 或 Runtime。

## Evidence 与 Report

每个失败记录：

- Revision、Environment、Installation Form 与隔离 Config；
- 用户可见 Step、Expected、Actual 与 Last Stable State；
- Owner Lifecycle State 与 Outcome 是否 Known/Uncertain；
- 可见问题的 Screenshot 或 Video；
- 相关 Trace 与有界 Log Excerpt；
- Cleanup Result。

按 Severity 分类，并区分 Product Defect、Test Defect、Environment Limitation 与 Improvement
Proposal。Green Test 只是其声明场景的 Evidence，不是整个产品的证明。

## 通过标准

- 没有未解决 P0/P1。
- 受影响 Surface 的必要确定性检查通过。
- Real Provider 完成要求的 Smoke，或给出可操作且归属正确的失败原因。
- Mobile 与 Remote Supervision Path 可用。
- Restart/Reconnect 不丢失或重复已接受工作。
- 创建的所有 Resource 都被精确清理。
- 每个已接受 P2+ 问题都有持久 Evidence 与 Owner/Follow-up。

## 常用入口

迭代时运行最小相关检查，再按风险扩大：

```bash
npm run typecheck
npm test
npm run lint
npm run build
npm run test:behavior
npm run test:e2e:playwright
```

`test:behavior:contracts` 还会校验源码检查的归属。产品行为测试必须执行真实产品路径，
不得通过读取生产源码并断言私有字符串来证明行为。仅允许少量且有文档说明的静态契约检查：
架构边界、包组装、生成产物或安全约束。既有的实现文本债务冻结在
`tests/source-inspection-allowlist.json` 会区分允许的静态 allowlist 与既有行为测试债务。
Allowlist 仅限架构边界、包组装、生成产物或安全约束；既有债务条目不代表新测试可获准使用。
每项都有精确计数和 Owner。迁移时必须移除或降低对应条目；所有基线变更都需要 Review。

Purpose-built Release 或 Remote Smoke Command 应记录在所属子系统旁。未实现 Runner 不应先写进
本 Runbook；命令真正存在且可持续使用后再加入。

真实 standalone iOS PWA 路径见
[iOS Simulator PWA 验收](ios-simulator-pwa-acceptance.zh_cn.md)。
