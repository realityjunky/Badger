# Project evidence without changing its identity

Phase 4, Milestone A. Extends ADRs 0017, 0032, 0037, 0054, 0063, 0071, 0074 and 0075.

The kernel builds a schema 1 Evidence envelope over an existing observation. Its ID is the canonical digest of kind, owning scope and native key. It locates a record in a projection. Verification Receipt hashes, signatures, artifact digests, Decision Receipts, Phase bundle hashes and publication hashes keep their original preimages. Evidence without a stored receipt retains its native revision. Missing provenance stays unknown. No compatibility shim signs, backdates or upgrades a record.

The authenticated server selects a bounded view of the existing committed records. Package reads use a single version-scoped statement. The Run view uses the accepted projection and only same-Run attestations. Audit and source-study views inherit their own permissions. They never expand through user-supplied links. A failed savepoint, replay, or restart cannot leave a separately committed index behind.

The owning authority supplies selections, invalidations and evidence. Only WorkflowRuntime can verify local bytes, clocks, verifier pins and authorization for a transition. Only the kernel and the existing sign-off gates decide readiness. A view reports dependence on these observations. Its freshness cannot authorize work or withdraw an immutable publication.

The index bounds traversal, rejects ambiguous references and projects only typed fields, digests and closed reason codes. Hashes are correlatable metadata and still require authorization. A second ledger, a backfill or a change to the generated runtime would increase both recovery and compatibility costs.
