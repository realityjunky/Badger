# Reuse completed Phase evidence, never another Run's authority

**Status** · Design accepted 2026-12-14. See [ADR 0081](0081-phase-runtime-and-seals.md) for the implemented subset and [the Phase 5 acceptance record](../archive/phase5-acceptance-matrix.md) for the scope of the original checks.

An optional assessment can have two legitimate successors: finish with the
reviewed deliverable or continue using it. Model this as a Phase boundary with
explicit routes, not a Cycle or a return to an earlier Decision. A Run that
continues takes a fresh scoped Decision before the protected work. Completion
is still final.

A published entry point may admit one or more immutable Handoff bundles from
completed Runs. WorkflowRuntime verifies the upstream evidence and records a
new local producer, versions and provenance. The receiving package reconciles
the inputs; a person accepts the exact result and separately authorizes its
use. Admission never copies Decisions, grants, work budgets or completed Nodes.
The source does not specify its consumer's policy. This lets two consumers
review the same evidence for different purposes without changing the source.

The [contract and certification plan](../verified-phase-handoffs.md) extends
[workflow mapping](0058-workflow-mapping-and-release.md) without changing
[scoped approvals](0054-workflow-approval-requirements-and-verifier-pins.md),
[local checks](0060-package-local-verifiers-and-choice-eligibility.md) or
[bounded returns](0061-bounded-upstream-returns.md) for existing packages.
The initial trust boundary is one connected installation and one Workflow.

## Alternatives rejected

- Copy a Run, restore a checkpoint elsewhere or accept a foreign producer:
  all misattribute earlier work and weaken replay protection.
- Start at any Node: its required Decisions and producers may not exist.
- Let a host script infer routes from files: it would be a second runtime
  authority. A bundle hash checks content, not who authorized that content.
