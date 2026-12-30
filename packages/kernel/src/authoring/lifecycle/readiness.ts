import { promises as fs } from "node:fs";
import path from "node:path";
import type { CreatorState } from "../../types.js";
import { hashDirectory } from "../../util.js";
import { readState, writeState } from "../../factory/state.js";
import { hashSourceEvidence } from "../../factory/bundle-sources.js";
import {
  AUTHORING_PROTOCOL_HASH,
  authoringAffectedLanes,
  authoringLaneDependencies,
  authoringLaneIds,
  authoringLanesForWave,
  authoringProtocolProjection,
} from "../protocol.js";
import { buildAuthoringReview } from "../review.js";
import type {
  AuthoringLaneFinding,
  AuthoringLaneReadiness,
  AuthoringLaneId,
  AuthoringPlan,
  AuthoringReadiness,
  AuthoringRecoveryInfo,
  AuthoringRecord,
  AuthoringReviewResult,
  AuthoringRevisionConflict,
  AuthoringInvalidation,
  AuthoringInvalidationOptions,
  AuthoringSessionDecision,
  AuthoringSessionDecisionOptions,
  AuthoringSessionOperation,
  AuthoringSessionStatus,
  AuthoringStateSummary,
  AuthoringWaveReadiness,
  AuthoringWriteGate,
  AuthoringWriteGateOptions,
} from "../types.js";
import {
  AUTHORING_GENERATOR_CONTRACT_VERSION,
  GENERATOR_REGENERATION_REQUIRED,
  HASH_PATTERN,
  isCompleteRecord,
} from "./shared.js";
import {
  authoringInputHash,
  authoringSessionIdentity,
  expectedClaims,
  laneDefinition,
  packageLeafPath,
  packageRoot,
  recordsRoot,
  sessionPlanPath,
  sessionRoot,
} from "./paths.js";
import { recordsMaterialHash } from "./validation.js";
import {
  creatorStatePath,
  currentAuthoringSummary,
  inspectAuthoringSessionLock,
  readAuthoringPlan,
  readStoredRecords,
  reconcileRecordRevision,
  sessionSummaryPath,
  withAtomicSessionPersistence,
  withSessionLock,
  writeSessionSummary,
} from "./session.js";
import { readArtifactContent } from "./records.js";

export function authoringLanesDocument(
  plan: AuthoringPlan,
  state: CreatorState,
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>,
): string {
  return (
    JSON.stringify(
      {
        schemaVersion: 1,
        authoringProtocolHash: AUTHORING_PROTOCOL_HASH,
        authoringPlanHash: plan.authoringPlanHash,
        workflowProtocolHash: plan.workflowProtocolHash,
        sourceEvidenceHash: plan.sourceEvidenceHash,
        authoringInputHash: state.authoring?.authoringInputHash,
        semanticDossier: plan.semanticDossier
          ? {
              hash: plan.semanticDossierHash,
              schemaVersion: plan.semanticDossier.schemaVersion,
              kind: plan.semanticDossier.kind,
              confirmed: plan.semanticDossier.confirmed,
              workflow: { ...plan.semanticDossier.workflow },
              sources: plan.semanticDossier.sources.map((source) => ({
                id: source.id,
                name: source.name,
                location: source.location,
                contentHash: source.contentHash,
                roles: [...source.roles],
              })),
              ledger: {
                confirmedUserFacts:
                  plan.semanticDossier.confirmedUserFacts.length,
                sourceDerivedFacts:
                  plan.semanticDossier.sourceDerivedFacts.length,
                agentInferences: plan.semanticDossier.agentInferences.length,
                unresolvedAssumptions:
                  plan.semanticDossier.unresolvedAssumptions.length,
                remainingQuestions:
                  plan.semanticDossier.remainingQuestions.length,
                deferredQuestions:
                  plan.semanticDossier.deferredQuestions.length,
              },
            }
          : null,
        status: "assembled",
        dag: plan.dag,
        deterministicBackbone: [
          ...authoringProtocolProjection().deterministicBackbone,
        ],
        controlPlane: {
          authority: "Badger assembler",
          scripts: authoringProtocolProjection().controlPlaneScripts.map(
            (script) => ({
              ...script,
            }),
          ),
          distinction: {
            plan: "badger-plan.mjs inspects the normalized WorkflowProtocol without mutating state.",
            check:
              "badger-check.mjs validates generated package completeness and assembled authoring status.",
            hook: "badger-hook-guard.mjs enforces the active WorkflowRuntime hook boundary.",
          },
        },
        lanes: authoringLaneIds().map((lane) => ({
          id: lane,
          dependencies: laneDefinition(plan, lane).dependencies,
          claims: expectedClaims(laneDefinition(plan, lane)),
          artifacts:
            records[lane]?.artifacts.map((artifact) => ({
              id: artifact.id,
              path: artifact.path,
              contentHash: artifact.contentHash ?? null,
            })) ?? [],
          status: records[lane]?.status ?? "PENDING",
          authoringMaterialHash: records[lane]?.authoredMaterialHash ?? null,
        })),
        review: records["skill-review"]?.review ?? null,
      },
      null,
      2,
    ) + "\n"
  );
}

