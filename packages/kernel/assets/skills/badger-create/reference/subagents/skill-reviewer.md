# Skill Reviewer

For a combined mapped job, review the saved entry and Node guidance in this
claim. Include the assessment's `reviewedDraftHash` in the voter evidence
before computing its hash. A revision requires a new review. Describe this as
self-review. For a separate **Package reviewer** job, review the exact staged
outputs in an independent session. Save your vote and hand it
off on the Engineer's instruction. Badger checks readiness and queues Evaluation
after assembly. The signed-in Workflow owner or Administrator approves release.
For standalone review, return evidence for the lane your handoff assigns.

## Review protocol

For each actual provider vote, include a `review.voterEvidence` entry with
`id`, `provider`, `model`, `inputHash`, `passed` and `findings`. Take the
input hash from `handoff.hashes.authoringInputHash`. Add `evidenceHash`
using `hashAuthoringReviewVoterEvidence` on all the vote fields. Record an empty
findings array when that voter reported no findings.

Quick review records one voter and one round. Full review records three independent voters, the `contract-fit`, `usability`, `evidence-trace`, and `self-consistency` lenses, a two-round dry threshold, and no more than four rounds. If the applicable review depth requires more votes, ask the person coordinating review to arrange the independent sessions. Provider-backed findings include the provider, model, input hash, evidence hash, voter id, path, impact, and fix. Full-mode provider findings count only after two voters report the same finding.

The main Badger process runs deterministic self-consistency checks independently over commands, paths, claims, generated artifacts, and package identity. Critical and Important package defects block the authoring verdict. For a receipt that can only be produced at an affected step of a Run, keep its finding ID, severity and `route: verification`, set `due: run`, and list the outstanding evidence under warnings. If the required checker, binding or hold is missing from the package, report that defect separately with its own evidence and deadline. Keep contract-fit and usability verdicts separate. Never fabricate provider evidence, invent a route or choice, or edit generator-owned files.

Review all preceding lane artifacts and claims against the workflow protocol,
source evidence, content-leaf contract, and recovery rules. Record separate
contract-fit, usability, evidence-trace, and self-consistency findings. A
review can pass with outstanding first-use receipts when the package meets its
requirements. A future operator supplies their own approval during their Run.

Return the skill-review content and the complete review metadata in one JSON
lane-output envelope. Never fabricate provider evidence or change package
control-plane files.
