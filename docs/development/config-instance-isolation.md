# Config Instance Isolation

> Chinese version: [config-instance-isolation.zh_cn.md](./config-instance-isolation.zh_cn.md)

This document defines how several Farming instances may share one machine
without confusing Farming-owned state or claiming exclusive ownership of
external developer resources.

## Instance Identity

The canonical Config directory is the identity of one Farming instance.
Equivalent paths, including symlinked paths, must resolve to the same identity.
Two live Servers may use different Config identities; two Servers must not own
the same Config identity at the same time.

Resources follow these ownership boundaries:

| Resource | Owner |
| --- | --- |
| Settings, authentication, session metadata, runtime records, and managed caches | One Config instance |
| Farming-owned sockets, process namespaces, Browser profiles, and Computer resources | One Config instance |
| Farming child processes | The exact Config instance and exact operating-system process identity |
| Projects, Git repositories, Provider Homes, and provider Sessions | Their external owning systems; Farming is one client |

The Farming package installation is not part of the Config identity. Package
selection and update coordination are defined separately.

The Config owns the interface language shared by its clients. A new Config, or
one without a valid saved language, defaults to Chinese in a Chinese-region
server time zone (the same region set used for token locale detection), and
English elsewhere. A saved English or Chinese preference always takes precedence;
restarts, time-zone changes, and token-locale overrides do not replace it.
Routine startup does not dump settings or optional executable lookup failures
into the terminal; access URLs and authentication instructions stay prominent.

## Server Ownership

A Config owner is either:

- **unowned**: no valid owner is published;
- **owned**: one exact live Server owns the Config;
- **uncertain**: ownership metadata exists but cannot be safely verified.

Startup publishes ownership atomically before initializing Config-owned
runtimes. A proven live owner rejects a second startup. A proven dead owner may
be reclaimed. Malformed, unreadable, permission-ambiguous, or otherwise
unprovable ownership fails closed and requires operator action.

The CLI `start` and `daemon` commands replace a live same-Config Server by
performing the ordinary exact-ownership hard stop, including its Agents, before
starting a fresh Server in the requested foreground or background mode. A failed
or uncertain stop is terminal and must not launch a replacement. Process claims
still reject concurrent duplicate Servers; another Config is never stopped. A
repeat start does not report success by merely returning the old Server or URL.

Standalone launchers delegate the live-owner check to the installed CLI. After a
Server crash, its PID file can outlive the process. Starting the same installation
then reconnects to compatible surviving hosts. Legacy installation PID metadata
alone still blocks startup. Explicit stop and installation upgrades keep their
hard-stop boundary.

Lifecycle commands expose their decision before acting: fresh start or restart,
Config identity, and the fact that a restart stops this instance and its Agents.
Stopping and background readiness have bounded progress and an explicit terminal
success or failure. TTY output uses compact animated status and elapsed time;
redirected output uses stable lines, and `NO_COLOR` disables color. Progress goes
to stderr, leaving command results on stdout. Success must never precede actual
readiness, and failed ownership verification must never look like a completed stop.

Age is not proof of death. The Server lifecycle is crash-only: persistence,
ownership, and recovery must remain correct after abrupt termination and must
not depend on graceful shutdown hooks. Stop, crash recovery, and cleanup may
signal or release only the exact process and ownership claim they can still
prove.

An intentional Config stop is one exact hard-stop operation even when the
Server is already absent. Config-owned process-group roots publish durable
identity records before accepting work.
Each group-owned runtime must launch in an isolated process group and record
its leader (`PID == PGID`). A foreground Server may share its caller's group;
its exact PID does not grant authority over that group. Live legacy nonleader
records are refused without signalling their inherited group.
Stop combines those records with
exact Host endpoints and persisted Runtime and Resource identities, verifies
the current operating-system identity, and sends `SIGKILL` directly. Computer
containers are selected by persisted container id and exact Config ownership
labels and receive Docker's `KILL` signal. The Agent label matches the
container's original owner through Chat and Terminal transfers. A persisted
stopped status still requires current Docker observation. Missing or mismatched
proof is a visible failure; stop never scans or signals every process owned by
the user.
A zombie process-group leader is already terminated and cannot execute or
receive a useful signal, but that fact alone does not prove its descendants
stopped. Stop inspects the complete group: an exited-only group is reconciled
without a signal, while live descendants still receive the exact group
`SIGKILL`. Because identity and
environment checks are separate operating-system observations, Stop also
rechecks an apparent mismatch once before refusing: disappearance or zombie
state is reconciled as exited, while a still-live mismatch remains a visible
failure and is never signalled.

