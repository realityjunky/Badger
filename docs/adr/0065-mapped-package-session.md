# Write and review a mapped package in one drafting session

Accepted for new quick mapped builds. This changes the separate review job in
[ADR 0058](0058-workflow-mapping-and-release.md) and the independent session
in [ADR 0059](0059-interactive-drafting-assessment.md) for this case.

One prompt and one exclusive job cover the entry, Node guidance and quick
review. The first save checks the guidance and returns a digest of the
job context and both outputs. The Agent checks the exact saved pair against
the frozen inputs, generated references, hooks, prior findings and checker
files. Its actual vote includes that digest in the evidence hash. An edit
requires another save and review. A combined draft stays editable until an
explicit, current, ready handoff. Badger records all three lanes in dependency
order in one transaction, checks assembly and queues Evaluation for the
assembled hash. An assembly failure retains the draft and claim.

The same Agent can miss its own assumptions. Quick review is a self-review.
Full review retains separate dispatch and independent votes. Standalone,
legacy and already issued jobs keep their contracts. The kernel still owns
lane validation, assembly and deterministic checks. Signed build confirmation,
release approval and publication remain separate human decisions.

For a rebuild of the same Workflow version, provide prior text with its
origin. Start with matching Node contracts and recheck any changed inputs.
Claims, decisions and votes require current evidence. Source, implementation
and map changes still withdraw the frozen candidate. Ask for the Engineer's
decisions in chat and preserve assigned work and evidence deadlines.
