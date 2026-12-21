import { recordAudit, type AuditInput } from "./audit.js";
import type { Database, Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";
import {
  closeGateInbox,
  notifyWorkflowRoles,
  type InboxKind,
} from "./inbox.js";
import type { WorkflowRole } from "./workflow-access.js";

type Recipient = { personId: string } | { bindingId: string };
type DirectNotice =
  | { kind: "gate-ready"; reviewer: Recipient }
  | { kind: "evaluation-finished"; personId: string }
  | { kind: "job-submitted"; personId: string; gate: string };

export function records(tx: Queryable, deps: ServiceDependencies) {
  if ("transaction" in tx)
    throw new Error("Record writes require a transaction");
  return {
    query: tx.query.bind(tx),
    exec: tx.exec.bind(tx),
    audit: (event: AuditInput) => recordAudit(tx, deps, event),
    close: (versionId: string, gate: string, kind?: InboxKind) =>
      closeGateInbox(tx, versionId, gate, deps.clock.now(), kind),
    notifyRoles: (
      versionId: string,
      gate: string,
      kind: InboxKind,
      eventId: string,
      roles: readonly WorkflowRole[],
    ) => notifyWorkflowRoles(tx, deps, versionId, gate, kind, eventId, roles),
    async notify(versionId: string, eventId: string, event: DirectNotice) {
      const recipient = event.kind === "gate-ready" ? event.reviewer : event;
      const gate =
        event.kind === "gate-ready"
          ? `run:${eventId}`
          : event.kind === "evaluation-finished"
            ? "evaluation"
            : event.gate;
      const conflict =
        event.kind === "job-submitted"
          ? `on conflict (person_id,workflow_version_id,gate,kind,event_id) do update
         set state='unread',revision=inbox_items.revision+1,updated_at=excluded.updated_at
         where inbox_items.state='done'`
          : "on conflict do nothing";
      await tx.query(
        `insert into inbox_items(id,person_id,binding_id,workflow_version_id,gate,kind,event_id,
        drafting_job_id,evaluation_report_id,run_gate_id,created_at,updated_at)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) ${conflict}`,
        [
          deps.ids.next(),
          "personId" in recipient ? recipient.personId : null,
          "bindingId" in recipient ? recipient.bindingId : null,
          versionId,
          gate,
          event.kind,
          eventId,
          event.kind === "job-submitted" ? eventId : null,
          event.kind === "evaluation-finished" ? eventId : null,
          event.kind === "gate-ready" ? eventId : null,
          deps.clock.now(),
        ],
      );
    },
  };
}

export type RecordTransaction = ReturnType<typeof records>;

export function recordTransaction<Result>(
  database: Database,
  deps: ServiceDependencies,
  work: (tx: RecordTransaction) => Promise<Result>,
) {
  return database.transaction((tx) => work(records(tx, deps)));
}
