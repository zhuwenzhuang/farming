# Farming Code Extension Model

> Chinese version: [extension-model.zh_cn.md](./extension-model.zh_cn.md)

Status: internal built-in Extension architecture. This is not yet a stable
third-party Extension API.

## Purpose

Farming should add live resources, viewers, and Agent capabilities through one
Extension model instead of embedding each capability directly into Agent,
Files, and sidebar code.

An Extension may contribute:

- a typed Resource with stable identity and lifecycle;
- one or more Viewers and contextual actions;
- a backend runtime or connection adapter;
- Agent-facing tools and capability metadata;
- installation, permission, health, and failure information.

Built-in and future external Extensions should use the same ownership model.
Distribution and trust may differ; integration architecture should not.

## Resource And Viewer Boundary

Farming core owns workspace composition, tabs, sidebar structure, navigation,
authentication, and shared interaction patterns. An Extension owns only its
resource-specific lifecycle, rendering, status meaning, and actions.

All Resource rows compose one core presentation contract for geometry, focus,
hover, active state, action reveal, keyboard behavior, and empty states.
Extension-specific styling is limited to genuinely resource-specific surfaces
such as a Browser or Desktop Viewer.

Viewer access must pass through the same authorized Resource identity. Preview
or streaming paths must not create an independent file, browser, or desktop
authority.
Opening an Agent-owned Resource Viewer reveals that Agent's Resource rows in the
sidebar and expands the selected Resource section so ownership stays visible.
Resources and subagents share the Agent row's single core-owned visibility control;
Extensions render resource content without adding a separate row-level toggle.

File, Browser, and Computer viewers may show their exact owning Agent in a
narrow right-side pane. The pane reuses the Agent's existing Chat or Terminal
and Composer, but does not expose the Chat/Terminal runtime switch; runtime
replacement remains available on the full Agent surface. Opening or closing the
pane changes presentation only and does not create a Session, copy Resource
context, or change Resource lifecycle. The standard return action remains the
way to leave the viewer for the full Agent surface. Project-owned Resources and
files without a live source Agent do not offer this pane, and compact layouts
retain the existing single-surface navigation.
The user's explicit show or hide choice is a browser-local preference reused
when entering another eligible Viewer. An ineligible Viewer suppresses the pane
without clearing that preference.
Across the pane's supported width range, Transcript turns use the available
content width with compact insets instead of retaining the full Agent surface's
centered reading column. The Composer retains its full-surface collapse
interaction. Chat keeps Goal and Plan above the Composer. In both Chat and
Terminal, one toolbar button opens the Browser list on demand.
Expanding or dismissing a preview preserves the PTY dimensions and prompt area.
A Browser already open in the adjacent Viewer is
not repeated as an activity preview. The pane divider supports pointer and
keyboard resizing, and a workspace resize clamps the pane before the adjacent
Viewer falls below its supported minimum width.
Before manual resizing, the pane follows 40% of the available main workspace
width, targeting 480–600 CSS pixels while leaving at least half the workspace
for the Viewer, subject to the existing pane and Viewer minimum widths.
Browser and sidebar resizing recompute that default. Pointer or keyboard resizing
sets a preferred width for the current workspace view; later container resizing
clamps its displayed width and restores the preference when space returns.

Core coordinates Plan, Goal and Browser activity. The browser list
opens on demand, dismisses on Escape or outside press and disappears with
its last visible Resource. Each activity has a compact header,
while at most one activity body is expanded. Selecting another activity folds
the previous body instead of moving both surfaces across the transcript. Only
the expanded Browser preview maintains a live Viewer stream. Snapshots, title
reads and the first Viewer opening refresh the page title for that tab. Folded
previews do not poll pages.
Agent detail previews summarize owned Resource counts by kind with compact icons
so users can estimate Resource usage without expanding each Resource section.

## Ownership And Lifecycle

Each live Resource has one stable id, one exact owner, and one authorization
scope. Lifecycle states and destructive actions are defined by the owning
Extension, while Farming core requires:

