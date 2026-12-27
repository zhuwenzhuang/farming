---
layout: home
title: Farming Code — Self-hosted Web UI for AI Coding Agents
titleTemplate: false
description: Run Codex, Claude Code, Antigravity, and OpenCode in your browser. Manage parallel AI coding agents with Kanban workflows, Review with Notes, mobile access, and a retro CRT interface.

hero:
  name: Farming Code
  text: A browser workspace for your agent farm.
  tagline: Runs on your machine. Use coding agents directly, and connect them into an automated pipeline.
  image:
    src: /farming-hero.webp
    alt: Farming Code
  actions:
    - theme: brand
      text: Quick start
      link: /en/get-started/quickstart
    - theme: alt
      text: GitHub ↗
      link: https://github.com/zhuwenzhuang/farming
---

<InteractiveShowcase />

## What Farming includes

<div class="docs-card-grid">
  <a class="docs-card" href="./code/overview">
    <strong>Farming Code</strong>
    <span>Everyday workspace for Codex, Claude Code, and other agents — switch between structured Chat and native Terminal.</span>
    <ProviderIcons />
  </a>
  <a class="docs-card" href="./code/kanban">
    <strong>Kanban &amp; automated pipeline</strong>
    <span>Track multi-agent tasks across design, implementation, verification, and review, with replay and Harness evolution.</span>
  </a>
  <a class="docs-card" href="./code/mobile-and-remote">
    <strong>Desktop and mobile remote access</strong>
    <span>Run Farming on a Mac or Linux host and continue the same live sessions from desktop or phone.</span>
  </a>
  <a class="docs-card" href="./code/review">
    <strong>Incremental Review with Notes</strong>
    <span>Audit immutable Patchset diffs with inline read-only AI walkthrough notes, range comments, and fixes-since-review deltas.</span>
  </a>
  <a class="docs-card" href="./plugins/overview">
    <strong>Plugins and Agent Homes</strong>
    <span>Isolate multiple accounts and configs per agent, and enable Browser or Computer Use when needed.</span>
    <IntegrationIcons />
  </a>
  <a class="docs-card" href="./crt/overview">
    <strong>Farming CRT &amp; Pet</strong>
    <span>A keyboard-first retro interface over the same backend sessions, plus gentle break reminders.</span>
  </a>
</div>

<WorkflowShowcase />

<CrtShowcase />

## Plugins and experimental features

- [Plugin overview](./plugins/overview): manage built-in Farming capabilities, Agent Homes, and Agent extensions.
- [Agent Homes](./plugins/agent-homes): configure multiple Homes for one coding Agent and switch accounts or configurations cleanly.
- [Farming Browser](./browser/overview): enable it when an Agent needs to operate a web page.
- [Language Server](./code/language-server): add definitions, references, call hierarchy, and diagnostics to Files.
- [Computer Use (experimental)](./experimental/computer-use): let an Agent operate an isolated graphical desktop.
- [Farming Desktop (experimental)](./experimental/desktop): connect to and switch among several Farming backends.

Experimental features may still change. Start with recoverable, non-critical tasks.

## More resources

- [GitHub repository](https://github.com/zhuwenzhuang/farming)
- [Releases and updates](https://github.com/zhuwenzhuang/farming/releases)
- [Report an issue](https://github.com/zhuwenzhuang/farming/issues)
