# Verified Phase handoffs, contract 1

[ADR 0063](adr/0063-verified-phase-handoff-bundles.md) defines the design. The unit of reuse is a reviewed **deliverable**. A package that does not declare this feature retains its existing generated runtime and hashes.

## Same-publication handoffs

[ADR 0081](adr/0081-phase-runtime-and-seals.md) describes the native build. Use `phaseHandoffs.version = 1` with one fresh entry, one intake, one base and optional attached fixed JSON slots. The broader field table below remains a design target. Every target uses this exact publication and installation. There is no arbitrary Node start, imported grant or executable bundle adapter.

The source transition records a seal digest under its successful outcome. The seal binds the artifact version, producer, contract hash and optional parent. Snapshot files live under private Run storage at `.badger/phase-seals`. Do not edit or delete them. Current export checks both the original selected version and the snapshot. Subsequent mutation of the original file currently makes the source ineligible. Historical Runs lacking native seals remain readable.

Select candidate sources in Runs. Use the suggested arguments with Operator status, a new local Run ID and any required empty output roots. Discovery is provisional. The connected host rechecks registrations and the complete current mirrored observations. Compare the sorted bundle hashes and conflict variants. After personal confirmation call start with the same publication, Run, roots and `handoff: { sources, previewHash, requestId }`. The request ID defaults to the target Run ID for older callers. The binding is local to this target. Retry unchanged after a lost reply. Inspect an ambiguous or incomplete intent before recovery.

The admission action rechecks the sources and writes one indexed target artifact. Retry accepts byte-identical material only. The committed producer is the receiving Attempt. The package's reconciliation Node supplies a candidate. Review covers the admitted and reconciled artifacts. A fresh authorization covers the prepared versions before protected use. A conflicting variant remains visible in the preview under the keep-distinct policy. Consult [the archived Phase 5 checks](archive/phase5-acceptance-matrix.md) before enabling this profile in a deployment.

### Source proof and conflict review

On a multi-source admission the receiving Run page reads the recorded bounded manifest, validates source ordering against the bundle list and shows every conflicting variant. The person can mark each boundary to keep distinct. The resulting JSON is input for the connected Operator. The dashboard does not write local files or sign a Decision on the person's behalf. A new revision clears unrecorded selections. The kernel validates all dispositions and the two local Decisions independently.

The Operator requests `GET /runs/:runId/access?phaseSource=1` through the authenticated service. A matching registration, completed observation, exact published entry and stored gate attestations are required. The service replays the historical preview at acceptance time and returns a digest. Live authorization remains a separate check on each access. A missing digest, mismatched projection or changed continuation stops export.

For a conflict, compare the variants in the target-owned admission record. The reconciliation submission must supply `evidence.phaseDispositions`, an ordered array containing the exact boundary and variants for every reported conflict and `disposition` equal to `keep-distinct`. An omitted or changed list blocks review. Do not invent a merge. Inspect the reviewed versions before making the separate authorization Decision.

## Two different journeys

| Situation | What the operator sees | Runtime consequence |
| --- | --- | --- |
| Still in the source Run | Optional assessment, then **Finish** or **Continue** | A real Decision before completion. Continue checks the original current versions and records fresh authority. No import. |
| Source already completed | **New Run from results**, eligible sources and their evidence | A new Run, new output root and local admission Attempt. No change to any source. |
| Source paused, interrupted, superseded or incomplete | Why the boundary is unavailable | Resume or recover the source through its own protocol; do not export an intermediate state. |

The existing map `interfaces` still describe producer/consumer exchanges.
`projectWorkflowHandoff` is a bounded, sometimes redacted projection, **not**
the export format or a trusted input. Recovery restores one Run. An upstream
return invalidates work in that Run. Neither can introduce foreign evidence.

## Authoring contract

The following field names specify the proposed map extension. Compile it once
from `WorkflowMapContract` through `WorkflowInput` to `WorkflowProtocol`.
The kernel owns validation, normalization and hashing; the service, dashboard,
generated adapters and evaluations consume that projection. Require a new
protocol schema (2) and `verified-phase-handoffs` capability for the extension.
Keep the existing revisioned Attempt, Decision, versioned artifact and durability
semantics. Reject unsupported hosts before any start or native side effect;
never drop the extension when importing a Plan back into a map.

