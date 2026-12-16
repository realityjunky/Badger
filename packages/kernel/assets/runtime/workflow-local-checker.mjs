import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWorkflowRuntime,
  verifyWorkflowProtocol,
  verifyLocalCheckerResult,
  withCheckedLocalModule,
  withLocalReturnBudget,
} from "./workflow-runtime.mjs";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));

export async function runLocalChecker({
  target,
  requirementId,
  phase,
  input = {},
  host = {},
}) {
  assert(["dispatch", "verify"].includes(phase), "Choose dispatch or verify");
  const runtime = createWorkflowRuntime();
  const protocol = JSON.parse(
    await readFile(
      path.join(packageRoot, "reference/workflow-protocol.json"),
      "utf8",
    ),
  );
  const identity = await verifyWorkflowProtocol(protocol);
  const inspectRun = () => runtime.inspect(target);
  const run = await inspectRun();
  assert(
    run?.disposition === "continue" &&
      run.pendingAction?.type === "invoke_skill",
    "No current executable action",
  );
  assert.equal(
    run.execution.protocolHash,
    identity.protocolHash,
    "The installation differs from this Run",
  );
  assert.equal(
    run.execution.packageHash,
    identity.packageHash,
    "The installation differs from this Run",
  );
  const node = protocol.nodes.find(
    (candidate) => candidate.id === run.currentNode,
  );
  const guard = node?.guardrails.find(
    (item) =>
      item.verification && (item.verification.id ?? item.id) === requirementId,
  );
  const checker = guard?.verification?.localChecker;
  assert(
    checker,
    "No packaged local checker on the current Node for this requirement",
  );
  const freshRun = async () => {
    const current = await inspectRun();
    assert(
      current?.disposition === "continue" &&
        current.runId === run.runId &&
        current.pendingAction?.id === run.pendingAction.id &&
        current.revision === run.revision &&
        current.attemptId === run.attemptId,
      "The local checker action changed",
    );
    return current;
  };
  const roots = Object.fromEntries(
    run.receiptOutputs
      .filter((output) => output.root.name)
      .map((output) => [output.root.name, output.root.path]),
  );
  const args = {
    ...input,
    ...checker.parameters,
    ...roots,
    run,
    inspectRun: freshRun,
    inspectRunner: host.inspectRunner,
    authorizeRepair: host.authorizeRepair,
  };
  if (phase === "dispatch") {
    assert.equal(
      typeof host.executeNative,
      "function",
      "The installed native runner is required",
    );
    const executeNative = async (...values) => {
      await freshRun();
      return withLocalReturnBudget(target, run, args.operation, () =>
        host.executeNative(...values),
      );
    };
    if (checker.dispatch)
      return withCheckedLocalModule(packageRoot, checker, (helpers) =>
        helpers[checker.dispatch]({ ...args, executeNative }),
      );
    assert(
      checker.beforeNative && checker.resultArgument,
      "This checker has no native dispatch",
    );
    const permitted = await withCheckedLocalModule(
      packageRoot,
      checker,
      (helpers) => helpers[checker.beforeNative](args),
    );
    args[checker.resultArgument] = await executeNative(permitted);
  }
  await freshRun();
  if (host.inspectRunner) args.runner = await host.inspectRunner();
  const result = await verifyLocalCheckerResult(
    target,
    packageRoot,
    requirementId,
    args,
  );
  await freshRun();
  return result;
}

export async function submitLocalChecker({
  target,
  requirementId,
  input,
  summary,
  host,
}) {
  const runtime = createWorkflowRuntime();
  const run = await runtime.inspect(target);
  assert(
    run?.pendingAction && typeof summary === "string" && summary.trim(),
    "A pending action and completion summary are required",
  );
  const result = await runLocalChecker({
    target,
    requirementId,
    phase: "verify",
    input,
    host,
  });
  return runtime.submit(target, {
    kind: "machine",
    status: "succeeded",
    summary,
    runId: run.runId,
    revision: run.revision,
    actionId: run.pendingAction.id,
    attemptId: run.attemptId,
    cycleId: run.cycleId,
    nodeId: run.currentNode,
    execution: run.execution,
    artifacts: result.artifacts,
    evidence: result.evidence,
    routing: result.routing,
    verification: result.verification,
  });
}
