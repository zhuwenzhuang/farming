# Farming Code Review Foundation

> English version: [review-foundation.md](./review-foundation.md)

Farming Review 把“正在审阅的不可变变化”与“阅读者可变的 Review State”分离。模型参考
Gerrit，但同时支持 Local Working Copy、任意 Git Range 与 Agent 创建的历史变化。

## Identity 与 Ownership

一个 Review 有稳定 Identity 和一个或多个不可变 Revision。Revision 定义 Base、Candidate
Patchset 与有序 File Identity 集合。Review Identity 包含 Canonical Workspace 与 Comparison
Range；`HEAD` 这类展示 Label 不能单独作为身份。

存在两层相互独立的数据：

- **Diff Snapshot** 是“改了什么”的只读证据；
- **Review State** 记录一个精确 Review Revision 的 Reviewed File、Comment、Draft 与本地导航。

切换 Comparison Source 或 Base 会创建不同 Identity。Loading Strategy、Diff Mode、Whitespace
Preference 与 Context Size 不会改变 Identity。

切换 Comparison Identity 时，应先清除上一份文件清单与摘要再加载新 Source。
加载失败时保持空内容并明确显示错误；上一 Identity 的迟到响应不能恢复旧内容。

仓库目标统一解析为所选 worktree 的 canonical 顶层目录，从普通子目录打开也遵循该规则。
显式文件路径相对于该根目录，按字面身份解释，不能作为 Git 通配表达式。
嵌套仓库独立解析；共享 Git 对象目录不能作为 worktree 身份，HEAD、index 和工作文件
属于所选 checkout。限定目录的 Review 必须显式选择路径范围。

接纳文件清单前只解析一次版本名称。浏览器后续文件、上下文、补丁和 Review State 请求
统一使用返回的对象 ID 与 canonical root；符号引用不能作为版本身份。

## Comparison Source

Review 可以比较 Working Tree、Staged Change、Commit、Branch Merge Base、显式 Git Range，或
不可变的 Agent File Changes Capture。Source Selection 表达真实语义，页面出现前必须解析成
精确 Comparison。

比较来源读取会复制所选 worktree 的 index 到临时 index，并固定 HEAD。发布前再次校验
HEAD 与原始 index，变化时返回冲突；来源客户端对明确的快照失效自动重读一次，再次冲突则展示错误。
读取不刷新真实 index。未合并的 index 仅禁用
Staged 和 Unstaged，返回明确原因和不可用端点，Commit 与 Branch 比较仍可使用。
成功或失败均释放临时文件。

Source Discovery 分别有界枚举 Staged、Unstaged 和 Untracked 路径。达到输出上限时保留
已知的 Source Availability，并标记路径清单不完整，因此大量 Untracked 文件不会阻断
Commit 或 Staged Source 的选择。需要精确路径判断的消费者将不完整清单视为未知，不能
因路径未出现就推断它没有变更。命令失败与超时仍是显式错误。Review Capture 独立遵守
所选 Scope 和完整文件列表的契约。
Git 对嵌套仓库返回的目录提示也意味着精确文件清单不完整，不能把目录提示当作单个文件路径。

选择路径清单超过上限的 Working-copy Comparison 时必须显式失败，并提示缩小 Scope 或
选择 Staged、Commit；不能把 Discovery 的部分清单当作完整 Capture。

历史 Agent Change 从 Agent 当时产生的结构化变更证据捕获。之后的 Filesystem Edit 不能改变
这份历史 Review。

CLI 可以直接打开本地 Review：

```bash
farming review <git-dir> <old-revision> <new-revision|now>
```

CLI 支持 detached HEAD，仅显式 `--branch` 需要分支名。

它与 Farming 内打开的 Review 共用 Identity、Comment、Reviewed State 与 Loading Contract。

## 不可变 Revision

Working-copy Review 必须先捕获为不可变 Revision，再展示文件列表。Capture 不能修改用户的
Index 或 Worktree。捕获期间 Workspace 变化、无法证明结果一致时，应显式失败并允许 Retry。

