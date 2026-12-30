# Codex Runtime Modes

> Chinese version: [codex-runtime.zh_cn.md](./codex-runtime.zh_cn.md)

Codex Chat uses ACP; Codex Terminal uses the native PTY. Generic execution,
configuration, transcript and recovery follow [ACP Runtime](acp-runtime.md),
[Terminal state](terminal-state-protocol.md) and
[Provider Session identity](provider-session-identity.md). This document records
only Codex-specific boundaries.

During a model retry, Chat shows the native retry reason and any available next
attempt time. For a silent first HTTP 429 retry, the adapter can read the pinned
runtime's local diagnostic for the active Home, thread and Turn. Missing
evidence leaves the status unchanged. New output or Turn completion closes
the retry status. The native runtime owns its retry schedule.

## Executable And Process Ownership

Chat uses Farming-owned pinned adapter/runtime artifacts for the exact Agent
Home. Existing Sessions retain their recorded launch identity. Terminal uses
its independent executable policy and launches with `--no-daemon` so the entire
owned process tree can be stopped without leaving a shared Codex server.

Native starts sharing one Agent Home serialize until authoritative TUI readiness,
because they share the Home store. The shared Terminal coordinator owns the
queue, deadline and cleanup; the adapter declares the constraint. Different
Homes remain independent.

## Session Continuity

A fresh Terminal has a temporary Farming identity. After user input, History,
recovery, Fork and runtime switching require a proven resumable Provider Session.
The initial composer can appear before Codex has configured its Session. The
backend therefore admits one bounded `/status` probe only after observing the
first submitted turn become busy and then return to the idle composer. Its
epoch-bound readiness and attempted state survive Server reconnection; a new
runtime epoch starts unready. The structured status panel establishes identity.
On a tabbed status panel the probe reads the Session tab and dismisses the panel
it opened before releasing Terminal input. Inline status reports need no dismissal.
Arbitrary output, model labels and an
unconfirmed write cannot establish identity. Probing preserves unsubmitted drafts
and never automatically repeats uncertain input.

Chat/Terminal switching preserves the proven conversation through real runtime
replacement. Its control remains visible but disabled while identity is unconfirmed.
A stopped unconfirmed Agent remains inspectable without claiming resumability.
The shared ACP contract owns saved configuration restoration and failure rollback.
When switching from live Chat to Terminal, the target Codex CLI receives the
active Session's confirmed model, reasoning effort and speed as launch overrides.

On Chat recovery the adapter includes the saved model in the native thread resume request when it is still in the provider catalog. Unavailable saved choices follow the usual configuration recovery path.

Releasing a shared Codex Session requires exact `thread/closed` acknowledgement
or explicit `notLoaded`; unsubscribe acceptance alone does not release its writer.
Failure, disconnect or timeout blocks replacement while unrelated Sessions remain live.
The managed app-server does not retain unsubscribed idle threads. Unscoped
app-server warnings and deprecation notices route only to the Session request
that triggered them and never fan out from forks, inventory reads or helper threads.

Active-Turn Fork uses the provider's `beforeTurnId` boundary, excluding unfinished
output while leaving the source running. It is unavailable until the provider
has assigned the Turn identity. Child environment and ownership isolation follow
the shared Fork contract. Creating a fork omits inline history. Opening the fork
reads its inherited messages from the new Session using the provider's history mode.

## Adapter And Native Controls

Capabilities come from the live handshake and Session state, not the Codex name.
Typed media, tool results, diffs, permissions and child activity stay structured.
Native metadata and extensions normalize at the adapter boundary. Standalone tool
results and audio remain inspectable; realtime transcript segments update by item
identity; authentication recovery and strict-review notices remain visible.
Account/project/queue inventories and model configuration are not Agent activity.

