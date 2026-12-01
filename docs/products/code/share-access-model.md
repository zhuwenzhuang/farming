# Share Access Model

> Chinese version: [share-access-model.zh_cn.md](./share-access-model.zh_cn.md)

This document defines the authorization and interaction contract for Farming Code
sharing.

## Product Contract

The share popover exposes different capabilities deliberately:

| Current visitor | Copied link | QR code | Passphrase |
| --- | --- | --- | --- |
| Owner | Read-only | Full control | Full control |
| Read-only visitor | Read-only | Read-only | Not disclosed |

The UI must state the QR permission and expiry directly below the QR code in muted
text. The copy confirmation must say that the current-page link is read-only,
cannot modify the workspace, and states its own expiry separately from the QR countdown. Direct Chat and File
copy confirmations appear next to the activated share control and state the exact
expiry time returned by the backend. The owner passphrase
area is a clickable button that copies a full-control URL while preserving the
segmented passphrase line wrapping. It must carry a separate warning that it grants
full control until the instance credential changes; it does not inherit the QR
countdown. An owner-only refresh action beside that passphrase rotates the persisted
instance credential. Success updates the visible browser URL, passphrase, full-control
link, and QR share in the same open popover.

Sharing requires token authentication. If authentication is disabled, Farming
must refuse to present a share result because a recipient could bypass any
restricted link and open the unprotected instance directly.

Share responses that contain credentials are never cacheable. Farming derives
links from the direct request origin and does not trust forwarded origin headers.
An HTTPS reverse proxy or another deployment whose public origin differs from the
request origin must set `FARMING_PUBLIC_ORIGIN` to its exact HTTP(S) origin.

### Clipboard delivery

Sharing a Kanban card or replay preserves the Kanban route and bounded reader
coordinates, including card identity, replay time, window and filters. The
backend accepts only Kanban reader parameters, never a caller-provided route,
credential or arbitrary redirect. The shared link carries its newly authorized
capability rather than copying the sender's URL credential.

Each ticket request owns its normalized target and reading coordinates. A delayed
view refresh for that same target cannot revoke its ready ticket; a different
target invalidates pending completion and the obsolete ticket without replaying
the request.

The backend owns link creation and expiry; the share popover owns clipboard
feedback independently. Once generated, the read-only URL and its exact expiry
remain visible in a selectable, read-only field, with an explicit Copy action.
This compact field and content-toolbar action reuse Code's shared control recipes.
Automatic copying is best effort and never makes clipboard access a prerequisite
for sharing. The full-control action is not a recovery path for read-only copying.

| Trigger / state | Outcome and recovery |
| --- | --- |
| A current ticket becomes ready | Expose its URL and attempt automatic copy |
| Copy activation | Write the existing URL directly during the gesture, without requesting a new ticket; permit one pending write per card |
| Confirmed success / rejection | Show copied / copy failed separately from link creation; failure retains manual selection and explicit retry |
| No result within five seconds | Show an unconfirmed outcome and permit manual copying or explicit retry; never retry automatically |
| Close, ticket replacement, or unmount | Release the timer and invalidate clipboard feedback; obsolete completions cannot publish state or initiate a legacy copy fallback |

A native clipboard write already submitted to the browser cannot be cancelled.
An unconfirmed outcome therefore does not claim the clipboard was unchanged.
Acceptance includes denied and unavailable Clipboard APIs, legacy-copy failure,
delayed link generation, keyboard retry, manual selection, timeout, replacement
and dismissal while copying, and Light, Dark and Paper visual coverage.

## Authoritative State

The backend assigns every authenticated HTTP request and WebSocket connection one
access mode:

- `owner`: the instance credential; read and mutation are allowed.
- `read-only`: a signed capability; observation, further read-only sharing and
  personal Kanban mute preferences are allowed, while shared workspace mutation
  is rejected.
- `none`: no valid credential; access is rejected.

The frontend presents these modes but is never the authorization boundary. A
read-only session keeps a visible workspace-level read-only indicator after the
share popover closes.

Kanban mute belongs to the exact authenticated reader, including a read-only
visitor, rather than to a shared card. It has its own observed revision and
persists independently of card versions, claims, ready-work eligibility, history
and replay. Another credential cannot read or overwrite those preferences.
Read-only permission never grants card, document, workflow or guide edits.

## Share Creation

An owner share request creates:

- a signed read-only capability stored behind the automatically copied short URL;
- a one-time QR ticket carrying the owner credential;
- the owner passphrase for explicit full-control access.

A read-only visitor may create a delegated share. Its response contains only:

- a signed read-only capability stored behind the copied short URL;
- a one-time QR ticket carrying that same read-only capability.

The delegated response must not contain the owner passphrase or any owner
credential. Its expiry is capped by the parent read-only capability, so repeated
re-sharing cannot extend access.

