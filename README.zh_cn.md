<p align="center">
  <a href="https://zhuwenzhuang.github.io/farming/farming-icon.png"><img src="https://zhuwenzhuang.github.io/farming/farming-icon.webp" alt="Farming Code" width="112" height="112"></a>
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
  <a href="./LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"></a>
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

[![Farming Code 工作台](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/01-code-workspace.webp)](./docs/products/code/assets/01-code-workspace.png)

Farming Code 与代码仓库和 Coding CLI 运行在同一台开发机上。Agent 进程、终端和项目文件都留在这台机器上；电脑或手机浏览器连接并操作这些真实 Session。

[![启动 Agent](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/02-start-agent-picker.webp)](./docs/products/code/assets/02-start-agent-picker.png)

## Farming Code

Farming Code 是默认的桌面与手机界面。它按项目组织工作，把实时 Agent、看板自动化产线、可恢复的 History、文件、浏览器和 Review 放在同一个浏览器工作区里。详见 [Farming Code 概览](https://zhuwenzhuang.github.io/farming/cn/code/overview)。

### Agent、Chat 与 Terminal

启动或恢复 Codex、Claude Code、Pi、OpenCode、Qoder、Qwen Code、Antigravity、DeepSeek Harness、GitHub Copilot 以及其他检测到的 Coding Agent。使用结构化 Chat 阅读结果和检查过程，或切换到 Terminal 在同一个后端 Session 上直接操作交互式 CLI。

[![Farming Code 结构化 Agent 过程](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/11-code-agent-process.webp)](./docs/products/code/assets/11-code-agent-process.png)

[![Farming Code 交互式 Terminal 会话](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/12-code-terminal-session.webp)](./docs/products/code/assets/12-code-terminal-session.png)

### 看板与自动化产线

通过**待办**、**进行中**、**待评审**、**已结束**四列以及设计、实现、验证、评审阶段串联多 Agent 协作。在 Issue 卡片上显式置顶人工约束、沉淀四栏文档与完整实测证据，并通过**过程回放**与 **Harness 工作台**（轨迹归档 → 提炼提案 → 沙箱 A/B 验证 → 晋升规范）持续改进团队规范。浏览器看板与 `farming kanban` CLI 共用同一套已鉴权后端。详见[看板与自动化产线](https://zhuwenzhuang.github.io/farming/cn/code/kanban)。

[![Farming 看板 Issue 追溯、置顶人工约束、四栏文档与 Harness 演进](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/23-code-kanban-pipeline-zh.webp)](https://zhuwenzhuang.github.io/farming/cn/code/kanban#workflow-demo)

### Agent Homes

为同一个 Coding Agent 配置多个隔离的 Home，干净地分离工作与个人账号、Provider 配置文件以及默认启动模式（`Chat` 或 `Terminal`）。详见 [Agent Homes](https://zhuwenzhuang.github.io/farming/cn/plugins/agent-homes)。

[![Farming Code Agent Homes](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/19-code-agent-homes.webp)](./docs/products/code/assets/19-code-agent-homes.png)

### Files 与带 Note 的增量 Review

浏览、搜索并配合 [Language Server](https://zhuwenzhuang.github.io/farming/cn/code/language-server) 导航轻量编辑 Project Files，不需要离开当前任务。
需要人工把关复杂改动时，使用[带 Note 的增量 Review](https://zhuwenzhuang.github.io/farming/cn/code/review)：Agent 在不污染 Git 源码的前提下把只读导读注释（`before` / `eol`）挂载到精确代码行，人在不可变 Patchset（`最终改动` vs `上次评审后的修复`）上配合行内评论完成最终核验。详见 [Files](https://zhuwenzhuang.github.io/farming/cn/code/files) 与[增量 Review 与 Notes](https://zhuwenzhuang.github.io/farming/cn/code/review)。

[![Farming 带行内导读 Notes 的增量 Review 与 Patchset 对比](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/24-code-review-with-notes-zh.webp)](https://zhuwenzhuang.github.io/farming/cn/code/review#workflow-demo)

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
| DeepSeek Harness | 是 | 否 | 是 |
| GitHub Copilot | 是 | 是 | 是 |
| bash / zsh | — | 是 | 否 |

使用 Provider 的 Agent 仍需要有效登录；其他被发现的 CLI 必须能在 Farming Host 上正常运行。

## 远程使用

在开发机上运行 Farming，在电脑或手机上打开它输出的带鉴权链接。关掉浏览器，Agent 仍会继续工作。换到手机上打开同一个 Agent，就能接着聊。

[![在电脑上让蜜蜂去采蜜，换到手机上让它绕着花飞](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/20-code-desktop-mobile-sync-zh.webp)](https://zhuwenzhuang.github.io/farming/cn/#interactive-demo)

远程访问和安全设置见[手机与远程使用](https://zhuwenzhuang.github.io/farming/cn/code/mobile-and-remote)与[运行与维护](./docs/operations/README.zh_cn.md)。

## Farming CRT

Farming CRT 是可选的键盘优先复古控制室：从 `Main Agent [0]` 下达一次指令并拉起多个并行子 Agent，同屏实时监工各路终端输出，并可随时进入任意会话在原生终端（`TTY`）与结构化对话（`MSG`）之间无感切换。

[![Farming CRT 多 Agent 并行控制室动图：Main Agent 一键拉起 6 个 Codex、Claude Code 与 OpenCode 终端并行排错，并进入单会话在 TTY 与结构化 Chat 间切换](https://zhuwenzhuang.github.io/farming/docs/products/crt/assets/01-crt-walkthrough-zh.webp)](https://zhuwenzhuang.github.io/farming/cn/crt/overview#crt-demo)

Code 与 CRT 使用相同的后端 Agent 和 Session，切换界面不会创建第二个 Agent。Farming Code 仍是默认界面，也是受支持的手机界面。点击上方动图或前往官网体验 [Farming CRT 交互演示](https://zhuwenzhuang.github.io/farming/cn/crt/overview#crt-demo)。

## 安装与更新

通过上面的命令安装，在 **Settings → Updates** 中更新。安装和更新均使用 npm registry。

[![Farming npm 更新设置](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/14-code-settings.webp)](./docs/products/code/assets/14-code-settings.png)

独立 CLI 和目录 Bundle 仍可从 [GitHub Releases](https://github.com/zhuwenzhuang/farming/releases) 手动下载安装。应用内更新不会读取 GitHub Releases，只对 npm 安装开放。

## 安全

Farming 会控制开发机上的真实终端和文件。请只运行在可信主机和可信网络中，不要在没有 VPN、SSH Tunnel、HTTPS Reverse Proxy 或等价访问控制时直接暴露到公网。

部署与报告说明见 [SECURITY.zh_cn.md](./SECURITY.zh_cn.md)。

## 文档

- [在线中文文档](https://zhuwenzhuang.github.io/farming/cn/)（[快速开始](https://zhuwenzhuang.github.io/farming/cn/get-started/quickstart) · [看板与 Harness](https://zhuwenzhuang.github.io/farming/cn/code/kanban) · [增量 Review 与 Notes](https://zhuwenzhuang.github.io/farming/cn/code/review)）
- [仓库架构与开发文档](./docs/README.zh_cn.md)
- [版本历史](https://github.com/zhuwenzhuang/farming/releases)
- [参与贡献](./CONTRIBUTING.zh_cn.md)

## License

Farming 采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](./LICENSE)。该协议允许商用，但不向 Anthropic 及第 2 条列出的其他主体授予许可。独立用户仍可为自身目的使用 Claude Code 等工具，具体条件见第 2(c) 条。

早期 MIT 许可的贡献和第三方组件的许可声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
