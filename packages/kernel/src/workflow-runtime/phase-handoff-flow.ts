import { readProtectedProjectFile } from "../engine/protected-project-path.js";
import type { WorkflowProtocol } from "../types.js";
import { sha256 } from "../util.js";
import { workflowApprovalBlockers } from "./approval-requirements.js";
import { bindWorkflowExternalRoots } from "./artifact-receipts.js";
import {
  assertRuntimeCompatibility,
  workflowRuntimeExecutionMatches,
} from "./compatibility.js";
import { compileWorkflow } from "./compiler.js";
import { WORKFLOW_DURABILITY_MAX_RECORD_BYTES } from "./durability.js";
import { resolveWorkflowRunLocation } from "./location.js";
import { applyNativeReopen } from "./native-reopen.js";
import {
  collectPhaseInputs,
  type PhaseHost,
  type PhasePreviewRequest,
} from "./phase-admission.js";
import {
  assertReturnBudget,
  readReturnArtifact,
  recordRunnerChange,
} from "./return-evidence.js";
import type {
  WorkflowContinuation,
  WorkflowExecutionIdentity,
  WorkflowHandoff,
  WorkflowRunTarget,
} from "./types.js";

import {
  boundProjectedLedger,
  boundedContinuation,
  boundedRepairEpisode,
  emptyFindingSummary,
  readWorkflowRunReport,
  redactVisitEvidence,
} from "./projection.js";
import { withWorkflowRunLock } from "./run-lock-flow.js";
import { verifyStoredRun } from "./run-verification.js";
import { createWorkflowRuntime } from "./runtime.js";
import { sameExecutionIdentity } from "./shared.js";

export async function requestWorkflowUpstreamReview(
  target: WorkflowRunTarget,
  input:
    | { reportPath: string }
    | { inspectRunner: () => Promise<Record<string, unknown>> },
) {
  const location = resolveWorkflowRunLocation(target);
  const before = await verifyStoredRun(location);
  assertRuntimeCompatibility(before.identity, before.state.runId);
  const submission = await withWorkflowRunLock(
    location,
    "workflow.submit",
    before.identity.durabilityProfile,
    async () => {
      const current = await verifyStoredRun(location);
      const protocol = current.package.runtime!.protocol;
      const node = protocol.nodes.find(
        (item) =>
          current.identity.nodeToStep[item.id] === current.pending?.stepId,
      );
      const checkpoint = node?.returnCheckpoint;
      if (
        !node ||
        !checkpoint?.trigger ||
        current.pending?.type !== "invoke_skill" ||
        before.pending?.id !== current.pending.id ||
        before.state.workflowRuntime?.revision !==
          current.state.workflowRuntime?.revision
      )
        throw new Error("No current action with an upstream review checkpoint");
      const runtime = current.state.workflowRuntime!;
      const approvals = await workflowApprovalBlockers(
        location.runRoot,
        protocol,
        current.identity.nodeToStep,
        node.id,
        runtime,
      );
      if (approvals.length) throw new Error(approvals.join("\n"));
      const reportPath =
        "reportPath" in input
          ? input.reportPath
          : await recordRunnerChange(
              location.runRoot,
              protocol,
              current.state,
              checkpoint,
              input.inspectRunner,
            );
      const schema = protocol.outputSchemas.find(
        (item) => item.id === checkpoint.outputSchema,
      )!;
      const artifacts = Object.fromEntries(
        schema.artifacts.map((artifact) => {
          if (schema.id + "." + artifact.id === checkpoint.trigger!.artifact)
            return [artifact.id, reportPath];
          if (artifact.paths.length !== 1 || /[*?]/u.test(artifact.paths[0]))
            throw new Error(
              "Submit the exact checkpoint artifact paths for this Node",
            );
          return [artifact.id, artifact.paths[0]];
        }),
      );
      const report = await readReturnArtifact(
        location.runRoot,
        protocol,
        runtime,
        checkpoint.trigger.artifact,
        reportPath,
      );
      return {
        kind: "machine" as const,
        status: "succeeded" as const,
        runId: current.state.runId,
        revision: runtime.revision,
        actionId: current.pending.id,
        nodeId: node.id,
        attemptId: runtime.currentAttempt!.id,
        cycleId: runtime.currentAttempt!.cycleId,
        execution: current.identity,
        artifacts,
        evidence: { "upstream-trigger-hash": sha256(report) },
        routing: { [checkpoint.when.field]: checkpoint.when.equals },
        summary:
          "Request a scoped operator decision on the current upstream finding.",
      };
    },
  );
  return createWorkflowRuntime().submit(target, submission);
}

export async function reopenWorkflowStage(
  target: WorkflowRunTarget,
  packageRoot: string,
  interpreter: string,
) {
  const location = resolveWorkflowRunLocation(target);
  const before = await verifyStoredRun(location);
  assertRuntimeCompatibility(before.identity, before.state.runId);
  return withWorkflowRunLock(
    location,
    "workflow.submit",
    before.identity.durabilityProfile,
    async () => {
      const current = await verifyStoredRun(location);
      if (
        !current.pending ||
        current.pending.type !== "invoke_skill" ||
        !before.pending ||
        current.pending.id !== before.pending.id ||
        current.state.workflowRuntime?.revision !==
          before.state.workflowRuntime?.revision
      )
        throw new Error("The native reopen action changed");
      const installed = JSON.parse(
        (
          await readProtectedProjectFile(
            packageRoot,
            "reference/workflow-protocol.json",
            WORKFLOW_DURABILITY_MAX_RECORD_BYTES,
            { label: "Installed workflow protocol" },
          )
        ).bytes.toString("utf8"),
      );
      const installedIdentity = await verifyWorkflowProtocol(installed);
      if (installedIdentity.protocolHash !== current.identity.protocolHash)
        throw new Error("Installed workflow differs from this Run");
      return applyNativeReopen(
        location.runRoot,
        current.state,
        current.package.runtime!.protocol,
        packageRoot,
        interpreter,
      );
    },
  );
}