export function compositionReport(
  plan: AuthoringPlan,
  state: CreatorState,
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>> = {},
): string {
  const selected = plan.sourceEvidence
    .map((candidate) => {
      const sources = candidate.sources
        .map((source) => `- ${source.name}: ${source.hash}`)
        .join("\n");
      return `### ${candidate.name}\n${sources || "- No source selected"}`;
    })
    .join("\n\n");
  const laneEvidence = authoringLaneIds()
    .map((laneId) => {
      const lane = laneDefinition(plan, laneId);
      const record = records[laneId];
      const claims =
        record?.claims.map((claim) => claim.id).join(", ") || "none";
      const artifacts =
        record?.artifacts.map((artifact) => artifact.path).join(", ") || "none";
      return `- ${laneId}: ${record?.status ?? "PENDING"}; claims=${claims}; artifacts=${artifacts}; required=${expectedClaims(lane).join(", ") || "none"}`;
    })
    .join("\n");
  return `# Composition Report

This deterministic report records the source and protocol identities used to assemble the package. It is audit evidence, not user guidance.

- Authoring Protocol: \`${plan.protocolHash}\`
- Workflow Protocol: \`${plan.workflowProtocolHash}\`
- Source evidence: \`${plan.sourceEvidenceHash}\`
- Authoring input: \`${state.authoring?.authoringInputHash ?? "(missing)"}\`
- Authored material: \`${state.authoring?.authoredMaterialHash ?? "(pending)"}\`

## Authoring Lanes

${laneEvidence}

## Resolved Skills

${selected || "- None"}
`;
}

function waveReadiness(
  id: AuthoringWaveReadiness["id"],
  lanes: readonly AuthoringLaneId[],
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>,
  nextLanes: readonly AuthoringLaneId[],
  plan?: AuthoringPlan,
  invalidated = new Set<AuthoringLaneId>(),
): AuthoringWaveReadiness {
  const completed = lanes.filter(
    (lane) => !invalidated.has(lane) && isCompleteRecord(records[lane]),
  );
  const blocked: Partial<Record<AuthoringLaneId, string[]>> = {};
  for (const lane of lanes) {
    const definition = plan?.lanes.find((item) => item.id === lane);
    const dependencies =
      definition?.dependencies ?? authoringLaneDependencies(lane);
    const reasons = dependencies
      .filter(
        (dependency) =>
          invalidated.has(dependency) || !isCompleteRecord(records[dependency]),
      )
      .map((dependency) =>
        invalidated.has(dependency)
          ? `blocked by stale ${dependency}`
          : `blocked by ${dependency}`,
      );
    if (invalidated.has(lane)) reasons.push("lane has stale evidence");
    if (records[lane]?.status === "BLOCKED") reasons.push("lane is BLOCKED");
    if (records[lane]?.status === "NEEDS_CONTEXT")
      reasons.push("lane NEEDS_CONTEXT");
    if (
      records[lane]?.status === "DONE_WITH_CONCERNS" &&
      !isCompleteRecord(records[lane])
    )
      reasons.push("lane has concerns");
    if (reasons.length) blocked[lane] = reasons;
  }
  return {
    id,
    lanes: [...lanes],
    completed,
    next: lanes.filter((lane) => nextLanes.includes(lane)),
    blocked,
  };
}

