import type {
  FinalizationRecovery,
  PreparePendingAction,
} from "../engine/manual-run.js";
import type { EngineRunMutationOverlay } from "../engine/protected-run-file.js";
import { readTrajectory } from "../engine/run-store.js";
import type { EngineAction, RunState } from "../engine/types.js";
import { readSkillSnapshot } from "../skill-runtime/snapshot.js";
import type { WorkflowFinalizationDefinition } from "../types.js";
import { canonicalHash as phaseHash } from "../util.js";
import {
  bindWorkflowExternalRoots,
  workflowStartRequirements,
} from "./artifact-receipts.js";
import { readWorkflowCheckpointRecoveryJournal } from "./checkpoints.js";
import {
  assertRuntimeCompatibility,
  assertWorkflowRuntimeStart,
  workflowRuntimePin,
} from "./compatibility.js";
import { compileWorkflow } from "./compiler.js";
import {
  captureWorkflowDecisionScope,
  WorkflowDecisionScopeError,
} from "./decision-scope.js";
import {
  clearWorkflowFinalizationTransaction,
  readWorkflowFinalizationTransaction,
  recoverWorkflowFinalization,
  rollbackWorkflowFinalization,
  WorkflowFinalizationConflictError,
  workflowFinalizationReceiptReference,
  WorkflowFinalizationTransactionPendingError,
} from "./finalization.js";
import { revisionConflictFinding } from "./findings.js";
import {
  type ResolvedWorkflowRunLocation,
  resolveWorkflowRunLocation,
  resolveWorkflowStartLocation,
} from "./location.js";
import {
  checkImportedReview,
  checkPhaseReconciliation,
  materializeAdmission,
  type PhaseHost,
  sealPhaseOutputs,
} from "./phase-admission.js";
import { normalizeWorkflowRepairPolicy } from "./repair.js";
import { resolverForPackage } from "./resolver.js";
import { preserveReturnEvidence } from "./return-evidence.js";
import {
  acquireRevisionClaim,
  clearAbandonedLegacyRevisionClaims,
  type RevisionClaimInput,
} from "./revision-claim.js";
import { recordWorkflowRunLockTakeover } from "./run-lock.js";
import {
  captureWorkflowContentSnapshot,
  stageWorkflowContentSnapshot,
} from "./snapshots.js";
import {
  readWorkflowTransitionJournal,
  recoverWorkflowTransition,
  WorkflowTransitionJournalPendingError,
  WorkflowTransitionRecordConflictError,
} from "./transition-journal.js";
import type {
  RecoverWorkflowRunOptions,
  ResumeWorkflowRunOptions,
  StartWorkflowRunOptions,
  WorkflowContinuation,
  WorkflowRunTarget,
  WorkflowRuntime,
  WorkflowRuntimeOptions,
  WorkflowSubmission,
} from "./types.js";
import { returnEdge } from "./upstream-return.js";

import {
  WorkflowCheckpointRecoveryPendingError,
  checkpointRecoveryRequiredContinuation,
  persistWorkflowCheckpoint,
  recoverCheckpointAwareRun,
} from "./checkpoint-flow.js";
import {
  clearFinalizationAfterResult,
  finalizationRecoveryRequiredContinuation,
  prepareWorkflowFinalizationForLocation,
  refreshWorkflowFinalization,
} from "./finalization-flow.js";
import { eligibleDecisionAction } from "./gate.js";
import { phaseInputs, verifyWorkflowProtocol } from "./phase-handoff-flow.js";
import {
  continuation,
  inspectWorkflowRun,
  listWorkflowRuns,
  projectWorkflowState,
  readWorkflowRunReport,
  terminalEvaluationResults,
} from "./projection.js";
import {
  durabilityProfileForLocation,
  lockBlockedContinuation,
  usesWorkflowCheckpoints,
  usesWorkflowContentSnapshots,
  usesWorkflowFinalization,
  usesWorkflowRunLock,
  withStructuredRuntimeErrors,
  withWorkflowRunLock,
} from "./run-lock-flow.js";
import {
  WorkflowRevisionConflictError,
  assertRevisionFence,
  conflictContinuation,
  continuationFromVerifiedRun,
  recoveryRequiredContinuation,
  verifyStoredRun,
} from "./run-verification.js";
import {
  durabilityReadOptions,
  isDecisionSubmission,
  sameStableValue,
} from "./shared.js";
import {
  artifactMutationForSubmission,
  blockedContinuation,
  engineOutcome,
  finalizationSubmissionBlockers,
  mergeWorkflowMutations,
  prepareWorkflowSubmission,
  repairFailureForSubmission,
  routeBlockers,
  validateCompletion,
  validateSubmission,
} from "./submission.js";
import type { PreparedWorkflowSubmission } from "./submission.js";
import {
  prepareVerificationReceiptRecords,
  verificationMutationForSubmission,
} from "./verification.js";

