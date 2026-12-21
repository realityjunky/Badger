import type { RuntimeIdentity } from "../engine/types.js";
import { parseWorkflowDurabilityProfile } from "./durability.js";
import { parsePin, pinFields } from "./compatibility.js";

const fields = new Set<string>([
  "protocolHash",
  "packageHash",
  "snapshotHash",
  "nodeToStep",
  "capabilityVersion",
  "resolverHash",
  "findingCatalogVersion",
  "durabilityProfile",
  ...pinFields,
]);

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseExecutionIdentity(
  value: unknown,
  allowLegacy = false,
  label = "Workflow revision claim execution",
): RuntimeIdentity {
  if (!object(value)) throw new Error(`Invalid ${label}: must be an object`);
  const unknown = Object.keys(value).find((key) => !fields.has(key));
  if (unknown !== undefined)
    throw new Error(`Invalid ${label}: unknown field ${unknown}`);
  const pin = parsePin(value);
  function hash(candidate: unknown, key: string) {
    if (typeof candidate !== "string" || !/^[a-f0-9]{64}$/u.test(candidate))
      throw new Error(`Invalid ${label}: ${key} must be a SHA-256 hash`);
    return candidate;
  }
  if (!object(value.nodeToStep))
    throw new Error(`Invalid ${label}: nodeToStep is invalid`);
  const nodeToStep = Object.fromEntries(
    Object.entries(value.nodeToStep).map(([nodeId, stepId]) => {
      if (
        !nodeId ||
        /[\u0000\r\n]/u.test(nodeId) ||
        nodeId.length > 256 ||
        typeof stepId !== "string" ||
        !stepId ||
        /[\u0000\r\n]/u.test(stepId) ||
        stepId.length > 256
      )
        throw new Error(`Invalid ${label}: nodeToStep is invalid`);
      return [nodeId, stepId];
    }),
  );
  const durable = value.durabilityProfile !== undefined;
  if (!allowLegacy && !durable)
    throw new Error(`Invalid ${label}: durabilityProfile is required`);
  if (
    (durable ||
      value.capabilityVersion !== undefined ||
      value.resolverHash !== undefined) &&
    (value.capabilityVersion !== 3 || value.resolverHash === undefined)
  )
    throw new Error(
      `Invalid ${label}: capabilityVersion and resolverHash are required together`,
    );
  if (
    (durable || pin || value.findingCatalogVersion !== undefined) &&
    value.findingCatalogVersion !== 1
  )
    throw new Error(`Invalid ${label}: findingCatalogVersion is invalid`);
  return {
    protocolHash: hash(value.protocolHash, "protocolHash"),
    packageHash: hash(value.packageHash, "packageHash"),
    snapshotHash: hash(value.snapshotHash, "snapshotHash"),
    nodeToStep,
    ...pin,
    ...(value.capabilityVersion === 3
      ? {
          capabilityVersion: 3,
          resolverHash: hash(value.resolverHash, "resolverHash"),
        }
      : {}),
    ...(value.findingCatalogVersion === 1 ? { findingCatalogVersion: 1 } : {}),
    ...(durable
      ? {
          durabilityProfile: parseWorkflowDurabilityProfile(
            value.durabilityProfile,
          ),
        }
      : {}),
  };
}

export function parseWorkflowRuntimeExecutionIdentity(value: unknown) {
  return parseExecutionIdentity(value, true, "WorkflowRuntime execution");
}
