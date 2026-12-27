# Terminal State Protocol

> Chinese version: [terminal-state-protocol.zh_cn.md](./terminal-state-protocol.zh_cn.md)

Farming uses one checkpointed persistent-terminal protocol for Farming Code and
Farming CRT.

## Ownership Model

The native PTY host owns the live PTY, ordered byte stream, terminal reducer,
screen state, process identity, and restart continuity. The Farming Server
controls lifecycle and publishes state. Browser renderers attach to that state;
they do not own terminal truth.

On Unix, each host binds one private listener and publishes a Config-bound
public socket link. Startup and recovery of a missing public link share one
atomic publication rule: an absent name may be linked; an existing name
completes publication only when both paths identify the same socket device and
inode. A different socket or non-socket entry is an explicit conflict and is
never replaced. Concurrent publication of the same listener therefore neither
terminates that host nor creates another one. Recovery still validates the host
runtime and controller before admitting terminal operations.

Socket attachment alone does not admit operations. Concurrent requests share
the complete connection attempt, including runtime validation and controller
registration, and receive its success or failure before using that connection.

One PTY lifetime has one runtime epoch. Within that epoch, ordered output and
state revisions identify an authoritative cut. These values are transport
cursors, not another Agent lifecycle.

Controller and runtime generation counters serialize under exact-process file
claims. Local requests for one counter enter a FIFO queue, so only the head
competes for its file claim. Local and cross-process waits share one deadline.
A paused live owner cannot lose its claim because of elapsed time; only
a proven-dead identity permits recovery. Allocation waits asynchronously within
a bounded deadline and releases only its exact claim. Unverifiable legacy locks
fail visibly without deletion; mixed old allocators are outside this claim
protocol and must be stopped before migration. An uncertain release never reports
a successful allocation.

On POSIX, a fast command may finish before the first process identity lookup.
The host can drain its queued PTY output without registering a live owner only
when the OS confirms that both the leader and its process group are gone.
A surviving group or an uncertain observation still blocks admission. During
the drain the host refuses input and sends no process signals. The original
PTY exit event supplies the exit code (128 plus the signal for a signal exit).
The host never starts the command a second time to obtain its result.

Each direction of a native PTY connection decodes UTF-8 across socket reads
before parsing newline-delimited JSON. Command arguments, output and replies
retain multibyte characters even when a read ends inside a character. Each
connection has its own decoder. Replacing a socket discards any incomplete frame
and partial character from that socket.

On Linux, output can remain queued when the stream reports EOF. If reads are
paused, node-pty can also close the stream after child exit without reporting
EOF. In both cases, before the original descriptor is closed, the host consumes
buffered stream data and then the remaining bytes from the nonblocking PTY
master, using one UTF-8 decoder. A failed or over-limit final read invalidates
the screen checkpoint. The child exit event still supplies the command result.

Exit finalization owns one promise, including process-group cleanup, before
awaiting asynchronous work. A signal permission error is not proof of exit.
On macOS, a bounded process-table read may establish that the group is missing
or contains only zombie or kernel-exiting members; live members or an
unavailable observation retain the cleanup failure. This applies to every
provider and does not introduce another stop mode.

Shell cwd markers travel in the ordered terminal stream. The terminal reducer owns
bounded cwd ranges anchored to buffer markers, which follow reflow and scrollback
trim. Checkpoints preserve surviving ranges alongside rendered terminal output;
reconnect does not substitute the current cwd for historical lines. Old checkpoints
without ranges leave relative paths unconfirmed. Prompt text is not cwd authority.

## Provider Activity And Attention

For a persistent coding CLI, process liveness is not turn activity. Provider
terminal observers derive `busy`, `idle`, or `unknown` from the provider's
current authoritative screen projection. A `busy` to `idle` transition may
complete attention immediately; elapsed silence is not completion evidence.

Codex idle-footer recognition accepts provider-owned model identifiers,
including namespaced identifiers. Without activity evidence the state remains
`unknown`, not `idle`. A live spinner title or a newer working row
still takes precedence over an older idle footer.