The native profile transaction selects exact model, reasoning and speed identities.
The Codex matrix keeps **∞** beside Fast for models with Ultra.
If the active profile or model omits `persistent`, hover or focus the unavailable
control to see why. In a project Chat on a non-default Codex Home with no
Persistent options, clicking **∞** checks the default Home's catalog on demand.
Only an exact match for the same model and effort offers a new Chat dialog
with that Home preselected. Closing the picker or changing the target discards
the result. A failed check can be retried. The original Session stays on its
own Home and nothing is sent or created without confirmation.
When the active model offers `persistent`, the control is enabled.
It selects Persistent as the reasoning effort. Turning it off restores the last
ordinary effort remembered for that model, or the last ordinary option in the catalog.
Selecting Ultra or an ordinary effort also exits Persistent. Speed stays independent.
Chat and Terminal offer the service tiers advertised for the selected model.
Ultrafast is a separate speed tier and can be combined with any supported reasoning effort.
For models that advertise Ultrafast, the Composer matrix exposes the available
speed tiers directly below the model and reasoning controls. Changing speed
keeps the matrix open. The Composer toolbar labels an active Fast or Ultrafast
tier so the two speeds can be distinguished with the picker closed.
Admission requires an idle Composer, independently of whether its footer exposes
a model ID. A display name is never guessed into an ID; unknown identity requires
the explicit target picker and confirmation transaction.
The idle footer can include provider and routing labels before the working directory.
The explicit speed in the current footer establishes the active tier even when
the footer uses a display name or a resumed session has no tier-change history.
The startup welcome and idle footer can settle startup while Codex is still
animating its window title. During a turn, the animated title still signals
activity even when the idle footer remains visible.
Display-name picker entries resolve only through a fresh catalog from the same
Agent Home, with an exact, unique label-to-ID mapping. Ambiguous labels fail;
successful selection still requires the canonical model ID in confirmation.
It has one ordered-input fence and deadline, and succeeds only after the picker
closes and the requested profile is confirmed in a fresh rendered screen. Open
menus, stale footers and stripped ANSI text are not confirmation. Cancellation
and uncertain input settle without replaying a selection or toggle.

The Composer uses the advertised catalog and reasoning choices, including version
labels and unknown model families; styling cannot filter available models.

## HTML Visualization Boundary

Only a provider-normalized host visualization directive enables the inline
visualization and its resource lease. Ordinary HTML links open the separate
[file viewer](project-files-section-design.md#editor-and-preview-boundaries).
Absolute paths refer to files
readable by the backend. Basename references resolve against the originating
Codex Home. Fork/resume retain paths, not copied files or immutable snapshots.

An authenticated owner grants a short-lived, unguessable preview lease for one
canonical UTF-8 HTML file (at most 2 MiB) and its dependency directory. The explicit
resource root must contain the HTML and cannot be the filesystem root. Traversal
and symlink escape fail. Read-only shares cannot create leases.

The resource GET capability works without ambient login credentials and exposes
only that lease's directory. The iframe allows scripts but not same-origin,
forms or top navigation; CSP limits resources to the lease and supported
visualization CDNs, excluding Farming APIs. Direct resource navigation is
script-disabled and sandboxed. Frame messages are source-checked and bounded,
with a fresh cryptographically random channel per view, including on HTTP IP
deployments where secure-context-only browser APIs are unavailable.

The backend owns lease lifetime; the renderer owns cancellable loading/renewal.
Expiry, restart and failed loads end explicitly. Late results release their lease;
unmount deletes it. Separate views have separate leases. Retry does not replay
Agent work. Resource/script errors stay visible with any usable content.

Authored HTML owns chart layout. Bundled fragment compatibility supplies theme
and common controls; complete documents retain their styling. Appearance changes,
renewal and fullscreen preserve the iframe and interaction state without rerunning
scripts. Measurement remains bounded and works offscreen; transcript scrolling
keeps its existing reading owner. Widget state is local presentation state,
not Agent context; follow-ups use the Composer.

## Acceptance Criteria

Verify exact Home/process ownership, startup serialization, identity probing and
unsubmitted drafts, profile confirmation, Chat/Terminal continuity, writer release,
active-Turn Fork and uncertain-outcome recovery. Visualization acceptance covers
resource isolation, expiry, cancellation, late results and preserved interaction
across Light/Dark/Paper and narrow layouts. Use isolated, low-volume real Codex
smokes for both supported runtime paths.
