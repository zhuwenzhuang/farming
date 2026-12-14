---
description: Coordinate multi-Agent work across issue tracing, Harness evolution, and incremental Review with Notes for serious software engineering in Farming Code.
aside: false
pageClass: wide-showcase-page
---

# Kanban and automated pipeline

Casual vibecoding can often skip deep inspection, but critical systems require traceable issue evidence, continuously improved execution rules (Harness), and authoritative human final review before merge.

Kanban is Farming Code's task-oriented view alongside Projects, Files, and [Incremental Review](./review). It connects multi-Agent design, implementation, verification, Harness evolution, and human review into one authoritative lifecycle.

Open **Kanban** from the bee icon in the Farming Code sidebar (or directly at `/kanban`).

<WorkflowShowcase initial-tab="board" :show-title="false" />

## Board and stages

The board organizes cards across four lanes — **Backlog**, **Doing**, **Review**, and **Done** — adapting between four, two, and one column as the viewport narrows.

- Each card follows an ordered stage pipeline. When no custom workflow is supplied, cards start with **design**, **implementation**, and **verification** stages.
- Stages can declare substeps, owners, notes, and budgets. Selecting a stage on a card expands its substeps in place.
- Resolving work requires completing the required stages and passing through **Review**, whether moving a card to Done or closing it from the CLI.
- Clicking any live or historical Agent on a card opens that Agent's full Chat or Terminal session, with a header anchor to return to the same board position.

## Browser and CLI share one API

The browser UI and the `farming kanban` CLI read and write the same authenticated `/api/kanban` backend, persisted atomically per Config instance:

```bash
farming kanban board
farming kanban create <id> --title "<summary>"
farming kanban ready
farming kanban claim --next
farming kanban show <id>
```

- **Exclusive claims and concurrency**: Agents claim cards explicitly and pass `--if-version` for optimistic concurrency. Stale writes return `409` instead of silently overwriting progress.
- **Documents and evidence**: Cards hold revisioned documents (summary, design, walkthrough, test report), comments, dependencies, and immutable work records.
- **Agents directory and replay**: Inspect participants with `farming kanban agents`, and step through the timeline of stage transitions in the browser **Replay** view or via `farming kanban replay`.

## Harness and iterative improvement

Kanban connects directly to Farming's **Harness** workflow so teams can standardize and continuously refine how Agents execute pipeline stages:

- `farming kanban prime` and `farming kanban guide` load shared chapters (`kanban/harness/common/`) composed with owner chapters (`kanban/harness/profiles/<owner>/`), or Farming's built-in generic guides.
- Open the **Harness** workbench from the Kanban header to browse archived raw session traces (`farming session archive`), review distilled guide proposals, and compare Baseline vs Candidate guides in snapshot-based sandbox evaluations before applying changes.

## Closing the loop for serious software engineering

For critical codebases, Kanban pairs directly with **[Incremental Review with Notes](./review)** so humans remain the final authority without drowning in raw diffs:

- **Pinned human constraints**: Constraints written by engineers stay pinned on the card and govern every subsequent Agent stage.
- **Disproved work keeps its proof**: When adversarial testing refutes an assumption, the card closes as **Disproved** with its counterexample and feeds straight back into the Harness.
- **Human sign-off with inline Notes**: Before entering **Review**, Agents attach versioned docs, full-suite metrics, and read-only walkthrough [Review Notes](./review) directly onto the diff so reviewers audit invariants and incremental patchset fixes quickly.

## Next

- [Incremental Review with Notes](./review)
- [Farming Code overview](./overview)
- [Projects and Agents](./projects-and-agents)
- [Files](./files)
- [CLI overview](../cli/overview)
