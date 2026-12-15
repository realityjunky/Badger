import {
  canonicalHash,
  reusePrefixWriting,
  type AuthoringLaneOutput,
  type PlanSnapshot,
  type PrefixReuse,
} from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import type { DraftingJobRow } from "./jobs.js";
import { mappedOutputReady } from "./report.js";

interface PriorWriting {
  package_id: string;
  package_hash: string;
  job_id: string;
  result_hash: string;
  previous_plan: string;
  previous_hash: string;
  current_plan: string;
  current_hash: string;
  entry: AuthoringLaneOutput;
  nodes: AuthoringLaneOutput;
  review: AuthoringLaneOutput;
}

export function prefixReuseReason(source: PrefixReuse) {
  return `Reused entry and ${source.nodeCount} Node drafts from package ${source.packageId}, job ${source.jobId}, result ${source.resultHash}. Review required for prefix ${source.toPrefix}.`;
}

export async function loadPrefixDraft(tx: Queryable, job: DraftingJobRow) {
  const authoring = job.context_bundle.authoring;
  if (
    job.status !== "queued" ||
    job.result ||
    job.review_result ||
    job.staged ||
    job.prefix_reuse ||
    job.kind !== "authoring-lane" ||
    job.lane_id !== "workflow-entry" ||
    job.context_bundle.findingWork ||
    !authoring?.mapped ||
    !authoring.packageReview ||
    !authoring.companion ||
    authoring.plan.depth !== "quick"
  )
    return null;
  const protocol = authoring.files.find(
    (file) =>
      file.path === authoring.handoff.writerMaterials?.workflowProtocolPath,
  );
  if (!protocol) return null;
  const prior = (
    await tx.query<PriorWriting>(
      `with target as (
      select * from workflow_packages where workflow_version_id=$1 and id=$2
        and invalidated_at is null and assembled_hash is null
    ), predecessor as (
      select previous.* from workflow_packages previous, target
      where previous.workflow_version_id=$1 and previous.invalidated_at is not null
        and previous.assembled_hash is not null
        and (previous.generated_at, previous.id) < (target.generated_at, target.id)
      order by previous.generated_at desc,previous.id desc limit 1
    ), outputs as (
      select distinct on (lane_id) lane_id, job_id, result_hash, output
      from mapped_package_outputs where package_id=(select id from predecessor)
      order by lane_id,revision desc
    )
    select previous.id package_id, previous.assembled_hash package_hash,
      entry.job_id,entry.result_hash,entry.output entry,nodes.output nodes,review.output review,
      old_plan.canonical_json previous_plan, old_plan.hash previous_hash,
      new_plan.canonical_json current_plan,new_plan.hash current_hash
    from predecessor previous join target on previous.implementation_files=target.implementation_files
    join plan_versions old_plan on old_plan.workflow_version_id=$1 and old_plan.hash=previous.plan_version_hash
    join plan_versions new_plan on new_plan.workflow_version_id=$1 and new_plan.hash=target.plan_version_hash
    join outputs entry on entry.lane_id='workflow-entry'
    join outputs nodes on nodes.lane_id='skill-core' and nodes.job_id=entry.job_id and nodes.result_hash=entry.result_hash
    join outputs review on review.lane_id='skill-review' and review.job_id=entry.job_id and review.result_hash=entry.result_hash
    join drafting_jobs source on source.id=entry.job_id and source.package_id=previous.id
    where source.workflow_version_id=$1 and source.deleted_at is null
      and source.status in ('submitted','accepted','cancelled')
      and coalesce(source.review_hash,source.result_hash)=entry.result_hash
      and previous.authoring_plan->>'depth'='quick'
      and previous.authoring_plan->>'protocolHash'=target.authoring_plan->>'protocolHash'
      and previous.authoring_plan->>'sourceEvidenceHash'=target.authoring_plan->>'sourceEvidenceHash'
      and not exists (select 1 from mapped_package_outputs where package_id=$2)`,
      [job.workflow_version_id, job.package_id],
    )
  ).rows[0];
  if (!prior) return null;
  try {
    const previous: PlanSnapshot = JSON.parse(prior.previous_plan);
    const current: PlanSnapshot = JSON.parse(prior.current_plan);
    const { entry, nodes, review } = prior;
    if (
      canonicalHash(previous) !== prior.previous_hash ||
      canonicalHash(current) !== prior.current_hash ||
      previous.workflowVersionId !== job.workflow_version_id ||
      current.workflowVersionId !== job.workflow_version_id ||
      canonicalHash(current.plan) !== authoring.plan.planHash ||
      canonicalHash({
        laneOutput: entry,
        nodeGuidance: nodes,
        packageReview: review,
      }) !== prior.result_hash ||
      ![entry, nodes, review].every(mappedOutputReady)
    )
      return null;
    return reusePrefixWriting({
      previous: previous.plan,
      current: current.plan,
      source: {
        packageId: prior.package_id,
        packageHash: prior.package_hash,
        jobId: prior.job_id,
        resultHash: prior.result_hash,
      },
      entry,
      nodes,
      review,
      handoff: authoring.handoff,
      protocol,
    });
  } catch {
    return null;
  }
}
