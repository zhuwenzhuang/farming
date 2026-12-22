# 隐私优先的产品遥测

> English version: [telemetry.md](./telemetry.md)

Farming 将用户隐私作为硬性工程边界。官方公开发行版内置可选、严格匿名的产品遥测，用于了解真实安装、首次激活、留存与首跑卡点，绝不触碰用户工作内容或个人身份。

面向用户的隐私声明与关闭指南维护于 [隐私与遥测](https://zhuwenzhuang.github.io/farming/cn/help/privacy)。

## 所有权与隐私边界

- **纯后端单一出口**：只有 Farming 后端可发起遥测上报。浏览器端不加载第三方分析脚本、不设 Cookie、不做 DOM 自动埋点；前端仅通过已鉴权的同源 API 上报极少数白名单枚举信号。
- **按 Config 隔离的匿名身份**：每个 Config 目录独立生成一个随机 UUID v4（`installId`），存于 `<configDir>/telemetry-state.json`，不绑定硬件、主机名、用户名或 Provider 账号。
- **失败关闭的白名单校验**：所有事件名、字段名、类型与枚举值集中在 `shared/telemetry.ts` 定义并在运行期强校验。未知事件、额外字段以及自由文本（代码、提示词、终端输出、路径、仓库名、报错原文等）一律拒绝。
- **欧盟区托管且无用户档案**：官方发行版通过零依赖 HTTPS 客户端直连 PostHog Cloud EU（`https://eu.i.posthog.com/batch/`），固定 `credentials: 'omit'`、`$geoip_disable: true`、`$process_person_profile: false`；服务端默认丢弃客户端 IP 且不建立个人档案。
- **构建期隔离**：仅官方发布 CI 注入只写 Key；本地源码检出、开发构建与私有部署编译后 Key 恒为 `null`，物理上不发起任何外网请求（除非运维显式同时配置 `FARMING_TELEMETRY_HOST` 与 `FARMING_TELEMETRY_WRITE_KEY`）。

## 同意优先级

每次生效态按以下顺序只读求值；环境变量和 CI 覆盖绝不篡改 `<configDir>/settings.json` 中保存的 `telemetryEnabled`：

1. 无构建写 Key（且无显式 Host + Key 覆盖）→ `disabled`（`no_build_key`）
2. CI 或测试环境（`CI`、`GITHUB_ACTIONS`、`GITLAB_CI`、`CIRCLECI`、`BUILDKITE`、`JENKINS_URL`、`NODE_ENV=test`、`FARMING_PLAYWRIGHT_AUTH`）→ `disabled`（`ci_or_test`）
3. `DO_NOT_TRACK=1|true` 或 `FARMING_TELEMETRY_DISABLED=1|true` → `disabled`（`env_override`）
4. `settings.json` 中 `telemetryEnabled === false` → `disabled`（`user_opt_out`）
5. `settings.json` 中 `telemetryEnabled === true` → `enabled`（`user_opt_in`）
6. 官方发行版默认 → `enabled`（`default_enabled`）

关闭遥测时立即清空内存队列、取消定时器，且**不发送任何退出统计包**。

## 状态模型与硬停机兼容

- **状态**：`disabled`、`active`、`backing_off`。
- **单飞投递**：同一时刻最多 1 个在途 `/batch/` 请求，硬超时 3 秒。断网、超时或 5xx 进入有界指数退避（`30s → 2m → 10m → 1h`）；HTTP `400` 丢弃毒丸批次；HTTP `401`/`403` 在本进程生命周期内永久停发。
- **资源有界**：内存队列上限 100 条（超限丢弃最旧事件），单事件令牌桶 `10 条/分钟`，单实例每日总上限 `200 条/天`。
- **Single Hard-Stop 约束**：绝不注册优雅停机或 drain 钩子，不阻塞 `farming stop`。定时器均 `unref()`，采用短批即时刷新（`flushAt = 5`、`flushInterval = 15s`，启动与首个 Agent 里程碑立即异步刷新），里程碑与按日去重标记原子持久化于 `<configDir>/telemetry-state.json`。

内置看板每次导航只在看板或卡片首次成功加载并可见时计一次。轮询、只读分享和失败写入不计入。操作在持久化成功后记录，已解决关闭或移入 Done 计为完成，其他关闭单独统计。

ACP 启动失败后，在同一进程内按命令、工作区、Provider Home 和启动类型匹配 30 分钟内的新尝试。首次失败后发起且在窗口内成功的启动只消费一次记录，连续失败从第一次算起，并发启动不能认领后续失败。内存最多保留 100 个本地摘要，关闭遥测或重启即清空。标识与摘要均不上报。恢复仅代表相同上下文启动成功，无法确认用户重试意图或对话成功。

已确认的恢复失败通过 `error_category` 区分外部客户端占用、Farming 内部占用、历史缺失和 RPC 内部错误。
仅凭无效请求错误码无法判定占用。恢复事件沿用首次失败的分类。Provider 诊断详情和会话标识只在本地处理。

## 事件契约（Schema v2）

公共属性：`$geoip_disable`、`$process_person_profile`、`schema_version`、`app_version`、`install_method`、`os_platform`、`os_arch`、`node_major`、`ui_locale`。

| 事件名 | 触发条件与去重 | 白名单专属属性 |
| --- | --- | --- |
| `daemon_started` | 每次服务启动 1 次 | `is_first_launch`、`has_projects`、`configured_provider_count_bucket`、`is_desktop_managed` |
| `client_connected` | 已鉴权页面可见停留 ≥10s（每日每端每范围最多 1 次） | `surface`、`access_scope`（`local` \| `remote`） |
| `agent_started` | 新建或恢复 Agent 启动成功 | `provider`、`mode`、`launch_kind`、`is_first_agent` |
| `agent_turn_completed` | 完成、失败或取消一轮交互 | `provider`、`mode`、`outcome`、`duration_bucket` |
| `agent_start_failed` | Agent 启动失败 | `provider`、`mode`、`launch_kind`、`failure_stage`、`error_category`、`error_code` |
| `agent_start_recovered` | 匹配的 ACP 启动成功 | 首次失败字段及 `duration_bucket` |
| `kanban_action` | 内置看板浏览或工作流操作成功 | `action`、`source`（网页或 API） |
| `daily_active` | 当日首次真实人机交互（每自然日最多 1 次；后台挂机与只读分享绝不触发） | `trigger_surface`、`access_scope`、`trigger_action`、`days_since_first_launch_bucket` |
| `feature_used` | 所有者主动使用关键功能（每日每功能最多 1 次） | `feature` |

## 验收标准

- 单元测试覆盖同意优先级与环境变量非破坏性覆盖；
- 白名单校验拒绝未知事件、额外字段和自由文本，传输载荷断言包含 `$geoip_disable: true`、`$process_person_profile: false` 与 `credentials: 'omit'`；
- 网络超时、断网、400/401/500 退避、队列上限、限流与重启去重经过确定性测试；
- 本地源码构建验证 `writeKey === null` 且零网络请求；
- Playwright 覆盖 **设置 → 隐私** 开关切换、环境变量覆盖态以及 Light / Dark / Paper 三套主题。
