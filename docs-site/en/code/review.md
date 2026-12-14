---
description: Review Agent changes in Farming Code with inline read-only walkthrough Notes and multi-revision incremental diffs for critical systems.
aside: false
pageClass: wide-showcase-page
---

# Incremental Review with Notes

Casual vibecoding can often skip line-by-line inspection, but critical systems — query optimizers, storage engines, concurrency primitives, and core protocols — still require a human engineer to verify invariants, edge cases, and regression evidence before merge.

Farming Review adapts Gerrit's multi-revision model into an **incremental correctness proof** workspace, separating immutable diff snapshots, Agent-authored read-only walkthrough **Notes**, and human review state & inline comments.

<WorkflowShowcase initial-tab="review" :show-title="false" />

## Review with Notes: inline walkthroughs without polluting Git

Reading raw red/green diffs rarely explains *why* a guard exists, what edge case it rules out, or which constraint it satisfies. Before requesting human sign-off, Agents can attach concise read-only walkthrough notes to exact lines:

```bash
farming review notes put --git-dir . --base main --head now --file notes.json
farming review notes put --review <id> --patchset "Patchset 2" --mode merge --source review-agent --stdin
```

- **Block notes (`placement: "before"`)**: Render virtual `note` rows above non-obvious hunks using the file's native comment syntax to walk through invariants and worked examples.
- **End-of-line notes (`placement: "eol"`)**: Attach short inline annotations beside key guards, linking directly back to Kanban human constraints or adversarial checks.
- **Zero Git pollution**: Notes live alongside Review state, never modifying source files. Toggle **Notes** on or off at any time in the Review toolbar.
- **Multi-Agent merge (`--mode merge`)**: An implementing Agent writes design walkthrough notes, and an independent reviewing Agent can merge boundary verification notes onto the same patchset without overwriting earlier context.

## Immutable Patchsets and incremental deltas

Real reviews iterate across rounds: human flags a subtle boundary -> Agent patches -> human verifies only what actually changed since the last pass.

- **Immutable capture**: Opening a working copy or Git range captures an immutable revision so concurrent edits never shift lines under your eyes.
- **Final change vs. Fixes since review**: Refreshing after Agent fixes creates a new Patchset. Unchanged files keep their **Reviewed** state; **Fixes since review** isolates only the incremental repair delta, while superseded comment anchors remain preserved as **Outdated** evidence.
- **Range-anchored comments**: Select any code span and press `c` to leave an inline comment with `Cmd/Ctrl+Enter`, reply in-thread, and resolve/reopen independently of anchor freshness.

## Open directly from the CLI

Besides opening from **Files → Review changes** or a linked Kanban issue card, launch local reviews directly from any terminal:

```bash
farming review <git-dir> <old-revision> <new-revision|now>
```

The CLI reuses the active Farming server for the selected Config instance without restarting running Agents, sharing the same Review identity, Reviewed state, comments, and Notes.

## Closing the serious-engineering loop

1. **[Kanban and automated pipeline](./kanban)**: Trace issues across ordered stages, pin human constraints, collect versioned docs and benchmark evidence, and link straight to Review.
2. **Incremental Review with Notes (this page)**: Audit critical diffs quickly with inline AI walkthrough notes and verify incremental patchset fixes before final sign-off.
3. **Harness evolution**: Archive traces from recurring review rejections, distill concrete guardrail proposals, run isolated Sandbox A/B evaluations, and apply verified rules with full provenance.

## Next steps

- [Kanban and automated pipeline](./kanban)
- [Files](./files)
- [Verify and finish](../workflows/verify-and-finish)
