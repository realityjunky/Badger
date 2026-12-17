import {
  isMappedReview,
  mappedDraftReadiness,
  mappedOutputReady,
  packageOutputs,
  reviewTarget,
} from "./drafting/report.js";
import { validateDraftResult, type PackageDraft } from "./drafting/schema.js";
import { loadPrefixDraft, prefixReuseReason } from "./drafting/prefix-reuse.js";
import { invalidateEvaluations } from "./package-invalidation.js";
import { enqueueEvaluation } from "./evaluations.js";
import { invalidateGate } from "./gates.js";
import { promises as fs } from "node:fs";
import {
  findingHandoff,
  readFindings,
  findingGate,
  type FindingWorkContext,
} from "./findings.js";
import path from "node:path";
import { createHash } from "node:crypto";
import { readPromptTemplate } from "./prompt-templates.js";
import {
  AUTHORING_GENERATOR_CONTRACT_VERSION,
  AUTHORING_INPUT_LIMIT_BYTES,
  AUTHORING_OUTPUT_LIMIT_BYTES,
  type AuthoringAssemblyReviewError,
  authoringReadiness,
  authoringSessionGateway,
  buildAuthoringHandoff,
  createWorkflowKernel,
  generateFromApprovedProposal,
  recordAuthoring,
  assemblePackage,
  canonicalHash,
  preflightWriterGuidance,
  type WorkflowProtocol,
  validateAuthoringLaneOutput,
  type AuthoringLaneId,
  type AuthoringLaneAction,
  type AuthoringLaneFinding,
  type AuthoringLaneOutput,
  type AuthoringRepairTarget,
  type CreatorState,
} from "@realityjunky/badger";
import type { Queryable } from "./database/database.js";
import type { ServiceConfig } from "./config.js";
import type { ServiceDependencies } from "./dependencies.js";
import { recordAudit, type WriteContext } from "./audit.js";
import { generationInputs, readPackage } from "./packages.js";
import { readKernelState, publicKernelMessage } from "./proposals.js";
import { workspaceLocation } from "./workflow-source.js";
import { RequestError } from "./http/errors.js";
import { createRound, saveQuestion } from "./questionnaire/store.js";
import {
  auditJob,
  finishInbox,
  publicDraftingJob,
  readDraftingJobs,
  type DraftingActor,
  type DraftingJobRow,
} from "./drafting/jobs.js";
import { draftingContext } from "./drafting/context.js";
import { readDossierHead } from "./dossier.js";

export const isAuthoringJob = (job: { kind: string }) =>
  job.kind === "authoring-lane" || job.kind === "review-vote";
const sha = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

function assertCurrentGenerator(state: CreatorState) {
  if (
    state.authoring?.generatorContractVersion !==
    AUTHORING_GENERATOR_CONTRACT_VERSION
  )
    throw new RequestError(
      409,
      "The Badger package generator changed; regenerate the scaffold to continue authoring",
    );
}

/**
 * Kernel output as readers and Agents see it: an absolute path under the
 * Project root becomes Project-relative, and `aliases` rename exact paths.
 */
function portablePaths(
  root: string,
  value: unknown,
  aliases: ReadonlyMap<string, string> = new Map(),
): any {
  if (typeof value === "string") {
    const alias = aliases.get(value);
    if (alias) return alias;
    if (path.isAbsolute(value)) {
      const relative = path.relative(root, value);
      if (
        relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
      )
        return relative.split(path.sep).join("/") || ".";
    }
    return value;
  }
  if (Array.isArray(value))
    return value.map((entry) => portablePaths(root, entry, aliases));
  return value && typeof value === "object"
    ? Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          portablePaths(root, entry, aliases),
        ]),
      )
    : value;
}

export async function loadAuthoring(
  tx: Queryable,
  config: ServiceConfig,
  versionId: string,
) {
  const saved = await readPackage(tx, versionId);
  const persisted = await readKernelState(tx, versionId);
  if (!saved || !persisted)
    throw new RequestError(409, "Generate the package before authoring");
  const { root } = workspaceLocation(config, versionId);
  const kernel = createWorkflowKernel({
    projectRoot: root,
    stateNamespace: persisted.state_namespace,
  });
  if (
    (await kernel.stateHash(JSON.parse(persisted.state_json).name)) !==
    persisted.hash
  )
    throw new RequestError(409, "The committed Creator state needs recovery");
  const state = await kernel.readState(JSON.parse(persisted.state_json).name);
  const readiness = await authoringReadiness(state);
  return { saved, persisted, state, readiness, root };
}

export async function authoringView(
  tx: Queryable,
  config: ServiceConfig,
  versionId: string,
) {
  const loaded = await loadAuthoring(tx, config, versionId);
  const followUps = await tx.query<{
    job_id: string;
    lane_id: string;
    question_id: string | null;
    repair_job_id: string | null;
    target_stage: AuthoringRepairTarget["stage"] | null;
    target_id: string | null;
    plan_draft_job_id: string | null;
  }>(
    `select follow_up.job_id, follow_up.lane_id, follow_up.question_id,
       follow_up.repair_job_id, follow_up.target_stage, follow_up.target_id,
       plan_draft.id as plan_draft_job_id
     from authoring_follow_ups follow_up
     left join drafting_jobs plan_draft
       on plan_draft.id = follow_up.plan_draft_job_id and plan_draft.deleted_at is null
     where follow_up.package_id = $1 order by follow_up.job_id`,
    [loaded.saved.id],
  );
  const allJobs = await readDraftingJobs(tx, versionId);
  const currentJobs = await Promise.all(
    allJobs
      .filter((job) => job.package_id === loaded.saved.id)
      .map((job) => preparePrefixDraft(tx, job, "preview")),
  );
  const reviewer = allJobs
    .filter(
      (job) =>
        job.package_id === loaded.saved.id &&
        isMappedReview(job) &&
        (job.status === "claimed" || job.status === "submitted"),
    )
    .at(-1);
  const reviewLane = loaded.readiness.lanes["skill-review"];
  if (reviewer && reviewLane) {
    reviewLane.blockers.push(...(await readAssemblyFindings(tx, reviewer)));
  }
  return {
    mapped:
      !!loaded.saved.authoring_plan.semanticDossier?.workingDossier?.content
        .contract,
    planRepairs: allJobs
      .filter(
        (job) =>
          job.context_bundle.planRepair?.packageId === loaded.saved.id &&
          job.status !== "cancelled",
      )
      .map((job) => ({
        id: job.id,
        status: job.status,
        wave: job.context_bundle.planRepair!.wave,
      })),
    packageId: loaded.saved.id,
    current: loaded.saved.invalidated_at === null,
    readiness: portablePaths(loaded.root, loaded.readiness),
    jobs: currentJobs.map(publicDraftingJob),
    followUps: followUps.rows.map((r) => ({
      jobId: r.job_id,
      laneId: r.lane_id,
      questionId: r.question_id,
      repairJobId: r.repair_job_id,
      stage: r.target_stage,
      targetId: r.target_id,
      planDraftId: r.plan_draft_job_id,
    })),
  };
}

