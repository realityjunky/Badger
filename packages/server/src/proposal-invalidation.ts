import { cancelWorkflowJobs } from "./workflow-jobs.js";
import { invalidatePackage } from "./package-invalidation.js";
import { type WriteContext } from "./audit.js";
import type { Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";
import {
  invalidateGate,
  type GateConfirmation,
  type GateState,
} from "./gates.js";

/**
 * Writers of earlier stages hold the version lock before withdrawing
 * dependent work.
 * Each withdrawn job is recorded once: a cancelled job is final, so the worker
 * that claimed it finds it finished and records nothing more.
 */
export async function invalidateProposal(
  tx: Queryable,
  deps: ServiceDependencies,
  context: WriteContext,
  versionId: string,
  reason: string,
) {
  await invalidatePackage(tx, deps, context, versionId, reason);
  await invalidateGate(tx, deps, context, versionId, "proposal", reason, [
    "Engineer",
    "Workflow owner",
  ]);
  await cancelWorkflowJobs(tx, deps, context, versionId, "init", reason);
}

/**
 * The kernel derives the proposal, so its hash can change while the plan,
 * dossier, and pins stay the same, as after a kernel upgrade. An active
 * approval of another proposal hash then approves nothing current; the owner's
 * new approval supersedes it like any other invalidation.
 */
export async function supersedeStaleProposalApproval(
  tx: Queryable,
  deps: ServiceDependencies,
  context: WriteContext,
  versionId: string,
  active: GateConfirmation,
  current: GateState,
) {
  if (active.boundHashes.proposal === current.preview.boundHashes.proposal)
    return false;
  await invalidateProposal(
    tx,
    deps,
    context,
    versionId,
    "The kernel's proposal changed after its approval",
  );
  return true;
}