export async function resumeStoredRun(
  location: ResolvedWorkflowRunLocation,
  options: ResumeWorkflowRunOptions & {
    finalizationRecovery?: FinalizationRecovery;
    refreshFinalization?: boolean;
  },
  forceCheckpoint = false,
  persistCheckpoint = true,
): Promise<WorkflowContinuation> {
  const verified = await verifyStoredRun(location);
  const finalizationRefresh = options.refreshFinalization
    ? await refreshWorkflowFinalization(location, verified)
    : undefined;
  const resumeOptions: import("../engine/manual-run.js").ResumeManualRunOptions =
    {
      confirmations: options.confirmations ?? [],
      resolver: resolverForPackage(),
      prepareAction: prepareWorkflowActionForLocation(
        location,
        options.protectedSnapshotRoots,
      ),
      ...(options.finalizationRecovery
        ? { finalizationRecovery: options.finalizationRecovery }
        : {}),
      ...(finalizationRefresh ? { finalizationRefresh } : {}),
    };
  const result = await location.resume(resumeOptions);
  const changed =
    !sameStableValue(verified.state, result.state) ||
    !sameStableValue(verified.pending, result.action);
  if ((changed || forceCheckpoint) && persistCheckpoint) {
    await persistWorkflowCheckpoint(
      location,
      result.state,
      result.action,
      verified.package,
    );
  }
  if (result.state.status !== "completed") {
    return continuation(result, verified.identity, verified);
  }
  const trajectory = await readTrajectory(
    location.runRoot,
    result.state.trajectoryRef,
    durabilityReadOptions(result.state, "trajectoryBytes"),
  );
  return continuation(
    { ...result, evals: terminalEvaluationResults(trajectory) },
    verified.identity,
    verified,
  );
}

async function prepareWorkflowAction(
  runRoot: string,
  pkg: Awaited<ReturnType<typeof readSkillSnapshot>>,
  state: RunState,
  action: EngineAction,
  mutationOverlay?: EngineRunMutationOverlay,
  snapshotRoot = runRoot,
  protectedSnapshotRoots: readonly string[] = [],
): Promise<Awaited<ReturnType<PreparePendingAction>>> {
  const profile = state.runtimeIdentity?.durabilityProfile;
  let snapshotRuntimeState: RunState["workflowRuntime"];
  try {
    if (
      usesWorkflowContentSnapshots(profile) &&
      state.workflowRuntime &&
      (state.workflowRuntime.contentSnapshots?.length ?? 0) === 0
    ) {
      if (!mutationOverlay) {
        throw new Error(
          "Workflow content snapshot persistence requires a transition",
        );
      }
      const snapshotPolicy = profile?.snapshotPolicy;
      if (!snapshotPolicy) {
        throw new Error(
          "Workflow content snapshot capability has no snapshot policy",
        );
      }
      const manifest = await captureWorkflowContentSnapshot({
        root: snapshotRoot,
        policy: snapshotPolicy,
        protectedRoots: protectedSnapshotRoots,
      });
      const reference = await stageWorkflowContentSnapshot({
        runRoot,
        manifest,
        transition: mutationOverlay,
      });
      state.workflowRuntime.contentSnapshots ??= [];
      state.workflowRuntime.contentSnapshots.push(reference);
      snapshotRuntimeState = structuredClone(state.workflowRuntime);
    }
    const preparedAction = await captureWorkflowDecisionScope(
      runRoot,
      pkg,
      state,
      action,
    );
    return {
      action: preparedAction,
      ...(snapshotRuntimeState
        ? { workflowRuntime: snapshotRuntimeState }
        : {}),
    };
  } catch (error) {
    if (error instanceof WorkflowDecisionScopeError) {
      return {
        action: null,
        reason: error.message,
        ...(snapshotRuntimeState
          ? { workflowRuntime: snapshotRuntimeState }
          : {}),
      };
    }
    throw error;
  }
}