function readinessLanes(
  plan: AuthoringPlan | undefined,
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>,
  nextLanes: readonly AuthoringLaneId[],
  blockers: readonly string[],
  invalidated = new Set<AuthoringLaneId>(),
): Record<AuthoringLaneId, AuthoringLaneReadiness> {
  return Object.fromEntries(
    authoringLaneIds().map((lane) => {
      const record = records[lane];
      const definition = plan?.lanes.find((item) => item.id === lane);
      const laneBlockers = [
        ...blockers.filter(
          (blocker) =>
            blocker.includes(`: ${lane}`) ||
            blocker.includes(` ${lane}`) ||
            blocker.includes(`by ${lane}`),
        ),
        ...(invalidated.has(lane) &&
        !blockers.some(
          (blocker) => blocker === `stale authoring record: ${lane}`,
        )
          ? [`stale authoring record: ${lane}`]
          : []),
      ];
      return [
        lane,
        {
          id: lane,
          dependencies: [
            ...(definition?.dependencies ?? authoringLaneDependencies(lane)),
          ],
          status: record?.status ?? "PENDING",
          executable: nextLanes.includes(lane),
          blockers: laneBlockers,
          claims: record?.claims ?? [],
          artifacts: record?.artifacts ?? [],
          findings: record?.findings ?? [],
          ...(record?.summary ? { summary: record.summary } : {}),
          ...(record?.action ? { action: record.action } : {}),
        } satisfies AuthoringLaneReadiness,
      ];
    }),
  ) as Record<AuthoringLaneId, AuthoringLaneReadiness>;
}

function recoveryInfo(
  state: CreatorState,
  authoring?: AuthoringStateSummary,
  recoveryRequired?: string,
): AuthoringRecoveryInfo {
  const session = authoring?.sessionPath ?? sessionRoot(state);
  return {
    resumable: Boolean(authoring),
    freshProcess: true,
    ...(recoveryRequired
      ? { recoveryRequired: true, reason: recoveryRequired }
      : {}),
    revision: authoring?.revision ?? 0,
    sessionPath: session,
    statePath: authoring?.statePath ?? path.join(session, "state.json"),
    planPath: authoring?.planPath ?? path.join(session, "plan.json"),
    recordsPath: authoring?.recordsPath ?? path.join(session, "records"),
    invalidatedLanes: [...(authoring?.invalidatedLanes ?? [])],
    ...(authoring?.conflict ? { conflict: authoring.conflict } : {}),
  };
}

