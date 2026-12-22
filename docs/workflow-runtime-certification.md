# WorkflowRuntime Certification

## Connected Phase admission and recovery

The connected test exercises the exact assembled candidate through fresh Finish and Continue, single and multiple sources, and a second authorization check at admission. Its HTTP fault injector changes one response at a time. Expired access, revoked access, changed proof, wrong runtime build, superseded producer, foreign Decision, stale mirror and missing proof must leave the target's revision, artifacts and Decisions untouched. These are controlled responses on an isolated installation.

The host check installs that publication in disposable project and user directories for each supported adapter. It compares package hashes and script reports and removes each installation. The separate kernel crash test terminates a child process at three journal boundaries, takes the source offline and checks exactly one target producer on replay. This covers local durability independently of service availability.

Build from the root. Run `npm test -w packages/kernel -- test/conformance.test.ts test/workflow-phase-handoffs.test.ts` for deterministic seeds 501 through 512, the capability map and generic Phase fixtures. Reproduce one failure with Vitest's test-name filter and the seed. The map identifies additional durability, repair and rollback suites. Run `npm test -w packages/mcp -- test/runtime-contract-conformance.test.ts test/phase-connected.test.ts` for published script, mirror and connected admission checks. The latter assembles, evaluates, approves and publishes a disposable workflow through HTTP and drives the Operator. It advances the isolated service clock across token windows. Run `npm test -w packages/web -- test/runtime-contract.test.ts test/contracts.test.ts` for browser consumers.

| Package | New execution | Retention |
| --- | --- | --- |
| Protocol 1 | badger-runtime-0.1.2+contract.1 | Original workflow-runtime.mjs retained, including historical hashes |
| Protocol 2 with native seals | badger-runtime-0.1.2+contract.1.phase.1 | Package embeds workflow-phase-runtime.mjs under the standard installed filename |
| Earlier protocol 2 | Use retained deployment for the original package | Existing pin is readable. No inferred native seal or retroactive source eligibility |
| Unpinned legacy | Existing compatibility policy | No upgrade in place |

Deployment operators must retain previous packages and runtime deployments until in-flight work drains. Check the pin, evaluation manifest and protocol before distribution. Never use an execution migration to mint a seal. The wire contract remains v1.


The certification package is validated against one Engine-backed
WorkflowRuntime authority.

Every certification also runs a disposable artifact-receipt fixture through a
generated package and the public WorkflowRuntime API. The `artifactReceipts`
evidence binds the evaluated package hash, identifies the synthetic fixture, and records
external-root verification, the refusal of a Run whose declared root is unbound,
a file larger than 2 MiB, runtime-generated
Completion evidence, stale-Attempt refusal, symlink/junction containment, the
legacy Run-root size cap, recovery in a fresh process, and fixture integrity.
An incomplete or failed receipt fixture blocks certification. The fixture uses
only synthetic files under temporary roots, never a workflow's real outputs.

This document covers standalone runtime certification only. Domain workflow
definitions, source Skills, and domain fixtures belong to separate domain
workflow repositories and are supplied through explicit package sources.

## Package-local checker outcomes

For new packages, declare each supported successful outcome on
`guardrail.verification.localChecker.outcomes`. The following example covers
an action named `check`, one additional guardrail named `approved` and one
required Output Schema field. Both outcomes can lead to the same next Node.

```json
[
  {
    "id": "accept",
    "next": "finish",
    "fixture": "sample",
    "evidence": ["guardrail:check.approved", "report.decision"],
    "artifacts": ["report.settings", "report.result"]
  },
  {
    "id": "skip",
    "next": "finish",
    "fixture": "sample",
    "evidence": ["guardrail:check.approved", "report.decision"],
    "artifacts": ["report.settings"]
  }
]
```

- Give each outcome a unique ID, its exact `routing` values if needed,
  its destination (`null` for terminal), and every applicable output.
  Cover every success route handled by the checker. The separate upstream
  return checkpoint is exercised through its own operation.
- Use qualified `schema.field` and `schema.artifact` IDs. Include required
  Skill calls as `required-skill:node.skill` and enforced augmentations as
  `augmentation:node.skill`. The checker owns all declared outputs. The
  runtime produces the verification for its own guardrail and issues the
  artifact receipts. Do not declare those runtime records as input evidence.
