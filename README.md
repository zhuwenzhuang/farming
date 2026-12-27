<p align="center">
  <a href="https://zhuwenzhuang.github.io/farming/farming-icon.png"><img src="https://zhuwenzhuang.github.io/farming/farming-icon.webp" alt="Farming Code" width="112" height="112"></a>
</p>

<h1 align="center">Farming Code</h1>

<p align="center">
  A browser workspace for your agent farm. Runs on your machine — use Codex, Claude Code, Pi, OpenCode, and other coding agents directly, and connect them into a Kanban-driven automated pipeline.
</p>

<p align="center">
  <a href="https://zhuwenzhuang.github.io/farming/en/">Documentation</a> ·
  <a href="./README.zh_cn.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/zhuwenzhuang/farming/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/zhuwenzhuang/farming/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/zhuwenzhuang/farming/releases"><img alt="Release" src="https://img.shields.io/github/v/release/zhuwenzhuang/farming?label=release"></a>
  <a href="https://www.npmjs.com/package/farming-code"><img alt="npm" src="https://img.shields.io/npm/v/farming-code?label=npm"></a>
  <a href="./LICENSE"><img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"></a>
  <img alt="macOS and Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-555">
</p>

## Quick Start

**npm installation** — Node.js 22.13+ (including 23.x), with npm's bin directory in PATH.

```bash
npm install -g farming-code
farming daemon
```

**Directory installation** — installs into a directory you choose, with its own Node.js and compatibility for supported older Linux hosts.

```bash
curl -fLO https://zhuwenzhuang.github.io/farming/farming_install.sh
bash farming_install.sh --dir ~/farming
cd ~/farming
./farming daemon
```

