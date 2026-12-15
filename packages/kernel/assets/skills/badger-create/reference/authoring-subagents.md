# Authoring Handoffs

Badger uses six lanes to validate and assemble package evidence. In
collaborative authoring, the job prompt identifies the Workflow version and
drafting job on the service connected to Badger MCP. In standalone CLI
authoring, `badger authoring-dispatch` prepares the handoff in the local
project. Follow the assignment and output schema supplied for the session.

## Mapped build jobs

The signed-in Engineer confirms the build from the saved map. For a new
quick mapped build, copy **Write and review package** once. Save `laneOutput`
for the entry Skill and `nodeGuidance` for the active Node Skills. Review
the exact saved text and its claims against generated materials and pinned
evidence. Add `packageReview` for skill-review, with `reviewedDraftHash`
from the assessment inside the hashed vote. Remove the review before
editing either output, resubmit the guidance and repeat. Resolve local
issues directly. Ask the Engineer about open decisions and out-of-scope
changes. Hand off the ready assessment once on the Engineer's instruction.

For **Review reused writing**, read `prefixReuse` in the assessment and
the latest saved `result.json`. A prefix-only rebuild can start directly
at `review-needed`. Check the remapped Node paths, claims, current evidence
and Run obligations. Submit a fresh `packageReview` for the returned
`reviewedDraftHash`. Save a new writer pair first only if you change it.

If the schema assigns **Package writer** and **Package reviewer** separately,
the Engineer opens the queued reviewer prompt in an independent session
after writer handoff. Full review retains its independent voters.
Badger checks assembly
readiness, assembles the candidate, and queues Evaluation for its exact hash.
The Workflow owner or authorized Administrator signs off on review approval
and publication in the dashboard. [Evaluation and Review Evidence](eval-provider.md)

## Common handoff

Each lane handoff contains the confirmed goal, workflow name, normalized
`WorkflowProtocol`, resolved sources, the role and shared briefs, and the
identities of those inputs. Use current handoff files as evidence. Each
lane output contains:

- `lane` and one of `DONE`, `DONE_WITH_CONCERNS`, `BLOCKED`, or
  `NEEDS_CONTEXT`;
- bounded artifact references, with content only for declared authored leaves;
- claims that explain what the report guarantees;
- findings with a severity, problem, and optional safe relative path or fix;
- review data only when the lane is `skill-review`.

Work in the assigned output or claim folder and send the result through the
handoff. Badger validates and persists lane records and applies authored
content. Use candidate Skills as evidence during authoring. A `BLOCKED` or
`NEEDS_CONTEXT` report stops dependent lanes and retains evidence for repair.

The Package writer and reviewer verify that each required guard, checker and
runner operation is present and bound to its declared action. Keep evidence
that the installed runner produces during a Run on its finding with
`route: verification` and `due: run`. Carry its finding ID, severity and
applicable earlier evidence through handoff. A missing binding or guard is a
package defect with its own finding. Ask the Engineer about open decisions.

## Common dossier and coordinator actions

Read the confirmed proposal from `confirmedProposal.path` in the handoff or common input. Check its byte length against `confirmedProposal.limitBytes` and its SHA-256 content hash against `confirmedProposal.hash` before using it. The coordinator writes a separate bounded proposal snapshot whose derived authoring-plan identity matches the current session; all Wave 1 lenses receive the same proposal content hash. Proposal content stays outside the common-input envelope. Dispatch rejects symbolic links in output and companion-file paths, including existing ancestors above directories that have not been created yet.

For dossier-backed sessions, use the handoff's `semanticDossier.path` and `/semanticDossier` pointer to read the confirmed dossier. Use the supplied dossier, proposal, protocol, resolved sources and input hashes as the current evidence. Return the handoff's `semanticDossierHash` with each lane output. Sessions without a dossier use their supplied envelope.

