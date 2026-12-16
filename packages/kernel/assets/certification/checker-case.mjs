import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  createWorkflowRuntime,
  prepareWorkflowGateAnswer,
  validateWorkflowSubmission,
  withCheckedLocalModule,
} from "/package/scripts/workflow-runtime.mjs";
import {
  runLocalChecker,
  submitLocalChecker,
} from "/package/scripts/workflow-local-checker.mjs";

const [nodeId, requirementId, outcomeId] = process.argv.slice(1);
const protocol = JSON.parse(
  await readFile("/package/reference/workflow-protocol.json", "utf8"),
);
const node = protocol.nodes.find((item) => item.id === nodeId);
const checker = node.guardrails.find(
  (item) =>
    item.verification && (item.verification.id ?? item.id) === requirementId,
).verification.localChecker;
const outcome = checker.outcomes.find((item) => item.id === outcomeId);
const target = "/tmp/run";
const runtime = createWorkflowRuntime();
const roots = {};
for (const [index, root] of (
  await runtime.startRequirements(protocol)
).externalRoots.entries()) {
  roots[root.name] = "/tmp/output-" + index;
  await mkdir(roots[root.name]);
}
let run = await runtime.start({
  protocol,
  runRoot: target,
  runId: "certification",
  externalRoots: roots,
});
const transitions = [];
const nonce = randomUUID();
const write = process.stdout.write.bind(process.stdout);
write(nonce + "\n");

function identity() {
  return {
    runId: run.runId,
    actionId: run.pendingAction.id,
    revision: run.revision,
    nodeId: run.currentNode,
    attemptId: run.attemptId,
    cycleId: run.cycleId,
    execution: run.execution,
  };
}

async function localStep(sample, requirement, testing) {
  const local = requirement.verification.localChecker;
  const id = requirement.verification.id ?? requirement.id;
  const native = Boolean(local.beforeNative || local.dispatch);
  let effects = 0;
  const interrupted = new Error(
    "Interrupted after the synthetic native effect",
  );
  let nativeReceiptHash = null;
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const saved = "/tmp/receipt-" + run.revision;
  let input = sample.input ?? {};
  const host = {
    inspectRunner: sample.inspectRunner,
    authorizeRepair: sample.authorizeRepair,
    async executeNative(...args) {
      assert.equal(++effects, 1, "Repeated native effect");
      const result = await sample.executeNative(...args);
      const bytes = JSON.stringify(result);
      assert(
        result != null && bytes !== undefined,
        "Missing synthetic native receipt",
      );
      nativeReceiptHash = digest(bytes);
      await writeFile(saved, bytes, { flag: "wx" });
      if (testing) throw interrupted;
      return result;
    },
  };
  const args = { target, requirementId: id, host };
  if (native) {
    if (testing) {
      assert(
        sample.staleInput,
        "The native fixture requires a stale authorization case",
      );
      await assert.rejects(
        runLocalChecker({
          ...args,
          phase: "dispatch",
          input: { ...input, ...sample.staleInput },
        }),
        "The checker accepted stale authorization",
      );
      assert.equal(
        effects,
        0,
        "Stale authorization reached the native operation",
      );
    }
    const dispatch = runLocalChecker({ ...args, phase: "dispatch", input });
    if (testing)
      await assert.rejects(
        dispatch,
        (error) => error === interrupted,
        "Dispatch must stop immediately after the synthetic effect",
      );
    else await dispatch;
    assert.equal(effects, 1, "Expected a single synthetic native effect");
    const resumed = await createWorkflowRuntime().recover(target);
    assert.equal(resumed.revision, run.revision);
    assert.equal(resumed.runId, run.runId);
    assert.deepEqual(resumed.execution, run.execution);
    assert.deepEqual(resumed.verificationReceipts, run.verificationReceipts);
    assert.equal(resumed.attemptId, run.attemptId);
    assert.equal(resumed.pendingAction?.id, run.pendingAction.id);
    const bytes = await readFile(saved, "utf8");
    assert.equal(
      digest(bytes),
      nativeReceiptHash,
      "Saved native receipt changed",
    );
    const retained = JSON.parse(bytes);
    input = local.resultArgument
      ? { ...input, [local.resultArgument]: retained }
      : await sample.resume(structuredClone(retained));
    if (testing) {
      const key =
        local.resultArgument ??
        sample.receiptArgument ??
        Object.keys(input).find((name) =>
          isDeepStrictEqual(input[name], retained),
        );
      assert(
        key && Object.hasOwn(input, key),
        "Retry must supply the retained native receipt",
      );
      assert.deepEqual(
        input[key],
        retained,
        "Retry replaced the original native receipt",
      );
      const missing = { ...input };
      delete missing[key];
      await assert.rejects(
        runLocalChecker({ ...args, phase: "verify", input: missing }),
        "Checker accepted a missing native receipt",
      );
      const changed = sample.changedReceipt ?? {
        attemptId: run.attemptId + "-other",
      };
      assert.notDeepEqual(changed, retained);
      await assert.rejects(
        runLocalChecker({
          ...args,
          phase: "verify",
          input: { ...input, [key]: changed },
        }),
        "Checker accepted a changed native receipt",
      );
      assert(
        !Object.hasOwn(sample.staleInput, key),
        "Stale approval must leave the receipt unchanged",
      );
    }
  }
  if (testing) {
    if (sample.staleInput) {
      const stale = { ...input, ...sample.staleInput };
      assert.notDeepEqual(
        stale,
        input,
        "Stale authorization must differ from current input",
      );
      await assert.rejects(
        runLocalChecker({ ...args, phase: "verify", input: stale }),
        "Checker accepted stale authorization on retry",
      );
    }
    const result = await runLocalChecker({ ...args, phase: "verify", input });
    const submission = {
      ...identity(),
      kind: "machine",
      status: "succeeded",
      summary: "Certify completion",
      artifacts: result.artifacts,
      evidence: result.evidence,
      routing: result.routing,
      verification: result.verification,
    };
    const valid = await validateWorkflowSubmission(target, submission);
    assert.equal(valid.disposition, "continue", valid.blockers.join(", "));
    const changed = await validateWorkflowSubmission(target, {
      ...submission,
      evidence: {
        ...submission.evidence,
        checkerOutcome: outcomeId + "-changed",
      },
    });
    assert(
      changed.findings.some(
        (item) => item.code === "verification-receipt-invalid",
      ),
      "Changed evidence did not invalidate verification",
    );
    const stale = await validateWorkflowSubmission(target, {
      ...submission,
      attemptId: run.attemptId + "-other",
    });
    assert.equal(
      stale.disposition,
      "blocked",
      "A different Attempt was accepted",
    );
    assert(
      stale.findings.some(
        (item) => item.code === "verification-receipt-invalid",
      ),
    );
    assert.equal((await runtime.inspect(target)).revision, run.revision);
  }
  const after = await submitLocalChecker({
    ...args,
    input,
    summary: "Certify completion",
  });
  assert.equal(effects, native ? 1 : 0);
  if (native) assert.equal(digest(await readFile(saved)), nativeReceiptHash);
  return { after, effects, nativeReceiptHash };
}

