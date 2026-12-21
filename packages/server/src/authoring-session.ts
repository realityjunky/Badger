import {
  authoringSession,
  type AuthoringCommandTarget,
  type AuthoringReplayEntry,
  type AuthoringOutputReceipt,
  type CreatorState,
  type AuthoringPlan,
} from "@realityjunky/badger";
import type { DraftingJobRow } from "./drafting/jobs.js";
import { records } from "./records.js";
import type { ServiceDependencies } from "./dependencies.js";
import type { Queryable } from "./database/database.js";
import { RequestError } from "./http/errors.js";

export function authoringTarget(job: DraftingJobRow): AuthoringCommandTarget {
  return {
    generationId: job.package_id!,
    lane: job.lane_id!,
    combined: !!job.context_bundle.authoring?.packageReview,
    inputHash: job.input_hash,
  };
}

export function authoringTransaction(tx: Queryable, deps: ServiceDependencies) {
  const transaction = records(tx, deps);
  async function replay(
    state: CreatorState,
    packageId: string,
    plan: AuthoringPlan,
  ) {
    const history = await transaction.query<AuthoringReplayEntry>(
      `select lane_id as lane,output,revision,receipt from accepted_authoring_outputs where package_id=$1
     union all select lane_id as lane,output,revision,receipt from mapped_package_outputs where package_id=$1 order by revision`,
      [packageId],
    );
    return authoringSession.prepare(state, packageId, plan, history.rows);
  }
  async function save(
    job: DraftingJobRow,
    entries: Awaited<ReturnType<typeof authoringSession.accept>>,
    source: { personId: string } | { resultHash: string },
  ) {
    for (const { receipt, output } of entries) {
      const values = [
        job.id,
        receipt.generationId,
        receipt.revision,
        receipt.lane,
        JSON.stringify(output),
        JSON.stringify(receipt),
      ];
      if ("personId" in source) {
        await transaction.query(
          "insert into accepted_authoring_outputs(job_id,package_id,revision,lane_id,output,receipt,person_id,accepted_at) values($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)",
          [...values, source.personId, deps.clock.now()],
        );
      } else {
        await transaction.query(
          "insert into mapped_package_outputs(job_id,package_id,revision,lane_id,output,receipt,result_hash) values($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)",
          [...values, source.resultHash],
        );
      }
    }
  }
  return { replay, save };
}

export async function authoringReceipts(tx: Queryable, packageId: string) {
  return (
    await tx.query<{ receipt: AuthoringOutputReceipt }>(
      `select receipt from (select receipt,revision from accepted_authoring_outputs where package_id=$1 union all
   select receipt,revision from mapped_package_outputs where package_id=$1) outputs where receipt is not null order by revision`,
      [packageId],
    )
  ).rows.map((row) => row.receipt);
}

export async function checkAuthoringClaim(
  session: Awaited<ReturnType<typeof authoringSession.prepare>>,
  job: DraftingJobRow,
) {
  try {
    return await authoringSession.claim(session, authoringTarget(job));
  } catch {
    throw new RequestError(409, "The Authoring inputs changed");
  }
}
