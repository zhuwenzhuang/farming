# ACP Runtime

> Chinese version: [acp-runtime.zh_cn.md](./acp-runtime.zh_cn.md)

ACP is Farming's structured Chat boundary. The backend owns execution, session
identity, ordered conversation state and recovery. Browsers display that state;
terminal text, assistant prose and cached UI state cannot establish runtime truth.

Background tasks and the foreground turn have independent lifetimes. When a live ACP execute tool outlasts its prompt, the Runtime Host waits for commands owned by that turn. Explicitly independent commands and native child sessions retain their own state. Chat, the Agent row and completion notifications use the same backend turn boundary. History replay supplies presentation data. Only the current session can establish live work.

Antigravity can return `end_turn` while it still awaits a command, workflow, or pending wake, or while a scheduled timer remains armed. Active scheduled timers and independent background work stay visible in the Agent row and transcript background panel without locking the foreground turn or accruing foreground elapsed time. When an independent command, subagent, or scheduled timer wakes an idle session, the Host opens a separate autonomous turn with its own start time and duration so earlier settled replies and timings remain unchanged; after a reconnect or cancel grace window, native state verification distinguishes genuine live wakes from late history replay. The Host checks for pending wakes in that session after the last command and reply, and reports an unconfirmed outcome after prolonged silence. The waiting indicator opens the commands this turn awaits alongside scheduled wakes and independent tasks. A command or scheduled wake with an owned live ACP terminal or a provider-supported task handle offers an individual Stop. When single-command control is unavailable, the panel identifies the scope of the existing Stop current turn action. A tool cancellation settles that command and keeps its cancelled status in history. The Host confirms the exact task has exited before acknowledging Stop. Native Claude and Codex asynchronous tasks update by task ID. Autonomous turns reported by Pi and Qwen belong to their originating session. Qwen versions that omit the turn ID can close only a reply opened by a structured background notification in that session. Mid-turn input follows the native steering capability. Explicit Stop, process exit and a silent timeout have separate outcomes.

Antigravity's **Stop** button sends the native `manage_task` request through the owning conversation. Farming resolves the ACP tool call (including background commands, workflows, and active schedules) to a live native task ID and verifies the association again on click. Identical command lines can therefore be stopped separately. Success requires both a completed kill for the selected ID and the original task's terminal update. If confirmation times out, the outcome remains unknown and Farming does not resend the request.

An undelivered Antigravity result can keep its own turn waiting for a reply.
The Host excludes notifications that predate the turn or scheduled task.
Recovery, verification of late events after a load or cancellation, and renewal
of a silence deadline require a live native step in the same session, such as
an awaited command or planner generation. An unread result alone cannot start
or renew a turn. It still blocks replacement of the session during transfer.

## Opening a stored session

Resume first reuses an active Agent with the exact provider, Home and session.
Concurrent matching requests share admission. Only the Host can report a
conflicting local owner. Only the provider adapter can identify an external
writer from a rejection for that exact session. Missing history and internal
errors have separate outcomes. A generic rejection proves no ownership.

History keeps explicit model, reasoning and mode selections with the draft,
scoped to Provider, Home and Session. It shows the recorded model and effort,
the launch permission default and available Provider choices without starting
a runtime. Only explicit changes are applied on Send. The exact live Session
must confirm them before queue admission. If a restored permission differs from
the displayed default, the Composer shows the actual mode and keeps the draft
until the user sends again. Rejection, timeout or leaving the view prevents
admission and preserves the draft for an explicit retry.

History starts with a bounded transcript. Visible owner previews follow changes
to the provider's session files or SQLite database and WAL. Unchanged revisions
return 204. For managed Codex in a mounted project, an idle compatible adapter
can also read the latest turn with `_session/read` and a cursor. This reader holds
no writer or Agent slot. A read-only share never starts it. If the adapter lacks
the capability or the read fails, the file transcript remains available.
One read per view may run at a time. Paging,
leaving and changing sessions invalidate older reads. Send pauses observation
and acquires the writer with authoritative replay because the read cursor
cannot prove that no records arrived before acquisition. Send stages input only
after the exact session appears in the live Agent inventory. Leaving History
before admission cancels the pending send. Only a confirmed external writer
allows opting into retries for up to two minutes. Cancelling the wait or leaving
before admission keeps the draft unsent. An uncertain start requires a status check
before retry. Checking status alone never submits a message.
The failure reason travels with the failed create result for reconciliation.

## Upstream Integration References

Use these primary sources when adding or reviewing a provider integration. Check
the exact installed adapter/runtime version against its release notes and source;
the latest documentation and an upstream feature list do not prove that Farming
has integrated or verified that feature. Links last checked on 2026-11-13.