macOS / Linux. Choose one method, then open the printed URL and choose **New Agent**.
See [installation requirements](https://zhuwenzhuang.github.io/farming/en/get-started/installation).

[![Farming Code workbench](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/01-code-workspace.webp)](./docs/products/code/assets/01-code-workspace.png)

Farming Code runs on the same development machine as your repositories and coding CLIs. Agent processes, terminals, and project files stay on that machine; a desktop or phone browser connects to those real sessions.

[![Start an Agent](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/02-start-agent-picker.webp)](./docs/products/code/assets/02-start-agent-picker.png)

## Farming Code

Farming Code is the default desktop and mobile interface. It groups work by project and keeps live Agents, Kanban pipelines, resumable history, files, browsers, and review in the same browser workspace. See [Farming Code overview](https://zhuwenzhuang.github.io/farming/en/code/overview).

### Agents, Chat, and Terminal

Start or resume Codex, Claude Code, Pi, OpenCode, Qoder, Qwen Code, Antigravity, DeepSeek Harness, GitHub Copilot, and other detected
coding Agents. Use structured Chat to read results and inspect the process, or
switch to Terminal to work directly with the interactive CLI over the same backend session.

[![Farming Code structured Agent process](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/11-code-agent-process.webp)](./docs/products/code/assets/11-code-agent-process.png)

[![Farming Code interactive Terminal session](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/12-code-terminal-session.webp)](./docs/products/code/assets/12-code-terminal-session.png)

### Kanban and Automated Pipeline

Organize multi-agent work across **Backlog**, **Doing**, **Review**, and **Done** with ordered design, implementation, verification, and review stages. Pin human constraints directly on Issue cards, trace versioned docs and benchmark evidence, replay multi-agent timelines, and evolve shared **Harness** rules through sandbox A/B evaluation. Browser controls and the `farming kanban` CLI share one authenticated backend. See [Kanban and automated pipeline](https://zhuwenzhuang.github.io/farming/en/code/kanban).

[![Farming Kanban Issue trace, pinned human constraints, versioned docs, and Harness evolution](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/23-code-kanban-pipeline.webp)](https://zhuwenzhuang.github.io/farming/en/code/kanban#workflow-demo)

### Agent Homes

Configure multiple isolated Homes for the same coding Agent to separate work and personal accounts, provider configurations, and default launch modes (`Chat` or `Terminal`). See [Agent Homes](https://zhuwenzhuang.github.io/farming/en/plugins/agent-homes).

[![Farming Code Agent Homes](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/19-code-agent-homes.webp)](./docs/products/code/assets/19-code-agent-homes.png)

### Files and Incremental Review with Notes

Browse, search, and lightly edit Project Files with [Language Server](https://zhuwenzhuang.github.io/farming/en/code/language-server) navigation without leaving the current task.
When changes need careful human sign-off, open [Incremental Review with Notes](https://zhuwenzhuang.github.io/farming/en/code/review): Agents attach read-only `before` / `eol` walkthrough notes directly to code lines without dirtying Git, and humans audit immutable patchsets (`Final change` vs `Fixes since review`) with inline comments. See [Files](https://zhuwenzhuang.github.io/farming/en/code/files) and [Review with Notes](https://zhuwenzhuang.github.io/farming/en/code/review).

[![Farming Incremental Review with inline Agent walkthrough Notes and Patchset delta](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/24-code-review-with-notes.webp)](https://zhuwenzhuang.github.io/farming/en/code/review#workflow-demo)

### Plugins, Browser, and Computer Resources

Enable optional capabilities per workspace: let people and Agents share a project browser with [Farming Browser](https://zhuwenzhuang.github.io/farming/en/browser/overview), or run isolated graphical desktops with [Computer Use](https://zhuwenzhuang.github.io/farming/en/experimental/computer-use). See [Plugins](https://zhuwenzhuang.github.io/farming/en/plugins/overview).

## Supported Agents

| Agent | Structured Chat | Terminal | History / resume |
| --- | --- | --- | --- |
| Codex | Yes | Yes | Yes |
| Claude Code | Yes | Yes | Yes |
| Pi | Yes | Yes | Yes |
| OpenCode | Yes | Yes | Yes |
| Qoder | Yes | Yes | Yes |
| Qwen Code | Yes | Yes | Yes |
| Antigravity | Yes | Yes | Yes |
| DeepSeek Harness | Yes | No | Yes |
| GitHub Copilot | Yes | Yes | Yes |
| bash / zsh | — | Yes | No |

Provider-backed Agents still require a valid provider login. Other detected CLIs
must be able to run on the Farming host.

## Remote Use

Run Farming on your development machine and open its authenticated URL on your computer or phone. Your Agent keeps working when you close the browser. Open the same Agent on your phone to pick up where you left off.

[![Ask the bee to visit the daisy from the desktop, then change its flight path from the phone](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/20-code-desktop-mobile-sync.webp)](https://zhuwenzhuang.github.io/farming/en/#interactive-demo)

See [Mobile and remote use](https://zhuwenzhuang.github.io/farming/en/code/mobile-and-remote) and [Operations](./docs/operations/README.md) for remote access and security settings.

## Farming CRT

Farming CRT is an optional keyboard-first, retro control-room interface for orchestrating parallel Agents from `Main Agent [0]`, watching live multi-terminal output side by side, and switching any session between native Terminal (`TTY`) and structured Chat (`MSG`).

[![Farming CRT live multi-agent walkthrough — Main Agent dispatches 6 parallel Codex, Claude Code, and OpenCode terminals, then zooms into PTY and structured Chat](https://zhuwenzhuang.github.io/farming/docs/products/crt/assets/01-crt-walkthrough.webp)](https://zhuwenzhuang.github.io/farming/en/crt/overview#crt-demo)

Code and CRT use the same backend Agents and sessions. Switching interfaces does not create a second Agent. Farming Code remains the default interface and the supported phone interface. Try the [interactive Farming CRT walkthrough](https://zhuwenzhuang.github.io/farming/en/crt/overview#crt-demo) on the docs site.

## Installation And Updates

Install with the command above and update from **Settings → Updates**.
Both installation and updates use the npm registry.

[![Farming npm update settings](https://zhuwenzhuang.github.io/farming/docs/products/code/assets/14-code-settings.webp)](./docs/products/code/assets/14-code-settings.png)

Standalone CLI and directory bundles remain available from [GitHub Releases](https://github.com/zhuwenzhuang/farming/releases) for manual installation. The in-app updater never reads GitHub Releases; it is available only to npm installations.

## Security

Farming controls real terminals and files on the development machine. Run it on a trusted host and network. Do not expose it directly to the public internet without a VPN, SSH tunnel, HTTPS reverse proxy, or equivalent access control.

See [SECURITY.md](./SECURITY.md) for deployment and reporting guidance.

## Documentation

- [English user documentation](https://zhuwenzhuang.github.io/farming/en/) ([Quick start](https://zhuwenzhuang.github.io/farming/en/get-started/quickstart) · [Kanban & Harness](https://zhuwenzhuang.github.io/farming/en/code/kanban) · [Review with Notes](https://zhuwenzhuang.github.io/farming/en/code/review))
- [Repository architecture and development documentation](./docs/README.md)
- [Release history](https://github.com/zhuwenzhuang/farming/releases)
- [Contributing](./CONTRIBUTING.md)

## License

Farming uses the [MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE). It permits commercial use and excludes Anthropic and the other parties defined in Section 2. Independent users may still use tools such as Claude Code for their own purposes under Section 2(c).

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for earlier MIT-licensed contributions and third-party notices.
