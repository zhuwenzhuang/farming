---
description: 查看 Farming 中各 Provider 和 Agent 的 Token 活动与历史趋势。
---

# Token 使用

Farming Code 的 Usage 面板汇总本机能够读取到的 Provider Token 活动。它适合观察当前使用速度、每日趋势和异常峰值，不用于替代 Provider 自己的账单页面。

<ThemeImage
  light="/cn/assets/usage-activity.png"
  dark="/cn/assets/usage-activity-dark.png"
  paper="/cn/assets/usage-activity-paper.png"
  alt="Farming Code Token 使用详情"
/>

## 查看当前活动

侧栏底部的 **Usage** 右侧会显示各可用 Provider 的剩余额度（优先取默认 Home）。悬停或点击图标可查看各 Home 的额度窗口和下次自动恢复时间。点 `+N` 查看全部，展开 **Usage** 可查看本地 Token 速率、历史记录以及不可用 Home 的原因。

Codex 支持手动重置时，详情中会显示剩余次数和已知的最近到期日。所有者可以点击 **Reset**，核对 Home 和额度后再确认。成功重置会消耗一次，无法撤销。若结果不明，请先查看刷新后的次数。

## 查看历史

年度热力图用于发现活跃日期和使用变化。选择某一天后，可以继续查看小时分布，以及 Farming 能够关联到的 Provider 和 Agent。

这些数字来自本机可用的 Session 或 Provider 数据源。不同 Provider 的覆盖范围可能不同，因此跨 Provider 比较时应先看页面显示的数据来源和可用状态。

Farming CRT 也提供键盘优先的 Token 界面，见 [Farming CRT](../crt/overview#token-使用)。
