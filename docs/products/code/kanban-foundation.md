# Farming Code Kanban Foundation

> Chinese version: [kanban-foundation.zh_cn.md](./kanban-foundation.zh_cn.md)

Kanban is Farming Code's task-oriented supervision view alongside Projects,
Files, and Review. While Projects organize live Agent sessions by repository,
Kanban tracks multi-Agent work across discovery, design, implementation,
verification, and Review—preserving one authoritative card lifecycle even as
multiple Agents hand off work over time.

This document owns Farming Kanban's product boundaries, interaction model,
multi-stage Harness contract, and embeddable surface boundary. Shared visual
families follow the [UI Design Protocol](../../development/ui-design-protocol.md),
color roles follow [Appearance Themes](./appearance-themes.md), and code review
reuses the [Review Foundation](./review-foundation.md).

### Available in Farming Code

Open **Kanban** in the Farming Code sidebar. The default source is the current
Farming instance's authenticated `/api/kanban` API. A previously selected
same-origin legacy source remains available through the source selector.
Legacy cards stay with their existing writer until their workflow is migrated.

The browser, `farming kanban board` and `farming kanban show <id>` use the
same API. Create an item with `farming kanban create <id> --title <text>`.
On a native board, `--file <item.json>` can supply ordered stages and substeps.
A project can also use the bound Harness described in section 5. An agent can
claim, release, advance a stage or substep, append a work record, comment,
publish a document, and move, close or reopen a card. Use `--agent-id` outside
an agent session. Use `farming kanban ready` to inspect available cards and
`farming kanban claim --next` to select and claim the first available card in
one write. Pass `--if-version` to match a previously observed version.
A stale write returns 409 and requires reconciliation. Writes are
serialized and atomically persisted per Config instance. The backend derives
current stage, completed and exempt substeps, gaps, turn and token totals,
and the initially expanded stage from the ordered workflow facts.

The Agents directory shows current and former participants from persisted card claims. Open a profile to see its cards and contributions. Use `farming kanban agents` to list profiles, `--after <cursor>` to read the next page, or `farming kanban agents <id>` for a profile.

The browser and `farming kanban replay` read the same history. Native replay retains the last 512 accepted card mutations atomically with the board and folds earlier frames into its baseline. A board snapshot alone has no playable events. Open a card during native playback to inspect its recorded state. Closing the inspection returns to the same position. The current card is available separately.

Use `farming kanban import-replay --file recording.json` to attach a fixed historical window to a Config. A recording supplies its time bounds, ordered workflow, initial cards and chronological events with stable identities. Agents, resource leases and reported effort are optional. Identical imports are idempotent. A different recording conflicts with the existing import. Local mutations retain their own history. The reader can switch sources when both have events.

Embedded and native readers share the playback clock, density waveform, stage transitions and historical actor and resource projection. The replay console keeps interval, speed, playback mode and activity controls alongside the board. The event strip locates the affected card. Activity filtering folds idle cards, and inspection can return paused or continue playback. Imported windows offer presets only within their recorded time span. Hosts supply workflow labels, domain evidence, resource identities and business interpretation.

Native card details and embedded boards share the document editor, activity filters and stage usage ledger. Saving a native document in the browser checks the observed card version and writer claim, records the human edit as `user`, and returns the new version to both the browser and CLI.

Native and embedded hosts must provide equivalent generic collaboration capabilities: exclusive claims and handoff, versioned card edits, immutable evidence records, revisioned documents and summaries, dependencies and artifact links, participant contributions, guides, and replay. Different UI or CLI layouts do not justify missing operations. Domain-specific workload evidence, resource leases, and external review validators remain host-owned.

Reopening clears the closed outcome and archive state so the card can be claimed again. Rejected or stale writes leave card, history and replay unchanged. Record idempotency is scoped to the Agent: replaying the same key and payload returns the original receipt, while different content conflicts. Corrections reference earlier immutable records; summaries bind both the observed card revision and the latest covered record.

Resolving work requires Review and completed required stages and substeps,
whether closing explicitly or moving to Done. Direct reopening into Doing or
Review also checks unresolved dependencies; reopening into Review requires
completed verification. An independent reviewer can append attributed review
evidence without becoming the writer. Workflow and document writes require an
author claim; supervised human edits remain explicit `user` actions with the
same revision guard. Going idle or losing a runtime does not silently transfer
or release a claim. Live presence and session coordinates come from fresh
runtime state when available; otherwise the UI labels reported presence.