- exact identity before mutation or cleanup;
- generation fencing for stale asynchronous results;
- bounded startup, stop, reconnect, and failure;
- explicit handling of uncertain mutation outcomes;
- restart reconciliation from authoritative persisted state;
- deletion of only the Resource and external objects that owner can prove.

During Chat/Terminal replacement, Browser and Computer Resources keep their
source Agent owner until the replacement or rollback runtime starts
successfully and the switch commits the transfer. Each Resource manager reads
current Agent state before reconciling, and defers Resources whose owner changed
during earlier asynchronous cleanup to the next reconciliation. When an Agent is
stopped or archived, its Browser and Computer Resources are deleted by exact id
so temporary rows, profiles, and containers do not accumulate. Deleting the
Agent removes only Resources it exactly owns.

For Browser Resources, `stop` retains the row and persistent profile for later
reuse, while `delete` stops the runtime and removes both. The Agent-facing CLI
must expose both operations so temporary verification Resources can be deleted
by exact id instead of accumulating as stopped inventory. An Agent lifecycle
stop or archive uses deletion; Chat/Terminal replacement is explicitly exempt.
Current runtime unavailability disables Browser creation and start, but does not
hide retained rows or disable their local rename and exact delete actions.

Every Browser Resource has an active Agent owner and an authorized Project
workspace. Creation without an exact active Agent owner is rejected before a
row is persisted. Browser Resources are rendered only within their owning
Agent's Resource section. When upgrading from the former Project-owned model,
the backend retains each legacy migration row until its exact persisted runtime
and profile have been cleaned up. Failed cleanup keeps the row for retry on the
next startup; legacy rows are never exposed as current Browser inventory.

## Agent Capability Projection

Extensions publish Agent tools through one Farming-owned capability contract.
An Extension must not implement separate generic integrations for Codex,
Claude Code, OpenCode, Qoder, Qwen, Pi, or agy.

Supported command-capable Agents discover the same capability through the
instance-exact Farming CLI. Live availability is discovered from current
backend state, not assumed from a prompt. Tool identity, schema, ownership,
permission, and result semantics remain defined by the Extension contract.

User-installed or provider-native tools may coexist. Ownership and name
collisions must be explicit; Farming does not silently replace another tool.

## Plugins And Agent Homes

The Plugins surface presents built-in capabilities, Agent Home configuration,
and extension catalogs. Opening it is a current-state boundary: capability and
catalog views perform a fresh authoritative read with visible loading and
failure.
If inventory sources keep changing during a bounded consistency check, the read
fails explicitly and offers Refresh; it must not present stale contents as current.
The UI localizes the retry guidance, while internal inventory keys remain in diagnostics.

Config owns the dependency between the two plugins. Enabling Browser with the
isolated source also enables Computer, including when loading an older Config.
To disable Computer, disable Browser or switch its source first or in the same
request. A conflicting request receives an explicit error.

Ordinary preference writes can complete while a plugin is unavailable or being
reconfigured. For Browser and Computer writes, the backend compares the effective
current and requested configurations. It checks prerequisites for the changes
before stopping affected resources, commits the patch once, then refreshes the
affected capabilities. Overlapping Browser or Computer writes receive a conflict
so the caller can read current settings before deciding whether to try again.

Shared configuration is one Config-instance-private built-in capability in the
Farming tab. It appends owner-provided system instructions and, optionally, an
environment overlay to subsequently started Agent processes. Running processes
are immutable: New, Fork, Restart, Resume, and cold recovery capture one
validated launch snapshot, while a compatible reconnect to an already-live
process retains that process's original environment and prompt.

