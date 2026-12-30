import type { WorkflowDurabilityProfile } from "../types.js";
import { readWorkflowCheckpointIdentity } from "./checkpoints.js";
import {
  assertRuntimeCompatibility,
  type WorkflowRuntimeCompatibilityPolicy,
} from "./compatibility.js";
import {
  attachWorkflowFinding,
  boundWorkflowFindings,
  legacyBlockersFromFindings,
} from "./findings.js";
import type { ResolvedWorkflowRunLocation } from "./location.js";
import {
  acquireWorkflowRunLock,
  WorkflowRunLockBlockedError,
  type WorkflowRunLockHandle,
  type WorkflowRunLockOperation,
} from "./run-lock.js";
import { readWorkflowTransitionJournal } from "./transition-journal.js";
import type {
  WorkflowContinuation,
  WorkflowExecutionIdentity,
} from "./types.js";

import {
  continuationFromVerifiedRun,
  verifyStoredRun,
} from "./run-verification.js";

export async function withStructuredRuntimeErrors<T>(
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw attachWorkflowFinding(error);
  }
}

export function usesWorkflowRunLock(
  profile: WorkflowDurabilityProfile | undefined,
): boolean {
  return profile?.capabilities.includes("mutation-locks") ?? false;
}

export function usesWorkflowCheckpoints(
  profile: WorkflowDurabilityProfile | undefined,
): boolean {
  return profile?.capabilities.includes("verified-checkpoints") ?? false;
}

export function usesWorkflowContentSnapshots(
  profile: WorkflowDurabilityProfile | undefined,
): boolean {
  return profile?.capabilities.includes("content-snapshots") ?? false;
}

export function usesWorkflowFinalization(
  profile: WorkflowDurabilityProfile | undefined,
): boolean {
  return profile?.capabilities.includes("transactional-finalization") ?? false;
}

export async function durabilityProfileForLocation(
  location: ResolvedWorkflowRunLocation,
  options: {
    allowMalformedState?: boolean;
    policy?: WorkflowRuntimeCompatibilityPolicy;
    mutation?: boolean;
  } = {},
): Promise<WorkflowDurabilityProfile | undefined> {
  let state, readError;
  try {
    state = await location.readState(options);
  } catch (error) {
    if (error instanceof Error && "finding" in error) throw error;
    readError = error;
  }
  const check = (record: {
    runId: string;
    execution: WorkflowExecutionIdentity;
  }) => {
    if (options.mutation)
      assertRuntimeCompatibility(
        record.execution,
        record.runId,
        options.policy,
      );
    return record.execution.durabilityProfile;
  };
  const stored =
    state?.runtimeIdentity &&
    check({ runId: state.runId, execution: state.runtimeIdentity });
  if (stored && !options.allowMalformedState) return stored;
  const journal = await readWorkflowTransitionJournal(location.runRoot);
  if (journal) return check(journal);
  if (state) return stored;
  const checkpoint = await readWorkflowCheckpointIdentity(location.runRoot);
  if (checkpoint) return check(checkpoint);
  if (readError) throw readError;
  return undefined;
}

export async function withWorkflowRunLock<T>(
  location: ResolvedWorkflowRunLocation,
  operation: WorkflowRunLockOperation,
  profile: WorkflowDurabilityProfile | undefined,
  work: (lock?: WorkflowRunLockHandle) => Promise<T>,
  options: {
    allowStale?: boolean;
    onBlocked?: (error: WorkflowRunLockBlockedError) => Promise<T>;
  } = {},
): Promise<T> {
  if (!usesWorkflowRunLock(profile)) return work();
  let lock: WorkflowRunLockHandle;
  try {
    lock = await acquireWorkflowRunLock(location.runRoot, operation, {
      maxBytes: profile?.bounds.runLockBytes,
      allowStale: options.allowStale,
    });
  } catch (error) {
    if (error instanceof WorkflowRunLockBlockedError && options.onBlocked) {
      return options.onBlocked(error);
    }
    throw error;
  }
  try {
    return await work(lock);
  } finally {
    await lock.release();
  }
}

export async function lockBlockedContinuation(
  location: ResolvedWorkflowRunLocation,
  error: WorkflowRunLockBlockedError,
): Promise<WorkflowContinuation> {
  try {
    const verified = await verifyStoredRun(location);
    const base = await continuationFromVerifiedRun(verified, location.runRoot);
    const projected = boundWorkflowFindings([error.finding]);
    return {
      ...base,
      disposition: "blocked",
      findings: projected.findings,
      findingSummary: projected.summary,
      requiresUserDecision: projected.findings.some(
        (finding) => finding.requiresUserDecision,
      ),
      blockers: legacyBlockersFromFindings("blocked", projected.findings),
    };
  } catch {
    throw error;
  }
}