Native controls expose card properties, stage/substep updates, comments and
constraints, artifact and dependency links, and retained evidence and revisions.
Reader filters and scroll survive navigation. Live reads have a bounded deadline
and visible errors; refresh pauses during editing and active card inspection.
A stale write preserves the draft for reconciliation. Agent links open the full
session with separate return-to-board and bound-card actions. Personal mute has
its own authenticated-reader revision and remains available to read-only guests;
it cannot alter shared cards, claims, ready work, history or replay.

Artifact checks and warnings retain host-provided provenance. Native links start
unverified; adding a URL never implies that Farming verified an external service.

`farming kanban prime` and `farming kanban guide` expose the same Harness as the native guide viewer. A Config may supply `kanban/harness/common/` and `kanban/harness/profiles/<owner>/` Markdown chapters; otherwise Farming supplies generic design, implementation and verification guides. Profile chapters compose with the corresponding shared contract. References are bounded Markdown reads beneath `profiles/<owner>/references/`, never arbitrary filesystem reads or symlink targets. Temporary guide edits and resets check the observed revision and source digest, preserve monotonic edit revisions, and do not alter source files. Source changes invalidate overlays based on the previous digest; durable changes belong in the source Harness.

The bee opens four lanes. The board fits its available panel width, arranging
the lanes in four, two, or one column as space narrows. In one column, empty
lanes show only the heading and zero count. Doing preserves source order with
optional grouping by stage. Done groups cards by outcome. Priority, stage
progress and participating bees reflect source data.
The overview and card detail share one ordered stage model. Each stage can
declare its own substeps, sequence or parallel joins, owners, notes and
budget. The connector leaving the current stage displays its reported
percentage. Select a stage to inspect its substeps without leaving the card.
Expanding a stage changes only the reader's view. Completion, gaps, revisits
and budget overruns come from the source and survive navigation.
Search matches IDs, titles, assignees, participants, flags, tags and summaries.
The header view selector can show active, blocked, archived or muted work.
A text search with no matching cards shows one
board-wide message. Long IDs use a single ellipsized line on live and replay cards, with the
full ID available in their accessible names. Board surfaces and text follow the host appearance. Bee colors identify Agents, a small activity dot marks work in progress, and resting and role labels use secondary text. Compact stage and substep labels use familiar English short forms such as Spec and Impl. Source-provided short labels take precedence. Detail views retain full names. Narrow cards preserve the bees,
Agent names, meaningful focus and stage progress. The generic Agent activity
subtitle can be hidden when space is limited.
A card opens at `/kanban?id=<id>` with its documents and artifact links.
Closed details show the recorded outcome and reason; duplicate outcomes link to their target card.
The native board can create cards. Cards without an explicit workflow start with design, implementation and verification stages. External read sources expose browsing. Automatic dispatch and host-specific
multi-CR review below remain broader product design, not native release claims.

### Ownership at migration

Farming owns reusable software workflows in both hosts: card identity and
versions, stage and substage transitions, assignments, dependencies, documents,
artifact relationships, event history, review and replay. UI and CLI clients
consume one backend decision and revision. The host supplies domain evidence,
validators, identity mapping and links to its resources. Workload metrics, benchmark scales and resource-lease policy belong to each host.
Farming initializes the PostgreSQL board, documents, contributions and guide tables under a transaction-scoped lock. Hosts extend that schema in the same transaction and keep their own identities, evidence and migrations.
For PostgreSQL-backed boards, Farming selects and locks the claimed card, writes
close/reopen transitions, releases its leases on close, and appends the event in
the same transaction. The host supplies eligibility and review checks. Replay
folds any omitted event prefix into the initial card, agent and lease state.
The shared detail layout presents summary, design, walkthrough and test-report
tabs in a stable order. Published documents display their revision.

