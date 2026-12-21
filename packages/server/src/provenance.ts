import {
  canonicalHash as hash,
  evidenceId,
  provenanceIndex,
  provenanceLimits,
  runProvenance,
  type AuthoringOutputReceipt,
  type EvidenceObservation,
  type WorkflowRunReport,
} from "@realityjunky/badger";
import type { HumanDecision } from "@realityjunky/badger/workflow-runtime";
import type { Queryable } from "./database/database.js";
import type { AuditEvent } from "./audit.js";
import type { StudyRecord } from "./source-study.js";

type Kind = EvidenceObservation["payload"]["kind"];
function record(
  scope: string,
  key: unknown,
  producer: unknown,
  subject: unknown,
  createdAt: string | null,
  payload: EvidenceObservation["payload"],
  inputs: string[],
  outputs: string[],
  parents: string[] = [],
): EvidenceObservation {
  return {
    id: evidenceId(payload.kind, scope, key),
    subject: hash(subject),
    producer: hash(producer),
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
    payload,
    inputs,
    outputs,
    parents,
    execution: null,
    policyRevision: null,
    checks: [],
    reasons: [],
  };
}
export function auditProvenance(events: AuditEvent[]) {
  return provenanceIndex(
    events
      .slice(0, provenanceLimits.records)
      .map((event) =>
        record(
          "audit",
          event.id,
          [event.actorPersonId, event.channel],
          [event.targetType, event.targetId],
          event.occurredAt,
          { kind: "audit", channel: event.channel },
          [hash(event.before)],
          [hash(event.after), hash([event.id, event.action, event.requestId])],
        ),
      ),
    events.length > provenanceLimits.records,
  );
}
export function studyProvenance(records: StudyRecord[]) {
  const facts: EvidenceObservation[] = [];
  for (const item of records) {
    for (const change of item.evidenceChanges) {
      if (facts.length === provenanceLimits.records)
        return provenanceIndex(facts, true);
      const entry = record(
        item.workflowVersionId,
        [
          item.id,
          item.revision,
          change.skillId,
          change.path,
          change.fromVersionHash,
        ],
        change.skillId,
        item.id,
        item.updatedAt,
        { kind: "citation", change: change.status },
        [change.fromVersionHash],
        [hash([item.id, item.revision])],
      );
      entry.checks.push({
        predicate: "input",
        expected: change.beforeHash ?? hash(null),
        observed: change.afterHash,
      });
      facts.push(entry);
    }
  }
  return provenanceIndex(facts);
}
import { observe } from "@realityjunky/badger/telemetry";
export async function mirroredProvenance(
  tx: Queryable,
  row: {
    id: string;
    local_run_id: string;
    execution: WorkflowRunReport["projection"]["execution"];
    projection: WorkflowRunReport["projection"] | null;
  },
  incomplete: boolean,
) {
  if (!row.projection) return provenanceIndex([], true);
  const { rows } = await tx.query<{ decision: HumanDecision }>(
    `select a.answer->'decision' as decision from run_gates g join run_gate_answers a on a.gate_id=g.id
    where g.run_id=$1 and a.answer->'decision' is not null order by g.created_at desc,g.id desc limit 129`,
    [row.id],
  );
  const view = runProvenance(row.projection, {
    execution: row.execution,
    runId: row.local_run_id,
    incomplete: incomplete || rows.length > 128,
    decisions: rows.slice(0, 128).map((entry) => entry.decision),
  });
  const stale = view.records.filter((record) => record.freshness === "stale");
  observe({
    area: "evidence",
    run: row.id,
    execution: row.execution.protocolHash,
    stale: stale.length,
    evidence: stale[0]?.id,
    outcome: stale.length
      ? "stale"
      : view.truncated || incomplete
        ? "blocked"
        : "returned",
  });
  return view;
}