export async function authoringReadiness(
  state: CreatorState,
): Promise<AuthoringReadiness> {
  const emptyRecords: Partial<Record<AuthoringLaneId, AuthoringRecord>> = {};
  const emptyLanes = readinessLanes(undefined, emptyRecords, [], []);
  const sessionLock = await inspectAuthoringSessionLock(state);
  let recoveredSummary: AuthoringStateSummary | undefined;
  let recoveryError: string | undefined;
  try {
    recoveredSummary =
      (await currentAuthoringSummary(state)) ?? state.authoring;
  } catch (error) {
    recoveryError = String(error);
    recoveredSummary = state.authoring;
  }
  if (recoveryError && !recoveredSummary) {
    return {
      state: "blocked",
      status: "stale",
      recoveryError,
      lock: sessionLock,
      blockers: [`Authoring session recovery required: ${recoveryError}`],
      warnings: [],
      evidence: {
        session: sessionRoot(state),
        plan: sessionPlanPath(state),
      },
      records: emptyRecords,
      nextLanes: [],
      completedLanes: [],
      lanes: emptyLanes,
      waves: [
        waveReadiness(
          "wave1",
          authoringLanesForWave("wave1"),
          emptyRecords,
          [],
        ),
        waveReadiness(
          "wave2",
          authoringLanesForWave("wave2"),
          emptyRecords,
          [],
        ),
        waveReadiness(
          "barrier",
          authoringLanesForWave("barrier"),
          emptyRecords,
          [],
        ),
      ],
      recovery: recoveryInfo(state, state.authoring, recoveryError),
    };
  }
  if (!state.generated || !recoveredSummary) {
    const legacyDraft = Boolean(state.generated);
    return {
      state: "blocked",
      status: legacyDraft ? "legacy" : "pending",
      lock: sessionLock,
      blockers: [
        legacyDraft
          ? "Legacy deterministic scaffold is scaffold-only; migrate before authoring or publication"
          : "Authoring session is missing; generate a confirmed scaffold",
      ],
      warnings: [],
      evidence: {
        draft: state.draftPath,
        ...(state.generated ? { generated: state.generated.packageRoot } : {}),
      },
      records: emptyRecords,
      nextLanes: [],
      completedLanes: [],
      lanes: emptyLanes,
      waves: [
        waveReadiness(
          "wave1",
          authoringLanesForWave("wave1"),
          emptyRecords,
          [],
        ),
        waveReadiness(
          "wave2",
          authoringLanesForWave("wave2"),
          emptyRecords,
          [],
        ),
        waveReadiness(
          "barrier",
          authoringLanesForWave("barrier"),
          emptyRecords,
          [],
        ),
      ],
      recovery: recoveryInfo(state),
    };
  }
  if (!state.authoring) state.authoring = recoveredSummary;
  let authoring: AuthoringStateSummary = recoveredSummary;
  let plan: AuthoringPlan;
  try {
    plan = await readAuthoringPlan(state);
  } catch (error) {
    return {
      state: "blocked",
      status: "stale",
      blockers: [String(error)],
      warnings: [],
      evidence: { session: sessionRoot(state), plan: sessionPlanPath(state) },
      records: emptyRecords,
      nextLanes: [],
      completedLanes: [],
      lanes: emptyLanes,
      waves: [
        waveReadiness(
          "wave1",
          authoringLanesForWave("wave1"),
          emptyRecords,
          [],
        ),
        waveReadiness(
          "wave2",
          authoringLanesForWave("wave2"),
          emptyRecords,
          [],
        ),
        waveReadiness(
          "barrier",
          authoringLanesForWave("barrier"),
          emptyRecords,
          [],
        ),
      ],
      recovery: recoveryInfo(state, authoring),
    };
  }
  authoring = {
    ...authoring,
    workflow: authoring.workflow ?? plan.name,
    ...(plan.semanticDossierHash
      ? { semanticDossierHash: plan.semanticDossierHash }
      : {}),
  };
  authoring.sessionId = authoringSessionIdentity(authoring)!.sessionId;
  state.authoring = authoring;
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (recoveryError) {
    blockers.push(`Authoring session recovery required: ${recoveryError}`);
    authoring = { ...authoring, status: "stale" };
  }
  const stored = await readStoredRecords(state, plan);
  blockers.push(...stored.errors);
  authoring = reconcileRecordRevision(state, authoring, stored.records);
  const invalidated = new Set(authoring.invalidatedLanes ?? []);
  const sourceDrift = await sourceEvidenceDrift(state, plan);
  if (sourceDrift.length) {
    for (const lane of authoringLaneIds()) invalidated.add(lane);
    authoring = {
      ...authoring,
      status: "stale",
      invalidatedLanes: authoringLaneIds().filter((lane) =>
        invalidated.has(lane),
      ),
    };
    blockers.push(...sourceDrift);
    blockers.push(
      "Source evidence drift invalidates all authoring lanes; regenerate and re-record them",
    );
    state.authoring = authoring;
  }
  const currentInputHash = authoringInputHash(plan);
  const generatorChanged =
    authoring.generatorContractVersion !== AUTHORING_GENERATOR_CONTRACT_VERSION;
  if (generatorChanged) {
    for (const lane of authoringLaneIds()) invalidated.add(lane);
    blockers.push(GENERATOR_REGENERATION_REQUIRED);
  } else if (authoring.authoringInputHash !== currentInputHash)
    blockers.push("Authoring input evidence is stale; regenerate the scaffold");
  if (!HASH_PATTERN.test(authoring.scaffoldHash))
    blockers.push("Authoring scaffold hash is invalid");
  if (authoring.invalidatedLanes?.length)
    blockers.push(
      `Authoring records were invalidated for changed inputs: ${authoring.invalidatedLanes.join(", ")}`,
    );
  if (authoring.conflict)
    blockers.push(
      `Authoring revision conflict for ${authoring.conflict.lane}: expected ${authoring.conflict.expectedRevision}, actual ${authoring.conflict.actualRevision}`,
    );
  let hasContext = false;
  for (const laneId of authoringLaneIds()) {
    const lane = laneDefinition(plan, laneId);
    const record = stored.records[laneId];
    if (!record) {
      blockers.push(`missing authoring record: ${laneId}`);
      continue;
    }
    if (invalidated.has(laneId))
      blockers.push(`stale authoring record: ${laneId}`);
    if (record.authoringInputHash !== currentInputHash)
      blockers.push(`stale authoring record: ${laneId}`);
    if (record.status === "BLOCKED")
      blockers.push(`Authoring lane is BLOCKED: ${laneId}`);
    if (record.status === "NEEDS_CONTEXT") {
      hasContext = true;
      blockers.push(`Authoring lane NEEDS_CONTEXT: ${laneId}`);
    }
    if (record.status === "DONE_WITH_CONCERNS") {
      warnings.push(`Authoring lane has concerns: ${laneId}`);
      if (!isCompleteRecord(record))
        blockers.push(`Authoring lane requires review of concerns: ${laneId}`);
    }
    if (!isCompleteRecord(record))
      blockers.push(`Authoring lane is not complete: ${laneId}`);
    for (const dependency of lane.dependencies) {
      const dependencyRecord = stored.records[dependency];
      if (
        !dependencyRecord ||
        invalidated.has(dependency) ||
        !isCompleteRecord(dependencyRecord)
      )
        blockers.push(
          `Authoring lane ${laneId} is blocked by${
            invalidated.has(dependency) ? " stale" : ""
          } ${dependency}`,
        );
    }
    for (const artifact of record.artifacts) {
      if (artifact.present !== true) continue;
      try {
        const target = packageLeafPath(packageRoot(state), artifact.path);
        const stats = await fs.stat(target);
        if (!stats.isFile())
          blockers.push(`Authoring artifact is not a file: ${artifact.path}`);
      } catch {
        blockers.push(`Authoring artifact is missing: ${artifact.path}`);
      }
      if (artifact.contentPath) {
        try {
          await readArtifactContent(state, artifact);
        } catch (error) {
          blockers.push(String(error));
        }
      } else if (lane.contentLeaves.includes(artifact.path)) {
        blockers.push(
          `Authoring artifact content is missing: ${artifact.path}`,
        );
      }
    }
  }
  if (authoring.status === "assembled" && authoring.assembledPackageHash) {
    try {
      const currentPackageHash = await hashDirectory(packageRoot(state));
      if (currentPackageHash !== authoring.assembledPackageHash)
        blockers.push(
          "Assembled package changed outside the deterministic assembler",
        );
    } catch (error) {
      blockers.push(`Unable to hash assembled package: ${String(error)}`);
    }
  }
  const allRecordsComplete = authoringLaneIds().every(
    (lane) => !invalidated.has(lane) && isCompleteRecord(stored.records[lane]),
  );
  let review: AuthoringReviewResult | undefined;
  if (allRecordsComplete && blockers.length === 0) {
    try {
      const packageHash = await hashDirectory(packageRoot(state));
      review = await buildAuthoringReview({
        plan,
        records: stored.records,
        packageRoot: packageRoot(state),
        packageHash,
        authoringInputHash: currentInputHash,
        authoredMaterialHash:
          authoring.authoredMaterialHash ?? recordsMaterialHash(stored.records),
        assembled: authoring.status === "assembled",
      });
      warnings.push(...review.warnings);
      if (!review.passed) {
        blockers.push(
          `Authoring review did not pass${
            review.blockingFindings.length
              ? `: ${review.blockingFindings.join("; ")}`
              : ""
          }`,
        );
      }
      if (authoring.status === "assembled") {
        if (!authoring.review) {
          blockers.push("Authoring review evidence is missing");
        } else if (authoring.review.reviewHash !== review.reviewHash) {
          blockers.push("Authoring review evidence is stale");
        }
      }
    } catch (error) {
      blockers.push(`Unable to build authoring review: ${String(error)}`);
    }
  }
  const pendingMarkers = allRecordsComplete
    ? []
    : ["Generated scaffold contains authoring-pending content"];
  blockers.push(...pendingMarkers);
  const nextLanes = authoringLaneIds().filter((lane) => {
    if (generatorChanged) return false;
    if (
      stored.records[lane] &&
      !invalidated.has(lane) &&
      isCompleteRecord(stored.records[lane])
    )
      return false;
    return laneDefinition(plan, lane).dependencies.every(
      (dependency) =>
        !invalidated.has(dependency) &&
        isCompleteRecord(stored.records[dependency]),
    );
  });
  const ready = blockers.length === 0 && allRecordsComplete;
  const completedLanes = authoringLaneIds().filter(
    (lane) => !invalidated.has(lane) && isCompleteRecord(stored.records[lane]),
  );
  const lanes = readinessLanes(
    plan,
    stored.records,
    nextLanes,
    blockers,
    invalidated,
  );
  const status: AuthoringSessionStatus =
    recoveryError || generatorChanged
      ? "stale"
      : authoring.status === "assembled" &&
          authoring.assembledPackageHash &&
          ready
        ? "assembled"
        : authoring.status === "stale" ||
            blockers.some(
              (blocker) =>
                blocker.includes("stale") || blocker.includes("invalidated"),
            )
          ? "stale"
          : ready
            ? "authored"
            : Object.keys(stored.records).length
              ? "in-progress"
              : "pending";
  const identity = authoringSessionIdentity(authoring);
  return {
    state: ready ? "ready" : hasContext ? "needs-context" : "blocked",
    status,
    ...(identity ? { identity } : {}),
    lock: sessionLock,
    ...(recoveryError ? { recoveryError } : {}),
    blockers,
    warnings,
    evidence: {
      session: sessionRoot(state),
      plan: sessionPlanPath(state),
      records: recordsRoot(state),
      scaffold: authoring.scaffoldHash,
      planHash: plan.planHash,
      protocol: plan.protocolHash,
      authoringPlan: plan.authoringPlanHash,
      workflowProtocol: plan.workflowProtocolHash,
      sourceEvidence: plan.sourceEvidenceHash,
      authoringInput: authoring.authoringInputHash,
      protocolHash: plan.protocolHash,
      authoringPlanHash: plan.authoringPlanHash,
      workflowProtocolHash: plan.workflowProtocolHash,
      sourceEvidenceHash: plan.sourceEvidenceHash,
      authoringInputHash: authoring.authoringInputHash,
      ...(authoring.authoredMaterialHash
        ? { authoredMaterial: authoring.authoredMaterialHash }
        : {}),
      ...(authoring.assembledPackageHash
        ? { assembledPackage: authoring.assembledPackageHash }
        : {}),
    },
    records: stored.records,
    nextLanes,
    completedLanes,
    lanes,
    waves: [
      waveReadiness(
        "wave1",
        authoringLanesForWave("wave1"),
        stored.records,
        nextLanes,
        plan,
        invalidated,
      ),
      waveReadiness(
        "wave2",
        authoringLanesForWave("wave2"),
        stored.records,
        nextLanes,
        plan,
        invalidated,
      ),
      waveReadiness(
        "barrier",
        authoringLanesForWave("barrier"),
        stored.records,
        nextLanes,
        plan,
        invalidated,
      ),
    ],
    recovery: {
      ...recoveryInfo(state, authoring, recoveryError),
      ...(generatorChanged && {
        regenerationRequired: true,
        invalidatedLanes: [...invalidated],
      }),
    },
    ...((review ?? authoring.review)
      ? { review: review ?? authoring.review }
      : {}),
  };
}

