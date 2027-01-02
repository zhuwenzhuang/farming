# Agent List State Protocol

> Chinese version: [agent-list-state-protocol.zh_cn.md](./agent-list-state-protocol.zh_cn.md)

The Farming backend owns the authoritative Agent list and its list-level
metadata. Browser interfaces consume that state through a snapshot plus delta
protocol; they do not reconstruct missing state from terminal or Chat traffic.

An initial connection, explicit resynchronization, or recovery from delivery
backpressure receives one logical snapshot through progressive pages. The
default snapshot contains the complete Agent inventory. A client that already
has an exact foreground Agent identity may declare `focused` initial state
interest in its protocol hello; that snapshot contains only the Main Agent and
the exact focused Agent. Its page `total` is the scoped record count, while page
zero separately carries the authoritative global live-Agent and running-Agent
totals. A missing focused target therefore produces a bounded Main-only
snapshot; the client must explicitly widen to `all` and request a new
authoritative snapshot rather than treating absence from the scoped projection
as a complete global result. A legacy client that does not negotiate the hello
within the bounded declaration window falls back to the compatible complete
snapshot. Snapshot completion means that the declared projection is complete;
global Project summaries and inventory totals remain authoritative metadata and
do not imply that a focused client holds every individual Agent record. On
initial load, the first bounded page can render immediately. During recovery,
the client retains its last complete inventory while it assembles the replacement
snapshot, then swaps to the exact authoritative inventory at completion;
following pages carry the same snapshot ID, generation, and sequence and append
at an exact offset. A client accepts list deltas only after the page marked
complete reaches the declared total. A missing, reordered, mismatched, or
interrupted page requests a new authoritative snapshot whose first page
replaces the partial result. Each partial page has a bounded next-page deadline.
The first page also carries authoritative per-Project Agent totals, active and
unread counts, Zombie counts, and maximum attention score for the same snapshot
sequence. Code uses those aggregates only while the individual inventory is
incomplete; after completion, ordinary Agent and live-state updates feed an
incremental per-Project browser summary and remain the authoritative source for
continuously changing row state. During recovery, the new aggregate header may
therefore be shown alongside rows from the previously completed inventory until
the replacement inventory completes; this bounded mixed view preserves
supervision coverage without treating stale rows as the new snapshot.
The Server yields after the first page and pauses later pages while that
client's transport buffer is above the state threshold. From the snapshot cut
until its final page, list deltas and Agent-scoped messages whose projections
can be replaced by snapshot reconciliation share one bounded per-client
post-snapshot queue. This includes `state-delta`, `agent-update`, `agent-read`,
and ACP Session revision messages. The queue drains in original send order
after the final page, and each scoped message rechecks the browser's current
interest before it is sent. Replaceable Activity and Preview updates do not
consume that queue: snapshot completion recovers their latest absolute
checkpoints for the then-current independent scopes. Changing state scope while
pages are in flight abandons the obsolete partial snapshot and starts a new
authoritative snapshot in the requested scope. Queue overflow also abandons the
partial result and sends one compatible single-page authoritative checkpoint,
providing a bounded completion path instead of allowing unbounded memory
growth, repeated progressive restarts, sequence gaps, or a newer hot projection
to be overwritten by an older final page. Later list changes carry complete
summaries only for changed Agents, removed Agent IDs, and changed list-level
metadata. Terminal output and Chat transcript changes remain on their
independent Agent-scoped streams because Agent-list snapshot reconciliation
does not replace those stream reducers.

Browser views declare whether Agent activity is relevant for all Agents, only
the focused Agent, or none. Farming Code keeps all activity while the Projects
sidebar is visible and suspends it in non-Agent views. Farming CRT keeps all
activity on its dashboard and only the focused Agent while a Session is open.
Clients that do not declare a scope retain the compatible `all` behavior.

Agent list updates have an independent per-browser scope:

- `all` sends updates for every Agent. Farming Code and the CRT Dashboard use
  this scope.
- `focused` sends Agent records only for the open CRT Session.

A focused browser still receives every global list sequence. A change to the
focused Agent includes that Agent record. An unrelated change sends an empty
checkpoint plus current list metadata, including the global live-Agent and
running-Agent totals. This preserves exact sequence checks without transporting
unrelated Agent records. `agent-update` and `agent-read` follow the same scope.

