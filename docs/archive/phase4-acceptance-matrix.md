# Phase 4 acceptance matrix

Archived evidence for [Phase 4](../badger-architecture-history.html#2026-12-21-evidence-operations) at `9387418` on 21 December 2026. The results below describe that campaign. See the [documentation index](../README.md) for current guidance.

The reference revision is `a6e79f5`. These checks exercise the working tree locally. Production health, database reachability and the server and worker image tags were checked at that reference revision. This is a point-in-time observation. It does not establish a production monitoring interval or the deployment of Phase 4.

## Validation record

| Check | Observed result |
| --- | --- |
| Root build, lint and formatting | Passed. Vite emitted its large chunk warning. Formatting ran after the tests finished. |
| Full root suite | 1,874 passed, 9 skipped. Kernel 1,069, hosts 33, server 629, MCP 63 and dashboard 80 passed. Hosts skipped one and server skipped eight. |
| Isolated PostgreSQL 17.9 | 135 tests passed across 11 server files. A separate targeted rerun passed both approval and publication rollback scenarios with lineage comparisons. The temporary instance was stopped and removed. |
| Local Playwright | Three desktop journeys passed at 1280 px. They covered light and dark recovery plus gate delivery, lineage navigation, redaction and language switching. The gate fixture starts its test clock at the host time so the real runtime checks an unexpired attestation. |
| Inventory and source checks | Public DTO and operation inventory checks passed. The registry has 351 entries including 40 Agent tools and 254 method entries on 211 HTTP paths. The HTTP test checks declared methods, not all possible request bodies. |
| Compatibility | Git reports no change to runtime assets or SQL migrations. The runtime bundle digest remains `1c83b9b69471be3928c2631f692315addd0f8d3b6bd24e2295c27524d13369f2`. |

## A · Evidence and provenance

| Requirement | Implementation | Evidence and interpretation |
| --- | --- | --- |
| Identity, revision, kind, subject, producer, time, policy, execution, digests, parents, redacted typed payload | [Kernel envelope](../../packages/kernel/src/provenance.ts) and [Run projection](../../packages/kernel/src/run-provenance.ts) | [Provenance tests](../../packages/kernel/test/provenance.test.ts) read all three Phase 0 fixtures and compare original reports before and after projection. Missing historical fields stay nullable. |
| Stable hashes, signatures, verifier pins and local execution | No changes to the runtime asset, verifier, snapshot, Decision or authoring canonicalization | [Verification and signature suite](../../packages/kernel/test/workflow-runtime-verification-receipt.test.ts), [snapshot suite](../../packages/kernel/test/workflow-runtime-snapshot.test.ts), [six-lane hash tests](../../packages/kernel/test/authoring-protocol.test.ts) and frozen asset checks |
| Current selection, changed bound inputs, producer, execution, policy, Attempt and artifact version | Compare expected and observed digests, selected versions, subsequent visits and recorded supersession | Provenance tests change individual predicates and the accepted projection. [Artifact receipt tests](../../packages/kernel/test/workflow-runtime-artifact-receipt.test.ts) check actual file freshness independently. |
| Transitive invalidation and unrelated evidence | Forward traversal follows the declared parents. Reverse traversal reports affected IDs. | Independent branches, changed parent versions, reversed input order and conflicting producers in the provenance tests |
| Malformed, missing, conflicting, cyclic or excessive dependencies | Closed payloads, bounded visited sets and no lookup beyond the authorized records | Provenance failure cases cover omitted parents, duplicate IDs, invalid payload, cycle and depth, count and output limits. The response marks missing context. |
| Content, attestations and Phase handoff | Consume stored reference hashes, scoped outcomes, Decision and service attestation, imported manifest and material hashes | [Handoff suite](../../packages/kernel/test/workflow-phase-handoffs.test.ts) traces the receiving artifact. [Browser gate](../../packages/web/e2e/run-gates.spec.ts) navigates the recorded Decision and attestation in both directions. |
| Authoring, evaluations, certification, review and publication | [Service projection](../../packages/server/src/provenance.ts) reads generation, both output histories, evaluation jobs, signed gates and publication references | [Publication tests](../../packages/server/test/publications.test.ts) check the authorized release chain and stable replay. The kernel still determines readiness. |
| Authorization and redaction | Existing Run, version, audit and study access checks precede selection. Raw paths, answers, reports and credential fields are omitted. | [Run authorization](../../packages/server/test/runs.test.ts), [audit page authorization](../../packages/server/test/audit.test.ts), [study comparisons](../../packages/server/test/source-study.test.ts) and synthetic protected values in kernel and browser tests |
| Dashboard explanations | [Evidence lineage](../../packages/web/src/components/Provenance.tsx) in Run evidence and publication review | [Rendering test](../../packages/web/test/provenance.test.ts) checks stale reasons. Browser checks cover navigation, language switch, gate delivery and [light and dark recovery](../../packages/web/e2e/run-integrity.spec.ts). |
| Replay, rollback, recovery, audit and outbox | Read-only projection. Existing writers and transaction context remain unchanged. | Publication failure injection compares the graph before and after outbox failures. [Run integrity](../../packages/server/test/run-integrity.test.ts), [notification tests](../../packages/server/test/notifications.test.ts) and [migrations](../../packages/server/test/migrations.test.ts) exercise durable records. |

## B · Operations and adapters

| Requirement | Implementation | Evidence and interpretation |
| --- | --- | --- |
| Account for public names and contracts | [Registry](../../packages/kernel/src/operations.ts) and [generated inventory](../operation-inventory.md) | [Kernel tests](../../packages/kernel/test/operations.test.ts) compare live methods, script command branches, Creator commands and host commands with the registry. [MCP profile tests](../../packages/mcp/test/operations.test.ts) compare advertised tools, schemas and read hints. |
| Schema, authority, permission, confirmation, replay, redaction and findings | Each entry carries its revision, schemas, byte ceilings, policy, compatibility and owner | Registry tests check metadata, uniqueness and malformed input. Extensible adapter responses use JSON envelopes. The route and domain checks supply their field-level constraints. |
| Equivalent invalid inputs, canonical results and findings | The normalized machine input reuses the Runtime Contract. The factory derives script usage. | Kernel tests compare invalid shapes and script schemas. [Cross-adapter conformance](../../packages/mcp/test/runtime-contract-conformance.test.ts) drives real scripts, runtime, MCP, HTTP reports and blocked findings. Existing raw CLI shorthand remains supported. |
| No Agent sign-off or token bypass | Person-only actions stay separate. The MCP relays an authenticated answer through the existing handler. | MCP profile checks, [Run gate tests](../../packages/server/test/run-gates.test.ts), publication token refusals and the real browser gate |
| Reject incompatible peers before mutation | Operator access negotiation precedes package installation and start. Existing Run access rechecks advertised capabilities. | The incompatible-service fixture checks requested URLs and an empty project. The legacy no-offer case remains supported. |
| Identical retries, conflicting IDs and stale revisions | Service replay stays keyed by actor and request binding. Runtime uses action and revision fencing. Drafting retains job leases. | Cross-adapter test repeats a gate request, changes its digest and checks a single transition. [Drafting jobs](../../packages/server/test/drafting-jobs.test.ts) and [runtime durability](../../packages/kernel/test/workflow-runtime-durability.test.ts) check stale work. |
| Preview-bound host installation | Shared target and confirmation schemas feed the CLI and MCP. The installer retains its lock, saved digest and target recheck. | [Host install](../../packages/hosts/test/install.test.ts), [MCP host tests](../../packages/mcp/test/hosts.test.ts) and CLI tests |
| Existing HTTP, dashboard and package clients | Shared route templates and method selection, typed MCP bindings and unchanged generated adapters | [HTTP method conformance](../../packages/mcp/test/http-operations.test.ts) checks the Allow header on registered paths. Script asset digests, workspace exports and browser tests cover existing clients. |
| Authority and recovery | No new execution, approval, publication, validation, lease or outbox store | ADRs [0076](../adr/0076-evidence-compatibility.md) and [0077](../adr/0077-operation-registry.md), plus the existing Phase 1–3 suites |

## Limits of this evidence

- The graph describes recorded bindings and is scoped to one authorized view. It cannot rehash remote files, independently check a signature from a reference alone, or infer a missing cross-Run dependency. Older incomplete records may be unknown.
- The machine-schema comparison begins after script argument normalization. Existing generated scripts retain their parser and bytes. Raw CLI and MCP argument syntax differ.
- A method check verifies the registered routes. A new independent HTTP handler that bypasses the registry needs explicit inventory review. Runtime methods, named commands and advertised MCP tools have direct discovery checks.
- No schema or persistent record format changed. Migration 0065 stays the latest. The independent PostgreSQL tests use isolated databases. A new backup and restore rehearsal was not required or performed.
- No Phase 5 work, new transport, production mutation or deployment is part of this change.