export async function readAuthoringStageFinding(
  tx: Queryable,
  versionId: string,
  jobId: string,
) {
  const { rows } = await tx.query<{
    jobId: string;
    laneId: AuthoringLaneId;
    targetHash: string;
    action: AuthoringLaneAction;
    findings: AuthoringLaneFinding[];
  }>(
    `select f.job_id as "jobId", f.lane_id as "laneId", f.target_hash as "targetHash",
       o.output->'action' as action, coalesce(o.output->'findings', '[]'::jsonb) as findings
     from authoring_follow_ups f
     join accepted_authoring_outputs o on o.job_id = f.job_id
     join workflow_packages p on p.id = f.package_id
     where p.workflow_version_id = $1 and f.job_id = $2 and f.target_stage is not null`,
    [versionId, jobId],
  );
  if (!rows[0]) throw new RequestError(404, "No such Authoring stage finding");
  return { finding: rows[0] };
}

export function laneInput(
  loaded: Awaited<ReturnType<typeof loadAuthoring>>,
  lane: AuthoringLaneId,
): string {
  const dependencies = loaded.saved.authoring_plan.lanes.find(
    (l) => l.id === lane,
  )!.dependencies;
  return canonicalHash({
    packageId: loaded.saved.id,
    authoringInputHash: loaded.state.authoring!.authoringInputHash,
    own: loaded.readiness.records[lane]?.authoredMaterialHash ?? null,
    ...(lane === "workflow-entry" &&
      loaded.saved.authoring_plan.semanticDossier?.workingDossier?.content
        .contract && { nodeGuidance: laneInput(loaded, "skill-core") }),
    dependencies: dependencies.map((id) => ({
      lane: id,
      hash: loaded.readiness.records[id]?.authoredMaterialHash ?? null,
    })),
  });
}

function jobInput(
  loaded: Awaited<ReturnType<typeof loadAuthoring>>,
  lane: AuthoringLaneId,
  combined: boolean,
) {
  const writer = laneInput(loaded, lane);
  return combined
    ? canonicalHash({ writer, review: laneInput(loaded, "skill-review") })
    : writer;
}

export async function reconcileAuthoringJobs(
  tx: Queryable,
  config: ServiceConfig,
  deps: ServiceDependencies,
  actor: DraftingActor,
  versionId: string,
  jobs: DraftingJobRow[],
) {
  const active = jobs.filter(
    (j) =>
      isAuthoringJob(j) &&
      ["queued", "claimed", "submitted"].includes(j.status) &&
      !j.staged,
  );
  if (!active.length) return;
  const loaded = await loadAuthoring(tx, config, versionId);
  for (const job of active) {
    const dispatch = await authoringSessionGateway().decide({
      state: loaded.state,
      operation: "dispatch",
      lane: job.lane_id!,
    });
    if (
      job.package_id === loaded.saved.id &&
      loaded.saved.invalidated_at === null &&
      dispatch.allowed &&
      job.input_hash ===
        jobInput(
          loaded,
          job.lane_id!,
          !!job.context_bundle.authoring?.packageReview,
        )
    )
      continue;
    const updated = (
      await tx.query<DraftingJobRow>(
        "update drafting_jobs set status = 'cancelled', revision = revision + 1, lease_id = null, lease_person_id = null, lease_token_id = null, lease_agent_host = null, lease_until = null, lease_kind = null, lease_activity_at = null, updated_at = $2 where id = $1 returning *",
        [job.id, deps.clock.now()],
      )
    ).rows[0]!;
    await auditJob(
      tx,
      deps,
      actor,
      updated,
      "cancelled",
      job.revision,
      "The package or accepted lane inputs changed",
    );
    Object.assign(job, updated);
    await tx.query(
      "update inbox_items set state = 'done', revision = revision + 1, updated_at = $2 where drafting_job_id = $1 and state <> 'done'",
      [job.id, deps.clock.now()],
    );
  }
}