Reconnect and sequence-gap recovery keep the current scope. Changing the
focused Agent or returning to `all` requires a new authoritative snapshot.
Agent records intentionally skipped while focused remain hidden and stale until
that `all` snapshot completes. Clients that do not declare an initial scope use
the compatible `all` behavior.

Session previews have an independent compatible `all`, `focused`, or `none`
scope. The scope applies both to live preview broadcasts and to the absolute
preview hydration that follows a complete Agent snapshot. A focused CRT Session
uses `none` because its authoritative live terminal or Chat surface already owns
the visible content; the CRT Dashboard uses `all`. Farming Code uses `focused`
only for its visible Terminal Agent and `none` in Chat or non-Agent views.
After a complete snapshot, a client has a bounded 100 ms window to declare its
Preview scope before hydration. Throughout snapshot delivery and that window,
undeclared live Preview is suppressed. Declaration applies the requested
hydration immediately, while a legacy client that remains undeclared receives
compatible `all` hydration at the deadline. Each complete snapshot owns one
hydration decision; a replacement snapshot or connection close cancels the
previous pending deadline. Widening preview interest or changing a focused
target sends the
current absolute preview checkpoint; when an Agent snapshot is already required
or in progress, its completion performs that hydration instead.
A `none` hydration performs no Agent inventory traversal, while `focused` reads
one exact Agent; only `all` enumerates the complete preview inventory.
A preview without an exact Agent identity is rejected with one bounded Server
diagnostic rather than broadcast without an owner.
Terminal preview text or screen changes remain on that scoped heavy stream.
When a preview-only change alters the derived terminal status, the backend also
publishes one deduplicated `agent-update` containing that status and its resulting
runtime observation. A changed Codex Terminal model, reasoning effort, or service
tier is published through the same lightweight Agent-state path so background
rows do not depend on Preview freshness. A preview that also changes the Agent
title uses the authoritative state delta instead of duplicating that lightweight
update. This keeps Project supervision current when a browser intentionally does
not consume the heavy preview, without adding an update for every preview frame.
The lightweight projection follows Agent-state scope, not Preview scope.
Terminal preview events cannot write runtime observation for an ACP-owned Agent.
The deduplication baseline is refreshed by authoritative Agent-state projections
and structured terminal metadata updates, so alternating sources cannot hide a
later preview-derived transition.

Activity messages are replaceable absolute projections. A slow `focused`
client retains one pending Agent checkpoint marker. A slow `all` client retains
one pending marker and recovers with one compact authoritative activity
snapshot, without replaying individual updates, the complete Agent state, or
Agent previews. Returning from `focused` or `none` to `all` requests that
snapshot only when the connection actually skipped activity.

Adaptive Agent titles publish an Agent-scoped optimistic patch, then join one
pending durability result per Agent. Repeated titles replace the queued value.
Admission requires the Agent's Create intent to have already established its
persisted session record; title updates never create or claim one implicitly.
The durable metadata read, temporary-file write, and `fdatasync` run through
asynchronous filesystem I/O. A generation check prevents that prepared title
from overwriting a concurrent lifecycle metadata commit; on conflict it rereads
the latest record and retries within a bounded budget. Each retry resolves the
canonical provider-session record again and verifies that its runtime owner is
still the requesting Agent. The accepted result is acknowledged only after
atomic publication. Failure rolls the visible title back when that failed
value is still current, and shutdown drains every accepted title operation.

The rename dialog edits the complete effective Agent title. Display truncation
belongs to labels only and must never enter the editable value or be persisted
by an unchanged save. Cancel leaves the authoritative title unchanged.

An ordinary Fork child or Handoff destination inherits the source Agent's current effective
row title. The backend appends `(1)` and selects the lowest positive suffix not
already used by another Agent or an admitted child start, then persists that
result as the new Agent's custom title. Provider title updates therefore cannot
silently replace the inherited identity. An explicitly supplied Handoff custom
title takes precedence.