export const readAuthoringStatus = authoringReadiness;

export async function sourceEvidenceDrift(
  state: CreatorState,
  plan: AuthoringPlan,
): Promise<string[]> {
  const sources = new Map<string, { label: string; hash: string }>();
  for (const candidate of plan.sourceEvidence) {
    for (const source of candidate.sources) {
      sources.set(source.root, { label: source.name, hash: source.hash });
    }
  }
  if (plan.upgradeSource) {
    sources.set(plan.upgradeSource.root, {
      label: "upgrade source",
      hash: plan.upgradeSource.hash,
    });
  }
  if (state.generated?.sourceRoot && state.generated.sourceHash) {
    sources.set(state.generated.sourceRoot, {
      label: "upgrade source",
      hash: state.generated.sourceHash,
    });
  }
  const findings: string[] = [];
  for (const [root, source] of sources) {
    let currentHash: string;
    try {
      currentHash = await hashSourceEvidence(
        root,
        source.hash,
        state.authoring?.status === "assembled"
          ? state.generated?.packageRoot
          : undefined,
      );
    } catch (error) {
      findings.push(
        `Authoring source evidence is unavailable for ${source.label}: ${String(error)}`,
      );
      continue;
    }
    if (currentHash !== source.hash) {
      findings.push(`Authoring source evidence is stale: ${source.label}`);
    }
  }
  return findings;
}

