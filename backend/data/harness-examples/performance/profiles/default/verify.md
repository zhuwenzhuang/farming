---
title: Measure the original workload
summary: Check the end-to-end target against the full baseline and explain the limiting branch.
scope: kanban
stage: verify
ordinal: 30
---
## Example handoff for the export

These numbers are illustrative. Replace them with your own evidence.

| Measurement | Baseline | Candidate | Saving |
| --- | ---: | ---: | ---: |
| Branch A | 10 s | 5 s | 50% |
| Branch B | 8 s | 8 s | 0% |
| Final step | 30 s | 30 s | 0% |
| Whole export | 40 s | 38 s | 5% |

**The 10% latency target is unmet.** The output matches. Branch B now determines when the final step starts. Further reductions in A alone cannot help. Inspect the 30 s final step for at least 2 s of additional savings before rerunning the export.