The backend updates the list projection from exact Agent and collection
mutations. Mutations within the broadcast window are coalesced by Agent ID, so
ordinary delta construction is proportional to the changed working set rather
than the complete Agent inventory. Building the complete Agent payload is
reserved for initial and recovery snapshots, which are sent in bounded pages
and replace any possibly missed mutation with current authoritative state. The
first page includes the Main Agent so client startup cannot mistake a later
page for a missing Main runtime.

An Agent row does not wait for optional Git Worktree decoration. Worktree
refreshes run through a bounded background queue, and requests that have not
started yet are replaceable by the newest request for the same exact Agent.
Deletion cancels that Agent's pending refresh; an in-flight result must still
match the same Agent record and refresh generation before it can publish a
list update. Git command timeouts or inspection failure leave the authoritative
Agent lifecycle intact and only omit or clear the optional decoration. This
resource boundary limits background process bursts, not the number of Agents.
Repository-wide Worktree enumeration is reused for a short bounded interval by
the exact normalized Git common directory. Lifecycle postcondition checks use
a fresh read and do not consume a cached enumeration.

Every snapshot and delta identifies the backend generation and an increasing
sequence. A client applies only the next sequence in its current generation.
After a restart, sequence gap, or uncertain delivery, it requests a fresh
authoritative snapshot instead of guessing, replaying mutations, or requiring
per-message acknowledgements.

Farming Code and Farming CRT keep separate presentation state, rendering, and
page-lifecycle policies, but they share the browser-side protocol reducer. Both
interfaces validate canonical Agent-state Server messages at ingress and use the same
snapshot cursor, delta sequence, and Agent-list merge rules. Interface-specific
projection and rendering must remain outside that shared protocol state machine.

Server startup materializes durable main-page conversation rows and the elected
Main in one aggregate state transition before awaiting Terminal-host enumeration, ACP binding, or
transcript loading. Those rows retain their persisted identity, runtime kind,
ordering, and attention cursors. A runtime that has exact recovery evidence is
`pending` or `connecting`; an indexed Terminal without live-host evidence is an
explicit `stopped` placeholder. Runtime recovery then updates existing rows
instead of adding them one at a time. A real user activation of a stopped
provider-backed row sends one exact Session resume mutation; background reads,
preview hydration, and Server readiness never resume it. Opening a Chat row
whose binding is still pending waits on that same authoritative recovery. A
Provider-backed Terminal runtime absent from the authoritative native-host result leaves
`pending` in the same bounded recovery pass and remains visible with an
explicit stopped or failed state rather than disappearing into Provider
history. A missing elected Main Terminal is marked dead and relinquishes Main
identity so the client can create one replacement; it cannot remain a pending
Main placeholder that blocks recovery. A Main Shell without a Provider Session
instead retires its main-page membership after that authoritative absence and
leaves the inventory. Replaced Main Shell records, including legacy records
whose Main marker was cleared but whose Main workspace remains, do not become
ordinary Agent rows on subsequent starts. Standalone Shell recovery is best
effort: a live Host session or an exact serialized live state may restore it;
metadata alone never creates an ordinary Shell row. A Shell that cannot be
recovered leaves no stopped or pending inventory row. Provider Sessions retain
their stopped-row behavior, and incomplete lifecycle operations still reconcile
before their Shell is retired. If native-host enumeration itself
fails, affected Terminal rows become explicit recovery errors while the elected
Main identity remains reserved; an uncertain live runtime is never replaced by
guessing.

A Provider Terminal that exits before its Provider Session identity materializes
retains its unarchived Agent record. Code hides stopped or dead Agent rows from
Project and Pinned lists, and CRT hides stopped or dead Agent cards from its
dashboard grid, including after refresh and recovery. The already-open or
directly targeted Terminal remains inspectable in both Code and CRT.
Exit changes runtime state to stopped or failed; it does not archive the Agent or remove its Project. The
backend inventory and durable record retain it through refresh and restart.
The selected Terminal stays open for inspection with an explicit stopped notice. Terminal
and composer input are disabled after exit. A temporary identity cannot claim a history row or authorize Resume;
viewing the Terminal never starts a replacement or replays input. Its stopped notice
offers Resume and Archive. A confirmed identity resumes that exact Provider,
Home, and Session through the ordinary resume lifecycle. An unconfirmed identity
opens a fresh, bounded history chooser restricted to the same Provider, Home,
and workspace. No candidate is selected automatically, and only an explicit
choice authorizes Resume. Cancelling performs no mutation. If the original Agent
is removed, archived, or starts running, the chooser closes and cannot resume a
stale selection. Choosing another known Session does not claim that it belonged
to the stopped Agent and does not automatically archive that Agent. Explicit Archive
removes the Agent from the open workspace. Such stopped Agents are not automatic selection successors when
another Agent is removed. Ordinary Shell exit and materialized Provider Session
history replacement keep their existing behavior.