async function authoritativeAuthoringState(
  state: CreatorState,
): Promise<CreatorState> {
  try {
    const persisted = await readState(
      state.projectRoot,
      state.name,
      state.stateNamespace,
    );
    return persisted;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return state;
    throw error;
  }
}

export async function invalidateAuthoringSession(
  options: AuthoringInvalidationOptions,
): Promise<AuthoringInvalidation> {
  if (options.confirmed !== true) {
    throw new Error("Authoring invalidation requires explicit confirmation");
  }
  const requested = [...new Set(options.lanes)];
  if (!requested.length) {
    throw new Error("Authoring invalidation requires at least one lane");
  }
  for (const lane of requested) {
    if (!authoringLaneIds().includes(lane)) {
      throw new Error(`Unknown authoring lane: ${lane}`);
    }
  }
  const state = await authoritativeAuthoringState(options.state);
  if (!state.authoring) {
    throw new Error("Authoring session is missing; cannot invalidate lanes");
  }
  const root = sessionRoot(state);
  return withSessionLock(root, async () => {
    const current = await authoritativeAuthoringState(state);
    const currentReadiness = await authoringReadiness(current);
    if (currentReadiness.recoveryError) {
      throw new Error(
        `Authoring session recovery required: ${currentReadiness.recoveryError}`,
      );
    }
    const authoring = current.authoring;
    if (!authoring) {
      throw new Error("Authoring session is missing; cannot invalidate lanes");
    }
    const currentRevision = authoring.revision;
    const conflict =
      options.expectedRevision !== undefined &&
      options.expectedRevision !== currentRevision
        ? {
            lane: requested[0]!,
            expectedRevision: options.expectedRevision,
            actualRevision: currentRevision,
            at: new Date().toISOString(),
          }
        : undefined;
    if (conflict) {
      current.authoring = {
        ...authoring,
        conflict,
        statePath: sessionSummaryPath(current),
      };
      await writeSessionSummary(current);
      await writeState(current);
      Object.assign(options.state, current);
      return {
        schemaVersion: 1,
        lanes: [],
        revision: currentRevision,
        reason: options.reason ?? "Authoring invalidation revision conflict",
        identity: authoringSessionIdentity(current.authoring),
        recovery: recoveryInfo(current, current.authoring),
        conflict,
      };
    }
    const retained = new Set<AuthoringLaneId>([
      ...(authoring.invalidatedLanes ?? []),
      ...Object.keys(authoring.records).filter(
        (lane): lane is AuthoringLaneId =>
          authoringLaneIds().includes(lane as AuthoringLaneId),
      ),
    ]);
    const invalidated = new Set<AuthoringLaneId>();
    for (const lane of requested) {
      for (const affected of authoringAffectedLanes(lane)) {
        if (retained.has(affected)) invalidated.add(affected);
      }
    }
    const ordered = authoringLaneIds().filter((lane) => invalidated.has(lane));
    const reason =
      options.reason ?? "Authoring inputs changed; re-record affected lanes";
    const nextAuthoring: AuthoringStateSummary = {
      ...authoring,
      statePath: sessionSummaryPath(current),
      status: "stale",
      revision: currentRevision + 1,
      assembledPackageHash: null,
      review: undefined,
      conflict: undefined,
      ...(ordered.length ? { invalidatedLanes: ordered } : {}),
    };
    nextAuthoring.sessionId =
      authoringSessionIdentity(nextAuthoring)?.sessionId;
    current.authoring = nextAuthoring;
    current.generated = current.generated
      ? { ...current.generated, assembledPackageHash: undefined }
      : current.generated;
    current.currentHash = null;
    current.eval = undefined;
    current.review = undefined;
    current.status = "generated";
    await withAtomicSessionPersistence(
      [sessionSummaryPath(current), creatorStatePath(current)],
      async () => {
        await writeSessionSummary(current);
        await writeState(current);
      },
    );
    Object.assign(options.state, current);
    return {
      schemaVersion: 1,
      lanes: ordered,
      revision: nextAuthoring.revision,
      reason,
      identity: authoringSessionIdentity(nextAuthoring),
      recovery: recoveryInfo(current, nextAuthoring),
    };
  });
}