QR tickets have a maximum lifetime of five minutes and are single-use. Read-only
links use the Config-owned Settings slider: 1–168 whole hours, default 24 hours.
The server validates and persists the value; new links capture it at creation,
while existing links retain their original expiry. Delegation is still capped by
the parent capability. The short-link store and signed capability share the same
expiry; the QR expiry remains independent. Settings changes never extend a live
capability. The owner passphrase is the instance credential and remains valid until it
is changed or rotated.

Rotation atomically persists a newly generated instance credential before exposing
it to the frontend and replaces the current HTTP-only owner cookie in the same
response. The old owner credential, existing QR tickets that carry it, and signed
read-only capabilities derived from it are rejected by subsequent HTTP requests and
WebSocket handshakes. Existing admitted WebSocket connections keep their admission
until disconnect. A token supplied by `FARMING_TOKEN` is deployment-owned and cannot
be rotated from the share panel.

## Redemption

Redeeming a QR short link consumes its ticket and stores exactly the ticket's
credential in an HTTP-only cookie. Consequently, an owner-created QR grants full
control, while a read-only visitor's QR remains read-only.
The redirect also carries that same credential in `token`, so the opened page
retains access without relying on the cookie. The installed-app manifest includes
the same valid credential in its startup URL for adding the page to the home screen;
read-only access keeps its original expiry and never becomes owner access.

The copied short URL contains only an opaque code. Opening it resolves the stored
read-only capability into an HTTP-only cookie and redirects to the application
with that same credential in `token`.
Legacy read-only query URLs remain supported and retain their token after the app
loads, so reopening the URL does not depend on an existing cookie. Token expiry and
read-only restrictions still apply.

Chat answer actions and the File Viewer expose a direct copy action for this same
read-only short URL. A Chat action freezes the selected durable Turn identity rather
than the surrounding viewport. A File action freezes the current file identity,
Editor or Diff view, and the current reading line and column. Creating a direct link
also creates a QR ticket as part of the shared backend response; because the direct
action does not display that ticket, the client revokes it after copying the short URL.

Opening a contextual link resolves the exact location before applying a bounded
fallback. Chat loads older transcript pages while the selected Turn may still exist,
then falls back to the latest Chat position if it is unavailable. File positions clamp
to the current file bounds. If a shared file remains unavailable after bounded Project
inventory reconciliation, Farming opens its nearest available parent folder. If the
Agent or Project itself cannot be resolved, Farming keeps the default workspace open
and reports the failed location. A location fallback never changes the link's
read-only access mode. The frontend captures the contextual location once at startup
and immediately removes its query fields from the visible URL while retaining
authentication. Reload and restart therefore use current workspace state instead
of replaying a stale location.

An owner startup URL carries the instance token so the entry assets can load. The
frontend keeps that token in the visible URL so reloads, copied URLs, and installed
app handoffs retain owner access. The HTTP-only cookie remains an alternate
authenticated transport, but does not replace the URL credential.

Code, CRT, Review and recovery-page navigation preserve the current URL credential.
Opening a known application entry with a valid cookie and no explicit token restores
that same credential to the visible URL. This redirect never applies to APIs, previews
or arbitrary resources, and an invalid explicit token cannot fall back to a cookie.
Credential-bearing entry pages use no-referrer. WebSocket reconnects read the current
URL, including after rotation, and encode credentials as query parameters.

Generated entry links and share-redemption redirects use the base path with a
trailing slash, avoiding an extra directory redirect at the reverse proxy.
Proxies that redirect an older entry URL must preserve its complete query string,
including credentials and contextual targets; fresh recipients cannot rely on an
existing authentication cookie.

When an unauthenticated browser opens an HTML entry route without a valid token or
cookie, Farming responds with a `401` tap-to-compose passphrase gate instead of a raw
JSON error body. The gate splits the active passphrase along `-` into dynamic rows,
pre-fills the leading anchor characters or word of each row, and presents a
deterministically shuffled candidate pool drawn from the poetic or English word bank
without exposing the full credential in the HTML response. Verification runs only
after all remaining slots are filled (or a token/URL is pasted); programmatic and API
requests continue to receive `401` JSON responses.

New HTTP requests and WebSocket handshakes are admitted only while a capability is
valid. Existing WebSocket connections retain their admission until disconnect.

## Read-Only Short Links

The Config-owned backend stores each copied link's read-only capability, exact
contextual target and original expiry before returning `/s/<code>`. Codes use
128 random bits (22 base64url characters); storage keys are their SHA-256 hashes.
Creation is serialized and atomically persisted before publication. Failed writes
return an explicit error without publishing a link. Capacity is bounded; expired
records may be removed, but a new share must never evict a live link.

