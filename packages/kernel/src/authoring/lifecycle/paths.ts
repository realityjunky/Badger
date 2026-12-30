import path from "node:path";
import type { CreatorState } from "../../types.js";
import { isWithin, sha256, stableValue } from "../../util.js";
import { authoringLaneClaimIds } from "../protocol.js";
import type {
  AuthoringLane,
  AuthoringLaneId,
  AuthoringPlan,
  AuthoringSessionIdentity,
  AuthoringStateSummary,
} from "../types.js";
import { AUTHORING_GENERATOR_CONTRACT_VERSION } from "./shared.js";

function portableSessionPath(workflow: string): string {
  return path.posix.join(".badger", "authoring", workflow);
}

export function sessionRoot(state: CreatorState): string {
  return path.resolve(
    state.projectRoot,
    state.stateNamespace ?? ".badger",
    "authoring",
    state.name,
  );
}

export function authoringSessionPath(state: CreatorState): string {
  return sessionRoot(state);
}

export function authoringFragmentPath(
  state: CreatorState,
  lane: AuthoringLaneId,
  leaf: string,
  contentHash: string,
) {
  return path.join(
    sessionRoot(state),
    "artifacts",
    lane,
    sha256(leaf + ":" + contentHash) + ".md",
  );
}

export function sessionPlanPath(state: CreatorState): string {
  return (
    (state.authoring
      ? path.join(sessionRoot(state), "plan.json")
      : undefined) ??
    state.generated?.authoringPlanPath ??
    path.join(sessionRoot(state), "plan.json")
  );
}

export function authoringPlanPath(state: CreatorState): string {
  return sessionPlanPath(state);
}

export function recordsRoot(state: CreatorState): string {
  return path.join(sessionRoot(state), "records");
}

export function authoringRecordsPath(state: CreatorState): string {
  return recordsRoot(state);
}

type AuthoringSessionIdentityFields = Omit<
  AuthoringSessionIdentity,
  "schemaVersion" | "sessionId" | "sessionPath" | "revision"
>;

function sessionIdentityHash(
  value: AuthoringSessionIdentityFields & { sessionPath: string },
): string {
  return sha256(JSON.stringify(stableValue(value)));
}

function summaryWorkflow(summary: AuthoringStateSummary): string {
  return summary.workflow ?? path.basename(summary.sessionPath);
}

function sessionIdentityFields(
  summary: AuthoringStateSummary,
): AuthoringSessionIdentityFields {
  return {
    workflow: summaryWorkflow(summary),
    planHash: summary.planHash,
    protocolHash: summary.protocolHash,
    workflowProtocolHash: summary.workflowProtocolHash,
    sourceEvidenceHash: summary.sourceEvidenceHash,
    authoringPlanHash: summary.authoringPlanHash,
    authoringInputHash: summary.authoringInputHash,
    ...(summary.semanticDossierHash
      ? { semanticDossierHash: summary.semanticDossierHash }
      : {}),
    scaffoldHash: summary.scaffoldHash,
  };
}

export function authoringSessionIdentity(
  value: CreatorState | AuthoringStateSummary,
): AuthoringSessionIdentity | undefined {
  const summary: AuthoringStateSummary | undefined =
    "sessionPath" in value ? value : value.authoring;
  if (!summary) return undefined;
  const fields = sessionIdentityFields(summary);
  return {
    schemaVersion: 1,
    sessionId: sessionIdentityHash({
      sessionPath: portableSessionPath(fields.workflow),
      ...fields,
    }),
    sessionPath: summary.sessionPath,
    revision: summary.revision,
    ...fields,
  };
}

export function normalizeAuthoringSummary(
  summary: AuthoringStateSummary,
): AuthoringStateSummary {
  const normalized = {
    ...summary,
    workflow: summaryWorkflow(summary),
  };
  const identity = authoringSessionIdentity(normalized);
  if (!identity) throw new Error("Authoring session identity is missing");
  if (summary.sessionId && summary.sessionId !== identity.sessionId) {
    throw new Error("Authoring session identity is stale");
  }
  return {
    ...normalized,
    sessionId: identity.sessionId,
  };
}

export function recordFile(state: CreatorState, lane: AuthoringLaneId): string {
  return path.join(recordsRoot(state), `${lane}.json`);
}

export function packageRoot(state: CreatorState): string {
  if (!state.generated?.packageRoot)
    throw new Error("Generate the workflow scaffold before authoring");
  const root = path.resolve(state.generated.packageRoot);
  if (!isWithin(state.projectRoot, root))
    throw new Error("Generated package must remain inside the project root");
  return root;
}

export function packageLeafPath(root: string, leaf: string): string {
  if (path.isAbsolute(leaf))
    throw new Error(`Authoring content leaf must be relative: ${leaf}`);
  const normalized = leaf.replaceAll("\\", "/");
  const relative = normalized.startsWith("../")
    ? normalized.slice(3)
    : normalized;
  const target = path.resolve(root, relative);
  if (!isWithin(root, target))
    throw new Error(`Authoring content leaf escapes the package: ${leaf}`);
  return target;
}

export function expectedClaims(lane: AuthoringLane): string[] {
  return [
    ...authoringLaneClaimIds(lane.id, {
      derivedClaims: lane.derivedClaims,
    }),
  ];
}

export function laneDefinition(
  plan: AuthoringPlan,
  lane: AuthoringLaneId,
): AuthoringLane {
  const definition = plan.lanes.find((item) => item.id === lane);
  if (!definition) throw new Error(`Unknown authoring lane: ${lane}`);
  return definition;
}

export function authoringInputHash(
  plan: AuthoringPlan,
  generatorContractVersion: AuthoringStateSummary["generatorContractVersion"] = AUTHORING_GENERATOR_CONTRACT_VERSION,
): string {
  return sha256(
    JSON.stringify(
      stableValue({
        authoringPlanHash: plan.authoringPlanHash,
        generatorContractVersion,
        planHash: plan.planHash,
        protocolHash: plan.protocolHash,
        sourceEvidenceHash: plan.sourceEvidenceHash,
        workflowProtocolHash: plan.workflowProtocolHash,
        semanticDossierHash: plan.semanticDossierHash,
      }),
    ),
  );
}

export const hashAuthoringSessionInput = authoringInputHash;