The stage rail and bee artwork, six palettes, working/resting motion and
provider badges are shared across hosts. An embedded host consumes Farming's
renderer and presentation styles. On a board card, only stage dots and the
card body are targets: the track between dots is inert, and an Agent chip opens
that Agent instead of the card. Without a host session view, the Agent profile
opens scoped to the card it came from, with its state and heartbeat on that
card and its records filtered to the card or shown in full. Each workflow moves its readers and writer
to Farming together after checking gate decisions, record counts, history
and permissions. The migration does not synchronize two writable boards.

---

## 1. Naming, Entry Point, And Navigation

- **Unified naming**: View ID, routes, components, and HTTP/WebSocket APIs use
  `kanban` consistently (`WorkspaceView` adds `'kanban'`, routes use `/kanban`,
  `/kanban?project=<id>`, `/kanban?id=<cardId>`, `/kanban?id=<cardId>&review=<crId>`,
  and backend routes live under `/api/kanban/*`). Do not split naming between
  `board` and `kanban`.
- **Global primary view**: `Kanban` sits in the top navigation group of the
  Farming Code sidebar immediately before Share and is a primary action on the
  workspace home page in desktop and compact layouts. It is a
  global view rather than a repeated child node under each Project. Its static
  bee icon uses the toolbar color and a full 16px drawing area so its wings and stripes stay legible.
- **Restrained attention badge**: The sidebar `Kanban` entry displays only the
  count of items explicitly waiting on human review or human decision/unblock.
  Backlog items and autonomous in-progress work never increment the badge.
- **Coexistence with the persistent sidebar**:
  - Opening `Kanban` switches the main workspace to Kanban while keeping the
    sidebar mounted.
  - Project filtering happens inside the Kanban header (`All Projects` or a
    selected Project, persisted across reloads).
  - Hovering a Kanban card highlights its live Agents in the sidebar, and vice
    versa. While the user is reading or stepping through cards with the
    keyboard, live state updates surface a non-disruptive refresh cue instead of
    reordering rows under the pointer.
- **Full Agent interface on handoff**:
  - Clicking any live or historical Agent/Bee associated with a card switches
    directly to that Agent's **full Chat/Terminal interface** (never a cramped
    split-pane sidebar) so long output and terminal debugging keep full width.
  - Any Agent bound to a card shows a compact header anchor on the Agent view
    separating **return to origin** (`← Back to Kanban` / previous queue with
    preserved filter, tab, and scroll position) from **bound card link**
    (`Card <ID> · <Stage>`).
  - Sidebar Agent rows display a restrained secondary tag with their bound card
    ID so users can distinguish parallel sessions in the same repository.
  - Narrow card layouts constrain their content tracks and wrap action and
    activity controls within the card; stage content must not widen the page.

---

## 2. Kanban Overview, Live Bees, And Replay

### 2.1 Overview Columns And Attention Filters
- **Four-column workflow**: `Backlog` → `Doing` → `Review` → `Done` (collapsed
  or de-emphasized by default).
- **Header controls**: Project filter, quick attention filter (`All Columns`,
  `Needs Attention`, `Active Agents`), search/tag filter, `+ New Card`, and
  auxiliary mode triggers (`Replay`, `Harness`).
- **Card density**: Every card conforms to Farming's shared row/surface
  contract (no left-edge selection rail; hover and selected share one surface;
  unified outer radius; Light, Dark, and Paper parity) and shows at most four
  high-signal bands:
  1. Card ID, title, and concise outcome/target metric capsule (distinguishing
     claimed target vs verified evidence level);
  2. Compact stage-progression dots (neutral during normal progress; semantic
     highlight only on budget overrun, gate wait, or block);
  3. Live Agent **Bee** presence (`agent-bee`): online/working/waiting state,
     model label, and direct click-through to the full Agent interface;
  4. Explicit human-attention signals (pending review count, failed artifact
     verification, or active blocking gate).

### 2.2 Live Bee Interactions
- Bees visualize real-time multi-Agent execution on cards and across the
  workspace without replacing authoritative backend state.
- Hovering a Bee summarizes role, model, current stage, and heartbeat/activity;
  clicking opens that Agent's full session.
- Unbound active Agents that are running without a card can be surfaced cleanly
  and bound/promoted into a Kanban card in one action.

### 2.3 Replay Mode
- **Replay** is an optional full-canvas mode entered from the Kanban header
  (never intruding on routine triage).
- It replays multi-Agent progression across pipeline stations along a real-time
  axis, supporting time-window controls, milestone filtering, flow arcs, and
  copyable weekly/period summaries.