async function boundedBundle(
  loaded: Awaited<ReturnType<typeof loadAuthoring>>,
  lane: AuthoringLaneId,
  id: string,
  prefix = "inputs/",
) {
  const outputPath = path.join(loaded.root, "agent-outputs", `${id}.json`);
  const handoff = await buildAuthoringHandoff({
    state: loaded.state,
    lane,
    includeWriterMaterials:
      lane === "workflow-entry" &&
      !!loaded.saved.authoring_plan.semanticDossier?.workingDossier?.content
        .contract,
    outputPath,
  });
  const aliases = new Map(
    handoff.inputPaths.map((file, i) => [
      file,
      `${prefix}${i}-${path.basename(file)}`,
    ]),
  );
  const implementationHashes = new Map<string, string>();
  for (const fragment of handoff.writerMaterials?.fragments ?? []) {
    implementationHashes.set(aliases.get(fragment.path)!, fragment.sha256);
  }
  if (handoff.reviewMaterials) {
    for (const entry of [
      ...handoff.reviewMaterials.fragments,
      handoff.reviewMaterials.hook,
      handoff.reviewMaterials.hookImplementation,
    ]) {
      implementationHashes.set(aliases.get(entry.path)!, entry.sha256);
    }
  }
  for (const file of loaded.saved.implementation_files) {
    const absolute = path.join(loaded.state.generated!.packageRoot, file.path);
    const inputPath = "inputs/package/" + file.path;
    aliases.set(absolute, inputPath);
    implementationHashes.set(inputPath, sha(file.content));
  }
  aliases.set(outputPath, "result.json");
  const portable = (value: unknown) =>
    portablePaths(loaded.root, value, aliases);
  const files = [];
  let total = 0;
  for (const file of handoff.inputPaths) {
    const stat = await fs.lstat(file);
    if (!stat.isFile())
      throw new RequestError(413, "Authoring input must be a regular file");
    if (stat.size > AUTHORING_INPUT_LIMIT_BYTES - total)
      throw new RequestError(413, "The bounded authoring inputs exceed 16 MiB");
    const bytes = await fs.readFile(file);
    total += bytes.length;
    if (total > AUTHORING_INPUT_LIMIT_BYTES)
      throw new RequestError(413, "The bounded authoring inputs exceed 16 MiB");
    let text = bytes.toString("utf8");
    if (
      file === handoff.commonInputPath ||
      file === handoff.confirmedProposal.path
    )
      text = JSON.stringify(portable(JSON.parse(text)), null, 2);
    const inputPath = aliases.get(file)!;
    const hash = sha(text);
    const reviewed = implementationHashes.get(inputPath);
    if (reviewed !== undefined && reviewed !== hash)
      throw new RequestError(
        409,
        "A dispatched file differs from the reviewed package source or inventory",
      );
    files.push({ path: inputPath, text, hash });
  }
  const projectedHandoff = portable(handoff) as typeof handoff;
  const proposal = files.find(
    (file) => file.path === projectedHandoff.confirmedProposal.path,
  )!;
  projectedHandoff.confirmedProposal.hash = proposal.hash;
  const common = files.find(
    (file) => file.path === projectedHandoff.commonInputPath,
  )!;
  const commonInput = JSON.parse(common.text);
  commonInput.confirmedProposal = projectedHandoff.confirmedProposal;
  common.text = JSON.stringify(commonInput, null, 2);
  common.hash = sha(common.text);
  return {
    packageId: loaded.saved.id,
    lane,
    plan: portable(loaded.saved.authoring_plan),
    handoff: projectedHandoff,
    files,
    repair: loaded.readiness.records[lane]?.action ?? null,
    priorFindings: loaded.readiness.records[lane]?.findings ?? [],
  };
}

async function priorGuidance(
  tx: Queryable,
  versionId: string,
  plan: NonNullable<DraftingJobRow["context_bundle"]["authoring"]>["plan"],
) {
  const { rows } = await tx.query<{
    jobId: string;
    packageId: string;
    resultHash: string;
    lane: string;
    artifacts: { path: string; content: string }[];
  }>(
    `select distinct on (output->>'lane') j.id as "jobId", j.package_id as "packageId",
          coalesce(j.review_hash,j.result_hash) as "resultHash", output->>'lane' as lane, output->'artifacts' as artifacts
        from drafting_jobs j join workflow_packages p on p.id=j.package_id
        cross join lateral (values (coalesce(j.review_result,j.result)->'laneOutput'),
                                   (coalesce(j.review_result,j.result)->'nodeGuidance')) as parts(output)
        where j.workflow_version_id=$1 and j.lane_id in ('workflow-entry','skill-core')
          and j.deleted_at is null and j.status <> 'rejected'
          and (j.status <> 'cancelled' or p.invalidated_at is not null)
          and output->>'lane' in ('workflow-entry','skill-core') and jsonb_typeof(output->'artifacts')='array'
          and jsonb_array_length(output->'artifacts') > 0
        order by output->>'lane',p.generated_at desc,j.created_at desc,j.id desc`,
    [versionId],
  );
  return rows
    .map((row) => {
      const leaves = new Set(
        plan.lanes.find((definition) => definition.id === row.lane)
          ?.contentLeaves,
      );
      const artifacts = row.artifacts
        .filter(
          (artifact) =>
            leaves.has(artifact.path) && typeof artifact.content === "string",
        )
        .map(({ path, content }) => ({ path, content }));
      return { ...row, artifacts };
    })
    .filter((row) => row.artifacts.length);
}

