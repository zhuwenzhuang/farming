---
description: 全局搜索项目、运行中的 Agent 与代码文件，并在 History 中检索、预览或恢复过往 Codex、Claude Code 会话。
---

# 搜索与 History

搜索用于找到当前 Project、Agent 和文件；History 用于查找已经结束或不再显示在当前列表中的 Session。

## 全局搜索

打开 Search，输入 Agent 标题、Project 名称、文件名或文件路径。文件结果会同时显示所属 Project、
同名 Project 的可区分 Workspace Label 与完整相对路径，因此同名文件不会混淆。选择结果或按 Enter 会精确打开文件，并在 Project Tree
中定位。已挂载 Project 内的绝对路径还可以附带 `:行:列` 或 `#L行C列`，直接跳转到目标位置。

<ThemeImage light="/cn/assets/search.png" dark="/cn/assets/search-dark.png" paper="/cn/assets/search-paper.png" alt="搜索当前工作" />

打开 Search 时，Farming 会重新读取当前可用的数据。加载失败或超时时，界面会显示明确错误，不会把之前的结果当成最新状态。
如果文件在搜索后、打开前被移动，Farming 会保留 Search 并显示失败路径，不会改开另一个匹配项。
关闭或修改 Search 会取消正在进行的文件打开；超时会收敛到可重试的明确未完成或失败状态，
不会一直停在加载中。

## History

打开 History 后，会话按最近活跃时间连续排列。顶部提供项目筛选栏，默认选中「全部」并展示最近活跃的常用仓库；点击「展开」可查看全部项目，临时目录、测试目录及工具内部目录会收纳在「其他目录」下。Git worktree 会在项目筛选中自动归并到所属主仓库，恢复时仍保留原 worktree 目录。

点击会话标题即可进入与普通会话一致的聊天界面阅读消息并编辑草稿；如果该会话已在主页面打开，会直接跳转回对应活跃 Agent。向上滚动会自动加载更早轮次，底部输入框可预先选择模型、推理强度和权限（首次发送时生效）。再次点击左侧 History 图标或按 Escape 可返回历史列表。由 Agent 写入的标签与备注会在历史列表和只读分享链接中以只读方式展示。

首次发送时，Farming 才会尝试恢复原会话。如果其他客户端仍占用会话，输入框上方会提示占用，草稿会保留。等对方释放会话后，再点发送即可。

History 可以按标题、Resume ID、命令、Provider、Workspace 或已索引的对话正文查找历史任务。完整 Resume ID 命中排在最前，其次是标题包含全部搜索词的记录，再往后是其余匹配。每组内按最近更新时间排序。

<ThemeImage light="/cn/assets/history.png" dark="/cn/assets/history-dark.png" paper="/cn/assets/history-paper.png" alt="搜索 History" />

打开历史记录后，Farming 会根据 Provider 和 Session 类型决定是否能够恢复：

- 支持恢复的 Coding Agent 会继续原 Session；
- 只有历史输出的记录可以查看，但不一定能继续；
- 普通 Shell Session 通常只能查看已有记录，不能像 Coding Agent Session 一样继续。

## 给任务起好标题

标题应描述结果或问题，例如“修复分页重复数据”，而不是“任务 3”或“继续”。清晰标题会直接提高搜索和 History 的可用性。

## 恢复前检查

恢复较早的 Session 前确认：

- Workspace 仍然存在；
- 当前分支和文件状态与 Session 预期一致；
- Provider 登录仍然有效；
- 不会与另一个正在修改同一工作树的 Agent 冲突。
