# Farming Computer Use (Experimental)

> Chinese version: [computer-use.zh_cn.md](./computer-use.zh_cn.md)

User guide: [Computer Use (experimental)](https://zhuwenzhuang.github.io/farming/en/experimental/computer-use).
This document remains the lifecycle, ownership, isolation, and acceptance contract.

Computer Use is an optional capability for seeing and operating a full desktop:
applications, native dialogs, mouse, keyboard, screenshots, and accessibility
information. Browser remains the structured webpage and DOM capability.

## Desktop Targets

- **Local Desktop** means the host's existing graphical desktop and requires a
  continuously verified native driver and single control owner.
- **Desktop in Docker (Experimental)** gives an Agent an independent Linux desktop and is the
  supported target when the required container runtime has been explicitly
  prepared.

Farming shows only targets backed by a working, verified runtime. Missing
prerequisites remain explicit rather than producing a low-quality fallback.

The Docker image pins the desktop OS separately from the Computer Driver.
Preparation downloads the pinned official Linux Driver for the Docker image's
architecture, verifies its archive and executable digests, and atomically
publishes it in Config-scoped immutable runtime storage. Every Desktop mounts
that verified runtime read-only; the Driver embedded in the image is not a
fallback. Capability reads verify current image and Driver readiness without
downloading. Missing content remains unprepared, while corrupt content fails
explicitly. Concurrent preparation verifies one published winner, and a partial
staging directory after abrupt loss is never accepted as a runtime.

Existing Desktops without the exact pinned runtime mount must close their
Browser lease and be recreated through ordinary ownership-checked lifecycle
operations. Runtime or permission replacement retains an already valid mount;
stop/delete removes the exact Desktop, not its immutable Driver cache.

## Ownership And Lifecycle

An Agent owns at most one Desktop in Docker and its exact runtime. Different
Agents do not share the desktop Session, credentials, profile, or private
endpoint.

- Chat/Terminal and permission replacement retain the Desktop.
- Stopping or archiving the Agent deletes its exactly owned Resource and container.
- Deleting the Agent removes the exact Desktop it owns.
- A Browser using the Desktop must release its lease before the Desktop stops.
  If stop or delete begins during Browser startup, the pending acquisition fails
  before granting a lease; it cannot return a connection the queued stop will invalidate.

An isolated Browser's private CDP relay serves a bounded number of independent
concurrent connections, so an existing automation connection cannot block
Viewer input. Disconnect or upstream failure closes only that client's pair of
sockets. Stopping the owning Desktop ends every relay connection.

The isolated container's managed Chromium explicitly uses ANGLE with the bundled
SwiftShader OpenGL ES driver for CPU-backed WebGL2 without a host GPU; this
software JIT stays inside the Desktop's existing isolation, authentication and
control boundaries and does not change system Browsers or enable an automatic
WebGL or terminal-renderer fallback.

Chat/Terminal replacement changes the runtime Agent identity. The lifecycle
owner holds the old Agent's Browser and Computer Resources while no live Agent
record exists, then transfers those exact Resources to the registered
replacement before ending the switch. If neither the requested replacement nor
the original runtime can be restored, the hold ends and ordinary orphan cleanup
removes the Resources. After abrupt Server loss, the persisted replacement
lineage and exact Project workspace recover an incomplete ownership transfer;
an ambiguous lineage fails closed without deleting the Resources.

Farming verifies exact ownership before destructive actions. The Viewer is
served through the authenticated Farming boundary rather than exposed as a
public desktop endpoint.

If Docker authoritatively reports that the persisted exact container identity
no longer exists, recovery clears that stale runtime identity. An active
Resource becomes stopped and may create a fresh owned container on its next
start; ordinary lifecycle cleanup removes an inactive or orphaned Resource.
Any existing container with mismatched identity or ownership labels still
fails closed.

The Resource owns one named driver session identity and its capture context. Inside
the Resource's serialized action queue, Farming idempotently refreshes that
exact session before every session-capable tool call, including an explicit
`start_session`. Caller-supplied session identities cannot replace it, and the
retired session-wide `capture_scope` field is removed. Window and desktop
modality is selected by each tool's target rather than an immutable session
policy. Window observations and their later actions share the same capture
context across finite CLI connections; an idempotent refresh preserves that
context. An unread or stale window remains an explicit rejection, not a hidden
observation or retry. Driver rejection codes and safe reasons survive the HTTP
and Agent CLI boundaries. A refusal proven to precede input reports
`actionStarted: false`; an unknown process failure never invents that proof.
If the preflight refresh for another tool fails, that requested tool has not
been sent. Farming exposes this fact through the HTTP and Agent CLI
error envelope. A transient refresh transport failure is retryable;
deterministic runtime failures remain explicit. An explicit `start_session` is
itself the refresh, so its delivery may be uncertain, but the operation is
idempotent and safe to retry after a transient failure.
Queue wait, refresh, the Driver call, and screenshot extraction share one
request deadline shorter than the Agent HTTP transport timeout. Expiry before
the original tool is sent is reported with `actionStarted: false`; expiry after
a mutation starts follows the uncertain-outcome contract below.

## Agent And Human Control

ACP Agents use Computer tools; Terminal Agents use the same capability through
`farming computer`.

Control has one owner. While the Agent owns control, the user observes. **Take
control** blocks Agent actions and gives the user an interactive Viewer.
**Return to Agent** ends that control epoch; the Agent must observe fresh state
before acting again.

A timed-out action has an uncertain outcome. Farming observes and reconciles
before any retry and never replays the action automatically.

Driver-side script and batch execution are not supported: each action must pass
the Resource's session, control, deadline and uncertain-outcome boundary. Use
individual observed actions rather than nesting calls inside a Driver script.

## Safety And Acceptance

The isolated Desktop must not receive the host container socket or another
Agent's mutable state. Verification covers installation prerequisites, exact
ownership, Browser leases, stop/delete, restart, human handoff, uncertain
actions, authentication, and parallel isolated Desktops.