Keep claims, artifacts and status in their lane envelopes. For the
standalone CLI, the person directs dispatch and separately confirms
recording and assembly. The Agent can prepare the bounded handoff and run
approved CLI commands. In earlier dashboard workflows, the Engineer reviews
and accepts submitted suggestions and confirms assembly in the dashboard.
Use the current job prompt for service handoffs.

Use `schemaVersion: 2` to report independent findings. Give each a `disposition` with its subject, route, target, authority and acceptance example. Use a previous `findingId` for a continuing problem. Cite files in the bounded handoff. A Plan edit names its field or insertion point. An implementation names a file or directory under the package's `implementation/` or within a pinned Skill identified by `sourceSkillId`. A lane revision names its owning claim or leaf. Report a defect in Badger using the `badger` route. Skill Library uploader attestations are advisory. An additional workflow prerequisite needs its own approved authority.

In a legacy Wave 1 envelope, `NEEDS_CONTEXT` requires an `action` with `kind: "question"`, a targeted `prompt`, and `requirement` identifying an existing dossier field with a JSON pointer such as `/topics/recoveryPolicy`. Explain the missing or ambiguous detail in the summary.

Legacy Wave 1 `BLOCKED` outputs require an `action`, a concrete `requirement`, and a
`prompt` explaining the next action. Use a repair with a stage target for a
workflow input and a repair without a target for lane-local work. For a defect
or missing capability owned by Badger, use `kind: "bug"` and identify the
handoff, generator, runtime, or host area and the evidence. Independent lanes
may continue. Retry against the current input identity and revision after repair.

Use `DONE_WITH_CONCERNS` when an issue remains after drafting. Record the owner,
evidence, and next action for each finding. A minor concern that an existing
Evaluation check can fully resolve may name that check in `evaluationCheck`.
A lane can unlock dependents after acceptance when all its findings are deferred
this way and its required claims and artifacts validate. The exact checks must
pass for that assembled package before publication. A concern about a missing
authoring input, missing claim evidence, or a workflow-specific behavior outside
the check's coverage stays open for repair.

## Lane responsibilities and dependencies

Separate lane dispatch uses these waves. The mapped build records the same
lane evidence through generation, writing and review.

| Lane             | Wave              | Responsibility                                                                        | Authored leaves                                         |
| ---------------- | ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `script`         | 1                 | Describe the generated adapter contract and its six control-plane claims.             | None                                                    |
| `reference`      | 1                 | Record normalized protocol, resolved Skills, composition evidence, and lane metadata. | None                                                    |
| `pause-points`   | 1                 | Classify decisions, automatic handling, stop conditions, and manual handoffs.         | `reference/decision-points.md`, `reference/recovery.md` |
| `workflow-entry` | 2, after `script` | Write the entry Skill's substantive Decision Core.                                    | `SKILL.md`                                              |
| `skill-core`     | 2, after `script` | Write substantive Guidance for every active internal Node.                            | `../<node-skill>/SKILL.md`                              |
| `skill-review`   | Barrier           | Review all preceding claims, artifacts, and authored leaves.                          | `reference/skill-review.md`                             |

Wave one runs `script`, `reference`, and `pause-points` independently. Wave two
can run `workflow-entry` and `skill-core` together after the script contract is
accepted. `skill-review` runs only after every other lane has a complete report.
The lane order is a dependency graph, not a second WorkflowRuntime state
machine.

## Role briefs

The assigned Agent reads the lane's role brief at `roleBriefPath` and the
common authoring instructions at `sharedBriefPath` in the handoff. Use the
current handoff artifacts as evidence and ask the person directing the lane
for any decisions that need their input.

## Review barrier

Quick review records one voter and one round. Full review records three
independent voters, all four lenses (`contract-fit`, `usability`,
`evidence-trace`, and `self-consistency`), a two-round dry threshold, and at
most four rounds. Use only actual voter evidence from the applicable review.
Keep provider findings and deterministic self-consistency findings distinct.
Evaluation and the person's publication approval follow package review.