- Return `evidence.checkerOutcome` when there are multiple outcomes. Return
  concrete proof objects under `evidence.guardrails[guardId]`,
  `evidence.requiredSkillCalls[key]` or `evidence.augmentations[key]`.
  Output fields can use `evidence.schemaEvidence[qualifiedId]` or the
  unambiguous field name in `evidence`. A list of check names cannot
  establish a condition. Check the facts before emitting each object.
  Keep the entire verified result unchanged through submission.

### Synthetic execution

The fixture is an export of the pinned checker module. It receives
`{nodeId, outcome, run, roots, runRoot}` for each step from the workflow's
ordinary start. The first two fields identify the target case. Inspect
`run.currentNode` to supply the next synthetic step. Use the disposable
directories in `roots` and `runRoot` for files. Return an object with
these fields as applicable.

- Supply `submission` for a prerequisite machine action or `answer` and
  `reviewer` for a synthetic Decision. The harness supplies action identity.
  A preceding local checker also goes through its packaged adapter.
- Supply `input` for the checker, with optional `inspectRunner` and
  `authorizeRepair` callbacks. Use `preliminary: true` for an earlier
  visit to the same Node in a Cycle.
- For a native operation, supply a stale authorization as `staleInput`
  and a synthetic `executeNative` callback returning a JSON receipt. The
  harness requires stale authorization to fail before that callback, records
  one effect, then interrupts dispatch before the callback returns. It
  reopens the same action and Attempt and checks the saved receipt digest.
  For
  `beforeNative` the receipt is supplied under `resultArgument`. For
  `dispatch`, return a `resume(receipt)` function that constructs verify-only
  input with the exact retained receipt in a top-level argument. Set
  `receiptArgument` in the sample if more than one argument has that value.
  Verification must refuse a missing or changed receipt. Supply a realistic
  `changedReceipt` to override the synthetic mismatched Attempt. The
  `staleInput` overlay must leave the native receipt intact. A verify-only
  fixture can also supply this overlay to test its authorization check.
  No genuine external operation belongs in a fixture.

The harness checks changed evidence and wrong Attempts, submits through
`submitLocalChecker`, reloads the result, and checks the transition, one
passing verification and the expected artifact receipts. See the synthetic
examples in `packages/kernel/test/workflow-runtime-verification-receipt.test.ts`.
Fixtures must be self-contained and quiet on stdout.

Evaluation of these packages requires Linux, Node with the permission model,
`prlimit`, and Bubblewrap supporting `--disable-userns` and `--size`.
The evaluation host must allow unprivileged user and network namespaces.
The runner fails closed if isolation is unavailable. The installation and
ordinary execution of an existing package do not require this test harness.

For a container that cannot create user namespaces, the trusted evaluation
host may set `BADGER_CHECKER_SOCKET` to a private Unix socket. Each accepted
connection runs the same release's `assets/certification/checker-host.mjs`
with socket input and output under an unprivileged account. Enforce connection,
memory and time limits at the service manager. Only the worker needs access.
The worker sends the case identifiers, harness digest, protocol, generated
runtime and adapter, and pinned modules (24 MiB combined). The host validates
the digest and file paths, stages private copies, and runs the installed
harness through the same Bubblewrap isolation. A missing or mismatched host
blocks evaluation. Never expose this socket over a network.

For revisioned packages `runtime.workflowExecution` reports coverage by
assembled hash. The version 2 report lists per-outcome producers and
submission channels. Each observation carries its package hash, the
actual transitions from entry, the target revisions and receipt digests.
The dashboard shows these details separately from runtime and MCP checks.
`untestedNodes` counts a Node as exercised only once it transitions.
`untestedOutcomes` identifies outstanding local checker cases.
`untestedRoutes` also includes unobserved success routes outside checker
cases. Changing the assembled hash or dropping a prerequisite transition
invalidates the report for release. Earlier reports remain in history.
Generic runtime fixtures and initialization contribute no observations.
See [ADR 0068](adr/0068-local-checker-evidence-and-execution.md) for release
and recovery rules.

## Supported contract