export async function withLocalReturnBudget<T>(
  target: WorkflowRunTarget,
  expected: WorkflowContinuation,
  operation: unknown,
  work: () => Promise<T>,
) {
  const location = resolveWorkflowRunLocation(target);
  const before = await verifyStoredRun(location);
  assertRuntimeCompatibility(before.identity, before.state.runId);
  const node = before.package.runtime!.protocol.nodes.find(
    (item) => item.id === expected.currentNode,
  );
  if (!node?.returnCheckpoint?.budget) return work();
  return withWorkflowRunLock(
    location,
    "workflow.submit",
    before.identity.durabilityProfile,
    async () => {
      const current = await verifyStoredRun(location);
      if (
        current.state.runId !== expected.runId ||
        current.state.workflowRuntime?.revision !== expected.revision ||
        current.pending?.id !== expected.pendingAction?.id ||
        current.state.workflowRuntime?.currentAttempt?.id !==
          expected.attemptId ||
        !sameExecutionIdentity(current.identity, expected.execution)
      )
        throw new Error("The native operation belongs to a superseded action");
      await assertReturnBudget(
        location.runRoot,
        current.package.runtime!.protocol,
        current.state,
        node.id,
        operation,
      );
      return work();
    },
  );
}

export async function verifyWorkflowProtocol(
  protocol: WorkflowProtocol,
): Promise<WorkflowExecutionIdentity> {
  const compiled = await compileWorkflow(protocol);
  return {
    ...compiled.identity,
    snapshotHash: compiled.identity.packageHash,
  };
}

export async function projectWorkflowHandoff(
  protocol: WorkflowProtocol,
  current: WorkflowContinuation | null,
): Promise<WorkflowHandoff> {
  const compiled = await verifyWorkflowProtocol(protocol);
  const projectedCurrent = current ? boundedContinuation(current) : null;
  const execution = projectedCurrent?.execution ?? compiled;
  if (!workflowRuntimeExecutionMatches(execution, compiled, true)) {
    throw new Error(
      "WorkflowRuntime handoff identity does not match generated protocol",
    );
  }
  return {
    schemaVersion: 1,
    workflow: {
      name: protocol.name,
      goal: protocol.goal,
      protocolHash: execution.protocolHash,
    },
    execution,
    nodes: structuredClone(protocol.nodes),
    outputSchemas: structuredClone(protocol.outputSchemas),
    ...(protocol.finalization
      ? { finalization: structuredClone(protocol.finalization) }
      : {}),
    decisionReceipts: boundProjectedLedger(
      projectedCurrent?.decisionReceipts ?? [],
    ),
    verificationReceipts: boundProjectedLedger(
      projectedCurrent?.verificationReceipts ?? [],
    ),
    cycles: boundProjectedLedger(projectedCurrent?.cycles ?? []),
    visits:
      projectedCurrent?.disposition === "await-user"
        ? boundProjectedLedger(redactVisitEvidence(projectedCurrent.visits))
        : boundProjectedLedger(projectedCurrent?.visits ?? []),
    artifactVersions: boundProjectedLedger(
      projectedCurrent?.artifactVersions ?? [],
    ),
    artifactSelections: boundProjectedLedger(
      projectedCurrent?.artifactSelections ?? [],
    ),
    contentSnapshots: boundProjectedLedger(
      projectedCurrent?.contentSnapshots ?? [],
    ),
    currentArtifactVersions: structuredClone(
      projectedCurrent?.currentArtifactVersions ?? {},
    ),
    findings: structuredClone(projectedCurrent?.findings ?? []),
    findingSummary: structuredClone(
      projectedCurrent?.findingSummary ?? emptyFindingSummary(),
    ),
    requiresUserDecision: projectedCurrent?.requiresUserDecision ?? false,
    ...(projectedCurrent?.repair
      ? { repair: boundedRepairEpisode(projectedCurrent.repair) }
      : {}),
    ...(projectedCurrent?.finalization
      ? { finalizationState: structuredClone(projectedCurrent.finalization) }
      : {}),
    continuation: projectedCurrent,
  };
}

export async function phaseInputs(
  request: PhasePreviewRequest,
  host: PhaseHost | undefined,
  preview: boolean,
) {
  const identity = await verifyWorkflowProtocol(request.protocol);
  return collectPhaseInputs(
    request,
    identity.protocolHash,
    host,
    async (source) => {
      const report = await readWorkflowRunReport(source);
      if (!report) throw new Error("Missing source report");
      const verified = await verifyStoredRun(
        resolveWorkflowRunLocation(source),
      );
      if (!sameExecutionIdentity(identity, verified.identity))
        throw new Error("Different source protocol or package");
      return { report, state: verified.state, runRoot: verified.runRoot };
    },
    preview,
  );
}

export async function previewPhaseHandoff(
  request: PhasePreviewRequest,
  host: PhaseHost,
) {
  await bindWorkflowExternalRoots(
    request.protocol.outputSchemas,
    request.externalRoots,
  );
  return (await phaseInputs(request, host, true)).preview;
}
