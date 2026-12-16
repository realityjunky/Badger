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
import { canonicalJson } from "../util.js";
import { certificationProgress, isolatedCheckerCase } from "./sandbox.js";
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

function observationValid(
  protocol: WorkflowProtocol,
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
    last?.from === nodeId &&
    last.to === outcome.next &&
    observed.transitions.every(
      ({ from, to }, index) =>
        (index === 0 || observed.transitions[index - 1].to === from) &&
        protocol.edges.some(
          (edge) =>
            edge.condition === "success" &&
            edge.from === from &&
            edge.to === to,
        ),
    ) &&
    hash.test(observed.receiptHash) &&
    observed.artifacts.every((item) => hash.test(item.sha256)) &&
    canonicalJson(observed.artifacts.map(({ id }) => id).sort()) ===
      canonicalJson(receipts.sort()) &&
    observed.effects === Number(native) &&
    observed.staleAuthorizationRejected === native &&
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
  const untestedOutcomes = cases
    .filter((entry) => !observations.some((item) => sameCase(item, entry)))
    .map(identity);
  return {
    generatedPackageHash,
    declaredNodes,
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
      return !match || !observationValid(protocol, entry, match);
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
  const cases = blockers.length ? [] : checkerCases(protocol);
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
        ? await requestCheckerCase(socket, packageRoot, protocol, runner, args)
        : await isolatedCheckerCase(packageRoot, runner, args);
      const [challenge, body, ...extra] = stdout.trim().split("\n");
      const { nonce, ...result } = JSON.parse(body);
      const observation = { ...result, ...expected };
      if (
        !challenge ||
        nonce !== challenge ||
        extra.length ||
        !observationValid(protocol, entry, observation)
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
  const evidence = coverage(protocol, generatedPackageHash, observations);
  if (blockers.length) evidence.status = "failed";
  return { evidence, blockers };
}
