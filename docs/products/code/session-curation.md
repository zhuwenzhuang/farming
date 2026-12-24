# Session Tags And Notes

> Chinese version: [session-curation.zh_cn.md](./session-curation.zh_cn.md)

Tags and notes are human-authored History metadata, never Agent prompts or native
provider-file contents. Farming owns a sidecar keyed by the exact
`(provider, providerHomeId, sessionId)` identity. Archive, Unarchive, Resume,
runtime binding and restart preserve it. Missing native files never remove it.

## Persistence And Transfer

An admitted edit reads current sidecar state, validates and normalizes its patch,
then commits replacement tags, incremental additions/removals and note together.
Invalid patches have no effects. Empty tags/notes are omitted; the curation
timestamp changes only when content changes and is omitted when both are empty.
Tags are lowercase Unicode letters/numbers with `. _ : / -`, up to 32 characters
each and 16 per Session. Internal spaces become hyphens. Notes normalize line
endings, trim outer whitespace and allow at most 2000 characters, without NUL.

History attaches sidecars before search, filtering and pagination. Tag counts
come from discovered active and archived Sessions, before tag filtering, never
from orphaned records. Text search includes tags and notes; `#tag` searches labels.
`tag` / comma-separated `tags` filters intersect; `hasNote=1` and `curated=1`
restrict the same inventory. Read-only transcript shares include current metadata.
All edits and tag maintenance require owner access.

Push unions destination tags, including zero-byte updates, and applies an
explicit non-empty note. Forks omit inherited notes unless explicitly supplied.
Pull unions tags and fills an empty destination note; `--note` explicitly
overrides it. Metadata commits before the transfer's durable completion marker,
so restart recovery cannot report success while losing the sidecar.

`farming session tag <id>` accepts `--add`, `--remove`, `--set`, `--note`,
`--clear-note`, and `--clear`. `farming session tags list|rename|delete|prune`
supports `--remote` and `--json`; prune also supports `--dry-run`. Local commands
use the owning daemon when available, otherwise the selected Config's sidecar.
Prune verifies exact provider sources, not a paginated or capped History list.
Unavailable Homes, scan failures and timeouts abort pruning before any removal.
Rename/delete affect all stored records, including orphaned ones.

## Interaction And Verification

History shows one continuous timeline sorted by most recent activity, with an
expandable project filter at the top (merging Git worktrees into their main
repository and grouping temporary/internal directories under Other directories).
Early results appear while slower Homes finish scanning and are replaced by the
authoritative inventory once complete. Opening a Session uses the same regular
Chat surface and Composer without an extra top header bar or manual tagging UI,
loads earlier turns automatically when scrolling up, or jumps directly to the
live Agent if already open.

Curation metadata (tags and notes) is authored through the CLI and owner API
(for Agents and automation) and displayed read-only in Farming Code: History
cards and read-only shared views render tags with one compact metadata-pill
recipe, History tag filters use the content-toolbar action family, and no unused
filter bar or manual tag/note editing UI appears. Notes truncate in History with
the full text available on hover and wrap in read-only share footers when
present. Light, Dark and Paper share geometry and behavior.

Acceptance covers normalization and rejection, exact Home isolation, lifecycle
preservation, filtered pagination/counts, search, owner authorization,
maintenance, incremental/idempotent transfer and fork/pull policies. Composed
browser scenarios write tags and notes through the API, verify read-only display,
filtering, scroll-up pagination, and sharing, and capture History and read-only
share views in all themes.
