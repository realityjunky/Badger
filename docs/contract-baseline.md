# Phase 0 · Contract baseline

This is the **Baseline and contract inventory** row of Badger's delivery roadmap, captured
against `2ad28d2e2c5c6c880b60afdfd567e7f7dbc29136` on 20 December 2026.
Use the [public data type inventory](public-dtos.md) to find an exported name, its defining
file, the entry points that expose it and the fields on the main Run records.
[ADR 0070](adr/0070-run-report-baseline.md) records what the comparison protects.

This page preserves the Phase 0 adapter matrix. See [Runtime Contract v1](adr/0071-runtime-contract-and-execution-compatibility.md)
for current wire formats, execution pins and the cross-adapter checks.
Phase 2 adds [Job Contract v1](adr/0072-durable-collaboration-jobs.md) and
[transactional records](adr/0073-transactional-records-and-notifications.md)
in migrations 0062 and 0063. Phase 3 adds [Human decisions](adr/0074-human-gate-decisions.md)
in migration 0064 and [Authoring Session commands](adr/0075-authoring-session-commands.md)
with immutable receipts in migration 0065. The inventory below describes the original baseline.

**Start with the fact you need to check.** WorkflowRuntime decides whether a Run advanced.
The server records which signed-in person answered a gate. The MCP can deliver that answer.
A local Decision Receipt alone cannot prove a dashboard answer, and an answer awaiting
delivery cannot prove a local transition.

Phase 4 adds the [Evidence envelope and provenance index](evidence-provenance.md) and the [operation registry](operation-registry.md). See the [operation inventory](operation-inventory.md) for current permissions, replay rules and confirmation requirements. The original reports and release bytes retain their identities.

## Frozen reports

The [baseline test](../packages/kernel/test/workflow-runtime-report-baseline.test.ts)
drives a synthetic standalone Run through the public runtime. Each file is a complete
JSON result of `readReport(location)`, with no wrapper. The test sets the clock and
file modification time and expands only the two fixture path values `$RUN_ROOT`
and `$RUN_ROOT/report.txt`. It compares every serialized field, including hashes,
action and Attempt IDs, original events, omissions and empty arrays.

| Fixture | Revision | Last sequence | Observable result |
| --- | --- | --- | --- |
| [Started](../packages/kernel/test/fixtures/run-reports/started.json) | 0 | 2 | A pending machine action has a Completion plan and a receipt output. Projection status is `waiting` while continuation disposition is `continue`. |
| [Awaiting a Decision](../packages/kernel/test/fixtures/run-reports/awaiting-decision.json) | 1 | 4 | The producer has a file receipt. The pending action asks for a choice. Calling `recover` on a new runtime instance preserves this committed report. |
| [Completed](../packages/kernel/test/fixtures/run-reports/completed.json) | 2 | 5 | The synthetic reviewer chose release. The Decision Receipt binds the prior revision to the resulting revision. No pending action remains. |

Before start the result is `null`. Reading the completed Run after sequence 4 returns
only event 5. Reading after 5 returns an empty event list. Both retain the current
projection, continuation and high-water mark. Revision counts accepted transitions,
while sequence orders individual events. The sample reviewer is local test data.
No service access, real publication, human attestation or external work is implied.

Existing tests cover [linear reports](../packages/kernel/test/workflow-runtime-report.test.ts),
[compaction](../packages/kernel/test/workflow-runtime-large-report.test.ts),
[interrupted writes](../packages/kernel/test/workflow-runtime-durability.test.ts),
[MCP delivery](../packages/mcp/test/reporting.test.ts) and
[service integrity](../packages/server/test/run-integrity.test.ts).
The three frozen reports are a starting point for cross-adapter tests in Phase 1.

## Versions and identities