A link transitions from absent to active after persistence, then to expired at
its fixed deadline or invalid when its signing instance credential changes.
Opening, previewing, or re-sharing does not consume or extend it. Delegation is
capped by the parent credential's expiry. Concurrent reads and opens are allowed;
closing the share panel revokes only its separate QR ticket. Server restart loads
the persisted records without renewing their lifetime. Corrupt or unavailable
storage fails explicitly rather than creating an empty replacement store.

Redemption verifies that the stored capability is still read-only, puts it in an
HTTP-only cookie, and redirects through the existing contextual-location path with
the same read-only token.
Unknown, expired, or invalid links return 410. HEAD checks do not set cookies or
consume links. Responses use no-store and no-referrer. The old longUrl response
field remains a compatibility alias for the new readOnlyUrl at the API boundary.

## Read-Only Enforcement

For `read-only` HTTP access, `GET`, `HEAD`, and `OPTIONS` are admitted. Mutation
exceptions are limited to creating or revoking a share ticket and revision-guarded
updates to the caller's personal Kanban mute preferences. Share creation can issue
only read-only capabilities for a read-only caller. All other methods return `403`
before their route handlers run.

The primary WebSocket admits only protocol negotiation, health/state refresh,
view focus, and file-watch subscription messages. Agent start, terminal or Chat
input, permission responses, interruption, resize, clear, archive, and restart
messages are rejected before reaching lifecycle or session owners.
Workspace file reads, search, Git inspection, and file-watch messages remain
available, while mutation controls are absent and opening an existing Agent file
must not trigger a Project-mount mutation.
Language Server requests are also withheld and rejected: even a semantic read
may install a managed runtime, create caches, or start a backend process, which
would violate the read-only capability's no-side-effect boundary.
Rejection returns a correlated `language-server-result` with a 403 permission error
so pending semantic work releases its admission without waiting for a timeout.
Read-only Browser capability probes do not persist a discovered default, and
read-only update checks ignore forced refresh while projecting recovery state
without committing it or preparing installation directories. Static preview
capacity and deletion are isolated by authority and read-only credential, so a
viewer cannot evict or delete Owner or another viewer sessions.

The frontend queues ordinary client messages until the WebSocket handshake confirms
the access mode. It flushes them for an owner and only flushes view-safe messages for
a read-only visitor. Automatic Terminal `resize-agent` messages are silently skipped
on read-only pages so the initial layout does not surface a non-user permission error;
the backend continues to reject that message as the security boundary. Structured
Chat input denied by this boundary receives a correlated, definite rejection so the
composer preserves its draft without waiting for delivery. A denied delivery-status
lookup also receives a correlated response, but must preserve uncertainty about any
earlier submission; access denial alone never authorizes replay.

Browser Viewer connections may receive frames but their input and resize messages
are ignored. Computer Viewer connections are rejected because its bidirectional
RFB transport cannot provide a server-verifiable view-only boundary.

## Failure And Recovery

- Invalid, tampered, or expired capabilities receive the normal authentication
  failure and cannot open new WebSocket connections.
- Read-only mutation attempts fail explicitly with `403` or a WebSocket error and
  are not replayed by the backend.
- When authentication is disabled, share creation fails explicitly.
- A failed delegated share never falls back to owner access or a longer expiry.
- A failed token rotation preserves the previous credential and visible share state.
  After a successful rotation, a later QR refresh failure still leaves the new token
  in the browser URL and full-control copy surface so the owner is not locked out.
  The current page's install manifest also updates to the new token. Previously
  installed shortcuts and copied URLs containing the revoked token must be replaced.
- QR renderer loading has explicit loading, ready, and failed states. A failed
  renderer stays failed until the user retries; retry starts a new bounded load
  and never changes the ticket's permission or expiry.

## Acceptance Criteria

- The automatically copied URL is always read-only.
- Contextual Chat and File copy actions include the selected Turn or current file
  reading position and show the read-only-link copy confirmation and exact expiry
  time next to the activated share control.
- Out-of-order direct-share responses cannot replace the clipboard result of a newer
  share action.
- Owner QR and passphrase access remain full-control and are labeled as such.
- Owner token rotation changes the persisted token once, updates the visible URL and
  open share surface, refreshes the QR ticket, and rejects the prior credential.
- An owner startup URL retains its token through reload and supplies the same
  token to an installed app's start URL.
- A contextual location is applied only by its first page load; the page retains
  authentication but cannot replay that location after reload or restart.
- A read-only visitor can re-share, but receives only a read-only URL and read-only
  QR, with no owner passphrase or owner token.
- Delegated shares never outlive their parent capability.
- Direct HTTP and WebSocket mutation attempts with a read-only capability produce
  no workspace, Agent, terminal, configuration, Browser, or Computer side effect.
- Owner HTTP and WebSocket behavior remains unchanged.
- Read-only recipients continue to receive current state, file-watch updates,
  terminal output, transcripts, and Browser frames.
