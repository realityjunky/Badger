import type { ActionOutcome, WorkflowRuntimeState } from "../engine/types.js";
import { evidenceDeclarations, evidenceValue } from "./evidence.js";
import {
  remainingReturns,
  supersededWorkflowAttempts,
} from "./upstream-return.js";
import type {
  NodeTemplate,
  OutputSchema,
  ArtifactSchema,
  WorkflowDecisionChoice,
  WorkflowApprovalRequirement,
  WorkflowProtocol,
} from "../types.js";
import {
  currentWorkflowArtifactVersions,
  validateWorkflowArtifactVersion,
} from "./artifacts.js";

export function approvalRequirementProblems(
  nodes: readonly NodeTemplate[],
  schemas: readonly OutputSchema[],
): Array<{ nodeId: string; message: string }> {
  const artifacts = new Map<string, ArtifactSchema>(
    schemas.flatMap((schema) =>
      schema.artifacts.map(
        (artifact) => [`${schema.id}.${artifact.id}`, artifact] as const,
      ),
    ),
  );
  const active = nodes.filter((node) => !node.disabled);
  const problems: Array<{ nodeId: string; message: string }> = [];
  for (const node of active) {
    const report = (message: string) =>
      problems.push({ nodeId: node.id, message: `${node.id}: ${message}` });
    const declarations =
      node.approvalRequirements === undefined
        ? []
        : [node.approvalRequirements];
    for (const choice of node.decision?.choices ?? []) {
      const rule = choice.eligibility;
      if (rule === undefined) continue;
      if (
        !rule ||
        typeof rule !== "object" ||
        Object.keys(rule).some(
          (key) => !["approvals", "outcomes"].includes(key),
        ) ||
        !Array.isArray(rule.outcomes) ||
        rule.outcomes.length > 32 ||
        !Array.isArray(rule.approvals) ||
        (!rule.outcomes.length && !rule.approvals.length)
      ) {
        report(`Invalid eligibility for choice ${choice.id}`);
        continue;
      }
      if (rule.approvals.length) declarations.push(rule.approvals);
      for (const condition of rule.outcomes) {
        const producer = active.find(
          (candidate) => candidate.id === condition?.nodeId,
        );
        if (
          !producer ||
          producer === node ||
          Object.keys(condition).some(
            (key) =>
              !["nodeId", "routing", "artifacts", "evidence"].includes(key),
          ) ||
          (condition.evidence !== undefined &&
            (!Array.isArray(condition.evidence) ||
              condition.evidence.length > 32 ||
              condition.evidence.some(
                (test) =>
                  !test ||
                  typeof test.key !== "string" ||
                  !test.key ||
                  !["string", "boolean"].includes(typeof test.equals) ||
                  (test.whenMissing !== undefined &&
                    typeof test.whenMissing !== "boolean") ||
                  !schemas.some(
                    (schema) =>
                      producer.outputSchemas?.includes(schema.id) &&
                      schema.evidence?.some((field) => field.id === test.field),
                  ),
              ))) ||
          (condition.routing !== undefined &&
            (!condition.routing ||
              typeof condition.routing !== "object" ||
              Array.isArray(condition.routing) ||
              Object.values(condition.routing).some(
                (value) => typeof value !== "string",
              ))) ||
          (condition.artifacts !== undefined &&
            (!Array.isArray(condition.artifacts) ||
              condition.artifacts.length > 32 ||
              condition.artifacts.some(
                (id) =>
                  !producer.outputSchemas?.some(
                    (schema) =>
                      typeof id === "string" &&
                      id.startsWith(schema + ".") &&
                      artifacts.has(id),
                  ) ||
                  !["run", "cycle"].includes(artifacts.get(id)?.lifetime ?? ""),
              )))
        ) {
          report(
            `Choice ${choice.id} requires an active producer and its versioned artifacts`,
          );
        }
      }
    }
    for (const requirements of declarations) {
      if (
        !Array.isArray(requirements) ||
        !requirements.length ||
        requirements.length > 32
      ) {
        report("approvalRequirements must list one to 32 scoped decisions");
        continue;
      }
      if (node === active[0])
        report("the entry Node cannot require a prior approval");
      const seen = new Set<string>();
      for (const requirement of requirements) {
        const reviewer = active.find(
          (candidate) =>
            candidate.kind === "decision" &&
            candidate.decision?.id === requirement?.decisionId,
        );
        const decision = reviewer?.decision;
        if (
          !requirement ||
          typeof requirement !== "object" ||
          Object.keys(requirement).some(
            (key) => !["decisionId", "choiceId", "artifacts"].includes(key),
          ) ||
          !decision ||
          reviewer === node ||
          seen.has(requirement.decisionId) ||
          !decision.choices.some((choice) => choice.id === requirement.choiceId)
        ) {
          report(
            "an approval must name an active prior Decision and its declared choice once",
          );
          continue;
        }
        seen.add(requirement.decisionId);
        if (
          !Array.isArray(requirement.artifacts) ||
          !requirement.artifacts.length ||
          requirement.artifacts.length > 32 ||
          new Set(requirement.artifacts).size !==
            requirement.artifacts.length ||
          requirement.artifacts.some(
            (id) =>
              !["run", "cycle"].includes(artifacts.get(id)?.lifetime ?? "") ||
              !decision.scope?.artifacts?.some(
                (entry) => entry.id === id && entry.required,
              ),
          )
        )
          report(
            `approval ${requirement.decisionId} requires declared Run or Cycle artifacts in the Decision's required scope`,
          );
      }
    }
  }
  return problems;
}

