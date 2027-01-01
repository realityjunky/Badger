# Public operations

Generated from the built [operation registry](operation-registry.md). Routes are relative to /api/v1 except health. GET also accepts HEAD. All entries have schema revision 1. See the guide for domain checks, wire limits and replay semantics.

| ID | Authority | Adapters or profiles | Permission | Confirmation | Replay | Findings |
| --- | --- | --- | --- | --- | --- | --- |
| `health.GET /health` | service | http | public | none | read | service-error |
| `http.GET /groups` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /members` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /invitations` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /me/preferences` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /me/events` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /search` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.PATCH /me/inbox/:itemId` | service | http, dashboard, mcp | authenticated | none | revision-action | service-error |
| `http.PUT /me/preferences` | service | http, dashboard, mcp | authenticated | none | revision-action | service-error |
| `http.GET /me/tokens` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.GET /me/tokens/workflow-roles` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.GET /me/robots` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.GET /me/robot-routes` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.GET /me/robot-deliveries` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.GET /me/notifications` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.GET /admin/integrations` | service | http, dashboard | administrator | signed-in-person | read | service-error |
| `http.GET /admin/robots` | service | http, dashboard | administrator | signed-in-person | read | service-error |
| `http.GET /admin/prompt-templates` | service | http, dashboard | administrator | signed-in-person | read | service-error |
| `http.GET /admin/prompt-templates/:id` | service | http, dashboard | administrator | signed-in-person | read | service-error |
| `http.GET /admin/prompt-templates/:id/history` | service | http, dashboard | administrator | signed-in-person | read | service-error |
| `http.PUT /admin/prompt-templates/:id` | service | http, dashboard | administrator | signed-in-person | revision-action | service-error |
| `http.POST /admin/prompt-templates/:id/preview` | service | http, dashboard | administrator | signed-in-person | read | service-error |
| `http.PUT /admin/robots/:id` | service | http, dashboard | administrator | signed-in-person | revision-action | service-error |
| `http.POST /me/tokens` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.POST /me/robots` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.POST /me/robots/:id/test` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.POST /me/robot-routes` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.POST /bindings` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.POST /bindings/:id/invitation-email` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.POST /groups` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `http.DELETE /me/tokens/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.DELETE /me/robots/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.DELETE /me/robot-routes/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.DELETE /groups/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.DELETE /bindings/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.PUT /me/robots/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.PUT /me/robot-routes/:id` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.PUT /me/notifications` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.PATCH /groups/:id` | service | http, dashboard | manageRoles | signed-in-person | revision-action | service-error |
| `http.PATCH /bindings/:id` | service | http, dashboard | manageRoles | signed-in-person | revision-action | service-error |
| `http.GET /groups/:id/notifications/channel` | service | http, dashboard, mcp | notifications | none | read | service-error |
| `http.GET /groups/:id/notifications/deliveries` | service | http, dashboard, mcp | notifications | none | read | service-error |
| `http.PUT /groups/:id/notifications/channel` | service | http, dashboard | notifications | signed-in-person | revision-action | service-error |
| `http.DELETE /groups/:id/notifications/channel` | service | http, dashboard | notifications | signed-in-person | revision-action | service-error |
| `http.GET /workflows/:id/notifications/channel` | service | http, dashboard, mcp | notifications | none | read | service-error |
| `http.GET /workflows/:id/notifications/deliveries` | service | http, dashboard, mcp | notifications | none | read | service-error |
| `http.PUT /workflows/:id/notifications/channel` | service | http, dashboard | notifications | signed-in-person | revision-action | service-error |
| `http.DELETE /workflows/:id/notifications/channel` | service | http, dashboard | notifications | signed-in-person | revision-action | service-error |
| `http.GET /workflows/:id/notifications/waiting` | service | http, dashboard, mcp | notifications | none | read | service-error |
| `http.POST /workflows/:id/notifications/remind` | service | http, dashboard | signed-in-person | signed-in-person | no-automatic-retry | service-error |
| `cli.guide` | kernel | cli | local-project | none | read | service-error |
| `cli.source-check` | kernel | cli | local-project | none | read | service-error |
| `cli.propose` | kernel | cli | local-project | none | read | service-error |
| `cli.authoring-plan` | kernel | cli | local-project | none | read | service-error |
| `cli.authoring-status` | kernel | cli | local-project | none | read | service-error |
| `cli.authoring-dispatch` | kernel | cli | local-project | none | read | service-error |
| `cli.review` | kernel | cli | local-project | none | read | service-error |
| `cli.questionnaire-handoff` | kernel | cli | local-project | none | read | service-error |
| `cli.eval` | kernel | cli | local-project | none | no-automatic-retry | service-error |
| `cli.create` | kernel | cli | local-project | none | read | service-error |
| `cli.create.next` | kernel | cli | local-project | none | read | service-error |
| `cli.create.status` | kernel | cli | local-project | none | read | service-error |
| `cli.create.evaluate` | kernel | cli | local-project | none | no-automatic-retry | service-error |
| `cli.create.start` | kernel | cli | local-project | none | no-automatic-retry | service-error |
| `cli.create.authoring` | kernel | cli | local-project | none | no-automatic-retry | service-error |
| `cli.create.plan` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.create.scaffold` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.create.record` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.create.assemble` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.create.approve` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.create.publish` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.create.install` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.migrate` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.authoring-record` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.assemble` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.init` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.generate` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.approve` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.publish` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.bundle` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `cli.distribute` | kernel | cli | local-project | explicit | no-automatic-retry | service-error |
| `runtime.executionIdentity` | WorkflowRuntime | kernel | local-run | none | read | workflow-findings |
| `runtime.startRequirements` | WorkflowRuntime | kernel | local-run | none | read | workflow-findings |
| `runtime.listRuns` | WorkflowRuntime | kernel | local-run | none | read | workflow-findings |
| `runtime.inspect` | WorkflowRuntime | kernel | local-run | none | read | workflow-findings |
| `runtime.projectState` | WorkflowRuntime | kernel | local-run | none | read | workflow-findings |
| `runtime.readReport` | WorkflowRuntime | kernel | local-run | none | read | workflow-findings |
| `runtime.start` | WorkflowRuntime | kernel | local-run | explicit | run-id | workflow-findings |
| `runtime.resume` | WorkflowRuntime | kernel | local-run | none | revision-action | workflow-findings |
| `runtime.recover` | WorkflowRuntime | kernel | local-run | explicit | receipt | workflow-findings |
| `runtime.submit` | WorkflowRuntime | kernel | local-run | local-decision | revision-action | workflow-findings |
| `script.state.status` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `script.state.report` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `script.state.init` | WorkflowRuntime | script | local-run | explicit | run-id | workflow-findings |
| `script.state.resume` | WorkflowRuntime | script | local-run | none | revision-action | workflow-findings |
| `script.state.recover` | WorkflowRuntime | script | local-run | explicit | receipt | workflow-findings |
| `script.state.next` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `script.state.preview` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `script.state.record` | WorkflowRuntime | script | local-run | none | revision-action | workflow-findings |
| `script.state.verify-and-record` | WorkflowRuntime | script | local-run | none | revision-action | workflow-findings |
| `script.state.decide` | WorkflowRuntime | script | local-run | local-decision | revision-action | workflow-findings |
| `script.state.decision` | WorkflowRuntime | script | local-run | local-decision | revision-action | workflow-findings |
| `script.state.request-return` | WorkflowRuntime | script | local-run | none | revision-action | workflow-findings |
| `script.state.reopen-stage` | WorkflowRuntime | script | local-run | deliver-only | receipt | workflow-findings |
| `script.guard.verify` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `script.guard.entry` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `script.guard.exit` | WorkflowRuntime | script | local-run | explicit | revision-action | workflow-findings |
| `script.guard.decision` | WorkflowRuntime | script | local-run | local-decision | revision-action | workflow-findings |
| `script.guard.decide` | WorkflowRuntime | script | local-run | local-decision | revision-action | workflow-findings |
| `script.handoff.handoff` | WorkflowRuntime | script | local-run | none | read | workflow-findings |
| `host.preview-install` | installer | hosts, cli, mcp | installPublished | none | read | host-error |
| `host.preview-uninstall` | installer | hosts, cli, mcp | installPublished | none | read | host-error |
| `host.commit` | installer | hosts, cli, mcp | installPublished | preview-digest | preview-once | host-error |
| `host.agent-install` | installer | hosts, cli, mcp | installPublished | explicit | preview-once | host-error |
| `host.trial` | installer | hosts, cli | runTrial | none | no-automatic-retry | host-error |
| `http.GET /me/runs` | service | http, dashboard, mcp | readRun | none | read | service-error |
| `http.GET /workflows/:workflowId/runs` | service | http, dashboard, mcp | readRun | none | read | service-error |
| `http.GET /workflows/:workflowId/runs/access` | service | http, dashboard, mcp | operateRuns | none | read | service-error |
| `http.GET /runs/:runId` | service | http, dashboard, mcp | readRun | none | read | service-error |
| `http.GET /runs/:runId/access` | service | http, dashboard, mcp | readRun | none | read | service-error |
| `http.GET /runs/:runId/flow` | service | http, dashboard, mcp | readRun | none | read | service-error |
| `http.GET /runs/:runId/gates` | service | http, dashboard, mcp | readRun | none | read | service-error |
| `http.GET /runs/:runId/gate-answer` | service | http, dashboard, mcp | operateRuns | deliver-only | read | service-error |
| `http.POST /runs/:runId` | service | http, dashboard, mcp | operateRuns | none | run-id | service-error |
| `http.POST /runs/:runId/events` | service | http, dashboard, mcp | operateRuns | none | revision-action | service-error |
| `http.POST /runs/:runId/recovery` | service | http, dashboard, mcp | operateRuns | none | request-id | service-error |
| `http.POST /runs/:runId/gates/:gateId/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /runs/:runId/gates/:gateId/answer` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/drafting-jobs` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/skill-effect-reviews` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/review` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/publications` | service | http, dashboard, mcp | readPublished | none | read | service-error |
| `http.GET /workflows/:workflowId/publications/:publicationId/package` | service | http, dashboard, mcp | readPublished | none | read | service-error |
| `http.GET /workflows/:workflowId/publications/:publicationId/trials` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/report` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/transcript` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/publications/:publicationId/trials` | service | http, dashboard, mcp | submitTrial | none | no-automatic-retry | service-error |
| `http.POST /workflows/:workflowId/publications/:publicationId/trials/:trialId/accept` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/evaluations` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/evaluations` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/working-dossier` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/working-dossier` | service | http, dashboard, mcp | compose | person-instruction | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/attachments/:attachmentId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/attachments` | service | http, dashboard, mcp | answer | person-instruction | no-automatic-retry | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish-preview` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/questions` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/submit` | service | http, dashboard, mcp | answer | person-instruction | revision-action | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.PUT /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/answer` | service | http, dashboard, mcp | answer | person-instruction | revision-action | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/submit` | service | http, dashboard, mcp | answer | person-instruction | revision-action | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolution-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolve` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledgement-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledge` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/comments` | service | http, dashboard, mcp | comment | person-instruction | no-automatic-retry | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/questionnaire/comments/:commentId` | service | http, dashboard, mcp | comment | person-instruction | revision-action | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/questionnaire/attachments/:attachmentId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/attachments` | service | http, dashboard, mcp | answer | person-instruction | no-automatic-retry | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/rounds` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.PATCH /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish-preview` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/questions` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/submit` | service | http, dashboard, mcp | answer | person-instruction | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.PUT /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/answer` | service | http, dashboard, mcp | answer | person-instruction | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/submit` | service | http, dashboard, mcp | answer | person-instruction | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolution-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolve` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledgement-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledge` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/comments` | service | http, dashboard, mcp | comment | person-instruction | no-automatic-retry | service-error |
| `http.PATCH /skills/:skillId/versions/:versionHash/questionnaire/comments/:commentId` | service | http, dashboard, mcp | comment | person-instruction | revision-action | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/questionnaire` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /questionnaire` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /questionnaire/questions/:questionId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /questionnaire/concerns/:concernId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PUT /workflows/:workflowId/versions/:versionId/questionnaire/settings` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/inferences` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.DELETE /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/assumptions` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.DELETE /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study/facts` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/source-study/facts` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/source-study/facts/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.DELETE /workflows/:workflowId/versions/:versionId/source-study/facts/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id/evidence/:index` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study/interfaces` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/source-study/interfaces` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.DELETE /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id` | service | http, dashboard, mcp | compose | none | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id/evidence/:index` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/stage-prompts/:stage` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/plan` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/plan/preview` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/plan/save` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/dossier` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/dossier/preview` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/dossier/compose` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/proposal` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/proposal/initialize` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows` | service | http, dashboard, mcp | manageWorkflow | explicit | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions` | service | http, dashboard, mcp | manageWorkflow | explicit | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/pins` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/pins` | service | http, dashboard, mcp | manageWorkflow | explicit | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId` | service | http, dashboard, mcp | manageWorkflow | explicit | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.PATCH /workflows/:workflowId/versions/:versionId` | service | http, dashboard, mcp | manageWorkflow | explicit | revision-action | service-error |
| `http.DELETE /workflows/:workflowId/versions/:versionId/pins/:id` | service | http, dashboard, mcp | compose | explicit | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/source-check` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/jobs` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /skills` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/backlog` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/diff` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/repositories` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions/:versionHash` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/files` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/removal` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/download` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/effects` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skills/:skillId/versions/:versionHash/effects/evidence` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.GET /skill-effect-handoffs/:hash` | service | http, dashboard, mcp | readSkill | none | read | service-error |
| `http.POST /skills` | service | http, dashboard, mcp | manageSkill | explicit | no-automatic-retry | service-error |
| `http.POST /skills/:skillId/repositories` | service | http, dashboard, mcp | manageSkill | explicit | no-automatic-retry | service-error |
| `http.POST /skills/:skillId/versions` | service | http, dashboard, mcp | uploadSkillVersion | preview-digest | receipt | service-error |
| `http.POST /skills/:skillId/upload-preview` | service | http, dashboard, mcp | uploadSkillVersion | none | read | service-error |
| `http.POST /skills/:skillId/git-preview` | service | http, dashboard, mcp | uploadSkillVersion | none | read | service-error |
| `http.PATCH /skills/:skillId/versions/:versionHash/label` | service | http, dashboard, mcp | manageSkill | explicit | revision-action | service-error |
| `http.DELETE /skills/:skillId/versions/:versionHash` | service | http, dashboard, mcp | manageSkill | explicit | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/effects` | service | http, dashboard, mcp | reviewSkill | person-instruction | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/effects/route` | service | http, dashboard, mcp | reviewSkill | person-instruction | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/effects/clarify` | service | http, dashboard, mcp | reviewSkill | person-instruction | revision-action | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/effects/preview` | service | http, dashboard, mcp | reviewSkill | person-instruction | read | service-error |
| `http.POST /skills/:skillId/versions/:versionHash/effects/confirm` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /skill-effect-handoffs/:hash/confirm` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /skill-effect-handoffs/:hash/refresh` | service | http, dashboard | signed-in-person | signed-in-person | revision-action | service-error |
| `http.GET /audit-events` | service | http, dashboard, mcp | audit | none | read | service-error |
| `http.GET /me` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /me/questions` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /me/inbox` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /me/mcp` | service | http, dashboard, mcp | authenticated | none | read | service-error |
| `http.GET /publications` | service | http, dashboard, mcp | installPublished | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.DELETE /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId` | service | http, dashboard, mcp | compose | person-instruction | revision-action | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs` | service | http, dashboard, mcp | compose | none | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/prompt` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/assessment` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/claim` | service | http, dashboard, mcp | compose | none | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/submit` | service | http, dashboard, mcp | compose | none | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/finish` | service | http, dashboard, mcp | compose | none | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/renew` | service | http, dashboard, mcp | compose | none | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/release` | service | http, dashboard, mcp | compose | none | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/respond` | service | http, dashboard, mcp | compose | person-instruction | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review` | service | http, dashboard | signed-in-person | signed-in-person | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review-claim` | service | http, dashboard | signed-in-person | signed-in-person | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reconcile-plan` | service | http, dashboard | signed-in-person | signed-in-person | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/request-plan-repair` | service | http, dashboard | signed-in-person | signed-in-person | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/return-plan` | service | http, dashboard | signed-in-person | signed-in-person | lease-revision | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/review/approve-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/review/approve` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/review/publish-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/review/publish` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/sources` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/sources/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/sources/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/dossier` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/dossier/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/dossier/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/plan` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/plan/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/plan/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/proposal` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/proposal/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/proposal/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/generation` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/generation/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/generation/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/gates/workflow-build` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/commit` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/package` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/package/file` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/package/authoring` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/package/findings` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/package/generate` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/package/assemble-preview` | service | http, dashboard | signed-in-person | signed-in-person | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/package/assemble` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/package/authoring-jobs` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/package/findings` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/working-dossier/job` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/working-dossier/files` | service | http, dashboard, mcp | compose | none | read | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/working-dossier/evidence` | service | http, dashboard, mcp | read | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/preview` | service | http, dashboard, mcp | compose | person-instruction | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/save` | service | http, dashboard, mcp | compose | preview-digest | revision-action | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/handoff` | service | http, dashboard, mcp | compose | person-instruction | revision-action | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/prompt` | service | http, dashboard, mcp | answer | none | read | service-error |
| `http.POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns` | service | http, dashboard, mcp | raiseConcern | person-instruction | no-automatic-retry | service-error |
| `http.GET /workflows/:workflowId/versions/:versionId/questionnaire/ledger` | service | http, dashboard, mcp | compose | none | read | service-error |
| `human.answer-gate` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `human.confirm-generation` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `human.approve-package` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `human.publish-package` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `human.accept-authoring-output` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `human.acknowledge-fact` | service | http, dashboard | signed-in-person | signed-in-person | request-id | service-error |
| `mcp.start` | WorkflowRuntime | engineer, operator | operateRuns | explicit | run-id | workflow-findings |
| `mcp.status` | WorkflowRuntime | engineer, operator | operateRuns | deliver-only | revision-action | workflow-findings |
| `mcp.next` | WorkflowRuntime | engineer, operator | operateRuns | deliver-only | revision-action | workflow-findings |
| `mcp.submit` | WorkflowRuntime | engineer, operator | operateRuns | none | revision-action | workflow-findings |
| `mcp.request_upstream_review` | WorkflowRuntime | engineer, operator | operateRuns | none | revision-action | workflow-findings |
| `mcp.reopen_stage` | WorkflowRuntime | engineer, operator | operateRuns | deliver-only | receipt | workflow-findings |
| `mcp.recover` | WorkflowRuntime | engineer, operator | operateRuns | none | receipt | workflow-findings |
| `mcp.my_runs` | service | engineer, operator | operateRuns | none | read | service-error |
| `mcp.working_dossier_job` | kernel | engineer | compose | none | read | service-error |
| `mcp.working_dossier_sources` | service | engineer | compose | none | no-automatic-retry | service-error |
| `mcp.save_working_dossier` | kernel | engineer | compose | none | no-automatic-retry | service-error |
| `mcp.edit_skill_files` | service | engineer | compose | person-instruction | no-automatic-retry | service-error |
| `mcp.evaluation_status` | kernel | engineer | compose | none | read | service-error |
| `mcp.list_jobs` | service | engineer | compose | none | read | service-error |
| `mcp.claim_job` | kernel | engineer | compose | none | lease-revision | service-error |
| `mcp.job_assessment` | kernel | engineer | compose | none | read | service-error |
| `mcp.respond_to_finding` | kernel | engineer | compose | none | request-id | service-error |
| `mcp.submit_job` | kernel | engineer | compose | none | lease-revision | service-error |
| `mcp.finish_job` | kernel | engineer | compose | none | lease-revision | service-error |
| `mcp.release_job` | kernel | engineer | compose | none | lease-revision | service-error |
| `mcp.questionnaire` | service | engineer | compose | none | read | service-error |
| `mcp.ledger` | service | engineer | compose | none | read | service-error |
| `mcp.readiness` | kernel | engineer | compose | none | read | service-error |
| `mcp.answer_context` | service | engineer, expert | answer | none | read | service-error |
| `mcp.whoami` | service | engineer, expert, operator | authenticated | none | read | service-error |
| `mcp.inbox` | service | engineer, expert, operator | authenticated | none | read | service-error |
| `mcp.my_questions` | service | engineer, expert | authenticated | none | read | service-error |
| `mcp.save_answer` | service | engineer, expert | answer | person-instruction | revision-action | service-error |
| `mcp.upload_attachment` | service | engineer, expert | answer | none | no-automatic-retry | service-error |
| `mcp.submit_answer` | service | engineer, expert | answer | person-instruction | revision-action | service-error |
| `mcp.comment` | service | expert | comment | none | no-automatic-retry | service-error |
| `mcp.raise_concern` | service | expert | raiseConcern | none | no-automatic-retry | service-error |
| `mcp.upload_skill_version` | service | expert | uploadSkillVersion | explicit | no-automatic-retry | service-error |
| `mcp.open_dashboard` | service | engineer, expert, operator | authenticated | none | read | service-error |
| `mcp.skill_effect_reviews` | service | engineer | compose | none | read | service-error |
| `mcp.edit_skill_effect_review` | service | engineer | compose | preview-digest | no-automatic-retry | service-error |
| `mcp.handoff_skill_effect_reviews` | service | engineer | compose | none | no-automatic-retry | service-error |
| `mcp.list_published_workflows` | service | operator | installPublished | none | read | service-error |
| `mcp.install_workflow` | installer | operator | installPublished | preview-digest | preview-once | host-error |
| `mcp.uninstall_workflow` | installer | operator | installPublished | preview-digest | preview-once | host-error |
