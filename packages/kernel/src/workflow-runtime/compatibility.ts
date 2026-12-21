import type { RuntimeIdentity } from "../engine/types.js";
import { canonicalHash, canonicalJson } from "../util.js";
import { createWorkflowFinding } from "./findings.js";

import {
  PHASE_RUNTIME_BUILD_ID,
  WORKFLOW_RUNTIME_BUILD_ID,
  WORKFLOW_RUNTIME_CONTRACT_VERSION,
  WORKFLOW_PACKAGE_SCHEMA_VERSION,
} from "./versions.js";

export interface WorkflowRuntimePin {
  runtimeBuildId: string;
  runtimeContractVersion: 1;
  protocolSchemaVersion: 1 | 2;
  packageSchemaVersion: 1;
  compatibilityPolicy: "pinned-v1";
}

export function workflowRuntimePin(
  protocolSchemaVersion: 1 | 2,
): WorkflowRuntimePin {
  if (protocolSchemaVersion !== 1 && protocolSchemaVersion !== 2)
    throw incompatible("Unsupported Workflow Protocol schema");
  return {
    runtimeBuildId:
      protocolSchemaVersion === 2
        ? PHASE_RUNTIME_BUILD_ID
        : WORKFLOW_RUNTIME_BUILD_ID,
    runtimeContractVersion: WORKFLOW_RUNTIME_CONTRACT_VERSION,
    protocolSchemaVersion,
    packageSchemaVersion: WORKFLOW_PACKAGE_SCHEMA_VERSION,
    compatibilityPolicy: "pinned-v1",
  };
}

export const pinFields = Object.keys(
  workflowRuntimePin(1),
) as (keyof WorkflowRuntimePin)[];

function incompatible(message: string) {
  return Object.assign(new Error(message), {
    finding: createWorkflowFinding({
      code: "runtime-incompatible",
      severity: "error",
      requiredAction: "stop",
      message,
    }),
  });
}

export function parsePin(
  value: Record<string, unknown>,
): WorkflowRuntimePin | undefined {
  if (!pinFields.some((field) => Object.hasOwn(value, field))) return undefined;
  const { runtimeBuildId, protocolSchemaVersion } = value;
  if (
    typeof runtimeBuildId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,199}$/u.test(runtimeBuildId) ||
    value.runtimeContractVersion !== WORKFLOW_RUNTIME_CONTRACT_VERSION ||
    value.packageSchemaVersion !== WORKFLOW_PACKAGE_SCHEMA_VERSION ||
    (protocolSchemaVersion !== 1 && protocolSchemaVersion !== 2) ||
    value.compatibilityPolicy !== "pinned-v1"
  )
    throw incompatible(
      "Incomplete or unsupported WorkflowRuntime execution pin",
    );
  return { ...workflowRuntimePin(protocolSchemaVersion), runtimeBuildId };
}

export type WorkflowRuntimeCompatibilityMode =
  "resume" | "drain" | "migrate" | "refuse";

export function workflowExecutionPin(execution: RuntimeIdentity) {
  return parsePin({ ...execution });
}
export interface WorkflowRuntimeCompatibilityPolicy {
  mode: WorkflowRuntimeCompatibilityMode;
  allowLegacy?: boolean;
  acceptedRuntimeBuildIds?: readonly string[];
  migration?: { confirmed: true; confirmationHash: string };
}

export function workflowRuntimeMigrationHash(
  runId: string,
  execution: RuntimeIdentity,
) {
  return canonicalHash({
    runId,
    execution,
    targetBuild:
      execution.protocolSchemaVersion === 2
        ? PHASE_RUNTIME_BUILD_ID
        : WORKFLOW_RUNTIME_BUILD_ID,
    contractVersion: WORKFLOW_RUNTIME_CONTRACT_VERSION,
  });
}

export function evaluateWorkflowRuntimeCompatibility(
  execution: RuntimeIdentity,
  policy: WorkflowRuntimeCompatibilityPolicy = { mode: "resume" },
  runId?: string,
) {
  const result = (compatible: boolean, reason: string) => ({
    compatible,
    mode: policy.mode,
    reason,
    legacy: execution.runtimeBuildId === undefined,
  });
  let pin;
  try {
    pin = workflowExecutionPin(execution);
  } catch {
    return result(
      false,
      "Incomplete or unsupported WorkflowRuntime execution pin",
    );
  }
  if (!["resume", "drain", "migrate"].includes(policy.mode))
    return result(false, "WorkflowRuntime mutations are disabled");
  if (policy.mode === "migrate") {
    if (
      !runId ||
      policy.migration?.confirmed !== true ||
      policy.migration.confirmationHash !==
        workflowRuntimeMigrationHash(runId, execution)
    )
      return result(
        false,
        "Confirm migration of this exact Run and runtime build",
      );
    return result(true, "Confirmed execution on the selected build");
  }
  if (!pin)
    return result(
      policy.allowLegacy !== false,
      "Pre-contract Run requires legacy support",
    );
  if (
    pin.runtimeBuildId ===
      workflowRuntimePin(pin.protocolSchemaVersion).runtimeBuildId ||
    pin.runtimeBuildId === WORKFLOW_RUNTIME_BUILD_ID
  )
    return result(true, "The pinned runtime build matches");
  if (
    policy.mode === "resume" &&
    Array.isArray(policy.acceptedRuntimeBuildIds) &&
    policy.acceptedRuntimeBuildIds.includes(pin.runtimeBuildId)
  )
    return result(true, "Explicitly supported source build");
  return result(
    false,
    "Use the pinned runtime build or confirm an execution migration",
  );
}

export function assertRuntimeCompatibility(
  execution: RuntimeIdentity,
  runId: string,
  policy?: WorkflowRuntimeCompatibilityPolicy,
) {
  const decision = evaluateWorkflowRuntimeCompatibility(
    execution,
    policy,
    runId,
  );
  if (!decision.compatible) throw incompatible(decision.reason);
}

export function assertRuntimeStartIdentity(
  execution: RuntimeIdentity,
  recorded: unknown,
) {
  const start =
    recorded && typeof recorded === "object"
      ? parsePin({ ...recorded })
      : undefined;
  if (
    canonicalJson(start ?? null) !==
    canonicalJson(workflowExecutionPin(execution) ?? null)
  )
    throw incompatible(
      "WorkflowRuntime execution pin differs from the Run start",
    );
}

export function assertWorkflowRuntimeStart(
  pin: WorkflowRuntimePin | undefined,
  policy?: WorkflowRuntimeCompatibilityPolicy,
) {
  if (policy && policy.mode !== "resume")
    throw incompatible("This runtime deployment does not accept new Runs");
  if (!pin) {
    if (policy?.allowLegacy === false)
      throw incompatible("Legacy workflow packages are disabled");
    return;
  }
  if (
    canonicalJson(pin) !==
    canonicalJson(workflowRuntimePin(pin.protocolSchemaVersion))
  )
    throw incompatible(
      "The published package requires a different runtime build",
    );
}

export function workflowRuntimeExecutionMatches(
  reported: RuntimeIdentity,
  compiled: RuntimeIdentity,
  allowLegacy: boolean,
) {
  if (reported.runtimeBuildId === undefined && !allowLegacy) return false;
  const expected = { ...compiled };
  if (reported.runtimeBuildId === undefined) {
    for (const key of pinFields) delete expected[key];
    if (
      reported.findingCatalogVersion === undefined &&
      !reported.durabilityProfile
    )
      delete expected.findingCatalogVersion;
  }
  return canonicalJson(reported) === canonicalJson(expected);
}