The package supports deterministic routes, including explicitly declared
bounded Cycles. Legacy protocols retain
their linear action identity. Opted-in branch protocols declare routing fields
and allowed scalar values; exact equality and conjunction select one matching
success edge or one declared fallback. Ordinary active Nodes compile to
`invoke_skill`; explicit decision Nodes compile to `ask_user` with a stable
question, choices, bounded inputs, rationale policy, and reviewer policy.
Decision responses are revision-, action-, Node-, Cycle-, Attempt-, execution-,
choice-, and attestation-bound. Each accepted decision creates one
identity-bound receipt;
invalid and replayed responses do not mutate state. Each entry gets a
deterministic Attempt and visit ordinal; Engine retries retain the Attempt and
increment its retry ordinal. Declared Cycles require an entry Node, explicit
repeat transitions, and a finite `maxInstances` budget. Cycle identities are
stable per Run, key, and instance ordinal; an exhausted repeat returns a
non-mutating blocker. Versioned artifact declarations use Attempt lifetime by
default and may opt into Cycle or Run lifetime. Accepted updates append
content-bound versions, and later work selects exact accepted ids; incompatible
scope, stale references, and content drift block before mutation. Decision
Nodes may declare bounded artifact and evidence scope. Pending actions and
receipts carry only accepted version ids, hashes, and producer identities;
required references must be echoed by the response, optional references may be
omitted, and drift blocks acceptance before mutation. Scope references do not
add attachment storage or generalized content snapshots.

## Identity

Every Run carries one execution identity containing:

- the normalized Workflow Protocol hash;
- the compiled Engine package hash;
- the immutable Engine Skill snapshot hash;
- the deterministic Workflow Node-to-Engine-step mapping;
- the versioned structured-finding catalog.

Revisioned branch packages additionally carry capability version and resolver
plan identities. The Run state retains the logical revision, current Cycle,
current Attempt, Cycle ledger, visit ledger, retry context, immutable artifact
version ledger, and append-only selection ledger.

Packages can declare a versioned durability profile containing enabled
capabilities, record bounds, record schema versions, and the finding catalog
version. That profile is included in the protocol hash, compiled package
metadata, resolver-plan hash, and execution identity. When the profile is present,
machine and decision submissions must include the observed Run id, logical revision,
pending action id, and complete execution identity.
The optional `mutation-locks` capability binds `runLockBytes` and the `runLock`
schema version in the same profile; it enables the protected per-Run lock
record without changing the public runtime seam.

The logical revision starts at `0` and advances exactly once for each accepted
machine outcome or decision response. Rejected, stale, or route-blocked
submissions leave the revision and pending Attempt unchanged.

For durable submissions, an exclusive protected revision claim is created for
the expected revision/action and intended next revision. The claim is checked
again immediately before durable mutation and the Run state write performs a
second protected compare-and-swap check. A competing, stale, replayed, or
cross-Run envelope returns a blocked continuation with the current revision,
current action identity, and a stable `revision-conflict` finding.

With `transition-journal` enabled, the runtime stages each start, resume-time
action materialization, and accepted submission in a protected write-ahead journal at
`.badger/transition-journal.json`. The bounded journal contains canonical
previous and intended material plus content identities for every affected state,
pending-action, artifacts, and trajectory record. Records are applied in a
fixed order and re-read before commit evidence is written. A pending journal
blocks ordinary `resume` and `submit` with `recovery-required`; explicit
`recover` classifies records as exact previous, exact intended, or unknown.
Known mixtures roll forward without replaying the external action, while unknown
identity preserves the journal and all existing evidence. Successful recovery
appends one bounded `recovery_reconciled` event naming the crash boundary and
repaired identities, then clears the journal only after commit evidence is
durable.

