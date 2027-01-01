import {
  canonicalHash,
  findingSubjectKey,
  inPackageImplementationScope,
  type AuthoringLaneOutput,
} from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import { readPackage } from "../packages.js";
import { readImplementation } from "../working-implementation.js";
import { reportObservations } from "../drafting/report.js";
import type { FindingRow, FindingWorkContext } from "./types.js";

export async function indexFindingReports(tx: Queryable, versionId: string) {
  const rows = await tx.query<{
    id: string;
    package_id: string;
    lane_id: string;
    revision_key: string;
    output: AuthoringLaneOutput;
    guidance: AuthoringLaneOutput | null;
    review: AuthoringLaneOutput | null;
  }>(
    `select j.id,j.package_id,j.lane_id,coalesce(j.decision->>'confirmationHash',j.review_hash,j.result_hash) as revision_key,
      coalesce(j.decision->'decision'->'laneOutput',j.review_result->'laneOutput',j.result->'laneOutput') as output,
      coalesce(j.review_result,j.result)->'nodeGuidance' as guidance,
      coalesce(j.review_result,j.result)->'packageReview' as review
    from drafting_jobs j where j.workflow_version_id=$1 and j.lane_id is not null
      and j.status in ('claimed','submitted','accepted','cancelled','rejected') and j.result_hash is not null
      and not exists(select 1 from finding_report_versions indexed where indexed.job_id=j.id and indexed.revision_key=coalesce(j.decision->>'confirmationHash',j.review_hash,j.result_hash))
    order by j.created_at,j.id`,
    [versionId],
  );
  for (const row of rows.rows) {
    const resultHash = canonicalHash({
      laneOutput: row.output,
      ...(row.guidance && { nodeGuidance: row.guidance }),
      ...(row.review && { packageReview: row.review }),
    });
    await tx.query(
      "insert into finding_report_versions values($1,$2,$3) on conflict do nothing",
      [row.id, row.revision_key, resultHash],
    );
    const items = reportObservations([row.output, row.guidance, row.review]);
    for (const [ordinal, { finding, lane }] of items.entries()) {
      const id = canonicalHash({ job: row.id, result: resultHash, ordinal });
      await tx.query(
        "insert into finding_observations(id,workflow_version_id,job_id,package_id,lane,result_hash,ordinal,finding) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing",
        [
          id,
          versionId,
          row.id,
          row.package_id,
          lane,
          resultHash,
          ordinal,
          JSON.stringify(finding),
        ],
      );
      const disposition = finding.disposition;
      let existing = disposition?.findingId
        ? (
            await tx.query<{ id: string }>(
              "select id from authoring_findings where id=$1 and workflow_version_id=$2",
              [disposition.findingId, versionId],
            )
          ).rows[0]
        : undefined;
      if (!existing) {
        const key = disposition ? findingSubjectKey(disposition) : id;
        const findingId = canonicalHash({ versionId, key, observation: id });
        existing = (
          await tx.query<{ id: string }>(
            "insert into authoring_findings(id,workflow_version_id,subject_key,problem,disposition) values($1,$2,$3,$4,$5) on conflict(workflow_version_id,subject_key) do update set subject_key=excluded.subject_key returning id",
            [
              findingId,
              versionId,
              key,
              finding.problem,
              disposition ? JSON.stringify(disposition) : null,
            ],
          )
        ).rows[0]!;
      }
      await tx.query(
        "insert into finding_observation_links values($1,$2) on conflict do nothing",
        [existing.id, id],
      );
    }
  }
}
export async function packageInputs(
  tx: Queryable,
  versionId: string,
  saved?: FindingWorkContext["packageFiles"],
) {
  const files = saved ?? (await readImplementation(tx, versionId)).indexedFiles;
  const pkg = await readPackage(tx, versionId);
  const pins = (
    await tx.query<{
      id: string;
      hash: string;
      name: string;
      inventory: { path: string; hash: string }[];
    }>(
      "select p.skill_id as id,p.skill_version_hash as hash,s.name,v.inventory from workflow_skill_pins p join skills s on s.id=p.skill_id join skill_versions v on v.skill_id=p.skill_id and v.hash=p.skill_version_hash where p.workflow_version_id=$1 order by p.skill_id",
      [versionId],
    )
  ).rows;
  return { files, pkg, pins };
}
export function currentSubject(
  row: FindingRow,
  inputs: Awaited<ReturnType<typeof packageInputs>>,
  reviewedRemoval = false,
) {
  const target = row.disposition?.target;
  const missingHash = target ? canonicalHash({ absent: target }) : null;
  const absence =
    reviewedRemoval || row.adopted_hash === missingHash ? missingHash : null;
  if (target && row.disposition?.sourceSkillId) {
    const pin = inputs.pins.find(
      (pin) => pin.id === row.disposition!.sourceSkillId,
    );
    if (!pin) return { hash: null, fileCount: 0 };
    const entries = pin.inventory.filter((file) =>
      inPackageImplementationScope(target, file.path),
    );
    const hash = target.endsWith("/")
      ? canonicalHash(entries.map((file) => [file.path, file.hash]).sort())
      : (entries[0]?.hash ??
        (row.candidate_source_hash === pin.hash ? missingHash : absence));
    return { hash, fileCount: entries.length };
  }
  if (target?.startsWith("implementation/")) {
    const entries = inputs.files.filter((file) =>
      inPackageImplementationScope(target, file.path),
    );
    const hash = target.endsWith("/")
      ? canonicalHash(entries.map((file) => [file.path, file.hash]))
      : (entries[0]?.hash ?? absence);
    return { hash, fileCount: entries.length };
  }
  const hash =
    inputs.pkg && !inputs.pkg.invalidated_at
      ? row.disposition?.route === "plan"
        ? inputs.pkg.plan_version_hash
        : (inputs.pkg.assembled_hash ?? inputs.pkg.scaffold_hash)
      : null;
  return { hash, fileCount: null };
}
