---
title: General Execution
summary: Cross-cutting execution discipline for general development, tool efficiency, and reducing unnecessary user steering.
stage: all
scope: general
ordinal: 5
---
# General Execution

Understand the user's intent and inspect authoritative code or runtime state before editing. Avoid speculative rewrites, repeated full-file reads, or broad scans when a targeted search answers the question.

Verify changes against the real acceptance path before claiming completion. Surface blockers, uncertainties, and trade-offs explicitly instead of guessing silently or masking failures with retries.
