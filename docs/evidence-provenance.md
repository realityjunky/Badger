# Evidence compatibility and lineage

Phase 5 keeps the projection read-only. A Phase source requires the native producer outcome, selected artifact version, seal content, authorized registration and matching service mirror. Only their recorded hashes and local producer links are suitable for tracing. A fresh index alone cannot authorize admission. The receiving artifact retains the original bundle identities after the source becomes unavailable. Stale observation counts in [operational evidence](operational-evidence.md) measure authorized views and can repeat across refreshes.

Read [ADR 0076](adr/0076-evidence-compatibility.md). On a Run, open the evidence tab. In review and publication, expand Evidence lineage. Choose a record to inspect its producer, subject and hashes. Follow a parent to find the direct reason for a stale result. Downstream links include transitive dependents.

| Existing source | Identity and evidence retained | Observation of currentness |
| --- | --- | --- |
| Artifact versions and receipts | Version ID, content digest, receipt digest of bytes, producer and Attempt | Current selection, producer match and superseded Attempts. A loose historical receipt has no inferred selection. |
| Verification Receipt reference | Receipt hash, candidate artifact versions, scope, execution and snapshot | Runtime checks the verifier pin and signature on admission and reload. A reference alone cannot recheck the signature. |
| Content snapshot | Existing digest, provider and completeness | Incomplete capture stays unknown. No files or paths are followed. |
| Decision Receipt and scoped outcomes | Action, revision, scoped versions, content, producing Attempts and verification IDs | A changed dependency propagates. The authenticated service supplies matching attestations. Historical local decisions remain readable. |
| Handoff and admission | Imported bundle digests and revisions, preview hash and material digest | Only the receiving Run's recorded references are visible. This view never opens the source Run. |
| Authoring | Generation, revision, lane, protocol, authoring input, output and material | Session replay still verifies the original receipt. Older rows retain their revision without an invented receipt. |
| Evaluation and certification | Job, Creator and package hashes, runtime identity | Job disposition and the generation's assembled hash. A current failed report is still a failure. |
| Review and publication | Gate confirmation, attestation when recorded, exact evaluation, review and package | Invalidation changes applicability to current work. Earlier published bytes stay installable under their original policy. |
| Activity and source study | Authorized audit page with `provenance=1`, and changed citations on the facts or interfaces list | Audit records describe the original action. The existing citation comparison selects changed, removed and unpinned files. |

A record is current relative to the observed bindings. Stale means a change or a dependency that cannot be relied on. Unknown covers unavailable parents, conflicts, incomplete history, cycles and exceeded bounds. Compact snapshots, pending recovery and integrity findings limit the available proof. A view has at most 128 records, 16 parents per record and 16 traversal levels. Over 512 KiB the view returns no records and signals truncation. Do not use a truncated view as evidence of absence.

IDs are scoped digests. Creation time is nullable where earlier formats omitted it. Raw payloads, paths, comments, private keys, checker output and human answers stay outside the view. The service does not resolve arbitrary IDs, open another workflow or accept a write to this index. A local caller can use `runProvenance(report.projection)` without a network connection.
