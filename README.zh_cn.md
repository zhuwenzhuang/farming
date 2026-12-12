<p align="center">
  <a href="./public/farming-2/app-icon-v2-512.png"><img src="./public/farming-2/app-icon-v2-512.webp" alt="Farming Code" width="112"></a>
</p>

<h1 align="center">Farming Code</h1>

<p align="center">
  A browser workspace for your agent farm. 运行在你的开发机上，在浏览器中使用 Codex、Claude Code、Pi、OpenCode 等 Coding Agent，并组成基于看板的自动化产线。
</p>

<p align="center">
  <a href="https://zhuwenzhuang.github.io/farming/cn/">在线文档</a> ·
  <a href="./README.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/zhuwenzhuang/farming/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/zhuwenzhuang/farming/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/zhuwenzhuang/farming/releases"><img alt="Release" src="https://img.shields.io/github/v/release/zhuwenzhuang/farming?label=release"></a>
  <a href="https://www.npmjs.com/package/farming-code"><img alt="npm" src="https://img.shields.io/npm/v/farming-code?label=npm"></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/github/license/zhuwenzhuang/farming"></a>
  <img alt="macOS and Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-555">
</p>

## 快速开始

**npm 安装** — 已有 Node.js 22.13+（含 23.x），且 npm 的 bin 目录已在 PATH 中。

```bash
npm install -g farming-code
farming daemon
```

**指定目录安装** — 安装到你选择的目录，自带 Node.js，并为受支持的旧 Linux 主机提供兼容运行环境。

```bash
curl -fLO https://zhuwenzhuang.github.io/farming/farming_install.sh
bash farming_install.sh --dir ~/farming
cd ~/farming
./farming daemon
```