| Map record | Required contents and compiler checks |
| --- | --- |
| `phases[]` | Stable `id`, `label`, member Node IDs and boundary IDs. A Node has at most one leaf Phase. Common controls can be outside. Grouping creates no edges, new Attempts or loop allowances. Ordinary Cycle and return validation still applies. |
| `boundaries[]` | `id`, producing Phase, sealing Node, `bundleType`, `payloadVersion`, artifact slots, required source outcomes/Decisions/checks and eligible terminal outcomes. Each slot names a unique logical key, source artifact ID, media type, byte limit and required/conditional rule. An attachment references its exact base seal. |
| `entryPoints[]` | Unique `id`, `label`, `mode` (`fresh` or `handoff`), `firstNode` and, for handoff only, `intakeId`. Exactly one fresh default. A public entry is not a user-supplied Node ID. |
| `intakes[]` | `id`, allowed producer tuples, `minSources`, `maxSources`, required attachments, slot mappings, admission Node, reconciliation Node, review Decision, downstream authorization Decision and protected destinations. Declare explicit finite bounds and the versioned Output Schemas for local results. |
| `adapters[]` | Stable ID, revision, role (validator or reconciler), package-relative implementation and dependency hashes, input/output schemas, operating limits and allowed effects. Bind to reviewed package files, not executable content or paths in a bundle. |

Each allowed producer is **one tuple**, not independent lists whose Cartesian
product would admit combinations never reviewed: Workflow identity, publication,
published directory hash, protocol hash, boundary, bundle type, envelope version,
payload version and exact source package pin. `self` means this exact
publication resolved at installation, not any later version or a self-referential
package hash. Validate the runtime package and snapshot identities separately
against compilation of the named publication. Labels and version ranges are not
trust roots. All entries in contract 1 use the same Workflow and installation.

Compile one initial dispatch control into the graph. It routes once on the
immutable start selection to the declared first Node. Entry selection is not a
machine-supplied routing field, reviewer attestation or standing permission.
No incoming transition may re-enter dispatch. A fresh start accepts no source
references. A handoff starts at its admission Node, which needs no prior local
approval. There is no transition directly from dispatch to protected work.

### What the factory must ask and prove

At each candidate deliverable ask: **finish here, continue here, reuse later,
or which combination?** Is an assessment optional, mandatory or exclusive?
Which outputs can be combined, what is the conflict policy, which Decisions
are historical evidence, which must be renewed, and what invalidates the seal?
Record cited answers and unresolved choices in the same map. Never infer a
permission, adapter or success edge from the existence of a file.

- Warn on an assessment that ends while a sibling consumes the same input, an
  unused reusable result, or ambiguity between optional and exclusive routes.
  Show the affected path and require a disposition before freezing that map.
- Block unknown or disabled references, duplicate IDs, unbounded sources,
  mutable-only exports, missing adapter evidence, and routes with no terminal
  outcome. Reject a many-source intake without reconciliation.
- For each entry, check reachable success paths with the declared skip and
  return cases. At joins, retain only guarantees common to all incoming paths
  unless a checked predicate proves a variant. A required source slot must
  exist before sealing. Every path to protected work must establish its local
  artifacts, review and exact Decision choice; a return cannot resurrect a
  superseded producer. Reject an unprovable path with a counterexample.
- Generate the Phase diagram, entry/finish choices, Node instructions, recovery
  rules and test matrix from those declarations. Show omitted checks and the
  difference between an earlier review and today's request in the preview.
  Pin the compiled contract and adapters in the candidate and evaluation.

## Evidence and identity

**Seal before mutation.** As part of the sealing action, verify selected
versions, latest non-superseded producer Attempts, matching Decision scopes,
verification results and required outcomes. Snapshot the declared bytes into
private, immutable content storage while their source versions are verifiable.
Record a seal digest in the source transition. A shared file that will change
needs a separately versioned snapshot or a checked projection at this point.
An attachment seals separately and names the base digest; it cannot replace
the base. A return affecting a dependency retires the seal and its dependent
attachments for selection, retaining the history.

