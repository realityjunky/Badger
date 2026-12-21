# Bind a human decision to the reviewed gate

Accepted for Phase 3, milestone A. Extends ADRs 0005, 0016, 0036, 0037, 0038, 0054 and 0073.

## Decision

Keep one answer per Run gate and one active confirmation per workflow gate.
The existing rows retain their replay responses. Migration 0064 protects the
original confirmation fields while leaving invalidation and supersession
writable. Older answers and confirmations have no invented attestation.

The kernel hashes a schema 1 preview. A Run gate uses its durable gate ID,
exact pending action, revision, Node, Cycle, Attempt, execution pin, scoped
evidence and required reviewer policy. Repair and finalization use the same
path. Existing phase review and authorization Nodes use the receiving Run's
own decision and selection. A workflow gate uses its version revision,
capability, reviewed records, effects and bound hashes. Package review and
publication keep separate decisions and recheck the evaluation and runtime pin.

The service resolves the signed-in person, checks current authority and
rebuilds the preview under the existing lock. The server clock defines a
30 to 60 minute confirmation window, ending on the second half-hour boundary
after preview. The current and preceding windows can be recomputed from the
quoted hash without a writable table of previews. Confirmation embeds the
authenticated actor, time, retry ID, audit request ID and target in the
original answer or confirmation. The audit target and request identify the
same transaction. A retry reads the original result. Expiry closes delivery
of an unapplied Run answer. The next report can open a fresh gate. Confirmed
workflow history and completed transitions remain durable.

The MCP obtains the latest answer from the service over the existing
authenticated transport. WorkflowRuntime validates the delivered object
against its own live continuation. The locked submission then checks the
revision, action, reviewer and domain evidence again. Keeping service
delivery outside the generated script preserves the runtime asset and
scaffold hashes of earlier Authoring sessions. The hash detects
inconsistency. It cannot authenticate a caller independently of the service.
The local CLI retains its explicit confirmation and existing reviewer trust
model. The mirror still requires a matching service record for local events.
Existing stored answers retain the original policy, binding and delivery
checks. Server and host clocks must agree.

A separate approval store would duplicate current-gate selection, replay and
invalidation. Changing the stored Decision Receipt or requiring a network
call from a standalone Run would break local execution and recovery.
