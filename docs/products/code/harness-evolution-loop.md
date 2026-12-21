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

3. **Snapshot-Based Evaluation**
   - Evaluates **Baseline** vs **Candidate** Harness bundles against registered `SandboxEvalCase` fixtures or single-commit `git archive` snapshots (`type: 'git' | 'fixture'`).
   - Starts each arm with a separate workspace snapshot and provider home. The initial workspace omits future commits, prior sessions, and sealed-check definitions.
   - Host execution is disabled by default and unavailable on the standalone shared Harness server. An operator can set `FARMING_HARNESS_ALLOW_HOST_EVAL=1` on a dedicated, authenticated Farming installation for trusted cases and proposals. The runner and checks execute with the service user's host permissions.
   - Enforces bounded timeouts via single hard-stop process-group termination, captures duration, token usage, and git diff budgets, and runs deterministic `sealedChecks` after the runner exits.
   - Only proposals whose A/B evaluation reaches `verdict: 'improved'` auto-advance from `draft` to `verified`.
   - A reduction in duration or output tokens alone counts as an improvement only when both arms pass every case.

4. **Human-Observable UI & Provenance**
   - The **Harness** workbench opens from Kanban. **Traces** supports search, filtering, and curation. **Distillation** shows evidence with each proposal and its diff. **Sandbox evals** compares pass rates, duration, tokens, and individual checks. **Guides** shows active Kanban and general chapters with provenance.
   - Applying a proposal records the proposal ID, source trace IDs, and eval run ID in the guide's `change_note` and increments its revision; resetting the overlay restores the source Harness without mutating Git files.

### Try the performance engineering example

A fresh configuration loads five built-in chapters and starts with no traces, proposals, evaluation cases or runs. If `<configDir>/kanban/harness/` exists, the guide service uses that directory in place of the built-in chapters, even when it is empty.

To try the [sample scenarios](../../../backend/data/harness-examples/scenarios.json) from the repository root, start a standalone Harness API with a separate configuration directory.

```sh
node backend/harness-server.cjs --config-dir "$(mktemp -d)" \
  --scenarios-file backend/data/harness-examples/scenarios.json
```

Open [the example guides](http://127.0.0.1:18195/api/harness/guides?scenario=performance) to see how the [design estimate](../../../backend/data/harness-examples/performance/common/design.md) compares with the [illustrative result](../../../backend/data/harness-examples/performance/profiles/default/verify.md). General stays the default. The example supplies guidance only. It adds no automated gates or evaluation history.

## 2. Verification Criteria

- Single, identical (0-byte skip), incremental append, and batch `--since` archive uploads preserve byte-identical raw artifacts without touching live Provider Homes.
- Owner-only authorization rejects guest/read-only tokens on archive and Harness loop routes.
- A Git evaluation starts with a one-commit snapshot without future files or sealed-check definitions. Standalone and authentication-disabled servers reject host execution.
- A/B sandbox evaluation distinguishes Baseline vs Candidate outcomes, updates proposal status cleanly, and preserves guide provenance on Apply.
- Browser E2E verifies Guides, Distillation, Sandbox evals, and Apply across Light, Dark, and Paper themes.
