import type { WorkflowRuntimeState } from "../engine/types.js";
import type {
  WorkflowProtocol,
  WorkflowDecisionReceipt,
  NodeProtocol,
  WorkflowReturnCheckpoint,
} from "../types.js";

type ReturnRecord = NonNullable<WorkflowDecisionReceipt["upstreamReturn"]>;

export function supersededWorkflowAttempts(
  runtime?: Readonly<WorkflowRuntimeState>,
) {
  return new Set(
    runtime?.decisionReceipts.flatMap(
      (receipt) => receipt.upstreamReturn?.supersededAttempts ?? [],
    ) ?? [],
  );
}

function downstream(protocol: WorkflowProtocol, start: string) {
  const reachable = new Set<string>();
  const pending = [start];
  while (pending.length) {
    const current = pending.pop()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    const outgoing = protocol.edges.filter(
      (edge) => edge.from === current && edge.condition === "success",
    );
    if (outgoing.length) {
      for (const edge of outgoing)
        if (edge.to && edge.maxReturns === undefined) pending.push(edge.to);
    } else {
      const node = protocol.nodes.find((candidate) => candidate.id === current);
      for (const choice of node?.decision?.choices ?? []) {
        const target = choice.to ?? choice.target ?? choice.transition;
        if (target) pending.push(target);
      }
    }
  }
  return reachable;
}

export function returnEdge(
  protocol: WorkflowProtocol,
  nodeId: string,
  choiceId: string,
) {
  const choice = protocol.nodes
    .find((node) => node.id === nodeId)
    ?.decision?.choices.find((item) => item.id === choiceId);
  const destination = choice?.to ?? choice?.target ?? choice?.transition;
  return protocol.edges.find(
    (edge) =>
      edge.from === nodeId &&
      edge.to === destination &&
      edge.maxReturns !== undefined,
  );
}

export function remainingReturns(
  protocol: WorkflowProtocol,
  nodeId: string,
  choiceId: string,
  runtime?: Readonly<WorkflowRuntimeState>,
) {
  const edge = returnEdge(protocol, nodeId, choiceId);
  if (!edge) return undefined;
  return (
    edge.maxReturns! -
    (runtime?.decisionReceipts.filter(
      (receipt) => receipt.upstreamReturn?.destination === edge.to,
    ).length ?? 0)
  );
}

export function upstreamReturnRecord(
  protocol: WorkflowProtocol,
  nodeToStep: Record<string, string>,
  runtime: Readonly<WorkflowRuntimeState>,
  nodeId: string,
  choiceId: string,
): ReturnRecord | undefined {
  const edge = returnEdge(protocol, nodeId, choiceId);
  if (!edge?.to) return undefined;
  const remaining = remainingReturns(protocol, nodeId, choiceId, runtime)!;
  if (remaining < 1)
    throw new Error("Upstream return allowance exhausted for " + edge.to);
  const affected = new Set(
    [...downstream(protocol, edge.to)].map((node) => nodeToStep[node]),
  );
  const superseded = supersededWorkflowAttempts(runtime);
  const origin = protocol.nodes.find(
    (node) => node.returnCheckpoint?.gate === nodeId,
  );
  let spent: Record<string, number> | undefined;
  if (origin?.returnCheckpoint?.budget) {
    const sourceVisit = [...runtime.visits]
      .reverse()
      .find(
        (visit) =>
          visit.stepId === nodeToStep[origin.id] &&
          !superseded.has(visit.attemptId),
      );
    const source = sourceVisit?.outcomes.at(-1);
    const usage = source?.evidence?.["upstream-budget"];
    if (
      !recoveryCheckpoint(origin, source?.routing) ||
      !usage ||
      typeof usage !== "object" ||
      Array.isArray(usage)
    )
      throw new Error(
        "The current return checkpoint has no measured operation budget",
      );
    spent = Object.fromEntries(
      origin.returnCheckpoint.budget.counters.map((counter) => {
        const count = (usage as Record<string, unknown>)[counter.id];
        if (
          typeof count !== "number" ||
          !Number.isSafeInteger(count) ||
          count < 0
        )
          throw new Error("Invalid checkpoint operation count");
        return [counter.id, count];
      }),
    );
  }
  return {
    destination: edge.to,
    remaining: remaining - 1,
    supersededAttempts: runtime.visits
      .filter(
        (visit) =>
          affected.has(visit.stepId) && !superseded.has(visit.attemptId),
      )
      .map((visit) => visit.attemptId),
    ...(spent && { spent }),
  };
}