When `mutation-locks` is enabled, each mutating public operation first
publishes an exclusive `.badger/run-lock.json` record with a unique owner token,
operation, process id, host identity, hostname, and creation time. New locks
use a hashed boot identity (including the Linux PID namespace) independent of
the hostname. Renaming a host therefore preserves ownership checks, while
an unknown, unavailable, or different identity blocks takeover even when
hostnames match. Legacy records without `hostId` retain their hostname
check. A local lock is stale only when
the owner process is proven absent; age never establishes staleness, and a
foreign-host or unverifiable owner remains unknown. Ordinary operations never
remove stale, malformed, oversized, symlinked, or replaced locks. Explicit
`recover` revalidates the owner token and file identity, moves a proven-stale
record into a bounded-path quarantine, and appends takeover evidence to
`.badger/run-lock-recovery.jsonl` before settling a pending journal. Release
performs the same owner and file-identity check and preserves a changed lock.
The lock wraps manual and standalone locations identically, while generated
adapters remain projections over the four public operations.

The `verified-checkpoints` capability requires revision fences, mutation locks,
and transition journals plus explicit manifest, record, and retention bounds. A committed
checkpoint publishes a content-addressed manifest and record containing only
durable record identities and references. It binds the Run revision, execution,
pending action, Node, Cycle, Attempt, state, trajectory offset and prefix hash,
and every referenced artifact version's content hash and size. Candidate order
uses committed revision, never timestamp. Recovery first verifies the current
authoritative head; it reports invalid newer candidates, and it restores an
older candidate only when the settled journal and exact trajectory prefix prove
that no later transition committed. Ambiguous later history blocks without
rewinding. Restoration is protected by a checkpoint recovery journal and
appends one bounded `recovery_reconciled` event before clearing that journal.
Retention never removes an active recovery anchor.

The `content-snapshots` capability requires the same revision fences, mutation
lock, and transition journal, plus a hash-bound physical-tree or Git policy.
The policy bounds selected files, file sizes, total bytes, manifest bytes,
visited nodes, provider output, duration, and recorded omission details. Git
capture uses current working-tree bytes for tracked, modified, staged,
deleted, and selected untracked paths; commit, index, and status identities
remain supplemental evidence. A snapshot records only normalized relative
paths, regular-file hashes and sizes, provider evidence, and bounded
omissions. Symlinks and non-regular nodes are never captured as file
evidence; changed selection, nested repository boundaries, changed content,
unreadable files, provider errors, and any overflow make the snapshot
incomplete. Complete Git and physical-tree captures of the same bytes share a
provider-independent content identity. An actual physical fallback is
explicitly recorded and participates in identity. Incomplete snapshots remain
content-addressed diagnostic evidence and are not valid complete-scope proof.
Snapshot references are written inside the same locked transition as the Run
state and recover identically for manual and standalone locations.

The `verification-receipts` capability requires revision fences, mutation locks,
and transition journals plus bounded receipt bytes and count. A guardrail may
declare one or more accepted receipt kinds and a role, along with artifact or
evidence scope. The runtime accepts only bounded proposals or exact existing
receipt references, generates issue time and content identity, and stores the
full receipt at a content-addressed protected path while Run state retains only
the bounded reference. Automated checks, static inspections, and manual
evidence use explicit passed, failed, skipped, or blocked statuses; only a
currently scope-valid passed receipt satisfies a guard. Provider summaries are
redacted and bounded, and raw output, attachments, credentials, and command
execution are outside the runtime contract. Protocol, execution, Run revision,
scope, snapshot, and candidate artifact drift makes a receipt stale without
deleting its audit record. Decision Receipts remain a separate evidence family
and may name exact Verification Receipt ids without substituting for them.

An automated check may add `verification.verifierPin` with the expected
executable `sha256` and an Ed25519 `publicKey` encoded as hexadecimal SPKI DER.
In the trusted verifier, check that executable identity, then sign
`workflowVerifierSigningPayload(pin, receipt)` for the normalized result and
current Run binding. The verifier can construct the signing material with
`createWorkflowVerificationReceipt` using the expected runtime scope and
receipt policy. Supply the hexadecimal signature as `verifierSignature` on the
proposal. WorkflowRuntime reconstructs the binding from the current action and
verified artifacts, and accepts the result only if the signature verifies.
Place the guardrail on a preceding verification Node when it must pass before
a downstream command can start.

A Node can list `approvalRequirements` covering a Decision ID, an approving
choice and one or more required Run or Cycle artifact IDs. WorkflowRuntime
checks the most recent Decision Receipt for the selected Node before entering
it. The decision Attempt, producer Attempt, artifact version and bytes must
still match when the Node is inspected or submits a result.

