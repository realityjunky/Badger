# Version the Runtime Contract and pin execution builds

**Status** · Accepted for Phase 1 on 20 December 2026.

## Context

[Phase 0](0070-run-report-baseline.md) froze three reports. An adapter could
still accept a different set of fields, interpret a missing event as a
complete report, or resume a Run under a different implementation with the
same protocol hash. A deployment needs to know both which observations it
can understand and which Runs it may change.

## Runtime Contract v1

The kernel owns the [schemas](../../packages/kernel/src/workflow-runtime/schema.ts)
and [parsers](../../packages/kernel/src/workflow-runtime/contract.ts). The
`@realityjunky/badger/runtime-contract` entry exposes browser-safe structural
schemas and negotiation. `workflowRuntimeJsonSchema(name)` emits JSON Schema
draft 7. The Node entry `@realityjunky/badger/workflow-runtime` adds semantic
checks, including receipt bindings, finding counts, byte limits, execution
identity, revision and trajectory sequence. Both the server and the Operator
MCP use these checks. The machine submission schema excludes Decision answers.

- `WorkflowRuntime.readReport` and the generated `workflow-state.mjs report`
  return the existing report shape. `report v1` and
  `workflowRuntimeReportEnvelope(report)` add a `badger-runtime-report`
  envelope with `contractVersion` and `capabilities`. A versioned message
  must validate as that version. Never retry a rejected envelope as legacy.
- `parseWorkflowRuntimeReport(value, expected)` accepts either form. Supply
  the known Run ID, execution, minimum revision, cursor and last sequence
  when checking a delivery. The parser rejects mismatched observations,
  unknown record fields, excessive payloads and noncontiguous event tails.
  Evidence and event data remain extensible. Use
  `redactWorkflowRuntimeContract` for diagnostics that omit free text,
  paths, inputs, evidence, answers and event bodies.
- The HTTP service advertises `runtimeContract`. An absent offer supports
  older peers. For a present offer, require version 1 and the capabilities
  needed for the operation. The current set is `reports`, `findings`,
  `trajectory`, `recovery` and `execution-compatibility`. An offer may
  advertise future capabilities. A v1 report uses the v1 vocabulary.
  Existing event batches and recovery queues keep their wire shapes.
- The mirror accepts identical event retries, records gaps and checks a
  submitted observation against the registered execution. A rejected
  observation cannot replace the last accepted one. A blocked submission
  can return findings without advancing the durable Run. The mirror
  reflects the durable report. Only a signed-in person can answer a gate
  and the local runtime still verifies that answer before advancing.

## Choosing a runtime for a Run

A new execution records five fields together. The initial build ID is
`badger-runtime-0.1.2+contract.1`, the runtime contract and package schema
are both version 1, the protocol schema is 1 or 2, and the stored policy is
`pinned-v1`. Change the explicit build ID in
[versions.ts](../../packages/kernel/src/workflow-runtime/versions.ts) when
shipping a different runtime implementation. Rebuild the generated bundle
and check the fixtures before distributing that build.

The execution pin travels with Run state, the start event and durable
evidence. It sits outside the hashed compiled protocol and Skill snapshot,
so it does not change the historical interpretation of their hashes. A new
generated package binds the pin in its evaluation manifest. Publication
preview includes it in the confirmation digest. The service checks the
verified package at publication and registration, and the installer checks
the selected bytes before presenting its plan. Existing published bytes
are never regenerated in place.

All five fields absent identifies a pre-contract execution. Supported
legacy Runs keep their original identity through recovery and subsequent
submissions. Partial pins and unsupported versions are rejected. A newly
started Run on this runtime receives its own pin even when the input
protocol comes from an older package. Matching protocol, package, snapshot,
capability, resolver and durability evidence still applies.

Configure the [deployment policy](../../packages/kernel/src/workflow-runtime/compatibility.ts)
through `createWorkflowRuntime(phaseHost, { compatibilityPolicy })`. The
same rules govern manual and standalone locations. Inspection and reporting
remain available without permission to advance a Run.

| Mode | New Runs | Existing Runs |
| --- | --- | --- |
| `resume` (default) | Use this build | Accept this build and supported legacy Runs. `acceptedRuntimeBuildIds` explicitly admits other tested source builds for existing Runs. |
| `drain` | Refuse | Finish work pinned to this build and supported legacy work. Keep this deployment available until those Runs finish. |
| `migrate` | Refuse | Allow only a confirmed handoff for the exact Run, execution and target build. |
| `refuse` | Refuse | Refuse resume, submit and recovery. |

Set `allowLegacy: false` to disable ordinary legacy resume or drain. A
deployment rejecting an execution reports `runtime-incompatible` with
required action `stop` before advancing it. A source-build allowlist does
not authorize installing a differently pinned package for new work.

For an execution handoff, review the Run ID, stored execution, target build
and contract version. Compute `workflowRuntimeMigrationHash(runId, execution)`
and supply `migration: { confirmed: true, confirmationHash }` only after
explicit confirmation. The authorization covers that execution on that
build. It does not rewrite the source pin, migrate storage schemas,
download a runtime or grant permission to approve a gate. Subsequent
processes must still be configured to accept that execution. Keep the
original build available for Runs that cannot be admitted.

## Conformance

From the workspace root, build first and run the following checks.

```sh
npm run build
npm test -w packages/kernel -- test/workflow-runtime-report-baseline.test.ts test/workflow-runtime-contract.test.ts
npm test -w packages/mcp -- test/runtime-contract-conformance.test.ts
npm test -w packages/web -- test/runtime-contract.test.ts
node docs/examples/contract-inventory.mjs --check
```

The [shared fixtures](../../packages/kernel/test/fixtures/runtime-contract.ts)
preserve the original report JSON and explicitly account for new pins.
The [adapter suite](../../packages/mcp/test/runtime-contract-conformance.test.ts)
runs published receipt and Decision workflows. It compares whole reports
from the kernel, a fresh generated script process, the MCP delivery and the
HTTP mirror, including recovery, rejected observations and person-only
sign-off. These are the initial conformance cases. Broader generated
protocol coverage and durable job orchestration remain outside Phase 1.

This decision preserves [local execution](0035-local-runtime-run-mirroring.md),
[Run integrity](0037-run-integrity-and-recovery.md) and
[human sign-off](0005-agents-draft-people-sign-off.md).