The environment source is either a strict, non-executing `.env` file or an
explicitly trusted POSIX Shell file. The configured path remains an ordinary,
user-editable configuration file: each new launch reads its latest contents,
without a permission-mode requirement or a separate revalidation step. Running
processes retain the snapshot captured for their launch. A missing or invalid
source blocks only affected new launches with an explicit error; fixing the file
restores the next launch automatically. Farming-owned identity, credential,
provider-Home, dynamic-loader, and Node runtime variables cannot be overridden.
Explicit attempts in `.env` are rejected. A trusted Shell file may source a
broader existing profile; protected changes from that profile are filtered out
and reported by name and count while its ordinary environment changes remain
usable. Configuration storage and API responses never contain environment
values, and owner access is required for both reads and writes.

Environment evaluation uses asynchronous I/O. Shell evaluation owns one temporary
process group with a five-second deadline and bounded output; completion or
failure cleans up that exact group. Concurrent consumers of one launch snapshot
share its evaluation. A save checks its expected revision again after validation
and commits only if it still owns that revision. Saving does not execute the
Shell source again merely to construct its response.

Provider plus Agent Home id is one configuration identity. Global settings own
which Homes accept new Agents and their display order. Existing Agent records
retain an immutable binding to the exact Provider Home used for their Session;
removing or reordering a configuration must not relabel existing Sessions.

Each Antigravity Home has an optional **Model proxy** field in Plugins → Agent
Homes. Enter an HTTP(S) proxy address without credentials or a path. Enter or
leaving the field saves the change. Escape cancels the edit. New Chat and
Terminal processes receive `AGY_LLM_GATEWAY_PROXY_URL` for that Home. Clearing
the field restores environment inheritance. Running processes and standard
proxy variables used by tools are unchanged.

Settings and Agent Home inventory reads discover existing Homes from provider
Home environment variables, default directories, and sibling directories with
`.` / `-` / `_` suffixes (including nested layouts such as `.gemini/antigravity` and `.pi/agent`).
OpenCode also checks its XDG configuration directory. Provider adapters own the recognition markers; a
candidate must be a directory containing provider configuration, credentials,
or session storage. Discovery checks metadata only and does not read credentials
or execute shell profiles. Canonical paths deduplicate aliases within a provider.
The scan is shallow, limited to 4096 entries per parent and 256 candidates per
provider, with a three-second deadline; failure returns an explicit error and
commits no partial results.

Concurrent workspace-suggestion scans must use asynchronous filesystem I/O for
every supported provider so history traversal cannot consume the Home scan's
deadline by blocking the server event loop. Encoded project-directory lookup
matches directory names before reading metadata; unrelated sibling files do not
participate. Each history traversal rejects after 4096 directories, including
when no usable history file is found. Only completed suggestion scans enter the
existing request cache; concurrent reads for the same key share that scan.

Config settings own discovery state: concurrent reads share one scan, then merge
new Homes into the latest settings and persist before publishing. Existing Home
ids, launch defaults, and Session bindings remain unchanged. A removed path is
excluded from automatic rediscovery in that Config instance, including after
restart; manually adding it again clears the exclusion. A failed scan or save
leaves settings intact and a later read can retry. Homes that disappear from disk
remain configured so temporary unavailability cannot erase an identity.

Homes are grouped in the provider catalog's order, with stable saved order within
each provider. Newly discovered and manually added Homes append within their
provider; discoveries from one scan use deterministic path order. Drag and
keyboard reordering operate within a provider group. Home cards share the Project
and Agent insertion-line recipe: the upper/lower half selects before/after,
including before the first and after the last Home. Leaving the target, hovering
the source or another provider, dropping without a valid target, and cancelling
clear feedback without saving. A valid drop saves once through the existing
settings owner; saving disables reordering, and uncertain outcomes reconcile by
read rather than replay. Arrow keys retain one-step movement within the group.