/** Uses the runtime's verified outcome for the decision currently being committed. */
export async function workflowApprovalBlockers(
  runRoot: string,
  protocol: WorkflowProtocol,
  nodeToStep: Record<string, string>,
  nodeId: string | null,
  runtime?: Readonly<WorkflowRuntimeState>,
  outcome?: Readonly<ActionOutcome>,
  explicitRequirements?: readonly WorkflowApprovalRequirement[],
): Promise<string[]> {
  const requirements =
    explicitRequirements ??
    protocol.nodes.find(({ id }) => id === nodeId)?.approvalRequirements;
  if (!requirements) return [];
  const current = currentWorkflowArtifactVersions(runtime);
  const superseded = supersededWorkflowAttempts(runtime);
  const versions = new Map(
    runtime?.artifactVersions.map((version) => [version.id, version]),
  );
  const visits = new Map(
    runtime?.visits
      .filter((visit) => !superseded.has(visit.attemptId))
      .map((visit) => [visit.stepId, visit.attemptId]),
  );
  if (runtime?.currentAttempt)
    visits.set(runtime.currentAttempt.stepId, runtime.currentAttempt.id);
  const receipts = new Map(
    runtime?.decisionReceipts
      .filter((receipt) => !superseded.has(receipt.attemptId))
      .map((receipt) => [receipt.decisionId, receipt]),
  );
  const blockers: string[] = [];
  for (const { decisionId, choiceId, artifacts } of requirements) {
    const latest =
      outcome?.kind === "decision" && outcome.decisionId === decisionId
        ? outcome
        : receipts.get(decisionId);
    if (
      !latest ||
      latest.choiceId !== choiceId ||
      !latest.nodeId ||
      latest.attemptId !== visits.get(nodeToStep[latest.nodeId])
    ) {
      blockers.push(
        `Approval required for ${nodeId}: ${decisionId} must record ${choiceId} in the current Attempt`,
      );
      continue;
    }
    for (const artifactId of artifacts) {
      const version = versions.get(current[artifactId]);
      const approved = latest.scope?.artifacts.find(
        ({ id }) => id === artifactId,
      );
      if (
        !version ||
        !approved ||
        approved.versionId !== version.id ||
        approved.contentHash !== version.contentHash ||
        version.producer.attemptId !==
          visits.get(nodeToStep[version.producer.nodeId])
      ) {
        blockers.push(
          `Approval required for ${nodeId}: ${decisionId} must cover the current ${artifactId}`,
        );
        continue;
      }
      try {
        await validateWorkflowArtifactVersion(runRoot, protocol, version);
      } catch (error) {
        blockers.push(
          `Approval required for ${nodeId}: ${artifactId} has changed (${(error as Error).message})`,
        );
      }
    }
  }
  return blockers;
}

