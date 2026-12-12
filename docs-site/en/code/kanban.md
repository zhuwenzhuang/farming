---
description: Coordinate multi-Agent tasks across design, implementation, verification, and review with Farming Code Kanban and Harness workflows.
---

# Kanban and automated pipeline

Kanban is Farming Code's task-oriented view alongside Projects, Files, and Review. While Projects organize live Agent sessions by repository, Kanban tracks work across stages so multiple Agents can pick up, hand off, verify, and finish tasks through one authoritative lifecycle.

Open **Kanban** from the bee icon in the Farming Code sidebar (or directly at `/kanban`).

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

## Next

- [Farming Code overview](./overview)
- [Projects and Agents](./projects-and-agents)
- [Files](./files)
- [CLI overview](../cli/overview)
