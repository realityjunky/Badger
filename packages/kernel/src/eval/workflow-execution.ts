import { promises as fs } from "node:fs";
import type {
  WorkflowCheckerCase,
  WorkflowCheckerObservation,
  WorkflowExecutionEvidence,
  WorkflowProtocol,
} from "../types.js";
import {
  checkerCases,
  checkerEvidenceProblems,
} from "../factory/checker-outcomes.js";
import { canonicalJson, hashDirectory } from "../util.js";
import {
  resolveWorkflowTransition,
  transitionsFrom,
} from "../workflow-runtime/routing.js";
import {
  certificationProgress,
  isolatedCheckerCase,
  withCheckerBudget,
} from "./sandbox.js";
import { requestCheckerCase } from "./checker-socket.js";

type CheckerCase = ReturnType<typeof checkerCases>[number];

function identity({
  nodeId,
  requirementId,
  outcome,
}: CheckerCase): WorkflowCheckerCase {
  return { nodeId, requirementId, outcomeId: outcome.id };
}

function sameCase(item: WorkflowCheckerCase, expected: CheckerCase) {
  return (
    item.nodeId === expected.nodeId &&
    item.requirementId === expected.requirementId &&
    item.outcomeId === expected.outcome.id
  );
}

function observedEdge(
  protocol: WorkflowProtocol,
  step: WorkflowCheckerObservation["transitions"][number],
) {
  if (protocol.nodes.find((node) => node.id === step.from)?.decision)
    return transitionsFrom(protocol, step.from).find(
      (edge) => edge.to === step.to,
    );
  const edge = resolveWorkflowTransition(protocol, step.from, {
    actionId: "certification",
    status: "succeeded",
    summary: "Observed completion",
    routing: step.routing,
  }).transition;
  return edge.to === step.to ? edge : undefined;
}

function observationValid(
  protocol: WorkflowProtocol,
  packageHash: string,
  expected: CheckerCase,
  observed: WorkflowCheckerObservation,
) {
  const { checker, outcome, nodeId } = expected;
  const native = Boolean(checker.beforeNative || checker.dispatch);
  const hash = /^[a-f0-9]{64}$/u;
  const receipts = protocol.outputSchemas
    .flatMap((schema) =>
      schema.artifacts
        .filter((artifact) => artifact.verification === "receipt")
        .map((artifact) => schema.id + "." + artifact.id),
    )
    .filter((id) => outcome.artifacts.includes(id));
  const last = observed.transitions.at(-1);
  return (
    observed.generatedPackageHash === packageHash &&
    observed.transitions[0]?.from ===
      protocol.nodes.find((node) => !node.disabled)?.id &&
    observed.fromRevision === observed.transitions.length - 1 &&
    observed.toRevision === observed.fromRevision + 1 &&
    last?.from === nodeId &&
    canonicalJson(last.routing ?? {}) ===
      canonicalJson(outcome.routing ?? {}) &&
    last.to === outcome.next &&
    observed.transitions.every(
      (step, index) =>
        (index === 0 || observed.transitions[index - 1].to === step.from) &&
        Boolean(observedEdge(protocol, step)),
    ) &&
    hash.test(observed.receiptHash) &&
    observed.artifacts.every((item) => hash.test(item.sha256)) &&
    canonicalJson(observed.artifacts.map(({ id }) => id).sort()) ===
      canonicalJson(receipts.sort()) &&
    observed.effects === Number(native) &&
    (native
      ? observed.staleAuthorizationRejected === true &&
        hash.test(observed.nativeReceiptHash ?? "")
      : observed.nativeReceiptHash === null) &&
    observed.missingReceiptRejected === native &&
    observed.changedReceiptRejected === native &&
    observed.recoveryChecked === native &&
    observed.changedEvidenceRejected === true &&
    observed.wrongAttemptRejected === true
  );
}