In an expanded Project, Agent pagination hides only the end of the ordered
list. The first five rows stay visible. The list temporarily extends through
the last selected, working, waiting or unread Agent, keeping every intervening
row in place. Active or unread children keep their parent visible without
overriding an explicit collapse. A completed result remains visible while
unread or selected. Live updates and reconnects recompute this minimum without
changing the saved page size. Show more adds the next batch after the last
visible row. Show less restores the initial five, extended as needed, and
appears only when it can hide rows.

Collapsed Project session pagination is cut before claimed Provider Sessions
are replaced by their live Agent rows. A user resume therefore replaces the
selected Session row in the existing window; it does not backfill another
history row or grow the Project list. Only the explicit Show more control may
expand that window: the initial window is five rows, the first action reveals
up to five more, later actions reveal up to ten more, and Show less resets the
window to five. Hidden counts exclude every Session already represented by
a live Agent, whether that claim falls inside or outside the current window.

Main identity is singular. When legacy records contain more than one
`wantsMain` marker, startup deterministically elects one non-indexed durable
Main and treats indexed provider Sessions as ordinary rows without deleting
or bulk-rewriting history. Main-page membership proves only that a row belongs
in inventory; it does not prove that its Runtime was live before process loss.
Server readiness therefore never auto-resumes every indexed history Session,
and native-host rotation restarts only Terminals backed by an exact serialized
live state from the previous Host. An explicit user resume remains the
authority for a stopped/history Session.

A main-page Provider Session keeps one ordinary conversation-row identity
whether or not a runtime currently claims it. Runtime attachment is internal
state and does not add detached, resuming, or archiving row treatments. Clicking
an unclaimed row sends one exact Resume mutation; when the resulting Agent
claims that Provider Session, it replaces the row backing under the same stable
key. On desktop, the row exposes Pin and Archive in the same hover and keyboard-
focus action surface as a live Agent; compact layouts retain the options menu.
Archive sends one exact Provider Session mutation and removes main-page
membership only after the backend confirms success. Failure retains the row and
uses the existing action-error surface; an uncertain transport result is
reconciled from authoritative state and is never replayed automatically.

Unread state for a Farming-bound Agent is owned by its monotonic attention and
read cursors. The persisted `unread` projection must be rewritten from those
cursors whenever Agent state is persisted; an older contradictory boolean must
not reappear during startup or while a runtime is still pending.

Read acknowledgements and attention events commit to the current runtime record
and publish their existing narrow delta without waiting for disk. A coalesced
background snapshot saves the complete attention/read cursor tuple, including
output epochs; stale read requests retain the existing epoch and sequence guards.
Snapshots are fenced by runtime ownership and newer transitions. A successful
structural commit supersedes queued snapshots; a failed one preserves live state.
An abrupt stop may lose unflushed attention changes, so recovery derives Unread
from the last committed cursors. This does not weaken durable lifecycle intents,
ordering, or structural flag updates.

An active Terminal automatically acknowledges output only when its screen is ready,
it is following the latest output, and the rendered position covers the unread event.
Opening a Terminal that is still loading or scrolled back leaves the result unread.

An active, visible Chat acknowledges an empty history only after its authoritative complete snapshot has settled. Loading, failed, partial or hidden history does not count as read. Explicitly marking the current Agent unread remains protected until the user leaves it; merely focusing the page cannot undo that choice.

While a runtime is starting or working, suppress the unread dot and exclude
the row from unread counts and navigation. Keep the attention cursors intact.
Waiting for permission or input and settled turns expose outstanding attention.
The delegating Agent reviews each completed child's output, acknowledges the
observed attention sequence and archives accepted, idle work. A newer result,
active turn, pending decision or failed child prevents unattended archival.
A failed or uncertain command requires a fresh inventory read before retry.

