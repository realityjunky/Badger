# Require complete local checker outcomes and exercise the assembled package

Status: implemented.

A local Verification Receipt satisfies the guardrail that requested it. The
runtime binds the proposal object, evidence, artifacts and routing to the
current execution, action, Attempt and revision. An additional mandatory
guardrail needs evidence in that same result. A synthetic two-Node package
with one verified guardrail and one ordinary guardrail reproduced a blocked
Completion. The same checker advanced after validating the second condition
and returning its proof. Changing the result after verification invalidated it.

## Manufacturing

For each new active package-local checker, require reviewed outcome declarations
and a synthetic fixture export pinned by the checker hash. At build preview
and generation, compare the declared producers with the runtime Completion
plan, Output Schemas and success transitions. Only the declared verification
is implicit. The current adapter can submit one verification and a single
machine Completion. Reject combinations it cannot deliver. Human Decisions,
approval requirements and upstream review checkpoints keep their existing
authority. Put guidance in the Node instructions or advisory augmentations.
Every guardrail remains enforceable.

The checker must establish the supporting facts and return the evidence
before WorkflowRuntime binds it. Runtime checks validate shape, presence,
routing, receipt scope and freshness. Domain correctness and the adequacy of
the fixture remain part of human review. A package-local check has no authority
to issue an Operator's permission.

## Evaluation and release

Extend [ADR 0032](0032-isolated-immutable-evaluations.md) for declared
checker fixtures only. Each outcome runs in a fresh Linux namespace with an
unprivileged Node process, a read-only package, private scratch storage,
synthetic roots, no host network, and the existing resource and deadline
limits. Missing isolation fails the check. No production runner, user
credentials, existing Run, or host approval files are provided. The checker
and fixture run together in the isolated process. The test demonstrates
compatibility with the packaged adapter and runtime. It cannot establish
the honesty of arbitrary package code or replace a trusted verifier.

Keep synthetic runtime and MCP certification separate from observed
workflow transitions. Report untested Nodes and missing checker outcomes.
Review recomputes the required coverage from the assembled protocol, checks
the persisted report and requires the exact current package hash. Changing
the map, fixture, checker, dependency or adapter changes the evaluation basis.
Existing publications and historical reports remain immutable.

Coverage version 2 records each case's package hash, its evidence producers,
the actual path from workflow entry and the revision before and after the
target Completion. A synthetic native operation stops at its effect boundary
before the dispatcher receives its result. The checker must reject missing,
changed and stale inputs before completing with the retained receipt. A
passing generic runtime result cannot cover a failed checker case. Packages
with local checkers need fresh version 2 evidence for a new release.

## Recovery for pinned Runs

1. Preserve the package, execution identity, current Attempt, accepted
   artifacts, original approval record and retained native receipt. Keep all
   private evidence in its original location. A failed Completion alone does
   not authorize a new native effect.
2. If the original checker already produces every required field, use its
   verify-only path with the retained result, exact approval and unchanged
   scope. Validate the unmodified result for the same action. Only after
   explicit authorization may the Operator submit through the installed
   adapter. Recheck the revision and receipts before another retry.
3. If that checker cannot produce the fields, leave the Run blocked. Adding
   fields invalidates the binding. Reinstalling different bytes conflicts
   with the execution identity. Journal recovery only completes a previously
   prepared transition. A new publication does not rebind an active Run.
4. Manufacture and review a successor, then rehearse the affected outcomes
   on disposable Runs. A declared handoff may admit permitted artifacts to
   a separately authorized new Run under its own approvals. Otherwise a
   new Run needs the ordinary entry path. Preserving the **same** blocked Run
   would require a separately designed and approved migration binding both
   package hashes, the original action and exact retained evidence, with an
   auditable one-time transition and no repeated native operation. There is
   currently no such migration. Never transplant an approval to a new Attempt.

[Outcome declarations and fixture interface](../workflow-runtime-certification.md#package-local-checker-outcomes)