相同规范化 worktree、解析后的 Base、来源和捕获范围重新打开时，接续后端持久化的 Review。
后端按此身份串行处理重开和 Refresh，再执行捕获：内容未变返回原 Revision；内容变化则追加
Revision，按 Refresh 的规则继承状态。不同 Base、Scope、路径选择和 Agent 证据保持隔离。
历史 Agent 证据重新打开精确的原始 Revision，不替换成最新工作区版本。进程重启后仍可恢复；
继承状态持久化成功前不发布新 Revision。缺少来源字段的旧 Capture，仅在存储结构能明确证明
它属于 Working-copy 时自动接续。

Capture 依次经过解析、枚举、捕获、校验和发布。一次尝试固定 worktree HEAD 并观察其
index，在两次捕获前后重新枚举选定范围，只在固定 HEAD tree 上写入变更路径，复用
未变化对象。更新只作用于精确条目，不递归导入目录内容或被忽略的后代文件。
检测到 HEAD、index、路径集合或内容变化时，以冲突结束，不发布版本、
不自动重试。这能检测并发写入，但不会把外部写入者变成事务参与者。失败必须释放该
尝试的临时 index 和文件。Git 命令具有有界执行时间与输出上限，超时明确报告为超时。
Refresh 重复同一协议。

Agent 修复后 Refresh 会在同一 Review Lineage 中创建新 Revision。未变化文件可以继承
Reviewed State；变化文件回到 Unreviewed；Comment Anchor 不再匹配时标为 Outdated，不能
静默移动到无关代码行。
评论的解决状态（Open／Resolved）与锚点有效性（Current／Outdated）独立保存。
Resolve／Reopen 不改变锚点有效性及其原始来源版本，后续 Revision 不重新映射已过期锚点。
旧 Outdated 状态在存储和 API 边界规范化；未解决计数包含仍开放的过期评论。
状态写入失败保留原状态，重试使用同一评论身份。

Working-copy Review 会在权威 Git 枚举阶段、应用 File Limit 之前应用请求的 Tracked 或
Untracked Scope。大量 Untracked 文件不能截断 Tracked Review；选定 Scope 内超出上限时，
Capture 必须显式失败。Rename Capture 会保留 Previous 与 Current 两个 Path Identity。
显式选择已暂存 Rename 的任意一端会同时选择另一端，包括跨所选目录的 Rename。
显式空路径选择不捕获任何变更。未跟踪的嵌套仓库应打开自身的 Review，不能当作文件捕获。

Gitlink 变化保留提交指针行，并展开为对应子仓库两个精确提交之间的文件差异。
子文件使用子模块路径作为前缀，在父 Review 版本中保持唯一身份，评论和已审阅状态
不会与父仓库文件冲突。子仓库工作区仅用于读取 Git 对象；后续编辑不会替代捕获内容。
仓库未初始化、对象缺失、文件数量或嵌套深度超限都在子模块行明确显示。

工作区捕获仍以单个仓库为边界。项目变更列表按仓库分组，子仓库的 Review 入口捕获
自己的不可变快照。父仓库的提交范围和子仓库未提交修改是不同的审阅范围。

## File-list-first Loading

有序 File List 是主要 Review Navigation。Metadata 先于昂贵 Inline Diff 加载。展开文件只
读取该文件内容，并合并进已有 File Identity，不能替换或重排 Catalog。

一个 Revision 内每个 Path 唯一。Rename/Copy Metadata 保留 Current 与 Previous Path Identity。
Binary、Truncated 或 Too-expensive File 仍可 Review，并显示明确的非 Inline State，而不是空 Diff。

Hunk 携带结构化 Old/New Range。展示 Header 不是 Navigation 或 Comment 的权威来源。Special
Review File 可以展示，但不计入普通源码行数总计。

## Reviewed State 与 Comment

Reviewed State 按精确 Review Revision 隔离，并使用集合语义。“尚未加载”与“已加载且为空”
必须区分。Mark-all 只是编排同一个单文件 Reviewed Primitive，不是后端原子 Batch。

Comment 按 Review Revision 与稳定 Comment Identity 隔离。Rename-aware Comment 保留正确的
Previous 或 Current Path；Anchor 变化时保留为 Outdated Evidence，而不是贴到新代码上。

可以使用 Optimistic Update，但每个异步完成都必须绑定 Review Identity、Revision、Path、
Comment ID 与 Operation Type。Stale Response 不能修改更新 Review，也不能回滚更新 Mutation。
多文件操作部分失败后，UI 从权威 Reviewed State 对账。