The `repair-policy` capability requires the same revision fences, mutation locks,
and transition journals plus bounded repair history and a hash-bound repair
policy. Failed outcomes produce canonical signatures over protocol and execution
identity, stable Attempt/action context, finding and failed-receipt coverage,
scope, snapshot, and artifact identities. Cosmetic summaries, timestamps, and
retry action ids are excluded. Strictly reduced failure coverage or newly
verified scope resets consecutive stagnation; equivalent failures remain
consecutive across process restarts. The policy returns `continue`, `warning`,
`manual-stop`, or `hard-stop`. A manual stop publishes a stable persisted
`ask_user` repair action from the declared choices. Decisions bind revision,
action, Attempt, signature, reviewer, rationale, and replay state. At most one
bounded override may reopen a signature when policy allows it; the hard maximum
cannot be overridden. Contract-change stops the captured Run and never rewrites
its protocol identity. Repair history is checked against the append-only
trajectory before a continuation is returned, and generated adapters only
project or submit the declared runtime action.
The normalized policy includes a registered idempotent `workflow.resume`
automatic operation with a finite execution bound. Retry action materialization
dispatches through that operation while the originating mutation still owns the
Run lock and transition journal.

The `transactional-finalization` capability requires the same revision fences,
mutation lock, and transition journal plus explicit plan, transaction, content,
operation, and event bounds. Its protocol declaration contains only ordered
local write, remove, and move effects under approved relative roots. Every
effect requires a persisted first-class confirmation. A read-only
preview records deterministic operation ids, target and source coordinates,
staging or backup coordinates, exact material preconditions, expected
post-state identities, the current content snapshot binding, required passed
Verification Receipt ids, and a canonical plan hash. The persisted `ask_user`
confirmation action is bound to
the plan, current Run revision, source action, snapshot, receipt ids, reviewer,
and rationale policy.

Apply prepares `.badger/finalization/transaction.json` before touching an
approved file. The bounded journal records prepared, applying, committed,
rolling-back, and rolled-back states plus append-only operation events. Each
effect rechecks its precondition immediately before mutation, stages new
content, backs up replaced targets, or moves destructive sources into a
transaction-scoped quarantine. A move publishes the quarantined source only
after its target and backup identities are checked; a remove leaves its
quarantine in place until the commit receipt is durable. Operation state
distinguishes staged, source- or target-quarantined, target-published,
verified, committed, and cleanup progress.
`recover` classifies every operation and every staging, backup, and quarantine
object as exact previous, exact intended, or unknown; it resumes known partial
work idempotently, rolls back from identity-checked journal or quarantine
evidence when explicitly rolling back, and preserves the journal when identity
is unknown. A content-addressed commit receipt is published before cleanup,
then a final receipt records each cleanup outcome before the transaction anchor
is cleared. The Run can become `done` only from that final receipt; preview,
confirmation, blocked, applying, and rollback states remain non-terminal.
Generated adapters expose preview and forward the confirmation through the
existing `submit` and `recover` operations.

The Creator evaluation report additionally records the generated package tree
hash. Review readiness rejects missing, stale, mismatched, or incomplete
identity evidence.

## Certification run

`eval` checks the generated package and runs synthetic workflows. Saved
evaluation reports retain their original field names and fixture identities.

| Check | Report field | When it runs |
| --- | --- | --- |
| [Linear adapter compatibility](../packages/kernel/src/eval/workflow-runtime-certification.ts) | `runtime.phase2Applicable` | Linear packages. A revisioned package instead checks entry adapter startup and workflow execution. |
| [Revisioned workflow](../packages/kernel/src/eval/revisioned-workflow-certification.ts) | `runtime.phase3` | Every package. |
| [Durability](../packages/kernel/src/eval/durability-certification.ts) | `runtime.phase4` | Packages that declare a durability profile. |

The revisioned workflow fixture runs in a disposable temporary directory.
It contains a machine-derived conditional branch, a
scoped authorized decision, a terminal choice, a declared bounded Cycle, a
repeated review Node, a rework Attempt, and Attempt- and Run-lifetime artifacts.
It has no domain inputs, host services, or network access.