---

## 3. Card Detail And Unified Markdown Surface

### 3.1 Layout And Reading Flow
- Two-column layout: **primary content column** + **collapsible right-side
  metadata and artifacts rail** (collapses to single column on compact
  viewports).
- Top summary band shows breadcrumb + keyboard item stepping (`J` / `K`, leaving
  `↑` / `↓` for scrolling), title, verified metric capsule, one-line status
  summary, inconsistency/gate alert banner (only when active), and primary
  actions (dispatch Agent, open Review workspace, toggle domain extension
  viewers).
- Structured content tabs preserve familiar separation (`Summary` / `Design` /
  `Walkthrough` / `Verification`) while adding a lightweight **since-last-view
  Delta cue** so repeat visits do not require rereading unchanged prose.
- Right-side rail owns structured properties, stage budget breakdown, full
  **Agent participation lineage** (current and historical Agents by role, each
  opening its full session/transcript), verified **Artifacts** list (each with
  verification status badge and timestamp), and card dependencies
  (`subtask_of`, `blocked_by`, `discovered_from`, `related`).

### 3.2 Shared `MarkdownSurface`
- All Kanban documents, constraints, timeline comments, Harness guides, and
  Review comments render through **one shared Farming component**
  (`src/components/markdown/MarkdownSurface.tsx` backed by `src/styles/markdown.css`),
  shared with Farming's File Editor preview and Transcript rendering.
- Hard visual contracts:
  - **Wide tables never overflow the main card or collide with sidebars**:
    every `<table>` renders inside a horizontal scroll container with
    `overflow-wrap: normal; word-break: normal` inside cells, `tabular-nums`
    for numeric alignment, and preserved header legibility.
  - Full parity for GFM, CJK emphasis (`remark-chinese-strong`), literal shell
    dollars (`remark-literal-shell-dollars`), KaTeX math compatibility, syntax
    highlighting with copy header, Mermaid pan/zoom, and Light/Dark/Paper
    tokens.
  - Repository file paths (including `:line` ranges) open directly in Farming's
    File Editor at the referenced line, with one-click copy support.

### 3.3 Inline Evidence-Quoted Feedback To Agents
- Full Agent sessions serve deep debugging; routine edits should not force a
  context switch.
- Selecting a passage, table row, or diff line exposes an inline **Quote &
  Request Edit** action that captures the exact excerpt and document/patchset
  version, lets the user pick an explicit target Agent role (independent
  reviewer Agents are locked by default to avoid contaminating blind review),
  records delivery state (`queued` / `delivered` / `read`), and optionally opens
  the full Agent interface carrying that reference.
- Timeline feedback (`review_feedback`, `human_constraint`, `comment`) remains
  available at the card level and can push updated constraints to active Agents
  with explicit acknowledgement tracking.

---

## 4. Multi-CR Continuous Review Integration

A single card frequently spans multiple repositories or change requests (for
example, an engine implementation change paired with golden test-data changes or
companion tooling updates).

- **Unified full-width Review workspace**: Entering Review from a Kanban card,
  the header CR summary pill, or global `/review` opens **one full-width
  `ReviewSurface` workspace** rather than nesting a cramped diff inside a card
  tab behind a secondary "expand fullscreen" toggle.
- **Multi-CR switcher & unified tree**:
  - Cards with multiple linked CRs present a persistent top/tree CR switcher
    ordered with primary implementation repositories first and companion/data
    repositories next.
  - Each CR item shows repository + CR ID, role tag, human review progress
    (`Unreviewed`, `Delta +N files`, `Reviewed PSx`, `Merged`), CI state, and
    unresolved comment count.
  - Switching between CRs preserves each CR's independent patchset comparison
    range, expanded files, scroll position, and unsent comment drafts.
  - Keyboard stepping (`n` / `p`) advances seamlessly across files and across
    CRs in the same card, with walkthrough notes inlineable next to files.
- **Strict revision-bound approval**:
  - Checking a companion CR never marks the primary CR complete.
  - If a new patchset lands while reviewing, the UI preserves prior reviewed
    state (`Reviewed PS2`) alongside an explicit unreviewed delta (`PS3 +2
    changed files`) and never silently carries human approval onto unreviewed
    revisions.
  - `Mark Read`, `Request Changes`, and `Approve Revision` remain distinct
    actions.