export function validateUpstreamReturns(protocol: WorkflowProtocol) {
  const edges = protocol.edges.filter((edge) => edge.maxReturns !== undefined);
  for (const node of protocol.nodes) {
    const native = node.nativeReopen;
    if (!native) continue;
    const pathIsSafe = (file: unknown) =>
      typeof file === "string" &&
      file.length <= 512 &&
      file
        .split("/")
        .every((segment) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/u.test(segment));
    if (
      !edges.some((edge) => edge.to === node.id) ||
      !/^[a-f0-9]{64}$/u.test(native.skillHash) ||
      !pathIsSafe(native.entrypoint) ||
      !native.entrypoint.endsWith(".py") ||
      !protocol.outputSchemas.some((schema) =>
        Object.hasOwn(schema.externalRoots ?? {}, native.root),
      ) ||
      !Array.isArray(native.absentPaths) ||
      !native.absentPaths.length ||
      native.absentPaths.length > 64 ||
      !native.absentPaths.every(pathIsSafe) ||
      (native.fixedArtifacts !== undefined &&
        (!Array.isArray(native.fixedArtifacts) ||
          native.fixedArtifacts.length > 32 ||
          native.fixedArtifacts.some(
            (id) =>
              !protocol.outputSchemas.some(
                (schema) =>
                  node.outputSchemas.includes(schema.id) &&
                  schema.artifacts.some(
                    (artifact) =>
                      artifact.required && id === schema.id + "." + artifact.id,
                  ),
              ) ||
              edges.some(
                (edge) =>
                  edge.to === node.id &&
                  !protocol.nodes
                    .find((source) => source.id === edge.from)
                    ?.decision?.scope?.artifacts?.some(
                      (ref) =>
                        ref.id === id &&
                        (ref.required ||
                          protocol.phaseHandoffs?.intake.forbiddenReturns.includes(
                            node.id,
                          )),
                    ),
              ),
          ))) ||
      !pathIsSafe(native.settings?.path) ||
      !Array.isArray(native.settings.flags) ||
      !native.settings.flags.every(
        (flag) =>
          typeof flag === "string" && /^[A-Za-z][A-Za-z0-9_-]*$/u.test(flag),
      )
    )
      throw new Error(
        "A native reopen needs a bounded return, pinned entry point and declared episode state: " +
          node.id,
      );
  }
  if (!edges.length) return;
  if (
    !protocol.capabilities?.features.includes("bounded-returns") ||
    !protocol.capabilities.features.includes("versioned-artifacts")
  )
    throw new Error(
      "Upstream returns require bounded-returns and versioned-artifacts",
    );
  const perDestination = new Map<string, number>();
  for (const edge of edges) {
    const source = protocol.nodes.find(
      (node) => node.id === edge.from && !node.disabled,
    );
    const decision = source?.decision;
    const choice = decision?.choices.find(
      (item) => (item.to ?? item.target ?? item.transition) === edge.to,
    );
    if (
      edge.condition !== "success" ||
      !edge.to ||
      edge.to === edge.from ||
      !Number.isSafeInteger(edge.maxReturns) ||
      edge.maxReturns! < 1 ||
      !choice ||
      !decision?.scope?.artifacts?.some((item) => item.required) ||
      !decision.rationale?.required ||
      !(choice.inputs ?? decision.inputs)?.fields.some(
        (field) =>
          field.id === "new-scope" && field.type === "string" && field.required,
      ) ||
      !(
        decision.reviewer?.authorities?.length ||
        decision.reviewer?.subjects?.length
      ) ||
      !downstream(protocol, edge.to).has(edge.from)
    )
      throw new Error(
        "A bounded upstream return needs a scoped reviewer Decision, rationale, new scope and an upstream destination",
      );
    if (
      perDestination.has(edge.to) &&
      perDestination.get(edge.to) !== edge.maxReturns
    )
      throw new Error(
        "All upstream returns to " + edge.to + " must share the same allowance",
      );
    perDestination.set(edge.to, edge.maxReturns!);
  }
}

export function recoveryCheckpoint(
  node: NodeProtocol | undefined,
  routing?: Record<string, string>,
) {
  const checkpoint = node?.returnCheckpoint;
  return checkpoint &&
    routing?.[checkpoint.when.field] === checkpoint.when.equals
    ? checkpoint
    : undefined;
}

