# Session Archive & Self-Improving Harness Loop

> Chinese version: [harness-evolution-loop.zh_cn.md](./harness-evolution-loop.zh_cn.md)

Farming provides a provider-neutral, project-agnostic closed loop for improving Agent execution across both **Kanban-driven delivery** (`scope: kanban`) and **general development, code review, and tool efficiency** (`scope: general`).

## 1. Architecture & Ownership Boundaries

1. **Immutable Session Archive (Raw Trace Store)**
   - Stored under `<configDir>/session-archives/`, isolated from live Provider Homes so archived traces are never overwritten by live resumes and never pollute active session lists.
   - Preserves native raw artifacts (`codex`, `agy`, `claude`, `opencode`) alongside a thin `manifest.json` without imposing a brittle cross-provider event schema.
   - Supports single and batch (`--since`) uploads with SHA-256 content deduplication (identical files transfer 0 bytes), append-only JSONL deltas, chunked binary deltas, owner-only access, sidecar tags/notes (`session-curation`), best-effort preview, and raw export for direct Agent inspection.

2. **Multi-Scope Harness & Distilled Proposals**
   - Farming's Kanban Harness composes shared chapters (`common/`) and owner chapters (`profiles/<owner>/`) across both `kanban` workflow stages (`design`, `implement`, `verify`) and `general` execution/review chapters (`general`, `review`).
   - Agents inspect raw archived traces directly, tag observed friction or feedback patterns (`farming session archive tag`), and submit structured `HarnessProposal` drafts (`draft -> verified -> applied | rejected`) citing exact `sourceTraceIds`, `observedPatterns`, `rationale`, and anti-overfitting `nonGoals`.

3. **Zero-Leak Generalized Sandbox Verification**
   - Evaluates **Baseline** vs **Candidate** Harness bundles against registered `SandboxEvalCase` fixtures or single-commit `git archive` snapshots (`type: 'git' | 'fixture'`).
   - Isolates `HOME` and provider state so neither future commits, prior sessions, nor `sealedChecks` leak into the evaluated workspace.
   - Enforces bounded timeouts via single hard-stop process-group termination, captures duration, token usage, and git diff budgets, and runs deterministic `sealedChecks` after the runner exits.
   - Only proposals whose A/B evaluation reaches `verdict: 'improved'` auto-advance from `draft` to `verified`.

4. **Human-Observable UI & Provenance**
   - Surfaced inside **Kanban → Workflow guides** via three focused tabs: **Guides** (active Kanban + General chapters with provenance), **Distillation** (archived trace summary, tag filters, observed patterns, Markdown preview/diff, and explicit Apply/Reject controls), and **Sandbox evals** (Baseline vs Candidate pass rate, duration, token delta, verdict, and per-check breakdown).
   - Applying a proposal records the proposal ID, source trace IDs, and eval run ID in the guide's `change_note` and increments its revision; resetting the overlay restores the source Harness without mutating Git files.

## 2. Verification Criteria

- Single, identical (0-byte skip), incremental append, and batch `--since` archive uploads preserve byte-identical raw artifacts without touching live Provider Homes.
- Owner-only authorization rejects guest/read-only tokens on archive and Harness loop routes.
- Zero-leak `git` sandbox runs expose exactly one commit and zero future files or `sealedChecks`.
- A/B sandbox evaluation distinguishes Baseline vs Candidate outcomes, updates proposal status cleanly, and preserves guide provenance on Apply.
- Browser E2E verifies Guides, Distillation, Sandbox evals, and Apply across Light, Dark, and Paper themes.
