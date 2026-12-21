---
title: Locate the bottleneck
summary: Check that the candidate can run and bound its effect on the critical path.
scope: kanban
stage: design
ordinal: 10
---
# Locate the bottleneck

Use a trace or actual execution plan from the target workload. Find the slow operation, its dependencies and the conditions that select its implementation. Check input size, data layout and runtime settings against those conditions. If the workload bypasses the candidate, resolve the mismatch before scheduling a benchmark.

Estimate the maximum possible saving after accounting for parallel work. Check whether that saving can meet the target. Document which outputs must stay identical and where an existing implementation can be reused.

**Illustrative case.** An export takes 40 s. Two branches start together and take 10 s and 8 s. A final step waits for both and takes 30 s. Even eliminating the longer branch entirely saves at most 2 s. A 10% target requires 4 s, so investigate the final step before funding a full run.