export async function requestLaneJobs(
  tx: Queryable,
  config: ServiceConfig,
  deps: ServiceDependencies,
  actor:
    DraftingActor | { personId: string; workerId: string; requestId: string },
  workflowId: string,
  versionId: string,
  repairLane?: AuthoringLaneId,
  excludedJobId?: string,
  expectedAuthoringRevision?: number,
  findingWork?: FindingWorkContext,
) {
  const loaded = await loadAuthoring(tx, config, versionId);
  assertCurrentGenerator(loaded.state);
  if (
    loaded.saved.invalidated_at !== null ||
    !(await generationInputs(tx, config, versionId, actor.personId)).current
  )
    throw new RequestError(
      409,
      "The package's approved inputs changed; regenerate before authoring",
    );
  if (expectedAuthoringRevision !== undefined) {
    const record = repairLane && loaded.readiness.records[repairLane];
    if (
      !repairLane ||
      !record ||
      record.revision !== expectedAuthoringRevision ||
      record.status !== "DONE_WITH_CONCERNS" ||
      loaded.readiness.completedLanes.includes(repairLane) ||
      record.action?.target ||
      record.action?.kind === "bug"
    )
      throw new RequestError(
        409,
        "The current lane report cannot be revised here",
      );
  }
  const { bundle } = await draftingContext(
    tx,
    workflowId,
    versionId,
    actor.personId,
  );
  const activeJobs = await tx.query<
    Pick<
      DraftingJobRow,
      "id" | "lane_id" | "status" | "result_hash" | "revision"
    > & {
      has_finding_work: boolean;
    }
  >(
    `select id, lane_id, status, result_hash, revision,
            coalesce(jsonb_typeof(context_bundle->'findingWork') = 'object', false) as has_finding_work
       from drafting_jobs j where workflow_version_id=$1 and package_id=$2 and lane_id is not null
       and deleted_at is null and status in ('queued','claimed','submitted')
       and not exists (select 1 from mapped_package_outputs o
         where o.job_id=j.id and o.result_hash=coalesce(j.review_hash,j.result_hash))
       order by created_at,id`,
    [versionId, loaded.saved.id],
  );
  const created: DraftingJobRow[] = [];
  const auditDispatch = async (
    job: DraftingJobRow,
    action: string,
    before: number | null,
    reason: string | null,
  ) => {
    if (!("workerId" in actor))
      return auditJob(tx, deps, actor, job, action, before, reason);
    await recordAudit(tx, deps, {
      actor: {
        personId: null,
        credential: { kind: "worker", id: actor.workerId },
      },
      channel: "worker",
      action: "drafting-job." + action,
      target: { type: "drafting-job", id: job.id },
      before: null,
      after: {
        revision: job.revision,
        hash: job.result_hash ?? job.context_hash,
      },
      reason,
      requestId: actor.requestId,
    });
  };
  const mapped =
    !!loaded.saved.authoring_plan.semanticDossier?.workingDossier?.content
      .contract;
  for (const definition of loaded.saved.authoring_plan.lanes) {
    const lane = definition.id;
    if (mapped && !repairLane && lane === "skill-core") continue;
    if (repairLane && lane !== repairLane) continue;
    if (!repairLane && loaded.readiness.completedLanes.includes(lane)) continue;
    const action = loaded.readiness.records[lane]?.action;
    if (!findingWork && (action?.target || action?.kind === "bug")) continue;
    const activeJob = activeJobs.rows.find(
      (job) => job.id !== excludedJobId && job.lane_id === lane,
    );
    if (
      activeJob &&
      !(
        findingWork &&
        activeJob.status === "queued" &&
        !activeJob.result_hash &&
        !activeJob.has_finding_work
      )
    )
      continue;
    const decision = await authoringSessionGateway().decide({
      state: loaded.state,
      operation: "dispatch",
      lane,
    });
    if (!decision.allowed) continue;
    if (activeJob) {
      const updated = (
        await tx.query<DraftingJobRow>(
          "update drafting_jobs set status='cancelled', revision=revision+1, updated_at=$2 where id=$1 returning *",
          [activeJob.id, deps.clock.now()],
        )
      ).rows[0]!;
      await auditDispatch(
        updated,
        "cancelled",
        activeJob.revision,
        "Replaced the queued lane job with its reviewed finding assignment",
      );
      await finishInbox(tx, deps, activeJob.id);
    }
    const id = deps.ids.next();
    const bundleInputs = await boundedBundle(loaded, lane, id);
    const companion =
      mapped && lane === "workflow-entry"
        ? await boundedBundle(
            loaded,
            "skill-core",
            id + "-nodes",
            "inputs/nodes/",
          )
        : undefined;
    const combined =
      !!companion &&
      !repairLane &&
      !!bundleInputs.handoff.writerMaterials?.reviewBriefPath;
    const { history, files } = await findingHandoff(
      tx,
      versionId,
      combined
        ? [lane, "skill-core", "skill-review"]
        : companion
          ? [lane, "skill-core"]
          : [lane],
    );
    const authoring = {
      ...bundleInputs,
      findingHistory: history,
      findingHistoryHash: canonicalHash(history),
      ...(mapped && { mapped: true }),
      ...(companion && { companion: { handoff: companion.handoff } }),
      ...(combined && {
        packageReview: {
          template: await readPromptTemplate(tx, "review-vote"),
        },
        priorGuidance: await priorGuidance(
          tx,
          versionId,
          loaded.saved.authoring_plan,
        ),
      }),
      files: [
        ...new Map(
          [...bundleInputs.files, ...(companion?.files ?? []), ...files].map(
            (file) => [file.path, file],
          ),
        ).values(),
      ],
    };
    const context = {
      workflow: bundle.workflow,
      version: bundle.version,
      pins: bundle.pins,
      authoring,
      ...(findingWork && { findingWork }),
      promptTemplate: await readPromptTemplate(
        tx,
        lane === "skill-review" ? "review-vote" : "authoring-lane",
      ),
    };
    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["laneOutput"],
      properties: {
        laneOutput: {
          type: "object",
          required: ["lane", "status"],
          properties: {
            lane: { const: lane },
            status: {
              enum: ["DONE", "DONE_WITH_CONCERNS", "NEEDS_CONTEXT", "BLOCKED"],
            },
          },
        },
      },
    };
    if (companion) {
      schema.required.push("nodeGuidance");
      if (combined)
        Object.assign(schema.properties, {
          packageReview: {
            ...schema.properties.laneOutput,
            properties: {
              ...schema.properties.laneOutput.properties,
              lane: { const: "skill-review" },
            },
          },
        });
      Object.assign(schema.properties, {
        nodeGuidance: {
          ...schema.properties.laneOutput,
          properties: {
            ...schema.properties.laneOutput.properties,
            lane: { const: "skill-core" },
          },
        },
      });
    }
    const job = (
      await tx.query<DraftingJobRow>(
        `insert into drafting_jobs (id,workflow_version_id,kind,requester_id,context_bundle,context_hash,input_hash,output_schema,package_id,lane_id,created_at,updated_at)
      values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8::jsonb,$9,$10,$11,$11) returning *`,
        [
          id,
          versionId,
          lane === "skill-review" ? "review-vote" : "authoring-lane",
          actor.personId,
          JSON.stringify(context),
          canonicalHash(context),
          jobInput(loaded, lane, combined),
          JSON.stringify(schema),
          loaded.saved.id,
          lane,
          deps.clock.now(),
        ],
      )
    ).rows[0]!;
    await auditDispatch(
      job,
      "queued",
      null,
      repairLane
        ? "Revise an Authoring lane report"
        : mapped
          ? "Prepared the next drafting job for the release candidate"
          : null,
    );
    const prepared = await preparePrefixDraft(tx, job, "save");
    if (prepared.prefix_reuse)
      await auditDispatch(
        prepared,
        "writing-reused",
        job.revision,
        prefixReuseReason(prepared.prefix_reuse),
      );
    created.push(prepared);
  }
  return created;
}

export async function preparePrefixDraft(
  tx: Queryable,
  job: DraftingJobRow,
  mode: "preview" | "save",
): Promise<DraftingJobRow> {
  const seed = await loadPrefixDraft(tx, job);
  if (!seed) return job;
  try {
    const draft = validateDraftResult(job.kind, job.output_schema, seed.draft);
    validateLaneResult(job, draft);
  } catch (error) {
    if (error instanceof RequestError && error.status < 500) return job;
    throw error;
  }
  if (mode === "preview") return { ...job, prefix_reuse: seed.reuse };
  const saved = await tx.query<DraftingJobRow>(
    `update drafting_jobs set result=$2,result_hash=$3,prefix_reuse=$4
      where id=$1 and status='queued' and result is null and review_result is null
        and revision=$5 returning *`,
    [
      job.id,
      JSON.stringify(seed.draft),
      canonicalHash(seed.draft),
      JSON.stringify(seed.reuse),
      job.revision,
    ],
  );
  return saved.rows[0] ?? job;
}