---

## 5. Declarative Multi-Stage Harness

Kanban incorporates a **declarative, project-configurable multi-stage Harness**
so disciplined Agent workflows are native to Farming without hard-coding
domain-specific stage names into core code.

### 5.1 Projects and boards

The Config owns board IDs and Project membership. The board title opens the board switcher and settings. A new board defaults to the Harness Project name. Editing its display name keeps the board ID and URL stable.
Choose **Kanban settings → New board**
or run these commands from a mounted Project with an existing `harness/` directory.

```bash
farming kanban bind studio --project "$PWD" --harness harness
farming kanban boards
farming kanban prime --board studio
```

Repeat `--project` at binding time to share a board. Filter the list with `boards --project <path>`. The first Project holds the Harness.
Its path, Harness directory and profile (`--owner`, default `default`) stay fixed.
Edit the other Projects in settings or repeat `bind` with the full list and
`--if-version` from `boards`. A Project may belong to several boards.

The sidebar opens the current Project's board. Each mounted Project has its
own native board, named after the Project and stored under the Config using
the canonical project path as its identity. No file is added to the checkout.
An explicit Harness binding takes precedence. With several bindings, an Agent
must select one using `--board`. Outside an Agent session select a Project with
`--project <path>`. To share work intentionally, open **Global board** from
the title menu or pass `--global`. Existing global cards, direct links and
unscoped standalone commands retain their original destination. An Agent
whose Project is unavailable must resolve it or make an explicit choice.

Each board has separate issues, replay, reader preferences and guide edits. A link such as
`/kanban?board=studio&id=A` preserves the selection. A same-origin external
Kanban source keeps its own service and data. New links identify the source.
A link to an external board opens only with a matching connection. Unrecognized
sources cannot redirect a card ID to a different board.

### 5.2 Project files

Keep `workflow.yaml`, `prime.md` and one Markdown chapter per Stage in Git.
The example also needs `plan.md`, `film.md`, `motion_review.md`, `motion_delta.md`
and `repair.md`.

```yaml
stages:
  - id: plan
    name: Plan
    substeps: [{id: brief, name: Brief, document: brief}, {parallel: [lighting, timing]}, {id: storyboard, name: Storyboard, required: false}]
  - id: film
    name: Film
    substeps: [preview]
    checks: [{id: decode, report: true}]
    reviews: [picture, motion]
    prompts: {motion: motion_review, repair: repair}
    incremental: {motion: motion_delta}
```

For multiple Issue types on one board, replace the top-level `stages` with
`issue_types`. Each type has its own `stages` in the same format.

```yaml
issue_types:
  - id: asset
    name: Asset
    prefix: ASSET
    stages: [{id: plan, name: Plan}]
  - id: film
    name: Film
    prefix: FILM
    stages: [{id: film, name: Film}]
```

The project sets numbering rules in `prime.md`. Enter an ID such as `ASSET-1`
manually. Farming matches a unique case-sensitive prefix followed by a hyphen
and a nonempty suffix. It rejects unknown or duplicate IDs. The server saves
the type and workflow on creation. Edits to the file affect future Issues.
`prime` lists each type and its Stages. Use `--issue-type asset` with `board`, `list`,
`ready` or `claim --next` to select only that type, including during concurrent
claims. An empty queue leaves the board unchanged.

- The four Columns stay fixed. New Issues snapshot Stage and Substep definitions.
  Chapters are read live. A Stage uses its ID as the chapter name unless it sets
  `guide`. A root chapter takes precedence over `common/`. Farming appends the
  selected `profiles/<owner>/` chapter, falling back to `profiles/default/`.
- `prime` returns the entry chapter and ordered Stage IDs. `claim` and `stage`
  return current guidance. `show <id> --focus <step>` requests a specific prompt.
  `prompts` maps actions or step IDs to chapter names or Markdown files under
  `profiles/<owner>/references/`. A Substep's `reference` supplies its specialist
  guide. Prompts can use `{{item_id}}`, `{{role}}`, `{{head}}`, `{{guide_md}}`,
  `{{previous_head}}` and `{{last_review_md}}`. Farming returns instructions to
  the caller. A claim does not start another Agent.
