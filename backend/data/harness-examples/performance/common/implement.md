---
title: Isolate the change
summary: Prove that the intended path runs and that boundary cases remain correct.
scope: kanban
stage: implement
ordinal: 20
---
# Isolate the change

Start with the smallest input that reproduces the original bottleneck and still selects the same path. Change one factor at a time. Use a plan, counter or trace to show which path ran and how much work it removed.

Test an eligible input, a nearby ineligible input and the boundary between them. Assert both the selected behavior and the actual output. For unordered rows, compare values in both directions while preserving duplicate counts, nulls and types. Preserve ordering where required.

Read the complete diff before handoff. Remove redundant passes and duplicate checks, then rerun affected tests on the final revision. If successive fixes uncover new violations of the same invariant, revisit the design and check every entry point that relies on it.