export function validateLaneResult(job: DraftingJobRow, result: unknown) {
  const draft = result as PackageDraft;
  const { laneOutput, nodeGuidance, packageReview } = draft;
  if (job.context_bundle.authoring?.companion) {
    if (!nodeGuidance)
      throw new RequestError(
        400,
        "Include the node guidance with the entry Skill",
      );
    checkLaneOutput(job, nodeGuidance, "skill-core");
  }
  const output = checkLaneOutput(job, laneOutput, job.lane_id!);
  if (packageReview) {
    const saved = job.review_result ?? job.result;
    const target = reviewTarget(job.context_hash, draft);
    if (
      !job.context_bundle.authoring?.packageReview ||
      !saved ||
      !("laneOutput" in saved) ||
      target !== reviewTarget(job.context_hash, saved) ||
      !nodeGuidance ||
      !mappedOutputReady(output) ||
      !mappedOutputReady(nodeGuidance)
    )
      throw new RequestError(
        400,
        "Save the revised guidance without packageReview first. Review the new draft hash in this claim.",
      );
    checkLaneOutput(job, packageReview, "skill-review");
    const vote = packageReview.review;
    if (
      mappedOutputReady(packageReview) &&
      (vote?.evidenceSource !== "llm-single" ||
        !vote.passed ||
        vote.voterEvidence?.length !== 1 ||
        !vote.voterEvidence[0]?.passed)
    )
      throw new RequestError(
        400,
        "Include the passing quick review vote for this draft.",
      );
    if (vote?.voterEvidence?.some((item) => item.reviewedDraftHash !== target))
      throw new RequestError(
        400,
        "The vote's reviewedDraftHash is stale. Review the latest saved guidance.",
      );
  }
  if (
    nodeGuidance &&
    mappedOutputReady(output) &&
    mappedOutputReady(nodeGuidance)
  ) {
    const issues = writerGuidanceBlockers(
      job.context_bundle.authoring!,
      output,
      nodeGuidance,
    );
    if (issues.length)
      throw new RequestError(
        400,
        "Repair the package writer guidance before handoff",
        { findings: issues },
      );
  }
  return output;
}

function writerGuidanceBlockers(
  authoring: Pick<
    NonNullable<DraftingJobRow["context_bundle"]["authoring"]>,
    "plan" | "handoff" | "files"
  >,
  entry: AuthoringLaneOutput,
  nodes: AuthoringLaneOutput,
): string[] {
  const materials = authoring.handoff.writerMaterials;
  if (!materials) return [];
  const files = new Map(authoring.files.map((file) => [file.path, file]));
  const protocol = files.get(materials.workflowProtocolPath);
  if (!protocol)
    throw new RequestError(
      409,
      "The frozen writer handoff is missing its workflow protocol",
    );
  const documents = materials.fragments.map((fragment) => {
    const source = files.get(fragment.path);
    if (!source || source.hash !== fragment.sha256)
      throw new RequestError(409, "The writer's accepted reference changed");
    return { path: fragment.leaf, content: source.text };
  });
  for (const output of [entry, nodes]) {
    for (const artifact of output.artifacts ?? []) {
      if (artifact.content !== undefined)
        documents.push({ path: artifact.path, content: artifact.content });
    }
  }
  return preflightWriterGuidance({
    workflow: JSON.parse(protocol.text) as WorkflowProtocol,
    workflowProtocolHash: authoring.plan.workflowProtocolHash,
    documents,
  });
}

function checkLaneOutput(
  job: DraftingJobRow,
  output: AuthoringLaneOutput,
  lane: AuthoringLaneId,
) {
  if (Buffer.byteLength(JSON.stringify(output)) > AUTHORING_OUTPUT_LIMIT_BYTES)
    throw new RequestError(
      413,
      `Authoring lane output exceeds ${AUTHORING_OUTPUT_LIMIT_BYTES / 1024} KiB`,
    );
  const artifacts = Array.isArray(output.artifacts) ? output.artifacts : [];
  if (artifacts.some((artifact) => artifact?.contentPath !== undefined))
    throw new RequestError(
      400,
      "Submit authored content inline; host file paths grant no service access",
    );
  const authoring = job.context_bundle.authoring!;
  const proposal = artifacts.some((artifact) => artifact?.content !== undefined)
    ? authoring.files.find(
        (file) => file.path === authoring.handoff.confirmedProposal?.path,
      )
    : undefined;
  const findings = validateAuthoringLaneOutput(
    output,
    authoring.plan,
    lane,
    proposal ? JSON.parse(proposal.text).workflow : undefined,
    authoring.findingHistory,
  );
  const target = output.action?.target;
  if (authoring.handoff.sharedBriefPath) {
    if (output.action?.kind === "bug" && !output.action.area)
      findings.push("Name the Badger area responsible for the reported issue");
    if (
      output.status === "DONE_WITH_CONCERNS" &&
      (!Array.isArray(output.findings) ||
        !output.findings.length ||
        output.findings.some((finding) =>
          output.schemaVersion === 2
            ? !finding?.disposition?.acceptance
            : !finding?.owner?.trim() || !finding?.fix?.trim(),
        ))
    )
      findings.push("Give each concern an owner and a next action");
  }
  if (
    target?.stage === "sources" &&
    !job.context_bundle.pins.some(
      (pin) => pin.skillId === target.skillId && pin.hash === target.skillHash,
    )
  )
    findings.push(
      "The Sources repair must name a Skill and hash pinned by this job",
    );
  if (findings.length)
    throw new RequestError(
      400,
      "Repair the kernel's authoring output findings",
      { findings },
    );
  return output;
}

