# Supply local checker files before the first build

A workflow map can bind a checker that must be present for generation.
The Package writer can only report findings once generation succeeds.
The Engineer therefore needs an earlier way to prepare those files.

An Engineer can stage checker files through a versioned map edit. In a
successor with an empty working implementation, an explicit publication ID
and package hash can select the immediate predecessor's verified
`implementation/` directory as the starting point. New and replacement
bytes must match a checker or dependency in the map. The kernel checks
portable paths, size limits, previous hashes and the resulting bindings.
Partial saves leave missing bindings visible. The semantic dossier keeps
the rules and digests while the implementation store holds the bytes.

The service records the map revision and the working files in one transaction
and invalidates earlier build approval. After the first successful generation,
assigned implementation jobs own further file changes. Each file records its
originating revision or job. Published packages and earlier confirmations
remain in history.

The Engineer reviews the file inventory and confirms a fresh build. Readiness,
Plan preview and generation share one kernel check. The worker still compares
the whole implementation with the confirmed hash. Independent review,
evaluation and publication retain their existing gates.

[Mapped builds](0058-workflow-mapping-and-release.md) · [Agent drafting](0059-interactive-drafting-assessment.md) · [Local checkers](0060-package-local-verifiers-and-choice-eligibility.md)