export function checkpointProtocol(
  protocol: WorkflowProtocol,
  nodeId: string,
  checkpoint: WorkflowReturnCheckpoint,
): WorkflowProtocol {
  return {
    ...protocol,
    nodes: protocol.nodes.map((node) =>
      node.id !== nodeId
        ? node
        : {
            ...node,
            outputSchemas: [checkpoint.outputSchema],
            guardrails: [],
            requiredSkillCalls: [],
            augmentations: [],
          },
    ),
  };
}

export function validateReturnCheckpoints(protocol: WorkflowProtocol) {
  for (const node of protocol.nodes) {
    const checkpoint = node.returnCheckpoint;
    if (!checkpoint) continue;
    const schema = protocol.outputSchemas.find(
      (item) => item.id === checkpoint.outputSchema,
    );
    const gate = protocol.nodes.find(
      (item) => item.id === checkpoint.gate && !item.disabled,
    )?.decision;
    const outgoing = protocol.edges.filter(
      (edge) => edge.from === node.id && edge.condition === "success",
    );
    const matching = outgoing.filter(
      (edge) =>
        edge.when &&
        !Array.isArray(edge.when) &&
        typeof edge.when === "object" &&
        "field" in edge.when &&
        edge.when.field === checkpoint.when?.field &&
        edge.when.equals === checkpoint.when?.equals,
    );
    if (
      !schema ||
      node.kind === "decision" ||
      !gate ||
      !gate.choices.length ||
      !gate.choices.every((choice) =>
        returnEdge(protocol, checkpoint.gate, choice.id),
      ) ||
      !protocol.capabilities?.features.includes("bounded-returns") ||
      matching.length !== 1 ||
      matching[0].to !== checkpoint.gate ||
      node.outputSchemas.includes(checkpoint.outputSchema) ||
      !schema.artifacts.length ||
      !schema.artifacts.every(
        (artifact) =>
          artifact.required &&
          artifact.lifetime === "run" &&
          gate.scope?.artifacts?.some(
            (ref) => ref.required && ref.id === schema.id + "." + artifact.id,
          ),
      )
    )
      throw new Error(
        "An upstream checkpoint must bind its current artifacts to a human return gate and a unique conditional transition",
      );
    const trigger = checkpoint.trigger;
    if (
      trigger &&
      (!schema.artifacts.some(
        (item) => schema.id + "." + item.id === trigger.artifact,
      ) ||
        !schema.artifacts.some(
          (item) => schema.id + "." + item.id === trigger.logArtifact,
        ) ||
        !trigger.resultKey ||
        !trigger.passedKey ||
        (trigger.runnerChange &&
          (!schema.artifacts
            .find((item) => schema.id + "." + item.id === trigger.artifact)
            ?.paths.includes(trigger.runnerChange.path) ||
            !protocol.outputSchemas.some((output) =>
              output.artifacts.some(
                (item) =>
                  output.id + "." + item.id ===
                  trigger.runnerChange!.scopeArtifact,
              ),
            ))))
    )
      throw new Error(
        "An upstream checkpoint trigger must name declared report, log and scope artifacts",
      );
    const budget = checkpoint.budget;
    if (!budget) continue;
    const log = schema.artifacts.find(
      (artifact) => schema.id + "." + artifact.id === budget.logArtifact,
    );
    const policy = protocol.nodes.find(
      (item) => item.decision?.id === budget.decisionId,
    )?.decision;
    const scopes = policy?.choices.flatMap(
      (choice) =>
        (choice.inputs ?? policy.inputs)?.fields.find(
          (field) => field.id === budget.scopeInput && field.required,
        )?.values ?? [],
    );
    if (
      !log ||
      log.kind !== "file" ||
      log.paths.length !== 1 ||
      /[*?]/u.test(log.paths[0]) ||
      !scopes?.length ||
      !Array.isArray(budget.counters) ||
      !budget.counters.length ||
      budget.counters.length > 16 ||
      new Set(budget.counters.map((counter) => counter.id)).size !==
        budget.counters.length ||
      budget.counters.some(
        (counter) =>
          !counter.id ||
          !Array.isArray(counter.present) ||
          !counter.present.length ||
          !Array.isArray(counter.absent) ||
          !Array.isArray(counter.operations) ||
          !counter.operations.length ||
          !counter.limits ||
          scopes.some(
            (scope) =>
              typeof scope !== "string" ||
              !Number.isSafeInteger(counter.limits[scope]) ||
              counter.limits[scope] < 1,
          ),
      )
    )
      throw new Error(
        "Upstream checkpoint requires a versioned log and a finite budget for each approved scope",
      );
  }
}