Each Provider launch profile owns the default Home and Chat-or-Terminal runtime
for new Agents. A launch request may explicitly override either value without
changing the saved defaults. Removing the selected default Home atomically
falls back to that Provider's `default` Home while preserving its runtime
default. Resume, Fork, Restart, and recovery continue from the existing
Session's exact Home and runtime rather than consulting new-Agent defaults.
Chat-capable Providers default to Chat unless a Terminal preference is saved.
In the Project quick-launch menu, Chat-capable Providers always launch Chat from
the main row and offer Terminal in the right-side shortcut, while Terminal-only
entries launch Terminal directly; neither action changes the saved default.
Right-click either entry or press Right Arrow to see that Provider’s configured
Homes in settings order. A check marks the default. Selecting a Home starts
that entry’s runtime in the Project with a one-time Home override. Back returns
to the list, and dismissing the menu cancels the choice. The server validates
the selected Home at creation. If it is unavailable, the launch fails without
retrying with another Home.

The same identity binds new Chat Sessions to the adapter's Farming-managed ACP
runtime. Plugins does not expose a custom executable selection. Existing
Sessions retain their persisted launch identity, including legacy custom
bindings required for exact recovery, and Terminal executable discovery remains
independent.

Extension catalogs are scoped to one exact Home. Provider-owned configuration
remains authoritative for enabled/configured state and defaults; Farming does
not create a parallel enablement database or merge several Homes into one
provider-wide identity.

Each provider-native extension discovery contract is selected through one
provider discovery registry. Provider-specific parsers and filesystem
conventions stay inside the registered definitions; generic routing,
inventory, and tabs consume those registries and must not infer supported
providers from scattered name checks.

Manifest icons resolve only inside their exact Agent Home. Small validated
icons may be included in the inventory response; production-sized raster icons
use the authorized read-only file path so catalog refresh stays bounded.

## Browser And Computer

Browser and Computer are built-in Extensions over the same Resource contract:

- Browser owns structured webpage automation and a shared page Viewer.
- Computer owns a full Desktop and its control handoff.
- Browser in Docker (Experimental) may lease an Agent-owned Desktop, but Browser-tab and Desktop
  lifecycles remain distinct.

Viewer text input must preserve printable characters, including punctuation,
through the Runtime adapter. Keyboard virtual keys are distinct from character
codes; printable input must not trigger editing commands such as Delete.
See [Browser Interaction](browser-interaction.md) for input state and shared-control
semantics.

Farming Desktop may offer an exact native Browser adapter. Selecting that
source creates a normal Agent-owned Browser Resource, but leases its tab/view
to one identified Desktop adapter and generation. The backend remains the
single lifecycle, ownership, authorization, and control authority; native
renderer IPC is presentation-only. Taking control advances the Resource's
control epoch and fences queued Agent actions at the Session queue boundary.
The Desktop-native Viewer is never a stream fallback: web Browser sources keep
their existing Viewer protocol, while a Desktop-leased Resource reports that
its native view is required. See [Desktop Native Browser View](desktop-native-browser.md).

Browser may also use the Farming Browser Connector to relay eligible tabs from
the user's signed-in, headed Chrome. The connector composes the same
Browser Runtime, Resource, Agent tool, and Viewer path; it is not a second
Browser implementation. Its pairing and tab authorization are independent from
OpenClaw even though the implementation tracks that MIT-licensed upstream.
The Chrome side panel reuses an open Farming page's authenticated session.
The connector works automatically after pairing. Its ordinary surfaces report
availability without presenting disconnect as a routine action; removal remains
owned by Chrome's extension management UI.
Agents can enumerate eligible existing tabs and attach the one that fits the
task without a per-tab user click. Each attachment exposes only its selected
tab to that Browser session, so an unrelated page cannot block initialization.
The resulting Resource borrows the Chrome
tab: stopping or deleting it disconnects Farming but must not close the user's
page. A running attachment is exclusive to one Browser Resource.

Browser and Computer share lightweight backend capability services where safe,
while the Agent name carried by the CLI resolves Resource identity and mutable
Session state to the current owner. The name is local routing state rather than
a separate permission credential. Farming does not inject or host a second
Browser/Computer MCP implementation.

A Browser capability read always probes the effective selection. When a system
Browser has not yet been selected, an Owner read may persist the discovered
default; a read-only share uses it only for that response and never changes
Config settings.