function prepareWorkflowActionForLocation(
  location: ResolvedWorkflowRunLocation,
  protectedSnapshotRoots: readonly string[] = [],
): PreparePendingAction {
  return (runRoot, pkg, state, action, mutationOverlay) =>
    prepareWorkflowAction(
      runRoot,
      pkg,
      state,
      action,
      mutationOverlay,
      location.contentSnapshotRoot,
      protectedSnapshotRoots,
    );
}

export function createWorkflowRuntime(
  phaseHost?: PhaseHost,
  deployment: WorkflowRuntimeOptions = {},
): WorkflowRuntime {
  const policy = structuredClone(deployment.compatibilityPolicy);
  const mutationProfile = (
    location: ResolvedWorkflowRunLocation,
    recovery = false,
  ) =>
    durabilityProfileForLocation(location, {
      mutation: true,
      policy,
      allowMalformedState: recovery,
    });
  return {
    async startRequirements(protocol) {
      return withStructuredRuntimeErrors(async () => {
        const compiled = await compileWorkflow(protocol);
        return workflowStartRequirements(compiled.package.runtime!.protocol);
      });
    },
    listRuns: listWorkflowRuns,
    executionIdentity: verifyWorkflowProtocol,
    inspect: inspectWorkflowRun,
    projectState: projectWorkflowState,
    readReport: readWorkflowRunReport,

    async start(
      options: StartWorkflowRunOptions,
    ): Promise<WorkflowContinuation> {
      return withStructuredRuntimeErrors(async () => {
        const resolved = resolveWorkflowStartLocation(options);
        const compiled = await compileWorkflow(options.protocol);
        assertWorkflowRuntimeStart(
          workflowRuntimePin(options.protocol.schemaVersion),
          policy,
        );
        const revisioned = compiled.package.runtime?.capabilityVersion === 3;
        // The compiler admits external roots only with revisioned Attempts,
        // so the binding always has WorkflowRuntime state to live in.
        const externalRoots = await bindWorkflowExternalRoots(
          options.protocol.outputSchemas,
          options.externalRoots,
        );
        const phases = options.protocol.phaseHandoffs;
        let phaseStart: import("../engine/types.js").WorkflowRuntimeState["phaseStart"] =
          phases
            ? {
                entryPointId: phases.fresh.id,
                sources: [] as string[],
                previewHash: phaseHash({
                  runId: resolved.runId,
                  protocolHash: compiled.identity.protocolHash,
                  entry: phases.fresh.id,
                }),
              }
            : undefined;
        if (options.handoff !== undefined) {
          if (
            !phases ||
            !("location" in options) ||
            options.location.kind !== "standalone"
          )
            throw new Error("This workflow has no connected handoff entry");
          const sources = [...options.handoff.sources].sort();
          const requestId = options.handoff.requestId ?? options.location.runId;
          if (!/^[a-zA-Z0-9._-]{1,200}$/u.test(requestId))
            throw Error("Invalid handoff request ID");
          const requestHash = phaseHash({
            requestId,
            sources,
            previewHash: options.handoff.previewHash,
            execution: compiled.identity,
            externalRoots: externalRoots ?? {},
          });
          if (phaseHost && (await inspectWorkflowRun(options.location))) {
            const existing = await verifyStoredRun(resolved.location);
            if (
              existing.state.workflowRuntime?.phaseStart?.requestHash !==
              requestHash
            )
              throw Error("Conflicting handoff start");
            return continuationFromVerifiedRun(
              existing,
              resolved.location.runRoot,
            );
          }
          const { preview } = await phaseInputs(
            {
              protocol: options.protocol,
              location: options.location,
              externalRoots,
              sources,
            },
            phaseHost,
            true,
          );
          if (preview.previewHash !== options.handoff.previewHash)
            throw new Error("Handoff preview changed");
          phaseStart = {
            entryPointId: phases.intake.id,
            requestHash,
            sources,
            previewHash: preview.previewHash,
          };
        }
        await resolved.location.prepareStart();
        return withWorkflowRunLock(
          resolved.location,
          "workflow.start",
          compiled.identity.durabilityProfile,
          async () => {
            if (usesWorkflowRunLock(compiled.identity.durabilityProfile)) {
              const journal = await readWorkflowTransitionJournal(
                resolved.location.runRoot,
              );
              if (journal)
                throw new WorkflowTransitionJournalPendingError(journal);
            }
            if (usesWorkflowFinalization(compiled.identity.durabilityProfile)) {
              const transaction = await readWorkflowFinalizationTransaction(
                resolved.location.runRoot,
                compiled.identity.durabilityProfile!,
              );
              if (transaction) {
                throw new WorkflowFinalizationTransactionPendingError(
                  transaction,
                );
              }
            }
            if (usesWorkflowCheckpoints(compiled.identity.durabilityProfile)) {
              const checkpointRecovery =
                await readWorkflowCheckpointRecoveryJournal(
                  resolved.location.runRoot,
                );
              if (checkpointRecovery) {
                throw new WorkflowCheckpointRecoveryPendingError();
              }
            }
            const result = await resolved.location.start(compiled.package, {
              runId: resolved.runId,
              confirmations: options.confirmations ?? [],
              resolver: resolverForPackage(),
              runtimeIdentity: {
                ...compiled.identity,
                snapshotHash: compiled.identity.packageHash,
              },
              ...(revisioned
                ? {
                    workflowRuntime: {
                      revision: 0,
                      nextVisitOrdinal: 0,
                      currentAttempt: null,
                      currentCycle: null,
                      cycles: [],
                      visits: [],
                      decisionReceipts: [],
                      verificationReceipts: [],
                      artifactVersions: [],
                      artifactSelections: [],
                      ...(phaseStart ? { phaseStart } : {}),
                      ...(externalRoots ? { externalRoots } : {}),
                      ...(usesWorkflowContentSnapshots(
                        compiled.identity.durabilityProfile,
                      )
                        ? { contentSnapshots: [] }
                        : {}),
                      ...(compiled.identity.durabilityProfile?.capabilities.includes(
                        "repair-policy",
                      )
                        ? {
                            repairEpisode: {
                              schemaVersion: 1 as const,
                              history: [],
                              signature: null,
                              disposition: null,
                              reasonCode: null,
                              consecutiveFailures: 0,
                              totalFailures: 0,
                              remainingFailures: normalizeWorkflowRepairPolicy(
                                compiled.identity.durabilityProfile
                                  .repairPolicy!,
                              ).maxFailures,
                            },
                          }
                        : {}),
                    },
                  }
                : {}),
              prepareAction: prepareWorkflowActionForLocation(
                resolved.location,
                options.protectedSnapshotRoots,
              ),
            });
            if (result.state.skillHash !== compiled.identity.packageHash) {
              throw new Error(
                "WorkflowRuntime snapshot identity was not persisted",
              );
            }
            const next = await continuation(
              result,
              {
                ...compiled.identity,
                snapshotHash: result.state.skillHash,
              },
              { package: compiled.package, runRoot: resolved.location.runRoot },
            );
            await persistWorkflowCheckpoint(
              resolved.location,
              result.state,
              result.action,
              compiled.package,
            );
            return next;
          },
        );
      });
    },

    async resume(
      target: WorkflowRunTarget,
      options: ResumeWorkflowRunOptions = {},
    ): Promise<WorkflowContinuation> {
      return withStructuredRuntimeErrors(async () => {
        const location = resolveWorkflowRunLocation(target);
        const profile = await mutationProfile(location);
        return withWorkflowRunLock(
          location,
          "workflow.resume",
          profile,
          async () => {
            if (usesWorkflowRunLock(profile)) await mutationProfile(location);
            const journal = await readWorkflowTransitionJournal(
              location.runRoot,
            );
            if (journal) return recoveryRequiredContinuation(location, journal);
            if (profile?.capabilities.includes("transactional-finalization")) {
              const transaction = await readWorkflowFinalizationTransaction(
                location.runRoot,
                profile,
              );
              if (transaction) {
                return finalizationRecoveryRequiredContinuation(
                  location,
                  transaction,
                );
              }
            }
            const checkpointRecovery =
              await readWorkflowCheckpointRecoveryJournal(location.runRoot);
            if (checkpointRecovery) {
              return checkpointRecoveryRequiredContinuation(
                location,
                checkpointRecovery,
              );
            }
            return resumeStoredRun(location, {
              ...options,
              refreshFinalization: true,
            });
          },
          {
            onBlocked: (error) => lockBlockedContinuation(location, error),
          },
        );
      });
    },

    async submit(
      target: WorkflowRunTarget,
      submission: WorkflowSubmission,
    ): Promise<WorkflowContinuation> {
      return withStructuredRuntimeErrors(async () => {
        const location = resolveWorkflowRunLocation(target);
        const profile = await mutationProfile(location);
        return withWorkflowRunLock(
          location,
          "workflow.submit",
          profile,
          async () => {
            if (usesWorkflowRunLock(profile)) await mutationProfile(location);
            const journal = await readWorkflowTransitionJournal(
              location.runRoot,
            );
            if (journal) return recoveryRequiredContinuation(location, journal);
            if (profile?.capabilities.includes("transactional-finalization")) {
              const transaction = await readWorkflowFinalizationTransaction(
                location.runRoot,
                profile,
              );
              if (transaction) {
                return finalizationRecoveryRequiredContinuation(
                  location,
                  transaction,
                );
              }
            }
            const checkpointRecovery =
              await readWorkflowCheckpointRecoveryJournal(location.runRoot);
            if (checkpointRecovery) {
              return checkpointRecoveryRequiredContinuation(
                location,
                checkpointRecovery,
              );
            }
            validateSubmission(submission);
            let prepared: PreparedWorkflowSubmission;
            try {
              prepared = await prepareWorkflowSubmission(target, submission);
              assertRuntimeCompatibility(
                prepared.verified.identity,
                prepared.verified.state.runId,
                policy,
              );
            } catch (error) {
              if (error instanceof WorkflowRevisionConflictError) {
                return conflictContinuation(error.verified, error.finding);
              }
              throw error;
            }
            const protocol = prepared.verified.package.runtime!.protocol;
            const phases = protocol.phaseHandoffs;
            if (phases) {
              const state = prepared.verified.state;
              const runtime = state.workflowRuntime!;
              const selection = runtime.phaseStart;
              if (!selection) throw new Error("Missing phase selection");
              const { intake } = phases;
              if (
                !isDecisionSubmission(submission) &&
                (submission.evidence?.phaseSeals !== undefined ||
                  submission.evidence?.phaseAdmission !== undefined)
              )
                throw Error("Phase evidence belongs to the runtime");
              if (
                prepared.node === phases.dispatch &&
                !isDecisionSubmission(submission)
              ) {
                if (submission.routing)
                  throw new Error("Phase selection belongs to the runtime");
                submission = {
                  ...submission,
                  routing: { "phase-entry": selection.entryPointId },
                  evidence: { phasePreview: selection.previewHash },
                };
              }
              if (
                prepared.node === intake.firstNode &&
                !isDecisionSubmission(submission) &&
                submission.status === "succeeded"
              ) {
                if (
                  typeof target === "string" ||
                  target.kind !== "standalone" ||
                  selection.entryPointId !== intake.id ||
                  submission.artifacts ||
                  submission.artifactVersions
                )
                  throw new Error(
                    "Admission requires a verified selection, not submitted files",
                  );
                const inputs = await phaseInputs(
                  {
                    protocol,
                    location: target,
                    sources: selection.sources,
                    externalRoots: runtime.externalRoots,
                  },
                  phaseHost,
                  false,
                );
                submission = await materializeAdmission(
                  location.runRoot,
                  protocol,
                  state,
                  inputs,
                  submission,
                );
              }
              if (
                selection.entryPointId === intake.id &&
                prepared.node === intake.reconcile &&
                !isDecisionSubmission(submission) &&
                submission.status === "succeeded"
              )
                await checkPhaseReconciliation(
                  location.runRoot,
                  protocol,
                  state,
                  submission,
                );
              if (
                selection.entryPointId === intake.id &&
                [intake.prepare, intake.authorize, intake.destination].includes(
                  prepared.node ?? "",
                )
              )
                await checkImportedReview(
                  location.runRoot,
                  protocol,
                  state,
                  runtime,
                );
            }
            const artifact = await artifactMutationForSubmission(
              prepared,
              submission,
            );
            if (artifact.blockers.length > 0) {
              return blockedContinuation(prepared, artifact.blockers);
            }
            const verification = await verificationMutationForSubmission(
              prepared,
              submission,
              artifact.mutation,
            );
            if (verification.blockers.length > 0) {
              return blockedContinuation(prepared, verification.blockers);
            }
            const mutation = mergeWorkflowMutations(
              artifact.mutation,
              verification.mutation,
            );
            const completion = await validateCompletion(
              prepared,
              submission,
              mutation,
            );
            if (completion.blockers.length > 0) {
              return blockedContinuation(prepared, completion.blockers);
            }
            const routeFindings = await routeBlockers(
              prepared,
              submission,
              mutation,
            );
            if (routeFindings.length > 0) {
              return blockedContinuation(prepared, routeFindings);
            }
            const finalizationBlockers = await finalizationSubmissionBlockers(
              prepared,
              submission,
            );
            if (finalizationBlockers.length > 0) {
              return blockedContinuation(prepared, finalizationBlockers);
            }
            if (
              phases &&
              !isDecisionSubmission(submission) &&
              submission.status === "succeeded" &&
              phases.boundaries.some(
                (boundary) => boundary.node === prepared.node,
              )
            ) {
              submission = await sealPhaseOutputs(
                location.runRoot,
                protocol,
                prepared.verified.state,
                artifact.mutation?.versions ?? [],
                submission,
              );
            }
            const repairFailure = repairFailureForSubmission(
              prepared,
              submission,
              mutation,
            );
            const outcome = engineOutcome(
              prepared,
              submission,
              mutation,
              repairFailure,
              completion.artifactReceipts,
            );
            const finalizationDefinition =
              prepared.verified.package.runtime!.protocol.finalization;
            const finalizationPreparation =
              finalizationDefinition &&
              prepared.verified.identity.durabilityProfile?.capabilities.includes(
                "transactional-finalization",
              )
                ? prepareWorkflowFinalizationForLocation(
                    prepared.location,
                    finalizationDefinition,
                    prepared.verified.identity.durabilityProfile,
                    prepared.verified.identity,
                  )
                : undefined;
            const revision =
              prepared.verified.state.workflowRuntime?.revision ??
              prepared.verified.state.retries[prepared.pending.id] ??
              0;
            const claimInput: RevisionClaimInput = {
              runId: prepared.verified.state.runId,
              expectedRevision: revision,
              expectedActionId: prepared.pending.id,
              intendedRevision: revision + 1,
              execution: structuredClone(prepared.verified.identity),
            };
            const claim = await acquireRevisionClaim(
              prepared.location.runRoot,
              claimInput,
            );
            if (!claim.acquired) {
              const current = await verifyStoredRun(prepared.location);
              return conflictContinuation(
                current,
                revisionConflictFinding(
                  current.state.workflowRuntime?.revision ?? 0,
                  current.pending?.id ?? current.state.pending ?? null,
                ),
              );
            }
            try {
              await assertRevisionFence(prepared.location, claimInput);
              const offered = isDecisionSubmission(submission)
                ? await eligibleDecisionAction(
                    prepared.location.runRoot,
                    prepared.verified.package.runtime!.protocol,
                    prepared.verified.state,
                    prepared.verified.identity,
                    prepared.pending,
                  )
                : prepared.pending;
              if (
                isDecisionSubmission(submission) &&
                offered !== prepared.pending &&
                !offered?.choices?.some(
                  (choice) => choice.id === submission.choiceId,
                )
              ) {
                return blockedContinuation(prepared, [
                  "Decision choice is no longer eligible",
                ]);
              }
              const result = await prepared.location.resume(
                {
                  resolver: resolverForPackage(),
                  outcome,
                  decisionChoices: offered?.choices,
                  prepareAction: prepareWorkflowActionForLocation(location),
                  prepareOutcome: async (...args) => {
                    if (
                      isDecisionSubmission(submission) &&
                      prepared.node &&
                      returnEdge(
                        prepared.verified.package.runtime!.protocol,
                        prepared.node,
                        submission.choiceId,
                      )
                    ) {
                      await preserveReturnEvidence(
                        prepared.location.runRoot,
                        prepared.verified.package.runtime!.protocol,
                        prepared.verified.state.workflowRuntime!,
                        prepared.pending.scope!.artifacts.map(
                          (ref) => ref.versionId,
                        ),
                      );
                    }
                    await prepareVerificationReceiptRecords(
                      mutation,
                      prepared.verified.identity.durabilityProfile,
                    )?.(...args);
                  },
                  revisionFence: () =>
                    assertRevisionFence(prepared.location, claimInput),
                  revisionStateFence: () =>
                    assertRevisionFence(prepared.location, claimInput, false),
                  ...(finalizationPreparation
                    ? { prepareFinalization: finalizationPreparation }
                    : {}),
                },
                mutation,
              );
              await claim.commit();
              await clearFinalizationAfterResult(prepared.location, result);
              await persistWorkflowCheckpoint(
                prepared.location,
                result.state,
                result.action,
                prepared.verified.package,
              );
              return continuation(
                result,
                prepared.verified.identity,
                prepared.verified,
              );
            } catch (error) {
              if (!prepared.verified.identity.durabilityProfile)
                await claim.abandon().catch(() => undefined);
              if (error instanceof WorkflowRevisionConflictError) {
                return conflictContinuation(error.verified, error.finding);
              }
              if (
                error instanceof WorkflowTransitionJournalPendingError ||
                error instanceof WorkflowTransitionRecordConflictError
              ) {
                const journal = await readWorkflowTransitionJournal(
                  prepared.location.runRoot,
                );
                if (journal) {
                  return recoveryRequiredContinuation(
                    prepared.location,
                    journal,
                  );
                }
                const current = await verifyStoredRun(prepared.location);
                return conflictContinuation(
                  current,
                  revisionConflictFinding(
                    current.state.workflowRuntime?.revision ?? 0,
                    current.pending?.id ?? current.state.pending ?? null,
                  ),
                );
              }
              if (error instanceof WorkflowFinalizationConflictError) {
                const transaction = await readWorkflowFinalizationTransaction(
                  prepared.location.runRoot,
                  prepared.verified.identity.durabilityProfile!,
                );
                if (transaction) {
                  return finalizationRecoveryRequiredContinuation(
                    prepared.location,
                    transaction,
                  );
                }
                await claim.abandon();
                return blockedContinuation(prepared, [error.message]);
              }
              if (
                error instanceof WorkflowFinalizationTransactionPendingError
              ) {
                return finalizationRecoveryRequiredContinuation(
                  prepared.location,
                  error.transaction,
                );
              }
              throw error;
            }
          },
          {
            onBlocked: (error) => lockBlockedContinuation(location, error),
          },
        );
      });
    },

    async recover(
      target: WorkflowRunTarget,
      options: RecoverWorkflowRunOptions = {},
    ): Promise<WorkflowContinuation> {
      return withStructuredRuntimeErrors(async () => {
        const location = resolveWorkflowRunLocation(target);
        const profile = await mutationProfile(location, true);
        return withWorkflowRunLock(
          location,
          "workflow.recover",
          profile,
          async (lock) => {
            if (lock) await mutationProfile(location, true);
            if (usesWorkflowCheckpoints(profile)) {
              const checkpoint = await readWorkflowCheckpointRecoveryJournal(
                location.runRoot,
              );
              if (checkpoint)
                assertRuntimeCompatibility(
                  checkpoint.execution,
                  checkpoint.runId,
                  policy,
                );
            }
            if (usesWorkflowFinalization(profile)) {
              const pending = await readWorkflowFinalizationTransaction(
                location.runRoot,
                profile!,
              );
              if (pending)
                assertRuntimeCompatibility(
                  pending.execution,
                  pending.runId,
                  policy,
                );
            }
            if (!profile)
              await clearAbandonedLegacyRevisionClaims(location.runRoot);
            if (lock?.takeover && profile?.bounds.runLockBytes) {
              await recordWorkflowRunLockTakeover(
                location.runRoot,
                lock.takeover,
                profile.bounds.runLockBytes,
              );
            }
            const journal = await readWorkflowTransitionJournal(
              location.runRoot,
            );
            let transitionRecovered = false;
            if (journal) {
              assertRuntimeCompatibility(
                journal.execution,
                journal.runId,
                policy,
              );
              if (!journal.execution.durabilityProfile) {
                throw new Error(
                  "Workflow transition journal has no durability profile",
                );
              }
              const recovery = await recoverWorkflowTransition(
                location.runRoot,
                journal.execution.durabilityProfile,
              );
              if (recovery.status === "blocked") {
                return recoveryRequiredContinuation(
                  location,
                  recovery.journal ?? journal,
                );
              }
              transitionRecovered = recovery.status === "recovered";
            }
            let finalizationRecovery: FinalizationRecovery | undefined;
            if (usesWorkflowFinalization(profile)) {
              let persistedRun: RunState | null = null;
              let recoveryDefinition:
                WorkflowFinalizationDefinition | undefined;
              try {
                persistedRun = await location.readState();
              } catch {
                persistedRun = null;
              }
              if (persistedRun) {
                try {
                  recoveryDefinition = (
                    await readSkillSnapshot(
                      location.runRoot,
                      persistedRun.skillHash,
                    )
                  ).runtime?.protocol.finalization;
                } catch {
                  recoveryDefinition = undefined;
                }
              }
              const recovery = options.rollbackFinalization
                ? await rollbackWorkflowFinalization({
                    runRoot: location.runRoot,
                    baseRoot: location.contentSnapshotRoot,
                    profile: profile!,
                    ...(persistedRun?.runId
                      ? { runId: persistedRun.runId }
                      : location.runId
                        ? { runId: location.runId }
                        : {}),
                    ...(persistedRun?.runtimeIdentity
                      ? { execution: persistedRun.runtimeIdentity }
                      : {}),
                    ...(recoveryDefinition
                      ? { definition: recoveryDefinition }
                      : {}),
                  })
                : await recoverWorkflowFinalization({
                    runRoot: location.runRoot,
                    baseRoot: location.contentSnapshotRoot,
                    profile: profile!,
                    ...(persistedRun?.runId
                      ? { runId: persistedRun.runId }
                      : location.runId
                        ? { runId: location.runId }
                        : {}),
                    ...(persistedRun?.runtimeIdentity
                      ? { execution: persistedRun.runtimeIdentity }
                      : {}),
                    ...(recoveryDefinition
                      ? { definition: recoveryDefinition }
                      : {}),
                  });
              if (recovery.status === "blocked" && recovery.transaction) {
                return finalizationRecoveryRequiredContinuation(
                  location,
                  recovery.transaction,
                  recovery.unknownPaths,
                );
              }
              if (recovery.receipt && recovery.transaction) {
                const current = await location.readState();
                if (
                  current?.workflowRuntime?.finalization?.status ===
                    "awaiting-confirmation" &&
                  current.pending
                ) {
                  finalizationRecovery = {
                    status:
                      recovery.receipt.recovery.status === "rolled-back"
                        ? "rolled-back"
                        : "committed",
                    transactionId: recovery.transaction.transactionId,
                    resultingRevision: recovery.transaction.resultingRevision,
                    receipt: workflowFinalizationReceiptReference(
                      recovery.receipt,
                    ),
                    confirmation: structuredClone(
                      recovery.receipt.confirmation,
                    ),
                  };
                } else if (
                  current?.workflowRuntime?.finalization?.transactionId ===
                    recovery.transaction.transactionId &&
                  (current.workflowRuntime.finalization.status ===
                    "committed" ||
                    current.workflowRuntime.finalization.status ===
                      "rolled-back")
                ) {
                  await clearWorkflowFinalizationTransaction(
                    location.runRoot,
                    profile!,
                    location.contentSnapshotRoot,
                  );
                }
              }
            }
            if (usesWorkflowCheckpoints(profile)) {
              const result = await recoverCheckpointAwareRun(
                location,
                {
                  ...options,
                  compatibilityPolicy: policy,
                  ...(finalizationRecovery ? { finalizationRecovery } : {}),
                },
                transitionRecovered,
              );
              if (finalizationRecovery) {
                await clearWorkflowFinalizationTransaction(
                  location.runRoot,
                  profile!,
                  location.contentSnapshotRoot,
                );
              }
              return result;
            }
            const result = await resumeStoredRun(
              location,
              {
                ...options,
                ...(finalizationRecovery ? { finalizationRecovery } : {}),
              },
              transitionRecovered,
            );
            if (finalizationRecovery) {
              await clearWorkflowFinalizationTransaction(
                location.runRoot,
                profile!,
                location.contentSnapshotRoot,
              );
            }
            return result;
          },
          {
            allowStale: true,
            onBlocked: (error) => lockBlockedContinuation(location, error),
          },
        );
      });
    },
  };
}

const defaultRuntime = createWorkflowRuntime();

export const startWorkflowRun = defaultRuntime.start;

export const resumeWorkflowRun = defaultRuntime.resume;

export const submitWorkflowRun = defaultRuntime.submit;

export const recoverWorkflowRun = defaultRuntime.recover;
