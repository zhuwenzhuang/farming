---
title: Define success before running experiments
summary: Separate a candidate evaluation from a request to improve the original workload.
scope: general
stage: all
ordinal: 5
---
# Define success

Record the workload, input snapshot, baseline revision, primary metric, acceptance threshold and output contract. Keep latency and resource cost separate. If the request is to evaluate a candidate, report the result and stop there. If the goal is to improve performance, use each result to choose the next action within the agreed budget.

Before another run, state which explanations it can distinguish and how the result would change your decision. Reuse valid measurements. If the remaining options exceed the budget, report the unmet target, the best evidence so far and the cost of the next useful test.