macOS / Linux；任选一种方式，打开输出的访问地址，选择 **New Agent** 即可开始。
详见[安装要求](https://zhuwenzhuang.github.io/farming/cn/get-started/installation)。

[![Farming Code 工作台](./docs/products/code/assets/01-code-workspace.webp)](./docs/products/code/assets/01-code-workspace.png)

Farming Code 与代码仓库和 Coding CLI 运行在同一台开发机上。Agent 进程、终端和项目文件都留在这台机器上；电脑或手机浏览器连接并操作这些真实 Session。

[![启动 Agent](./docs/products/code/assets/02-start-agent-picker.webp)](./docs/products/code/assets/02-start-agent-picker.png)

## Farming Code

Farming Code 是默认的桌面与手机界面。它按项目组织工作，把实时 Agent、看板自动化产线、可恢复的 History、文件、浏览器和 Review 放在同一个浏览器工作区里。详见 [Farming Code 概览](https://zhuwenzhuang.github.io/farming/cn/code/overview)。

### Agent、Chat 与 Terminal

启动或恢复 Codex、Claude Code、Pi、OpenCode、Qoder、Qwen Code、Antigravity 以及其他检测到的 Coding Agent。使用结构化 Chat 阅读结果和检查过程，或切换到 Terminal 在同一个后端 Session 上直接操作交互式 CLI。

[![Farming Code 结构化 Agent 过程](./docs/products/code/assets/11-code-agent-process.webp)](./docs/products/code/assets/11-code-agent-process.png)

[![Farming Code 交互式 Terminal 会话](./docs/products/code/assets/12-code-terminal-session.webp)](./docs/products/code/assets/12-code-terminal-session.png)

### 看板与自动化产线

通过**待办**、**进行中**、**待评审**、**已结束**四列以及设计、实现、验证阶段串联多 Agent 协作。浏览器看板与 `farming kanban` CLI 共用同一套已鉴权后端，支持多 Agent 接力、过程回放与 Harness 持续迭代。详见[看板与自动化产线](https://zhuwenzhuang.github.io/farming/cn/code/kanban)。

### Agent Homes

为同一个 Coding Agent 配置多个隔离的 Home，干净地分离工作与个人账号、Provider 配置文件以及默认启动模式（`Chat` 或 `Terminal`）。详见 [Agent Homes](https://zhuwenzhuang.github.io/farming/cn/plugins/agent-homes)。

[![Farming Code Agent Homes](./docs/products/code/assets/19-code-agent-homes.webp)](./docs/products/code/assets/19-code-agent-homes.png)

### Files 与 Review

浏览、搜索并配合 [Language Server](https://zhuwenzhuang.github.io/farming/cn/code/language-server) 导航轻量编辑 Project Files，不需要离开当前任务。需要证据时可以检查修改并打开 Review。详见 [Files](https://zhuwenzhuang.github.io/farming/cn/code/files)。

### 插件、Browser 与 Computer 资源

按工作区按需启用扩展能力：通过 [Farming Browser](https://zhuwenzhuang.github.io/farming/cn/browser/overview) 让人和 Agent 共用同一个 Project Browser，或启用 [Computer Use](https://zhuwenzhuang.github.io/farming/cn/experimental/computer-use) 提供隔离图形桌面。详见[插件概览](https://zhuwenzhuang.github.io/farming/cn/plugins/overview)。

## 支持的 Agent

| Agent | 结构化 Chat | Terminal | History / Resume |
| --- | --- | --- | --- |
| Codex | 是 | 是 | 是 |
| Claude Code | 是 | 是 | 是 |
| Pi | 是 | 是 | 是 |
| OpenCode | 是 | 是 | 是 |
| Qoder | 是 | 是 | 是 |
| Qwen Code | 是 | 是 | 是 |
| Antigravity | 是 | 是 | 是 |
| bash / zsh | — | 是 | 否 |

使用 Provider 的 Agent 仍需要有效登录；其他被发现的 CLI 必须能在 Farming Host 上正常运行。

## 远程使用

在开发机上运行 Farming，在电脑或手机上打开它输出的带鉴权链接。关掉浏览器，Agent 仍会继续工作。换到手机上打开同一个 Agent，就能接着聊。

[![在电脑上让蜜蜂去采蜜，换到手机上让它绕着花飞](./docs/products/code/assets/20-code-desktop-mobile-sync-zh.webp)](https://zhuwenzhuang.github.io/farming/cn/#interactive-demo)

远程访问和安全设置见[手机与远程使用](https://zhuwenzhuang.github.io/farming/cn/code/mobile-and-remote)与[运行与维护](./docs/operations/README.zh_cn.md)。

## Farming CRT

Farming CRT 是可选的键盘优先复古控制室，用来扫视多个 Agent、打开它们的 Chat 或 Terminal、搜索 History，以及查看用量遥测。

[![Farming CRT 多 Agent 仪表盘](./docs/products/crt/assets/01-crt-dashboard.webp)](./docs/products/crt/assets/01-crt-dashboard.png)

Code 与 CRT 使用相同的后端 Agent 和 Session，切换界面不会创建第二个 Agent。Farming Code 仍是默认界面，也是受支持的手机界面。控制方式和完整流程见 [Farming CRT 指南](https://zhuwenzhuang.github.io/farming/cn/crt/overview)。

## 安装与更新

通过上面的命令安装，在 **Settings → Updates** 中更新。安装和更新均使用 npm registry。

[![Farming npm 更新设置](./docs/products/code/assets/14-code-settings.webp)](./docs/products/code/assets/14-code-settings.png)

独立 CLI 和目录 Bundle 仍可从 [GitHub Releases](https://github.com/zhuwenzhuang/farming/releases) 手动下载安装。应用内更新不会读取 GitHub Releases，只对 npm 安装开放。

## 安全

Farming 会控制开发机上的真实终端和文件。请只运行在可信主机和可信网络中，不要在没有 VPN、SSH Tunnel、HTTPS Reverse Proxy 或等价访问控制时直接暴露到公网。

部署与报告说明见 [SECURITY.zh_cn.md](./SECURITY.zh_cn.md)。

## 隐私与遥测

我们非常重视用户隐私。官方发行版默认开启可选的纯匿名使用体验统计（仅收集版本、系统、运行方式与功能采用计数，托管于欧盟区，服务端丢弃客户端 IP 且不建立个人档案）。Farming 绝不收集代码、提示词、终端输出、文件路径、仓库名或个人身份信息，源码构建默认不发送任何数据。可随时在 **设置 → 隐私** 关闭，或设置 `FARMING_TELEMETRY_DISABLED=1` / `DO_NOT_TRACK=1`。完整字段清单见 [隐私与遥测](https://zhuwenzhuang.github.io/farming/cn/help/privacy)。

## 文档

- [在线中文文档](https://zhuwenzhuang.github.io/farming/cn/)（[快速开始](https://zhuwenzhuang.github.io/farming/cn/get-started/quickstart) · [看板与自动化产线](https://zhuwenzhuang.github.io/farming/cn/code/kanban)）
- [仓库架构与开发文档](./docs/README.zh_cn.md)
- [版本历史](https://github.com/zhuwenzhuang/farming/releases)
- [参与贡献](./CONTRIBUTING.zh_cn.md)

## License

Farming 使用 [MIT License](./LICENSE)。第三方组件声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