await withCheckedLocalModule("/package", checker, async (helpers) => {
  assert.equal(
    typeof helpers[outcome.fixture],
    "function",
    "Missing execution fixture " + outcome.fixture + " in " + checker.path,
  );
  for (;;) {
    assert(
      run.pendingAction && run.disposition !== "blocked",
      "Cannot reach " + nodeId,
    );
    const current = protocol.nodes.find((item) => item.id === run.currentNode);
    const sample = await helpers[outcome.fixture]({
      outcome: outcomeId,
      nodeId,
      run: structuredClone(run),
      roots: { ...roots },
      runRoot: target,
    });
    const testing = run.currentNode === nodeId && !sample.preliminary;
    const local = current.guardrails.find(
      (guard) => guard.verification?.localChecker,
    );
    let after, effects, nativeReceiptHash;
    if (local) {
      ({ after, effects, nativeReceiptHash } = await localStep(
        sample,
        local,
        testing,
      ));
    } else {
      const submission = sample.answer
        ? prepareWorkflowGateAnswer(run, sample.answer, sample.reviewer)
        : {
            ...sample.submission,
            ...identity(),
            kind: "machine",
            status: "succeeded",
            summary: "Synthetic prerequisite",
          };
      after = await runtime.submit(target, submission);
    }
    assert.notEqual(after.disposition, "blocked", after.blockers.join(", "));
    assert.equal(after.revision, run.revision + 1, "Expected one transition");
    const next = after.disposition === "done" ? null : after.currentNode;
    const visit = after.visits.find((item) => item.attemptId === run.attemptId);
    const recorded =
      visit?.outcomes.filter(
        (item) =>
          item.actionId === run.pendingAction.id && item.status === "succeeded",
      ) ?? [];
    assert.equal(
      recorded.length,
      1,
      "Expected one recorded successful outcome",
    );
    const routing = recorded[0].routing;
    transitions.push({
      from: run.currentNode,
      to: next,
      ...(routing && Object.keys(routing).length ? { routing } : {}),
    });
    if (testing) {
      assert.equal(next, outcome.next, "Wrong destination");
      assert.equal(after.disposition === "done", outcome.next === null);
      const reloaded = await createWorkflowRuntime().recover(target);
      assert.equal(reloaded.revision, after.revision);
      assert.equal(reloaded.currentNode, after.currentNode);
      assert.deepEqual(reloaded.execution, run.execution);
      const receipts = reloaded.verificationReceipts.filter(
        (receipt) =>
          receipt.requirementId === requirementId &&
          receipt.attemptId === run.attemptId &&
          receipt.actionId === run.pendingAction.id &&
          receipt.status === "passed" &&
          receipt.verifierSubject === "sha256:" + checker.sha256 &&
          receipt.provider === "package-local",
      );
      assert.equal(
        receipts.length,
        1,
        "Expected a current passing local Verification Receipt",
      );
      const projection = await runtime.projectState(target);
      const actual =
        projection.evidence[nodeId]?.checkerOutcome ??
        (checker.outcomes.length === 1 ? outcomeId : null);
      assert.equal(actual, outcomeId, "Wrong checker outcome");
      const artifacts = projection.artifactReceipts
        .filter(
          (item) =>
            item.producer.attemptId === run.attemptId &&
            item.producer.actionId === run.pendingAction.id,
        )
        .map((item) => ({ id: item.artifactId, sha256: item.sha256 }));
      write(
        JSON.stringify({
          nonce,
          transitions,
          effects,
          nativeReceiptHash,
          missingReceiptRejected: effects === 1,
          changedReceiptRejected: effects === 1,
          fromRevision: run.revision,
          toRevision: after.revision,
          artifacts,
          receiptHash: receipts[0].receiptHash,
          recoveryChecked: effects === 1,
          staleAuthorizationRejected: Boolean(sample.staleInput),
          changedEvidenceRejected: true,
          wrongAttemptRejected: true,
        }) + "\n",
      );
      break;
    }
    run = after;
  }
});
