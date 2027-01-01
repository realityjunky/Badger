import path from "node:path";
import {
  authoringLaneWave,
  bindFindingVerifier,
  canonicalHash,
  createPackageSnapshot,
  findingSubjectKey,
  findingTargetLane,
  inPackageImplementationScope,
  matchesFindingLane,
  normalizeWorkflow,
  packageImplementationPath,
  planFindingTargetHash,
  validatePackageImplementationFiles,
  verifyFindingReceipt,
  type AuthoringLaneId,
  type FindingDisposition,
  type FindingVerifierBinding,
  type PackageSnapshot,
  type PlanRepair,
  type PlanRepairReport,
} from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import { RequestError } from "../http/errors.js";
import {
  createDraftingJob,
  type DraftingActor,
  type DraftingJobRow,
} from "../drafting/jobs.js";
import { draftingContext } from "../drafting/context.js";
import type { DraftResult } from "../drafting/schema.js";
import { readPlanHead } from "../plans.js";
import { readVersion } from "../skills/library.js";
import { applyFileChanges } from "../skills/version-edit.js";
import { inspectUploadFiles } from "../skills/upload.js";
import { normalizeSkillPath } from "../skills/paths.js";
import type { BlobStore } from "../skills/blobs.js";
import type { ServiceConfig } from "../config.js";
import { invalidateGeneratedPackage } from "../package-invalidation.js";
import { requestLaneJobs } from "../authoring.js";
import { workspaceLocation } from "../workflow-source.js";
import { applyAssignedChanges } from "../working-implementation.js";
import { packageInputs, currentSubject } from "./indexing.js";
import { findingAssignmentCurrent, readFindings } from "./reads.js";
import { digest, event, ids, observationFiles } from "./shared.js";
import {
  checkedDisposition,
  type FindingRow,
  type FindingWorkContext,
} from "./types.js";

export async function group(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  versionId: string,
  observationIds: string[],
  disposition: FindingDisposition,
  view: Awaited<ReturnType<typeof readFindings>>,
  existingId?: string,
) {
  const observations = observationIds.map((id) =>
    view.observations.find((o) => o.id === id),
  );
  if (observations.some((o) => !o?.current))
    throw new RequestError(
      409,
      "Choose current observations from this workflow version",
    );
  const key = findingSubjectKey(disposition);
  const existing = existingId
    ? view.findings.find((f) => f.id === existingId)
    : view.findings.find((f) => f.subject_key === key);
  if (existingId && !existing) throw new RequestError(404, "Unknown finding");
  const suggested = view.findings.find((f) => f.subject_key === key);
  if (existing && suggested && suggested.id !== existing.id) {
    if (suggested.reviewed)
      throw new RequestError(
        409,
        "Link to the reviewed finding that already has this subject and target.",
      );
    await tx.query(
      "insert into finding_observation_links select $1,observation_id from finding_observation_links where finding_id=$2 on conflict do nothing",
      [existing.id, suggested.id],
    );
    await tx.query(
      "delete from finding_observation_links where finding_id=$1",
      [suggested.id],
    );
    await tx.query("update authoring_findings set subject_key=$2 where id=$1", [
      suggested.id,
      "superseded-" + suggested.id,
    ]);
  }
  if (disposition.sourceSkillId) {
    if (!view.pins.some((pin) => pin.id === disposition.sourceSkillId))
      throw new RequestError(400, "Choose a Skill pinned by this workflow");
    const path = disposition.target.endsWith("/")
      ? disposition.target + "file"
      : disposition.target;
    if (normalizeSkillPath(path) !== path)
      throw new RequestError(400, "Use a normalized package Skill path");
  } else if (disposition.route === "implementation") {
    try {
      packageImplementationPath(
        disposition.target.endsWith("/")
          ? disposition.target + "file"
          : disposition.target,
      );
    } catch (error) {
      throw new RequestError(400, String(error));
    }
  }
  if (disposition.route === "plan" && !disposition.target.startsWith("/"))
    throw new RequestError(
      400,
      "Name a Plan field or insertion point using a JSON pointer",
    );
  if (
    disposition.route === "lane" &&
    !view.laneTargets.some((lane) =>
      matchesFindingLane(lane.id, lane.targets, disposition.target),
    )
  )
    throw new RequestError(
      400,
      "Choose a current authoring lane, claim or authored leaf",
    );
  const id = existing?.id ?? canonicalHash({ versionId, key });
  const visited = new Set<string>();
  const checkPrerequisite = (dependencyId: string) => {
    if (dependencyId === id)
      throw new RequestError(
        400,
        "A finding cannot depend on itself or one of its dependants",
      );
    if (visited.has(dependencyId)) return;
    visited.add(dependencyId);
    const dependency = view.findings.find((item) => item.id === dependencyId);
    if (!dependency)
      throw new RequestError(
        400,
        "Choose prerequisites from this workflow version",
      );
    dependency.disposition?.dependsOn?.forEach(checkPrerequisite);
  };
  disposition.dependsOn?.forEach(checkPrerequisite);
  if (!existing) {
    await tx.query(
      "insert into authoring_findings(id,workflow_version_id,subject_key,problem,disposition,reviewed) values($1,$2,$3,$4,$5,true)",
      [id, versionId, key, disposition.subject, JSON.stringify(disposition)],
    );
  } else {
    await tx.query(
      "update authoring_findings set disposition=$2,subject_key=$4,problem=$3,reviewed=true,dismissal=null,adopted_hash=case when subject_key=$4 then adopted_hash else null end,candidate_source_hash=case when subject_key=$4 then candidate_source_hash else null end,work_revision=work_revision+case when disposition is distinct from $2 or dismissal is not null then 1 else 0 end,revision=revision+1 where id=$1",
      [id, JSON.stringify(disposition), disposition.subject, key],
    );
  }
  for (const observation of observations) {
    await tx.query(
      "insert into finding_observation_links values($1,$2) on conflict do nothing",
      [id, observation!.id],
    );
    await tx.query(
      `delete from finding_observation_links l using authoring_findings f where l.finding_id=f.id and l.observation_id=$1 and l.finding_id<>$2 and not f.reviewed`,
      [observation!.id, id],
    );
  }
  await event(tx, deps, actor, id, "reviewed", { observationIds, disposition });
  return id;
}

