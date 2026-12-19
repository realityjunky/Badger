# Review behavior and evidence

Use the routes the family actually supports. For a small, text-only Skill,
a short walk from input to reviewed result may suffice. For a change, follow
the affected consumers through to completion. This is a paper review unless
execution of a specific test is authorized.

## 1. Find the occurrences

Name each useful stopping point and what someone could truthfully claim
there. Identify the possible starting inputs. Work backwards from each
deliverable to the operations, decisions and checks that establish it.

- A Skill can contribute to several occurrences. Give each distinct
  trigger, responsibility and continuation a stable name. Separate work
  that must pause, resume, be reviewed or return independently into Nodes
  or bounded Cycle visits. Do not infer a Node count from the folder count.
- Identify the implementation Skill, operation and scope. A Required Skill
  Call contributes completion evidence within its parent. Distinguish it
  from advisory help and from an enforced augmentation that needs proof.
- Distinguish a real human Decision between valid alternatives, an automatic
  response to evidence, and a stop when prerequisites fail. A design answer
  sets the rule. The eligible person still makes the actual Run decision.

## 2. Walk each path forward

For each occurrence and distinct outcome record the following, combining
equivalent cases. Use stable identifiers from the current map when available.

| Record       | What to establish                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| Entry        | Trigger, prerequisite outcomes, permitted inputs, origin and visibility                               |
| Work         | Skill and operation, person or machine, environment, effects and required authority                   |
| Completion   | Output Schema, qualified artifact and evidence IDs, guardrails and proof producer for each            |
| Continuation | Decision choice or routing values, destination or explicit terminal claim, invalidated work on return |
| Support      | Source identity and lines, reviewed answer or clearly marked inference, test and unresolved gap       |

Trace a concrete value across each handoff. Compare what the producer
**writes** with what the consumer **reads**. Check format and revision,
field names, types, units, cardinality, null or empty results, ordering,
identifier mapping, naming and root, freshness, lifetime and validation.
Name the precise operation that creates any conversion, frozen selection,
receipt or review snapshot. A mutable ledger may need a snapshot. A
suggested filename cannot supply one.

At a join, keep only the evidence guaranteed on **every** incoming path
unless a checked condition distinguishes them. Walk every choice, skip,
failure, pause and return that changes those guarantees. Show the shortest
failing path, the missing fact and the first consumer that relies on it.
Check that branches are reachable, unambiguous and can finish or stop.

### Worked example

A catalog draft always writes `draft.items`. An optional review writes
`review.notes`. Both routes currently reach a publisher that reads the
notes unconditionally.

| Path                              | Guaranteed at the publisher | Result                                                                                  |
| --------------------------------- | --------------------------- | --------------------------------------------------------------------------------------- |
| Draft → review → publish          | Items and review notes      | The input exists. Verify that the review covers this draft.                             |
| Draft → authorized skip → publish | Items and skip decision     | The required notes have no producer. An empty notes file would misrepresent the review. |

Ask the owner about the **publication route**. “May an unreviewed catalog
be published with a visible limitation, or must skipping end with a draft?”
If limited publication is allowed, the consumer needs a distinct condition,
evidence and label for that outcome. Otherwise that route must finish before
publication. Both alternatives need a case where the draft changes after
review. A technical fix alone cannot decide which claim the owner intends.

## 3. Test the boundaries that apply

**Review and permission.** Distinguish issuing a draft, editing a copy,
selecting the exact bytes, authorizing an action and recording the result.
Identify the eligible reviewer, stable choices, rationale and scope. For
versioned artifacts bind the accepted version, content hash and producing
Attempt. Check permission again at the effect. Try changed bytes at the same
path, the same bytes from a different Attempt, a superseded verdict and a
revoked choice. Establish what requires fresh permission. A local switch
alone cannot prove a person's authorization.

**Independent work.** Identify what the author or reviewer may see and what
could bias the result. Trace the prepared inputs, inherited context, shared
logs and caches. Specify how independence is demonstrated and what happens
if it cannot be achieved. Exercise any permitted skip separately.

**Checks and claims.** For each check compare promised scope with measured
coverage. Distinguish requested, executed, skipped, unavailable, partial,
failed and passed checks. Separate advisory observations from blocking
conditions. A successful process exit or an empty error response proves
little. Change one meaningful input that should fail and check that it does.
Trace how a disagreement or missing result limits the final claim.

**Effects and recovery.** Identify the host, tool versions, required
capabilities, limits, work roots and preflight before the first effect.
Walk an interruption before the effect, after it but before Badger accepts
completion, and on resume. Name durable evidence, the lookup that reconciles
an uncertain result, the owner of repair and the safe resume point. If the
effect cannot be established, stop for reconciliation. Retrying submission
must not repeat a completed effect. WorkflowRuntime owns Run state, artifact
receipts and Decisions.

**Rework.** Distinguish retrying an Attempt, a bounded Cycle, a native repair
loop and a human-authorized upstream return. For each specify trigger,
entry, permitted transitions, budget and exhaustion outcome. Bind returns
to a current finding or verdict, exact artifacts, rationale and new scope.
Account for prior work, shared allowances per destination, superseded
Attempts, invalidated approvals, renewed checks and the point of re-entry.

**Reuse and multiple inputs.** Can someone finish here, continue in this
Run, or use a reviewed deliverable in a new Run? Is an optional assessment
exclusive? For supported handoffs identify the boundary, eligible sealed
source, publication compatibility, immutable inputs, local admission,
fresh review and authorization. For multiple sources specify limits,
colliding identifiers, reconciliation and traceability under reordered
inputs. A copied directory conveys no permission. Keep the source Run intact.

## 4. Separate design from proof

For each missing proof, state **when it can first exist** and **when it is
needed**. A required implementation can be missing today even though its
real receipt will only exist during a Run.

- **Source and map.** Cite source behavior. Identify who will supply any
  missing implementation or host integration. Separate descriptive text
  from executable rules. Verify the guardrail, Output Schema and references
  for the exact occurrence. Check that generated names are distinct from
  each other, the entry and the sources and fit the 64-character limit.
  If needed, propose a shorter Node Skill prefix while keeping IDs stable.
- **Build and assembly.** For an ordinary local check, identify the checker,
  dependencies, hashes and fixture. A mapped checker needed for generation
  must be staged before that build. Require a signed verifier only when the
  governing rule requires one. Check how the adapter will deliver every
  declared output unchanged. A verification receipt satisfies its own
  guardrail only. Account for other guards, Required Skill Calls, enforced
  augmentations, evidence fields, routes and artifacts for **each** outcome,
  including different outcomes with the same destination.
- **Evaluation and release review.** Specify synthetic cases from entry,
  expected transitions, refusal and recovery. Include a positive control,
  a meaningful negative control and changed evidence. Separate native
  behavior from adapter certification. Tie observed results to the actual
  package and tested scope. Leave untested routes visible.
- **Run.** Identify the exact action requiring host measurements, actual
  inputs, permission and runtime receipts. Keep those obligations with the
  action. Never fabricate future evidence to make preparation look complete.

Use the installed version's schema and validation results for executable
details. See [checker outcomes](https://github.com/realityjunky/Badger/blob/main/docs/workflow-runtime-certification.md#package-local-checker-outcomes)
and [finding resolution](https://github.com/realityjunky/Badger/blob/main/docs/authoring-finding-resolution.md#what-can-close-a-finding)
when the corresponding behavior applies.
