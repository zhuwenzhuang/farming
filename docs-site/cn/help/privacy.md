---
description: Farming Code 隐私与遥测说明：全量代码与终端留在你自己的开发机上，源码构建和私有部署默认零遥测。
---

# 隐私与遥测

Farming 非常重视用户隐私。它运行在你自己的开发机上，直接控制真实终端、代码仓库和 AI 编程会话——你的代码和对话内容永远只属于你。

官方公开发行版内置可选、严格匿名的使用体验统计，仅用于了解安装是否顺畅、大家实际使用哪些 Agent 运行时以及首次配置卡在哪里。**源码检出、本地自行编译、CI 测试以及私有部署默认完全不会发送任何统计数据。**

## Farming 绝不收集的内容

每一条遥测事件在发出前都会经过严格的白名单校验，拒绝任何自由文本。Farming **绝不收集**：

- 源代码、文件内容、Git diff 或目录结构
- 提示词（prompt）、Agent 回复、对话记录或终端输出
- 文件路径、项目名、仓库名、分支名、URL 或 Commit 信息
- 报错原文或堆栈跟踪
- 用户名、邮箱、主机名、IP 地址、地理位置（GeoIP）或 Provider 凭证与 Token

## 托管区域与匿名保证

- **欧盟区托管**：官方发行版将数据发送至 PostHog Cloud EU（`https://eu.i.posthog.com/batch/`），并在服务端开启了丢弃客户端 IP（Discard client IP data）。
- **无个人档案**：所有事件强制携带 `$geoip_disable: true` 与 `$process_person_profile: false`，服务端不会为你建立任何个人档案。
- **按 Config 隔离的随机 ID**：每个配置目录（`<configDir>/telemetry-state.json`）本地随机生成一个 UUID v4，不绑定硬件、主机或账号。
- **纯后端上报**：浏览器端不引入第三方统计脚本，不写入追踪 Cookie。

## 上报的全部事件与字段清单

### 公共字段（所有事件）

| 字段 | 示例 / 允许值 | 用途 |
| --- | --- | --- |
| `distinct_id` | 随机 UUID v4 | 计算匿名实例留存 |
| `schema_version` | `2` | 协议版本兼容 |
| `app_version` | `2.2.107` | 版本分布与问题排查 |
| `install_method` | `npm`、`dir_bundle`、`standalone_cli`、`desktop`、`unknown` | 安装方式占比 |
| `os_platform` / `os_arch` | `darwin`、`linux`、`win32`、`other`；`arm64`、`x64`、`other` | 平台支持优先级 |
| `node_major` | `22`、`24` | Node 运行时兼容分布 |
| `ui_locale` | `zh`、`en` | 界面语言分布 |

### 具体事件（共 9 个）

1. **`daemon_started`**（每次服务启动 1 次）：`is_first_launch`、`has_projects`、`configured_provider_count_bucket`（`0`、`1`、`2_3`、`4_plus`）、`is_desktop_managed`。
2. **`client_connected`**（已鉴权页面可见停留 ≥10 秒，每日每端每范围最多 1 次）：`surface`（`code_web`、`code_mobile_web`、`desktop_app`、`crt`）、`access_scope`（`local` 或 `remote`，仅按是否回环地址判断，不记录 IP 或域名）。
3. **`agent_started`**：`provider`（`codex`、`claude`、`pi`、`opencode`、`qoder`、`qwen`、`antigravity`、`shell`、`other`）、`mode`（`acp_chat` 或 `terminal`）、`launch_kind`（`new` 或 `resume`）、`is_first_agent`。
4. **`agent_turn_completed`**：`provider`、`mode`、`outcome`（`completed`、`failed`、`cancelled`）、`duration_bucket`（`lt_10s`、`10s_1m`、`1m_5m`、`5m_plus`）。
5. **`agent_start_failed`** 包含 `provider`、`mode`、`launch_kind`、`failure_stage`（`preflight`、`host`、`spawn`、`initialize`、`session_new`、`session_load`、`session_resume`、`session_fork`、`configure`、`unknown`）和 `error_category`（`cli_not_found`、`auth_missing`、`acp_handshake`、`executable_invalid`、`session_failed`、`session_external_writer`、`session_local_owner`、`session_missing`、`session_internal`、`protocol_mismatch`、`process_exited`、`config_invalid`、`spawn_failed`、`timeout`、`unknown`）。
   `error_code` 仅允许 `ENOENT`、`EACCES`、`ETIMEDOUT`、`ECONNRESET`、`EPIPE`、`-32000`、`-32002`、`-32600`、`-32601`、`-32602`、`-32603`、`ACP_RUNTIME_HOST_PROTOCOL_MISMATCH`、`ACP_RUNTIME_HOST_REQUEST_TIMEOUT`、`unknown`，其余值统一归为 `unknown`。
6. **`daily_active`**（当日首次发生真实人机交互时最多上报 1 次；后台挂机的 `daemon` 绝不触发）：`trigger_surface`、`access_scope`、`trigger_action`（`agent_prompt`、`agent_start`、`terminal_input`、`review`、`workspace_nav`）、`days_since_first_launch_bucket`（`d0`、`d1_3`、`d4_7`、`d8_30`、`d30_plus`）。
7. **`feature_used`**（每日每功能最多 1 次）：`feature`（`review`、`review_comment`、`kanban`、`browser_resource`、`computer_resource`、`files_viewer`、`session_history`、`chat_terminal_switch`、`a2a`、`harness`）。
8. **`kanban_action`** 包含 `action`（`board_opened`、`card_viewed`、`created`、`claimed`、`moved`、`stage_changed`、`completed`、`closed`、`reopened`）和 `source`（`web` 或 `api`）。内置看板和卡片浏览按网页可见导航计数，轮询不计，不发送卡片内容、Agent 身份或卡片 ID。
9. **`agent_start_recovered`** 在 30 分钟内相同上下文的 ACP 再次启动成功时，发送首次失败的字段和耗时区间 `duration_bucket`。匹配只在服务端内存中进行，不发送摘要、命令、工作区、Provider Home、会话 ID 或错误原文。

## 如何关闭或自检上报内容

- **在设置中关闭**：打开 **设置 → 隐私**，关闭 **匿名使用统计** 即可立即停止一切上报（且不会发送退出统计包）。
- **通过环境变量关闭**：

```bash
export FARMING_TELEMETRY_DISABLED=1
# 或标准 Do Not Track 环境变量：
export DO_NOT_TRACK=1
```

- **本地自检实际载荷**：设置 `FARMING_TELEMETRY_DEBUG=1`（可搭配 `FARMING_TELEMETRY_DISABLED=1` 离线运行），服务日志会打印每一条通过校验的完整 JSON 事件，方便逐字段审查。
