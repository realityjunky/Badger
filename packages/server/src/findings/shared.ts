import { records } from "../records.js";
import { createHash } from "node:crypto";
import { canonicalHash } from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import { RequestError } from "../http/errors.js";
import type { DraftingActor } from "../drafting/jobs.js";
import type { FindingWorkContext, Observation } from "./types.js";

export const digest = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

export async function event(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  id: string,
  kind: string,
  payload: unknown,
) {
  const eventId = deps.ids.next();
  await tx.query("insert into finding_events values($1,$2,$3,$4,$5,$6)", [
    eventId,
    id,
    kind,
    actor.personId,
    JSON.stringify(payload),
    deps.clock.now(),
  ]);
  const transaction = records(tx, deps);
  const finding = (
    await tx.query<{ workflow_version_id: string; revision: number }>(
      "select workflow_version_id,revision from authoring_findings where id=$1",
      [id],
    )
  ).rows[0]!;
  await transaction.audit({
    actor,
    channel: actor.channel,
    agentHost: actor.agentHost,
    action: `finding.${kind}`,
    target: { type: "authoring-finding", id },
    before: null,
    after: {
      revision: finding.revision,
      hash: canonicalHash({ eventId, kind, payload }),
    },
    reason: null,
    requestId: actor.requestId,
  });
  await tx.query(
    `update inbox_items set state='done',revision=revision+1,updated_at=$2
    where kind='finding-updated' and state<>'done' and event_id in
    (select id from finding_events where finding_id=$1)`,
    [id, deps.clock.now()],
  );
  await transaction.notifyRoles(
    finding.workflow_version_id,
    "package",
    "finding-updated",
    eventId,
    ["Engineer"],
  );
  return eventId;
}
export function ids(value: unknown, maximum = 100): string[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > maximum ||
    value.some((id) => typeof id !== "string") ||
    new Set(value).size !== value.length
  )
    throw new RequestError(400, "Choose one or more distinct items");
  return value as string[];
}

export async function observationFiles(
  tx: Queryable,
  observations: Observation[],
) {
  if (!observations.length) return [];
  const jobs = [...new Set(observations.map((o) => o.job_id))];
  const rows = await tx.query<{
    id: string;
    files: FindingWorkContext["files"];
  }>(
    "select id,context_bundle->'authoring'->'files' as files from drafting_jobs where id=any($1::text[]) order by id",
    [jobs],
  );
  const files: FindingWorkContext["files"] = [];
  const seen = new Set<string>();
  let total = 0;
  const byJob = new Map(rows.rows.map((row) => [row.id, row.files ?? []]));
  for (const observation of observations) {
    const citedPaths = [
      ...new Set(
        (observation.finding.evidence ?? []).flatMap(
          (citation) => citation.match(/\binputs\/[\w./-]+/g) ?? [],
        ),
      ),
    ];
    const original = byJob.get(observation.job_id) ?? [];
    for (const cited of citedPaths) {
      const file = original.find(
        (f) => f.path === cited || f.path === cited.replace(/[.]$/, ""),
      );
      if (!file || digest(file.text) !== file.hash) {
        (observation.unavailableInputs ??= []).push(cited);
        continue;
      }
      const path = "inputs/history/" + file.hash;
      (observation.evidenceFiles ??= []).push({
        originalPath: file.path,
        path,
        hash: file.hash,
      });
      if (seen.has(file.hash)) continue;
      total += Buffer.byteLength(file.text);
      if (total > 16 * 1024 * 1024)
        throw new RequestError(
          413,
          "The cited finding evidence exceeds 16 MiB",
        );
      seen.add(file.hash);
      files.push({ ...file, path });
    }
  }
  return files;
}
