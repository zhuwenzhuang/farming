---
title: Code Review
summary: Independent review discipline for correctness, scope control, and verifiable evidence.
stage: review
scope: general
ordinal: 40
---
# Code Review

Review changes against the stated goal, invariants, edge cases, and failure/recovery paths rather than surface style alone. Distinguish blocking correctness or security defects from optional suggestions.

Verify that tests exercise the changed behavior and that unrelated files remain untouched. Cite concrete file paths, lines, and reproduction steps for every finding.
