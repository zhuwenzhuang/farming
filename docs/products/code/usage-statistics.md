# Usage Statistics

> Chinese version: [usage-statistics.zh_cn.md](usage-statistics.zh_cn.md)

The backend owns usage snapshots. Local token activity and account quota are
separate measurements: logs describe work on configured Agent Homes, including
cached tokens; they never prove an account's remaining allowance or bill.

## Sidebar and resets

The Code sidebar shows the percentage left in each provider’s headline window,
even when the local token rate is zero. It prefers the default Home with a valid
reading, then the first available reading; providers whose Homes have no
available quota reading stay hidden from the collapsed bar and keep their
failure details in the expanded view. The row stays on one line. Select
`+N` to see all providers. Hover or focus a provider for individual windows,
automatic reset times and available manual resets. Click to keep the card open.
The card skips Homes that require sign-in and lists Home names together when
all quota windows match. Manual resets stay separate for each Home.
The expanded view retains diagnostics, local token rates and history.

Codex reports an available count independently of the optional credit list.
Show zero only when reported, and the earliest known future expiry when available.
Only an owner can spend a credit. After confirmation, Farming rechecks the Home,
account, credit count and reset times in the same Codex session that consumes
one credit. A changed snapshot requires fresh confirmation. Concurrent or repeated
submissions cannot reuse the offer. Refresh after each attempt and never retry
an uncertain result automatically. HTTP fallback reads are display-only.

## State And Ownership

A summary read captures the configured Homes and one timestamp, collects one
local history snapshot, then derives rates, timelines and daily totals from that
snapshot. Cache identity includes Homes and the backend's local calendar date.
Partial scans and failed providers remain explicit; missing observations are not
zero usage. The daily chart and hourly detail use the backend time zone. The 1d
activity curve is a rolling 24-hour window, not today's calendar total.
Parsed source caches retain records independently of observation time; each read
applies its own time window so clock skew cannot permanently discard usage.

Account reads belong to a Provider and exact Home. Supported adapters read the
signed-in account's authoritative quota; custom inference routes and session
rate-limit events cannot substitute for it. Each Home retains its own result,
source and observation time; percentages are never added across accounts.
Unsupported, unauthenticated, malformed and timed-out reads show unavailable.
Each available account includes a headline window alongside the detailed limits.
It reports the highest used percentage among general windows, preferring Gemini
for Antigravity and AI Credits for Copilot. Zero is a measured value.
Antigravity uses `agy usage --json` from 1.5.22 and print-mode `/usage` from
1.1.11 up to (excluding) 1.5.22. Unknown and older versions
never receive a prompt. Disabled buckets do not count.
Codex uses account/rateLimits/read, which authenticates the saved account itself,
preferring the codex bucket in rateLimitsByLimitId. Inference-provider account
visibility cannot gate this read. It never starts a turn or consumes a reset.
If RPC fails without an explicit authentication denial, a saved ChatGPT account
and its account ID can supply the same Home's quota through the ChatGPT usage API.
Claude uses file-backed subscription OAuth. OpenCode Go uses its own API key
in the Home's auth file. Only the default OpenCode Home can use the standard
XDG data directory. Neither reader searches a system keychain.
Copilot requires a github.com login in the Home. GitHub CLI must return the same
login. If that read fails or mismatches, a matching CLI snapshot sampled within
15 minutes and before its reset can supply the quota with its original timestamp.

Each provider has two concurrent Home readers and a 15-second summary budget.
Completed accounts survive a sibling timeout. Remote reads share in-flight
requests per Home and login. Successful reads are
reused for up to two minutes or until reset, failures for 30 seconds. Explicit
refresh bypasses reuse while honoring HTTP rate-limit backoff. Authentication
material and raw HTTP responses stay out of usage snapshots.
Code and CRT show distinct failure reasons: unsupported quota, missing account
authentication, timeout, invalid response, process failure or transport rejection.
A successful inference login does not prove subscription quota support. API-key
Homes cannot report ChatGPT subscription allowance, and the server must be able
to reach the account API. Repeated Home failures share a compact explanation;
the source and sample time remain available per Home.

Reads transition from pending to a bounded success or explicit failure. Concurrent
summary reads share the instance cache. Home changes and invalidation fence older
results. Temporary quota processes have an output limit and deadline and are killed
on every terminal path. Codex quota reads disable daemon reuse to keep that
temporary process isolated. Executable identity and version probes run asynchronously
with bounded child execution; concurrent reads share probes for the same executable
metadata. Quota refresh must not block unrelated Home discovery or foreground requests.
Failure does not restore an old quota or retry a mutation.
Today's open detail refreshes periodically; navigation cancels the prior request,
and a late response cannot overwrite the new date. Errors and incomplete history
remain visible, and an explicit read can recover after the source becomes healthy.

## Verification

Verify proxy-log/account mismatch, separate Homes, missing versus zero values,
timeouts and process cleanup, scan failure and recovery, cache invalidation while
pending, local midnight, current-day refresh, fork/copy deduplication, and agreement
between summary, day detail and provider totals. Exercise the composed UI in Light,
Dark and Paper with deterministic providers.
