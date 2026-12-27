---
layout: home
title: Farming Code — 自部署的多 AI 编程智能体工作台
titleTemplate: false
description: 在浏览器中使用 Codex、Claude Code、Antigravity 和 OpenCode，支持多 Agent 并行开发、看板自动化、增量 Review、手机远程访问和复古 CRT 界面。

hero:
  name: Farming Code
  text: A browser workspace for your agent farm.
  tagline: 运行在你的开发机上。在浏览器中使用 Agent，并组成自动化产线。
  image:
    src: /farming-hero.webp
    alt: Farming Code
  actions:
    - theme: brand
      text: 快速开始
      link: /cn/get-started/quickstart
    - theme: alt
      text: GitHub ↗
      link: https://github.com/zhuwenzhuang/farming
---

<InteractiveShowcase />

## Farming 有什么

<div class="docs-card-grid">
  <a class="docs-card" href="./cn/code/overview">
    <strong>Farming Code</strong>
    <span>日常多 Agent 工作区，支持 Codex、Claude Code 等，在结构化 Chat 与原生 Terminal 间切换。</span>
    <ProviderIcons />
  </a>
  <a class="docs-card" href="./cn/code/kanban">
    <strong>看板与自动化产线</strong>
    <span>用看板串联设计、实现、验证与评审阶段，支持多 Agent 接力、过程回放与 Harness 迭代。</span>
  </a>
  <a class="docs-card" href="./cn/code/mobile-and-remote">
    <strong>桌面与手机远程访问</strong>
    <span>运行在 Mac 或 Linux 开发机上，在电脑和手机浏览器中无缝接续同一实时会话。</span>
  </a>
  <a class="docs-card" href="./cn/code/review">
    <strong>带 Note 的增量 Review</strong>
    <span>在不可变 Patchset 差异中嵌入 Agent 只读导读 Note，支持多轮增量核对与行内评论终审。</span>
  </a>
  <a class="docs-card" href="./cn/plugins/overview">
    <strong>插件与 Agent Homes</strong>
    <span>为同一种 Agent 隔离多套账号与配置，按需启用 Browser 与 Computer Use。</span>
    <IntegrationIcons />
  </a>
  <a class="docs-card" href="./cn/crt/overview">
    <strong>Farming CRT &amp; Pet</strong>
    <span>复用同一后端会话的纯键盘复古工作台，搭配克制的休息提醒陪伴。</span>
  </a>
</div>

<WorkflowShowcase />

<CrtShowcase />

## 插件与实验性功能

- [插件概览](./cn/plugins/overview)：统一管理 Farming 内置能力、Agent Homes 与 Agent 扩展。
- [Agent Homes](./cn/plugins/agent-homes)：为同一种 Coding Agent 配置多套 Home，更方便地切换账号与配置。
- [Farming Browser](./cn/browser/overview)：需要 Agent 操作网页时再启用。
- [Language Server](./cn/code/language-server)：在 Files 中提供代码跳转、引用、调用层次和诊断。
- [Computer Use（实验性）](./cn/experimental/computer-use)：让 Agent 操作隔离的图形桌面。
- [Farming Desktop（实验性）](./cn/experimental/desktop)：在桌面应用中连接并切换多个 Farming 后端。

实验性功能仍可能变化，建议先用于可恢复、非关键的任务。

## 更多资源

- [GitHub 仓库](https://github.com/zhuwenzhuang/farming)
- [版本与更新](https://github.com/zhuwenzhuang/farming/releases)
- [问题反馈](https://github.com/zhuwenzhuang/farming/issues)