function decisionState(
  readiness: AuthoringReadiness,
  blockers: readonly string[],
  conflict?: AuthoringRevisionConflict,
): AuthoringSessionDecision["state"] {
  if (
    conflict ||
    blockers.some((blocker) => /stale|invalidated/iu.test(blocker))
  ) {
    return "stale";
  }
  if (readiness.state === "needs-context") return "needs-context";
  return blockers.length === 0 ? "allowed" : "blocked";
}

function decisionFindings(
  readiness: AuthoringReadiness,
  lane?: AuthoringLaneId,
): AuthoringLaneFinding[] {
  if (lane) return [...(readiness.lanes[lane]?.findings ?? [])];
  return authoringLaneIds().flatMap((laneId) => [
    ...(readiness.lanes[laneId]?.findings ?? []),
  ]);
}

function operationBlockers(
  operation: AuthoringSessionOperation,
  readiness: AuthoringReadiness,
  lane?: AuthoringLaneId,
): string[] {
  if (operation === "invalidate") return [];
  if (operation === "dispatch" || operation === "record") {
    if (readiness.recoveryError || !readiness.recovery.resumable) {
      return readiness.blockers.length
        ? [...readiness.blockers]
        : ["Authoring session is missing; generate a confirmed scaffold"];
    }
    if (!lane) return [`Authoring ${operation} requires a lane`];
    const laneReadiness = readiness.lanes[lane];
    if (!laneReadiness) return [`Unknown authoring lane: ${lane}`];
    const invalidated = readiness.recovery.invalidatedLanes.includes(lane);
    const dependencyBlockers = laneReadiness.dependencies
      .filter((dependency) => !readiness.completedLanes.includes(dependency))
      .map(
        (dependency) =>
          `Authoring lane ${lane} blocked by${
            readiness.recovery.invalidatedLanes.includes(dependency)
              ? " stale"
              : ""
          } ${dependency}`,
      );
    const dependenciesReady = dependencyBlockers.length === 0;
    if (!invalidated && dependenciesReady) return [];
    const blockers = [
      ...new Set([...dependencyBlockers, ...laneReadiness.blockers]),
    ];
    return blockers.length
      ? blockers
      : [`Authoring lane ${lane} is not executable`];
  }
  if (operation === "assemble") {
    return readiness.state === "ready" ? [] : [...readiness.blockers];
  }
  if (readiness.status === "assembled" && readiness.state === "ready") {
    return [];
  }
  return [
    ...(readiness.blockers.length
      ? readiness.blockers
      : ["Authoring session is not assembled"]),
  ];
}

