import { randomUUID } from "crypto";
import { evaluateRuntime } from "./evals.js";
import {
  decideWithResolver,
  recordOutcomeWithResolver,
  startRun,
} from "./loop.js";
import {
  staticDeterministicResolver,
  type DeterministicResolver,
} from "./resolver.js";
import {
  appendTrajectory,
  clearPendingAction,
  readArtifacts,
  readPendingAction,
  readTrajectory,
  writeArtifacts,
  writePendingAction,
} from "./run-store.js";
import type {
  EngineRunMutationOverlay,
  EngineRunWriteOptions,
} from "./protected-run-file.js";
import { readRunState, writeRunState } from "./state.js";
import type {
  ActionOutcome,
  EngineAction,
  EvalResult,
  RunState,
  RuntimeIdentity,
  TrajectoryEvent,
  WorkflowRuntimeState,
} from "./types.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationReceiptReference,
  WorkflowFinalizationConfirmationRecord,
} from "../types.js";
import type { WorkflowArtifactMutation } from "./runtime-types.js";
import {
  createSkillSnapshot,
  readSkillSnapshot,
} from "../skill-runtime/snapshot.js";
import type {
  RuntimeEvalDefinition,
  SkillPackage,
} from "../skill-runtime/types.js";
import { validateSkillPackage } from "../skill-runtime/validate.js";
import {
  createWorkflowTransition,
  type WorkflowTransition,
} from "../workflow-runtime/transition-journal.js";
import {
  executeWorkflowRepairOperation,
  workflowRepairAction,
} from "../workflow-runtime/repair.js";

export interface ManualRunResult {
  state: RunState;
  action: EngineAction | null;
  evals: EvalResult[];
  reason?: string;
}

export interface StartManualRunOptions {
  confirmations?: Iterable<string>;
  runId?: string;
  runtimeIdentity?: RuntimeIdentity;
  workflowRuntime?: WorkflowRuntimeState;
  resolver?: DeterministicResolver<undefined>;
  prepareAction?: PreparePendingAction;
}

export interface ResumeManualRunOptions {
  decisionChoices?: EngineAction["choices"];
  outcome?: Omit<ActionOutcome, "actionId"> & { actionId?: string };
  confirmations?: Iterable<string>;
  resolver?: DeterministicResolver<undefined>;
  prepareAction?: PreparePendingAction;
  revisionFence?: () => void | Promise<void>;
  revisionStateFence?: () => void | Promise<void>;
  prepareOutcome?: PrepareOutcomeMutation;
  prepareFinalization?: PrepareFinalizationOutcome;
  finalizationRecovery?: FinalizationRecovery;
  finalizationRefresh?: FinalizationRefresh;
}

export type PrepareOutcomeMutation = (
  changeDir: string,
  state: RunState,
  outcome: ActionOutcome,
  mutationOverlay?: EngineRunMutationOverlay,
) => Promise<void>;

export interface PreparedFinalizationOutcome {
  state: RunState;
  action: EngineAction | null;
  reason?: string;
}

export type PrepareFinalizationOutcome = (
  changeDir: string,
  state: RunState,
  outcome: ActionOutcome,
  advanced: RunState,
  pending: EngineAction,
  mutationOverlay?: EngineRunMutationOverlay,
) => Promise<PreparedFinalizationOutcome | undefined>;

export interface FinalizationRecovery {
  status: "committed" | "rolled-back";
  transactionId: string;
  resultingRevision: number;
  receipt: WorkflowFinalizationReceiptReference;
  confirmation: WorkflowFinalizationConfirmationRecord;
}

export interface FinalizationRefresh {
  state: RunState;
  action: EngineAction;
}

export interface PendingActionPreparation {
  action: EngineAction | null;
  reason?: string;
  workflowRuntime?: WorkflowRuntimeState;
}

export type PreparePendingAction = (
  changeDir: string,
  pkg: SkillPackage,
  state: RunState,
  action: EngineAction,
  mutationOverlay?: EngineRunMutationOverlay,
) => Promise<PendingActionPreparation>;

interface ResumeManualWorkflowRunOptions extends ResumeManualRunOptions {
  artifactMutation?: WorkflowArtifactMutation;
}

function durabilityBound(
  state: RunState,
  key: keyof WorkflowDurabilityProfile["bounds"],
): number | undefined {
  return state.runtimeIdentity?.durabilityProfile?.bounds[key];
}