Package releases, file formats, feature sets and per-record revisions vary independently.
The [workspace table](public-dtos.md#workspace-versions) reads the manifests. The kernel
is `0.1.2`. Hosts, server, MCP and web are private workspaces at `0.0.0`.

| Subject | Value at this revision | Contract source |
| --- | --- | --- |
| Skill definition | `apiVersion: badger/v1alpha1`. Skill metadata has its own version. | [SkillDefinition](../packages/kernel/src/skill-runtime/types.ts) |
| Source manifest, upgrade evidence and migration manifest | Schema 1 | [Kernel types](../packages/kernel/src/types.ts) |
| Semantic dossier | Schema 2. Working dossier edits use their saved revision and pin identity. | [Questionnaire](../packages/kernel/src/factory/questionnaire.ts), [working dossier](../packages/kernel/src/factory/working-dossier.ts) |
| FactoryPlan, proposal and Creator state | Schema 1 | [Kernel types](../packages/kernel/src/types.ts) |
| AuthoringProtocol, projection and plan | Schema 1. The six lanes and their dependencies come from the kernel. | [Protocol](../packages/kernel/src/authoring/protocol.ts) |
| Lane output and Authoring record | Schema 1 or 2. The output version may be omitted. Current generator contract 4. Historical summaries can identify 1 through 4. | [Authoring types](../packages/kernel/src/authoring/types.ts), [lifecycle](../packages/kernel/src/authoring/lifecycle.ts) |
| WorkflowProtocol | Normalization emits schema 1 by default and 2 with Phase handoffs. Phase handoffs have their own version 1. | [Normalization](../packages/kernel/src/workflow/contract.ts), [Phase contract](../packages/kernel/src/workflow/phase-handoffs.ts) |
| Revisioned execution | Optional capabilities version 3 requires conditional routing and revisioned Attempts. A legacy linear execution can omit capability and resolver fields. | [Compiler](../packages/kernel/src/workflow-runtime/compiler.ts) |
| Durability | Optional profile 1. Record schema versions are 1. Base records include Run state, pending action, trajectory, artifacts and revision claim. Additional keys follow the enabled capabilities. | [Profile and bounds](../packages/kernel/src/workflow-runtime/durability.ts) |
| Findings | Catalog 1. The catalog version belongs to findings and their summary. | [Finding catalog](../packages/kernel/src/workflow-runtime/findings.ts) |
| Report and projections | State projection schema 1. The report, continuation, events, start requirements and execution identity have no shared envelope version. | [Runtime types](../packages/kernel/src/workflow-runtime/types.ts), [Engine types](../packages/kernel/src/engine/types.ts) |
| Evaluation | EvalReport schema 1. Workflow execution evidence uses contract version 2. | [Evaluation types](../packages/kernel/src/types.ts), [coverage](workflow-runtime-certification.md) |
| Published package | PackageSnapshot carries a directory hash, inventory and portable file bytes. It has no top-level schema version. | [Package snapshot](../packages/kernel/src/publish/package-snapshot.ts) |
| Installer | `badger-host-plan-v1` and `badger-host-registry-v1` | [Host plans and ownership](../packages/hosts/src/index.ts) |
| MCP local records | `badger-run-binding-v1` and `badger-run-queue-v1`. The separate recovery queue has no format tag. | [LocalRuns](../packages/mcp/src/operator-tools.ts) |
| Collaborative service | HTTP prefix `/api/v1`. The repository contains 61 reviewed SQL migrations through `0061_prefix-reuse.sql`. Deployment state is separate. | [HTTP service](../packages/server/src/http/service.ts), [migrations](../packages/server/migrations/) |

The AuthoringProtocol projection hash at this revision is
`ae9055c760ddf8c4d812b5bf83262e9eb77b3d03277066e903c1ab3d0ab09731`.
The [protocol test](../packages/kernel/test/authoring-protocol.test.ts) covers its derivation.

**Two different package hashes appear during registration.** The publication's
`packageHash` identifies the distributed directory. `execution.packageHash` identifies
the compiled Engine package. The runtime also supplies `protocolHash`, `snapshotHash`,
`nodeToStep` and, where applicable, `resolverHash`, `capabilityVersion`,
`findingCatalogVersion` and `durabilityProfile`. Use `executionIdentity(protocol)` to
derive that tuple. There is no runtime build ID in it today. An
`observedPackageHash` describes the bytes seen locally and may be null if unreadable.
[ADR 0037](adr/0037-run-integrity-and-recovery.md) distinguishes installed byte drift
from an execution mismatch.

## Adapter ownership

Each row names one authority for the specified fact. When one adapter handles
several facts, follow each row separately. The source column points to the code
that defines the contract, including cases where a handler builds an anonymous object.

### Authoring, review and delivery

| Adapter and fact | Authority | Contract source |
| --- | --- | --- |
| Standalone [Creator CLI](../packages/kernel/src/cli.ts) and source checks on declared Skills | Workflow kernel | [WorkflowKernel](../packages/kernel/src/workflow-kernel/foundation.ts) |
| Folder, zip and registered Git import through the Skill library, including MCP upload | Kernel Skill identity | [Skill identity](../packages/kernel/src/skill/identity.ts) |
| Skill ownership, versions, pins and access through the dashboard and MCP | Server Skill library | [Library records](../packages/server/src/skills/library.ts) |
| Questionnaires, expert answers, resolutions and acknowledgements | Server Questionnaire records | [Questionnaire handler](../packages/server/src/http/questionnaire.ts) |
| Working dossier edits from the dashboard or the Engineer's MCP | Kernel working dossier | [Edits, views and jobs](../packages/kernel/src/factory/working-dossier.ts) |
| Workflow mapping and Build candidate | Kernel map compiler | [WorkflowMapContract](../packages/kernel/src/factory/workflow-map.ts) |
| Agent and dashboard claims, saved drafts, reviews and leases | Server drafting jobs | [DraftingJobRow and publicDraftingJob](../packages/server/src/drafting/jobs.ts) |
| Prompt delivery and stage instructions | Kernel prompt templates | [PromptTemplateSnapshot](../packages/kernel/src/authoring/prompt-templates.ts) |
| Lane validation, mapped writing, acceptance replay and assembly | Kernel Authoring | [Authoring lifecycle](../packages/kernel/src/authoring/lifecycle.ts) |
| Worker source checks, initialization, generation and evaluation job state | Server workflow jobs | [Workflow source worker](../packages/server/src/workflow-source.ts) |
| Generated package contents, including plan, check and hook scripts | Kernel generator | [Package generation](../packages/kernel/src/factory/generate.ts) |
| Sandbox and package-local checker results, including socket execution | Kernel evaluation | [Checker execution](../packages/kernel/src/eval/checker-execution.ts) |
| MCP certification through a disposable fixture | Kernel evaluation contract | [WorkflowMcpCertificationEvidence](../packages/kernel/src/types.ts) |
| Package readiness, including the exact evaluation hash | Kernel publication lifecycle | [Review and publication](../packages/kernel/src/publish/lifecycle.ts) |
| Signed-in owner approval and publication records | Server publications | [Publication records](../packages/server/src/publications.ts) |
| CLI, Agent-assisted and Operator MCP installation or removal | Host installer | [HostPlan and commitHostPlan](../packages/hosts/src/index.ts) |
| Claude Code, Codex, WorkBuddy and Antigravity configuration previews | Host configuration | [Host paths and MCP configuration](../packages/hosts/src/configuration.ts) |

[ADR 0058](adr/0058-workflow-mapping-and-release.md) describes the frozen build inputs.
[ADR 0065](adr/0065-mapped-package-session.md) covers the quick mapped package session.
The Agent's writing or review vote cannot approve or publish a package. Host changes
require confirmation of the exact preview digest.

### Run execution and observation

| Adapter and fact | Authority | Contract source |
| --- | --- | --- |
| Manual and standalone locations, including the legacy string target | WorkflowRuntime | [Run targets and options](../packages/kernel/src/workflow-runtime/types.ts) |
| Generated [state](../packages/kernel/assets/runtime/workflow-state.mjs), [guard](../packages/kernel/assets/runtime/workflow-guard.mjs), [handoff](../packages/kernel/assets/runtime/workflow-handoff.mjs) and [local checker](../packages/kernel/assets/runtime/workflow-local-checker.mjs) scripts | WorkflowRuntime | [Bundled runtime entry](../packages/kernel/src/workflow-runtime/index.ts) |
| MCP Run start, next action, machine submission, return, reopen and recovery | WorkflowRuntime | [Public runtime entry](../packages/kernel/src/workflow-runtime/public.ts) |
| Connected Phase preview and admission with host attestations | WorkflowRuntime | [PhaseHost and PhasePreviewRequest](../packages/kernel/src/workflow-runtime/phase-admission.ts) |
| MCP registration, replay cursor, recovery notices and retry queue | MCP LocalRuns | [Binding, Queue and RecoveryQueue](../packages/mcp/src/operator-tools.ts) |
| Report projection, continuation, findings and original events | WorkflowRuntime | [readWorkflowRunReport](../packages/kernel/src/workflow-runtime/index.ts) |
| Server storage acceptance for a bounded snapshot | Server Run observer | [validateRunReadModels](../packages/server/src/run-report.ts) |
| Mirror registration, event append and read pages | Server Run records | [Run HTTP handler](../packages/server/src/http/runs.ts) |
| Integrity findings, reconciliation and recovery audit | Server Run integrity | [RunIntegrityFinding and RunRecovery](../packages/server/src/run-integrity.ts) |
| Pending gate, choices, scope and semantic validation of the response | WorkflowRuntime | [workflowGateBinding, workflowGatePolicy and prepareWorkflowGateAnswer](../packages/kernel/src/workflow-runtime/public.ts) |
| Who answered, their current authority and the recorded attestation | Server Run gates | [Gate records](../packages/server/src/run-gates.ts) |
| [Dashboard Run details](../packages/web/src/pages/RunDetails.tsx) and [flowchart](../packages/web/src/pages/RunFlowchart.tsx) | Server Run read model | [Run handler](../packages/server/src/http/runs.ts) |
| [Dashboard gate panel](../packages/web/src/pages/RunGatePanel.tsx) and MCP delivery of an existing answer | Server Run gate read model | [Gate handler](../packages/server/src/http/run-gates.ts) |

The code already implements connected Phase preview and admission. The broader
[handoff design](verified-phase-handoffs.md) includes proposals. The presence of
`PhaseHost` does not establish support for arbitrary cross-workflow transfers.
The scripts also use bundle-only helpers such as `projectWorkflowHandoff`. The
[public export test](../packages/kernel/test/engine-public-api.test.ts) distinguishes
those from the npm runtime entry.

### Collaboration and infrastructure

| Adapter and fact | Authority | Contract source |
| --- | --- | --- |
| Local, platform session, OIDC, trusted header and anonymous identity | Selected identity adapter | [IdentityAdapter and Principal](../packages/server/src/identity/identity.ts) |
| Session and personal token capabilities | Server authorization | [Access](../packages/server/src/authorization.ts) |
| Group and workflow roles, including workflow-scoped token grants | Server workflow access | [Workflow capabilities](../packages/server/src/workflow-access.ts) |
| HTTP routing, browser request policy and error responses | Server HTTP service | [Request dispatch](../packages/server/src/http/service.ts) |
| Dashboard demo data | Server demo fixtures | [Demo handler](../packages/server/src/http/demo.ts) |
| Live browser updates and polling fallback | Server event feed | [Events](../packages/server/src/http/events.ts) |
| Expert, Engineer, Operator and auto tool exposure | MCP profile dispatcher | [Tool selection and capability checks](../packages/mcp/src/index.ts) |
| Large MCP results and resource reads | MCP connection | [ResultResources](../packages/mcp/src/resources.ts) |
| PostgreSQL and PGlite transactions | Server database contract | [Database and Queryable](../packages/server/src/database/database.ts) |
| File-backed Skill bytes | Server blob store | [BlobStore](../packages/server/src/skills/blobs.ts) |
| Notification webhooks and long connections | Server notification delivery | [NotificationChannel](../packages/server/src/notifications/port.ts) |
| Invitation email delivery | Server invitation delivery | [deliverInvitation](../packages/server/src/invitation-delivery.ts) |
| Activity log entries from web, MCP and workers | Server audit | [WriteContext and recordAudit](../packages/server/src/audit.ts) |

The dashboard's [named types](public-dtos.md#dashboard-consumers) describe what it
reads. For example, [RunGate](../packages/web/src/api/runs.ts) consumes a subset
of the response. The handler also sends `bindingHash`, `actionId` and `policy`.
A client declaration by itself cannot define the full response.

### Dashboard records and their HTTP sources

The [dashboard inventory](public-dtos.md#dashboard-consumers) groups types by
client module. The table identifies the owner of each response. Follow the kernel
sources above for the meaning of embedded workflow records.

| Dashboard module | Record | Server contract |
| --- | --- | --- |
| `organization`, `preferences/api`, `preferences/model` | Person, preferences, activity, Groups, bindings and invitations | [Service routes](../packages/server/src/http/service.ts) |
| `organization` | Group role change | [Group roles](../packages/server/src/http/group-roles.ts) |
| `tokens` | Personal access tokens and grants | [Tokens](../packages/server/src/http/tokens.ts) |
| `search` | Search results filtered by access | [Search](../packages/server/src/http/search.ts) |
| `inbox` | Inbox pages and item state | [Inbox](../packages/server/src/http/inbox.ts) |
| `notifications` | Preferences, reminders and deliveries | [Notifications](../packages/server/src/http/notifications.ts) |
| `notifications` | Robot configuration and routing | [Robots](../packages/server/src/http/robots.ts) |
| `skills` | Skills, immutable versions and file inventory | [Skills](../packages/server/src/http/skills.ts) |
| `script-effects` | Script declarations and uploader review | [Script effects](../packages/server/src/http/script-effects.ts) |
| `workflows` | Workflow, version, stages, team and pins | [Workflows](../packages/server/src/http/workflows.ts) |
| `workflows` | Gate preview and confirmation | [Workflow gates](../packages/server/src/http/gates.ts) |
| `source-study` | Cited study records | [Source study](../packages/server/src/http/source-study.ts) |
| `version-changes` | Inherited record origin | [Version inheritance](../packages/server/src/version-inheritance.ts) |
| `version-changes` | Changes to cited evidence | [Evidence changes](../packages/server/src/evidence-changes.ts) |
| `questionnaire`, `ledger` | Rounds, answers, resolutions, Ledger and readiness | [Questionnaire](../packages/server/src/http/questionnaire.ts) |
| `drafting-jobs` | Claims, draft results and review | [Drafting jobs](../packages/server/src/http/drafting-jobs.ts) |
| `working-dossier` | Mapping revision and edits | [Working dossier](../packages/server/src/http/working-dossier.ts) |
| `dossier` | Immutable Dossier versions | [Dossier](../packages/server/src/http/dossier.ts) |
| `plans` | Plan versions and previews | [Plans](../packages/server/src/http/plans.ts) |
| `proposals` | Proposal and initialization | [Proposals](../packages/server/src/http/proposals.ts) |
| `packages` | Generated files and Authoring | [Packages](../packages/server/src/http/packages.ts) |
| `evaluations` | Evaluation reports | [Evaluations](../packages/server/src/http/evaluations.ts) |
| `publications` | Package review, publication and download | [Publications](../packages/server/src/http/publications.ts) |
| `runs` | Run and event pages | [Runs](../packages/server/src/http/runs.ts) |
| `runs` | Run gate list, preview and answer | [Run gates](../packages/server/src/http/run-gates.ts) |

Some dashboard and MCP requests use inline records. Examples include
[template administration](../packages/server/src/http/prompt-templates.ts),
[task prompts](../packages/server/src/http/task-prompts.ts),
[script effect sessions](../packages/server/src/http/skill-effect-sessions.ts),
[integration status](../packages/server/src/http/integrations.ts) and
[health](../packages/server/src/http/health.ts).
The [response writer](../packages/server/src/http/responses.ts) owns the common
error body and request ID.

## Run contract at each hop

The [Run field list](public-dtos.md#run-fields) marks optional properties. The
[public runtime](../packages/kernel/src/workflow-runtime/public.ts) is the import
surface. The following rules explain which data the adapters actually exchange.

| Operation | Input and result |
| --- | --- |
| `executionIdentity`, `startRequirements` | Take a WorkflowProtocol. Return the compiled identity or required external roots and optional entry points before creating a Run. |
| `start` | Accept a protocol, location, optional confirmations, protected snapshot roots, external root bindings and optional handoff. Manual callers can supply a Run ID. Standalone locations include it. Returns a continuation. |
| `inspect`, `projectState`, `listRuns` | Read the continuation, state projection or standalone registry entries. An unstarted target can return null from the first two reads. |
| `resume`, `recover` | Take a target and optional confirmations and protected roots. Only recovery takes `rollbackFinalization`. A pending transition journal blocks export until explicit recovery. |
| `submit` | Accept a machine outcome or a Decision bound to the pending action. A blocked submission can leave the committed report unchanged. The current continuation describes what to do next. |
| `readReport` | Takes a target and an optional non-negative safe integer cursor. Returns the bounded projection and continuation, original events strictly after the cursor, `lastSequence` and possibly a separate finalization preview. |

### MCP

The tool definitions below own argument validation. Exposure also depends on
the selected profile and current server capabilities. A local tool name grants no permission.

| Declaration | Tools |
| --- | --- |
| [Expert and common](../packages/mcp/src/tools.ts) | `whoami`, `inbox`, `open_dashboard`, `my_questions`, `answer_context`, `save_answer`, `submit_answer`, `upload_attachment`, `comment`, `raise_concern`, `upload_skill_version` |
| [Engineer](../packages/mcp/src/engineer-tools.ts) | `working_dossier_job`, `working_dossier_sources`, `save_working_dossier`, `edit_skill_files`, `evaluation_status`, `list_jobs`, `claim_job`, `job_assessment`, `respond_to_finding`, `submit_job`, `finish_job`, `release_job`, `questionnaire`, `ledger`, `readiness` |
| [Script effect review](../packages/mcp/src/skill-effect-tools.ts) | `skill_effect_reviews`, `edit_skill_effect_review`, `handoff_skill_effect_reviews` |
| [Host installation](../packages/mcp/src/host-tools.ts) | `list_published_workflows`, `install_workflow`, `uninstall_workflow` |
| [Run tools](../packages/mcp/src/operator-tools.ts) | `start`, `status`, `next`, `submit`, `request_upstream_review`, `reopen_stage`, `recover`, `my_runs` |

Before start, `status` can return `startRequirements` and a handoff `preview`. For a
started Run, a typical result adds `reporting`, `skillPath` and `runUrl` to a
`continuation`, with `requiresPerson` and a message when needed. The MCP machine
submission schema is narrower than the exported Engine outcome. Reviewer identity
and human choices stay outside the Agent's `submit` input. On an open Decision,
`status` and `next` can deliver a signed-in person's existing answer to WorkflowRuntime.

### HTTP

Paths below are relative to `/api/v1`. The `:id` in a Run path is the service
registration ID. Events carry the **local** Run ID. The server uses the authenticated
caller and host for access checks. See [Run routes](../packages/server/src/http/runs.ts)
and [gate routes](../packages/server/src/http/run-gates.ts).

| Route | Request and response |
| --- | --- |
| GET `/workflows/:workflowId/runs/access` | Query `testRun` selects test access. Returns `personId` and `agentHost`. |
| POST `/runs/:id` | Register `workflowId`, `publicationId`, `packageHash`, `localRunId`, `hostLabel`, `testRun`, `execution` and optional `observedPackageHash`. The returned Run includes the server cursor. |
| POST `/runs/:id/events` | Intermediate batches contain `events`. The final batch adds `projection`, `continuation`, `lastSequence`, optional `finalizationPreview` and recovery information. Returns `lastSequence` and optional `snapshotRejected`. |
| POST `/runs/:id/recovery` | A notice carries `required: true` and `requestId`. Blocked attempts can add `recoveries` and `revision`. Returns `needsRecovery`. |
| GET `/me/runs`, `/workflows/:workflowId/runs` | Returns `runs` from up to 100 recent rows subject to access. |
| GET `/runs/:id`, `/runs/:id/access`, `/runs/:id/flow` | Detail adds up to 500 events after `afterSequence` and `eventsTruncated` to the Run. Access returns the registered Run. Flow returns published `nodes` and `edges` for display. |
| GET `/runs/:id/gates` | Returns `gates` with the pending action, binding, policy, state, review context, existing answer and `canAnswer`. |
| POST `/runs/:id/gates/:gateId/preview` and `/answer` | A signed-in person supplies `choiceId`, optional `inputs` and `rationale`. Confirmation adds `confirmed: true`, `confirmationHash` and `requestId`. Returns `preview` or `answer`. |
| GET `/runs/:id/gate-answer` | The registered person and host can fetch the matching answer for delivery. An absent or superseded answer yields null. |

**Transport limits.** The [kernel bounds](../packages/kernel/src/workflow-runtime/report-bounds.ts)
allow 1 MiB for the snapshot pair and 256 entries per bounded list. A compacted pair
sets `snapshotCompacted`. Read original events for omitted evidence. A large finalization
preview can move to the outer report with a `finalizationPreviewRef` on the continuation.
The server limits that preview to 16 MiB and the complete report request to 18 MiB.
The MCP batches up to 64 events with a 768 KiB target. The server limits each event
to 256 KiB. Matching duplicate events are harmless. Conflicting bytes or gaps yield
a conflict. A size refusal can retain valid events and the previous snapshot.

**Recovery.** A complete report can carry `recoveryRequired`, up to 64
`recoveries` entries containing `requestId` and a nullable `noticeId`, and
`settledNoticeId`. The server distinguishes an event gap, a package mismatch and an
unattested decision. A healthy local Run cannot manufacture a missing dashboard answer.
See [mirroring](adr/0035-local-runtime-run-mirroring.md), [gate attestation](adr/0036-dashboard-run-gates.md)
and [integrity](adr/0037-run-integrity-and-recovery.md).

## Recheck the baseline

From the repository root with workspace dependencies installed, run the following.

```sh
node docs/examples/contract-inventory.mjs --check
npm test -w packages/kernel -- test/workflow-runtime-report-baseline.test.ts
```

The first command compares exported names, declaration locations, package versions
and selected field names and optionality against the saved inventory.
Without `--check` it prints a candidate inventory to standard output. It does not
infer validation rules, detect every type change or generate production schemas.
The second command compares actual runtime output with the frozen reports.
Review differences against the owning contract before changing a fixture.

Phase 1 can now compare the same examples across adapters. In particular, preserve
the distinction between a machine submission and a person's answer, the two package
hashes, the event cursor and the separate finalization preview when specifying a
versioned reader. Compatibility ranges and retention policy remain open.
