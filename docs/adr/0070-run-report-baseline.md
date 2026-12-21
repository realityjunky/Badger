# Freeze the observable Run report before versioning it

**Status** · Recorded for Phase 0 on 20 December 2026.

## Context

The public WorkflowRuntime exposes a committed report. The local MCP adds queue
and recovery metadata, the server records a mirror and the dashboard consumes a
subset of those records. These shapes overlap. A field on a browser type or a
version on a projection can be mistaken for the full wire contract.

## Decision

Use the JSON returned by `WorkflowRuntime.readReport` as the baseline for a
committed Run observation. Keep synthetic examples of a pending machine action,
a pending Decision with a file receipt, and completion with a Decision Receipt.
Keep timestamps, hashes, ordering, nulls and optional field presence observable.
The test controls time and substitutes only known temporary paths.

The [contract baseline](../contract-baseline.md) identifies the owner of each
fact and the [public data type inventory](../public-dtos.md) links to declarations.
They document current behavior. Runtime code continues to determine transitions,
Completion and recovery. The service remains responsible for the identity of the
person who signed off, its audit and its mirror. MCP delivery can retry independently.

## Consequences

- Review a changed example against the public runtime and each affected adapter.
  An intentional change should explain how existing reports will be read.
- Keep local storage files, credentials, real answers and real artifact contents out
  of fixtures. Capturing an actual user Run would tie the test to private data.
- A snapshot of TypeScript declarations alone would miss serialization, redaction
  and cursor behavior. A snapshot of the HTTP response alone would conflate
  service registration with local execution.
- This decision adds no wire version, build pin, parser, new storage format or
  promise about compatibility duration. Those decisions require separate review.

This preserves [kernel authority](0002-collaborative-service-in-scope.md),
[personal sign-off](0005-agents-draft-people-sign-off.md),
[local Run authority](0035-local-runtime-run-mirroring.md),
[gate answers](0036-dashboard-run-gates.md) and
[recovery evidence](0037-run-integrity-and-recovery.md).