The optional `delegation` projection identifies the immediate parent,
stable sibling slot, optional persisted child icon (`provider` or a single
native emoji), and counts for that Agent's own current batch. Routine
activity and review receipts in a managed tree stay out of the human unread
inventory. Manual unread, permission and input requests, and unresolved parent
reviews stay actionable. The projection never advances the stored read cursor.

## Mobile unread navigation

Compact Code exposes an auxiliary text action above Composer when another
openable Agent or main-page Session is unread. It follows the unfiltered Project
order after the current Agent, wrapping once; collapsed groups, search and pinning
do not change that traversal. Backend unread projections own eligibility. An
incomplete Agent inventory cannot enable the action. Zero eligible targets removes
the action and its space rather than leaving a disabled control.

In Chat, a left swipe previews the exact target captured at gesture start.
Horizontal intent must dominate vertical movement; release beyond a bounded
quarter-width threshold commits through the existing Agent open/Session resume
path, which retains drafts and reading state and owns read acknowledgement.
Preview never acknowledges a target. Returning below the threshold, cancellation,
multiple touches, text selection, resize, a changed active surface or an ineligible
target cancels without navigation. New arrivals cannot replace the captured target;
commit revalidates its eligibility. Controls, code, tables, horizontal scrollers,
screen edges, Terminal and editors retain their existing gestures.

The button uses the same target and open operation. After opening, an eight-second
Go back action can return to the previous existing Agent without restoring unread
state. Opening failures and uncertain resume outcomes use the existing bounded
opening/error/reconciliation flow, with no automatic replay. Verify cancellation,
concurrent unread changes, draft retention and empty-state removal in Light, Dark
and Paper, including a native browser touch stream.

## Browser message notifications

Code's browser tab projects the same unread inventory without notification
permission. Its title keeps the instance name first, followed by a localized
unread status and the product name (for example, `Example · 2 unread · Farming Code`).
The count represents unread Agent/conversation rows, not the number of messages. Main and archived
rows are excluded; claimed provider Sessions count only once. Search, collapsed
groups, session pagination and dynamic pinning do not change that count. Partial
Agent snapshots use the authoritative Project unread summaries until inventory
is complete. Existing attention/read events update the tab even when inventory
row objects have not changed; the tab never creates or acknowledges unread state.

The page declares one authoritative dynamic favicon; a competing static icon
must not override its state. Any positive count adds one static blue dot to it. Both the farmer and
CRT artwork use the shared unread-dot palette; the browser color scheme selects
the artwork. Returning to the page does not clear other Agents' unread state.
Existing read acknowledgements, archive/removal and recovery update the
projection; zero restores the ordinary title and icon. The tab adds no polling,
blinking, permission request, persistence or replay of mutations.

Browser permission and the browser-local notification preference are separate
authorities. Enabling notifications explicitly requests permission in the user's
click gesture when permission is undecided; loading Farming never requests it.
Only a grant saves the opt-in. A dismissed prompt remains retryable, and a failed
or timed-out request must not report success or let a late result enable a closed
Settings panel. Concurrent permission requests are suppressed.

HTTPS enables the API but does not grant permission. When the browser denies
notifications, Settings directs the user to allow notifications in site or
browser settings and recheck. Opening Settings, returning to the page, permission changes
where supported, and explicit recheck read the current browser permission.
Recovery restores control availability without creating a new opt-in; revocation
projects notifications off. A browser test action requests a notification even
in the foreground and explains system permissions and Focus / Do Not Disturb,
without claiming the operating system displayed it. Test notifications close
when replaced or when Settings closes. Ordinary Agent notifications retain their
background-only delivery and deduplication rules.

## Independent background tasks

The Agent row keeps its running indicator throughout a foreground turn,
including tool calls and waits for command output. When a live ACP session
is idle and still reports independent tasks, the row shows one static terminal
icon. Its accessible label and hover preview include the current task count.
A new turn takes the slot back immediately. Failure and interruption markers
take priority. Reconnecting uses the latest runtime snapshot. A background
task alone never keeps the turn active or suppresses unread results.

## Shell activity and attention

