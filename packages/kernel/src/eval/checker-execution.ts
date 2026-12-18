import { promises as fs } from "node:fs";
import type { checkerCases } from "../factory/checker-outcomes.js";
import type {
  WorkflowCheckerCase,
  WorkflowCheckerObservation,
  WorkflowProtocol,
} from "../types.js";
import { requestCheckerCase } from "./checker-socket.js";
import {
  certificationProgress,
  isolatedCheckerCase,
  withCheckerBudget,
} from "./sandbox.js";

export type CheckerCase = ReturnType<typeof checkerCases>[number];

export function identity({
  nodeId,
  requirementId,
  outcome,
}: CheckerCase): WorkflowCheckerCase {
  return { nodeId, requirementId, outcomeId: outcome.id };
}

interface CheckerBatchOptions {
  packageRoot: string;
  protocol: WorkflowProtocol;
  generatedPackageHash: string;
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

function checkerTransport({ packageRoot, protocol }: CheckerBatchOptions) {
  const socket = process.env.BADGER_CHECKER_SOCKET;
  return (runner: string, args: [string, string, string]) =>
    socket
      ? requestCheckerCase(socket, packageRoot, protocol, runner, args)
      : isolatedCheckerCase(packageRoot, runner, args);
}

export async function executeCheckerBatch(
  options: CheckerBatchOptions,
  cases: readonly CheckerCase[],
  observationValid: (
    protocol: WorkflowProtocol,
    packageHash: string,
    entry: CheckerCase,
    observation: WorkflowCheckerObservation,
  ) => boolean,
) {
  const observations: WorkflowCheckerObservation[] = [];
  const failures: { expected: WorkflowCheckerCase; message: string }[] = [];
  if (!cases.length) return { observations, failures };

  const { protocol, generatedPackageHash } = options;
  const invoke = checkerTransport(options);
  await withCheckerBudget(async () => {
    for (const entry of cases) {
      await certificationProgress("runtime-certification");
      const expected = identity(entry);
      try {
        const { stdout } = await invoke(await checkerRunner(), [
          expected.nodeId,
          expected.requirementId,
          expected.outcomeId,
        ]);
        const [challenge, body, ...extra] = stdout.trim().split("\n");
        const { nonce, ...result } = JSON.parse(body);
        const observation = { ...result, ...expected, generatedPackageHash };
        if (
          !challenge ||
          nonce !== challenge ||
          extra.length ||
          !observationValid(protocol, generatedPackageHash, entry, observation)
        )
          throw new Error(
            "Expected the declared transition and exact current receipts",
          );
        observations.push(observation);
      } catch (error) {
        failures.push({
          expected,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  });
  return { observations, failures };
}