Missing optional browsers and absent Docker images are ordinary unavailable or
installable states, not discovery errors. Failed Docker permission, service, and
timeout checks remain explicit with concise actionable messages. Raw command
lines and image digests are not user-facing capability explanations.

Browser stop and delete transitions are bounded. A cleanup failure ends in a
terminal failed state that retains the exact Resource and process identity for
an explicit retry; it must not remain indefinitely in stopping. Isolated
Browser lease release for a last binding proceeds even when Runtime close
fails. Only a single-binding isolated Session may then recover its exact recorded
Farming-owned process; shared Sessions and borrowed Chrome tabs must not be
killed as cleanup fallback.

When tab reconciliation observes the last owned tab disappear, the same Session
cleanup must close its Runtime and release its isolated Desktop lease before
discarding the final binding. Concurrent stop and reconciliation share that
cleanup ownership; remaining tabs keep their Session and lease. A cleanup failure
retains the final Resource and exact process identity for an explicit retry.

An established Browser Runtime stream owns a bounded connection transition:
`running -> reconnecting -> running | failed`. A single transport interruption
does not delete the Resource, but only the same Runtime Session and Resource
generation may complete the reconnect. The fixed reconnect budget does not
poll page content or origin health. Exhausting it is a terminal connection
failure: Viewer input and streaming stop, Agent activity no longer presents the
page as live, and the retained failed row remains available for exact cleanup or
an explicit new generation. Agent replacement, stop, delete, Server recovery,
and stale Runtime callbacks fence this transition by exact owner, Session, and
generation. Hiding an activity preview is browser-local presentation state and
does not change Resource lifecycle or connection state.

## Files And Language Server

File viewers demonstrate the same model: different file types may use different
Viewers while sharing one Project authorization and editor workspace. Language
Server is a built-in viewing capability that composes the Project and Extension
boundaries rather than introducing a separate editor or remote-execution path.

## Security And Failure

Extensions validate all input at their boundary, expose current availability,
and fail explicitly when prerequisites are missing. Unknown or inactive Agent
names fail instead of falling back to another owner's Resource. Viewer
connections remain scoped to the exact Resource. Transport timeouts with
uncertain outcomes are reconciled before any replay.

## Acceptance Criteria

Verification must cover Resource identity, Agent and Config isolation,
authorization, lifecycle transitions, restart, reconnect, uncertain outcomes,
shared presentation behavior, fresh capability reads, Agent Home scoping, and
one CLI-backed capability implementation across Chat and Terminal.

Before a third-party API is declared stable, Farming must also define package
trust, UI isolation, capability-name collision handling, and the minimum
lifecycle guarantees required from an external runtime.

## External Agent Access (A2A)

A2A is a built-in optional plugin for external ingress, not a separate process.
The existing backend owns its authenticated transport; the extension owns the
Config-private enablement and external grant administration. It is disabled by
default, including for existing external grants. Local Agent communication remains
available independently. Only the owner can read or change plugin configuration,
issue credentials, inspect grants or revoke them. The established communication
grant API remains compatible with CLI clients.

Configuration writes compare the authoritative revision and persist before
publication. Conflicts and ambiguous failures require a fresh read before another
write. Corrupt configuration fails explicitly; restart retains the saved setting.
External requests require both enabled access and a valid target-scoped credential.
Disabling ends external observation, including streams spanning disable/reenable,
without cancelling accepted work. Reenabling restores valid grants; it does not
replay requests. Grant inspection and revocation remain available while disabled.

The Plugins card reuses shared card, form, selector and action recipes. Connection
configuration contains the endpoint and a one-time credential; ordinary Chat
retains source attribution. Acceptance covers owner authorization, default-off,
restart and Config isolation, revision conflicts, grant revocation, stream fencing,
local communication while disabled, uncertain-write reconciliation, and compact
and desktop layouts in Light, Dark and Paper.
