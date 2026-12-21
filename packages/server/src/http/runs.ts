import { httpMethods } from "@realityjunky/badger/operations";
import { canonicalHash, type WorkflowRunReport } from "@realityjunky/badger";
import {
  createWorkflowRuntime,
  previewRunDecision,
  validateHumanDecision,
  PHASE_RUNTIME_BUILD_ID,
  type HumanDecision,
  parseWorkflowRuntimeExecutionIdentity,
  transitionsFrom,
  workflowRuntimeExecutionMatches,
  workflowRuntimeContractOffer,
  workflowContinuationRequiresRecovery,
  workflowRunSnapshotBoundViolation,
  WORKFLOW_RUN_SNAPSHOT_BOUNDS,
} from "@realityjunky/badger/workflow-runtime";
import { publishedProtocol, readPublishedPackage } from "../publications.js";
import { readWorkflow } from "../workflows.js";
import {
  effectiveWorkflowRoles,
  workflowCapabilities,
} from "../workflow-access.js";
import { isAdministrator } from "../authorization.js";
import type { Queryable } from "../database/database.js";
import type { AuthorizedRequest } from "./authorized-request.js";
import { RequestError, objectInput } from "./errors.js";
import { readJsonBody } from "./body.js";
import { fields } from "../questionnaire/model.js";
import { recordAudit } from "../audit.js";
import { toIsoString } from "../util.js";
import { runEvent, runReport, recoveryNotice } from "../run-report.js";
import { syncRunGate } from "../run-gates.js";
import { mirroredProvenance } from "../provenance.js";
import { handleRunGates, readRunGateAnswer } from "./run-gates.js";
import {
  flagRunIntegrity,
  hasMatchingRunGateAnswer,
  needsRunRecovery,
  observeRunPackage,
  reconcileRunIntegrity,
  recordRunRecoveries,
  RunIntegrityError,
  runRecoveryRequests,
  type RunIntegrityRow,
} from "../run-integrity.js";

const ID = /^[A-Za-z0-9_-]{1,200}$/u;
const RUN =
  /^\/api\/v1\/runs\/([^/]+)(?:\/(flow|events|access|gate-answer|gates|recovery)(?:\/([^/]+)\/(preview|answer))?)?$/u;