/** Replay accepted outputs through the kernel into a new disposable namespace. */
async function replayAuthoring(
  tx: Queryable,
  config: ServiceConfig,
  deps: ServiceDependencies,
  versionId: string,
  personId: string,
) {
  const loaded = await loadAuthoring(tx, config, versionId);
  assertCurrentGenerator(loaded.state);
  const inputs = await generationInputs(tx, config, versionId, personId);
  if (!inputs.current || !inputs.loaded || loaded.saved.invalidated_at !== null)
    throw new RequestError(
      409,
      "Regenerate the current approved package before changing authoring",
    );
  const namespace = `.badger/authoring-transactions/${deps.ids.next()}`;
  const kernel = createWorkflowKernel({
    projectRoot: loaded.root,
    stateNamespace: namespace,
  });
  await kernel.initializeState({
    planPath: inputs.loaded.planPath,
    proposalHash: inputs.loaded.proposal.proposalHash,
    confirmed: true,
  });
  const { state } = await generateFromApprovedProposal({
    replayMappedHandoffs: loaded.state.generated?.mappedHandoffs ?? "legacy",
    implementationFiles: loaded.saved.implementation_files,
    projectRoot: loaded.root,
    name: loaded.state.name,
    stateNamespace: namespace,
    confirmed: true,
    depth: loaded.saved.authoring_plan.depth,
  });
  const accepted = (
    await tx.query<{ lane_id: AuthoringLaneId; output: AuthoringLaneOutput }>(
      "select lane_id,output from (select lane_id,output,revision from accepted_authoring_outputs where package_id=$1 union all select lane_id,output,revision from mapped_package_outputs where package_id=$1) records order by revision",
      [loaded.saved.id],
    )
  ).rows;
  for (const entry of accepted)
    await recordAuthoring({
      state,
      lane: entry.lane_id,
      record: { ...entry.output, expectedRevision: state.authoring!.revision },
      expectedRevision: state.authoring!.revision,
      confirmed: true,
    });
  return {
    ...loaded,
    state,
    namespace,
    kernel,
    approvedPlan: inputs.loaded.plan,
  };
}

async function commitAuthoring(
  tx: Queryable,
  state: CreatorState,
  versionId: string,
) {
  const file = path.join(
    state.projectRoot,
    state.stateNamespace!,
    "states",
    `${state.name}.json`,
  );
  const text = await fs.readFile(file, "utf8");
  const hash = sha(text);
  await tx.query(
    "update workflow_kernel_states set state_json = $2, hash = $3, state_namespace = $4, revision = revision + 1 where workflow_version_id = $1",
    [versionId, text, hash, state.stateNamespace],
  );
  return hash;
}

