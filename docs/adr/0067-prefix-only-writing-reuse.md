# Reuse reviewed writing after a Node Skill prefix change

Accepted for quick mapped builds of the same Workflow version. This extends
[ADR 0065](0065-mapped-package-session.md) and
[ADR 0066](0066-node-skill-prefix.md).

The service selects the latest earlier assembled package and reads the
immutable staged outputs of its combined writing and review job. Superseding
a package cancels that job, so the staged records and their result hash
establish which text was reviewed. The service checks implementation files,
source evidence and the authoring protocol. The kernel compares the frozen
Plans, excluding only the map revision and the two representations of the
prefix. The effective prefix must change.

The kernel maps every active Node by ID, checks its contract, preserves
inline text and generates claims with the current hashes and citations.
It carries verification obligations due during a Run. Ambiguous names,
obsolete references, missing writing, other findings or failed validation
leave the usual writing job in place.

The service records the source job, package and digests alongside the
initial draft. An empty job queued before the upgrade can receive the
same draft on first claim. Reading a preview leaves the job unchanged.
The existing context and lease rules still apply. Saved edits always win.

Reuse grants no approval. The reviewer checks the exact saved pair, including
the new references, before voting on the current draft hash. A ready handoff
still requires the Engineer's instruction. Assembly, Evaluation and the
Workflow owner's release decisions apply to the new candidate.
