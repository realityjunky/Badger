import { liveLease } from "../jobs.js";
import { RequestError } from "../http/errors.js";
import { AuthoringAssemblyReviewError } from "@realityjunky/badger";
import {
  isAuthoringJob,
  recordAssemblyFindings,
  stageMappedDraft,
  validateLaneResult,
} from "../authoring.js";
import type { ServiceConfig } from "../config.js";
import type { Queryable } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import type { BlobStore } from "../skills/blobs.js";
import { assessDraft } from "./assessment.js";
import {
  finishDraftingJob,
  releaseDraftingJob,
  renewDraftingJob,
  submitDraftingJob,
  type DraftingActor,
  type DraftingJobRow,
} from "./jobs.js";
import { isMappedReview } from "./report.js";

type SessionAction =
  | { action: "submit"; result: unknown; keepClaim: boolean }
  | { action: "finish"; assessmentHash?: unknown }
  | { action: "release"; reason?: string }
  | { action: "renew"; active: boolean };

type SessionOutcome =
  | { kind: "updated"; job: DraftingJobRow }
  | {
      kind: "not-ready";
      assessment: Awaited<ReturnType<typeof assessDraft>>;
    }
  | {
      kind: "assembly-failed";
      assessment: Awaited<ReturnType<typeof assessDraft>>;
      findings: string[];
    };

export async function updateDraftingSession(
  tx: Queryable,
  {
    config,
    dependencies: deps,
    blobs,
  }: {
    config: ServiceConfig;
    dependencies: ServiceDependencies;
    blobs: BlobStore;
  },
  actor: DraftingActor,
  job: DraftingJobRow,
  command: SessionAction,
): Promise<SessionOutcome> {
  if (command.action === "renew")
    return {
      kind: "updated",
      job: await renewDraftingJob(tx, deps, job, command.active),
    };
  if (command.action === "release")
    return {
      kind: "updated",
      job: await releaseDraftingJob(tx, deps, actor, job, command.reason),
    };

  const authoring = job.context_bundle.authoring;
  let saved = job;
  if (command.action === "submit") {
    saved = await submitDraftingJob(
      tx,
      deps,
      actor,
      job,
      command.result,
      blobs,
      command.keepClaim,
    );
    if (command.keepClaim || !authoring?.mapped || authoring.packageReview)
      return { kind: "updated", job: saved };
  } else if (job.result !== null) {
    if (isAuthoringJob(job))
      validateLaneResult(job, job.review_result ?? job.result);
    if (job.lease_kind === "agent") {
      const assessment = await assessDraft(tx, job, actor, blobs);
      if (
        assessment.state !== "ready-for-handoff" ||
        ((authoring?.packageReview || command.assessmentHash !== undefined) &&
          command.assessmentHash !== assessment.assessmentHash)
      )
        return { kind: "not-ready", assessment };
    }
  }

  const review = isMappedReview(saved);
  if (review) await tx.exec("savepoint mapped_assembly");
  const submitted =
    command.action === "finish"
      ? await finishDraftingJob(tx, deps, actor, saved)
      : saved;
  if (!authoring?.mapped) return { kind: "updated", job: submitted };
  try {
    submitted.staged = await stageMappedDraft(
      tx,
      config,
      deps,
      actor,
      submitted,
    );
  } catch (error) {
    if (!review || !(error instanceof AuthoringAssemblyReviewError))
      throw error;
    await tx.exec("rollback to savepoint mapped_assembly");
    await tx.exec("release savepoint mapped_assembly");
    const findings = await recordAssemblyFindings(tx, config, saved, error);
    return {
      kind: "assembly-failed",
      findings,
      assessment: await assessDraft(tx, saved, actor, blobs),
    };
  }
  if (!liveLease(job.lease_until, deps.clock.now()))
    throw new RequestError(409, "The drafting claim expired during handoff");
  if (review) await tx.exec("release savepoint mapped_assembly");
  return { kind: "updated", job: submitted };
}