export async function choiceEligibilityBlockers(
  runRoot: string,
  protocol: WorkflowProtocol,
  nodeToStep: Record<string, string>,
  nodeId: string,
  choice: WorkflowDecisionChoice,
  runtime?: Readonly<WorkflowRuntimeState>,
): Promise<string[]> {
  const rule = choice.eligibility;
  const intake = protocol.phaseHandoffs?.intake;
  const destination = choice.to ?? choice.target ?? choice.transition;
  if (
    intake &&
    runtime?.phaseStart?.entryPointId === intake.id &&
    destination &&
    intake.forbiddenReturns.includes(destination)
  )
    return ["Imported evidence must be corrected in a new source Run"];
  const allowance = remainingReturns(protocol, nodeId, choice.id, runtime);
  if (
    allowance !== undefined &&
    destination &&
    intake?.forbiddenReturns.includes(destination)
  ) {
    const fixed =
      protocol.nodes.find((item) => item.id === destination)?.nativeReopen
        ?.fixedArtifacts ?? [];
    const current = currentWorkflowArtifactVersions(runtime);
    if (fixed.some((id) => !current[id]))
      return ["Missing fixed upstream inputs"];
  }
  if (allowance !== undefined && allowance < 1)
    return [
      "Upstream return allowance exhausted for " +
        (choice.to ?? choice.target ?? choice.transition),
    ];
  if (!rule) return [];
  const blockers = await workflowApprovalBlockers(
    runRoot,
    protocol,
    nodeToStep,
    nodeId,
    runtime,
    undefined,
    rule.approvals,
  );
  const selected = currentWorkflowArtifactVersions(runtime);
  const superseded = supersededWorkflowAttempts(runtime);
  for (const condition of rule.outcomes) {
    const visit = runtime?.visits
      .slice()
      .reverse()
      .find(
        (entry) =>
          entry.stepId === nodeToStep[condition.nodeId] &&
          !superseded.has(entry.attemptId),
      );
    const latest = visit?.outcomes.at(-1);
    const producer = protocol.nodes.find(
      (node) => node.id === condition.nodeId,
    );
    const evidenceMatches = (condition.evidence ?? []).every((test) => {
      const declarations = evidenceDeclarations(protocol).filter(
        (field) =>
          field.evidenceId === test.field &&
          producer?.outputSchemas.includes(field.schemaId),
      );
      if (declarations.length !== 1) return false;
      const { value: record } = evidenceValue(
        latest?.evidence,
        declarations[0],
      );
      if (!record || typeof record !== "object" || Array.isArray(record))
        return false;
      return (
        (Object.hasOwn(record, test.key)
          ? (record as Record<string, unknown>)[test.key]
          : test.whenMissing) === test.equals
      );
    });
    if (
      !visit ||
      !latest ||
      latest.status !== "succeeded" ||
      !evidenceMatches ||
      Object.entries(condition.routing ?? {}).some(
        ([key, value]) => latest.routing?.[key] !== value,
      )
    ) {
      blockers.push(
        `Choice ${choice.id} requires a current successful outcome from ${condition.nodeId}`,
      );
      continue;
    }
    for (const artifactId of condition.artifacts ?? []) {
      const version = runtime?.artifactVersions.find(
        (candidate) => candidate.id === selected[artifactId],
      );
      if (
        !version ||
        version.producer.nodeId !== condition.nodeId ||
        version.producer.attemptId !== visit.attemptId ||
        version.producer.actionId !== latest.actionId ||
        latest.artifactVersions?.[artifactId] !== version.id
      ) {
        blockers.push(`Choice ${choice.id} requires the current ${artifactId}`);
        continue;
      }
      try {
        await validateWorkflowArtifactVersion(runRoot, protocol, version);
      } catch {
        blockers.push(
          `Choice ${choice.id} requires unchanged bytes for ${artifactId}`,
        );
      }
    }
  }
  return blockers;
}