**Export after completion.** Only the latest valid seal at a permitted
successful terminal outcome is eligible. Derive the export read-only from
the committed source plus sealed bytes. Capture completion identity separately
from seal identity: a Run can do more work between the two. Neither hash
includes itself or requires rewriting the completed Run.

The following records define the data exchanged. Lists are ordered by stable
keys; fields are required except those marked optional. Digests are SHA-256.

| Record | Data bound by the record |
| --- | --- |
| `source` | Deployment and registration IDs, Workflow and version IDs, publication ID and directory hash, protocol/runtime package/snapshot hashes, Run ID and test flag, boundary ID, seal Attempt/action/revision and seal digest, terminal action/revision/outcome and committed event digest. |
| `slot` | Logical key, source artifact ID and version, media type, byte count, content digest, producer `(runId, nodeId, cycleId or null, attemptId, actionId, revision)` and matching evidence references. |
| `proof` | Kind, immutable locator within the registered source, canonical record digest, scope/version references and result. Decision proofs use action, choice, reviewer attestation and scope; verification proofs use receipt ID, checker pin and result. Keep full records local. |
| `manifest` | `kind = workflow-handoff-bundle`, `schemaVersion = 1`, `bundleType`, `payloadVersion`, `source`, sorted `slots` and `proofs`. No target, token, machine path, inline payload or executable. |
| `selection` | One base manifest hash per source, plus ordered attachment hashes. An attachment must match the same registration, terminal revision and base seal. Count bases, not attachments. Reject repeated bases, duplicate origins or inconsistent attachments; an exact request retry is not another selection. |
| `admission` | Selection digest and per-source outcomes, target execution identity, entry, Run, revision, Attempt, action, verification policy and adapter hashes, origin-to-local version mapping, check receipt references and result digest. The target event binds the new versions and receipt together. |

`bundleHash = canonicalHash(manifest)` using the kernel's stable JSON encoding.
Reject duplicate keys, unknown fields, invalid encodings, noncanonical IDs and
out-of-bounds values. Hash raw payload bytes separately. Keep the digest and
any attestation **outside** the manifest. Bind the sorted selection, entry ID,
target publication, target Run ID, root binding identities, adapter pins and
policy revision in the start preview digest. The target cannot select a weaker
policy by changing the manifest. The admission receipt hashes only already
identified versions; its own digest is not part of any payload it identifies.

## Admission and review

1. **Discover.** `startRequirements` exposes published entries, counts and
   roots. The host lists only registered sources for the current operator,
   installation and deployment, intersecting current Workflow access with
   token grants. Show a bounded eligibility reason, not file contents. Deny
   unregistered copies, mixed test/real data and unauthorized or offline import.
2. **Preview.** The proposed `exportWorkflowHandoff` operation resolves opaque
   source references through WorkflowRuntime, not caller paths or a posted
   report. Verify the committed source, publication, gate attestations against
   the service, integrity status, selected proof chain and sealed bytes. Refuse
   a pending journal, incomplete mirror or unresolved integrity discrepancy.
   An ordinary local checker remains local evidence, not a signed guarantee.
3. **Start.** After the person confirms the exact preview and separate empty
   output root, `start` accepts `entryPointId`, source references, preview digest
   and request ID. Persist the selection, not foreign ledger rows. The new Run
   begins with empty Decisions and versions. A handoff entry schedules a normal
   pending admission action. A mismatched preview must not fall back to fresh.
4. **Verify and materialize.** Recheck access, source heads, all hashes and
   compatibility before committing. Stage only allowlisted regular data files
   from verified storage under a private target-owned root. Refuse overlapping
   roots, links, traversal, device files, replaced ancestors, aliases and budget
   overruns. Stream, count, hash, then recheck identity and bytes after writing.
   Never execute supplied content. Admit all sources or none. The admission
   Node is the actual local producer; use a bounded manifest plus indexed
   content rather than generating dynamic Node or artifact IDs per source.