Locally launched Browsers record the Chromium process-group identity separately
from the agent-browser daemon: Chromium may create its own group and survive
daemon loss. Config hard stop includes both groups, and Browser recovery selects
only that Session generation's recorded Chromium group. Borrowed Chrome and
remote Browser endpoints never confer ownership of their browser process.

Stopping one Terminal follows the same hard-stop ownership rule. The native
and local PTY engines signal the complete process group with `SIGKILL`, never
only its leader PID, so background descendants cannot outlive the Agent row.
They revalidate the recorded leader identity immediately before signalling;
an identity mismatch or an existing leader whose identity cannot be read fails
visibly without signalling. The exit path applies the same group cleanup before
releasing the durable ownership record.

### Explicit all-instance development stop

The source checkout's `npm restart` first checks local npm dependencies against
the checkout's lockfile. If they are missing or stale, npm reconciles the
installation in place, preserving the native build cache. A failed or cancelled
check or install exits before the stop. A retry checks the installation again.
Run one restart at a time per checkout, since installation and build outputs
are shared.

After this check, `npm restart` invokes an explicit current-user Farming stop
before building and starting again. This broader development command
captures the selected Farming roots and descendants, revalidates each process
identity, and sends `SIGKILL` directly, with Server roots before workers. It
waits only for exit confirmation; it never requests graceful shutdown. A target
that has already exited is reconciled without signalling, while a live identity
mismatch or signal failure remains a visible failure.

A final discovery checks that no Farming processes remain. New independent
starts during the operation are reported as a concurrent-start conflict rather
than automatically added to repeated stop attempts. A task or supervisor that
keeps starting Farming must be stopped before retrying this global restart.

## Runtime And Authentication Isolation

Config-owned storage and runtime namespaces must derive from the same canonical
identity. Different Config instances therefore receive independent tokens,
browser cookies, native PTY endpoints, managed runtime bindings, Browser
profiles, Computer ownership, and persisted process records.

A copied Config must not gain authority over processes created by the original
instance. Persisted process cleanup requires both Config ownership and exact
process identity; ambiguous evidence fails visibly.

External Projects and Provider Homes remain shareable. Farming must not prevent
another editor, Git command, Provider tool, or Farming instance from using them.
Conflicts in those resources converge through their own authoritative state.

## Browser Routing Boundary

The live Server owns the browser base path for its instance. The entry document
establishes one immutable routing snapshot before application transports start,
and all same-origin HTTP, WebSocket, navigation, and asset URLs use that
snapshot. Build-time defaults may support isolated development or preview, but
must not override the live Server's routing authority.

A base-path change requires a fresh entry document. Missing or inconsistent
routing must fail visibly instead of silently sending requests to the origin
root.

## Safety And Liveness

Safety requires:

1. one valid live owner per canonical Config identity;
2. no Config-owned runtime initialization before ownership is established;
3. no destructive process action without exact Config and process proof;
4. no collision between different Config-owned mutable namespaces;
5. no invented exclusive ownership of external resources.

Liveness requires a free Config to start, a proven stale owner to be reclaimed,
and every ownership attempt to reach success or a visible bounded failure. When
the operating system cannot prove ownership, Farming intentionally waits for
operator resolution instead of guessing.

## Acceptance Criteria

Verification must cover concurrent same-Config startup, different Configs
running together, symlink equivalence, stale and uncertain ownership, exact
process cleanup with and without a live Server, hard-stop signal semantics,
independent authentication and runtime namespaces, browser base paths, and
safe sharing of Projects and Provider Homes.

The CLI treats an exited or zombie Server as stopped while still verifying all
Config-owned runtime groups. Process identity requires `ps` on POSIX or Windows
PowerShell (`powershell.exe`, with `taskkill.exe` for process-tree hard stop and
`netstat.exe` for listening-port checks) on Windows; a missing tool or unreadable
identity fails with an actionable error. Explicit occupied ports fail
before launch, while automatic port changes are reported. Background startup
prints access URLs only from its own launch, never earlier appended log records.