## UI Contract

Review 遵循 Code 共享的小屏策略，自动显示换行的单列 Diff。进入小屏不改变桌面 Diff
偏好、Review Identity、已加载内容、Reviewed State 或评论草稿；回到宽屏恢复桌面布局。
布局变化关闭选区评论入口，显式创建的草稿保留原锚点。小屏隐藏无效的左右对比控件，
并复用共享导航选择器。单列仅显示单个行号（公共与新增行显示候选版本行号，
删除行显示基线行号）与增删符号，省略冗余的列标题与原始 hunk 头行；公共行按
各自坐标保留两侧的评论与草稿。
开启“适应屏幕”后，左右对照中的纯新增文件也使用整行宽度显示新版本代码。

捕获比较后，刷新、切换 Revision 视图和重新打开必须保留比较来源标签。工作区快照
不能被称为 Agent 的上一轮；Agent 证据显示 Agent changes，缺少来源信息的旧快照
显示 Changes。比较菜单区分已捕获版本与重新读取的工作区比较。
Capture 接受 Commit 或 Tree 作为 Base，包括 Unstaged 使用的 Index Tree；Base 与
Candidate 均保留 Review 引用，后续 Index 变化不能改变已有快照。

Review 头部的比较选项、操作、进度和列标题使用统一的工具栏字号。比较端点的标签紧邻对应值；
窄屏时两个端点分行显示，值列对齐。

每条路径单行显示，与上一行共享的目录前缀使用弱化颜色。路径列变窄时，优先省略路径中间的目录，
保留文件名。展开后的吸顶行和重命名前的旧路径遵循同一规则。悬停可查看完整路径，
紧邻文件名的复制按钮复制对应的原始路径。拖选文字时保持 Diff 的展开状态。
点击增删行数与 Reviewed 按钮之间的空白可展开或收起该文件的 Diff。

Diff 使用原生文字选择。双栏中按下指针确定可选的一侧；复制从原始代码提取选区，
排除行号、另一侧代码、评论及空白显示符号。松开指针后保留选区和焦点，并在选区
正上方居中弹出 `Press c to comment` 气泡（首行或靠近吸顶标题时自动切至选区
下方），支持三击整行选区归一化与悬停高亮关联；通过行号则在对应栏内打开单行
评论，编辑器支持 `Cmd/Ctrl+Enter` 提交保存。只有主动评论才将焦点转移到编辑框。
重新选择、Escape 或切换比较会关闭选区评论入口；选择本身不创建草稿或写入 Review 状态。

Review 使用一套 File-list-first Workspace。File Row 展示 Change Type、Summary、Reviewed State、
Comment 与可展开 Inline Diff，不在其它 Panel 重复同一 Catalog。

Review 跟随 Farming Code 的权威外观偏好。画布、控件、语法、评论与 Diff State 统一消费
共享语义主题角色；该 Route 不得再退化为固定的 Light 皮肤。

Reviewed Action 只在 Row Hover、Keyboard Focus 或 Expanded 时视觉浮现。Loaded、Loading、Failed、
Binary、Truncated 与 Unavailable Diff State 都明确展示。Common-line Gap 按有界 Range 展开，
不能移动另一侧边界，也不能因失败丢失 Control。
差异块内已有的上下文计入可见范围，不得丢失或再次计入隐藏行数。

Final Change 与 Previous Revision 之后的 Fixes 服务不同注意力需求。完整 Base-to-current 结果
始终权威；Incremental View 是理解上次 Review 后真实变化的默认入口。

## 失败与恢复

`farming review` 在核实精确进程身份并完成有时限的所有者认证检查后，复用所选 Config
的运行中 Server；仅在没有运行中 Server 时启动服务。打开 Review 不得停止或重启
Server 及其 Agent。就绪检查失败、端点冲突和并发启动冲突必须明确失败，不得替换
已有所有者。

Malformed Identity、Duplicate Path、Inconsistent Range 与 Source Mismatch 在边界失败。File Load、
Comment Save、Reviewed Write 或 Refresh 的迟到结果如果不再属于 Active Review，就必须忽略。