type Item =
  | {
      kind: "generation";
      id: string;
      producer: string;
      plan: string;
      proposal: string;
      scaffold: string;
      assembled: string | null;
      protocol: string | null;
      invalidated: boolean;
      at: string;
    }
  | {
      kind: "authoring";
      generation: string;
      producer: string;
      revision: number;
      lane: string;
      receipt: AuthoringOutputReceipt | null;
      at: string | null;
    }
  | {
      kind: "evaluation";
      id: string;
      generation: string;
      producer: string;
      identity: unknown;
      passed: boolean;
      package: string;
      report: string | null;
      creator: string;
      status: string;
      at: string;
    }
  | {
      kind: "review" | "publication";
      id: string;
      generation: string;
      producer: string;
      parent: string;
      package: string;
      confirmation: string;
      attestation: string | null;
      policy: string | null;
      invalidated: boolean;
      at: string;
    };

export async function packageProvenance(tx: Queryable, versionId: string) {
  const result = await tx.query<{ item: Item }>(
    `
    with packages as (
      select id,generation_job_id,plan_version_hash,proposal_hash,scaffold_hash,assembled_hash,
        authoring_plan->>'protocolHash' protocol,generated_at,invalidated_at
      from workflow_packages where workflow_version_id=$1 order by generated_at desc,id limit 129
    ), outputs as (
      select package_id,revision,lane_id,job_id,receipt,accepted_at from accepted_authoring_outputs where package_id in (select id from packages)
      union all select package_id,revision,lane_id,job_id,receipt,null from mapped_package_outputs where package_id in (select id from packages)
    ), evidence as (
      select id as generation,0 as rank,jsonb_build_object('kind','generation','id',id,'producer',generation_job_id,'plan',plan_version_hash,'proposal',proposal_hash,
       'scaffold',scaffold_hash,'assembled',assembled_hash,'protocol',protocol,'invalidated',invalidated_at is not null,'at',generated_at) item from packages
      union all select package_id,1,jsonb_build_object('kind','authoring','generation',package_id,'producer',job_id,'revision',revision,'lane',lane_id,'receipt',receipt,'at',accepted_at) from outputs
      union all select report.package_id,2,jsonb_build_object('kind','evaluation','id',report.id,'generation',report.package_id,'producer',report.job_id,
        'identity',report.report#>'{runtime,identity}','passed',report.report->'passed','package',report.package_hash,'creator',report.creator_state_hash,
        'report',job.outcome->>'reportHash','status',job.status,'at',report.finished_at)
        from evaluation_reports report join workflow_jobs job on job.id=report.job_id where report.workflow_version_id=$1
      union all select signoff.package_id,3,jsonb_build_object('kind',signoff.kind,'id',signoff.id,'generation',signoff.package_id,'producer',gate.actor_id,
        'parent',signoff.parent,'package',signoff.package_hash,'confirmation',gate.confirmation_hash,'attestation',gate.result#>>'{confirmation,decision,attestation,hash}',
        'policy',gate.result#>>'{confirmation,decision,policyRevision}','invalidated',gate.invalidated_at is not null,'at',gate.confirmed_at)
        from (select 'review' kind,id,package_id,package_hash,evaluation_report_id parent from package_reviews where workflow_version_id=$1
          union all select 'publication',id,package_id,package_hash,review_id from published_packages where workflow_version_id=$1) signoff
        join gate_confirmations gate on gate.id=signoff.id and gate.workflow_version_id=$1
    ) select item from evidence join packages on packages.id=evidence.generation
    order by packages.generated_at desc,packages.id,rank,item->>'id',item->>'revision',item->>'lane' limit 129`,
    [versionId],
  );
  const observations: EvidenceObservation[] = [];
  const key = (kind: Kind, value: unknown) =>
    evidenceId(kind, versionId, value);
  const generations = new Map<string, Extract<Item, { kind: "generation" }>>();
  const outputs = new Map<string, string[]>();
  const items = result.rows.map((row) => row.item);
  for (const item of items) {
    if (item.kind === "generation") {
      generations.set(item.id, item);
      const entry = record(
        versionId,
        item.id,
        item.producer,
        item.id,
        item.at,
        { kind: "generation", revision: 1 },
        [item.plan, item.proposal],
        [item.scaffold, ...(item.assembled ? [item.assembled] : [])],
      );
      entry.policyRevision = item.protocol;
      if (item.invalidated) entry.reasons.push("invalidated");
      observations.push(entry);
      continue;
    }
    const generation = generations.get(item.generation);
    const parent = key("generation", item.generation);
    if (item.kind === "authoring") {
      const receipt = item.receipt;
      const identity = [item.generation, item.revision, item.lane];
      const entry = record(
        versionId,
        identity,
        item.producer,
        [item.generation, item.lane],
        item.at,
        { kind: "authoring", revision: item.revision, legacy: !receipt },
        receipt ? [receipt.authoringInputHash] : [],
        receipt
          ? [receipt.outputHash, receipt.authoredMaterialHash]
          : [hash(identity)],
        [parent],
      );
      if (receipt) {
        entry.policyRevision = receipt.protocolHash;
        entry.checks.push(
          {
            predicate: "policy",
            expected: receipt.protocolHash,
            observed: generation?.protocol ?? null,
          },
          {
            predicate: "input",
            expected: hash(identity),
            observed: hash([
              receipt.generationId,
              receipt.revision,
              receipt.lane,
            ]),
          },
        );
      } else entry.reasons.push("incomplete");
      observations.push(entry);
      if (!outputs.has(item.generation)) outputs.set(item.generation, []);
      outputs.get(item.generation)!.push(entry.id);
      continue;
    }
    const version = {
      predicate: "version" as const,
      expected: item.package,
      observed: generation?.assembled ?? null,
    };
    if (item.kind === "evaluation") {
      const parents = [parent, ...(outputs.get(item.generation) ?? [])];
      const execution = item.identity ? hash(item.identity) : null;
      if (execution) {
        const certificate = record(
          versionId,
          item.id,
          item.producer,
          item.package,
          item.at,
          { kind: "certification", identity: execution },
          [item.package],
          [execution],
          [parent],
        );
        certificate.execution = execution;
        certificate.checks.push(version);
        observations.push(certificate);
        parents.push(certificate.id);
      }
      const entry = record(
        versionId,
        item.id,
        item.producer,
        item.package,
        item.at,
        { kind: "evaluation", passed: item.passed },
        [item.package, item.creator],
        [item.report ?? hash(item.id)],
        parents,
      );
      entry.execution = execution;
      entry.checks.push(version);
      if (item.status !== "succeeded") entry.reasons.push("invalidated");
      observations.push(entry);
      continue;
    }
    const parents = [
      key(item.kind === "review" ? "evaluation" : "review", item.parent),
    ];
    if (item.attestation) {
      const decision = record(
        versionId,
        item.id,
        item.producer,
        item.package,
        item.at,
        { kind: "attestation", revision: 1 },
        [item.confirmation],
        [item.attestation],
        [...parents],
      );
      decision.policyRevision = item.policy ? hash(item.policy) : null;
      if (item.invalidated) decision.reasons.push("invalidated");
      observations.push(decision);
      parents.push(decision.id);
    }
    const entry = record(
      versionId,
      item.id,
      item.producer,
      item.package,
      item.at,
      item.kind === "review"
        ? { kind: "review", approval: item.confirmation }
        : { kind: "publication", review: hash(item.parent) },
      [item.package, item.confirmation],
      [item.package],
      parents,
    );
    entry.checks.push(version);
    const bound = items.find(
      (candidate) =>
        candidate.kind === (item.kind === "review" ? "evaluation" : "review") &&
        "id" in candidate &&
        candidate.id === item.parent,
    );
    if (
      !bound ||
      !("package" in bound) ||
      bound.package !== item.package ||
      bound.generation !== item.generation
    )
      entry.reasons.push("conflict");
    if (item.invalidated) entry.reasons.push("invalidated");
    observations.push(entry);
  }
  return provenanceIndex(observations);
}