export interface ManualRunEvaluation {
  state: RunState;
  scope: RuntimeEvalDefinition["scope"];
  evals: EvalResult[];
}

export interface ManualRunUpgrade {
  state: RunState;
  changed: boolean;
}

async function existingRun(changeDir: string): Promise<RunState | null> {
  try {
    return await readRunState(changeDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function requiredRun(changeDir: string): Promise<RunState> {
  const state = await existingRun(changeDir);
  if (!state) throw new Error(`No Badger Run found in: ${changeDir}`);
  return state;
}

function validateStringRecord(value: unknown, label: string): void {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    if (typeof item !== "string") {
      throw new Error(`${label} values must be strings`);
    }
  }
}

function validateEvidenceRecord(value: unknown, label: string): void {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  try {
    JSON.stringify(value);
  } catch (error) {
    throw new Error(`${label} must be JSON-serializable`, { cause: error });
  }
}

function validateOutcome(outcome: ResumeManualRunOptions["outcome"]): void {
  if (!outcome || typeof outcome !== "object" || Array.isArray(outcome)) {
    throw new Error("Outcome must be an object");
  }
  if (outcome.actionId !== undefined && typeof outcome.actionId !== "string") {
    throw new Error("Outcome actionId must be a string");
  }
  if (outcome.status !== "succeeded" && outcome.status !== "failed") {
    throw new Error("Outcome status must be succeeded or failed");
  }
  if (typeof outcome.summary !== "string" || outcome.summary.length === 0) {
    throw new Error("Outcome summary must be a non-empty string");
  }
  validateStringRecord(outcome.artifacts, "Outcome artifacts");
  validateStringRecord(outcome.state, "Outcome state");
  validateStringRecord(outcome.routing, "Outcome routing");
  validateStringRecord(outcome.artifactVersions, "Outcome artifact versions");
  validateEvidenceRecord(outcome.evidence, "Outcome evidence");
}

function applyArtifactMutation(
  state: RunState,
  mutation: WorkflowArtifactMutation | undefined,
): RunState {
  if (!mutation) return state;
  if (!state.workflowRuntime) {
    throw new Error("Artifact mutation requires WorkflowRuntime state");
  }
  const existingReceiptIds = new Set(
    state.workflowRuntime.verificationReceipts?.map(
      (receipt) => receipt.receiptId,
    ) ?? [],
  );
  const verificationReceipts = (mutation.verificationReceipts ?? []).filter(
    (receipt) => {
      if (existingReceiptIds.has(receipt.receiptId)) return false;
      existingReceiptIds.add(receipt.receiptId);
      return true;
    },
  );
  return {
    ...state,
    workflowRuntime: {
      ...state.workflowRuntime,
      artifactVersions: [
        ...(state.workflowRuntime.artifactVersions ?? []),
        ...structuredClone(mutation.versions),
      ],
      artifactSelections: [
        ...(state.workflowRuntime.artifactSelections ?? []),
        ...structuredClone(mutation.selections),
      ],
      verificationReceipts: [
        ...(state.workflowRuntime.verificationReceipts ?? []),
        ...structuredClone(verificationReceipts),
      ],
    },
  };
}

function validatePendingState(
  state: RunState,
  pending: EngineAction | null,
): void {
  if (pending) {
    if (!state.pending || state.pending !== pending.id) {
      throw new Error("Pending action file does not match Run state");
    }
    if (state.status !== "waiting") {
      throw new Error(
        `Run state cannot have a pending action while status is ${state.status}`,
      );
    }
    return;
  }
  if (state.pending || state.status === "waiting") {
    throw new Error("Run state references a missing pending action");
  }
}

function validateSnapshotState(pkg: SkillPackage, state: RunState): void {
  if (
    pkg.definition.metadata.name !== state.skill ||
    pkg.definition.metadata.version !== state.skillVersion ||
    pkg.definition.orchestration.mode !== state.orchestration
  ) {
    throw new Error("Run state does not match Skill snapshot");
  }
}

async function appendEvent(
  changeDir: string,
  state: RunState,
  type: TrajectoryEvent["type"],
  data: Record<string, unknown>,
  options: EngineRunWriteOptions = {},
): Promise<void> {
  const trajectoryMaxBytes = durabilityBound(state, "trajectoryBytes");
  const trajectoryOptions = {
    ...options,
    ...(options.maxBytes === undefined && trajectoryMaxBytes !== undefined
      ? { maxBytes: trajectoryMaxBytes }
      : {}),
  };
  const trajectory = await readTrajectory(
    changeDir,
    state.trajectoryRef,
    trajectoryOptions,
  );
  await appendTrajectory(
    changeDir,
    state.trajectoryRef,
    {
      sequence: trajectory.length + 1,
      timestamp: new Date().toISOString(),
      type,
      runId: state.runId,
      data,
    },
    trajectoryOptions,
  );
}

async function persistDecision(
  changeDir: string,
  state: RunState,
  pkg: SkillPackage,
  confirmations: Iterable<string>,
  resolver: DeterministicResolver<undefined> = staticDeterministicResolver,
  prepareAction?: PreparePendingAction,
  mutationOverlay?: EngineRunMutationOverlay,
): Promise<ManualRunResult> {
  let decision = decideWithResolver(
    pkg,
    state,
    new Set(confirmations),
    resolver,
    undefined,
  );
  let action = decision.action;
  if (action && prepareAction) {
    const prepared = await prepareAction(
      changeDir,
      pkg,
      decision.state,
      action,
      mutationOverlay,
    );
    const preparedState = prepared.workflowRuntime
      ? { ...decision.state, workflowRuntime: prepared.workflowRuntime }
      : decision.state;
    if (!prepared.action) {
      if (prepared.workflowRuntime) {
        await writeRunState(
          changeDir,
          { ...state, workflowRuntime: prepared.workflowRuntime },
          mutationOverlay ? { overlay: mutationOverlay } : {},
        );
      }
      return {
        state: prepared.workflowRuntime
          ? { ...state, workflowRuntime: prepared.workflowRuntime }
          : state,
        action: null,
        evals: [],
        reason: prepared.reason ?? "Pending action preparation was blocked",
      };
    }
    decision = { ...decision, state: preparedState };
    action = prepared.action;
  }
  if (action) {
    const pendingMaxBytes = durabilityBound(
      decision.state,
      "pendingActionBytes",
    );
    await writePendingAction(changeDir, decision.state.pendingRef, action, {
      ...(pendingMaxBytes === undefined ? {} : { maxBytes: pendingMaxBytes }),
      ...(mutationOverlay ? { overlay: mutationOverlay } : {}),
    });
  }
  await writeRunState(
    changeDir,
    action ? decision.state : state,
    mutationOverlay ? { overlay: mutationOverlay } : {},
  );
  if (action) {
    await appendEvent(
      changeDir,
      decision.state,
      "action_proposed",
      { action },
      mutationOverlay ? { overlay: mutationOverlay } : {},
    );
  }
  return {
    state: action ? decision.state : state,
    action,
    evals: [],
    reason: decision.reason,
  };
}

async function evaluateAndRecord(
  changeDir: string,
  pkg: SkillPackage,
  state: RunState,
  scope: RuntimeEvalDefinition["scope"],
  artifacts: Record<string, string>,
  mutationOverlay?: EngineRunMutationOverlay,
): Promise<EvalResult[]> {
  const results = evaluateRuntime(pkg.evals, scope, state, artifacts);
  if (results.length > 0) {
    await appendEvent(
      changeDir,
      state,
      "eval_completed",
      { scope, results },
      mutationOverlay ? { overlay: mutationOverlay } : {},
    );
  }
  return results;
}

function normalizeStartOptions(
  value: Iterable<string> | StartManualRunOptions,
): StartManualRunOptions {
  if (
    value &&
    typeof value === "object" &&
    ("confirmations" in value ||
      "runId" in value ||
      "runtimeIdentity" in value ||
      "workflowRuntime" in value ||
      "resolver" in value ||
      "prepareAction" in value)
  ) {
    return value;
  }
  return { confirmations: value as Iterable<string> };
}

export async function startManualRun(
  pkg: SkillPackage,
  changeDir: string,
  options: Iterable<string> | StartManualRunOptions = [],
): Promise<ManualRunResult> {
  const startOptions = normalizeStartOptions(options);
  if (pkg.definition.orchestration.mode === "adaptive") {
    throw new Error("Adaptive orchestration requires an Agent candidate");
  }
  if (await existingRun(changeDir)) {
    throw new Error(`A Badger Run already exists in: ${changeDir}`);
  }

  const snapshot = await createSkillSnapshot(pkg, changeDir);
  if (
    startOptions.runtimeIdentity &&
    (startOptions.runtimeIdentity.snapshotHash !== snapshot.hash ||
      startOptions.runtimeIdentity.packageHash !== snapshot.hash)
  ) {
    throw new Error("Runtime identity hashes do not match the Skill snapshot");
  }
  const state = startRun(
    pkg,
    startOptions.runId ?? randomUUID(),
    snapshot.hash,
    startOptions.workflowRuntime,
  );
  if (startOptions.runtimeIdentity) {
    state.runtimeIdentity = structuredClone(startOptions.runtimeIdentity);
  }
  const transition: WorkflowTransition | undefined = startOptions
    .runtimeIdentity?.durabilityProfile
    ? createWorkflowTransition({
        runRoot: changeDir,
        runId: state.runId,
        operation: "workflow.start",
        execution: startOptions.runtimeIdentity,
        profile: startOptions.runtimeIdentity.durabilityProfile,
      })
    : undefined;
  if (!transition) {
    await writeRunState(changeDir, state);
    await appendEvent(changeDir, state, "run_started", {
      skill: state.skill,
      skillVersion: state.skillVersion,
      skillHash: state.skillHash,
      ...(state.runtimeIdentity
        ? { runtimeIdentity: structuredClone(state.runtimeIdentity) }
        : {}),
    });
  } else {
    await writeRunState(changeDir, state, { overlay: transition });
    await appendEvent(
      changeDir,
      state,
      "run_started",
      {
        skill: state.skill,
        skillVersion: state.skillVersion,
        skillHash: state.skillHash,
        ...(state.runtimeIdentity
          ? { runtimeIdentity: structuredClone(state.runtimeIdentity) }
          : {}),
      },
      { overlay: transition },
    );
  }
  const result = await persistDecision(
    changeDir,
    state,
    pkg,
    startOptions.confirmations ?? [],
    startOptions.resolver,
    startOptions.prepareAction,
    transition,
  );
  await transition?.commit();
  return result;
}

async function resumeManualRunInternal(
  changeDir: string,
  options: ResumeManualWorkflowRunOptions = {},
): Promise<ManualRunResult> {
  const state = await requiredRun(changeDir);
  const pkg = await readSkillSnapshot(changeDir, state.skillHash);
  validateSnapshotState(pkg, state);
  if (pkg.definition.orchestration.mode === "adaptive") {
    throw new Error("Adaptive orchestration requires an Agent candidate");
  }
  const resolver = options.resolver ?? staticDeterministicResolver;

  const pendingMaxBytes = durabilityBound(state, "pendingActionBytes");
  const pending = await readPendingAction(
    changeDir,
    state.pendingRef,
    pendingMaxBytes === undefined ? {} : { maxBytes: pendingMaxBytes },
  );
  if (!options.outcome) {
    if (options.finalizationRefresh) {
      if (!pending || !pending.finalization || state.status !== "waiting") {
        throw new Error("Workflow finalization refresh state is missing");
      }
      const transition = state.runtimeIdentity?.durabilityProfile
        ? createWorkflowTransition({
            runRoot: changeDir,
            runId: state.runId,
            operation: "workflow.resume",
            execution: state.runtimeIdentity,
            profile: state.runtimeIdentity.durabilityProfile,
          })
        : undefined;
      await clearPendingAction(changeDir, state.pendingRef, {
        ...(transition ? { overlay: transition } : {}),
      });
      await writePendingAction(
        changeDir,
        state.pendingRef,
        options.finalizationRefresh.action,
        transition ? { overlay: transition } : {},
      );
      await appendEvent(
        changeDir,
        options.finalizationRefresh.state,
        "action_proposed",
        { action: options.finalizationRefresh.action },
        transition ? { overlay: transition } : {},
      );
      await writeRunState(
        changeDir,
        options.finalizationRefresh.state,
        transition ? { overlay: transition } : {},
      );
      await transition?.commit();
      return {
        state: options.finalizationRefresh.state,
        action: options.finalizationRefresh.action,
        evals: [],
      };
    }
    if (options.finalizationRecovery) {
      if (
        !pending ||
        !pending.finalization ||
        !state.workflowRuntime?.finalization
      ) {
        throw new Error("Workflow finalization recovery state is missing");
      }
      const transition = state.runtimeIdentity?.durabilityProfile
        ? createWorkflowTransition({
            runRoot: changeDir,
            runId: state.runId,
            operation: "workflow.submit",
            execution: state.runtimeIdentity,
            profile: state.runtimeIdentity.durabilityProfile,
          })
        : undefined;
      const confirmationCount =
        (state.workflowRuntime.finalization.confirmationCount ?? 0) + 1;
      const finalization = {
        schemaVersion: 1 as const,
        status:
          options.finalizationRecovery.status === "committed"
            ? ("committed" as const)
            : ("rolled-back" as const),
        planHash: pending.finalization.planHash,
        revision: options.finalizationRecovery.resultingRevision,
        sourceActionId: pending.finalization.sourceActionId,
        planRevision: pending.finalization.planRevision,
        transactionId: options.finalizationRecovery.transactionId,
        confirmationActionId: pending.id,
        confirmationCount,
        receipt: structuredClone(options.finalizationRecovery.receipt),
      };
      const recoveredState: RunState = {
        ...state,
        iteration: state.iteration + 1,
        pending: null,
        status:
          options.finalizationRecovery.status === "committed"
            ? "completed"
            : "blocked",
        workflowRuntime: {
          ...structuredClone(state.workflowRuntime),
          revision: options.finalizationRecovery.resultingRevision,
          finalization,
        },
      };
      await appendEvent(
        changeDir,
        state,
        "action_completed",
        {
          action: pending,
          finalizationConfirmation: structuredClone(
            options.finalizationRecovery.confirmation,
          ),
          outcome: {
            actionId: pending.id,
            status: "succeeded",
            summary: "Recovered Workflow finalization.",
            kind: "decision",
            decisionId: pending.finalization.decisionId,
            reviewer: structuredClone(
              options.finalizationRecovery.confirmation.reviewer,
            ),
            finalization: {
              planHash: pending.finalization.planHash,
              decisionId: pending.finalization.decisionId,
              choiceId: options.finalizationRecovery.confirmation.choiceId,
              contentSnapshotHash: pending.finalization.contentSnapshotHash,
              verificationReceiptIds: [
                ...pending.finalization.verificationReceiptIds,
              ],
            },
          },
        },
        transition ? { overlay: transition } : {},
      );
      await clearPendingAction(changeDir, state.pendingRef, {
        ...(transition ? { overlay: transition } : {}),
      });
      await writeRunState(
        changeDir,
        recoveredState,
        transition ? { overlay: transition } : {},
      );
      await transition?.commit();
      return {
        state: recoveredState,
        action: null,
        evals: [],
        ...(options.finalizationRecovery.status === "rolled-back"
          ? { reason: "Workflow finalization was rolled back" }
          : {}),
      };
    }
    validatePendingState(state, pending);
    if (pending) {
      return { state, action: pending, evals: [] };
    }
    if (state.status !== "running") {
      return {
        state,
        action: null,
        evals: [],
        reason: `Run is ${state.status}`,
      };
    }
    const transition = state.runtimeIdentity?.durabilityProfile
      ? createWorkflowTransition({
          runRoot: changeDir,
          runId: state.runId,
          operation: "workflow.resume",
          execution: state.runtimeIdentity,
          profile: state.runtimeIdentity.durabilityProfile,
        })
      : undefined;
    const result = await persistDecision(
      changeDir,
      state,
      pkg,
      options.confirmations ?? [],
      resolver,
      options.prepareAction,
      transition,
    );
    await transition?.commit();
    return result;
  }

  if (!pending || !state.pending) {
    throw new Error("No pending action accepts an outcome");
  }
  if (state.pending !== pending.id) {
    throw new Error("Pending action file does not match Run state");
  }
  validatePendingState(state, pending);

  validateOutcome(options.outcome);
  if (
    options.outcome.actionId !== undefined &&
    options.outcome.actionId !== pending.id
  ) {
    throw new Error(
      `Outcome does not match pending action: ${options.outcome.actionId}`,
    );
  }
  const outcome: ActionOutcome = { ...options.outcome, actionId: pending.id };
  const transition = state.runtimeIdentity?.durabilityProfile
    ? createWorkflowTransition({
        runRoot: changeDir,
        runId: state.runId,
        operation: "workflow.submit",
        execution: state.runtimeIdentity,
        profile: state.runtimeIdentity.durabilityProfile,
      })
    : undefined;
  await options.prepareOutcome?.(changeDir, state, outcome, transition);
  let advanced = applyArtifactMutation(
    recordOutcomeWithResolver(pkg, state, outcome, resolver, undefined),
    options.artifactMutation,
  );
  const preparedFinalization = await options.prepareFinalization?.(
    changeDir,
    state,
    outcome,
    advanced,
    pending,
    transition,
  );
  let finalizationAction: EngineAction | null = null;
  if (preparedFinalization) {
    advanced = preparedFinalization.state;
    finalizationAction = preparedFinalization.action;
  }
  const artifactsMaxBytes = durabilityBound(state, "artifactsBytes");
  const artifactReadOptions = {
    ...(artifactsMaxBytes === undefined ? {} : { maxBytes: artifactsMaxBytes }),
    ...(transition ? { overlay: transition } : {}),
  };
  const artifacts = {
    ...(await readArtifacts(
      changeDir,
      state.artifactsRef,
      artifactReadOptions,
    )),
    ...(outcome.artifacts ?? {}),
    ...(options.artifactMutation?.artifactPaths ?? {}),
  };
  await options.revisionFence?.();
  const artifactWriteOptions = {
    ...(options.revisionFence ? { beforeCommit: options.revisionFence } : {}),
    ...(artifactsMaxBytes === undefined ? {} : { maxBytes: artifactsMaxBytes }),
    ...(transition ? { overlay: transition } : {}),
  };
  await writeArtifacts(
    changeDir,
    state.artifactsRef,
    artifacts,
    artifactWriteOptions,
  );
  const trajectoryMaxBytes = durabilityBound(state, "trajectoryBytes");
  const trajectoryWriteOptions = {
    ...(options.revisionFence ? { beforeCommit: options.revisionFence } : {}),
    ...(trajectoryMaxBytes === undefined
      ? {}
      : { maxBytes: trajectoryMaxBytes }),
    ...(transition ? { overlay: transition } : {}),
  };
  const decisionReceipt = advanced.workflowRuntime?.decisionReceipts.find(
    (receipt) => receipt.actionId === pending.id,
  );
  await appendEvent(
    changeDir,
    state,
    "action_completed",
    {
      action:
        options.decisionChoices && outcome.kind === "decision"
          ? { ...pending, choices: options.decisionChoices }
          : pending,
      outcome,
      ...(decisionReceipt ? { decisionReceipt } : {}),
    },
    trajectoryWriteOptions,
  );

  await clearPendingAction(changeDir, advanced.pendingRef, {
    ...(options.revisionFence ? { beforeRemove: options.revisionFence } : {}),
    ...(transition ? { overlay: transition } : {}),
  });
  const stateFence = options.revisionStateFence ?? options.revisionFence;
  await writeRunState(changeDir, advanced, {
    ...(stateFence ? { beforeCommit: stateFence } : {}),
    ...(transition ? { overlay: transition } : {}),
  });

  const repairAction = advanced.workflowRuntime?.repairEpisode?.pendingDecision
    ? workflowRepairAction(
        advanced.workflowRuntime.repairEpisode.pendingDecision,
      )
    : null;
  const nextAction = finalizationAction ?? repairAction;
  if (nextAction) {
    await writePendingAction(changeDir, advanced.pendingRef, nextAction, {
      ...(transition ? { overlay: transition } : {}),
    });
    await appendEvent(
      changeDir,
      advanced,
      "action_proposed",
      { action: nextAction },
      transition ? { overlay: transition } : {},
    );
  }

  const evals = await evaluateAndRecord(
    changeDir,
    pkg,
    advanced,
    "step",
    artifacts,
    transition,
  );
  if (advanced.status === "completed") {
    evals.push(
      ...(await evaluateAndRecord(
        changeDir,
        pkg,
        advanced,
        "completion",
        artifacts,
        transition,
      )),
    );
    await transition?.commit();
    return { state: advanced, action: null, evals };
  }
  if (advanced.status !== "running") {
    await transition?.commit();
    return {
      state: advanced,
      action: nextAction,
      evals,
      ...(nextAction
        ? {}
        : {
            reason: preparedFinalization?.reason ?? `Run is ${advanced.status}`,
          }),
    };
  }

  const materializeNextAction = () =>
    persistDecision(
      changeDir,
      advanced,
      pkg,
      options.confirmations ?? [],
      resolver,
      options.prepareAction,
      transition,
    );
  const latestRepairRecord =
    advanced.workflowRuntime?.repairEpisode?.history.at(-1);
  const automaticRepair =
    options.outcome?.status === "failed" &&
    latestRepairRecord?.kind === "failure"
      ? latestRepairRecord.automaticRepair
      : undefined;
  const automaticExecutionCount = automaticRepair
    ? (advanced.workflowRuntime?.repairEpisode?.history.filter(
        (record) =>
          record.kind === "failure" &&
          record.automaticRepair?.id === automaticRepair.id,
      ).length ?? 0)
    : 0;
  const next = automaticRepair
    ? await executeWorkflowRepairOperation(
        automaticRepair,
        automaticExecutionCount,
        materializeNextAction,
      )
    : await materializeNextAction();
  await transition?.commit();
  return { ...next, evals };
}

export async function resumeManualRun(
  changeDir: string,
  options: ResumeManualRunOptions = {},
): Promise<ManualRunResult> {
  return resumeManualRunInternal(changeDir, options);
}

export async function resumeManualWorkflowRun(
  changeDir: string,
  options: ResumeManualRunOptions,
  artifactMutation: WorkflowArtifactMutation,
): Promise<ManualRunResult> {
  return resumeManualRunInternal(changeDir, {
    ...options,
    artifactMutation,
  });
}

export async function evaluateManualRun(
  changeDir: string,
  scope: RuntimeEvalDefinition["scope"],
): Promise<ManualRunEvaluation> {
  const state = await requiredRun(changeDir);
  const pkg = await readSkillSnapshot(changeDir, state.skillHash);
  validateSnapshotState(pkg, state);
  const artifactsMaxBytes = durabilityBound(state, "artifactsBytes");
  const artifacts = await readArtifacts(
    changeDir,
    state.artifactsRef,
    artifactsMaxBytes === undefined ? {} : { maxBytes: artifactsMaxBytes },
  );
  return {
    state,
    scope,
    evals: evaluateRuntime(pkg.evals, scope, state, artifacts),
  };
}

export async function upgradeManualRun(
  changeDir: string,
  pkg: SkillPackage,
): Promise<ManualRunUpgrade> {
  const errors = validateSkillPackage(pkg);
  if (errors.length > 0) {
    throw new Error(
      `Invalid replacement Skill:\n${errors.map((error) => `  - ${error}`).join("\n")}`,
    );
  }

  const state = await requiredRun(changeDir);
  const current = await readSkillSnapshot(changeDir, state.skillHash);
  validateSnapshotState(current, state);
  const pending = await readPendingAction(changeDir, state.pendingRef);
  if (state.pending || pending || state.status === "waiting") {
    throw new Error("Cannot upgrade while an action is pending");
  }
  if (pkg.definition.metadata.name !== current.definition.metadata.name) {
    throw new Error(
      `Skill name is incompatible: ${current.definition.metadata.name} -> ${pkg.definition.metadata.name}`,
    );
  }
  if (
    pkg.definition.orchestration.mode !== current.definition.orchestration.mode
  ) {
    throw new Error(
      `Orchestration mode is incompatible: ${current.definition.orchestration.mode} -> ${pkg.definition.orchestration.mode}`,
    );
  }
  if (
    state.currentStep !== null &&
    !pkg.definition.orchestration.steps?.some(
      (step) => step.id === state.currentStep,
    )
  ) {
    throw new Error(
      `Current step is missing from replacement Skill: ${state.currentStep}`,
    );
  }

  const snapshot = await createSkillSnapshot(pkg, changeDir);
  if (snapshot.hash === state.skillHash) return { state, changed: false };

  const upgraded: RunState = {
    ...state,
    skillVersion: pkg.definition.metadata.version,
    skillHash: snapshot.hash,
  };
  await writeRunState(changeDir, upgraded);
  await appendEvent(changeDir, upgraded, "state_migrated", {
    kind: "manual-skill-upgrade",
    fromVersion: state.skillVersion,
    toVersion: upgraded.skillVersion,
    fromHash: state.skillHash,
    toHash: upgraded.skillHash,
  });
  return { state: upgraded, changed: true };
}
