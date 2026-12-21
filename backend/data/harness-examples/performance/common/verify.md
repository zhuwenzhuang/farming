---
title: Measure the original workload
summary: Compare equivalent outputs and distinguish local savings from end-to-end gains.
scope: kanban
stage: verify
ordinal: 30
---
# Measure the original workload

Hold inputs, environment, concurrency and cache policy constant. Record the exact revisions, command, switch values and evidence for each arm. Reject a comparison if outputs differ.

- **Path missed.** Check the selection conditions against the actual plan.
- **Path hit, work unchanged.** Inspect the counters for repeated or displaced work.
- **Less work, unchanged latency.** Check overlapping branches and new overhead. Report the latency target as unmet.
- **Promising result.** Confirm on the original workload. Report absolute and relative changes against the full baseline, including regressions and measurement uncertainty.

Label subset results and estimated bounds explicitly. Repeat a measurement only when it can resolve a specific uncertainty.
