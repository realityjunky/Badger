# Badger documentation

This page is the map for the current documentation in `docs/`. The repository
overview is in [`README.md`](../README.md), the domain language is in
[`GLOSSARY.md`](../GLOSSARY.md), and architecture decisions are recorded in
[`adr/`](adr/).

## Start here

- [Dashboard guide](dashboard-guide.md) covers roles, languages, authoring,
  review, stage completion, and troubleshooting.
- [Dashboard prompts](dashboard-prompts.md) describes the Agent contract,
  template snapshots, source study, and human review boundaries.
- [Script effect review](script-effect-review.md) explains uploader review,
  partial coverage, clarification, reuse, and correction.
- [Authoring finding resolution](authoring-finding-resolution.md) explains how
  Engineers route findings through source, implementation, and Questionnaire
  work.

## Architecture and contracts

- [Workflow manual](badger-workflow-manual.html) is the bilingual explanatory
  guide. Current code, schemas, and generated packages remain authoritative.
- [Run report baseline](contract-baseline.md) maps adapters to their
  authorities and explains how to check the frozen reports.
- [Runtime Contract v1](adr/0071-runtime-contract-and-execution-compatibility.md)
  describes report negotiation, deployment policies and adapter conformance.
- [Durable collaboration jobs](adr/0072-durable-collaboration-jobs.md)
  describes claim recovery, cancellation, result identity and retention.
- [Transactional records and notifications](adr/0073-transactional-records-and-notifications.md)
  describes the inbox outbox, delivery order and retry guarantees.
- [Human gate decisions](adr/0074-human-gate-decisions.md) and
  [Authoring Session commands](adr/0075-authoring-session-commands.md) explain
  how the kernel binds decisions and accepted work to reviewed inputs.
- [Evidence lineage](evidence-provenance.md) explains how to trace stale
  evidence through receipts, Decisions and publication records.
- [Host contract](host-contract.md) states the minimum a host provides for an
  installed package to run: Node 22+ on `PATH`, a writable project directory, and
  no Badger checkout, MCP server, or network.
- [Operation registry](operation-registry.md) describes adapter checks.
  The [generated inventory](operation-inventory.md) lists each operation.
- [Dashboard contracts](dashboard-contracts.md) covers response validation,
  retries, stage registration and localization.
- [Public data types](public-dtos.md) lists exported names, declaration sources
  and fields for the main Run records.
- [WorkflowRuntime certification](workflow-runtime-certification.md) defines
  the standalone runtime evidence and checker requirements.
- [Verified phase handoffs](verified-phase-handoffs.md) describes the phase
  handoff contract and admission evidence.
- [Release artifact ledger](release-artifacts.md) records release scope,
  ownership, and release checks.
- [Architecture history](badger-architecture-history.html) records shipped
  changes, their rationale and regression coverage. The
  [December 2026 proposal](badger-architecture-history.html#sota-2026-12-17)
  maps all twelve changes to their implementations and preserves the original HTML.
- [Architecture decisions](adr/) contains the numbered decisions behind the
  kernel and collaborative service.

## Operations

- [Operational evidence](operational-evidence.md) explains telemetry,
  incident correlation, service indicators and measurement limits.
- [Identity adapters](identity-adapters.md) covers OpenID Connect and trusted
  header sign-in configuration.
- [Backup and restore](backup-and-restore.md) covers deployment recovery and
  the restore rehearsal.
- [Self-hosted CI](self-hosted-ci.md) covers runner setup and operations.
- [Laptop host validation](laptop-host-validation.md) covers local MCP and
  published workflow checks.

## Supporting material

- [Examples](examples/) contains the inventory generators and restore rehearsal.
- [Archived handoffs](archive/handoffs/) contains paused cross-session work
  records retained as source evidence.
- [Archive](archive/) contains retained historical material that does not
  define current behavior.

Use this index when adding documentation. Put a new architecture decision in
`adr/`, a cross-session work record in `archive/handoffs/`, and historical
material in `archive/`. Keep current guides linked here so the root README can
stay short.