Code's shared row-status presentation delays the running indicator for an
ordinary Shell by one second after observing the command. Completion removes
it immediately; a short command never reveals it. Each command/runtime identity
owns one cancellable presentation timer, shared by full, compact and rail row
variants. Every variant subscribes to the same authoritative live Agent state;
an unchanged inventory row object must not leave activity or unread stale.
This does not delay backend activity, input guards, pending/error
states or coding-Agent attention, including coding CLIs launched inside a Shell.

Ordinary Shell command completion and line-editor BEL feedback do not create
unread attention. Explicit OSC notifications and manual unread marks retain
their existing cursor semantics. Recovery retires legacy automatic Shell
completion/exit unread cursors before row publication, including stopped rows
that will not receive more output. Manual re-marking records manual provenance
even when a previous attention event already exists.

`npm run release:fast-screen:shell` verifies the presentation lifetime and the
BEL/explicit-notification distinction before the broader browser behavior gate.

## Chat failure marker

Chat rows show a red outlined circle with an exclamation mark when the current
Turn failed or was interrupted by proven unexpected runtime loss. The backend
owns the exact Turn identity and outcome independently of connection state and
Unread. A submitted Turn becomes active; its ordered terminal result becomes
completed, cancelled, failed, or interrupted. Cancellation admitted for that
exact active Turn records cancelling before dispatch; cancellation errors retain
that intent and use the operation-error surface. Tool/command failures, user
cancellation, intentional lifecycle removal, and browser transport loss never
create a Turn failure marker. Terminal mode does not consume this feature.

The outcome persists across reload, read acknowledgement and binding recovery.
A newly submitted Turn replaces it; admission failure and reconnect alone do
not clear it. Runtime ownership and Turn identity fence late results. A missing
Host binding interrupts only a previously observed active Turn; absent or legacy
evidence is not inferred as failure. Recovery never replays the interrupted
prompt. Existing bounded cancellation and binding-recovery paths remain the
owners of liveness; the outcome adds no retry or stop mode.

Regular, compact, rail and search rows share the same 16 px status artwork and
theme danger color, with the failure reason available to assistive technology
and inspection. Hover actions must not obscure the marker. Acceptance includes
cancel/failure ordering, tool errors followed by success, clean process exit
during a Turn, recovery, persistence, late results, and Light, Dark and Paper.

## Follow-up flag

The backend owns the durable `followUp` boolean for each Agent. Farming Code
uses it for the Field Flag marker and per-Project follow-up count. Opening,
reading, completing a Turn, or changing Unread state never clears the flag;
only the explicit Mark or Unmark action changes it.
Archive hides a flagged Agent from the active projection without clearing the
flag, and Restore exposes the same value again. Runtime and permission restarts
preserve the value, while a Fork child starts unflagged.

The flag is a marker, not a second list or navigation mode. Project snapshot
metadata carries an authoritative `followUpCount`; after the complete Agent
inventory arrives, the browser maintains the same count incrementally. Farming
CRT accepts the shared additive Agent field but does not present or mutate this
Farming Code interaction.

## Task progress

The backend owns the optional in-memory `taskProgress` projection on
`AgentStateWire`: `{ percent: number; message?: string; updatedAt: number }`,
where `percent` is an integer in `0..100`, `message` is optional bounded
single-line text, and `updatedAt` is server Unix milliseconds. Progress is
purely passive display metadata: it never emits transcript entries, wakes
Agents, modifies unread or attention cursors, or alters Goal, planning,
scheduling, or delegation state. Ordinary prompts without reporting omit the
field, and a self-estimated percentage may move backward.

An Agent reports or clears only its own progress through the native CLI
(`farming progress <0..100> [message]` and `farming progress clear`) via
`POST /api/control/progress`. The backend authenticates the caller with its
trusted Agent credential (`X-Farming-Agent-Token`), accepts no target Agent
option, verifies any declared Agent ID and the current launch's progress epoch
(`X-Farming-Progress-Epoch`) so stale or replaced sessions cannot write into
another Agent or replacement runtime, and clears the prior `message` when a
percentage update omits text or on `clear`.