function coverage(
  protocol: WorkflowProtocol,
  generatedPackageHash: string,
  observations: WorkflowCheckerObservation[],
): WorkflowExecutionEvidence {
  const declaredNodes = protocol.nodes
    .filter((item) => !item.disabled)
    .map((item) => item.id);
  const tested = new Set(
    observations.flatMap((item) => item.transitions.map(({ from }) => from)),
  );
  const cases = checkerCases(protocol);
  const testedRoutes = new Set(
    observations.flatMap((item) =>
      item.transitions.map((step) =>
        canonicalJson(observedEdge(protocol, step)),
      ),
    ),
  );
  const untestedRoutes = declaredNodes
    .flatMap((id) => transitionsFrom(protocol, id))
    .filter((edge) => !testedRoutes.has(canonicalJson(edge)));
  const untestedOutcomes = cases
    .filter((entry) => !observations.some((item) => sameCase(item, entry)))
    .map(identity);
  return {
    contractVersion: 2,
    generatedPackageHash,
    declaredNodes,
    declaredOutcomes: cases.map((entry) => ({
      ...identity(entry),
      next: entry.outcome.next,
      routing: entry.outcome.routing ?? {},
      bindings: entry.bindings,
    })),
    untestedRoutes,
    observations,
    untestedOutcomes,
    untestedNodes: declaredNodes.filter((id) => !tested.has(id)),
    status: untestedOutcomes.length
      ? "failed"
      : cases.length
        ? "certified"
        : "no-local-checkers",
  };
}

export function workflowExecutionBlockers(
  protocol: WorkflowProtocol,
  hash: string,
  evidence: WorkflowExecutionEvidence | undefined,
): string[] {
  const problems = checkerEvidenceProblems(protocol);
  if (problems.length) return problems;
  const cases = checkerCases(protocol);
  if (!cases.length) return [];
  if (!evidence || evidence.generatedPackageHash !== hash)
    return [
      "Missing or stale workflow execution evidence for the current package",
    ];
  if (
    evidence.status !== "certified" ||
    cases.length !== evidence.observations.length ||
    canonicalJson(coverage(protocol, hash, evidence.observations)) !==
      canonicalJson(evidence) ||
    cases.some((entry) => {
      const match = evidence.observations.find((item) => sameCase(item, entry));
      return !match || !observationValid(protocol, hash, entry, match);
    })
  )
    return [
      "Workflow execution evidence is incomplete for the declared checker outcomes",
    ];
  return [];
}

async function checkerRunner() {
  const relative = "../../assets/certification/checker-case.mjs";
  try {
    return await fs.readFile(new URL(relative, import.meta.url), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return fs.readFile(new URL("../" + relative, import.meta.url), "utf8");
  }
}

export async function certifyWorkflowExecution(options: {
  packageRoot: string;
  protocol: WorkflowProtocol;
  generatedPackageHash: string;
}) {
  const { packageRoot, protocol, generatedPackageHash } = options;
  const observations: WorkflowCheckerObservation[] = [];
  const blockers = checkerEvidenceProblems(protocol);
  if (
    checkerCases(protocol).length &&
    (await hashDirectory(packageRoot)) !== generatedPackageHash
  )
    blockers.push(
      "Workflow execution package hash changed before certification",
    );
  const cases = blockers.length ? [] : checkerCases(protocol);
  if (cases.length)
    await withCheckerBudget(async () => {
      for (const entry of cases) {
        await certificationProgress("runtime-certification");
        const expected = identity(entry);
        try {
          const runner = await checkerRunner();
          const args = [
            expected.nodeId,
            expected.requirementId,
            expected.outcomeId,
          ];
          const socket = process.env.BADGER_CHECKER_SOCKET;
          const { stdout } = socket
            ? await requestCheckerCase(
                socket,
                packageRoot,
                protocol,
                runner,
                args,
              )
            : await isolatedCheckerCase(packageRoot, runner, args);
          const [challenge, body, ...extra] = stdout.trim().split("\n");
          const { nonce, ...result } = JSON.parse(body);
          const observation = { ...result, ...expected, generatedPackageHash };
          if (
            !challenge ||
            nonce !== challenge ||
            extra.length ||
            !observationValid(
              protocol,
              generatedPackageHash,
              entry,
              observation,
            )
          )
            throw new Error(
              "Expected the declared transition and exact current receipts",
            );
          observations.push(observation);
        } catch (error) {
          blockers.push(
            `Node ${expected.nodeId}, outcome ${expected.outcomeId} failed workflow execution: ${(error as Error).message}`,
          );
        }
      }
    });
  if (
    cases.length &&
    (await hashDirectory(packageRoot)) !== generatedPackageHash
  )
    blockers.push(
      "Workflow execution package hash changed during certification",
    );
  const evidence = coverage(protocol, generatedPackageHash, observations);
  if (blockers.length) evidence.status = "failed";
  return { evidence, blockers };
}