Refresh 会让所有 Path-scoped UI State 与新 Catalog 对账。Removed 或 Renamed File 不能把旧
Pending Load、Selection、Comment 或 Reviewed Write 留在无关 Row 上。

## 验收标准

验证必须覆盖：Working-copy/Git-range Identity、Symlink 等价 Workspace、Concurrent Write 下的
Immutable Capture、Revision Refresh、File-list-first Loading、Rename/Copy Comment、Reviewed
State Reconciliation、Partial Failure、Stale Async Completion、Binary/Truncated File、Split/
Unified Presentation、Keyboard Navigation 与 Large Review。


页面在展开、收起 diff 或聚焦行控件后保留一个选中文件，相邻文件导航从该文件继续。
选中态复用 hover 背景，滚动和收起不会清除；切换比较对象或移除该文件时清除。
吸顶标题的可见状态不会覆盖用户选中的文件。
收起文件时保留被点击标题行在视口中的位置，包括原先已吸顶的标题；剩余内容不足时在底部补足空白，后续内容增长时回收不再需要的空白。

比较菜单按 Commit 和 Branch 标签自适应宽度，限制在视口内，并支持横向拖动调整宽度。
长标签列表允许横向滚动，不截断比较来源信息；行样式继续复用共享菜单规范。

Review 独立展示明确的 Base（左侧）与 Candidate（右侧），不依赖比较预设名称来推断版本。
两端均可选择 commit 或新读取的 index tree；Candidate 还可捕获最新工作区，与所选 Base 比较。
Unstaged 表示 index 到工作区的差异，并非单独的 Git 版本。后端解析并持有不可变版本身份。
修改一端保留另一端，建立新的比较身份并清空旧内容；非空草稿阻止切换。
版本菜单每次打开进行有界读取，忽略已关闭菜单的旧结果并明确展示错误。
捕获完成或明确失败前禁用竞争选择，不自动重放结果不确定的写入。
捕获后标记为带对象 ID 的快照版本，不继续宣称实时最新；URL 保留精确的比较两端。

## Review 交互状态转换

- 每次打开比较菜单都执行新的有界查询。选择实时工作区时，先捕获固定快照再展示文件列表。
  Revision 和 Final change／Fixes since review 选择器始终对应不可变对象。
- 同时编辑一条草稿，直到保存或明确丢弃；导航不能覆盖非空草稿。正文和稳定保存 ID
  按 Review revision 保存在本地，重新打开后恢复。保存期间冻结编辑；确认成功后清除。
  失败保留草稿，结果不确定时先读取服务端状态，再允许编辑或使用相同 ID 重试。
- Reviewed 默认自动标记，可在偏好中选择手动；保留已明确保存的偏好。
  自动标记要求单独打开文件、diff 加载成功且 Reviewed 状态已读取。
  在等待 diff、Reviewed 状态或上一笔写入期间收起文件，仍保留该文件的待标记记录。
  全部展开不批量标记。写入结果不确定时状态变为未知，直到重新读取成功。
- diff 加载共享四请求并发限制；切换比较后丢弃旧队列、忽略旧结果。diff 失败提供 Retry，
  评论或 Reviewed 读取失败提供 Reload review state；所有 Review HTTP 操作均有超时边界。
  修改上下文或空白比较偏好会使包括收起文件在内的缓存 diff 失效；展开文件使用同一加载路径重新读取。
  旧偏好的异步结果不能覆盖当前 diff 或上下文。
- 元数据和可展开上下文的源文本每文件上限为 16 MiB，与 patch 输出预算分开。
  大文件中的少量修改不应被较小的 patch 预算拒绝；超限文本明确提示大小限制。
- 文件行展示未解决／总评论数和文件权限变化。支持相邻文件、下一个未审阅文件、变更块和评论导航。
  `[`／`]` 切换文件，`p`／`n` 切换变更块，加 Shift 切换评论；文本输入保留原生键盘行为。
- 评论范围使用不改写代码 DOM 的文字标注。刷新只在未修改的行区间映射候选版本评论，
  与编辑重叠的锚点保留为 outdated。原始 base 评论保持原坐标；Fixes 视图单独展示这些评论，
  新增 base 侧评论需切换 Final change，以保证左侧对象和锚点一致。