- Substeps run in order. Finish the required members of each `parallel` group
  before continuing. Author steps with `required: false` may stay pending.
  A step with `document: brief` completes when the author publishes
  `doc <id> --type brief`. A project can name its documents and use the
  step name as the tab label. The built-in `design`, `walkthrough` and
  `test_report` remain available. `na` requires `allow_na: true` and a reason.
  By default, checks follow author steps, then independent reviews run in
  parallel. To choose another order, include every check and review as a
  Substep after the author steps.

### 5.3 Review, rework and recovery

The writer calls `submit <id> --ref <revision>`. Each submission receives a
fresh ID. Different Agent identities claim review slots with
`claim <id> --role reviewer --focus <slot>`. A focused reviewer can only vote
on that slot until they release the claim. Writers cannot approve their own
work. Each `review` and `check` names the slot, `--ref` and observed
`--if-version`. A manual verdict needs `--status pass|reject` and `--reason`.

For `report: true`, the project runs its own validator and writes
`reports/<submission>/<slot>.json` under the Harness. The file must contain
`submission`, `slot`, `ref`, `status` (`pass` or `reject`) and `reason`.
Farming verifies the match and rejects manual verdicts. It trusts the local
producer and does not run repository commands or attest external service state.

Rejection records the reason and resets the current Stage and its approvals.
The project decides when a writer should use `stage` to return to an earlier
Stage. This clears downstream work and reads the target's `redesign` prompt,
when configured. Changing an approved input requires returning to its Stage.
Reviewers get full guidance by default. Add `--incremental` to a focused
`show` or reviewer `claim` only when the project permits it. Farming requires
an incremental prompt and a review of that slot on the last rejected submission.
Completing all required work permits Review, then resolution.

The backend serializes writes and persists the revision and replay frame together.
A rejected write leaves the Issue unchanged. A missing live chapter blocks
progress while stored history and claim release remain available. After a conflict,
lost response or restart, read the Issue before deciding whether to retry.

---

## 6. Embedding Contract (Farming Core + Host Thin Shell)

Embedded boards delegate replay navigation, transport shortcuts, filter dismissal, and historical card presentation to Farming. Hosts supply their workflow, actor and resource data, and domain reports.

Mirroring `ReviewSurface` and `ReviewDataAdapter`, Farming exports Kanban as a
self-contained React surface (`@farming/src/components/kanban/KanbanSurface`)
consumable both inside Farming Code and by external thin shells compiled
directly against `vendor/farming`:

- **`KanbanDataAdapter`**: Abstracts all read/write operations under canonical
  `kanban` semantics (list/get/create/update/move/close cards, docs, records,
  constraints, links, artifact verification, live Bees/Agents, Replay events,
  Harness guides/overlays/references, and Review session resolution).
- **`KanbanExtensions` (declarative slots)**: Keeps domain-specific logic out of
  Farming core while preserving rich workflows:
  - `artifactProviders`: custom icons, badges, URL normalizers, and reachability
    verifiers per artifact kind;
  - `renderCardDetailEvidence(card)`: collapsible domain evidence blocks (with
    in-page fullscreen expand) mounted alongside verification evidence;
  - `markdownPlugins`: optional host remark/rehype plugins (e.g. card-ID
    auto-linking, before/after comparison blocks, Harness reference chips);
  - `agentBridge`: inside Farming, navigates directly to native live Agent
    sessions and dispatches real Agents; in external read/thin-shell hosts,
    falls back cleanly to host-provided Agent links or status views.

---

## 7. Appearance And Optional Theme References

- Kanban renders exclusively through Farming's semantic appearance tokens
  (`tokens.css`, `ui-design.css`, `markdown.css`, `kanban.css`) across `System`,
  `Light`, `Dark`, and `Paper`.
- **Long-term optional visual skin reference**: The pastoral watercolor
  illustration stored at
  [theme-style-watercolor-beekeeper.jpg](./assets/theme-style-watercolor-beekeeper.jpg)
  is retained strictly as a future optional visual-skin inspiration. Its card
  layout and information arrangement are **not** a layout reference for Kanban;
  any future theme skin must remain purely presentational without altering
  information hierarchy, legibility, or interaction semantics.