export async function dispatchFindingWork(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  workflowId: string,
  versionId: string,
  value: Record<string, unknown>,
  view: Awaited<ReturnType<typeof readFindings>>,
  config: ServiceConfig,
  draftFromSession = false,
) {
  const observation =
    draftFromSession && typeof value.observationId === "string"
      ? view.observations.find(
          (entry) => entry.id === value.observationId && entry.current,
        )
      : undefined;
  const items = ids(value.findingIds, Infinity).map((id) => {
    const finding = view.findings.find((candidate) => candidate.id === id);
    if (!finding || finding.dismissal)
      throw new RequestError(
        400,
        "Choose active findings from this workflow version",
      );
    if (
      !finding.reviewed &&
      observation?.finding.disposition?.route === "lane" &&
      observation.finding_ids.includes(id)
    )
      return {
        ...finding,
        problem: observation.finding.problem,
        disposition: observation.finding.disposition,
      };
    return finding;
  });
  if (
    value.kind === "verify-finding" &&
    items.some((item) => item.disposition?.route === "badger")
  )
    throw new RequestError(
      400,
      "Track Badger platform defects separately from package verification",
    );
  if (
    value.kind !== undefined &&
    !["verify-finding", "draft-dispositions"].includes(String(value.kind))
  )
    throw new RequestError(400, "Unsupported work dispatch");
  const current = await draftingContext(
    tx,
    workflowId,
    versionId,
    actor.personId,
  );
  const inputs = await packageInputs(tx, versionId);
  const assignments: (typeof items)[] = [];
  const jobIds = new Set<string>();
  const previousWork = (
    await tx.query<DraftingJobRow>(
      `select j.* from drafting_jobs j where j.workflow_version_id=$1 and j.status in ('queued','claimed','submitted','accepted') and j.deleted_at is null
      and exists(select 1 from finding_work_links l where l.job_id=j.id and l.finding_id=any($2::text[])) order by j.created_at desc,j.id desc`,
      [versionId, items.map((item) => item.id)],
    )
  ).rows;
  const waiting: { findingId: string; reason: string }[] = [];
  const prerequisiteEvidenceById = new Map<
    string,
    NonNullable<FindingWorkContext["prerequisiteEvidence"]>[number]
  >();
  if (value.kind === "draft-dispositions") {
    const covered = new Set<string>();
    for (const previous of previousWork) {
      if (
        previous.kind !== "draft-dispositions" ||
        previous.status === "accepted" ||
        !findingAssignmentCurrent(previous, view)
      )
        continue;
      const sourceIds = new Set(
        previous.context_bundle.findingWork!.observations.map(
          (observation) => observation.id,
        ),
      );
      for (const item of items) {
        if (
          covered.has(item.id) ||
          !previous.context_bundle.findingWork!.findingIds.includes(item.id)
        )
          continue;
        const observations = view.observations.filter(
          (observation) =>
            observation.current && observation.finding_ids.includes(item.id),
        );
        if (
          observations.length &&
          observations.every((observation) => sourceIds.has(observation.id))
        ) {
          covered.add(item.id);
          jobIds.add(previous.id);
        }
      }
    }
    const remaining = items.filter((item) => !covered.has(item.id));
    for (let start = 0; start < remaining.length; start += 100)
      assignments.push(remaining.slice(start, start + 100));
  } else {
    for (const item of items) {
      if ((!item.reviewed && !draftFromSession) || !item.disposition)
        throw new RequestError(
          409,
          "Review the finding disposition before dispatch",
        );
      const missing: string[] = [];
      for (const id of item.disposition.dependsOn ?? []) {
        const dependency = view.findings.find((f) => f.id === id);
        const evidence = [...view.work]
          .reverse()
          .find(
            (job) =>
              job.status === "accepted" &&
              job.finding_ids.includes(id) &&
              job.result &&
              ("verification" in job.result
                ? job.result.verification.outcome === "passed" &&
                  job.result.verification.subjectHash ===
                    dependency?.subjectHash
                : "implementation" in job.result &&
                  job.result.implementation.changes.length > 0),
          );
        if (
          !dependency?.subjectHash ||
          !["verified", "awaiting-evidence"].includes(dependency.status) ||
          !evidence
        )
          missing.push(dependency?.problem ?? id);
        else
          prerequisiteEvidenceById.set(id, {
            id,
            hash: dependency.subjectHash,
            jobId: evidence.id,
            result: evidence.result,
          });
      }
      if (missing.length) {
        waiting.push({
          findingId: item.id,
          reason: "Waiting for reviewed evidence for " + missing.join(", "),
        });
        continue;
      }
      if (
        value.kind !== "verify-finding" &&
        !["implementation", "verification", "plan", "lane"].includes(
          item.disposition.route,
        )
      )
        throw new RequestError(
          400,
          "Open the stage identified by this finding. Platform defects are reported separately.",
        );
      const kinds =
        value.kind === "verify-finding" ||
        item.disposition.route === "verification"
          ? ["verify-finding"]
          : item.disposition.route === "implementation"
            ? ["implement-finding"]
            : item.disposition.route === "plan"
              ? ["draft-plan"]
              : ["authoring-lane", "review-vote"];
      const previous = previousWork.find((job) => {
        if (!kinds.includes(job.kind)) return false;
        const task = job.context_bundle.findingWork?.tasks.find(
          (t) => t.id === item.id,
        );
        if (!task || task.workRevision !== item.work_revision) return false;
        if (job.status !== "accepted")
          return (
            findingAssignmentCurrent(job, view) &&
            (job.kind !== "draft-plan" ||
              job.context_bundle.planning?.basePlanVersionId ===
                current.bundle.planning?.basePlanVersionId)
          );
        if (job.kind === "implement-finding") {
          if (draftFromSession && value.observationId) {
            const selected = view.observations.find(
              (observation) =>
                observation.id === value.observationId &&
                observation.finding_ids.includes(item.id),
            );
            const covered = job.context_bundle.findingWork?.observations.some(
              (observation) =>
                observation.id === selected?.id ||
                (observation.finding.problem === selected?.finding.problem &&
                  observation.finding.fix === selected?.finding.fix),
            );
            if (
              selected &&
              !covered &&
              new Date(selected.reported_at) > new Date(job.created_at)
            )
              return false;
          }
          return (
            item.status === "awaiting-evidence" ||
            item.status === "verified" ||
            Boolean(
              item.candidate_source_hash &&
              job.context_bundle.findingWork?.sourcePin?.hash ===
                view.pins.find((p) => p.id === item.disposition?.sourceSkillId)
                  ?.hash,
            )
          );
        }
        return (
          job.kind === "verify-finding" &&
          item.status === "verified" &&
          task.targetHash === item.subjectHash
        );
      });
      if (previous) {
        jobIds.add(previous.id);
        continue;
      }
      let assignment = assignments.find(
        (list) =>
          list[0].disposition?.route === item.disposition?.route &&
          ((item.disposition?.route === "lane" &&
            value.kind !== "verify-finding" &&
            inputs.pkg &&
            findingTargetLane(
              inputs.pkg.authoring_plan,
              item.disposition.target,
            ) ===
              findingTargetLane(
                inputs.pkg.authoring_plan,
                list[0].disposition!.target,
              )) ||
            (item.disposition?.route === "plan" &&
              value.kind !== "verify-finding") ||
            (list[0].disposition?.target === item.disposition?.target &&
              list[0].disposition?.sourceSkillId ===
                item.disposition?.sourceSkillId &&
              list[0].disposition?.environment ===
                item.disposition?.environment &&
              canonicalHash(list[0].disposition?.verifier ?? null) ===
                canonicalHash(item.disposition?.verifier ?? null))),
      );
      if (!assignment) {
        assignment = [];
        assignments.push(assignment);
      }
      assignment.push(item);
    }
  }
  for (const assignment of assignments) {
    const first = assignment[0]!;
    const prerequisiteEvidence = [
      ...new Set(assignment.flatMap((f) => f.disposition?.dependsOn ?? [])),
    ]
      .sort()
      .flatMap((id) => {
        const evidence = prerequisiteEvidenceById.get(id);
        return evidence ? [evidence] : [];
      });
    const assignedLane =
      value.kind === undefined &&
      first.disposition?.route === "lane" &&
      inputs.pkg
        ? findingTargetLane(inputs.pkg.authoring_plan, first.disposition.target)
        : undefined;
    if (
      value.kind === undefined &&
      first.disposition?.route === "lane" &&
      !assignedLane
    )
      throw new RequestError(
        409,
        "The lane target changed. Review the current generated authoring plan.",
      );
    const kind =
      value.kind === "draft-dispositions"
        ? "draft-dispositions"
        : value.kind === "verify-finding" ||
            first.disposition?.route === "verification"
          ? "verify-finding"
          : first.disposition?.route === "plan"
            ? "draft-plan"
            : assignedLane
              ? assignedLane === "skill-review"
                ? "review-vote"
                : "authoring-lane"
              : "implement-finding";
    const pin =
      kind !== "draft-dispositions" &&
      current.bundle.pins.find(
        (p) => p.skillId === first.disposition?.sourceSkillId,
      );
    if (
      kind !== "draft-dispositions" &&
      first.disposition?.sourceSkillId &&
      !pin
    )
      throw new RequestError(409, "The selected Skill is no longer pinned");
    if (kind === "implement-finding" && !pin) {
      try {
        const target = first.disposition!.target;
        packageImplementationPath(
          target.endsWith("/") ? target + "file" : target,
        );
      } catch (error) {
        throw new RequestError(400, String(error));
      }
    }
    const findingIds = assignment.map((f) => f.id).sort();
    const observations = view.observations.filter(
      (o) => o.current && o.finding_ids.some((id) => findingIds.includes(id)),
    );
    if (!observations.length)
      throw new RequestError(409, "The source observations were withdrawn");
    const subjectHash =
      kind === "draft-dispositions"
        ? canonicalHash(observations.map(({ id }) => id).sort())
        : kind === "verify-finding" || assignedLane
          ? currentSubject(first, inputs).hash
          : kind === "draft-plan"
            ? current.bundle.planning?.basePlanVersionId
            : pin
              ? pin.hash
              : canonicalHash(
                  inputs.files.filter(
                    (file) =>
                      first.disposition &&
                      inPackageImplementationScope(
                        first.disposition.target,
                        file.path,
                      ),
                  ),
                );
    if (!subjectHash)
      throw new RequestError(
        409,
        "The target must exist before this job can run",
      );
    if (
      kind === "verify-finding" &&
      pin &&
      ((first.candidate_source_hash &&
        first.candidate_source_hash !== pin.hash) ||
        !inputs.pkg ||
        inputs.pkg.invalidated_at ||
        !inputs.pkg.inventory.some((file) =>
          file.path.startsWith("sources/" + pin.hash + "/"),
        ))
    )
      throw new RequestError(
        409,
        "Adopt the reviewed Skill version and regenerate the package before verification",
      );
    if (
      kind === "verify-finding" &&
      first.disposition?.target.startsWith("implementation/") &&
      (inputs.pkg?.invalidated_at !== null ||
        !inputs.files
          .filter((file) =>
            inPackageImplementationScope(first.disposition!.target, file.path),
          )
          .every((file) =>
            inputs.pkg?.inventory.some(
              (entry) => entry.path === file.path && entry.sha256 === file.hash,
            ),
          ))
    )
      throw new RequestError(
        409,
        "Regenerate the package with the adopted file before verifying it.",
      );
    const tasks = assignment
      .map((f) => ({
        id: f.id,
        problem: f.problem,
        disposition: f.disposition,
        workRevision: f.work_revision,
        targetHash: f.subjectHash,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    let verifier: FindingVerifierBinding | undefined;
    if (kind === "verify-finding" && first.disposition?.verifier) {
      const head = await readPlanHead(tx, versionId);
      if (
        !head ||
        head.hash !== inputs.pkg?.plan_version_hash ||
        inputs.pkg.invalidated_at !== null
      )
        throw new RequestError(
          409,
          "Generate the package from the approved verifier binding before verification",
        );
      try {
        verifier = await bindFindingVerifier(
          normalizeWorkflow(head.snapshot.plan.workflow).protocol,
          first.disposition.verifier,
        );
      } catch (error) {
        throw new RequestError(409, String(error));
      }
    }
    const basisHash = canonicalHash({
      kind,
      subjectHash,
      tasks,
      ...(assignedLane && { packageId: inputs.pkg!.id }),
      ...(draftFromSession &&
        kind === "implement-finding" &&
        typeof value.observationId === "string" && {
          observationId: value.observationId,
        }),
      prerequisiteEvidence,
      ...(verifier && { verifier }),
    });
    const previous = (
      await tx.query<{ id: string }>(
        `select j.id from finding_work w join drafting_jobs j on j.id=w.job_id where w.workflow_version_id=$1 and w.basis_hash=$2 and j.status in ('queued','claimed','submitted','accepted') order by w.created_at desc limit 1`,
        [versionId, basisHash],
      )
    ).rows[0];
    if (previous) {
      jobIds.add(previous.id);
      continue;
    }
    const files = await observationFiles(tx, observations);
    let verificationPackage: PackageSnapshot | undefined;
    if (kind === "verify-finding") {
      const pkg = inputs.pkg;
      if (!pkg || pkg.invalidated_at)
        throw new RequestError(
          409,
          "Regenerate the package before checking its files.",
        );
      const inventory = pkg.assembled_inventory ?? pkg.inventory;
      try {
        verificationPackage = await createPackageSnapshot(
          path.join(
            workspaceLocation(config, versionId).root,
            pkg.package_path,
          ),
          inventory,
        );
      } catch {
        throw new RequestError(
          409,
          "The candidate files differ from their recorded inventory. Regenerate or reassemble the current package.",
        );
      }
      if (
        verificationPackage.packageHash !==
        (pkg.assembled_hash ?? pkg.scaffold_hash)
      )
        throw new RequestError(
          409,
          "The verification package differs from the reviewed generation.",
        );
    }
    const work: FindingWorkContext = {
      ...(verificationPackage && { verificationPackage }),
      prerequisiteEvidence,
      ...(verifier && {
        verifier,
        verifierProtocolHash: inputs.pkg!.authoring_plan.workflowProtocolHash,
      }),
      ...(pin && {
        sourcePin: {
          skillId: pin.skillId,
          hash: pin.hash,
          purpose: pin.purpose,
          revision: pin.revision,
        },
      }),
      findingIds,
      basisHash,
      subjectHash,
      tasks,
      observations,
      files,
      packageFiles: inputs.files,
    };
    let repair: PlanRepair | undefined;
    if (kind === "draft-plan") {
      const head = await readPlanHead(tx, versionId);
      if (!head || !current.bundle.planning || !inputs.pkg)
        throw new RequestError(
          409,
          "Approve the current Plan basis before dispatch",
        );
      if (
        tasks.some(
          (task) =>
            !planFindingTargetHash(
              head.snapshot.plan,
              task.disposition!.target,
            ),
        )
      )
        throw new RequestError(
          409,
          "Choose a field or insertion point with a current parent in the Plan.",
        );
      const reports: PlanRepairReport[] = [];
      for (const observation of observations) {
        let report = reports.find(
          (entry) =>
            entry.jobId === observation.job_id &&
            entry.resultHash === observation.result_hash,
        );
        if (!report) {
          report = {
            jobId: observation.job_id,
            lane: observation.lane as AuthoringLaneId,
            resultHash: observation.result_hash,
            action: {
              kind: "repair",
              target: { stage: "plan" },
              requirement: "Apply the Engineer's selected Plan changes",
              prompt:
                "Use the reviewed finding targets, authorities and acceptance examples in findingWork.",
            },
            findings: [],
          };
          reports.push(report);
        }
        report.findings.push(observation.finding);
      }
      const busy = (
        await tx.query<{ id: string }>(
          "select id from drafting_jobs where workflow_version_id=$1 and kind='draft-plan' and context_bundle ? 'planRepair' and deleted_at is null and status in ('queued','claimed','submitted') limit 1",
          [versionId],
        )
      ).rows[0];
      if (busy)
        throw new RequestError(
          409,
          "Finish or supersede the existing Plan repair before dispatching another.",
          { jobId: busy.id },
        );
      repair = {
        basisHash,
        packageId: inputs.pkg.id,
        wave: authoringLaneWave(reports[0].lane),
        basePlan: { id: head.id, hash: head.hash, plan: head.snapshot.plan },
        reports,
        selectedItems: tasks.map((task) => ({
          id: task.id,
          source: "plan",
          description: task.problem,
        })),
      };
    }
    let job: DraftingJobRow;
    if (assignedLane) {
      const [revision] = await requestLaneJobs(
        tx,
        config,
        deps,
        actor,
        workflowId,
        versionId,
        assignedLane,
        undefined,
        undefined,
        work,
      );
      if (!revision)
        throw new RequestError(
          409,
          "The lane needs its current report reviewed or its dependencies accepted before revision",
        );
      job = revision;
    } else
      job = await createDraftingJob(
        tx,
        deps,
        actor,
        versionId,
        {
          kind,
          roundId: null,
          parentQuestionId: null,
          skillId: null,
          questionId: null,
          locale: null,
        },
        current,
        repair,
        work,
      );
    await tx.query(
      "insert into finding_work(job_id,workflow_version_id,basis_hash,subject_hash,created_at) values($1,$2,$3,$4,$5)",
      [job.id, versionId, basisHash, subjectHash, deps.clock.now()],
    );
    for (const id of findingIds) {
      await tx.query("insert into finding_work_links values($1,$2)", [
        job.id,
        id,
      ]);
      await event(tx, deps, actor, id, "dispatched", {
        jobId: job.id,
        kind,
        basisHash,
      });
    }
    jobIds.add(job.id);
  }
  if (!jobIds.size && waiting.length)
    throw new RequestError(409, waiting.map((w) => w.reason).join("\n"), {
      waiting,
    });
  return { jobIds: [...jobIds], waiting };
}

export function validateFindingResult(
  job: DraftingJobRow,
  result: DraftResult,
) {
  const work = job.context_bundle.findingWork;
  if (!work) return;
  if ("implementation" in result) {
    const { changes, missing } = result.implementation;
    if (!changes.length && !missing?.trim())
      throw new RequestError(
        400,
        "Return package file changes or identify the missing input",
      );
    if (changes.length && missing)
      throw new RequestError(
        400,
        "Finish the patch or return its missing prerequisite",
      );
    const targets = new Set(work.tasks.map((task) => task.disposition?.target));
    const seen = new Set<string>();
    for (const change of changes) {
      let path: string;
      try {
        path = work.sourcePin
          ? normalizeSkillPath(change.path)
          : packageImplementationPath(change.path);
      } catch (error) {
        throw new RequestError(400, String(error));
      }
      if (
        path !== change.path ||
        ![...targets].some(
          (target) => target && inPackageImplementationScope(target, path),
        ) ||
        seen.has(path.toLowerCase())
      )
        throw new RequestError(
          400,
          "The change must target a distinct file in the reviewed package scope",
        );
      seen.add(path.toLowerCase());
      const base = work.sourcePin
        ? job.context_bundle.pins
            .find((pin) => pin.skillId === work.sourcePin!.skillId)!
            .inventory.find((file) => file.path === path)
        : work.packageFiles.find((file) => file.path === path);
      if (
        (base?.hash ?? null) !== change.previousHash ||
        (change.content === null && !base)
      )
        throw new RequestError(
          409,
          "The patch base differs from the dispatched file",
        );
      if (
        base &&
        change.content !== null &&
        digest(change.content) === base.hash
      )
        throw new RequestError(400, "The patch has no changes");
    }
  }
  if ("verification" in result) {
    if (result.verification.subjectHash !== work.subjectHash)
      throw new RequestError(409, "Verify the exact dispatched target hash");
    if (
      result.verification.outcome === "passed" &&
      work.tasks.some(
        (task) =>
          task.disposition?.environment &&
          task.disposition.environment !== result.verification.environment,
      )
    )
      throw new RequestError(
        409,
        "A passing check must identify the installation and tool versions in the assignment.",
      );
  }
  if (
    "verification" in result &&
    work.verifier &&
    result.verification.outcome === "passed"
  ) {
    try {
      verifyFindingReceipt(
        work.verifier,
        work.subjectHash,
        result.verification.receipt,
      );
    } catch (error) {
      throw new RequestError(400, String(error));
    }
  }
  if ("dispositions" in result) {
    const seen = new Set<string>();
    for (const entry of result.dispositions) {
      checkedDisposition(entry.disposition);
      for (const id of entry.observationIds) {
        if (!work.observations.some((o) => o.id === id))
          throw new RequestError(
            400,
            "Group only the observations in this job",
          );
        seen.add(id);
      }
    }
    if (work.observations.some((o) => !seen.has(o.id)))
      throw new RequestError(400, "Account for each dispatched observation");
  }
}
export async function acceptFindingResult(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  result: DraftResult,
  blobs: BlobStore,
  config: ServiceConfig,
) {
  const work = job.context_bundle.findingWork;
  if (!work) return;
  validateFindingResult(job, result);
  const version = job.workflow_version_id;
  const view = await readFindings(tx, version);
  if (!findingAssignmentCurrent(job, view))
    throw new RequestError(
      409,
      "The finding assignment changed. Review its current disposition and dispatch fresh work.",
    );
  const items = work.findingIds.map((id) =>
    view.findings.find((f) => f.id === id),
  );
  if (
    items.some(
      (item) =>
        !item ||
        item.dismissal ||
        !view.observations.some(
          (o) => o.current && o.finding_ids.includes(item.id),
        ),
    )
  )
    throw new RequestError(
      409,
      "A finding or its supporting observation is no longer current",
    );
  if ("dispositions" in result) {
    for (const entry of result.dispositions) {
      const disposition = checkedDisposition(entry.disposition);
      const existingId =
        disposition.findingId && work.findingIds.includes(disposition.findingId)
          ? disposition.findingId
          : undefined;
      const findingId = await group(
        tx,
        deps,
        actor,
        version,
        entry.observationIds,
        disposition,
        await readFindings(tx, version),
        existingId,
      );
      await tx.query(
        "insert into finding_work_links values($1,$2) on conflict do nothing",
        [job.id, findingId],
      );
    }
  }
  if (
    "implementation" in result &&
    result.implementation.changes.length &&
    work.sourcePin
  ) {
    const pin = work.sourcePin;
    const skill = job.context_bundle.pins.find(
      (entry) => entry.skillId === pin.skillId,
    )!;
    const base = await readVersion(tx, pin.skillId, pin.hash);
    const edits = new Map(
      result.implementation.changes.map(
        (change) =>
          [
            change.path,
            change.content === null
              ? null
              : Buffer.from(change.content, "utf8"),
          ] as const,
      ),
    );
    const candidate = await inspectUploadFiles(
      config,
      skill.skillName,
      await applyFileChanges(blobs, base, edits),
    );
    await tx.query(
      "update finding_work set source_candidate=$2 where job_id=$1",
      [
        job.id,
        JSON.stringify({ ...pin, candidateHash: candidate.source.hash }),
      ],
    );
    await tx.query(
      "update authoring_findings set candidate_source_hash=$2,verified_hash=null,adopted_hash=null,revision=revision+1 where id=any($1::text[])",
      [work.findingIds, candidate.source.hash],
    );
  } else if (
    "implementation" in result &&
    result.implementation.changes.length
  ) {
    await writeWorkingFiles(
      tx,
      deps,
      actor,
      job,
      result,
      "Reviewed package implementation changed. Regenerate to include the adopted files.",
    );
  }
  const inputs = await packageInputs(tx, version);
  try {
    validatePackageImplementationFiles(inputs.files);
  } catch (error) {
    throw new RequestError(409, String(error));
  }
  for (const item of items) {
    const removed =
      "implementation" in result &&
      result.implementation.changes.some(
        (file) =>
          file.path === item!.disposition?.target && file.content === null,
      );
    const { hash: subjectHash } = currentSubject(item!, inputs, removed);
    if ("verification" in result && subjectHash !== work.subjectHash)
      throw new RequestError(409, "The verified target has changed");
    if ("verification" in result)
      await tx.query(
        "update authoring_findings set verified_hash=$2,verified_protocol_hash=$3,verified_requirement_hash=$4,revision=revision+1 where id=$1",
        [
          item!.id,
          result.verification.outcome === "passed" ? subjectHash : null,
          result.verification.outcome === "passed"
            ? (work.verifierProtocolHash ?? null)
            : null,
          canonicalHash(item!.disposition),
        ],
      );
    await event(tx, deps, actor, item!.id, "accepted", {
      jobId: job.id,
      subjectHash,
      resultHash: canonicalHash(result),
    });
  }
}

export async function writeWorkingFiles(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  result: Extract<DraftResult, { implementation: unknown }>,
  reason: string,
) {
  const version = job.workflow_version_id;
  if (
    !job.context_bundle.findingWork ||
    job.context_bundle.findingWork.sourcePin ||
    !result.implementation.changes.length
  )
    throw new RequestError(
      400,
      "Choose a package implementation job with a saved file change.",
    );
  validateFindingResult(job, result);
  const saved = await applyAssignedChanges(
    tx,
    job,
    result.implementation.changes,
  );
  await invalidateGeneratedPackage(tx, deps, actor, version, reason);
  const after = await packageInputs(tx, version, saved.indexedFiles);
  const targets = (
    await tx.query<FindingRow>(
      "select * from authoring_findings where workflow_version_id=$1 and id=any($2::text[])",
      [version, job.context_bundle.findingWork.findingIds],
    )
  ).rows;
  for (const target of targets) {
    const removed = result.implementation.changes.some(
      (change) =>
        change.content === null && change.path === target.disposition?.target,
    );
    const { hash } = currentSubject(target, after, removed);
    await tx.query(
      "update authoring_findings set adopted_hash=$2,verified_hash=null,revision=revision+1 where id=$1",
      [target.id, hash],
    );
  }
}
