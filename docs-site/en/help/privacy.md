---
description: "Farming Code privacy and telemetry policy: code, terminals, and sessions stay on your host; source checkouts and private installs send zero telemetry."
---

# Privacy and telemetry

Farming cares deeply about user privacy. It runs on your own development machine
and controls real terminals, repositories, and AI coding sessions—your code and
conversations must stay yours.

Official public releases include optional, strictly anonymous usage telemetry so
maintainers can tell whether Farming installs cleanly, which Agent runtimes
people actually use, and where setup fails. **Source checkouts, local builds,
CI runs, and private deployments do not send telemetry.**

## What Farming never collects

Every telemetry event is validated against a strict allowlist before leaving
Farming. Free-form text is rejected. Farming **never** collects:

- Source code, file contents, diffs, or workspace trees
- Prompts, Agent replies, transcripts, or terminal output
- File paths, project names, repository names, branch names, URLs, or commit messages
- Raw error messages or stack traces
- Usernames, email addresses, hostnames, IP addresses, GeoIP locations, or provider credentials

## Hosting and anonymity

- **EU Cloud hosting**: Official releases send events to PostHog Cloud EU
  (`https://eu.i.posthog.com/batch/`) with client IP discarding enabled.
- **No user profiles**: Every event sets `$geoip_disable: true` and
  `$process_person_profile: false`. PostHog does not create a person profile for
  you.
- **Random per-Config ID**: Farming generates a random UUID v4 per Config
  directory (`<configDir>/telemetry-state.json`). It is not derived from your
  machine or accounts.
- **Backend only**: Your browser never loads third-party analytics scripts or
  tracking cookies.

## Exact events and fields collected

### Common properties (all events)

| Field | Example / values | Purpose |
| --- | --- | --- |
| `distinct_id` | Random UUID v4 | Anonymous per-Config instance retention |
| `schema_version` | `1` | Schema compatibility |
| `app_version` | `2.2.107` | Version adoption and bug triage |
| `install_method` | `npm`, `dir_bundle`, `standalone_cli`, `desktop`, `unknown` | Packaging distribution |
| `os_platform` / `os_arch` | `darwin`, `linux`, `win32`, `other`; `arm64`, `x64`, `other` | Platform support priorities |
| `node_major` | `22`, `24` | Node runtime compatibility |
| `ui_locale` | `en`, `zh` | Interface language distribution |

### Events (7 total)

1. **`daemon_started`** (once per server start): `is_first_launch`,
   `has_projects`, `configured_provider_count_bucket` (`0`, `1`, `2_3`, `4_plus`),
   `is_desktop_managed`.
2. **`client_connected`** (authenticated view visible ≥10s, at most once/day per
   surface and scope): `surface` (`code_web`, `code_mobile_web`, `desktop_app`,
   `crt`), `access_scope` (`local` or `remote`, loopback check only—no IP or host).
3. **`agent_started`**: `provider` (`codex`, `claude`, `pi`, `opencode`, `qoder`,
   `qwen`, `antigravity`, `shell`, `other`), `mode` (`acp_chat` or `terminal`),
   `launch_kind` (`new` or `resume`), `is_first_agent`.
4. **`agent_turn_completed`**: `provider`, `mode`, `outcome` (`completed`,
   `failed`, `cancelled`), `duration_bucket` (`lt_10s`, `10s_1m`, `1m_5m`, `5m_plus`).
5. **`agent_start_failed`**: `provider`, `mode`, `error_category` (`cli_not_found`,
   `auth_missing`, `acp_handshake`, `spawn_failed`, `timeout`, `unknown`).
6. **`daily_active`** (at most once per local calendar day on real human
   interaction—idle background daemons never trigger it): `trigger_surface`,
   `access_scope`, `trigger_action` (`agent_prompt`, `agent_start`,
   `terminal_input`, `review`, `workspace_nav`), `days_since_first_launch_bucket`
   (`d0`, `d1_3`, `d4_7`, `d8_30`, `d30_plus`).
7. **`feature_used`** (at most once/day per feature): `feature` (`review`,
   `review_comment`, `kanban`, `browser_resource`, `computer_resource`,
   `files_viewer`, `session_history`, `chat_terminal_switch`, `a2a`, `harness`).

## How to disable or inspect telemetry

- **In Settings**: Open **Settings → Privacy** and switch off **Anonymous usage
  telemetry**. Turning it off stops all reporting immediately and sends no
  opt-out event.
- **Via environment variable**:

```bash
export FARMING_TELEMETRY_DISABLED=1
# or the standard Do Not Track flag:
export DO_NOT_TRACK=1
```

- **Inspect payloads locally**: Set `FARMING_TELEMETRY_DEBUG=1` (optionally
  alongside `FARMING_TELEMETRY_DISABLED=1`) to print the exact validated JSON
  events in the server log before anything would be sent.