Progress updates publish through the existing Agent-list snapshot and delta
protocol (`state` and `state-delta`), so live browsers and reconnecting clients
converge on the current in-memory value without a separate update channel.
Progress is retained while the task remains active, including across idle turn
gaps while a parent waits for open delegated children or active auto-continue
(such as scheduled wakes, detached/background commands, pending approvals, or an
active Goal). It clears when a turn settles with no active continuation, when
the last delegated continuation closes while the Agent is idle, when a new
non-continuation task begins, or when the Agent stops, exits, replaces its
runtime, or is archived.

In the Code sidebar, top-level Agents with a progress estimate show a
determinate ring in the spinner's place. The muted, right-aligned message
uses only the space left by the title. It truncates or disappears on narrow
rows. The hover card retains the full text, percentage and update time.
Terminal Agents should clear progress explicitly on completion because
Terminal sessions have no definitive turn-end event.

## Dynamic pinning projection

Farming Code may project recent or attention-requiring live Agents into the
Pinned section when the locally persisted Dynamic pinning preference is on.
This is a browser presentation projection: it never writes the backend-owned
`pinned` field, changes manual pin order, or promotes Main, archived, deleted,
or history-only Sessions. A live Agent appears in exactly one place. Manual
pins remain first in their existing order; dynamic-only rows follow in stable
Project order, without a separator or a second row treatment.

Pending Agents never qualify for dynamic pinning: startup or recovery is not
task activity, even when recent timestamps or unread state survive a restart.
Manual pins remain visible. Once startup settles, eligibility is recomputed
from the current authoritative state, including after reconnect or reload.
An eligible live Agent qualifies while its authoritative runtime observation is
working or waiting (or starting for a Terminal), or while its authoritative
unread projection is true. Otherwise it qualifies for strictly less than one
hour after the newest valid `lastActivity` (falling back to `startedAt`),
attention update, or exit. Opening or viewing an Agent does not count as
activity, and the read cursor is not an activity-time source. Current attention
renders with the existing relative-time label as `now`. When current attention
ends, the same one-hour window starts from the newest authoritative event
timestamp. At the boundary, a dynamic-only row returns to its Project; a manual
pin does not expire.

The Pinned header remains available even when its list is empty. Its bell
button controls only this projection and exposes pressed state; the bell's
unread dot reflects current unread inventory independently of whether dynamic
pinning is enabled. With the preference off, Pinned and Project row behavior
is unchanged. With it on, every full Pinned row exposes the existing relative
activity time even at narrow sidebar widths; row actions still replace that
time on hover or keyboard focus.

Dynamic pinning reuses the page-visible relative-time clock to evaluate the
one-hour boundary. It adds no heartbeat, polling, lease, or persisted per-Agent
timer. Reload recovery reconstructs eligibility from backend Agent state.

Project-level Archive applies only to rows that remain in that Project section.
It protects manually pinned Sessions and Agents as well as live Agents currently
projected into Pinned by Dynamic pinning. Removing a Project is a separate,
confirmed cleanup operation and still releases every associated Agent and
main-page Session, including pinned rows.

## Sidebar Disclosure And Reordering

Use **New Subagent** in the parent Agent’s context menu, `/side` in Chat or
“Ask in subagent” on selected text. The sidebar has no extra hover action.
A supervised subagent starts without an inherited custom title. Its first
user message supplies a provisional title until the provider names the session.
The row and the panel share the live title and respect manual renames.

Each Agent row has at most one visibility control for its nested Resources and
subagents, including native related Sessions. Core owns one browser-local
expanded state per Agent; the row action and context menu change it together.
Resource arrival never adds a second control. Resources start collapsed; first
subagent discovery expands an Agent only when no choice has been recorded.
Explicit show/hide choices survive reload and later child discovery. Opening a
Browser Viewer reveals the same shared group. Hiding it does not stop Resources,
cancel subagents, or close the current view; empty groups expose no control.
Resource sections retain their own inner disclosure. Storage failure preserves
the in-memory choice, and simultaneous events resolve in UI event order.

Delegated work has one **Subagents** group under its parent. Active work
appears first, followed by a collapsed **Finished** group for stopped children.
Both headings share the same disclosure, typography and trailing count.
Selecting a descendant or receiving a request for input reveals its ancestors.
Bulk Archive applies only to eligible idle children in the finished group.