Qwen Code follows its own rendered streaming-state contract. The Responding
screen contains its loading row or `Ctrl+Q` queue footer; when those markers are
removed from the current Ink screen, Qwen has left Responding for Idle or an
input-required state. Farming uses that output transition directly. A terminal
notification received while the parent turn is still Responding remains
pending until this transition, because child work can notify before the parent
turn ends. Missing or ambiguous screen evidence remains `unknown` rather than
starting a time-based fallback.

Pi's default TUI is `busy` only while its current screen contains the built-in
braille activity indicator together with a recognized working, retry,
compaction, or branch-summary status. Removing that current-screen marker
returns the observer to `idle`. Extension-defined status text is not guessed;
ambiguous custom output remains `unknown`.

Initial Terminal task delivery observes both lifecycle changes and the exact
Agent's authoritative screen projection. A ready screen must wake admission even
when its title and inventory revision do not change. Admission rechecks runtime
identity, liveness and prior input, retains its bounded deadline, and removes all
subscriptions on success or failure; it never guesses readiness from a delay.

## Checkpoint And Delta

A terminal checkpoint contains the runtime epoch, state revision, output
sequence, serialized screen, dimensions, and terminal modes needed to continue
interaction. A browser attach, reconnect, page resume, or detected gap requests
one current checkpoint; it does not poll continuously.

Live output is applied only after the checkpoint installation completes. The
browser discards output already covered by the checkpoint and requests a new
checkpoint after any sequence gap or epoch change.

Checkpoint reads use the negotiated main WebSocket as a multiplexed RPC. The
browser sends `terminal-checkpoint-request` with a request ID and exact Agent
identity; the Server returns the matching `terminal-checkpoint-result` on the
same connection. There is no browser HTTP checkpoint path or compatibility
fallback.

A disconnected request becomes unsent. After the next compatible protocol
hello, the browser may resend that read-only request with the same request ID.
This replay rule applies only to checkpoint reads; it does not make terminal
input or lifecycle mutations replay-safe. Cancellation and timeout remain
bounded, but HTTP connection admission and browser HTTP/1.1 queueing are not
part of terminal attachment. Background attention changes do not speculatively
read checkpoints; an attachment or an actual recovery trigger requests the
authoritative cut it needs.

A stale checkpoint already queued for rendering may drain, but its completion
cannot commit after a newer attachment or recovery generation exists. The
replacement checkpoint remains able to reach a visible authoritative state.
A replacement transition received while its renderer is detached cannot be
silently discarded: it advances the attachment recovery target and marks the
record as requiring a fresh checkpoint before the next visible attach.

During a full checkpoint install, the previous screen stays hidden. The user
sees either the last proven screen, a bounded recovery status, or the newly
committed screen—never a visible replay of historical redraws. When a Terminal
runtime has already stopped or died, a checkpoint read that still carries a
retained checkpoint renders that screen read-only with an explicit stopped
notice; a stopped or dead response without a retained checkpoint settles
read-only with the stopped notice (retaining an already committed screen or
rendering available fallback output) instead of entering invariant-failure
retries.

## Browser Attachment

The terminal session pool owns one browser-side record per Agent. Attachment
identity is the Agent plus its mount. Ordinary component rerenders and callback
changes do not detach a terminal or start recovery.

The pool is the composition root and stable public facade, not the owner of
every field in that record. It owns exact-key registry admission, renderer
bootstrap, attach/detach, parking, and disposal orchestration. A replication
owner holds checkpoint snapshots, request/retry state, ordered renderer-write
completion, live-transition admission, reconnect/page-resume recovery, and its
diagnostic projection. An interaction owner holds selection, context menu,
clipboard and key routing, IME overlay, touch gestures, link interaction, and
the exact DOM listener lifecycle. Both consume the attachment coordinator's
single operation identity instead of maintaining parallel generations.