async function openStageFollowUp(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  loaded: Awaited<ReturnType<typeof replayAuthoring>>,
  output: AuthoringLaneOutput,
  action: AuthoringLaneAction & { target: AuthoringRepairTarget },
) {
  const { target } = action;
  const versionId = job.workflow_version_id;
  const base = loaded.approvedPlan;
  let targetId: string | null = null;
  let targetHash = loaded.saved.proposal_hash;
  let planDraftId: string | null = null;
  switch (target.stage) {
    case "sources":
      targetId = target.skillId;
      targetHash = target.skillHash;
      break;
    case "dossier": {
      const dossier = await readDossierHead(tx, versionId);
      if (!dossier || dossier.hash !== base.snapshot.dossierHash)
        throw new RequestError(
          409,
          "The dossier changed; review the Authoring result again",
        );
      targetId = dossier.id;
      targetHash = dossier.hash;
      break;
    }
    case "plan": {
      const current = await draftingContext(
        tx,
        job.context_bundle.workflow.id,
        versionId,
        actor.personId,
      );
      if (current.bundle.planning?.basePlanVersionId !== base.id)
        throw new RequestError(
          409,
          "The plan changed; review the Authoring result again",
        );
      const repair = (await readDraftingJobs(tx, versionId))
        .reverse()
        .find(
          (draft) =>
            draft.context_bundle.planRepair?.reports.some(
              (report) =>
                report.jobId === job.id &&
                report.resultHash === canonicalHash({ laneOutput: output }),
            ) && !["rejected", "cancelled"].includes(draft.status),
        );
      planDraftId = repair?.id ?? null;
      targetId = base.id;
      targetHash = base.hash;
      break;
    }
  }
  await tx.query(
    `insert into authoring_follow_ups
       (job_id,package_id,lane_id,target_stage,target_id,target_hash,plan_draft_job_id)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [
      job.id,
      loaded.saved.id,
      job.lane_id,
      target.stage,
      targetId,
      targetHash,
      planDraftId,
    ],
  );
  return { stage: target.stage, targetId, planDraftId };
}

export async function acceptLaneResult(
  tx: Queryable,
  config: ServiceConfig,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  result: unknown,
) {
  const output = validateLaneResult(job, result);
  const loaded = await replayAuthoring(
    tx,
    config,
    deps,
    job.workflow_version_id,
    actor.personId,
  );
  let record;
  try {
    record = await recordAuthoring({
      state: loaded.state,
      lane: job.lane_id!,
      record: { ...output, expectedRevision: loaded.state.authoring!.revision },
      expectedRevision: loaded.state.authoring!.revision,
      confirmed: true,
    });
  } catch (error) {
    throw new RequestError(
      409,
      publicKernelMessage(
        config,
        error instanceof Error ? error.message : String(error),
      ),
    );
  }
  await tx.query(
    "insert into accepted_authoring_outputs (job_id,package_id,revision,person_id,lane_id,output,accepted_at) values ($1,$2,$3,$4,$5,$6::jsonb,$7)",
    [
      job.id,
      loaded.saved.id,
      record.revision,
      actor.personId,
      job.lane_id,
      JSON.stringify(output),
      deps.clock.now(),
    ],
  );
  await invalidateEvaluations(
    tx,
    deps,
    actor,
    job.workflow_version_id,
    "Accepted Authoring output superseded evaluation",
  );
  for (const gate of ["package", "publication"])
    await invalidateGate(
      tx,
      deps,
      actor,
      job.workflow_version_id,
      gate,
      "Accepted Authoring output superseded package review",
      ["Workflow owner"],
    );
  const stateHash = await commitAuthoring(
    tx,
    loaded.state,
    job.workflow_version_id,
  );
  await tx.query(
    "update workflow_packages set state_hash = $2, assembled_hash = null, assembled_at = null, assembled_inventory = null where id = $1",
    [loaded.saved.id, stateHash],
  );
  await tx.query(
    "update workflow_versions set revision = revision + 1, updated_at = $2, stages = stages || jsonb_build_object('package','active','evaluation',case when stages->>'evaluation' = 'todo' then 'todo' else 'invalidated' end,'review-publication',case when stages->>'review-publication' = 'todo' then 'todo' else 'invalidated' end) where id = $1",
    [job.workflow_version_id, deps.clock.now()],
  );
  const action = record.action;
  let followUp;
  const routed =
    output.schemaVersion === 2 &&
    Boolean(output.findings?.length || output.review?.findings?.length);
  if (
    !routed &&
    (record.status === "BLOCKED" || record.status === "DONE_WITH_CONCERNS") &&
    action?.target
  ) {
    followUp = await openStageFollowUp(tx, deps, actor, job, loaded, output, {
      ...action,
      target: action.target,
    });
  } else if (record.status === "NEEDS_CONTEXT" && !routed) {
    const round = await createRound(
      tx,
      deps,
      actor,
      job.workflow_version_id,
      `Authoring: ${job.lane_id}`,
    );
    // The kernel requires a question action only from Wave 1 lanes. Without
    // one, the draft starts from the summary for the Engineer to edit.
    const question = await saveQuestion(
      tx,
      deps,
      actor,
      job.workflow_version_id,
      round.id,
      {
        text:
          record.action?.prompt ??
          (record.summary?.trim()
            ? record.summary
            : `The ${job.lane_id} Authoring lane needs more context.`),
        rationale:
          record.action?.requirement ??
          `The ${job.lane_id} Authoring lane reported NEEDS_CONTEXT without naming a dossier field.`,
        topic: "scope",
        targets: [{ kind: "workflow", id: "workflow" }],
        evidence: [],
        assignees: [{ kind: "role", role: "Workflow owner" }],
        priority: 100,
      },
    );
    await tx.query(
      "insert into authoring_follow_ups (job_id,package_id,lane_id,question_id) values ($1,$2,$3,$4)",
      [job.id, loaded.saved.id, job.lane_id, question.id],
    );
  } else if (record.status === "BLOCKED" && action?.kind !== "bug" && !routed) {
    const [repair] = await requestLaneJobs(
      tx,
      config,
      deps,
      actor,
      job.context_bundle.workflow.id,
      job.workflow_version_id,
      job.lane_id!,
      job.id,
    );
    if (repair)
      await tx.query(
        "insert into authoring_follow_ups (job_id,package_id,lane_id,repair_job_id) values ($1,$2,$3,$4)",
        [job.id, loaded.saved.id, job.lane_id, repair.id],
      );
  }
  return {
    authoringRevision: record.revision,
    laneId: job.lane_id,
    packageId: loaded.saved.id,
    ...(followUp && { followUp }),
  };
}

export async function readAssemblyFindings(
  tx: Queryable,
  job: DraftingJobRow,
): Promise<string[]> {
  const failure = await tx.query<{ findings: string[] }>(
    `select f.findings from drafting_assembly_failures f
     join workflow_packages p on p.id=$2 and p.state_hash=f.package_state_hash
     where f.job_id=$1 and f.result_hash=$3 and p.invalidated_at is null`,
    [job.id, job.package_id, job.review_hash ?? job.result_hash],
  );
  return failure.rows[0]?.findings ?? [];
}

export async function recordAssemblyFindings(
  tx: Queryable,
  config: ServiceConfig,
  saved: DraftingJobRow,
  error: AuthoringAssemblyReviewError,
) {
  const findings = error.findings.map((message) =>
    publicKernelMessage(config, message),
  );
  await tx.query(
    `insert into drafting_assembly_failures(job_id,result_hash,package_state_hash,findings)
     select $1,$2,state_hash,$4::jsonb from workflow_packages where id=$3
     on conflict(job_id) do update set result_hash=excluded.result_hash,
     package_state_hash=excluded.package_state_hash,findings=excluded.findings`,
    [
      saved.id,
      saved.review_hash ?? saved.result_hash,
      saved.package_id,
      JSON.stringify(findings),
    ],
  );
  return findings;
}

export async function stageMappedDraft(
  tx: Queryable,
  config: ServiceConfig,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
) {
  if (!job.context_bundle.authoring?.mapped || job.status !== "submitted")
    return;
  const result = job.review_result ?? job.result;
  if (!result || !("laneOutput" in result)) return;
  validateLaneResult(job, result);
  const { blockers, reviewNeeded } = mappedDraftReadiness(
    job,
    result,
    (await readFindings(tx, job.workflow_version_id)).manualQuestions,
  );
  if (reviewNeeded || blockers.length) return;
  const outputs = packageOutputs(result);
  const hash = canonicalHash(result);
  const staged = await tx.query(
    "select 1 from mapped_package_outputs where job_id=$1 and result_hash=$2",
    [job.id, hash],
  );
  if (staged.rowCount) return true;
  const loaded = await replayAuthoring(
    tx,
    config,
    deps,
    job.workflow_version_id,
    actor.personId,
  );
  if (loaded.saved.id !== job.package_id)
    throw new RequestError(409, "The package candidate changed.");
  if (
    result.nodeGuidance &&
    !job.context_bundle.authoring.handoff.writerMaterials
  ) {
    const basis = await boundedBundle(
      loaded,
      "workflow-entry",
      job.id + "-writer-preflight",
    );
    if (!basis.handoff.writerMaterials)
      throw new RequestError(
        409,
        "The writer's frozen reference guides are unavailable",
      );
    const issues = writerGuidanceBlockers(
      basis,
      result.laneOutput,
      result.nodeGuidance,
    );
    if (issues.length)
      throw new RequestError(
        409,
        "Repair the package writer guidance before handoff",
        { findings: issues },
      );
  }
  for (const output of outputs) {
    const lane = output.lane as AuthoringLaneId;
    const record = await recordAuthoring({
      state: loaded.state,
      lane,
      record: output,
      expectedRevision: loaded.state.authoring!.revision,
      confirmed: true,
    });
    await tx.query(
      "insert into mapped_package_outputs(package_id,revision,lane_id,job_id,result_hash,output) values($1,$2,$3,$4,$5,$6::jsonb)",
      [
        job.package_id,
        record.revision,
        lane,
        job.id,
        hash,
        JSON.stringify(output),
      ],
    );
  }
  const reviewed = isMappedReview(job);
  if (reviewed) {
    const findings = await findingGate(tx, job.workflow_version_id, "assembly");
    if (findings.blockers.length)
      throw new RequestError(
        409,
        "Resolve outstanding findings before assembly",
        { blockers: findings.blockers },
      );
    await assemblePackage(loaded.state, true);
  }
  const stateHash = await commitAuthoring(
    tx,
    loaded.state,
    job.workflow_version_id,
  );
  await tx.query(
    "update workflow_packages set state_hash=$2,assembled_hash=$3,assembled_inventory=$4::jsonb,assembled_at=$5,package_path=$6 where id=$1",
    [
      loaded.saved.id,
      stateHash,
      loaded.state.generated!.assembledPackageHash ?? null,
      reviewed ? JSON.stringify(loaded.state.generated!.inventory) : null,
      reviewed ? deps.clock.now() : null,
      path
        .relative(loaded.root, loaded.state.generated!.packageRoot)
        .split(path.sep)
        .join("/"),
    ],
  );
  await tx.query(
    "update workflow_versions set revision=revision+1,updated_at=$2,stages=stages || $3::jsonb where id=$1",
    [
      job.workflow_version_id,
      deps.clock.now(),
      JSON.stringify(
        reviewed
          ? { package: "done", evaluation: "active" }
          : { package: "active" },
      ),
    ],
  );
  await auditJob(
    tx,
    deps,
    actor,
    job,
    "staged",
    job.revision,
    reviewed
      ? "Assembled the reviewed release candidate"
      : job.context_bundle.findingWork
        ? "Staged the assigned lane revision for independent review"
        : "Staged the package writer's draft for independent review",
  );
  await finishInbox(tx, deps, job.id);
  if (reviewed)
    await enqueueEvaluation(tx, config, deps, actor, job.workflow_version_id, {
      packageHash: loaded.state.generated!.assembledPackageHash!,
      requestId: "map-evaluation-" + job.id,
    });
  else {
    if (job.context_bundle.findingWork)
      await reconcileAuthoringJobs(
        tx,
        config,
        deps,
        actor,
        job.workflow_version_id,
        await readDraftingJobs(tx, job.workflow_version_id),
      );
    await requestLaneJobs(
      tx,
      config,
      deps,
      actor,
      job.context_bundle.workflow.id,
      job.workflow_version_id,
    );
  }
  return true;
}

export async function assemblyPreview(
  tx: Queryable,
  config: ServiceConfig,
  versionId: string,
  personId: string,
) {
  const loaded = await loadAuthoring(tx, config, versionId);
  const inputs = await generationInputs(tx, config, versionId, personId);
  const decision = await authoringSessionGateway().decide({
    state: loaded.state,
    operation: "assemble",
  });
  const outstanding = await findingGate(tx, versionId, "assembly");
  if (outstanding.blockers.length)
    throw new RequestError(409, "Resolve the findings due before assembly", {
      blockers: outstanding.blockers,
    });
  if (
    !inputs.current ||
    loaded.saved.invalidated_at !== null ||
    !decision.allowed
  )
    throw new RequestError(
      409,
      "Every Authoring lane must be current before assembly",
      { blockers: decision.blockers },
    );
  const bound = {
    packageId: loaded.saved.id,
    stateHash: loaded.persisted.hash,
    revision: loaded.state.authoring!.revision,
    ...(outstanding.hash && { findingHash: outstanding.hash }),
  };
  return { ...bound, confirmationHash: canonicalHash(bound) };
}

export async function assembleCurrentPackage(
  tx: Queryable,
  config: ServiceConfig,
  deps: ServiceDependencies,
  actor: WriteContext,
  versionId: string,
  input: { confirmationHash: string; requestId: string },
) {
  const inputHash = canonicalHash({ versionId, ...input });
  const replay = (
    await tx.query<{ input_hash: string; response: object }>(
      "select input_hash,response from package_assembly_requests where person_id=$1 and request_id=$2",
      [actor.personId, input.requestId],
    )
  ).rows[0];
  if (replay) {
    if (replay.input_hash !== inputHash)
      throw new RequestError(409, "The assembly request ID was already used");
    return replay.response;
  }
  const preview = await assemblyPreview(tx, config, versionId, actor.personId);
  if (preview.confirmationHash !== input.confirmationHash)
    throw new RequestError(
      409,
      "The Authoring session changed; preview assembly again",
    );
  const loaded = await replayAuthoring(
    tx,
    config,
    deps,
    versionId,
    actor.personId,
  );
  try {
    await assemblePackage(loaded.state, true);
  } catch (error) {
    throw new RequestError(
      409,
      publicKernelMessage(
        config,
        error instanceof Error ? error.message : String(error),
      ),
    );
  }
  const stateHash = await commitAuthoring(tx, loaded.state, versionId);
  await tx.query(
    "update workflow_packages set state_hash=$2, package_path=$3, assembled_hash=$4, assembled_at=$5, assembled_inventory=$6::jsonb where id=$1",
    [
      loaded.saved.id,
      stateHash,
      path.relative(loaded.root, loaded.state.generated!.packageRoot),
      loaded.state.generated!.assembledPackageHash,
      deps.clock.now(),
      JSON.stringify(loaded.state.generated!.inventory),
    ],
  );
  await tx.query(
    'update workflow_versions set stages=stages || \'{"package":"done","evaluation":"active"}\'::jsonb, revision=revision+1, updated_at=$2 where id=$1',
    [versionId, deps.clock.now()],
  );
  await recordAudit(tx, deps, {
    actor: { personId: actor.personId, credential: actor.credential },
    channel: actor.channel,
    action: "workflow_package.assembled",
    target: { type: "workflow-package", id: loaded.saved.id },
    before: { revision: preview.revision, hash: preview.stateHash },
    after: {
      revision: loaded.state.authoring!.revision,
      hash: loaded.state.generated!.assembledPackageHash ?? null,
    },
    reason: "Confirmed assembly of current Authoring lanes",
    requestId: actor.requestId,
  });
  const response = {
    packageHash: loaded.state.generated!.assembledPackageHash,
    stateHash,
  };
  await tx.query(
    "insert into package_assembly_requests(person_id,request_id,input_hash,response) values($1,$2,$3,$4::jsonb)",
    [actor.personId, input.requestId, inputHash, JSON.stringify(response)],
  );
  return response;
}
