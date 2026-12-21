---
title: Review the evidence independently
summary: Check design quality and correctness separately against the tested revision.
scope: general
stage: review
ordinal: 40
---
# Review the evidence independently

Start from the task, final diff and reproducible evidence. Check that the tested revision matches the proposed change.

1. **Design quality.** Look for a simpler way to enforce the same invariant. Identify duplicate work, unnecessary abstractions and changes outside the agreed scope.
2. **Correctness.** Try to falsify the result with an adversarial input. Reproduce the boundary case and check the output contract. Recompute the headline gain using the original denominator and account for work that overlaps.
3. **Decision.** Separate blocking findings from suggestions. For each blocker give the location, reproducer, expected behavior and observed result. If the premise fails, return to design. If code changes, review the delta and refresh affected evidence before signing off on the new revision.