An attachment lease may enter detached, attached, or release-pending. Reacquiring
the same Agent and mount cancels a pending release. A stale lease cannot release
a newer attachment, and a different Agent or mount releases the old owner before
attaching the new one.

The provider capability `terminalReadingAnchor` declares whether the terminal's
reading position belongs to native scrollback. When it is false because the
provider owns a full-screen or virtualized viewport, the pool neither persists
nor content-matches a terminal reading anchor. Checkpoint recovery, attachment,
resize, and ordinary follow-output behavior remain provider-neutral.

Code and CRT share the same protocol contract and recovery semantics.
Each interface may adapt layout and renderer integration, but must not maintain
a second ordering or checkpoint state machine.

## Input And Resize

Terminal input is the renderer's raw input stream written once to the PTY.
Farming does not add speculative replay or input acknowledgement. Multiple
authorized views may write to the same PTY; the backend serializes writes in
arrival order.

Optional `performanceId` metadata correlates content-free
[interaction diagnostics](../../development/interaction-performance.md). It is
not an acknowledgement, replay key, or evidence that subsequent output echoes
that input; input admission and delivery are unchanged.

A Terminal write whose outcome cannot be confirmed is uncertain and is never
replayed. Such a write activates a per-runtime input fence: user input,
queued input, system control traffic, and interrupts admitted before the
fence stay rejected, and no new input is admitted while the fence is active.
Only an explicit Terminal checkpoint request answered with the exact current
runtime epoch of that Terminal reconciles the fence, and only for input
admitted after that reconciliation. A Terminal runtime replacement supersedes
the old fence; input admitted under the replaced runtime is rejected by its
captured epoch. A rejected raw WebSocket input is surfaced to the writing
client through a validated visible error instead of being dropped silently.
Code and CRT request a checkpoint after an unconfirmed write or active-fence
error for the attached Terminal. This bounded reconciliation is independent
of any screen checkpoint already in flight or being installed.
When CRT temporarily hides the terminal to replace its screen, it restores
keyboard focus after rendering only if the input owned focus before the
update and the user has not selected text or focused another control.

IME composition completes in the terminal input surface before committed text
is sent. Fallback handling must not duplicate ordinary ASCII input.
In the Code Terminal composer, confirming a candidate updates the whole draft
even when no further input event follows. Send uses that same draft. Choosing
a candidate alone never submits it.

Touch gesture state belongs to the interaction owner for its terminal host.
That owner installs and removes the exact pointer listeners and delegates the
gesture state machine that owns long-press, momentum, edge feedback, timers,
animation frames, and their disposal.

Resize is an ordered terminal transition. Layout churn is coalesced into the
latest complete geometry without violating output order. A browser applying a
committed remote resize does not echo it back. Recovery does not automatically
reclaim an older viewer's geometry when another viewer may be active.

The attachment coordinator remains the owner of protocol generation, operation
revision, state revision, and transition commit. The browser resize-effect
controller owns only observer, fit, redraw, delivery, and local-renderer
effects. Each scheduled effect captures the exact attachment operation and its
own effect revision. At most one resize mutation is in flight, with only the
latest complete pending geometry retained.

A resize delivery timeout is an uncertain mutation outcome. The browser enters
checkpoint recovery and does not send the pending geometry directly. After the
authoritative checkpoint establishes a new attachment cut, the controller may
send the currently visible geometry once when recovery explicitly requires it.
Late acknowledgements, animation frames, or timers from an older attachment or
effect revision cannot complete or mutate the new cut.

## Output, Backpressure, And Rendering

The PTY host publishes output only after the reducer has committed it. Reducer
backlog may pause PTY reads. Slow browser connections are isolated so one viewer
cannot create unbounded debt for other viewers.

Sustained output may be batched for rendering, but every transition remains
ordered and gap-detectable. Resize redraws form a presentation boundary so a
full-screen TUI settles before the browser paints the new cut.