The first Run starts through a generated state adapter and completes through
the public WorkflowRuntime at a manual location. A second Run starts through
the public runtime and completes through generated adapters at a standalone
location. Equivalent manual and standalone Runs are also compared. Fresh
process recovery is checked at a pending machine action, an awaiting decision,
after the accepted scoped receipt and branch, between Cycle instances, and at
terminal completion.

The certification records every continuation disposition, route and identity
reconciliation, Cycle and Attempt ledger, immutable artifact version and
carry-forward selection, Decision Receipt, generated projection, and required
negative case. It records the evaluated package tree hash separately from the
generated fixture tree and fixture execution identity; neither identity is
silently substituted for the other. Rejected submissions must preserve the
committed continuation. Readiness requires all evidence to be complete and
current for the evaluated package hash.

When durability is declared, the evaluator generates a separate disposable
package containing machine work, a persisted decision, versioned artifacts, a
verification requirement, a content snapshot, a repair episode, a verified
checkpoint, and local write/remove/move finalization. It exercises the public
`start`, `resume`, `submit`, and `recover` operations, with private deterministic
fault injection used only to interrupt declared durable boundaries. Every
transition-journal and finalization boundary is recovered in a fresh process;
identical and conflicting submissions run in separate child processes. The
report records protocol, package, snapshot, resolver, durability profile,
schema/catalog, Node/action, Cycle/Attempt, snapshot, receipt, checkpoint,
repair, transaction, final receipt, generated package-tree, adapter, location,
concurrency, and source-integrity identities. Readiness requires all evidence
to be complete and current for the evaluated package hash.

Durability certification checks both Run locations and both adapter directions.
It covers negative cases for every required capability. Certification does
not publish or install generated Skills or authorize domain execution.

## Evidence and operation conformance

Run `npm test -w packages/kernel -- test/operations.test.ts test/provenance.test.ts test/workflow-phase-handoffs.test.ts` to check the public methods, script inventory, recorded digests, historical reports, admission and dependency handling. Run `npm test -w packages/mcp -- test/operations.test.ts test/runtime-contract-conformance.test.ts` for tool discovery and a real mirrored Run with gate delivery, identical replay and conflicting request ID. See [the operation guide](operation-registry.md) for the normalization step. The [provenance index](evidence-provenance.md) reports observations only. Certification still checks the original verifier results, package and execution pin.

## Compatibility

Generated `workflow-state.mjs`, `workflow-guard.mjs`, and
`workflow-handoff.mjs` are adapters over the bundled runtime asset. The state
document is a rebuildable projection and is never used for routing, recovery,
identity, eval truth, or readiness. A Run started through a generated adapter
can be resumed and completed through the public runtime, and a public-runtime
Run can be resumed and completed through the generated adapter.

The public `@realityjunky/badger/workflow-runtime` package seam exposes
runtime construction and the four mutation operations `start`, `resume`,
`submit`, and `recover`, plus read-only `listRuns`, `inspect`, and
`projectState` on the runtime. The named exports `listWorkflowRuns`,
`inspectWorkflowRun`, and `projectWorkflowState` expose the same reads.
`WorkflowRunRegistry` lists standalone Runs in a project from authoritative
records; its entries include location, status, current Node, pending action,
and outcome history; a Run awaiting recovery reads as blocked, as `inspect`
reports it. Projections and stray directories are never registry
authority. Revisioned continuations add `revision`, `attemptId`,
`visitOrdinal`, `retryOrdinal`, `cycleId`, Cycle and visit ledgers, and
decision receipt projections. Versioned continuations also project immutable
artifact versions, selection evidence, current scope-valid selections, and
bounded pending decision scope references. Awaiting decisions redact prior
evidence payloads from continuation and state projections. Compiler, Run-location
resolution, projection writes, storage, and protected filesystem modules remain private
implementation details.

Continuations, state projections, and handoffs project bounded Verification
Receipt references and summaries only; provider evidence remains in the
protected content-addressed receipt record.

Continuations and generated projections also carry deterministic structured
findings, truncation summaries, and the catalog version. Legacy blocker strings
are derived from blocked findings and are retained only for compatibility.
