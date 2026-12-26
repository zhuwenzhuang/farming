---
description: Track multiple Agents and issues on one Kanban board, evolve shared Harness rules, and hand off cleanly into Incremental Review with Notes.
aside: false
pageClass: wide-showcase-page
---

# Kanban and automated pipeline

Kanban is Farming Code's task-oriented view alongside Projects, Files, and [Incremental Review](./review). It lets multiple Agents advance multiple issues in parallel across design, implementation, verification, Harness evolution, and human review under one traceable lifecycle.

Open **Kanban** from the bee icon in the Farming Code sidebar (or directly at `/kanban`).

<WorkflowShowcase initial-tab="board" :show-title="false" />

## Board and stages

The board organizes cards across four lanes — **Backlog**, **Doing**, **Review**, and **Done** — adapting between four, two, and one column as the viewport narrows.

- Each card follows an ordered stage pipeline. When no custom workflow is supplied, cards start with **design**, **implementation**, and **verification** stages.
- Stages can declare substeps, owners, notes, and budgets. Selecting a stage on a card expands its substeps in place.
- Resolving work requires completing the required stages and passing through **Review**, whether moving a card to Done or closing it from the CLI.
- Clicking any live or historical Agent on a card opens that Agent's full Chat or Terminal session, with a header anchor to return to the same board position.

## Use a Project Harness

Click the board title to switch boards or choose **Kanban settings → New board**.
Select a mounted Project. Its name supplies the suggested board ID, which you can edit.
Enter the relative path to its Harness and select any other Projects sharing the board.
You can also run these commands from the Project root.

```bash
farming kanban bind studio --project "$PWD" --harness harness
farming kanban boards
farming kanban prime --board studio
```

A minimal `harness/` contains `prime.md`, `plan.md` and `workflow.yaml`.

```yaml
stages:
  - id: plan
    name: Plan
    substeps: [brief, {parallel: [lighting, timing]}, storyboard]
```

An Agent uses the board linked to its Project. If several match, add
`--board studio`. `claim --next` returns the current Stage guide. Update the
workflow for future Issues without changing the steps on existing cards.
Unbound Projects continue to use the default board.

For two types of work on the same board, use `issue_types` in place of
the top-level `stages`. Each entry has an `id`, a display `name`, a `prefix`
and its own `stages`. Put manual numbering rules in `prime.md`. For example,
an Agent can create `ASSET-1` for a model and `FILM-1` for a film. Farming
selects the workflow by prefix. Use `farming kanban claim --next --issue-type asset`
to claim only model work.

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
- **Documents and evidence**: Cards hold revisioned documents, including project-specific documents, comments, dependencies, and immutable work records.
- **Agents directory and replay**: Inspect participants with `farming kanban agents`, and step through the timeline of stage transitions in the browser **Replay** view or via `farming kanban replay`.

## Harness and iterative improvement

Kanban connects directly to Farming's **Harness** workflow so teams can standardize and continuously refine how Agents execute pipeline stages:

- `farming kanban prime` and `farming kanban guide` load shared chapters (`kanban/harness/common/`) composed with owner chapters (`kanban/harness/profiles/<owner>/`), or Farming's built-in generic guides.
- On the default board, open the **Harness** workbench from the Kanban header to browse archived raw session traces (`farming session archive`), review distilled guide proposals, and compare Baseline vs Candidate guides in snapshot-based sandbox evaluations before applying changes.

## Human review and evidence loop

For codebases that need rigorous sign-off, Kanban pairs directly with **[Incremental Review with Notes](./review)** so reviewers focus on invariants instead of wading through raw diffs:

- **Pinned human constraints**: Constraints written by engineers stay pinned on the card and govern every subsequent Agent stage.
- **Disproved work keeps its proof**: When adversarial testing refutes an assumption, the card closes as **Disproved** with its counterexample and feeds straight back into the Harness.
- **Human sign-off with inline Notes**: Before entering **Review**, Agents attach versioned docs, full-suite metrics, and read-only walkthrough [Review Notes](./review) directly onto the diff so reviewers audit invariants and incremental patchset fixes quickly.

## Next

- [Incremental Review with Notes](./review)
- [Farming Code overview](./overview)
- [Projects and Agents](./projects-and-agents)
- [Files](./files)
- [CLI overview](../cli/overview)