| Provider | ACP integration documentation | Protocol details and changes |
| --- | --- | --- |
| Codex | [Codex ACP adapter](https://github.com/agentclientprotocol/codex-acp#readme) | [Adapter documentation](https://github.com/agentclientprotocol/codex-acp/tree/main/docs); [changelog](https://github.com/agentclientprotocol/codex-acp/blob/main/CHANGELOG.md) |
| Claude Code | [Claude Agent ACP adapter](https://github.com/agentclientprotocol/claude-agent-acp#readme) | [Adapter documentation](https://github.com/agentclientprotocol/claude-agent-acp/tree/main/docs); [changelog](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/CHANGELOG.md) |
| Pi | [pi-acp adapter](https://github.com/svkozak/pi-acp#readme) | [Adapter source](https://github.com/svkozak/pi-acp/tree/main/src); use the package's upstream, not another similarly named adapter |
| OpenCode | [ACP reference](https://opencode.ai/docs/cli/acp/) | [Changelog](https://github.com/anomalyco/opencode/blob/dev/CHANGELOG.md) |
| Qoder | [ACP integration](https://docs.qoder.com/cli/acp) | [CLI reference](https://docs.qoder.com/cli/cli-reference); [release notes](https://changelog.qoder.com/cli) |
| Qwen Code | [Zed/ACP integration](https://qwenlm.github.io/qwen-code-docs/en/users/integration-zed/) | [Architecture](https://qwenlm.github.io/qwen-code-docs/en/developers/architecture/); [ACP client and mid-turn input semantics](https://github.com/QwenLM/qwen-code/blob/main/packages/qwen-live/src/adaptor/acp-adaptor.ts) |
| Antigravity | [ACP integration and behavior](https://antigravity.google/docs/ide/extensions/acp); [CLI ACP entry point](https://antigravity.google/docs/cli/acp/) | [CLI changelog](https://github.com/google-antigravity/antigravity-cli/blob/main/CHANGELOG.md) |
| DeepSeek Harness | [DeepSeek Harness (`dsh --profile acp`)](https://github.com/deepseek-ai/deepseek-harness#readme) | [Package `@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh); ACP-only runtime (`session/resume` without `session/load`, `DSH_HOME`) |
| GitHub Copilot | [GitHub Copilot CLI (`copilot --acp --stdio`)](https://docs.github.com/copilot/concepts/agents/about-copilot-cli) | [Package `@github/copilot`](https://www.npmjs.com/package/@github/copilot); dual-mode Chat (ACP `session/load`, `_session/steering`, `allow_all` permissions) and Terminal (`--session-id` / `--resume`, `COPILOT_HOME`) |

Codex and Claude links describe their ACP adapter projects; Pi's link describes
the independently maintained adapter used by Farming. They are not interchangeable
with native CLI documentation or other adapters for the same Agent.

### Zed As A Client Reference

Consult [Zed External Agents](https://zed.dev/docs/ai/external-agents) and the
[Zed source](https://github.com/zed-industries/zed) alongside provider documentation.
When available, use the untracked local checkout at `reference/zed`; record its
commit and working-tree state before drawing conclusions. A local snapshot may
predate current protocol behavior.

The [ACP transport and version adapters](https://github.com/zed-industries/zed/tree/main/crates/agent_servers/src/acp)
and [shared thread state](https://github.com/zed-industries/zed/tree/main/crates/acp_thread/src)
are useful reference boundaries for negotiation, submission receipts, cancellation,
history, configuration, permissions, elicitation and compaction. Distinguish Zed's
native Agent behavior from external ACP behavior, and ACP v1 from v2. Queueing,
cancel-then-prompt and live Steering are different operations even when their UI
labels are similar. Reference behavior does not override Farming's ownership,
hard-stop, isolation or uncertain-delivery contracts.

For compatibility acceptance, follow the [provider integration review](test/acceptance-dogfood-plan.md#provider-integration-review).

Zed's reference includes ACP v2 receipt/state work; verify the selected connection
path before treating that implementation as active support. Farming currently
negotiates v1, rejects a different wire version, and advertises session notices.
Reading a plan does not grant edit operations. MCP injection is provider-gated;
an adapter that cannot compose it with the selected runtime must reject it before launch.

### Live Session Notices

Notices are provider-neutral, fire-and-forget feedback scoped to an exact live
Session. The Runtime Host retains at most the latest 64 notices, with unique
client-owned identities; an identical active notice replaces its existing entry
with a fresh identity rather than stacking duplicates. Code and CRT show plain-text titles and optional details;
unknown severities receive neutral presentation. Severity never changes Turn,
permission or failure state. Notices are not chat entries, replay logs or durable
checkpoints. Fresh notices emitted during session/load remain visible; historical
related-session reads cannot resurrect notices.

Dismissal removes only the named notice from its owning Session and is idempotent.
Browsers reconcile the Host's state, including across reconnects and multiple views.
Failed or timed-out dismissal remains visible with an explicit error. A new runtime
starts without prior notices; stale dismissal IDs cannot affect new feedback.
Keyboard dismissal returns focus to the Composer or related-session controls while
preserving the draft. Delayed confirmation must not move focus again.

The next accepted user input automatically clears notices that existed when that
input was submitted. Prompt echoes or a successful non-cancelled response confirm
ordinary input; Steer uses its existing acceptance receipt. New notices arriving
after submission remain visible, including on late acknowledgement. Draft edits,
queued inputs, rejected or unconfirmed delivery, and agent-to-agent messages do
not clear notices. This presentation cleanup does not assert that a reported
condition has recovered.

## Ownership And Provider Boundary

| Owner | Responsibility |
| --- | --- |
| Config-local Runtime Host | Provider connections, exact process ownership, active operations and ordered transcript state |
| Farming Server | Authentication, lifecycle admission, durable requests and browser transport; replaceable controller of the Host |
| Provider adapter | Executable and Home policy, negotiated capabilities, native history and provider-specific normalization |
| Browser | Drafts, selection, disclosure and reading position; never execution or recovery authority |

Provider extensions must be versioned and negotiated. A provider name is not a
capability. Generic lifecycle and UI code consume normalized contracts, including
configuration, archive, Fork, child control and transcript policy. Unsupported
features fail explicitly. Cross-cutting improvements require equivalent acceptance
across supported providers.

ACP uses prepared, version- and integrity-pinned Farming-owned adapters. Existing
Sessions retain their exact launch identity; missing executables fail recovery
rather than selecting another one. Native Terminal has a separate executable
policy. Provider-specific constraints belong in adapters and, for Codex, the
[Codex runtime contract](codex-runtime.md).

The host and Farming-owned bridges use the ACP v1 SDK app API with its explicit
unstable entrypoint, preserving negotiated Fork, elicitation, system-prompt and
subagent fields. SDK package upgrades do not change the wire protocol version.
Prepared third-party adapters retain their own locked SDK dependencies; the host's
SDK pin must not override an adapter's independently reviewed protocol runtime.

A shared provider connection is scoped to canonical Project, Provider, canonical
Agent Home and launch identity, and requires independent multi-Session support.
Each Session retains its own configuration, permissions, workspace, MCP inputs,
Turn and recovery state. A Provider Session has at most one live owner within a
Host. Releasing one Session cannot stop another. Sharing cannot leak session
credentials or operational environment into the process-wide environment.

OpenCode runs one ACP process per Agent, even in the same Project and Home.
Its shell tools inherit the process environment, so sharing that process would
prevent the Farming CLI from identifying the calling Agent safely.

DeepSeek Harness (`dsh`) is an ACP-only provider: it launches `dsh --profile acp`
with one process per Agent bound to the workspace cwd and `DSH_HOME`, and does
not offer an interactive Terminal runtime. Because DeepSeek Harness advertises
`session/resume` without `session/load`, recovery preserves the Farming ACP
checkpoint when present and projects persisted `session[.vN].jsonl[.zstd]` logs
when resuming an external session without a local checkpoint.

GitHub Copilot (`copilot`) supports both Chat (ACP) and interactive Terminal
runtimes with runtime switching over the same `COPILOT_HOME` session store
(`session-state/<session-id>/{events.jsonl,workspace.yaml}`). Each Chat Agent
runs its own `copilot --acp --stdio --no-auto-update` process so tool and local
MCP subprocesses inherit that Agent's isolated environment, advertises
`github.com/copilot.interactive: true`, negotiates tool approval through the
native `allow_all` permissions config option independently of agent `mode`, and
uses native `_session/steering` when advertised.

Browser and Computer use the instance's shared capability services. Session
identity routes requests but is not itself authorization. Operational context
and bootstrap instructions do not establish the user's preferred language.

## Session Identity And Configuration

The [Provider Session identity contract](provider-session-identity.md) owns durable
identity and scope. Temporary startup identities cannot authorize History,
resume or Fork. Private workspace directories and MCP inputs survive recovery
without becoming ordinary browser inventory.

Provider Session and Agent Home defaults apply until the user confirms an
explicit override. Persist overrides by stable option identity, never display
label. Restore them after loading the Session. A missing saved model is not proof
of removal: retain it, warn and block Prompt/Steer until restoration or explicit
replacement. Other definitively unsupported options may drop only the incompatible
override with a warning; transport failure is not compatibility evidence.

Model choices may carry versioned per-model reasoning capabilities in
`_meta.farming.modelConfig` (version 1, `reasoningOptions` select choices). When
present, the shared model picker uses those choices for that model, including an
empty list; another model's current reasoning options cannot authorize a pair.
Providers without this metadata retain their advertised session-level controls.

Model and reasoning inventories come from the selected runtime and Agent Home.
Farming must not seed a model catalog, manufacture selectable rows from saved
preferences, or substitute static choices after discovery failure. Native launch
pickers query their native runtime on opening; ACP Sessions use provider-advertised
configuration. Discovery is bounded and failures stay explicit. Late responses
cannot populate another Home's picker. An inherited setting delegates to the
provider; it is not evidence of a particular model or reasoning capability.
Antigravity requires a native ACP runtime (1.5.5 or newer). Chat disables agy
telemetry by default with `--disable-telemetry`. Enabling **Allow agy telemetry
in Chat** in Plugins → Agent Homes lets new Chat processes for that Home follow
agy's own preference. Existing processes, Terminal and Farming's own telemetry
settings are unaffected. Chat launches `agy acp`
with the exact Agent Home and consumes its advertised models, thinking levels,
permissions and Session lifecycle directly. Farming does not parse `agy models`
or translate print-mode output into ACP. System context is appended through the
native ACP metadata contract. Unsupported runtime capabilities remain unavailable.
Chat can fork an idle Antigravity Session in the same worktree when the runtime
advertises Fork, load and close. The child owns its process and inherits the
source transcript. Native automatic review decisions and escalation details
appear in tool and permission details. Client MCP servers require agy 1.5.26+
to keep credentials out of saved conversations, and remote transports must be
advertised by the running server. agy 1.5.27+ accepts video and PDF attachments
as embedded resources. Audio follows the negotiated audio capability.
Startup and recovery reject older or unverified Antigravity executables before
opening a Session. At the adapter boundary, legacy saved reasoning settings map
to the native configuration identity and are checked against its current choices;
an explicit native setting takes precedence over its legacy representation.

New-Agent permission defaults are resolved by the backend at launch. The Config's
skip-permission default takes precedence over saved launch-profile defaults;
an explicit per-launch permission choice takes precedence over that default.
Browsers must not submit cached defaults as explicit choices. Changing the global
default does not change existing Sessions' permissions.

When a Provider advertises permission modes, initialization applies the resolved
choice to that Session before accepting input. Prefer the mode configuration
option and verify its returned value; legacy mode-only Providers use
`session/set_mode`. A missing advertised choice or rejected/unconfirmed change
fails initialization without retrying the mutation. The execution mode and the
Composer selection must agree. Saved Session overrides take precedence during
recovery, and later explicit mode changes replace the launch approval policy.
Providers whose modes describe reasoning or build/plan behavior retain those
settings; their native permission behavior or ACP client approval contract applies.
Permission defaults never mutate another Session sharing the same process.

When a native mode delegates tool approvals to ACP's client, the adapter may
expose a Session-local Full access policy in addition to the native modes.
The host must first confirm the delegating native mode, then approve each request
with `allow_once`; it never creates permanent allow rules or enables a global
skip-permissions flag. Native Auto and Manual remain distinct and keep delegated
requests interactive. Mode changes, native updates and checkpoint recovery use
the same configuration owner. A rejected or unconfirmed change cannot enable
Full access or be replayed. Existing saved Auto selections remain Auto.
Confirmed native permission changes also replace the saved Session override so
recovery cannot restore a superseded Full access choice. History replay alone
does not create a new override.

Accepted model, reasoning and Fast changes update only the requested new-Agent
Home defaults in the same Config, after verifying exact Home identity. Restoration
does not rewrite defaults. Session success with a failed default save is reported
as partial success, without replaying the mutation. Queued configuration applies
before subsequent input; only a confirmed applied model change creates a durable
transcript boundary. Initial model selection before the first input creates no
boundary. Later changes remain pending until the next input is sent; selections
between inputs coalesce into one boundary, and reverting to the previous model
removes it. Pending/applied state is checkpointed independently of history anchors;
compaction or incomplete replay cannot turn an unused choice into applied history.

Authentication required before the first Session keeps the initialized connection
and visible Agent when sign-in methods exist. Prompts remain disabled until the
provider confirms Session identity. Sign-in, failure and closing have bounded
outcomes; a late authentication result cannot recreate a closed Agent.
During authentication the provider adapter may identify advertised methods as
device code, host browser or host key. The key hint reports variable names and
availability from the running ACP process environment. Missing keys are marked
“Not configured”. Unrecognized methods keep the provider's own descriptions.
Request-scoped login prompts appear in the sign-in card even before a Session
exists. One-time codes stay out of transcript entries and checkpoints. Interactive
sign-in has a three-minute default deadline. Settling the request clears its
prompts. An explicit retry uses a new request identity and rejects stale replies.

## Turn And Mutation Semantics

Runtime state, Turn outcome and request admission are separate facts. One Session
orders conflicting Prompt, Steer, Cancel, configuration and child operations,
fenced by binding generation and exact Turn identity.

| Transition | Required evidence |
| --- | --- |
| New request → admitted | Valid identity, capability, content hash and in-memory admission within one deadline |
| Duplicate → existing operation | Same request ID and identical intent; changed content is a conflict |
| Admitted → executing | Current ownership at the provider-send boundary |
| Executing → settled | Provider outcome and the admitted notification prefix; input acceptance alone is insufficient |
| Ambiguous delivery → unknown | Preserve original identity and evidence; reconcile without automatic replay |
| Cancel → interrupted | Exact Turn settlement; stale completion cannot settle a newer Turn |

Queued follow-ups remain editable/discardable until admission. Live Steering is
available only when negotiated and the backend still owns a running, unsettled
Turn. Native completion disables Steering even before the response settles.
Uncertain writes never become automatic queue fallbacks. Late acknowledgements
cannot restore busy state after completion. Provider-initiated continuation Turns
use the same start/settlement rules as submitted Turns.

Steering transport belongs to the provider boundary. The common extension and
legacy Codex extension require their advertised capability. Antigravity's verified
native server uses concurrent prompts: an earlier RPC settles non-cancelled at
handover while the logical Turn stays active until outstanding prompts settle. A
protocol rejection before acceptance fails only that input; an internal failure
may own the Turn even before acceptance or echo. Non-cancelled predecessor
handover during a running Turn, ordered echo blocks (on versions that emit live
echoes), or a non-cancelled response for that prompt confirm the input once. A
cancelled response without acceptance does not replace the owner's result. After
dispatch, the admission deadline reports unknown while retaining the original
receipt for late confirmation; it must not restore the input as a retryable
draft. An unconfirmed steer or a partially echoed multi-block steer must settle
before another input can be sent, and accepted steers keep their echo slots for
the Turn so delayed legacy echoes deduplicate in order. Qwen's reverse input
drain is enabled only after an owning-session request proves support; pending
input is bounded, drained once, and withdrawn on timeout, cancellation or Turn
settlement before delivery. Waiting for either transport must not hold the Turn
control lock and block cancellation. Unknown delivery is never replayed as a new
prompt, and a queueing capability alone does not imply live Steering.

Provider-owned Turns have no Farming-imposed elapsed-time or output-silence
limit, across providers and root or child Sessions. Long tool execution remains
running until a provider outcome, explicit cancellation, or authoritative failure.
Adapters disable optional CLI turn time limits. Initialization, admission, control,
read and cancellation-cleanup deadlines remain bounded; an observation deadline
does not end execution, and a provider timeout must not be reported as completion.
Provider service limits and explicitly requested tool or goal budgets remain
independent of Farming's Turn lifetime.

Permission and elicitation requests have independent identity and validity.
Receiving a question does not suspend a Turn. Answer, decline, withdrawal and
request cancellation settle once; only the live pending set authorizes responses.
Questions remain in chronological history after settlement. Restored records
without a live resolver are read-only. “Later” collapses a question; it does not
answer or expire it. Unknown answer delivery is never replayed.
Question history retains the original field labels and their corresponding answers,
including the displayed choice labels. If an adapter delivers an answer through
a user message, its exact message identity links that receipt to the answered
card. Independent messages remain visible even when their text is identical.

When the provider delivers native child updates, Farming tracks each child's
parent and lifecycle independently of the root Turn. A child interaction can
remain answerable from the owning Agent after its root Turn completes. Farming
uses the live ACP request for the reply and attributes it to a child when the
provider supplies verified lineage or an exact child tool reference. A form that
only identifies the root is displayed there. A tool result can link to a child
transcript when its reported child belongs to the tool's session. Child observations
grant no control or history capabilities. OpenCode's legacy ACP peers can ignore
the client extension and continue using the existing protocol. OpenCode starts
its ACP process in the Project directory and receives each Session's working
directory through ACP.

### Chat Goals

The Host owns one Goal per live Session. Open its summary to read the full
objective and usage in a scrollable dialog. Completed records and shared views
are read-only. Goal control requires the exact Agent, Session, runtime epoch and
Goal revision. Usage updates preserve an edit. A change of objective, identity,
owner or status invalidates earlier edits and cancellation confirmations.
Only one change may be pending. Rejection leaves the draft available. On timeout
or disconnect, read current state without replaying the change.

The ACP [command list](https://agentclientprotocol.com/protocol/slash-commands)
can arrive before or after the Session opens. Only commands belonging to that
Session count. A skill named `goal` does not grant control. The Host publishes
the available actions in `goalControl`. A reported Goal without control support
remains read-only. Omission preserves the Goal, explicit null clears it and
malformed data cannot erase it.

| Agent | Negotiated behavior |
| --- | --- |
| [Codex](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/goal-extension.md) | AIR v1 `_session/goal` supports set, pause, resume and clear. A matching Session update confirms the change even when the request remains open. Editing a paused Goal resumes it. Pause and clear leave the current Turn running. |
| [Claude Code](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/docs/air-extensions.md) | With AIR set and clear only, pause clears the native Goal and retains the objective in Farming. Resume sets it again. Progress can reset. |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/goals/) | The read extension identifies the protocol. V2 control includes the Goal ID and revision and preserves pause on edit. The legacy hook uses the advertised command and clear operation. Pause retains the objective for an explicit restart. |
| [Qoder](https://docs.qoder.com/cli/goal-reference) | Requires the management subcommands. The Host verifies the provider's exact Session record without writing it. When set or resume explicitly reports an unavailable interactive view but saves an active Goal, Farming starts one work request. Qoder normalizes whitespace and replacing the objective can restart progress. |
| [Antigravity](https://antigravity.google/docs/commands/goal/) | The advertised `/goal` runs a request. Farming also tracks a manually typed invocation. Pause stops the Goal's foreground Turn. Resume sends the objective again. Review and mark completion manually. |
| [Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) | Use the advertised `/autopilot` objective only in a Session already using Autopilot and Allow All. Otherwise use a regular request with the existing permissions. |
| OpenCode, Pi, DeepSeek Harness and other Sessions without a supported extension | Farming manages the objective using an ordinary ACP request. |

For Chat Agents without native Goal control, a text Goal starts one ordinary
prompt. Farming tracks the objective, with no automatic loop or inferred success.
Pause and cancel can interrupt only the Turn started for that Goal. Paused edits
stay paused. Resume sends the current objective once. Users can mark a settled
Goal complete. Session recovery retains Farming objectives paused and never
starts work on its own. Provider updates take precedence. Completion retains
one transcript record with reported usage. A Goal containing attachments or
references uses this path too. The original context travels with the first
request. Resume uses the same Session and does not resend the attachments.
Terminal input retains the provider's existing command or text behavior.

## Transcript Protocol

The Host reduces typed provider history and live events into one ordered stream.
Text, tools, patches, media, permissions and related-session evidence remain
structured. Provider-specific text heuristics stay at the adapter boundary.
Reducer entry IDs identify chronological segments; a provider message resumed
after an intervening entry must not overwrite that earlier segment.

Adapters distinguish message deltas from cumulative snapshots and preserve native
message boundaries. Final results reconcile with streamed text: an echo is not
repeated, an extension contributes its suffix, and a distinct final answer remains
visible after progress. Contradictory snapshots fail explicitly.

Independent native replies remain distinct even when their text is identical.
After a complete Turn settles, an earlier text-only reply or thought exactly
matching its text-only final reply uses a collapsed, labelled disclosure in Chat.
It keeps its original position, identity, full body and copy action; thought and
reply labels remain distinct. This presentation applies across Providers and
related-session previews, without changing native history or backend events.
Live output, truncated bodies, incomplete history pages, media and input/Steer
boundaries cannot establish a repeated response. Expanding the disclosure reveals
the original.

The reducer reconciles first input echoes against the latest ordinary user input
only while it is a live, unsettled admission without a native message identity.
Intervening output or Steering does not break matching. Expected wire blocks are
consumed in order once; adapters may recognize exact known command transformations.
Preserve the original rich input. Bound identities reconcile subsequent chunks;
distinct identities, exhausted echoes and settled inputs remain separate.
Checkpoint restoration does not rearm content-based first-echo matching.

Standard compaction updates and summary chunks share one entity per compaction
identity and preserve its original timeline position. Summary snapshots replace,
chunks append, omission preserves and explicit null clears. Rich summary content,
failure details and cancellation survive checkpoints. Provider-specific compaction
markers normalize to this contract; retry status remains visible until cleared or
the Turn ends. Neither event is an assistant answer.

Native terminal output is distinct from client-created terminals. Consume its
declared metadata channel with the provider's append/replacement semantics, retain
bounded output and exit evidence, and never grant process controls to display-only
terminals. Terminal identity cannot change within a tool call. Tool detail and
transcript projection use the same retained output. Reconcile mirrored output
before retention and preview budgets; unrelated tool content stays structured.

Provider child-event envelopes normalize before transcript or permission routing.
A parent envelope does not make child output a parent answer. Validate the child
identity, announced parent and reported depth, retain the association, and route by the actual
child Session. Observation metadata does not grant child cancellation or remote
history access; permissions keep their original child ownership.

- Checkpoints identify Agent, Provider Session, runtime epoch and revision.
  Deltas require that identity and the exact previous revision; gaps, resets and
  identity changes require a new checkpoint. Stale results cannot publish.
- Reads declare their covered range. Older pages do not advance the live-tail
  revision, inherit current Turn status or become a live delta baseline. The
  browser retains a bounded contiguous window; Return to latest reads a checkpoint
  when the tail was evicted. Mixed-version historical pages are not an atomic snapshot.
- The Host bounds projection before cross-process transfer. Large tool/media
  content uses immutable, identity-bound paged reads; cursor offsets must be
  contiguous. Expiry, capacity, disconnect and identity changes terminate reads
  explicitly. Raw provider entries are not an unbounded browser payload.
- Visible panels share reference-counted revision interest. Slow consumers retain
  the latest checkpoint marker, not an unbounded event queue. Reads are single-flight
  and coalesce newer revisions without waiting for the provider to become quiet.
- Prepared projections and retained views are bounded and fenced by complete
  identity, including projection revision. They accelerate the same authoritative
  read path. Cached controls require a fresh read before becoming actionable.
- Native Agent history, read through ACP, owns conversation content. Routine
  checkpoints store Farming metadata (provenance evidence, Fork/model boundaries,
  pending configuration and patch decisions), not a second full transcript.
  Preserve input evidence only where provenance verification or native media
  omissions require it. A full snapshot is reserved for an explicitly retained
  offline side-chat view or an in-memory Fork transfer. Reconnection always uses
  authoritative provider replay; a legacy checkpoint cannot authorize skipping it.
- During a runtime switch, the live ACP Host can fill in missing turn timings
  and edit diffs from bounded memory for the same Home, Session and directory.
  The ordered input prefix must match. Diffs also require a matching completed
  edit ID and input. Native diffs take precedence. Eviction or a Host restart
  leaves only what the provider can replay.
- Prompt and Steer dispatch and acknowledgement never wait for checkpoint or
  Agent-state persistence. In-memory state owns ordering and deduplication;
  background snapshots coalesce updates and cannot roll back a newer live state.
  Persistence failures are diagnostic, not provider delivery failures. After
  abrupt process loss, missing or stale admission evidence remains unresolved
  and must never cause automatic replay.

Read deadlines and finite retry budgets end in visible read errors with explicit
Retry. Retry reads state; it never resends a Prompt. Identity changes quarantine
old content immediately. Valid partial content remains readable while settlement
continues, with a read error if it cannot finish.

## Related Sessions And Fork

Each explicit Side Chat creation uses the existing Fork admission and retains its
own child identity under the durable parent Session. It inherits context, not authorization to continue the
parent's task. Parent and child own independent drafts, controls and Turns.
Opening or closing a pane changes observation, not execution. The pane opens
immediately with its captured quote and an editable preparation draft while the
provider prepares the child. Sending waits for the child's durable identity.
Completion atomically transfers that draft; closing or navigating away fences late
presentation and never cancels or repeats the Fork. Preparation requests retain
an idempotent request identity for explicit reconciliation after timeout or reload.
Repeated activation while pending observes the same request. Errors retain the
draft and offer a bounded result check, without automatically replaying creation.

Goal and current plan take space between the transcript and composer.
Chat groups browser previews behind one toolbar control. Opening, closing or
updating that list does not resize the transcript or move the composer. The activity area scrolls when content exceeds
its height limit, keeping the transcript and composer independently usable.
Goal and plan state comes from that pane's transcript.

Native child IDs and capabilities are fenced to their immediate parent runtime
generation. Associations precede child traffic and cannot change ownership.
Only authoritative child evidence settles a child: parent completion/cancellation
and unknown activity cannot synthesize child outcomes. Fresh bounded inventory
is used when negotiated; unavailable inventory is an error, not an empty list.
History reads verify ancestry and do not start, load, resume or cancel Sessions.
Standard child-session associations supply sidebar identity, without generating
Chat activity rows. Chat collaboration shows actual activity and communication
events; an empty feed has no heading. An association or completed tool does not
prove child activity.

In Chat, a registered child with readable history can be opened from its name
or session ID in assistant text. Names must resolve uniquely within the parent
runtime. The link shows the child's confirmed work state when available.
Unknown activity keeps the history link usable and clears its activity indicator.
Sidebar activity rows require a recognized status and readable history.
Paused, cancelled and interrupted children use a neutral status in navigation
and in the detail header. The docked view shows the child's status beside its
name. A failure uses the shared error appearance and displays available
specific error details once. When the child supports stopping, the stop
action uses the same control style and icon as command stops.

Related history is bounded by turns, items and bytes, with identity-bound cursors.
Presentation segments must not trim an already bounded provider page again.
Native children keep one identity across resumed Turns; stale output from an older
Turn cannot change the new one. Quoting child content appends to the parent's
draft and never sends it automatically.

Fork requires a proven stable conversation boundary. During an active Turn it is
allowed only when the adapter can fork before that Turn without interrupting it
or copying partial output. The child must load in its own Agent environment;
a distinct Session ID alone does not prove isolation. Definitive creation failure
permits exact cleanup; uncertain launch retains the child for reconciliation.
Restart does not replay a pending Fork or guess missing ownership.

The child owns a durable inherited-history boundary. Recovery verifies the ordered
user-input prefix before rebinding it to replayed entries. Missing/compacted
history exposes an unavailable boundary instead of moving it or guessing.

Idle Side Chats may release their runtime after five minutes, or one minute
without explicitly attached supervision; release rechecks idleness. Active work,
pending input and native child activity prevent release. History remains retained;
an explicit new message resumes the Session without replaying old input.
Parent archive includes owned Side Chats and proven native descendants. Failure
or incomplete inventory blocks success. Parent stop releases exact owned children
and Resources; an unavailable parent rejects child input. Concurrent child deletion
settles before parent cleanup continues. An already removed child satisfies release;
a remaining child with unproven cleanup blocks the parent operation with a durable
error instead of leaving it pending.

## Delegating work from Chat

Inside a live Farming Chat, `farming spawn --id KEY --title TITLE --task TEXT`
creates a child using the current provider unless a different Chat command
is supplied after `--`. Optional `--icon provider`, `--icon <emoji>` (a single
native emoji), or `--icon auto` selects the delegated child's icon without
altering its title or prompt; omitting `--icon` keeps the default slot icon.
Use a stable key for retries. Reusing a key with a
different task or icon is rejected. `--independent` keeps a standalone launch.
Terminal, taskless and ephemeral launches retain their existing behavior and do
not accept `--icon`.
Unless an explicit permission choice is supplied, spawned children follow
Farming's default skip-permissions setting and inherit full-access permissions
from a full-access parent.

The user can stay in one conversation. The sidebar groups work by its
immediate parent and retains each sibling's icon (including any persisted
`--icon` choice) through edits, progress reports, and recovery.
Children can delegate one level deeper. A tree shares five execution slots.
A waiting lead yields its slot. When a parent finishes its turn, Farming
groups ready results into a continuation for that parent. No browser needs to
stay open. The parent checks `farming children --json` and the deliverables,
then chooses an action on a direct child.

- `farming children send ID --revision N -- TEXT` queues changes in the same Chat.
  The receipt marks `delivery: "queued"` along with `executingRevision` (when an earlier
  revision is still running) and `queuedRevision`, without claiming the follow-up has
  already been dispatched.
- `farming children accept ID --revision N --through S` acknowledges the reviewed
  attention sequence and archives the verified idle child. Only its matching
  runtime claims are released. The parent still verifies and closes the cards.
- `farming children stop ID --revision N` stops the branch. Human takeover
  ends automatic management of that branch.
- `farming parent report -- TEXT` lets a running delegated child send a one-way
  progress update to its original direct parent using its trusted Agent identity.
  It queues when the parent is busy, returns immediately so the child can continue
  without waiting for a reply, and is delivered with a distinct child progress
  envelope that never impersonates the human user, auto-accepts, or ends the child
  task. If the child reaches `review` or `blocked` while the parent is still busy,
  undelivered same-revision reports remain visible in `farming children --json`
  alongside the final delivery (without a duplicate wakeup) until accepted, stopped,
  or superseded by a newer revision. Stale, stopped, or taken-over children cannot
  send reports, and pending unsent reports are cleared on stop/takeover.

`farming children --json` exposes real live runtime state (`runtime.state`,
`backgroundCommands`, `pendingPermissions`, `pendingElicitations`, `scheduledTasks`,
and `nextWakeAt`), executing vs. queued revisions (`executingRevision`,
`queuedRevision`), and real capabilities (`capabilities.supportsSteer`,
`capabilities.canSteer`, plus top-level `availableSlots`, `remainingDepth`, and
`maxParallel`) without inventing synthetic capabilities or guessing failure causes.
Delegation commands include a concise `next` hint when action or non-polling waiting
is needed.

After ten minutes without a new reply or a change in tool status or output,
Farming wakes the direct parent to check running work. It groups due reminders,
rechecks when the parent is free, and repeats at most once per child every ten
minutes while silence continues. `farming children --json` exposes `quietForMs`
for monitored turns. Usage, reasoning and replay do not reset the clock.
Queued work, scheduled waits and requests for human input are excluded.
A quiet command may still be working. The parent decides whether to intervene,
and normal result delivery continues independently.

The Config journal persists intent before dispatch. Recovery reconciles
outstanding requests against their original sessions and prompt receipts.
Uncertain delivery, a new revision, a pending decision or a newer result
requires inspection before acceptance. Terminal state is visible to the
parent even if the browser or runtime restarts.

## Agent Communication And A2A

The shared Agent instructions default to independent work. Peer contact requires
user-requested communication or a concrete current dependency, blocker, or verified
concurrent conflict needing that recipient's action or answer. A shared repository,
host, file, or past task does not establish that need. A live process (`status:
running`) or Agent Card is not evidence of active work; inspect current `chatTurn`
state and verify resource ownership when relevant. Idle, completed, stopped, and
stale Agents should remain undisturbed without that specific need. Unknown activity
does not justify a precautionary message. Independent work continues; an unresolved
blocker is reported to the user.

Necessary requests carry current evidence and a specific action or question.
Informational messages and acknowledgements do not authorize new work or reciprocal
requests. Follow-ups require a material change or an unresolved necessary question
and a read of the original outcome. Main Agent monitoring follows the same policy
and ends when the relevant dependency resolves. This is a model instruction policy,
not a transport prohibition on authorized requests to idle live Chats. Acceptance
must distinguish speculative disk warnings to completed Agents, independent edits
to a shared file, and acknowledgement loops from genuine current resource conflicts
or user-requested contact.

Source attribution is trusted protocol metadata, separate from message content.
Composer and Host hashes bind it to the request. Text, outgoing-tool success and
quoted envelopes cannot establish receipt, sender identity or child ownership.
The runtime adds a model-visible peer envelope, preserving the human's existing
authorization; known echoes do not create duplicate messages. History restoration
requires a trusted checkpoint and the complete verified input prefix.
An unmatched trusted prefix survives subsequent checkpoints independently of the
replayed transcript. Provider adapters must remove their injected instructions
from replayed user input so recovery compares the original admitted content.

| Contract | Meaning |
| --- | --- |
| Transport | Official A2A SDK embedded in the existing backend; authenticated JSON-RPC at `/api/a2a/agents/:agentId` under the configured base path |
| Capability | Text SendMessage, GetTask, ListTasks, status/result streaming, resubscription, exact running-request cancellation and protected Agent Card; push notifications, arbitrary media and Task continuation are unsupported |
| Identity | Local Agent credentials; external owner-issued grants scoped to exact recipients and expiry, separate from owner credentials |
| Delivery | New requests require a live recipient Chat and a live source for local sends. Each busy recipient has its own FIFO queue. Waiting for a turn, approval, user input, lifecycle change or submission to finish does not consume the admission timeout or block human input. Dispatch checks the original Session and starts a separate Prompt. |
| Completion | The correlated final assistant text completes the Task, not input admission or a notification summary |
| Recovery | Farming deduplicates by caller and message ID within a Config and rejects changed intent. After restart, only unclaimed queued requests resume against the original recipient Session. Uncertain executions are never replayed. |
| Follow-up | New Task with one `referenceTaskIds` reference; same-direction follow-up or reverse reply requires the original participants and exact Sessions; no reopening completed Tasks |

SendMessage waits for a terminal or interrupted outcome unless
`configuration.returnImmediately` is true. Observation is bounded to 60 seconds;
a timeout or disconnected stream does not cancel or replay execution. Streams
start with the authoritative Task snapshot and publish status changes and final
result artifacts, not provider thought/token deltas. Reconnect by querying or
subscribing to the original Task. Credentials are revalidated during observation.

ListTasks exposes only the caller's requests to the selected recipient, with
bounded pagination and context/status/time filters. Artifacts require explicit
inclusion; history can be trimmed. A Task represents one request and its result,
not a workspace TODO or scheduler entry.

Canceling a queued request removes it from the queue without interrupting
the recipient's active turn. Once
dispatched, cancellation targets the original Host prompt's binding and turn
handle. Dispatched requests without a provider-owned turn, unknown outcomes and
settled work reject cancellation to protect newer turns. An
acknowledgement alone is insufficient: only the correlated canceled receipt
establishes canceled status. Proven execution failure (including a recipient
stopping or replacing its session while queued) becomes failed. Ambiguous
dispatch remains unknown.

GetTask may resolve unknown outcome only from the original settled Host receipt
matching binding, Session and request hash. Lost/replaced Host evidence remains
unknown. Authorized callers can read saved results after a recipient stops.
Revocation prevents future access, including result reads, without cancelling
accepted work. A peer ID remains the same principal across grants.

Session launch credentials use `FARMING_COMMUNICATION_TOKEN`, excluded from
shared process environments, and expire after 30 days; relaunch obtains a new one.
External grants default to 24 hours and allow at most 30 days. Tokens are returned
only at issuance; storage retains digests. `FARMING_PUBLIC_ORIGIN` supplies the
advertised endpoint origin when configured (required when a reverse proxy changes
the public scheme or host). Otherwise Agent Cards use the authenticated request's
origin rather than a loopback address.

The initial journal retains at most 1,024 requests / 32 MiB per Config and does
not silently evict deduplication evidence. Capacity exhaustion is explicit.
Text input/output is bounded to 64 KiB; at most 32 requests execute concurrently
per Config, and each principal has 120 protocol calls/minute including polling. At most eight protocol requests remain open per principal,
with a Config-wide limit of 128.

`farming message send` requires `--id`; `get` and bounded `watch` retrieve results,
`list` finds caller-owned requests, `subscribe` emits bounded status/result events,
`cancel` targets the original running request, `--reply-to` links a new request,
and `card` reads capability. Owners manage
external access with `message grant`, `grants` and `revoke`. The recipient's
final answer returns automatically. `farming send` retains raw Terminal semantics.

External A2A access is an optional built-in plugin, disabled by default. Owners
open Plugins → Farming → External Agent access · A2A to enable it, select a live
Chat Agent and create a scoped, one-time credential. CLI grant issuance also
requires the plugin to be enabled. Incoming messages use the existing Chat
transcript with external source attribution; there is no separate Agent messages
dialog or human send-on-behalf form.

Disabling blocks external requests and ends existing external observation without
cancelling accepted work. Grants remain stored; reenabling restores unexpired,
unrevoked grants. Internal Agent communication is independent of this switch.
See the [extension model](extension-model.md#external-agent-access-a2a) for ownership
and recovery contracts.

Incoming Agent messages align left, with the avatar before the bubble and the
sender's current Session title above it. Human messages align right. Title lookup
and navigation require an exact Provider/Home/Session match for native messages
or an exact sender Agent ID and Session key for local Farming messages. Unmatched
and external senders keep a plain recorded label. Each delegated request records
the parent's title at dispatch and reuses it during recovery. If a local sender has no saved
name, show “Agent” in place of its internal address. Renames leave recorded names,
timestamps and message IDs intact. Clicking a source selects it without resuming execution.
Native encrypted receipts show unavailable readable content, never ciphertext or
sender-side reconstruction. Outgoing native collaboration is a chronological
activity feed: send success is neither a read receipt nor task completion. Outgoing
messages share the Turn's Worked disclosure. During execution its collapsed summary retains the
message count and compact message rows. After successful settlement with a result,
only the count and unresolved delivery statuses remain; opening Worked restores
the messages in timeline order. Each row starts with the target Agent's
assigned collaboration icon (stable by Session identity), followed by its name and a single-line, ellipsized preview. Markdown
is parsed into readable text before clipping. Rows toggle their own message detail
without expanding the entire Worked group; keyboard activation follows the same
path. Status counts are secondary tooltip details. Whole-group expansion reveals
the chronological messages and their outcomes. Disclosure is local presentation
state; no send is replayed and full message reads remain lazy and bounded.
The transcript owns status transitions and replay; disclosure state is presentation
only and never retries or cancels a send.

Receiver-owned input is visible even when the provider supplies no sender identity.
Adapters normalize complete native inputs into the shared session-message path with
`_meta.farming.messageRole: "user"`; they reuse history content conversion for live
input. Native message IDs upsert snapshots, while different IDs retain identical
text as separate messages. When a provider returns the submitted client message ID,
the adapter uses it as the input identity so native snapshots and local Steer
acknowledgements converge regardless of arrival order. Acknowledgement promotes
an earlier echo in place, preserving its entry identity; retries do not resend
the input. An admitted local echo preserves its original body and
trusted attribution. Matching an unbound active input or a verified history prefix
compares the complete ordered body; inline image/audio bytes and MIME type remain
significant, while local attachment path/URI metadata does not. Locator-only
attachments are not treated as equal without content evidence.
Input during an active execution does not complete that
execution. Missing attribution never authorizes dropping the body or inventing a
sender. Live, replay and checkpoint recovery must preserve these properties for
every supported Chat provider; protocol fixtures do not replace real-provider
acceptance.

## Handoff To A New Agent

Handoff creates an independent coding conversation in the confirmed source's
workspace using the chosen Provider and Home. It does not stop/archive the source
or migrate native state. Shell is not a source or destination.

Handoff remembers the user's last explicit Chat-or-Terminal choice in the browser,
scoped to the instance's origin and base path, across destination changes, dialog
reopening and reload. With no valid saved choice or unavailable browser storage,
Chat is the default for a destination that supports it. Terminal-only destinations
retain Terminal without overwriting that preference. Handoff never rewrites the
Provider's ordinary New Agent default, and ordinary creation does not overwrite
the Handoff preference. This is selection intent, not proof of runtime capability.

The initial prompt identifies native source records, asks the destination to read
before responding, preserve the user's language, state its understanding and wait.
Those records are background, not permission to continue work, and remain mutable
native history rather than a promised full-context snapshot. Unreadable records
must be reported. Trusted handoff presentation metadata survives replay only
through the verified input-prefix rule; text alone never establishes provenance.

Creation and initial input use existing identified admission. Duplicate intent
joins the recorded result; changed intent conflicts; uncertainty never replays
input. Closing the dialog does not cancel admitted creation. A delivery failure
retains the created Agent identity when available. Terminal delivery follows the
shared paste-and-submit contract. Launch defaults are backend-owned; unsupported
Chat startup never silently becomes Terminal.

## Lifecycle And Recovery

| Event | Required outcome |
| --- | --- |
| Compatible Server connection loss | Reattach the existing Host and recover authoritative state; healthy Sessions and active Turns remain owned |
| Host/adapter loss | Prove old-process ownership, restore exact Session/private scope and overrides, reload history; unresolved execution is failed or unknown, never replayed |
| Full stop / `npm restart` | Hard-kill the complete selected Farming-owned process set, including Host and providers; start a fresh generation |
| Chat/Terminal switch | Reject active Turns; prove resumable identity and release ownership before replacement; restore the original runtime if target startup fails |
| Archive | Serialize with resume and other exact-Session lifecycle mutations; confirm provider archive before removing membership |

Server-only reconnection is failure recovery, not a second intentional stop mode.
Ordinary startup must not replace an incompatible Host owning live Sessions.
Missing bindings schedule exact cold recovery; one unavailable runtime family
cannot block Server readiness or unrelated Terminal/Files functionality.
Cold recovery materializes inventory first and prepares Sessions with bounded
parallelism without changing membership order. Recovery itself is not Agent activity.

Fork admission rejection before any child effect is a terminal failure, including
missing bindings, concurrent mutations, unavailable capabilities and stale revisions.
This proof survives Host RPC and releases the source lifecycle admission. Repeating
that request returns its saved failure; a fresh request may attempt admission again.
Recovery settles the exact legacy revision-rejection record only when no result,
worktree checkpoint or matching child exists. Interrupted or uncertain Forks retain
their reconciliation requirement and are never automatically replayed.

Controller callbacks settle only on their matching result, disconnect or deadline.
Transport acceptance/backpressure is not callback completion. Controller changes
invalidate prior callbacks and reservations; detached sockets and stale bindings
cannot publish. Uncertain results are never retransmitted through another connection.

Live archive uses the negotiated provider connection when supported, including
submitted but unfinished Sessions. Failure cannot fall back to another mutation
process. Explicit retry reads authoritative history before deciding what remains.
Unsubscribe alone is not proof that a provider released its writer.

## Presentation And Acceptance

Desktop Chat offers a horizontal-expand icon immediately before Chat and Terminal
in the existing view controls. It toggles the centered reading column to the
current pane's available width, retaining 24px side padding and the sidebar.
This browser-local preference defaults to standard width and survives Agent
switches and reloads; it applies to main and related Chat panes, independently of
provider or runtime work. Compact layouts hide the control and retain their
normal geometry without discarding the preference. The horizontal arrows remain
distinct from the existing four-corner fullscreen control.

Width changes capture visible reading blocks before reflow and restore their
viewport offsets afterward; readers following latest remain at the tail. They
preserve drafts and editor/session identity. Storage failure retains
the in-memory choice without blocking the control. Chat tables size columns to
their content, keep code identifiers and numeric tokens intact, and scroll
horizontally within the table when necessary instead of widening the page.

Chat shares [Composer](composer-input.md), [UI design](../../development/ui-design-protocol.md)
and [interaction](../../development/ui-interaction-protocol.md) contracts. Keep
conversation progress readable, detailed evidence reversible and live activity
compact. Elapsed time and grouped tool summaries follow the workspace language, including in restored history. User disclosure and history-reading intent survive updates and settlement.
While a Turn is active or its history is partial, progress stays visible in the
compact flow. When a post-Steering segment emits reasoning and tool actions without
intermediate assistant prose, its first and latest reasoning entries stay directly
visible in chronological order alongside collapsed action groups, and live activity
falls back to a single-sentence summary of plain-prose thoughts when no bold heading
is present. Once it settles with a final answer, collapsed activity hides
commentary, tool evidence, accepted steering, settled questions and Agent messages
together. The initial request and final result of each Turn remain directly visible,
whether the request came from the user or another Agent. The disclosure summarizes
only intermediate steering and Agent messages; an initial peer request retains its
source beside its visible input and is not counted as process activity. Only questions in the authoritative live
pending set remain actionable and visible outside a collapsed result. Steering
acceptance does not imply a separate answer or that the instruction was fulfilled. Explicitly expanded activity retains
its ordered contents across settlement. Interrupted or missing-answer Turns retain
progress and expose failures outside the disclosure. These rules also apply to
related Sessions and restored history, without changing stored messages. Disclosure
changes are browser-owned and never send, retry or cancel input. A failed or unknown
delivery remains owned by input admission, not by result folding; late incoming
messages cannot establish completion of another execution.
When accepted Steering splits a streaming assistant message, presentation joins
fragments with the same explicit native message identity, kind and phase before
rendering Markdown, keeping the Steering inputs after that message. Links, code
blocks and tables therefore remain whole. Joining never crosses a different
message, tool, Turn or other activity boundary, and never guesses a missing
identity. Stored event order remains authoritative; live updates and restored
history use the same presentation rule.
An activity disclosure exists only when it has renderable intermediate entries;
an input/result pair alone never creates an empty disclosure. Its summary counts
and expanded contents refer to the same intermediate activity. Folding does not
change Turn boundaries, result attribution or provider execution state.
Accepted input may reveal latest content; background updates, pagination and
layout changes must not force that navigation. When Sticky turn prompt
(`stickyTurnPromptEnabled`, enabled by default in Settings → Interface) is active,
an appended human turn while following latest temporarily reserves space on send,
leaving the previous reply's tail visible. The reservation accounts for the
rendered sticky overlay and trailing queued-input flow. Manual scrolling shrinks unused space
below the viewport without moving the reader; leaving and re-entering Chat uses
natural content height. The jump-to-latest control indicates actual content below
the viewport, not empty runway, and remains available when history paging excludes
the live tail. Scrolling past a turn's inline user prompt pins a compact summary
of that turn's user message at the top of the viewport; clicking it returns to
the turn start. On phones the summary occupies a single line and leaves the
adjacent transcript visible and available for touch scrolling. Read failure
and execution failure remain visibly distinct. Startup is not an active Turn.

Turn failures show their category and original provider reason outside the activity
disclosure, alongside any partial answer. The backend classifies the complete
provider error, including structured details; exhausted usage allowances remain
distinct from short-term rate limits and billing failures. Usage-limit feedback
identifies the Agent's account as the scope to check, retains provider reset-time
instructions without inventing a timezone, and never automatically retries work.
Unknown errors retain their original reason. Sidebar Agent previews expose the
current authoritative Turn failure without requiring activation.
Composer failure feedback keeps its heading, reason and optional recovery action
in separate slots. Long reasons wrap; compact layouts scroll the feedback within
its allocated space while keeping the input and toolbar unobscured.

User-message image attachments share the bubble's available content width.
Adjacent previews shrink proportionally within their columns before another row
is needed; they must not overlap or clip. Opening the full-size viewer remains
available.

In Chat replies, image references in prose retain clickable labels. The previews
appear together below their paragraph in reading order and share one full-size
viewer. A single image on its own stays inline. A failed thumbnail offers Retry
in place. Each activation reloads that image at its original URL without opening
the viewer, polling, or resending the message. Workspace version changes still
refresh affected images automatically. Embedded audio and video (`![alt](path)`)
and authorized audio and video resources render inline players with
byte-range streaming without autoplaying, pause when leaving the Chat, and
release media requests on unmount. Clicking a local video link opens a compact player
over Chat. Enlarge it or return to the small player without losing playback position,
or open the video in Files. Other file links, including audio, open on demand.
Audio cards show the filename, format, playback position and duration. The
menu offers a copy of the file and, for local files, its actual workspace path.
Video retains the browser's native controls.

Rich content uses safe Markdown and bounded media/render paths. Source is preserved;
untrusted HTML does not execute. Streaming, settled and interrupted content have
explicit states. During streaming, inline links and images with an opened destination
remain hidden until the destination closes, including inside table cells; growing
URLs must not affect table width. Settlement or interruption reveals any unfinished
source. Code spans and completed links retain normal Markdown behavior.
Commentary and earlier answer segments use their owning Turn's rich-content phase,
just like the final answer; an activity item's completion label does not close its
Markdown stream. Unclosed Mermaid fences retain a stable generating placeholder
until closure, or an incomplete placeholder on interruption. Closed diagrams render
without waiting for the Turn to finish and remain mounted as later prose arrives.
Measuring a diagram must preserve the workspace height, including when reopening a Chat.
Only the current render revision may publish; failure has a
bounded render-only Retry. Viewers preserve reading/zoom intent and share focus,
Escape and background-isolation rules. Render retries never replay Agent work.
Fullscreen diagrams open with dragging enabled; Fit and Actual size preserve the
chosen drag mode, and closing restores the inline view's zoom and drag mode.

Acceptance covers identity/Home isolation, negotiated capability, ordering,
deduplication, cancellation, late results, reconnect and hard loss; compares live
projection with authoritative snapshots; and exercises pagination, large payloads,
Fork/child isolation and source attribution. Verify composed desktop/compact
interfaces in Light, Dark and Paper. Real-provider smokes are isolated and
low-volume; deterministic fake providers cover routine failure sequences.
