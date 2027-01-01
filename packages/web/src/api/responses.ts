import type { serviceResponses } from "@realityjunky/badger/operations";
type RecordFor<Key extends keyof typeof serviceResponses> =
  (typeof serviceResponses)[Key]["_output"];
export interface DashboardResponses {
  "DELETE /bindings/:id": RecordFor<"DELETE /bindings/:id">;
  "DELETE /groups/:id": RecordFor<"DELETE /groups/:id">;
  "DELETE /groups/:id/notifications/channel": RecordFor<"DELETE /groups/:id/notifications/channel">;
  "DELETE /me/robot-routes/:id": RecordFor<"DELETE /me/robot-routes/:id">;
  "DELETE /me/robots/:id": RecordFor<"DELETE /me/robots/:id">;
  "DELETE /me/tokens/:id": RecordFor<"DELETE /me/tokens/:id">;
  "DELETE /skills/:skillId/versions/:versionHash": RecordFor<"DELETE /skills/:skillId/versions/:versionHash">;
  "DELETE /workflows/:id/notifications/channel": RecordFor<"DELETE /workflows/:id/notifications/channel">;
  "DELETE /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId": RecordFor<"DELETE /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId">;
  "DELETE /workflows/:workflowId/versions/:versionId/pins/:id": RecordFor<"DELETE /workflows/:workflowId/versions/:versionId/pins/:id">;
  "DELETE /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id": RecordFor<"DELETE /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id">;
  "DELETE /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id": RecordFor<"DELETE /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id">;
  "DELETE /workflows/:workflowId/versions/:versionId/source-study/facts/:id": RecordFor<"DELETE /workflows/:workflowId/versions/:versionId/source-study/facts/:id">;
  "DELETE /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id": RecordFor<"DELETE /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id">;
  "GET /admin/integrations": RecordFor<"GET /admin/integrations">;
  "GET /admin/prompt-templates": RecordFor<"GET /admin/prompt-templates">;
  "GET /admin/prompt-templates/:id": RecordFor<"GET /admin/prompt-templates/:id">;
  "GET /admin/prompt-templates/:id/history": RecordFor<"GET /admin/prompt-templates/:id/history">;
  "GET /admin/robots": RecordFor<"GET /admin/robots">;
  "GET /audit-events": RecordFor<"GET /audit-events">;
  "GET /groups": RecordFor<"GET /groups">;
  "GET /groups/:id/notifications/channel": RecordFor<"GET /groups/:id/notifications/channel">;
  "GET /groups/:id/notifications/deliveries": RecordFor<"GET /groups/:id/notifications/deliveries">;
  "GET /invitations": RecordFor<"GET /invitations">;
  "GET /me": RecordFor<"GET /me">;
  "GET /me/events": RecordFor<"GET /me/events">;
  "GET /me/inbox": RecordFor<"GET /me/inbox">;
  "GET /me/mcp": RecordFor<"GET /me/mcp">;
  "GET /me/notifications": RecordFor<"GET /me/notifications">;
  "GET /me/preferences": RecordFor<"GET /me/preferences">;
  "GET /me/questions": RecordFor<"GET /me/questions">;
  "GET /me/robot-deliveries": RecordFor<"GET /me/robot-deliveries">;
  "GET /me/robot-routes": RecordFor<"GET /me/robot-routes">;
  "GET /me/robots": RecordFor<"GET /me/robots">;
  "GET /me/runs": RecordFor<"GET /me/runs">;
  "GET /me/tokens": RecordFor<"GET /me/tokens">;
  "GET /me/tokens/workflow-roles": RecordFor<"GET /me/tokens/workflow-roles">;
  "GET /members": RecordFor<"GET /members">;
  "GET /publications": RecordFor<"GET /publications">;
  "GET /questionnaire": RecordFor<"GET /questionnaire">;
  "GET /questionnaire/concerns/:concernId": RecordFor<"GET /questionnaire/concerns/:concernId">;
  "GET /questionnaire/questions/:questionId": RecordFor<"GET /questionnaire/questions/:questionId">;
  "GET /runs/:runId": RecordFor<"GET /runs/:runId">;
  "GET /runs/:runId/access": RecordFor<"GET /runs/:runId/access">;
  "GET /runs/:runId/flow": RecordFor<"GET /runs/:runId/flow">;
  "GET /runs/:runId/gate-answer": RecordFor<"GET /runs/:runId/gate-answer">;
  "GET /runs/:runId/gates": RecordFor<"GET /runs/:runId/gates">;
  "GET /search": RecordFor<"GET /search">;
  "GET /skill-effect-handoffs/:hash": RecordFor<"GET /skill-effect-handoffs/:hash">;
  "GET /skills": RecordFor<"GET /skills">;
  "GET /skills/:skillId": RecordFor<"GET /skills/:skillId">;
  "GET /skills/:skillId/backlog": RecordFor<"GET /skills/:skillId/backlog">;
  "GET /skills/:skillId/diff": RecordFor<"GET /skills/:skillId/diff">;
  "GET /skills/:skillId/repositories": RecordFor<"GET /skills/:skillId/repositories">;
  "GET /skills/:skillId/versions": RecordFor<"GET /skills/:skillId/versions">;
  "GET /skills/:skillId/versions/:versionHash": RecordFor<"GET /skills/:skillId/versions/:versionHash">;
  "GET /skills/:skillId/versions/:versionHash/download": RecordFor<"GET /skills/:skillId/versions/:versionHash/download">;
  "GET /skills/:skillId/versions/:versionHash/effects": RecordFor<"GET /skills/:skillId/versions/:versionHash/effects">;
  "GET /skills/:skillId/versions/:versionHash/effects/evidence": RecordFor<"GET /skills/:skillId/versions/:versionHash/effects/evidence">;
  "GET /skills/:skillId/versions/:versionHash/files": RecordFor<"GET /skills/:skillId/versions/:versionHash/files">;
  "GET /skills/:skillId/versions/:versionHash/questionnaire": RecordFor<"GET /skills/:skillId/versions/:versionHash/questionnaire">;
  "GET /skills/:skillId/versions/:versionHash/questionnaire/attachments/:attachmentId": RecordFor<"GET /skills/:skillId/versions/:versionHash/questionnaire/attachments/:attachmentId">;
  "GET /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish-preview": RecordFor<"GET /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish-preview">;
  "GET /skills/:skillId/versions/:versionHash/removal": RecordFor<"GET /skills/:skillId/versions/:versionHash/removal">;
  "GET /workflows": RecordFor<"GET /workflows">;
  "GET /workflows/:id/notifications/channel": RecordFor<"GET /workflows/:id/notifications/channel">;
  "GET /workflows/:id/notifications/deliveries": RecordFor<"GET /workflows/:id/notifications/deliveries">;
  "GET /workflows/:id/notifications/waiting": RecordFor<"GET /workflows/:id/notifications/waiting">;
  "GET /workflows/:workflowId": RecordFor<"GET /workflows/:workflowId">;
  "GET /workflows/:workflowId/publications": RecordFor<"GET /workflows/:workflowId/publications">;
  "GET /workflows/:workflowId/publications/:publicationId/package": RecordFor<"GET /workflows/:workflowId/publications/:publicationId/package">;
  "GET /workflows/:workflowId/publications/:publicationId/trials": RecordFor<"GET /workflows/:workflowId/publications/:publicationId/trials">;
  "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/report": RecordFor<"GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/report">;
  "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/transcript": RecordFor<"GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/transcript">;
  "GET /workflows/:workflowId/runs": RecordFor<"GET /workflows/:workflowId/runs">;
  "GET /workflows/:workflowId/runs/access": RecordFor<"GET /workflows/:workflowId/runs/access">;
  "GET /workflows/:workflowId/versions": RecordFor<"GET /workflows/:workflowId/versions">;
  "GET /workflows/:workflowId/versions/:versionId": RecordFor<"GET /workflows/:workflowId/versions/:versionId">;
  "GET /workflows/:workflowId/versions/:versionId/dossier": RecordFor<"GET /workflows/:workflowId/versions/:versionId/dossier">;
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs": RecordFor<"GET /workflows/:workflowId/versions/:versionId/drafting-jobs">;
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId": RecordFor<"GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId">;
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/assessment": RecordFor<"GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/assessment">;
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/prompt": RecordFor<"GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/prompt">;
  "GET /workflows/:workflowId/versions/:versionId/evaluations": RecordFor<"GET /workflows/:workflowId/versions/:versionId/evaluations">;
  "GET /workflows/:workflowId/versions/:versionId/gates/dossier": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/dossier">;
  "GET /workflows/:workflowId/versions/:versionId/gates/generation": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/generation">;
  "GET /workflows/:workflowId/versions/:versionId/gates/plan": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/plan">;
  "GET /workflows/:workflowId/versions/:versionId/gates/proposal": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/proposal">;
  "GET /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId">;
  "GET /workflows/:workflowId/versions/:versionId/gates/sources": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/sources">;
  "GET /workflows/:workflowId/versions/:versionId/gates/workflow-build": RecordFor<"GET /workflows/:workflowId/versions/:versionId/gates/workflow-build">;
  "GET /workflows/:workflowId/versions/:versionId/jobs": RecordFor<"GET /workflows/:workflowId/versions/:versionId/jobs">;
  "GET /workflows/:workflowId/versions/:versionId/package": RecordFor<"GET /workflows/:workflowId/versions/:versionId/package">;
  "GET /workflows/:workflowId/versions/:versionId/package/authoring": RecordFor<"GET /workflows/:workflowId/versions/:versionId/package/authoring">;
  "GET /workflows/:workflowId/versions/:versionId/package/file": RecordFor<"GET /workflows/:workflowId/versions/:versionId/package/file">;
  "GET /workflows/:workflowId/versions/:versionId/package/findings": RecordFor<"GET /workflows/:workflowId/versions/:versionId/package/findings">;
  "GET /workflows/:workflowId/versions/:versionId/pins": RecordFor<"GET /workflows/:workflowId/versions/:versionId/pins">;
  "GET /workflows/:workflowId/versions/:versionId/plan": RecordFor<"GET /workflows/:workflowId/versions/:versionId/plan">;
  "GET /workflows/:workflowId/versions/:versionId/proposal": RecordFor<"GET /workflows/:workflowId/versions/:versionId/proposal">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/attachments/:attachmentId": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/attachments/:attachmentId">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/ledger": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/ledger">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/prompt": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/prompt">;
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish-preview": RecordFor<"GET /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish-preview">;
  "GET /workflows/:workflowId/versions/:versionId/review": RecordFor<"GET /workflows/:workflowId/versions/:versionId/review">;
  "GET /workflows/:workflowId/versions/:versionId/skill-effect-reviews": RecordFor<"GET /workflows/:workflowId/versions/:versionId/skill-effect-reviews">;
  "GET /workflows/:workflowId/versions/:versionId/source-check": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-check">;
  "GET /workflows/:workflowId/versions/:versionId/source-study": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study">;
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study/facts">;
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id">;
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id/evidence/:index": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id/evidence/:index">;
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study/interfaces">;
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id">;
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id/evidence/:index": RecordFor<"GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id/evidence/:index">;
  "GET /workflows/:workflowId/versions/:versionId/stage-prompts/:stage": RecordFor<"GET /workflows/:workflowId/versions/:versionId/stage-prompts/:stage">;
  "GET /workflows/:workflowId/versions/:versionId/working-dossier": RecordFor<"GET /workflows/:workflowId/versions/:versionId/working-dossier">;
  "GET /workflows/:workflowId/versions/:versionId/working-dossier/evidence": RecordFor<"GET /workflows/:workflowId/versions/:versionId/working-dossier/evidence">;
  "GET /workflows/:workflowId/versions/:versionId/working-dossier/job": RecordFor<"GET /workflows/:workflowId/versions/:versionId/working-dossier/job">;
  "PATCH /bindings/:id": RecordFor<"PATCH /bindings/:id">;
  "PATCH /groups/:id": RecordFor<"PATCH /groups/:id">;
  "PATCH /me/inbox/:itemId": RecordFor<"PATCH /me/inbox/:itemId">;
  "PATCH /skills/:skillId/versions/:versionHash/label": RecordFor<"PATCH /skills/:skillId/versions/:versionHash/label">;
  "PATCH /skills/:skillId/versions/:versionHash/questionnaire/comments/:commentId": RecordFor<"PATCH /skills/:skillId/versions/:versionHash/questionnaire/comments/:commentId">;
  "PATCH /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId": RecordFor<"PATCH /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId">;
  "PATCH /workflows/:workflowId": RecordFor<"PATCH /workflows/:workflowId">;
  "PATCH /workflows/:workflowId/versions/:versionId": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId">;
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id">;
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/comments/:commentId": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/questionnaire/comments/:commentId">;
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id">;
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId">;
  "PATCH /workflows/:workflowId/versions/:versionId/source-study/facts/:id": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/source-study/facts/:id">;
  "PATCH /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id">;
  "PATCH /workflows/:workflowId/versions/:versionId/working-dossier": RecordFor<"PATCH /workflows/:workflowId/versions/:versionId/working-dossier">;
  "POST /admin/prompt-templates/:id/preview": RecordFor<"POST /admin/prompt-templates/:id/preview">;
  "POST /bindings": RecordFor<"POST /bindings">;
  "POST /bindings/:id/invitation-email": RecordFor<"POST /bindings/:id/invitation-email">;
  "POST /groups": RecordFor<"POST /groups">;
  "POST /me/robot-routes": RecordFor<"POST /me/robot-routes">;
  "POST /me/robots": RecordFor<"POST /me/robots">;
  "POST /me/robots/:id/test": RecordFor<"POST /me/robots/:id/test">;
  "POST /me/tokens": RecordFor<"POST /me/tokens">;
  "POST /runs/:runId": RecordFor<"POST /runs/:runId">;
  "POST /runs/:runId/events": RecordFor<"POST /runs/:runId/events">;
  "POST /runs/:runId/gates/:gateId/answer": RecordFor<"POST /runs/:runId/gates/:gateId/answer">;
  "POST /runs/:runId/gates/:gateId/preview": RecordFor<"POST /runs/:runId/gates/:gateId/preview">;
  "POST /runs/:runId/recovery": RecordFor<"POST /runs/:runId/recovery">;
  "POST /skill-effect-handoffs/:hash/confirm": RecordFor<"POST /skill-effect-handoffs/:hash/confirm">;
  "POST /skill-effect-handoffs/:hash/refresh": RecordFor<"POST /skill-effect-handoffs/:hash/refresh">;
  "POST /skills": RecordFor<"POST /skills">;
  "POST /skills/:skillId/git-preview": RecordFor<"POST /skills/:skillId/git-preview">;
  "POST /skills/:skillId/repositories": RecordFor<"POST /skills/:skillId/repositories">;
  "POST /skills/:skillId/upload-preview": RecordFor<"POST /skills/:skillId/upload-preview">;
  "POST /skills/:skillId/versions": RecordFor<"POST /skills/:skillId/versions">;
  "POST /skills/:skillId/versions/:versionHash/effects": RecordFor<"POST /skills/:skillId/versions/:versionHash/effects">;
  "POST /skills/:skillId/versions/:versionHash/effects/clarify": RecordFor<"POST /skills/:skillId/versions/:versionHash/effects/clarify">;
  "POST /skills/:skillId/versions/:versionHash/effects/confirm": RecordFor<"POST /skills/:skillId/versions/:versionHash/effects/confirm">;
  "POST /skills/:skillId/versions/:versionHash/effects/preview": RecordFor<"POST /skills/:skillId/versions/:versionHash/effects/preview">;
  "POST /skills/:skillId/versions/:versionHash/effects/route": RecordFor<"POST /skills/:skillId/versions/:versionHash/effects/route">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledge": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledge">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledgement-preview": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledgement-preview">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/attachments": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/attachments">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/comments": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/comments">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor-preview": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor-preview">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolution-preview": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolution-preview">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolve": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolve">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/submit": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/submit">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/rounds">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/questions": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/questions">;
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/submit": RecordFor<"POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/submit">;
  "POST /workflows": RecordFor<"POST /workflows">;
  "POST /workflows/:id/notifications/remind": RecordFor<"POST /workflows/:id/notifications/remind">;
  "POST /workflows/:workflowId/publications/:publicationId/trials": RecordFor<"POST /workflows/:workflowId/publications/:publicationId/trials">;
  "POST /workflows/:workflowId/publications/:publicationId/trials/:trialId/accept": RecordFor<"POST /workflows/:workflowId/publications/:publicationId/trials/:trialId/accept">;
  "POST /workflows/:workflowId/versions": RecordFor<"POST /workflows/:workflowId/versions">;
  "POST /workflows/:workflowId/versions/:versionId/dossier/compose": RecordFor<"POST /workflows/:workflowId/versions/:versionId/dossier/compose">;
  "POST /workflows/:workflowId/versions/:versionId/dossier/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/dossier/preview">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept-preview">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/claim": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/claim">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/finish": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/finish">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reconcile-plan": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reconcile-plan">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject-preview">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/release": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/release">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/renew": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/renew">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/request-plan-repair": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/request-plan-repair">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/respond": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/respond">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/return-plan": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/return-plan">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review-claim": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review-claim">;
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/submit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/submit">;
  "POST /workflows/:workflowId/versions/:versionId/evaluations": RecordFor<"POST /workflows/:workflowId/versions/:versionId/evaluations">;
  "POST /workflows/:workflowId/versions/:versionId/gates/dossier/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/dossier/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/dossier/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/dossier/preview">;
  "POST /workflows/:workflowId/versions/:versionId/gates/generation/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/generation/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/generation/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/generation/preview">;
  "POST /workflows/:workflowId/versions/:versionId/gates/plan/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/plan/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/plan/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/plan/preview">;
  "POST /workflows/:workflowId/versions/:versionId/gates/proposal/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/proposal/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/proposal/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/proposal/preview">;
  "POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/preview">;
  "POST /workflows/:workflowId/versions/:versionId/gates/sources/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/sources/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/sources/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/sources/preview">;
  "POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/commit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/commit">;
  "POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/preview">;
  "POST /workflows/:workflowId/versions/:versionId/package/assemble": RecordFor<"POST /workflows/:workflowId/versions/:versionId/package/assemble">;
  "POST /workflows/:workflowId/versions/:versionId/package/assemble-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/package/assemble-preview">;
  "POST /workflows/:workflowId/versions/:versionId/package/authoring-jobs": RecordFor<"POST /workflows/:workflowId/versions/:versionId/package/authoring-jobs">;
  "POST /workflows/:workflowId/versions/:versionId/package/findings": RecordFor<"POST /workflows/:workflowId/versions/:versionId/package/findings">;
  "POST /workflows/:workflowId/versions/:versionId/package/generate": RecordFor<"POST /workflows/:workflowId/versions/:versionId/package/generate">;
  "POST /workflows/:workflowId/versions/:versionId/pins": RecordFor<"POST /workflows/:workflowId/versions/:versionId/pins">;
  "POST /workflows/:workflowId/versions/:versionId/plan/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/plan/preview">;
  "POST /workflows/:workflowId/versions/:versionId/plan/save": RecordFor<"POST /workflows/:workflowId/versions/:versionId/plan/save">;
  "POST /workflows/:workflowId/versions/:versionId/proposal/initialize": RecordFor<"POST /workflows/:workflowId/versions/:versionId/proposal/initialize">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/assumptions": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/assumptions">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve-preview">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledge": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledge">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledgement-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledgement-preview">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/inferences": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/inferences">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/attachments": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/attachments">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/comments": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/comments">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolution-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolution-preview">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolve": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolve">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/submit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/submit">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/questions": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/questions">;
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/submit": RecordFor<"POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/submit">;
  "POST /workflows/:workflowId/versions/:versionId/review/approve": RecordFor<"POST /workflows/:workflowId/versions/:versionId/review/approve">;
  "POST /workflows/:workflowId/versions/:versionId/review/approve-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/review/approve-preview">;
  "POST /workflows/:workflowId/versions/:versionId/review/publish": RecordFor<"POST /workflows/:workflowId/versions/:versionId/review/publish">;
  "POST /workflows/:workflowId/versions/:versionId/review/publish-preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/review/publish-preview">;
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/handoff": RecordFor<"POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/handoff">;
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/preview": RecordFor<"POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/preview">;
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/save": RecordFor<"POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/save">;
  "POST /workflows/:workflowId/versions/:versionId/source-study/facts": RecordFor<"POST /workflows/:workflowId/versions/:versionId/source-study/facts">;
  "POST /workflows/:workflowId/versions/:versionId/source-study/interfaces": RecordFor<"POST /workflows/:workflowId/versions/:versionId/source-study/interfaces">;
  "POST /workflows/:workflowId/versions/:versionId/working-dossier/files": RecordFor<"POST /workflows/:workflowId/versions/:versionId/working-dossier/files">;
  "PUT /admin/prompt-templates/:id": RecordFor<"PUT /admin/prompt-templates/:id">;
  "PUT /admin/robots/:id": RecordFor<"PUT /admin/robots/:id">;
  "PUT /groups/:id/notifications/channel": RecordFor<"PUT /groups/:id/notifications/channel">;
  "PUT /me/notifications": RecordFor<"PUT /me/notifications">;
  "PUT /me/preferences": RecordFor<"PUT /me/preferences">;
  "PUT /me/robot-routes/:id": RecordFor<"PUT /me/robot-routes/:id">;
  "PUT /me/robots/:id": RecordFor<"PUT /me/robots/:id">;
  "PUT /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/answer": RecordFor<"PUT /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/answer">;
  "PUT /workflows/:id/notifications/channel": RecordFor<"PUT /workflows/:id/notifications/channel">;
  "PUT /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/answer": RecordFor<"PUT /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/answer">;
  "PUT /workflows/:workflowId/versions/:versionId/questionnaire/settings": RecordFor<"PUT /workflows/:workflowId/versions/:versionId/questionnaire/settings">;
}
export const dashboardResponseKeys = [
  "DELETE /bindings/:id",
  "DELETE /groups/:id",
  "DELETE /groups/:id/notifications/channel",
  "DELETE /me/robot-routes/:id",
  "DELETE /me/robots/:id",
  "DELETE /me/tokens/:id",
  "DELETE /skills/:skillId/versions/:versionHash",
  "DELETE /workflows/:id/notifications/channel",
  "DELETE /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId",
  "DELETE /workflows/:workflowId/versions/:versionId/pins/:id",
  "DELETE /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id",
  "DELETE /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id",
  "DELETE /workflows/:workflowId/versions/:versionId/source-study/facts/:id",
  "DELETE /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id",
  "GET /admin/integrations",
  "GET /admin/prompt-templates",
  "GET /admin/prompt-templates/:id",
  "GET /admin/prompt-templates/:id/history",
  "GET /admin/robots",
  "GET /audit-events",
  "GET /groups",
  "GET /groups/:id/notifications/channel",
  "GET /groups/:id/notifications/deliveries",
  "GET /invitations",
  "GET /me",
  "GET /me/events",
  "GET /me/inbox",
  "GET /me/mcp",
  "GET /me/notifications",
  "GET /me/preferences",
  "GET /me/questions",
  "GET /me/robot-deliveries",
  "GET /me/robot-routes",
  "GET /me/robots",
  "GET /me/runs",
  "GET /me/tokens",
  "GET /me/tokens/workflow-roles",
  "GET /members",
  "GET /publications",
  "GET /questionnaire",
  "GET /questionnaire/concerns/:concernId",
  "GET /questionnaire/questions/:questionId",
  "GET /runs/:runId",
  "GET /runs/:runId/access",
  "GET /runs/:runId/flow",
  "GET /runs/:runId/gate-answer",
  "GET /runs/:runId/gates",
  "GET /search",
  "GET /skill-effect-handoffs/:hash",
  "GET /skills",
  "GET /skills/:skillId",
  "GET /skills/:skillId/backlog",
  "GET /skills/:skillId/diff",
  "GET /skills/:skillId/repositories",
  "GET /skills/:skillId/versions",
  "GET /skills/:skillId/versions/:versionHash",
  "GET /skills/:skillId/versions/:versionHash/download",
  "GET /skills/:skillId/versions/:versionHash/effects",
  "GET /skills/:skillId/versions/:versionHash/effects/evidence",
  "GET /skills/:skillId/versions/:versionHash/files",
  "GET /skills/:skillId/versions/:versionHash/questionnaire",
  "GET /skills/:skillId/versions/:versionHash/questionnaire/attachments/:attachmentId",
  "GET /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish-preview",
  "GET /skills/:skillId/versions/:versionHash/removal",
  "GET /workflows",
  "GET /workflows/:id/notifications/channel",
  "GET /workflows/:id/notifications/deliveries",
  "GET /workflows/:id/notifications/waiting",
  "GET /workflows/:workflowId",
  "GET /workflows/:workflowId/publications",
  "GET /workflows/:workflowId/publications/:publicationId/package",
  "GET /workflows/:workflowId/publications/:publicationId/trials",
  "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/report",
  "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/transcript",
  "GET /workflows/:workflowId/runs",
  "GET /workflows/:workflowId/runs/access",
  "GET /workflows/:workflowId/versions",
  "GET /workflows/:workflowId/versions/:versionId",
  "GET /workflows/:workflowId/versions/:versionId/dossier",
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs",
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId",
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/assessment",
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/prompt",
  "GET /workflows/:workflowId/versions/:versionId/evaluations",
  "GET /workflows/:workflowId/versions/:versionId/gates/dossier",
  "GET /workflows/:workflowId/versions/:versionId/gates/generation",
  "GET /workflows/:workflowId/versions/:versionId/gates/plan",
  "GET /workflows/:workflowId/versions/:versionId/gates/proposal",
  "GET /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId",
  "GET /workflows/:workflowId/versions/:versionId/gates/sources",
  "GET /workflows/:workflowId/versions/:versionId/gates/workflow-build",
  "GET /workflows/:workflowId/versions/:versionId/jobs",
  "GET /workflows/:workflowId/versions/:versionId/package",
  "GET /workflows/:workflowId/versions/:versionId/package/authoring",
  "GET /workflows/:workflowId/versions/:versionId/package/file",
  "GET /workflows/:workflowId/versions/:versionId/package/findings",
  "GET /workflows/:workflowId/versions/:versionId/pins",
  "GET /workflows/:workflowId/versions/:versionId/plan",
  "GET /workflows/:workflowId/versions/:versionId/proposal",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/attachments/:attachmentId",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/ledger",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/prompt",
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish-preview",
  "GET /workflows/:workflowId/versions/:versionId/review",
  "GET /workflows/:workflowId/versions/:versionId/skill-effect-reviews",
  "GET /workflows/:workflowId/versions/:versionId/source-check",
  "GET /workflows/:workflowId/versions/:versionId/source-study",
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts",
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id",
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id/evidence/:index",
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces",
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id",
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id/evidence/:index",
  "GET /workflows/:workflowId/versions/:versionId/stage-prompts/:stage",
  "GET /workflows/:workflowId/versions/:versionId/working-dossier",
  "GET /workflows/:workflowId/versions/:versionId/working-dossier/evidence",
  "GET /workflows/:workflowId/versions/:versionId/working-dossier/job",
  "PATCH /bindings/:id",
  "PATCH /groups/:id",
  "PATCH /me/inbox/:itemId",
  "PATCH /skills/:skillId/versions/:versionHash/label",
  "PATCH /skills/:skillId/versions/:versionHash/questionnaire/comments/:commentId",
  "PATCH /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId",
  "PATCH /workflows/:workflowId",
  "PATCH /workflows/:workflowId/versions/:versionId",
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id",
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/comments/:commentId",
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id",
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId",
  "PATCH /workflows/:workflowId/versions/:versionId/source-study/facts/:id",
  "PATCH /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id",
  "PATCH /workflows/:workflowId/versions/:versionId/working-dossier",
  "POST /admin/prompt-templates/:id/preview",
  "POST /bindings",
  "POST /bindings/:id/invitation-email",
  "POST /groups",
  "POST /me/robot-routes",
  "POST /me/robots",
  "POST /me/robots/:id/test",
  "POST /me/tokens",
  "POST /runs/:runId",
  "POST /runs/:runId/events",
  "POST /runs/:runId/gates/:gateId/answer",
  "POST /runs/:runId/gates/:gateId/preview",
  "POST /runs/:runId/recovery",
  "POST /skill-effect-handoffs/:hash/confirm",
  "POST /skill-effect-handoffs/:hash/refresh",
  "POST /skills",
  "POST /skills/:skillId/git-preview",
  "POST /skills/:skillId/repositories",
  "POST /skills/:skillId/upload-preview",
  "POST /skills/:skillId/versions",
  "POST /skills/:skillId/versions/:versionHash/effects",
  "POST /skills/:skillId/versions/:versionHash/effects/clarify",
  "POST /skills/:skillId/versions/:versionHash/effects/confirm",
  "POST /skills/:skillId/versions/:versionHash/effects/preview",
  "POST /skills/:skillId/versions/:versionHash/effects/route",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledge",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledgement-preview",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/attachments",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/comments",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor-preview",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolution-preview",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolve",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/submit",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/questions",
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/submit",
  "POST /workflows",
  "POST /workflows/:id/notifications/remind",
  "POST /workflows/:workflowId/publications/:publicationId/trials",
  "POST /workflows/:workflowId/publications/:publicationId/trials/:trialId/accept",
  "POST /workflows/:workflowId/versions",
  "POST /workflows/:workflowId/versions/:versionId/dossier/compose",
  "POST /workflows/:workflowId/versions/:versionId/dossier/preview",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept-preview",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/claim",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/finish",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reconcile-plan",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject-preview",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/release",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/renew",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/request-plan-repair",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/respond",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/return-plan",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review-claim",
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/submit",
  "POST /workflows/:workflowId/versions/:versionId/evaluations",
  "POST /workflows/:workflowId/versions/:versionId/gates/dossier/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/dossier/preview",
  "POST /workflows/:workflowId/versions/:versionId/gates/generation/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/generation/preview",
  "POST /workflows/:workflowId/versions/:versionId/gates/plan/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/plan/preview",
  "POST /workflows/:workflowId/versions/:versionId/gates/proposal/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/proposal/preview",
  "POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/preview",
  "POST /workflows/:workflowId/versions/:versionId/gates/sources/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/sources/preview",
  "POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/commit",
  "POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/preview",
  "POST /workflows/:workflowId/versions/:versionId/package/assemble",
  "POST /workflows/:workflowId/versions/:versionId/package/assemble-preview",
  "POST /workflows/:workflowId/versions/:versionId/package/authoring-jobs",
  "POST /workflows/:workflowId/versions/:versionId/package/findings",
  "POST /workflows/:workflowId/versions/:versionId/package/generate",
  "POST /workflows/:workflowId/versions/:versionId/pins",
  "POST /workflows/:workflowId/versions/:versionId/plan/preview",
  "POST /workflows/:workflowId/versions/:versionId/plan/save",
  "POST /workflows/:workflowId/versions/:versionId/proposal/initialize",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/assumptions",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve-preview",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledge",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledgement-preview",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/inferences",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/attachments",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/comments",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolution-preview",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolve",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/submit",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/questions",
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/submit",
  "POST /workflows/:workflowId/versions/:versionId/review/approve",
  "POST /workflows/:workflowId/versions/:versionId/review/approve-preview",
  "POST /workflows/:workflowId/versions/:versionId/review/publish",
  "POST /workflows/:workflowId/versions/:versionId/review/publish-preview",
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/handoff",
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/preview",
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/save",
  "POST /workflows/:workflowId/versions/:versionId/source-study/facts",
  "POST /workflows/:workflowId/versions/:versionId/source-study/interfaces",
  "POST /workflows/:workflowId/versions/:versionId/working-dossier/files",
  "PUT /admin/prompt-templates/:id",
  "PUT /admin/robots/:id",
  "PUT /groups/:id/notifications/channel",
  "PUT /me/notifications",
  "PUT /me/preferences",
  "PUT /me/robot-routes/:id",
  "PUT /me/robots/:id",
  "PUT /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/answer",
  "PUT /workflows/:id/notifications/channel",
  "PUT /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/answer",
  "PUT /workflows/:workflowId/versions/:versionId/questionnaire/settings",
] as const;
export const endpoints = {
  runs: {
    mine: "GET /me/runs",
    workflow: "GET /workflows/:workflowId/runs",
    access: "GET /workflows/:workflowId/runs/access",
    detail: "GET /runs/:runId",
    binding: "GET /runs/:runId/access",
    flow: "GET /runs/:runId/flow",
    gates: "GET /runs/:runId/gates",
    delivery: "GET /runs/:runId/gate-answer",
    register: "POST /runs/:runId",
    events: "POST /runs/:runId/events",
    recovery: "POST /runs/:runId/recovery",
    preview: "POST /runs/:runId/gates/:gateId/preview",
    answer: "POST /runs/:runId/gates/:gateId/answer",
  },
  workflows: {
    jobs: "GET /workflows/:workflowId/versions/:versionId/drafting-jobs",
    questionnaire:
      "GET /workflows/:workflowId/versions/:versionId/questionnaire",
    effects:
      "GET /workflows/:workflowId/versions/:versionId/skill-effect-reviews",
    review: "GET /workflows/:workflowId/versions/:versionId/review",
    publications: "GET /workflows/:workflowId/publications",
    published: "GET /workflows/:workflowId/publications/:publicationId/package",
    trials: "GET /workflows/:workflowId/publications/:publicationId/trials",
    trialReport:
      "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/report",
    trialTranscript:
      "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/transcript",
    submitTrial:
      "POST /workflows/:workflowId/publications/:publicationId/trials",
    acceptTrial:
      "POST /workflows/:workflowId/publications/:publicationId/trials/:trialId/accept",
    evaluations: "GET /workflows/:workflowId/versions/:versionId/evaluations",
    evaluate: "POST /workflows/:workflowId/versions/:versionId/evaluations",
    dossier: "GET /workflows/:workflowId/versions/:versionId/working-dossier",
    editDossier:
      "PATCH /workflows/:workflowId/versions/:versionId/working-dossier",
  },
  release: {
    "approve-preview":
      "POST /workflows/:workflowId/versions/:versionId/review/approve-preview",
    approve: "POST /workflows/:workflowId/versions/:versionId/review/approve",
    "publish-preview":
      "POST /workflows/:workflowId/versions/:versionId/review/publish-preview",
    publish: "POST /workflows/:workflowId/versions/:versionId/review/publish",
  },
} as const;
