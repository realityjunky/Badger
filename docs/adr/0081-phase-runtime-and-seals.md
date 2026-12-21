# Select the Phase runtime by protocol schema

Retain the original generated runtime and its build pin for schema 1. Compile a separate schema 2 asset under a distinct build ID. Packages still install it at scripts/workflow-runtime.mjs. The evaluation manifest identifies the required execution. Old builds refuse new pinned packages and new execution uses the new Phase pin. Keep historical runtime bytes with the publication for drain and recovery. Never backfill a seal or change an existing package hash.

Contract 1 restricts producers to this exact publication on one connected installation. The kernel selects fixed JSON slots, proves the source review dominates the seal and the seal dominates eligible completion, then snapshots bytes by digest before committing the producer. Only a committed version and matching seal evidence can expose a blob. Keep blobs while referenced. Orphan blobs do not create authority. A separate receiver admission creates one indexed local artifact with immutable origins.

Use the receiving Run lock and revision fence. The exclusive material file is reusable only on an exact byte match. Until its producing outcome commits there is no selected artifact. Reconciliation and protected use remain separate Decisions. Refuse ambiguous recovery and retain the source registration and completion identity independently from the preview.