const LIST = /^\/api\/v1\/workflows\/([^/]+)\/runs$/u;
const ACCESS = /^\/api\/v1\/workflows\/([^/]+)\/runs\/access$/u;
export const runMethods = (path: string) => httpMethods(path, "runs");
interface Row extends RunIntegrityRow {
  id: string;
  workflow_id: string;
  publication_id: string;
  package_hash: string;
  person_id: string;
  person_name: string;
  local_run_id: string;
  host_label: string;
  agent_host: string;
  test_run: boolean;
  execution: WorkflowRunReport["continuation"]["execution"];
  created_at: Date | string;
  updated_at: Date | string;
  last_sequence: number;
  projection: WorkflowRunReport["projection"] | null;
  continuation: WorkflowRunReport["continuation"] | null;
}
async function phaseSourceProof(tx: Queryable, row: Row) {
  const current = row.continuation;
  if (
    !current ||
    current.execution.runtimeBuildId !== PHASE_RUNTIME_BUILD_ID ||
    current.phaseEntry?.count !== 0 ||
    current.disposition !== "done" ||
    current.snapshotCompacted ||
    !row.projection ||
    needsRunRecovery(row) ||
    row.integrity_findings.length ||
    current.findings.length ||
    !current.decisionReceipts.length ||
    current.decisionReceipts.length > 128
  )
    throw new RequestError(
      409,
      "A complete registered Phase source is required",
    );
  const { snapshot } = await readPublishedPackage(
    tx,
    row.workflow_id,
    row.publication_id,
    row.package_hash,
  );
  const protocol = publishedProtocol(snapshot);
  if (
    !protocol.phaseHandoffs ||
    protocol.phaseHandoffs.fresh.id !== current.phaseEntry.entryPointId
  )
    throw new RequestError(409, "Source entry is ineligible");
  const answers = await tx.query<{
    id: string;
    actor_id: string;
    context: WorkflowRunReport["continuation"];
    answer: { decision?: HumanDecision };
  }>(
    "select g.id,g.context,a.actor_id,a.answer from run_gates g join run_gate_answers a on a.gate_id=g.id where g.run_id=$1 order by g.created_at desc,g.id desc limit 129",
    [row.id],
  );
  if (answers.rows.length > 128)
    throw new RequestError(409, "Too many historical attestations");
  const proofs = [];
  for (const receipt of current.decisionReceipts) {
    const record = answers.rows.find(
      (item) =>
        item.context.pendingAction?.id === receipt.actionId &&
        item.context.revision === receipt.revision,
    );
    const decision = record?.answer.decision;
    if (
      !record ||
      !decision ||
      decision.attestation.actorId !== record.actor_id ||
      decision.attestation.targetId !== record.id ||
      record.context.runId !== row.local_run_id ||
      canonicalHash(record.context.execution) !== canonicalHash(row.execution)
    )
      throw new RequestError(409, "Missing Phase source attestation");
    try {
      const expected = previewRunDecision(
        record.context,
        record.id,
        decision.answer,
        {
          ...decision.reviewer,
          authorities: [...decision.reviewer.authorities],
        },
        decision.expiresAt,
      );
      validateHumanDecision(
        decision,
        expected.decision,
        new Date(decision.attestation.acceptedAt),
      );
      if (
        receipt.choiceId !== expected.submission.choiceId ||
        receipt.decisionId !== expected.submission.decisionId ||
        canonicalHash(receipt.scope ?? null) !==
          canonicalHash(expected.submission.scope ?? null) ||
        canonicalHash(receipt.reviewer) !==
          canonicalHash(expected.submission.reviewer)
      )
        throw Error("Decision mismatch");
    } catch {
      throw new RequestError(409, "Invalid Phase source attestation");
    }
    proofs.push(decision.attestation.hash);
  }
  return canonicalHash({
    registrationId: row.id,
    publicationId: row.publication_id,
    packageHash: row.package_hash,
    continuation: current,
    attestations: proofs.sort(),
  });
}
const view = (r: Row) => ({
  id: r.id,
  workflowId: r.workflow_id,
  publicationId: r.publication_id,
  packageHash: r.package_hash,
  personId: r.person_id,
  personName: r.person_name,
  localRunId: r.local_run_id,
  hostLabel: r.host_label,
  agentHost: r.agent_host,
  testRun: r.test_run,
  execution: r.execution,
  runtimeContract: workflowRuntimeContractOffer,
  createdAt: toIsoString(r.created_at),
  updatedAt: toIsoString(r.updated_at),
  lastSequence: r.last_sequence,
  projection: r.projection,
  continuation: r.continuation,
  integrityFindings: r.integrity_findings,
  needsRecovery: needsRunRecovery(r),
  recovery: r.recovery,
});
async function authorize(
  input: AuthorizedRequest,
  tx: Queryable,
  workflowId: string,
  write = false,
  test = false,
) {
  const workflow = await readWorkflow(tx, workflowId);
  if (!workflow) throw new RequestError(404, "No such workflow");
  const caps = await workflowCapabilities(
    tx,
    input.access,
    input.person,
    workflow,
  );
  if (!caps.read)
    throw new RequestError(403, "This workflow is outside your roles");
  if (!write) {
    if (input.access.tokenScopes !== undefined && !caps.readPublished)
      throw new RequestError(
        403,
        "Run reads require an Operator or test Engineer role and matching token scope",
      );
    return;
  }
  if (write || input.access.tokenScopes !== undefined) {
    const roles = await effectiveWorkflowRoles(
      tx,
      input.access,
      input.person,
      workflowId,
    );
    const scopes = input.access.tokenScopes;
    const allowed = test
      ? (isAdministrator(input.access) || roles.has("Engineer")) &&
        (scopes === undefined || scopes.includes("engineer"))
      : (isAdministrator(input.access) || roles.has("Operator")) &&
        (scopes === undefined || scopes.includes("operator"));
    if (!allowed)
      throw new RequestError(
        403,
        test
          ? "Test Runs require an Engineer role and engineer token scope"
          : "Runs require an Operator role and operator token scope",
      );
  }
}
function text(value: unknown, label: string, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new RequestError(400, `${label} must contain 1 to ${max} characters`);
  return value;
}
export async function handleRuns(input: AuthorizedRequest) {
  const methods = runMethods(input.path)!;
  if (!methods.split(", ").includes(input.method))
    return input.reply.error(405, "invalid", "Method not allowed", {
      allow: methods,
    });
  const access = ACCESS.exec(input.path);
  if (access) {
    await authorize(
      input,
      input.database,
      decodeURIComponent(access[1]),
      true,
      input.url.searchParams.get("testRun") === "true",
    );
    return input.reply.json(200, {
      personId: input.person.id,
      agentHost: input.context.credential.agentHost ?? "Badger dashboard",
      runtimeContract: workflowRuntimeContractOffer,
    });
  }
  const list = LIST.exec(input.path);
  if (list || input.path === "/api/v1/me/runs") {
    const workflowId = list ? decodeURIComponent(list[1]) : null;
    const result = await input.database.transaction(async (tx) => {
      if (workflowId) await authorize(input, tx, workflowId);
      const rows = await tx.query<Row>(
        `select * from workflow_runs where ($1::text is null or workflow_id=$1) and ($2::text is null or person_id=$2) order by created_at desc,id desc limit 100`,
        [workflowId, workflowId ? null : input.person.id],
      );
      const visible = [];
      for (const row of rows.rows) {
        try {
          await authorize(input, tx, row.workflow_id, false, row.test_run);
          visible.push(view(row));
        } catch (error) {
          if (!(error instanceof RequestError) || error.status !== 403)
            throw error;
        }
      }
      return { runs: visible };
    });
    return input.reply.json(200, result);
  }
  const match = RUN.exec(input.path)!;
  const id = decodeURIComponent(match[1]);
  if (!ID.test(id)) throw new RequestError(400, "Invalid Run ID");
  let body: Record<string, unknown> = {};
  if (input.method === "POST") {
    const parsed = await readJsonBody(
      input.request,
      WORKFLOW_RUN_SNAPSHOT_BOUNDS.maxReportRequestBytes,
    );
    if (!parsed.ok)
      throw new RequestError(parsed.status ?? 400, parsed.message);
    body = objectInput(parsed.value);
  }
  const result = await input.database.transaction(async (tx) => {
    let row = (
      await tx.query<Row>(
        `select * from workflow_runs where id=$1${input.method === "POST" ? " for update" : ""}`,
        [id],
      )
    ).rows[0];
    if (input.method === "POST" && !match[2]) {
      fields(body, [
        "workflowId",
        "publicationId",
        "packageHash",
        "localRunId",
        "hostLabel",
        "testRun",
        "execution",
        "observedPackageHash",
      ]);
      const workflowId = text(body.workflowId, "Workflow ID"),
        publicationId = text(body.publicationId, "Publication ID");
      const localRunId = text(body.localRunId, "Local Run ID"),
        hostLabel = text(body.hostLabel, "Host label");
      if (!ID.test(localRunId) || typeof body.testRun !== "boolean")
        throw new RequestError(400, "Invalid local Run identity");
      await authorize(input, tx, workflowId, true, body.testRun);
      if (row) await authorize(input, tx, row.workflow_id, true, row.test_run);
      const { publication, snapshot } = await readPublishedPackage(
        tx,
        workflowId,
        publicationId,
      );
      const reportedPackageHash = text(body.packageHash, "Package hash");
      const observedPackageHash =
        body.observedPackageHash === null
          ? null
          : body.observedPackageHash === undefined
            ? reportedPackageHash
            : text(body.observedPackageHash, "Observed package hash");
      if (
        observedPackageHash !== null &&
        !/^[a-f0-9]{64}$/u.test(observedPackageHash)
      )
        throw new RequestError(400, "Invalid observed package hash");
      if (!/^[a-f0-9]{64}$/u.test(reportedPackageHash))
        throw new RequestError(400, "Invalid published package hash");
      let execution;
      try {
        execution = parseWorkflowRuntimeExecutionIdentity(body.execution);
        if (canonicalHash(execution) !== canonicalHash(body.execution))
          throw new Error("Noncanonical execution");
      } catch {
        throw new RequestError(400, "Invalid runtime execution identity");
      }
      const expectedExecution = await createWorkflowRuntime().executionIdentity(
        publishedProtocol(snapshot),
      );
      const publishedExecution = publication.runtimeCompatibility
        ? { ...expectedExecution, ...publication.runtimeCompatibility }
        : expectedExecution;
      if (
        reportedPackageHash !== publication.packageHash ||
        !workflowRuntimeExecutionMatches(
          execution,
          publishedExecution,
          publication.runtimeCompatibility === null,
        ) ||
        (row && canonicalHash(row.execution) !== canonicalHash(execution)) ||
        (row && row.package_hash !== reportedPackageHash)
      ) {
        const error = new RunIntegrityError("package-hash-mismatch", {
          expectedPackageHash: row?.package_hash ?? publication.packageHash,
          reportedPackageHash,
          expectedExecutionHash: canonicalHash(publishedExecution),
          reportedExecutionHash: canonicalHash(execution),
        });
        if (
          row &&
          row.workflow_id === workflowId &&
          row.person_id === input.person.id &&
          row.agent_host ===
            (input.context.credential.agentHost ?? "Badger dashboard")
        ) {
          await flagRunIntegrity(
            tx,
            input.dependencies,
            { ...input.context, personId: input.person.id },
            row,
            error.code,
            error.evidence,
          );
          return error;
        }
        throw error;
      }
      const agentHost =
        input.context.credential.agentHost ?? "Badger dashboard";
      const identity = {
        workflowId,
        publicationId,
        packageHash: publication.packageHash,
        personId: input.person.id,
        localRunId,
        hostLabel,
        agentHost,
        testRun: body.testRun,
        execution,
      };
      if (row) {
        const saved = view(row);
        if (
          Object.entries(identity).some(
            ([key, v]) =>
              canonicalHash(v) !==
              canonicalHash(saved[key as keyof typeof saved]),
          )
        )
          throw new RequestError(
            409,
            "The Run registration belongs to another person, host, or package",
          );
      } else {
        const now = input.dependencies.clock.now().toISOString();
        const inserted = await tx.query(
          `insert into workflow_runs(id,workflow_id,publication_id,package_hash,person_id,person_name,local_run_id,host_label,agent_host,test_run,execution,created_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$12) on conflict(id) do nothing`,
          [
            id,
            workflowId,
            publicationId,
            publication.packageHash,
            input.person.id,
            input.person.displayName,
            localRunId,
            hostLabel,
            agentHost,
            body.testRun,
            JSON.stringify(execution),
            now,
          ],
        );
        row = (
          await tx.query<Row>(
            "select * from workflow_runs where id=$1 for update",
            [id],
          )
        ).rows[0];
        const saved = view(row);
        if (
          Object.entries(identity).some(
            ([key, v]) =>
              canonicalHash(v) !==
              canonicalHash(saved[key as keyof typeof saved]),
          )
        )
          throw new RequestError(
            409,
            "The Run registration belongs to another person, host, or package",
          );
        if (inserted.rowCount > 0)
          await recordAudit(tx, input.dependencies, {
            actor: {
              personId: input.person.id,
              credential: input.context.credential,
            },
            channel: input.context.channel,
            action: "run.registered",
            target: { type: "run", id, label: localRunId },
            before: null,
            after: { revision: null, hash: publication.packageHash },
            reason: null,
            requestId: input.context.requestId,
          });
      }
      // Changed installed bytes are flagged; mirroring continues.
      await observeRunPackage(
        tx,
        input.dependencies,
        { ...input.context, personId: input.person.id },
        row,
        observedPackageHash,
      );
    }
    if (!row) throw new RequestError(404, "No such Run");
    await authorize(
      input,
      tx,
      row.workflow_id,
      (input.method === "POST" && match[2] !== "gates") ||
        match[2] === "access" ||
        match[2] === "gate-answer",
      row.test_run,
    );
    if (match[2] === "flow") {
      const { snapshot } = await readPublishedPackage(
        tx,
        row.workflow_id,
        row.publication_id,
        row.package_hash,
      );
      const protocol = publishedProtocol(snapshot);
      const nodes = protocol.nodes.filter((node) => !node.disabled);
      const edges = [
        ...nodes.flatMap((node) => transitionsFrom(protocol, node.id)),
        ...protocol.edges.filter((edge) => edge.condition !== "success"),
      ];
      return {
        nodes: nodes.map(({ id, label }) => ({ id, label })),
        edges: edges.flatMap(({ from, to, condition, when }) =>
          to
            ? [
                {
                  from,
                  to,
                  label: when
                    ? typeof when === "string"
                      ? when
                      : JSON.stringify(when)
                    : condition,
                },
              ]
            : [],
        ),
      };
    }
    if (match[2] === "gates")
      return handleRunGates(
        input,
        tx,
        row,
        match[3] && decodeURIComponent(match[3]),
        match[4],
        body,
      );
    if (
      (input.method === "POST" ||
        match[2] === "access" ||
        match[2] === "gate-answer") &&
      (row.person_id !== input.person.id ||
        row.agent_host !==
          (input.context.credential.agentHost ?? "Badger dashboard"))
    )
      throw new RequestError(
        403,
        "Only the registered person and Agent host may operate this Run",
      );
    if (match[2] === "gate-answer")
      return readRunGateAnswer(tx, row, input.dependencies.clock.now());
    if (match[2] === "recovery") {
      const { requestId, recoveries: requests = [] } = recoveryNotice(body);
      const notice = await tx.query(
        "insert into run_recovery_notices(run_id,request_id) values($1,$2) on conflict do nothing",
        [id, requestId],
      );
      if (notice.rowCount > 0) {
        row.recovery_required = true;
        row.recovery_notice_id = requestId;
        await tx.query(
          "update workflow_runs set recovery_required=true,updated_at=$2,recovery_notice_id=$3 where id=$1",
          [id, input.dependencies.clock.now(), requestId],
        );
        await recordAudit(tx, input.dependencies, {
          actor: {
            personId: input.person.id,
            credential: input.context.credential,
          },
          channel: input.context.channel,
          action: "run.recovery_required",
          target: { type: "run", id },
          before: null,
          after: { revision: null, hash: canonicalHash({ required: true }) },
          reason: "The local WorkflowRuntime requires explicit recovery.",
          requestId: input.context.requestId,
        });
      }
      if (requests.length > 0) {
        const blocked = { ...row, recovery_required: true };
        await recordRunRecoveries(
          tx,
          input.dependencies,
          { ...input.context, personId: input.person.id },
          blocked,
          requests,
          {
            lastSequence: row.last_sequence,
            continuation: {
              revision: Number(body.revision),
            } as WorkflowRunReport["continuation"],
          },
        );
        if (
          row.recovery_required &&
          requests.some(
            (request) => request.noticeId === row.recovery_notice_id,
          ) &&
          blocked.recovery !== row.recovery
        )
          await tx.query(
            "update workflow_runs set recovery=$2::jsonb where id=$1",
            [id, JSON.stringify(blocked.recovery)],
          );
      }
      return { needsRecovery: notice.rowCount > 0 || needsRunRecovery(row) };
    }
    if (match[2] === "events") {
      const context = { ...input.context, personId: input.person.id };
      await tx.exec("savepoint run_report");
      try {
        fields(body, [
          "events",
          "projection",
          "continuation",
          "lastSequence",
          "recoveryRequired",
          "recoveries",
          "settledNoticeId",
          "finalizationPreview",
        ]);
        if (
          body.recoveryRequired !== undefined &&
          typeof body.recoveryRequired !== "boolean"
        )
          throw new RequestError(400, "Invalid recovery status");
        if (
          body.settledNoticeId !== undefined &&
          (typeof body.settledNoticeId !== "string" ||
            !ID.test(body.settledNoticeId))
        )
          throw new RequestError(400, "Invalid settled recovery notice ID");
        const recoveryRequests = runRecoveryRequests(body.recoveries);
        if (
          !Array.isArray(body.events) ||
          body.events.length > WORKFLOW_RUN_SNAPSHOT_BOUNDS.maxBatchEvents
        )
          throw new RequestError(400, "Send at most 64 ordered Run events");
        let sequence = row.last_sequence;
        for (const value of body.events) {
          const event = runEvent(value, row.local_run_id);
          const seq = event.sequence;
          const digest = canonicalHash(event);
          if (Number(seq) <= sequence) {
            const saved = (
              await tx.query<{ payload_hash: string }>(
                "select payload_hash from workflow_run_events where run_id=$1 and sequence=$2",
                [id, seq],
              )
            ).rows[0];
            if (saved?.payload_hash !== digest)
              throw new RequestError(
                409,
                "A Run event sequence already has different bytes",
              );
            continue;
          }
          if (seq !== sequence + 1)
            throw new RunIntegrityError("event-sequence-gap", {
              expected: sequence + 1,
              received: seq,
            });
          const data = event.data;
          if (
            (Object.hasOwn(data, "runtimeIdentity") ||
              (row.execution.runtimeBuildId && event.type === "run_started")) &&
            canonicalHash(data.runtimeIdentity ?? null) !==
              canonicalHash(row.execution)
          )
            throw new RunIntegrityError("package-hash-mismatch", {
              sequence: seq,
              expected: canonicalHash(row.execution),
              received: canonicalHash(data.runtimeIdentity ?? null),
            });
          if (!(await hasMatchingRunGateAnswer(tx, id, event)))
            await flagRunIntegrity(
              tx,
              input.dependencies,
              context,
              row,
              "unattested-decision",
              { sequence: seq, eventHash: digest },
            );
          await tx.query(
            "insert into workflow_run_events(run_id,sequence,payload,payload_hash,received_at) values($1,$2,$3::jsonb,$4,$5)",
            [
              id,
              seq,
              JSON.stringify(event),
              digest,
              input.dependencies.clock.now().toISOString(),
            ],
          );
          sequence = Number(seq);
        }
        let projection =
            body.projection === undefined ? null : objectInput(body.projection),
          continuation =
            body.continuation === undefined
              ? null
              : objectInput(body.continuation);
        if ((projection === null) !== (continuation === null))
          throw new RequestError(400, "Send the complete runtime report");
        let snapshotRejected: string | null = null;
        if (projection && continuation) {
          snapshotRejected = workflowRunSnapshotBoundViolation(
            projection,
            continuation,
          );
          if (
            !snapshotRejected &&
            body.finalizationPreview &&
            Buffer.byteLength(JSON.stringify(body.finalizationPreview)) >
              WORKFLOW_RUN_SNAPSHOT_BOUNDS.maxFinalizationPreviewBytes
          )
            snapshotRejected = `Run finalization preview exceeds maxFinalizationPreviewBytes (${WORKFLOW_RUN_SNAPSHOT_BOUNDS.maxFinalizationPreviewBytes})`;
          if (
            !snapshotRejected &&
            (projection.execution === undefined ||
              continuation.execution === undefined)
          )
            throw new RequestError(400, "Missing runtime execution");
          if (snapshotRejected) {
            projection = null;
            continuation = null;
          }
        }
        if (projection && continuation) {
          if (
            Number.isSafeInteger(body.lastSequence) &&
            Number(body.lastSequence) > sequence
          )
            throw new RunIntegrityError("event-sequence-gap", {
              expected: sequence + 1,
              received: body.lastSequence,
            });
          if (
            canonicalHash(projection.execution) !==
              canonicalHash(row.execution) ||
            canonicalHash(continuation.execution) !==
              canonicalHash(row.execution)
          )
            throw new RunIntegrityError("package-hash-mismatch", {
              expected: canonicalHash(row.execution),
              projection: canonicalHash(projection.execution),
              continuation: canonicalHash(continuation.execution),
            });
          if (
            body.lastSequence !== sequence ||
            projection.runId !== row.local_run_id ||
            continuation.runId !== row.local_run_id ||
            projection.revision !== continuation.revision
          )
            throw new RequestError(
              409,
              "Run snapshot does not match its registered identity or event sequence",
            );
          if (
            row.projection &&
            Number(projection.revision) < row.projection.revision
          )
            throw new RequestError(
              409,
              "Run snapshot revision moved backwards",
            );
          const report = runReport(body, row.local_run_id, row.execution);
          await reconcileRunIntegrity(
            tx,
            input.dependencies,
            context,
            row,
            sequence,
          );
          const existingRecoveries = await tx.query<{ request_id: string }>(
            "select request_id from run_recoveries where run_id=$1 and request_id=any($2::text[])",
            [id, recoveryRequests.map((r) => r.requestId)],
          );
          const newRecoveries = recoveryRequests.filter(
            (request) =>
              !existingRecoveries.rows.some(
                (saved) => saved.request_id === request.requestId,
              ),
          );
          const runtimeRecovery =
            body.recoveryRequired === true ||
            workflowContinuationRequiresRecovery(report.continuation);
          // A recovery request bound to the current notice settles it with an
          // outcome. Without one, a report of a runtime that no longer needs
          // recovery settles that exact notice, never a newer one.
          const answered = newRecoveries.some(
            (r) => r.noticeId === row.recovery_notice_id,
          );
          const settledNotice =
            row.recovery_required &&
            !answered &&
            !runtimeRecovery &&
            body.settledNoticeId === row.recovery_notice_id;
          if (settledNotice)
            await recordAudit(tx, input.dependencies, {
              actor: {
                personId: input.person.id,
                credential: input.context.credential,
              },
              channel: input.context.channel,
              action: "run.recovery_notice_settled",
              target: { type: "run", id },
              before: {
                revision: null,
                hash: canonicalHash({ required: true }),
              },
              after: {
                revision: null,
                hash: canonicalHash({ required: false }),
              },
              reason: `The local WorkflowRuntime no longer requires recovery for notice ${row.recovery_notice_id}.`,
              requestId: input.context.requestId,
            });
          row.recovery_required =
            runtimeRecovery ||
            (row.recovery_required && !answered && !settledNotice);
          await recordRunRecoveries(
            tx,
            input.dependencies,
            context,
            row,
            newRecoveries,
            {
              lastSequence: sequence,
              continuation: report.continuation,
            },
          );
        } else if (
          !snapshotRejected &&
          (body.recoveries !== undefined ||
            body.recoveryRequired !== undefined ||
            body.settledNoticeId !== undefined)
        )
          throw new RequestError(
            400,
            "Recovery status requires the complete runtime report",
          );
        await tx.query(
          "update workflow_runs set last_sequence=$2,updated_at=$3,projection=coalesce($4::jsonb,projection),continuation=coalesce($5::jsonb,continuation),integrity_findings=$6::jsonb,recovery_required=$7,recovery=$8::jsonb where id=$1",
          [
            id,
            sequence,
            input.dependencies.clock.now().toISOString(),
            projection ? JSON.stringify(projection) : null,
            continuation ? JSON.stringify(continuation) : null,
            JSON.stringify(row.integrity_findings),
            row.recovery_required,
            row.recovery ? JSON.stringify(row.recovery) : null,
          ],
        );
        if (continuation)
          await syncRunGate(tx, input.dependencies, row, {
            ...continuation,
            ...(body.finalizationPreview
              ? { finalizationPreview: body.finalizationPreview }
              : {}),
          } as unknown as WorkflowRunReport["continuation"]);
        return {
          lastSequence: sequence,
          ...(snapshotRejected ? { snapshotRejected } : {}),
        };
      } catch (error) {
        if (!(error instanceof RunIntegrityError)) throw error;
        await tx.exec("rollback to savepoint run_report");
        // Restore the in-memory row as well as the rejected report's SQL writes.
        row = (
          await tx.query<Row>("select * from workflow_runs where id=$1", [id])
        ).rows[0];
        await flagRunIntegrity(
          tx,
          input.dependencies,
          context,
          row,
          error.code,
          error.evidence,
        );
        return error;
      }
    }
    if (match[2] === "access")
      return input.url.searchParams.get("phaseSource") === "1"
        ? { run: view(row), proofHash: await phaseSourceProof(tx, row) }
        : { run: view(row) };
    const after = input.url.searchParams.get("afterSequence") ?? "0";
    if (!/^\d+$/u.test(after) || !Number.isSafeInteger(Number(after)))
      throw new RequestError(
        400,
        "afterSequence must be a non-negative safe integer",
      );
    const events = await tx.query<{ payload: { sequence: number } }>(
      "select payload from workflow_run_events where run_id=$1 and sequence > $2 order by sequence limit 500",
      [id, Number(after)],
    );
    return {
      run: {
        ...view(row),
        provenance: await mirroredProvenance(
          tx,
          row,
          needsRunRecovery(row) || row.integrity_findings.length > 0,
        ),
        events: events.rows.map((e) => e.payload),
        eventsTruncated:
          (events.rows.at(-1)?.payload.sequence ?? Number(after)) <
          Number(row.last_sequence),
      },
    };
  });
  if (result instanceof RequestError) throw result;
  return input.reply.json(200, result);
}
