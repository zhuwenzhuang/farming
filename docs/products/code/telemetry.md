# Privacy-First Product Telemetry

> Chinese version: [telemetry.zh_cn.md](./telemetry.zh_cn.md)

Farming treats user privacy as a hard engineering boundary. Official public
releases include optional, strictly anonymous product telemetry to understand
real-world installation, activation, retention, and onboarding failures without
ever observing user work or personal identity.

User-facing privacy documentation and opt-out instructions live at
[Privacy and telemetry](https://zhuwenzhuang.github.io/farming/en/help/privacy).

## Ownership And Privacy Boundaries

- **Single authoritative emitter**: Only the Farming backend emits telemetry.
  Browser clients never load third-party analytics scripts, cookies, or DOM
  autocapture; interactive UI views send only narrow allowlisted signals over
  the authenticated same-origin API.
- **Per-Config anonymous identity**: Each Config directory owns one random
  UUID v4 (`installId`) stored in `<configDir>/telemetry-state.json`. It is
  never derived from hardware, hostnames, usernames, or provider accounts.
- **Strict fail-closed schema**: Every event name and property key/type/enum is
  allowlisted in `shared/telemetry.ts`. Unknown events, extra keys, and
  free-form text (including error messages, paths, repository names, prompts,
  terminal output, and code) are rejected at runtime.
- **EU hosting with no user profiles**: Official releases report to PostHog
  Cloud EU (`https://eu.i.posthog.com/batch/`) over a zero-dependency HTTPS
  client with `credentials: 'omit'`, `$geoip_disable: true`, and
  `$process_person_profile: false`. Client IP addresses are discarded server-side
  and no person profiles are created.
- **Build-time isolation**: Only official release builds inject a write-only
  telemetry key. Local source checkouts, development builds, and private
  deployments compile with a `null` key and emit zero external requests unless
  an operator explicitly configures both `FARMING_TELEMETRY_HOST` and
  `FARMING_TELEMETRY_WRITE_KEY`.

## Consent Precedence

Effective consent is evaluated from authoritative sources in order. Environment
and CI overrides never mutate the persisted `telemetryEnabled` preference in
`<configDir>/settings.json`:

1. No build write key (and no explicit host + key override) → `disabled` (`no_build_key`)
2. CI or test environment (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `CIRCLECI`, `BUILDKITE`, `JENKINS_URL`, `NODE_ENV=test`, `FARMING_PLAYWRIGHT_AUTH`) → `disabled` (`ci_or_test`)
3. `DO_NOT_TRACK=1|true` or `FARMING_TELEMETRY_DISABLED=1|true` → `disabled` (`env_override`)
4. `settings.json` `telemetryEnabled === false` → `disabled` (`user_opt_out`)
5. `settings.json` `telemetryEnabled === true` → `enabled` (`user_opt_in`)
6. Official release default → `enabled` (`default_enabled`)

Turning telemetry off immediately clears the in-memory queue, cancels pending
timers, and emits zero opt-out packets.

## State Model And Hard-Stop Compatibility

- **States**: `disabled`, `active`, and `backing_off`.
- **Single-flight delivery**: At most one HTTPS `/batch/` request is in flight
  with a hard 3-second timeout. Network failures, timeouts, and 5xx responses
  enter bounded exponential backoff (`30s → 2m → 10m → 1h`). HTTP `400` drops
  the malformed batch; HTTP `401`/`403` disables delivery for the process
  lifetime.
- **Bounded resources**: The in-memory queue is capped at 100 events (dropping
  oldest on overflow), per-event rate is capped by a 10/min token bucket, and
  aggregate daily volume is capped at 200 events per Config instance.
- **Single Hard-Stop invariant**: Telemetry never registers a graceful shutdown
  or drain hook and never delays `farming stop`. Timers are unref'd, batches
  flush promptly (`flushAt = 5`, `flushInterval = 15s`, immediate async flush
  on startup and first-agent milestones), and milestone/daily deduplication
  markers persist atomically in `<configDir>/telemetry-state.json`.

Native Kanban views count only on the first successful load of a visible board
or card per navigation. Polls, read-only shares and rejected writes do not count.
The router reports mutations after persistence. A resolved close or a move to
Done counts as completion. Other closures are separate.

An ACP start failure opens a 30-minute window for the same command, workspace,
provider home and launch kind. A matching start begun after the failure and
completed within that window consumes it once. Repeated failures preserve the
first failure time. Overlapping starts cannot claim a later failure. Matching
uses at most 100 local in-memory digests, cleared on opt-out or restart. Neither
identifiers nor digests leave the process. Recovery measures a matching launch
and cannot establish user intent or successful conversation.

For confirmed resume failures, `error_category` distinguishes an external
writer, another Farming owner, missing history and an internal RPC error.
An invalid request alone does not establish a writer conflict. The first
failure category also applies to its recovery event. Provider diagnostics
and session identifiers stay local.

## Event Contract (Schema v2)

Common properties attached to every event: `$geoip_disable`,
`$process_person_profile`, `schema_version`, `app_version`, `install_method`,
`os_platform`, `os_arch`, `node_major`, `ui_locale`.

| Event | Trigger & deduplication | Allowlisted properties |
| --- | --- | --- |
| `daemon_started` | Once per server start | `is_first_launch`, `has_projects`, `configured_provider_count_bucket`, `is_desktop_managed` |
| `client_connected` | Authenticated UI visible ≥10s (once/day per surface & scope) | `surface`, `access_scope` (`local` \| `remote`) |
| `agent_started` | Successful new or resumed Agent start | `provider`, `mode`, `launch_kind`, `is_first_agent` |
| `agent_turn_completed` | Completed, failed, or cancelled Agent turn | `provider`, `mode`, `outcome`, `duration_bucket` |
| `agent_start_failed` | Agent launch failure | `provider`, `mode`, `launch_kind`, `failure_stage`, `error_category`, `error_code` |
| `agent_start_recovered` | Matching ACP start succeeds | First failure fields plus `duration_bucket` |
| `kanban_action` | Native view or committed workflow action | `action`, `source` (web or API) |
| `daily_active` | First real human interaction per local calendar day (never triggered by idle background daemons or read-only shares) | `trigger_surface`, `access_scope`, `trigger_action`, `days_since_first_launch_bucket` |
| `feature_used` | Active owner use of a product feature (once/day per feature) | `feature` |

## Acceptance Criteria

- Consent precedence and non-destructive env/CI overrides are proven by unit
  tests.
- Fail-closed schema validation rejects unknown events, extra keys, and
  free-form text; wire payloads always assert `$geoip_disable: true`,
  `$process_person_profile: false`, and `credentials: 'omit'`.
- Network failure, timeout, HTTP 400/401/500 backoff, queue cap, rate limits,
  and restart deduplication are tested against a deterministic transport.
- Source builds evaluate to `writeKey: null` and make zero network requests.
- **Settings → Privacy** opt-out toggle and environment-override state are
  verified in Playwright across Light, Dark, and Paper appearances.
