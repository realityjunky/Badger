# Evaluation and Review Evidence

The reviewer assesses the authored package. Badger runs Evaluation against
the assembled package hash. The signed-in Workflow owner or Administrator
reviews the resulting evidence before approving the candidate and separately
confirming publication.

## Authoring review

The `skill-review` lane reviews the complete current authoring session. Quick
mode records one voter and one round. Full mode records three independent
voters, all four review lenses, a two-round dry threshold, and at most four
rounds. Provider findings must identify their voter and the evidence they
reviewed; full-mode findings count only after the required independent voter
agreement. Deterministic self-consistency findings are recorded separately.

For a mapped quick build with `packageReview`, check the last saved entry
and Node guidance in the same claim, and include `reviewedDraftHash` in
the vote before hashing it. A separately dispatched Package reviewer uses
the staged writer outputs in an independent session. In both cases check
the generated guides, frozen Workflow Protocol and exact source evidence.

- the six-lane dependency graph, claims, and artifact paths;
- substantive entry Decision Core and internal Node Guidance;
- declared decisions, choices, routes, Required Skill Calls, Output Schemas,
  guardrails, and recovery references;
- Auto-zone ownership, package inventory, command paths, and package identity;
- stale or missing input, authored-material, and assembled-package evidence.

Report missing required package code or bindings at their actual deadline.
For verification produced during a Run, carry the finding, current binding and
required evidence with the affected action. The Operator or runner supplies
that evidence during the Run. An eligible minor authoring finding can name
a supported `evaluationCheck`. Badger records that obligation against the
exact assembled hash.

## Deterministic evaluation

After a successful mapped reviewer handoff clears the assembly gates,
Badger assembles the candidate and queues Evaluation. A Badger server worker
runs the checks. Use **Build and release → Evaluation** and open the report
from **Report history**, or read `evaluation_status` through MCP. For a
separately requested evaluation, the signed-in Engineer reviews the exact
package hash and confirms **Start evaluation** on the Evaluation page.
For a standalone package, the Agent can run `badger eval <name>` as directed
by the person authoring it.

The kernel selects the built-in checks. The Engineer's workflow design
supplies the Nodes, routes, output contracts and capabilities that the kernel
compiles into the Workflow Protocol. Badger checks package structure and
integrity, cross-validates authored guidance against the Protocol, and runs
WorkflowRuntime certification. Supported checks for eligible minor findings
are `assembled-package-check`, `workflow-runtime-certification` and
`mcp-runtime-certification` when available in the evaluation host. A change to
the package bytes requires current-hash evidence.

Certification exercises WorkflowRuntime and generated adapters with
disposable inputs. It uses synthetic fixtures for decisions, routes, Cycles,
recovery and artifact receipts as applicable. Service Evaluation also
certifies Badger MCP tools using a bounded local fixture. Where it starts a
Run of the evaluated package, that checks package startup and root binding.
Exercise domain operations and collect their approvals and check receipts in
the workflow's own Run.

## Approval and publication

In the service, present the matching report and readiness to the Workflow
owner or Administrator for dashboard approval and publication. In standalone
mode, use `badger review <name> --json` to inspect readiness. Record the
reviewer's explicit decision on the current evaluated package with
`badger approve <name> --reviewer <id> --confirm`. Run
`badger publish <name> --confirm` after separate publication confirmation.
`badger distribute` provides a local file-list preview.

## Provider boundary

Use the assigned job schema or standalone file handoff for the provider's
report. The provider supplies bounded evidence and actual votes. Badger
validates and records the evidence. The authorized person performs the
sign-off for that path.
