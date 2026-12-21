#!/usr/bin/env node

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWorkflowRuntime,
  reopenWorkflowStage,
  requestWorkflowUpstreamReview,
  previewWorkflowFinalization,
  projectWorkflowState,
  readWorkflowRunReport,
  workflowRuntimeReportEnvelope,
  writeWorkflowStateProjection,
} from "./workflow-runtime.mjs";

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const protocolPath = path.join(
  packageRoot,
  "reference",
  "workflow-protocol.json",
);

function requiredOptionValue(argv, index, option) {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${option} requires a value.`);
  }
  return value;
}

// The host binds each declared external root to a directory for this Run.
function parseExternalRoot(value, externalRoots) {
  const separator = value.indexOf("=");
  const name = separator > 0 ? value.slice(0, separator) : "";
  const directory = separator > 0 ? value.slice(separator + 1) : "";
  if (!name || !directory) {
    throw new Error("--external-root requires <name>=<directory>.");
  }
  if (Object.hasOwn(externalRoots, name)) {
    throw new Error(`--external-root ${name} is given more than once.`);
  }
  externalRoots[name] = path.resolve(directory);
}

function parseArguments(argv) {
  const positionals = [];
  const options = { confirmations: [], externalRoots: {} };
  let positionalOnly = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (positionalOnly) {
      positionals.push(argument);
      continue;
    }
    if (argument === "--") {
      positionalOnly = true;
      continue;
    }
    if (argument === "--json") {
      options.json = true;
      continue;
    }
    if (argument === "--rebuild") {
      options.rebuild = true;
      continue;
    }
    if (argument === "--rollback-finalization") {
      options.rollbackFinalization = true;
      continue;
    }
    if (argument === "--confirm") {
      options.confirmations.push(requiredOptionValue(argv, index, "--confirm"));
      index += 1;
      continue;
    }
    if (argument === "--external-root") {
      parseExternalRoot(
        requiredOptionValue(argv, index, "--external-root"),
        options.externalRoots,
      );
      index += 1;
      continue;
    }
    if (argument === "--response") {
      options.response = requiredOptionValue(argv, index, "--response");
      index += 1;
      continue;
    }
    if (
      argument === "--run-root" ||
      argument === "--project" ||
      argument === "--run-id"
    ) {
      options[argument.slice(2).replaceAll("-", "")] = requiredOptionValue(
        argv,
        index,
        argument,
      );
      index += 1;
      continue;
    }
    if (argument.startsWith("-")) {
      throw new Error(`Unknown option: ${argument}`);
    }
    positionals.push(argument);
  }
  return { positionals, options };
}

function resolveTarget(options) {
  const projectRoot = options.project ?? process.env.BADGER_PROJECT_ROOT;
  if (projectRoot !== undefined) {
    const runId = options.runid ?? process.env.BADGER_RUN_ID;
    if (!runId) {
      throw new Error("Standalone workflow commands require --run-id.");
    }
    return {
      kind: "standalone",
      projectRoot: path.resolve(projectRoot),
      runId,
    };
  }
  return path.resolve(
    options.runroot ?? process.env.BADGER_RUN_ROOT ?? process.cwd(),
  );
}

function isMissingRun(error) {
  return (
    error &&
    typeof error === "object" &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

async function readProtocol() {
  return JSON.parse(await fs.readFile(protocolPath, "utf8"));
}

async function readProjection(target) {
  try {
    return await projectWorkflowState(target);
  } catch (error) {
    if (isMissingRun(error)) return null;
    throw error;
  }
}

async function syncProjection(target, projection) {
  if (projection) await writeWorkflowStateProjection(target, projection);
  return projection;
}

function requireProjectionConfirmation(options) {
  if (options.rebuild && !options.confirmations.includes("legacy-state")) {
    throw new Error(
      "Rebuilding the legacy state projection requires --confirm legacy-state.",
    );
  }
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printPendingAction(value) {
  if (value.pendingAction.type === "checkpoint") {
    console.log("NEXT: checkpoint");
    console.log(`ACTION: ${value.pendingAction.id}`);
    console.log("TYPE: checkpoint");
    return;
  }
  if (value.pendingAction.type === "ask_user") {
    console.log("NEXT: await-user");
    if (value.currentNode) console.log(`NODE: ${value.currentNode}`);
    console.log(`DECISION: ${value.pendingAction.decisionId}`);
    console.log(`ACTION: ${value.pendingAction.id}`);
    console.log(`QUESTION: ${value.pendingAction.question}`);
    console.log(
      `CHOICES: ${JSON.stringify(value.pendingAction.choices ?? [])}`,
    );
    console.log(
      `REQUIRED_INPUTS: ${JSON.stringify(value.pendingAction.requiredInputs ?? { type: "object", fields: [] })}`,
    );
    console.log(
      `REVIEWER: ${JSON.stringify(value.pendingAction.reviewer ?? { subjects: [], authorities: [] })}`,
    );
    if (value.pendingAction.scope) {
      console.log(`SCOPE: ${JSON.stringify(value.pendingAction.scope)}`);
    }
    return;
  }
  console.log("NEXT: auto");
  if (value.currentNode) console.log(`NODE: ${value.currentNode}`);
  if (value.pendingAction.ref) console.log(`SKILL: ${value.pendingAction.ref}`);
  console.log(`ACTION: ${value.pendingAction.id}`);
}

function printNext(value) {
  for (const output of value.receiptOutputs ?? []) {
    console.log(`RECEIPT_OUTPUT: ${JSON.stringify(output)}`);
  }
  for (const finding of value.findings ?? []) {
    console.log(`FINDING: ${JSON.stringify(finding)}`);
  }
  if (value.findingSummary?.truncated) {
    console.log(`FINDING_SUMMARY: ${JSON.stringify(value.findingSummary)}`);
  }
  if (value.disposition === "done" || value.status === "completed") {
    console.log("NEXT: done");
    return;
  }
  if (value.disposition === "blocked" || value.status === "blocked") {
    console.log("NEXT: blocked");
    if (value.pendingAction) printPendingAction(value);
    for (const blocker of value.blockers ?? [])
      console.log(`REASON: ${blocker}`);
    return;
  }
  if (!value.pendingAction) {
    console.log("NEXT: unavailable");
    for (const blocker of value.blockers ?? [])
      console.log(`REASON: ${blocker}`);
    return;
  }
  printPendingAction(value);
}

function parseEvidence(raw) {
  if (!raw || raw.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : { value: parsed };
  } catch {
    return { summary: raw };
  }
}

function parseDecisionResponse(raw) {
  if (!raw || raw.trim().length === 0) {
    throw new Error("decide requires a JSON response object.");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error("decide requires valid JSON.", { cause: error });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("decide requires a JSON response object.");
  }
  return parsed;
}

function submissionSummary(evidence, raw, nodeId) {
  if (typeof evidence.summary === "string" && evidence.summary.length > 0) {
    return evidence.summary;
  }
  if (raw.trim().length > 0) return raw.trim();
  return `Evidence recorded for ${nodeId}.`;
}

function submissionRouting(evidence) {
  if (
    !evidence ||
    typeof evidence.routing !== "object" ||
    Array.isArray(evidence.routing)
  ) {
    return undefined;
  }
  return evidence.routing;
}

function submissionField(evidence, field) {
  return Object.prototype.hasOwnProperty.call(evidence, field)
    ? evidence[field]
    : undefined;
}

function ensureCurrentNode(nodeArgument, projection) {
  const pending = projection.pendingAction;
  const currentNode = projection.currentNode;
  if (!nodeArgument) throw new Error("record requires a Node id.");
  if (
    (currentNode &&
      (nodeArgument === currentNode || nodeArgument === pending?.ref)) ||
    (!currentNode &&
      pending?.finalization &&
      nodeArgument === "finalization") ||
    (!currentNode &&
      pending?.type === "checkpoint" &&
      nodeArgument === "checkpoint")
  ) {
    return currentNode;
  }
  // WorkflowRuntime owns the refusal for a skipped or unrelated Node, just as
  // it does through the MCP adapter. Keep the submitted identity unchanged.
  return nodeArgument;
}

async function main() {
  const { positionals, options } = parseArguments(process.argv.slice(2));
  const command = positionals.shift() ?? "status";
  const nodeArgument = positionals.shift();
  const evidenceRaw = positionals.join(" ");
  const target = resolveTarget(options);
  const protocol = await readProtocol();
  if (command !== "init" && Object.keys(options.externalRoots).length > 0) {
    throw new Error("--external-root applies only to init.");
  }

  if (command === "status") {
    requireProjectionConfirmation(options);
    const projection = await readProjection(target);
    if (options.rebuild) await syncProjection(target, projection);
    printJson(projection ?? {
      status: "not-started",
      startRequirements: await createWorkflowRuntime().startRequirements(protocol),
    });
    return;
  }

  if (command === "report") {
    const report = await readWorkflowRunReport(target);
    if (!report) throw new Error("Missing workflow Run.");
    if (evidenceRaw || (nodeArgument && nodeArgument !== "v1"))
      throw new Error("Use report or report v1.");
    printJson(nodeArgument === "v1" ? workflowRuntimeReportEnvelope(report) : report);
    return;
  }

  if (command === "preview") {
    const preview = await previewWorkflowFinalization(target);
    printJson(preview);
    return;
  }

  if (command === "init") {
    const runtime = createWorkflowRuntime();
    const startOptions = {
      protocol,
      location: target,
      confirmations: options.confirmations,
      ...(typeof target === "string" && options.runid
        ? { runId: options.runid }
        : {}),
      ...(Object.keys(options.externalRoots).length > 0
        ? { externalRoots: options.externalRoots }
        : {}),
    };
    const continuation = await runtime.start(startOptions);
    await syncProjection(target, await readProjection(target));
    if (options.json) printJson(continuation);
    else printNext(continuation);
    return;
  }

  if (command === "resume") {
    const continuation = await createWorkflowRuntime().resume(target, {
      confirmations: options.confirmations,
    });
    await syncProjection(target, await readProjection(target));
    if (options.json) printJson(continuation);
    else printNext(continuation);
    return;
  }

  if (command === "recover") {
    const continuation = await createWorkflowRuntime().recover(target, {
      rollbackFinalization: options.rollbackFinalization === true,
    });
    await syncProjection(target, await readProjection(target));
    if (options.json) printJson(continuation);
    else printNext(continuation);
    return;
  }

  if (command === "next") {
    requireProjectionConfirmation(options);
    const projection = await readProjection(target);
    if (!projection) {
      throw new Error(
        "Missing workflow state. Run workflow-state.mjs init first.",
      );
    }
    if (options.rebuild) await syncProjection(target, projection);
    if (options.json) printJson(projection);
    else printNext(projection);
    return;
  }

  if (command === "verify-and-record") {
    const request = parseEvidence(evidenceRaw);
    const { submitLocalChecker } = await import("./workflow-local-checker.mjs");
    const continuation = await submitLocalChecker({ target, requirementId: nodeArgument, input: request.input, summary: request.summary });
    await syncProjection(target, await readProjection(target));
    if (options.json) printJson(continuation);
    else printNext(continuation);
    return;
  }

  if (command === "request-return") {
    if (!nodeArgument || evidenceRaw) throw new Error("Supply the single episode-relative path of the native finding");
    const continuation = await requestWorkflowUpstreamReview(target, {reportPath:nodeArgument});
    await syncProjection(target, await readProjection(target));
    if (options.json) printJson(continuation);
    else printNext(continuation);
    return;
  }

  if (command === "reopen-stage") {
    if (!nodeArgument) throw new Error("Supply the local Python interpreter for the authorized native reopen");
    printJson(await reopenWorkflowStage(target,packageRoot,nodeArgument));
    return;
  }

  if (command === "record") {
    const projection = await readProjection(target);
    if (!projection) {
      throw new Error(
        "Missing workflow state. Run workflow-state.mjs init first.",
      );
    }
    if (!projection.pendingAction) {
      throw new Error(`Run is ${projection.status}`);
    }
    const nodeId = ensureCurrentNode(nodeArgument, projection);
    const evidence = parseEvidence(evidenceRaw);
    const artifacts = submissionField(evidence, "artifacts");
    const artifactVersions = submissionField(evidence, "artifactVersions");
    const verification = submissionField(evidence, "verification");
    const verificationReceipts = submissionField(evidence, "verificationReceipts");
    const verificationReceiptIds = submissionField(evidence, "verificationReceiptIds");
    const receiptIds = submissionField(evidence, "receiptIds");
    const status = evidence.status === "failed" ? "failed" : "succeeded";
    const submission = {
      actionId: projection.pendingAction.id,
      status,
      summary: submissionSummary(evidence, evidenceRaw, nodeId ?? "checkpoint"),
      evidence,
      ...(submissionRouting(evidence)
        ? { routing: submissionRouting(evidence) }
        : {}),
      ...(artifacts !== undefined ? { artifacts } : {}),
      ...(artifactVersions !== undefined ? { artifactVersions } : {}),
      ...(verification !== undefined ? { verification } : {}),
      ...(verificationReceipts !== undefined ? { verificationReceipts } : {}),
      ...(verificationReceiptIds !== undefined ? { verificationReceiptIds } : {}),
      ...(receiptIds !== undefined ? { receiptIds } : {}),
      runId: projection.runId,
      revision: projection.revision,
      execution: projection.execution,
      ...(nodeId ? { nodeId } : {}),
    };
    const continuation = await createWorkflowRuntime().submit(
      target,
      submission,
    );
    await syncProjection(target, await readProjection(target));
    if (options.json) {
      printJson(continuation);
    } else {
      if (nodeId) console.log(`EVIDENCE: ${nodeId}`);
      printNext(continuation);
    }
    return;
  }

  if (command === "decide" || command === "decision") {
    const projection = await readProjection(target);
    if (!projection) {
      throw new Error(
        "Missing workflow state. Run workflow-state.mjs init first.",
      );
    }
    if (!projection.pendingAction) {
      throw new Error(`Run is ${projection.status}`);
    }
    const nodeId = ensureCurrentNode(nodeArgument, projection);
    const response = parseDecisionResponse(options.response ?? evidenceRaw);
    const continuation = await createWorkflowRuntime().submit(target, {
      ...response,
      kind: "decision",
      actionId: projection.pendingAction.id,
      runId: projection.runId,
      revision: projection.revision,
      nodeId,
      cycleId: projection.cycleId,
      attemptId: projection.attemptId,
      execution: projection.execution,
    });
    await syncProjection(target, await readProjection(target));
    if (options.json) printJson(continuation);
    else printNext(continuation);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  if (error && typeof error === "object" && error.finding) {
    console.error(`FINDING: ${JSON.stringify(error.finding)}`);
  }
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