The authoritative terminal reducer retains the same bounded scrollback horizon
as the Code and CRT renderers. Checkpoint transport starts with a small recent
window and expands through bounded steps when the user scrolls near its oldest
loaded row, up to that authoritative horizon. Each expansion replaces the
serialized terminal state at a proved revision and restores the user's logical
reading anchor; it does not prepend raw ANSI text or create a second output
ordering path. One expansion may be in flight per surface, and repeated scroll
intent only raises the desired window. An explicit jump to latest discards the
parked and persisted reading position before entering follow mode, so a subsequent
reattach checkpoint cannot select the older parked intent. A live write takes the
current follow state when the renderer finishes. A jump or scroll made during
the write takes precedence over its initial position, including on the next paint.

Server-side output-rate accounting uses bounded one-second buckets per Agent.
Each bucket accumulates output bytes and chunk count, and only the current
five-minute estimation window is retained. Usage-rate and attention projections
read those buckets instead of storing and rescanning one object per output
chunk. The estimate may differ by at most one bucket at a time-window boundary;
terminal ordering and byte delivery remain exact and independent of this
diagnostic projection.

xterm.js WebGL is the supported product renderer for Code and CRT. Renderer
failure is explicit; retry reconstructs the same supported path. Diagnostic
renderers do not become silent production fallbacks.

## Clickable Output

Terminal links use layered detection for explicit hyperlinks, HTTP(S) URLs,
workspace file locations, compiler-style locations, and bounded multiline
patterns. Lexical recognition never authorizes a file open: every candidate is
resolved against the captured workspace or an explicit read-only file boundary.
Unresolved candidates remain text.

Detection is bounded by input length, candidate count, and logical-line scope.
File identity and location are preserved without guessing across explicit line
breaks.

Asynchronous link resolution captures the full attachment operation and the
current handler revision. A checkpoint or recovery operation that advances the
same attachment invalidates older resolutions before they can decorate or open
a target.

## Title And Activity Projection

Terminal Agent titles are published through the authenticated Agent control
path, not inferred from terminal prose. Runtime replacement rotates title
authority, user renames remain highest priority, and title failure never blocks
terminal input.

Focused Terminal output and authoritative screen state take priority over
low-frequency activity or preview metadata. Selecting an existing Agent is a
local view change and must not trigger a full Agent-state refresh.

The generic terminal state machine owns lifecycle and shell precedence. Coding
Agent screen evidence, nested-process titles, input readiness, and activity
parsing are supplied by the Provider Terminal Observer registry. Generic
terminal code must not select parsing behavior by inspecting Provider names;
adding or changing a Provider parser is an observer-boundary change with
focused parser and runtime-observation tests.

## Recovery And Failure

A compatible Server restart reconnects to the live PTY host. An incompatible
host replacement preserves a final checkpoint before rotation when possible.
Unexpected PTY-host loss is reported as process loss and is never presented as
successful replay.

Rotation preparation belongs to the controller connection that created it. If that
controller disconnects or is replaced, the Host settles its in-flight checkpoint
and releases that exact uncommitted preparation before admitting the replacement
controller. PTY flow resumes; a preparation already committing Host shutdown
remains frozen until termination.

Transport failures retry with bounded backoff and reach a visible terminal
error after three consecutive failed checkpoint requests. Repeated checkpoint
invariant failure also reaches a visible terminal error instead of looping
forever. A user retry starts a new recovery generation and reads a fresh
authoritative checkpoint. Uncertain input or lifecycle mutations are reconciled
from authoritative terminal and process state and are not replayed blindly.

## Acceptance Criteria

Verification must cover attach, detach, hidden-page resume, reconnect, restart,
epoch changes, sequence gaps, stale checkpoint completion, multiple viewers,
IME, direct input, resize churn, full-screen TUI redraw, mouse modes, clickable
locations, slow connections, renderer failure, and exact process cleanup.
It must also cover selecting an Agent that was initially hidden behind the
collapsed list with at least six Agents while unrelated background HTTP reads
are pending, in both Code and CRT where the interaction exists.