5. **Reconcile and review.** The pinned package adapter emits a candidate,
   reversible provenance map and conflict report, even for one source. Present
   unresolved differences for explicit dispositions. Refuse silent merging or
   exclusion. Recompute and revalidate the exact candidate after edits. A
   signed-in person accepts or rejects that candidate with its admission and
   lineage. Technical admission alone grants no permission.
6. **Authorize.** Both fresh and imported paths produce the same versioned
   input contract at a common Node. Require a new local Decision covering the
   exact effective versions and approval proof before protected work. Verify
   the local chain and bytes at presentation, commit, use and resume. Neither
   a source receipt nor an admission receipt satisfies `approvalRequirements`.

The local runtime owns these checks. A service records eligibility metadata,
attests access and human gates, and mirrors redacted lineage and findings. It
does not decide the next Node. Never upload bundle contents, local paths, raw
review text or credentials for discovery. The operator reviews private payloads
locally, matched to the dashboard by digest. No cross-host transfer, recursive
re-export of imported inputs, or unregistered standalone import in contract 1.

The [provenance view](evidence-provenance.md) reads the receiving Run’s accepted admission evidence. A bundle digest identifies the upstream reference inside that Run. It grants no access to the upstream Run or its original files. The view links those references to the admission and the receiving producer’s versions. A missing reference cannot satisfy a gate.

## Durability and failures

Use finite per-contract limits for sources, records, manifest bytes, individual
files and total bytes; enforce the smaller of these and host limits before and
during materialization. Keep large payloads out of state, reports and receipts.
Journal the selection, staged content identities and ownership before promotion.
Publish selections, local versions, verification references and admission in
one revision-fenced transition under the target Run lock. No source writes or
cross-Run mutation transaction. A crash before commit leaves no visible partial
selection. Recover by verifying and finishing the same staged operation or
discarding only proved-owned staging. Ambiguity blocks recovery.

| Condition | Required result |
| --- | --- |
| Same request ID and same preview/action digest | Return the original result; no second Run, Attempt, version or Decision. A changed body with that ID is a conflict. |
| Missing authority, changed source before admission, incompatible tuple, stale seal or bad digest | Block before consumption. Renew access or select verified inputs and preview again; never bypass an integrity failure with a human vote. |
| Verified inputs disagree | Hold for review. A changed proposal invalidates its review and authorization. Changing the source set after start requires a new Run. |
| Source unavailable after commit | Target relies on its own verified snapshots and captured proofs, not live source paths. Preserve the original linkage; later source work cannot silently update this Run. |
| Target data diverges or rework crosses the import boundary | Stop on tampering. For legitimate rework, invalidate dependent target selections and Decisions; request a corrected source deliverable in a new Run, never reopen a source from the target. |

Expose structured findings with stable codes, affected slot or source ordinal,
retryability and required human action. Keep receipts append-only; retain
content while referenced by a live seal or admission. Never silently substitute
a different source on retry.

### Older packages

The first implementation does not admit Runs from packages that do not emit a
native Phase seal. Older published packages remain readable and immutable, but
their completed Runs are not eligible source entries. A future compatibility
reader would require a separate design, adapter pin and acceptance campaign;
it is deliberately outside this rollout.

## Certification and rollout

Prove unchanged old protocol hashes, map round-trip identity and fail-closed
older hosts. Use a generic synthetic workflow with two deliberately colliding
local IDs. Generate and execute cases for every entry and finish/continue path,
zero/one/many/over-limit sources, repeated selections, order independence,
incompatible tuples, modified bytes, forged foreign Decisions, revoked access,
unresolved review, changed candidate and bounded returns. Exercise interruption
before and after promotion, retry after a lost response and overlapping starts.
Assert unchanged source state, exact local producers and absence of leaked data.

Deliver in order: map and diagnostics → kernel seal and admission with recovery
→ host and service previews, gate attestation and lineage → generated guidance
and certification. A package must also prove its own adapter and downstream
checks on the exact candidate; a generic fixture is insufficient. Build,
evaluation, owner approval and publication remain distinct human-controlled
steps under [ADR 0058](adr/0058-workflow-mapping-and-release.md).