For native child sessions, hover or focus the **Finished** heading to reveal Archive. Touch layouts show
it directly. Archive hides every native child in that group, including rows
beyond Show more. The browser remembers this choice per parent Session.
The selected child stays outside the group. A child that resumes appears
again. This sidebar action leaves provider history and runtimes unchanged.

Project titles and single-line Agent rows share navigation row height and vertical
spacing, including compact touch targets. A collapsed Project renders only its
title and applicable actions: branch/worktree metadata and the Agent-list
visibility control return when expanded. Disclosure remains browser-owned and
does not mutate Agent membership, activity, or backend order. Sticky measurements
follow visible content and must shrink as well as grow across disclosure changes.

Agent and session rows stay in normal flow inside the single Project scroller.
Wheel, touch, and scrollbar input over those rows must move them immediately,
including after Show more makes the list taller than the viewport. They do not
reserve sticky height above Files or Open Editors; reaching another Agent must
not require scrolling through the file tree first.

Project and Agent dragging share insertion-line styling. The upper/lower half of
the visible target row selects before/after; invisible sticky-stack reservations
are excluded from hit testing and indicator placement. Starting a drag clears
hover previews, a valid drop invokes the existing ordering owner once, and drag
end/cancellation removes transient feedback without changing disclosure or active
Agent. Before the first and after the last visible row are valid drop positions;
Show more retains the explicit full-list end target for paginated Agents. Leaving
a target, returning to the source, or entering another ordering group clears its
line; a drop without a current valid target cannot reuse an old position. The
browser drag controller records each target synchronously; rendering only
projects feedback, so a same-frame drop cannot consume stale rendered state. Project
drops remain within the source pin group. Backend state remains
order authority; drag feedback is not evidence of persistence and does not retry
a failed or uncertain mutation.

A drop immediately projects the intended order under the shared
[reversible display contract](../../development/ui-interaction-protocol.md#reversible-display-changes).
Project order is descending and manual Pinned order is ascending. Queued drops
resolve their neighbors against the current list before their first dispatch;
confirmation must retire the projection even when WebSocket arrived before HTTP.

Acceptance covers collapsed Git Projects next to expanded Agents, equal row
spacing, repeated disclosure and viewport changes, before/after feedback on both
row kinds, cancellation, persistent ordering, and sticky-stack release in Light,
Dark, and Paper.

## Selection After Row Removal

Farming-owned subagent rows expose Follow-up and Archive, targeting the child
identity through the same mutations as other live Agent rows. They stay under
their parent and do not expose Pin. Confirmed child Archive
stops that runtime and closes its related-session pane while preserving the
parent view and runtime. A rejected Archive keeps the child available; missing
inventory alone is not evidence of successful Archive.

Code owns viewing intent separately from backend membership. Closing or archiving
an unselected Agent preserves the current content. Removing the selected Agent
chooses the next openable Agent in its Project's sidebar order, then the nearest
previous one. The entire closing set is excluded. Activity and global open-tab
order do not choose a successor; pinned presentation does not change Project
ownership. Main, archived, dead, stopped, and history-only rows are not automatic
successors. This transition never starts or resumes a runtime.

If no successor exists, no Agent is selected. Keep the last Project workspace for
new-Agent and file actions and return keyboard focus to its title (or the list if
the Project itself was removed). This empty selection survives inventory updates
and reload. Global most-recent selection is only an initial restoration policy,
not a fallback after an intentional removal. A complete authoritative inventory
that removes the current row uses the previous identity and the same Project
boundary; partial snapshots cannot trigger removal navigation.

Close/archive admission moves selection once, excluding pending removals even
before HTTP and state agree. A definite rejection restores row availability but
does not overwrite a later viewing choice. An uncertain outcome retains existing
lifecycle reconciliation and never automatically repeats the mutation. Late
responses cannot navigate away from a newer user selection. Focus restoration
is bounded and cancelled by subsequent pointer or keyboard input. Content and
focus remain distinct: archiving a background row may return focus locally but
must not activate that row's neighbor.

Acceptance covers next/previous/only Agent, background and consecutive removals,
cross-Project open order, runtime replacement, authoritative removal, empty-state
updates/reload, and Project-local focus in Light, Dark, and Paper.
