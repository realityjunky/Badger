import {
  canonicalHash,
  scriptEffectContract,
  scriptEffectReviewFindings,
  validateScriptEffectSuggestions,
  type ScriptEffectReviewRow,
  type ScriptEffectSuggestion,
} from "@realityjunky/badger";
import { recordAudit, type WriteContext } from "./audit.js";
import type { Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";
import { RequestError } from "./http/errors.js";
import { notifyWorkflowRoles } from "./inbox.js";
import type { BlobStore } from "./skills/blobs.js";
import type { SkillVersion } from "./skills/library.js";
import { evidenceLines } from "./source-study.js";
import { toIsoString } from "./util.js";

export interface EffectContent {
  scripts: ScriptEffectReviewRow[];
  proposalRevision: number | null;
  sourceJobId: string | null;
  workflowVersionId: string | null;
  note: string;
  confirmationHash?: string;
  sessionDraftHash?: string;
  instruction?: string;
}
export interface EffectRevision {
  skillId: string;
  sourceHash: string;
  revision: number;
  kind: "legacy" | "proposal" | "review" | "clarification" | "confirmation";
  content: EffectContent;
  actorId: string;
  recordedAt: string;
  hash: string;
}
interface EffectRow {
  skill_id: string;
  source_hash: string;
  revision: number;
  kind: EffectRevision["kind"];
  content: EffectContent;
  actor_id: string;
  recorded_at: string | Date;
}

function publicRevision(row: EffectRow): EffectRevision {
  const value = {
    skillId: row.skill_id,
    sourceHash: row.source_hash,
    revision: row.revision,
    kind: row.kind,
    content: row.content,
    actorId: row.actor_id,
    recordedAt: toIsoString(row.recorded_at),
  };
  return { ...value, hash: canonicalHash(value) };
}

export async function effectHistory(
  tx: Queryable,
  skillId: string,
  hash: string,
) {
  const result = await tx.query<EffectRow>(
    "select * from script_effect_revisions where skill_id = $1 and source_hash = $2 order by revision desc",
    [skillId, hash],
  );
  return result.rows.map(publicRevision);
}

export async function effectHead(tx: Queryable, skillId: string, hash: string) {
  const result = await tx.query<EffectRow>(
    "select * from script_effect_revisions where skill_id = $1 and source_hash = $2 order by revision desc limit 1",
    [skillId, hash],
  );
  return result.rows[0] ? publicRevision(result.rows[0]) : null;
}

export async function effectCorrection(
  tx: Queryable,
  versionId: string,
  review: EffectRevision | null,
): Promise<EffectRevision | null> {
  if (review?.kind !== "confirmation") return null;
  const row = (
    await tx.query<{
      id: string;
      actor_id: string;
      recorded_at: Date | string;
      content: EffectContent;
    }>(
      "select id,actor_id,recorded_at,content from skill_effect_review_corrections where workflow_version_id=$1 and skill_id=$2 and source_hash=$3 and base_revision=$4 order by sequence desc limit 1",
      [versionId, review.skillId, review.sourceHash, review.revision],
    )
  ).rows[0];
  return row
    ? {
        ...review,
        kind: "proposal",
        hash: row.id,
        actorId: row.actor_id,
        recordedAt: toIsoString(row.recorded_at),
        content: row.content,
      }
    : null;
}

function confirmationRows(review: EffectRevision | null) {
  const rows = review?.content.scripts ?? [];
  // The uploader attests to a saved review as a set when confirming its hash.
  return review?.kind === "review"
    ? rows.map((row) => ({ ...row, reviewed: true }))
    : rows;
}

export function effectFindings(
  version: SkillVersion,
  review: EffectRevision | null,
) {
  return scriptEffectReviewFindings(
    version,
    confirmationRows(review),
    review?.kind === "confirmation",
  );
}

export async function validateEffectDraft(
  tx: Queryable,
  blobs: BlobStore,
  version: SkillVersion,
  input: unknown,
) {
  let rows: ScriptEffectSuggestion[];
  try {
    rows = validateScriptEffectSuggestions(version, input);
  } catch (error) {
    throw new RequestError(
      400,
      error instanceof Error ? error.message : String(error),
    );
  }
  await checkEffectEvidence(tx, blobs, rows);
  return rows;
}

export async function checkEffectEvidence(
  tx: Queryable,
  blobs: BlobStore,
  rows: ScriptEffectSuggestion[],
) {
  for (const row of rows)
    for (const citation of row.evidence)
      await evidenceLines(tx, blobs, citation);
}

export function effectConfirmationPreview(
  version: SkillVersion,
  review: EffectRevision,
  actorId: string,
  includeProposal = false,
) {
  const scripts =
    includeProposal && review.kind === "proposal"
      ? review.content.scripts.map((row) => ({ ...row, reviewed: true }))
      : confirmationRows(review);
  const findings = scriptEffectReviewFindings(version, scripts, true);
  if (
    findings.length ||
    review.kind === "legacy" ||
    review.kind === "clarification"
  )
    throw new RequestError(
      409,
      "Finish every script's review and answer its uncertainties before confirming",
      { findings },
    );
  const bound = {
    skillId: version.skillId,
    sourceHash: version.hash,
    revision: review.revision,
    reviewHash: review.hash,
    proposalRevision: review.content.proposalRevision,
    scripts,
    actorId,
    reviewedAt: review.recordedAt,
    contract: scriptEffectContract(),
  };
  return { ...bound, confirmationHash: canonicalHash(bound) };
}

export async function confirmEffectRevision(
  tx: Queryable,
  deps: ServiceDependencies,
  context: WriteContext,
  blobs: BlobStore,
  version: SkillVersion,
  review: EffectRevision,
  confirmationHash: string,
  requestId: string,
  includeProposal = false,
  proposed: EffectRevision = review,
) {
  if (
    context.credential.kind === "token" ||
    context.personId !== version.uploadedBy
  )
    throw new RequestError(
      403,
      "The responsible uploader must confirm this set personally",
    );
  const preview = effectConfirmationPreview(
    version,
    proposed,
    context.personId,
    includeProposal,
  );
  if (preview.confirmationHash !== confirmationHash)
    throw new RequestError(
      409,
      "The declaration review changed after preview; review it again",
    );
  await checkEffectEvidence(tx, blobs, proposed.content.scripts);
  const confirmed = await appendEffectRevision(
    tx,
    deps,
    context,
    version,
    review,
    "confirmation",
    {
      ...proposed.content,
      scripts: preview.scripts,
      confirmationHash,
    },
  );
  const result = { review: confirmed };
  await tx.query(
    `insert into script_effect_confirmations (actor_id, request_id, skill_id, source_hash, revision, confirmation_hash, response)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [
      context.personId,
      requestId,
      version.skillId,
      version.hash,
      confirmed.revision,
      confirmationHash,
      JSON.stringify(result),
    ],
  );
  return result;
}

export async function appendEffectRevision(
  tx: Queryable,
  deps: ServiceDependencies,
  context: WriteContext,
  version: SkillVersion,
  previous: EffectRevision | null,
  kind: EffectRevision["kind"],
  content: EffectContent,
) {
  const revision = (previous?.revision ?? 0) + 1;
  const result = await tx.query<EffectRow>(
    `insert into script_effect_revisions
      (skill_id, source_hash, revision, kind, content, actor_id, recorded_at)
      values ($1,$2,$3,$4,$5::jsonb,$6,$7) returning *`,
    [
      version.skillId,
      version.hash,
      revision,
      kind,
      JSON.stringify(content),
      context.personId,
      deps.clock.now(),
    ],
  );
  const review = publicRevision(result.rows[0]!);
  await recordAudit(tx, deps, {
    actor: { personId: context.personId, credential: context.credential },
    channel: context.channel,
    action: `script_effects.${kind}`,
    target: { type: "skill_version", id: `${version.skillId}:${version.hash}` },
    before: previous
      ? { revision: previous.revision, hash: previous.hash }
      : null,
    after: { revision, hash: review.hash },
    reason: content.note || `Skill script effect ${kind}`,
    requestId: context.requestId,
  });
  if (kind === "confirmation") {
    await tx.query(
      `update inbox_items set state = 'done', revision = revision + 1, updated_at = $3
       where effect_skill_id = $1 and effect_source_hash = $2 and state <> 'done'`,
      [version.skillId, version.hash, deps.clock.now()],
    );
  } else if (content.workflowVersionId) {
    await tx.query(
      `insert into inbox_items
        (id, person_id, workflow_version_id, gate, kind, event_id, effect_skill_id, effect_source_hash, created_at, updated_at)
        values ($1,$2,$3,'script-effect-review','script-effect-review',$4,$5,$6,$7,$7) on conflict do nothing`,
      [
        deps.ids.next(),
        version.uploadedBy,
        content.workflowVersionId,
        `${version.skillId}:${version.hash}:${revision}`,
        version.skillId,
        version.hash,
        deps.clock.now(),
      ],
    );
    if (kind === "clarification")
      await notifyWorkflowRoles(
        tx,
        deps,
        content.workflowVersionId,
        "script-effect-clarification",
        "script-effect-review",
        `effect-clarification:${version.skillId}:${version.hash}:${revision}`,
        ["Engineer"],
        null,
        { skillId: version.skillId, hash: version.hash },
      );
  }
  return review;
}