export async function authoringSessionDecision(
  options: AuthoringSessionDecisionOptions,
): Promise<AuthoringSessionDecision> {
  const state = await authoritativeAuthoringState(options.state);
  const readiness = await authoringReadiness(state);
  const blockers = operationBlockers(
    options.operation,
    readiness,
    options.lane,
  );
  let conflict: AuthoringRevisionConflict | undefined;
  if (
    options.expectedRevision !== undefined &&
    options.lane !== undefined &&
    options.expectedRevision !== readiness.recovery.revision
  ) {
    conflict = {
      lane: options.lane,
      expectedRevision: options.expectedRevision,
      actualRevision: readiness.recovery.revision,
      at: new Date().toISOString(),
    };
    blockers.push(
      `Authoring revision conflict ${options.lane}: expected ${options.expectedRevision}, actual ${readiness.recovery.revision}`,
    );
  }
  const identity = readiness.identity ?? authoringSessionIdentity(state);
  const lock = readiness.lock ?? (await inspectAuthoringSessionLock(state));
  if (lock.status === "invalid") {
    blockers.push("Authoring session lock is invalid");
  }
  if (
    lock.status === "held" &&
    lock.owner?.pid !== process.pid &&
    (options.operation === "record" ||
      options.operation === "assemble" ||
      options.operation === "publish" ||
      options.operation === "distribute")
  ) {
    blockers.push("Authoring session is locked by another process");
  }
  const status = decisionState(readiness, blockers, conflict);
  return {
    schemaVersion: 1,
    operation: options.operation,
    ...(options.lane ? { lane: options.lane } : {}),
    allowed: status === "allowed",
    state: status,
    blockers,
    warnings: [...readiness.warnings],
    findings: decisionFindings(readiness, options.lane),
    revision: readiness.recovery.revision,
    ...(identity ? { identity } : {}),
    readiness,
    recovery: {
      ...readiness.recovery,
      ...(conflict ? { conflict } : {}),
    },
    lock,
    ...(conflict ? { conflict } : {}),
  };
}

export async function authoringWriteGate(
  options: AuthoringWriteGateOptions,
): Promise<AuthoringWriteGate> {
  const decision = await authoringSessionDecision(options);
  const confirmed = options.confirmed === true;
  const blockers = [...decision.blockers];
  if (!confirmed) {
    const operationLabel =
      options.operation === "assemble" ? "assembly" : options.operation;
    blockers.push(`Authoring ${operationLabel} requires explicit confirmation`);
  }
  const status = decisionState(decision.readiness, blockers, decision.conflict);
  return {
    ...decision,
    operation: options.operation,
    confirmed,
    allowed: status === "allowed",
    state: status,
    blockers,
  };
}
